import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { markUnifiedShelfFullInDb, resetUnifiedShelfInDb, upsertUnifiedShelfInDb } from "../db/cabinetShelvesRepo.ts";
import { normalizeShelfNumber, parseShelfType } from "../../shared/torah/shelfModel.ts";
import { buildShelfLocationKey, computeStaleShelfStatuses } from "../../shared/torah/measuredShelfStale.ts";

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
}
