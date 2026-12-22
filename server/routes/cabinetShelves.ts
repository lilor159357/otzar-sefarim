import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import {
  markUnifiedShelfFullInDb,
  resetUnifiedShelfInDb,
  setUnifiedShelfExpectedCountInDb,
  setUnifiedShelfOverflowInDb,
  upsertUnifiedShelfInDb,
} from "../db/cabinetShelvesRepo.ts";
import { parseOverflowSide } from "../../shared/torah/overflowShelfGeometry.ts";
import { normalizeShelfNumber, parseShelfType } from "../../shared/torah/shelfModel.ts";
import { buildShelfLocationKey, computeStaleShelfStatuses } from "../../shared/torah/measuredShelfStale.ts";
import {
  computeExpectedShelfCountStatus,
  normalizeExpectedBookCount,
} from "../../shared/torah/expectedShelfCount.ts";

export function registerCabinetShelvesRoutes(
  app: Express,
  db: DbClient,
  notifyLocalMutation: () => void
): void {
  app.get("/api/cabinet-shelves", (_req, res) => {
    const rows = db.all<Record<string, any>>(
      `SELECT cs.*, c.sync_id AS cabinet_sync_id, c.code AS cabinet_code
       FROM cabinet_shelves cs
       JOIN cabinets c ON cs.cabinet_id = c.id AND c.deleted_at IS NULL
       WHERE cs.deleted_at IS NULL
       ORDER BY c.code ASC, cs.shelf_number ASC`
    );
    const books = db.all<{
      cabinet_id: number | null;
      shelf_number: number | null;
      location_updated_at: string | null;
      created_at: string | null;
      updated_at: string | null;
    }>(
      "SELECT cabinet_id, shelf_number, location_updated_at, created_at, updated_at FROM books WHERE deleted_at IS NULL AND cabinet_id IS NOT NULL"
    );
    const stale = computeStaleShelfStatuses(
      rows.map((r) => ({
        cabinetRef: r.cabinet_id,
        shelfNumber: r.shelf_number,
        measuredAt: r.measured_at ?? null,
        shelfType: r.shelf_type,
        widthCm: r.width_cm,
        standingCm: r.standing_cm,
        lyingCm: r.lying_cm,
      })),
      books.map((b) => ({
        cabinetRef: b.cabinet_id,
        shelfNumber: b.shelf_number,
        location_updated_at: b.location_updated_at || b.created_at || b.updated_at || null,
      }))
    );
    const enriched = rows.map((r) => {
      const key = buildShelfLocationKey(r.cabinet_id, r.shelf_number);
      const status = key ? stale.byKey.get(key) : undefined;
      return {
        ...r,
        needs_remeasure: Boolean(status?.needsRemeasure),
        stale_additions_count: status?.addedBooksCount ?? 0,
      };
    });
    res.json(enriched);
  });

  app.put("/api/cabinets/:id/shelves/:shelfNumber/measure", requireAdmin, (req, res) => {
    const cabinetId = Number(req.params.id);
    const shelfNumber = normalizeShelfNumber(req.params.shelfNumber);
    const body = req.body || {};

    const shelfType = parseShelfType(body.shelf_type ?? body.shelfType);
    const rawWidth = body.width_cm ?? body.widthCm;
    const rawFree = body.free_cm ?? body.freeCm;
    const rawStanding = body.standing_cm ?? body.standingCm;
    const rawLying = body.lying_cm ?? body.lyingCm;
    const widthCm = rawWidth != null && rawWidth !== "" ? Number(rawWidth) : null;
    const freeCm = rawFree != null && rawFree !== "" ? Number(rawFree) : null;
    const standingCm = rawStanding != null && rawStanding !== "" ? Number(rawStanding) : null;
    const lyingCm = rawLying != null && rawLying !== "" ? Number(rawLying) : null;

    if (widthCm != null && (!Number.isFinite(widthCm) || widthCm <= 0 || widthCm > 1000)) {
      return res.status(400).json({ error: "רוחב מדף אינו תקין" });
    }
    if (freeCm != null && (!Number.isFinite(freeCm) || freeCm < 0)) {
      return res.status(400).json({ error: "שטח פנוי שנותר אינו תקין" });
    }
    if (standingCm != null && (!Number.isFinite(standingCm) || standingCm < 0)) {
      return res.status(400).json({ error: "אורך ספרים עומדים אינו תקין" });
    }
    if (lyingCm != null && (!Number.isFinite(lyingCm) || lyingCm < 0)) {
      return res.status(400).json({ error: "עובי שוכבים אינו תקין" });
    }

    const updated = db.transaction(() =>
      upsertUnifiedShelfInDb(db, {
        cabinetId,
        shelfNumber,
        shelfType,
        widthCm,
        freeCm: shelfType === "standard" ? freeCm : null,
        standingCm: standingCm,
        lyingCm,
      })
    );

    if (!updated) {
      return res.status(404).json({ error: "הארון לא נמצא" });
    }

    notifyLocalMutation();
    res.json({ ok: true, shelf: updated });
  });

  app.post("/api/cabinets/:id/shelves/:shelfNumber/mark-full", requireAdmin, (req, res) => {
    const cabinetId = Number(req.params.id);
    const shelfNumber = normalizeShelfNumber(req.params.shelfNumber);
    const rawWidth = req.body?.width_cm ?? req.body?.widthCm;
    const widthCm = rawWidth != null && rawWidth !== "" ? Number(rawWidth) : null;

    if (widthCm != null && (!Number.isFinite(widthCm) || widthCm <= 0 || widthCm > 1000)) {
      return res.status(400).json({ error: "רוחב מדף אינו תקין" });
    }

    const updated = db.transaction(() =>
      markUnifiedShelfFullInDb(db, {
        cabinetId,
        shelfNumber,
        widthCm,
      })
    );

    if (!updated) {
      return res.status(404).json({ error: "הארון לא נמצא" });
    }

    notifyLocalMutation();
    res.json({ ok: true, shelf: updated });
  });

  app.post("/api/cabinets/:id/shelves/:shelfNumber/reset", requireAdmin, (req, res) => {
    const cabinetId = Number(req.params.id);
    const shelfNumber = normalizeShelfNumber(req.params.shelfNumber);

    const reset = db.transaction(() =>
      resetUnifiedShelfInDb(db, {
        cabinetId,
        shelfNumber,
      })
    );

    if (!reset) {
      return res.status(404).json({ error: "הארון לא נמצא" });
    }

    notifyLocalMutation();
    res.json({ ok: true, shelf: reset });
  });

  app.get("/api/cabinet-shelves/expected-status", (req, res) => {
    const cabinetId = Number(req.query.cabinetId);
    const shelfNumber = normalizeShelfNumber(req.query.shelfNumber);
    if (!Number.isFinite(cabinetId) || cabinetId <= 0 || !Number.isFinite(shelfNumber) || shelfNumber <= 0) {
      return res.status(400).json({ error: "נדרשים cabinetId ו-shelfNumber תקינים" });
    }
    const shelfRow = db.get<{ expected_book_count: number | null; expected_book_counted_at: string | null }>(
      "SELECT expected_book_count, expected_book_counted_at FROM cabinet_shelves WHERE cabinet_id = ? AND shelf_number = ? AND deleted_at IS NULL",
      cabinetId,
      shelfNumber
    );
    const expectedCount = normalizeExpectedBookCount(shelfRow?.expected_book_count);
    if (expectedCount === null) {
      return res.json({ status: null });
    }
    const books = db.all<{ cabinet_id: number | null; shelf_number: number | null; status: string | null; deleted_at: string | null }>(
      "SELECT cabinet_id, shelf_number, status, deleted_at FROM books WHERE deleted_at IS NULL AND cabinet_id = ? AND shelf_number = ?",
      cabinetId,
      shelfNumber
    );
    const queueRows = db.all<{
      approval_status: string | null;
      deleted_at: string | null;
      default_cabinet_id: number | null;
      default_shelf_number: number | null;
      source_book_barcode: string | null;
      legacy_item_id: string | null;
      is_shelf_set: number | null;
      extracted_json: string | null;
    }>(
      "SELECT approval_status, deleted_at, default_cabinet_id, default_shelf_number, source_book_barcode, legacy_item_id, is_shelf_set, extracted_json FROM ai_catalog_queue WHERE approval_status = 'pending' AND deleted_at IS NULL"
    );
    const verifiedLegacyIdsInBooks = new Set<string>();
    try {
      const legRows = db.all<{ id: string }>(
        "SELECT id FROM legacy_import_items WHERE verify_status = 'verified_to_books'"
      );
      for (const r of legRows) {
        if (r?.id) verifiedLegacyIdsInBooks.add(String(r.id));
      }
    } catch {
      // Legacy table optional on fresh/minimal DB
    }
    const pendingQueueItems = queueRows.map((r) => {
      let extracted: Record<string, any> | null = null;
      if (r.extracted_json) {
        try {
          extracted = JSON.parse(r.extracted_json);
        } catch {}
      }
      return {
        approval_status: r.approval_status,
        deleted_at: r.deleted_at,
        default_cabinet_id: r.default_cabinet_id,
        default_shelf_number: r.default_shelf_number,
        source_book_barcode: r.source_book_barcode,
        legacy_item_id: r.legacy_item_id,
        is_shelf_set: r.is_shelf_set,
        extracted,
      };
    });
    const status = computeExpectedShelfCountStatus({
      expectedCount,
      countedAt: shelfRow?.expected_book_counted_at ?? null,
      cabinetId,
      shelfNumber,
      books,
      pendingQueueItems,
      verifiedLegacyIdsInBooks,
    });
    res.json({ status });
  });

  app.put("/api/cabinets/:id/shelves/:shelfNumber/expected-count", requireAdmin, (req, res) => {
    const cabinetId = Number(req.params.id);
    const shelfNumber = normalizeShelfNumber(req.params.shelfNumber);
    const raw = req.body?.expected_book_count ?? req.body?.expectedBookCount;
    let expectedBookCount: number | null = null;
    if (raw !== null && raw !== undefined && raw !== "") {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 500) {
        return res.status(400).json({ error: "ספירה פיזית אינה תקינה (0–500)" });
      }
      expectedBookCount = Math.round(n);
    }
    const updated = db.transaction(() =>
      setUnifiedShelfExpectedCountInDb(db, {
        cabinetId,
        shelfNumber,
        expectedBookCount,
      })
    );
    if (!updated) {
      return res.status(404).json({ error: "הארון לא נמצא" });
    }
    notifyLocalMutation();
    res.json({ ok: true, shelf: updated });
  });

  app.put("/api/cabinets/:id/shelves/:shelfNumber/overflow", requireAdmin, (req, res) => {
    const cabinetId = Number(req.params.id);
    const shelfNumber = normalizeShelfNumber(req.params.shelfNumber);
    const body = req.body || {};
    const cab = db.get<{ id: number; sync_id: string | null }>(
      "SELECT id, sync_id FROM cabinets WHERE id = ? AND deleted_at IS NULL",
      cabinetId
    );
    if (!cab) {
      return res.status(404).json({ error: "הארון לא נמצא" });
    }
    const rawNeighborSid = body.overflow_cabinet_sync_id ?? body.overflowCabinetSyncId;
    const neighborSid = rawNeighborSid != null && String(rawNeighborSid).trim() !== ""
      ? String(rawNeighborSid).trim()
      : null;
    if (!neighborSid) {
      const cleared = db.transaction(() =>
        setUnifiedShelfOverflowInDb(db, {
          cabinetId,
          shelfNumber,
          overflowCabinetSyncId: null,
          overflowSide: null,
          overflowWidthCm: null,
          overflowOffsetCm: null,
          shelfDisplayLabel: null,
        })
      );
      if (!cleared) return res.status(404).json({ error: "הארון לא נמצא" });
      notifyLocalMutation();
      return res.json({ ok: true, shelf: cleared });
    }
    if (cab.sync_id && neighborSid === cab.sync_id) {
      return res.status(400).json({ error: "לא ניתן להגדיר ארון כחופף לעצמו" });
    }
    const neighbor = db.get<{ id: number; sync_id: string }>(
      "SELECT id, sync_id FROM cabinets WHERE sync_id = ? AND deleted_at IS NULL",
      neighborSid
    );
    if (!neighbor) {
      return res.status(400).json({ error: "הארון השכן לא נמצא" });
    }
    const side = parseOverflowSide(body.overflow_side ?? body.overflowSide);
    if (!side) {
      return res.status(400).json({ error: "יש לבחור צד שכן תקין (right או left)" });
    }
    const widthCm = Number(body.overflow_width_cm ?? body.overflowWidthCm);
    if (!Number.isFinite(widthCm) || widthCm <= 0 || widthCm > 1000) {
      return res.status(400).json({ error: "רוחב המדף חייב להיות מספר בין 1 ל-1000 ס״מ" });
    }
    const rawOff = body.overflow_offset_cm ?? body.overflowOffsetCm;
    const offsetCm = rawOff === null || rawOff === undefined || rawOff === "" ? 0 : Number(rawOff);
    if (!Number.isFinite(offsetCm) || Math.abs(offsetCm) > 1000) {
      return res.status(400).json({ error: "מרחק ההתחלה מהקצה החיצוני אינו תקין" });
    }
    const rawLabel = body.shelf_display_label ?? body.shelfDisplayLabel;
    const shelfDisplayLabel = rawLabel != null ? String(rawLabel).trim().slice(0, 40) || null : null;
    const updated = db.transaction(() =>
      setUnifiedShelfOverflowInDb(db, {
        cabinetId,
        shelfNumber,
        overflowCabinetSyncId: neighborSid,
        overflowSide: side,
        overflowWidthCm: widthCm,
        overflowOffsetCm: offsetCm,
        shelfDisplayLabel,
      })
    );
    if (!updated) return res.status(404).json({ error: "הארון לא נמצא" });
    notifyLocalMutation();
    res.json({ ok: true, shelf: updated });
  });
}
