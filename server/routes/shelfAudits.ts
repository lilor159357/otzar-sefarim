import type { Express } from "express";
import fs from "fs";
import path from "path";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { enqueueSyncOutbox } from "../db/schema.ts";
import {
  buildIdenticalCopyKey,
  computeCabinetCapacityMetrics,
  getEffectiveShelfWidthCm,
  parseShelfWidthsJson,
  serializeShelfWidthsJson,
  type CabinetCapacityDefaults,
} from "../../shared/torah/cabinetCapacity.ts";

interface AuditItemEntry {
  book_sync_id: string | null;
  barcode: string;
  title: string;
  volume?: string;
  publisher?: string;
  status_choice: "standing" | "lying_top" | "missing";
  seen_order?: number | null;
  added_from_mobile?: boolean;
}

interface CaliperAnchorEntry {
  book_sync_id: string | null;
  barcode: string;
  title: string;
  thickness_mm: number;
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  try {
    if (typeof raw !== "string" || !raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function readCapacityDefaultsFromDb(db: DbClient): CabinetCapacityDefaults {
  const rows = db.all<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('default_wall_thickness_cm', 'default_shelf_thickness_cm', 'default_cabinet_height_cm')"
  );
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  const toNum = (v: string | undefined) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  return {
    default_wall_thickness_cm: toNum(map.default_wall_thickness_cm),
    default_shelf_thickness_cm: toNum(map.default_shelf_thickness_cm),
    default_cabinet_height_cm: toNum(map.default_cabinet_height_cm),
  };
}

function resolveBookForAuditItem(
  db: DbClient,
  item: { book_sync_id?: string | null; barcode?: string | null }
): Record<string, any> | undefined {
  if (item.book_sync_id) {
    const bySync = db.get<Record<string, any>>(
      "SELECT * FROM books WHERE sync_id = ? AND deleted_at IS NULL",
      String(item.book_sync_id)
    );
    if (bySync) return bySync;
  }
  const cleanBarcode = String(item.barcode || "").trim();
  if (cleanBarcode) {
    return db.get<Record<string, any>>(
      "SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL",
      cleanBarcode
    );
  }
  return undefined;
}

function detectMimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

export function registerShelfAuditRoutes(
  app: Express,
  db: DbClient,
  dataDir: string,
  notifyLocalMutation: () => void
): void {
  const auditDir = path.join(dataDir, "shelf_audits");
  fs.mkdirSync(auditDir, { recursive: true });

  // List shelf audits with cabinet metrics and live shelf books
  app.get("/api/shelf-audits", requireAdmin, (_req, res) => {
    const defaults = readCapacityDefaultsFromDb(db);
    const rows = db.all<Record<string, any>>(
      `SELECT sa.*, c.code AS cab_code, c.main_subject AS cab_subject, c.shelves_count AS cab_shelves_count,
              c.width_cm AS cab_width_cm, c.height_cm AS cab_height_cm,
              c.wall_thickness_cm AS cab_wall_thickness_cm, c.shelf_thickness_cm AS cab_shelf_thickness_cm,
              c.internal_dividers AS cab_internal_dividers, c.shelf_widths_json AS cab_shelf_widths_json
       FROM shelf_audits sa
       LEFT JOIN cabinets c ON sa.cabinet_id = c.id AND c.deleted_at IS NULL
       ORDER BY CASE sa.status WHEN 'pending' THEN 0 WHEN 'calibrated' THEN 1 ELSE 2 END, sa.created_at DESC`
    );

    const audits = rows.map((r) => {
      const shelfNum = Math.max(1, Number(r.shelf_number) || 1);
      const cabInput = r.cabinet_id
        ? {
            width_cm: r.cab_width_cm,
            height_cm: r.cab_height_cm,
            shelves_count: r.cab_shelves_count,
            wall_thickness_cm: r.cab_wall_thickness_cm,
            shelf_thickness_cm: r.cab_shelf_thickness_cm,
            internal_dividers: r.cab_internal_dividers,
            shelf_widths_json: r.cab_shelf_widths_json,
          }
        : null;

      const effWidth = cabInput ? getEffectiveShelfWidthCm(cabInput, shelfNum, defaults) : { widthCm: 0, isMeasured: false };
      const capMetrics = cabInput ? computeCabinetCapacityMetrics(cabInput, defaults) : null;

      const liveShelfBooks = r.cabinet_id
        ? db.all<Record<string, any>>(
            `SELECT sync_id, barcode, title, volume, publisher, author, set_name, set_global_number,
                    format_size, thickness_mm, thickness_source, placement_orientation, status
             FROM books
             WHERE cabinet_id = ? AND shelf_number = ? AND deleted_at IS NULL
             ORDER BY set_name ASC, COALESCE(set_global_number, 999999) ASC, title ASC, barcode ASC`,
            r.cabinet_id,
            shelfNum
          )
        : [];

      const items = safeParseJson<AuditItemEntry[]>(r.audit_items_json, []);
      const caliperAnchors = safeParseJson<CaliperAnchorEntry[]>(r.caliper_anchors_json, []);
      const calibration = safeParseJson<Record<string, any>>(r.calibration_json, {});

      return {
        id: Number(r.id),
        source_relay_id: r.source_relay_id || null,
        cabinet_id: r.cabinet_id != null ? Number(r.cabinet_id) : null,
        cabinet_code: String(r.cab_code || r.cabinet_code || ""),
        cabinet_subject: String(r.cab_subject || ""),
        shelves_count: Number(r.cab_shelves_count || 1),
        shelf_number: shelfNum,
        reported_width_cm: r.reported_width_cm != null ? Number(r.reported_width_cm) : null,
        approved_width_cm: r.approved_width_cm != null ? Number(r.approved_width_cm) : null,
        current_effective_width_cm: effWidth.widthCm,
        is_width_measured: effWidth.isMeasured,
        usable_shelf_height_cm: capMetrics?.usableShelfHeightCm ?? null,
        image_rotation: Number(r.image_rotation || 0),
        has_image: Boolean(r.image_path && fs.existsSync(String(r.image_path))),
        audit_items: items,
        caliper_anchors: caliperAnchors,
        calibration,
        live_shelf_books: liveShelfBooks,
        status: String(r.status || "pending"),
        diff_applied_at: r.diff_applied_at || null,
        created_at: r.created_at,
        updated_at: r.updated_at || r.created_at,
      };
    });

    const pendingCount = audits.filter((a) => a.status === "pending").length;
    res.json({ audits, summary: { pendingCount } });
  });

  // Stream stored shelf audit image
  app.get("/api/shelf-audits/:id/image", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db.get<{ image_path: string }>(
      "SELECT image_path FROM shelf_audits WHERE id = ?",
      id
    );
    if (!row || !row.image_path || !fs.existsSync(row.image_path)) {
      return res.status(404).json({ error: "תמונת המדף לא נמצאה בדיסק" });
    }
    res.type(detectMimeFromExt(row.image_path));
    res.sendFile(path.resolve(row.image_path));
  });

  // Upload a shelf photo directly from PC into shelf_audits
  app.post("/api/shelf-audits/upload", requireAdmin, (req, res) => {
    const cabinetId = req.body?.cabinetId ? Number(req.body.cabinetId) : null;
    const shelfNumber = Math.max(1, Math.round(Number(req.body?.shelfNumber || 1)));
    const reportedWidthCmRaw = Number(req.body?.reportedWidthCm);
    const reportedWidthCm = Number.isFinite(reportedWidthCmRaw) && reportedWidthCmRaw > 0
      ? Math.round(reportedWidthCmRaw * 10) / 10
      : null;
    const rawB64 = String(req.body?.imageBase64 || "").trim();
    if (!rawB64) {
      return res.status(400).json({ error: "נדרשת תמונת מדף להעלאה" });
    }
    const cleanB64 = rawB64.includes(",") ? rawB64.split(",")[1] : rawB64;
    const cab = cabinetId
      ? db.get<{ id: number; code: string }>("SELECT id, code FROM cabinets WHERE id = ? AND deleted_at IS NULL", cabinetId)
      : undefined;
    if (!cab) {
      return res.status(400).json({ error: "יש לבחור ארון תקין מהמפה" });
    }

    const mimeMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,/i.exec(rawB64);
    const mimeLow = String(mimeMatch?.[1] || "").toLowerCase();
    const ext = mimeLow.includes("png") ? ".png" : mimeLow.includes("webp") ? ".webp" : ".jpg";
    const fileName = `pc_audit_${cab.id}_s${shelfNumber}_${Date.now()}${ext}`;
    const filePath = path.join(auditDir, fileName);
    fs.writeFileSync(filePath, Buffer.from(cleanB64, "base64"));

    const now = new Date().toISOString();
    const ins = db.run(
      `INSERT INTO shelf_audits (
        source_relay_id, cabinet_id, cabinet_code, shelf_number, reported_width_cm, approved_width_cm,
        image_path, image_rotation, audit_items_json, caliper_anchors_json, calibration_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, '[]', '[]', '{}', 'pending', ?, ?)`,
      `pcaudit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      cab.id,
      cab.code,
      shelfNumber,
      reportedWidthCm,
      reportedWidthCm,
      filePath,
      now,
      now
    );

    res.json({ ok: true, id: ins.lastInsertRowid });
  });

  // Apply Mobile Diff: shelf net width, mobile-added moves (resetting orientation), lying_top flags, caliper anchors
  app.post("/api/shelf-audits/:id/apply-diff", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db.get<Record<string, any>>("SELECT * FROM shelf_audits WHERE id = ?", id);
    if (!row) {
      return res.status(404).json({ error: "רשומת בדיקת המדף לא נמצאה" });
    }

    const approvedWidthRaw = Number(req.body?.approvedWidthCm ?? row.reported_width_cm);
    const approvedWidthCm =
      Number.isFinite(approvedWidthRaw) && approvedWidthRaw > 0
        ? Math.round(approvedWidthRaw * 10) / 10
        : null;
    const applyLocationMoves = req.body?.applyLocationMoves !== false;
    const applyLyingTopStates = req.body?.applyLyingTopStates !== false;
    const appendMissingNote = Boolean(req.body?.appendMissingNote);

    const items = safeParseJson<AuditItemEntry[]>(row.audit_items_json, []);
    const anchors = safeParseJson<CaliperAnchorEntry[]>(row.caliper_anchors_json, []);
    const cabId = row.cabinet_id != null ? Number(row.cabinet_id) : null;
    const shelfNum = Math.max(1, Number(row.shelf_number) || 1);
    const now = new Date().toISOString();
    const dateHe = now.slice(0, 10);

    let updatedWidth = false;
    let movedCount = 0;
    let orientationUpdatedCount = 0;
    let anchorsAppliedCount = 0;

    db.transaction(() => {
      // 1. Update cabinet per-shelf measured net width
      if (cabId && approvedWidthCm && approvedWidthCm > 0) {
        const cab = db.get<{ id: number; sync_id: string; shelf_widths_json: string }>(
          "SELECT id, sync_id, shelf_widths_json FROM cabinets WHERE id = ? AND deleted_at IS NULL",
          cabId
        );
        if (cab) {
          const currentMap = parseShelfWidthsJson(cab.shelf_widths_json);
          currentMap[String(shelfNum)] = approvedWidthCm;
          const nextJson = serializeShelfWidthsJson(currentMap);
          db.run(
            "UPDATE cabinets SET shelf_widths_json = ?, updated_at = ? WHERE id = ?",
            nextJson,
            now,
            cab.id
          );
          if (cab.sync_id) {
            enqueueSyncOutbox(db, "cabinet", cab.sync_id, "upsert", { id: cab.id });
          }
          updatedWidth = true;
        }
      }

      // 2. Apply item moves & placement orientation states
      for (const item of items) {
        const book = resolveBookForAuditItem(db, item);
        if (!book) continue;

        let nextCabId = book.cabinet_id != null ? Number(book.cabinet_id) : null;
        let nextShelf = book.shelf_number != null ? Number(book.shelf_number) : null;
        let nextOrientation =
          String(book.placement_orientation || "") === "lying_top" ? "lying_top" : "standing";
        let nextNotes = String(book.notes || "");
        let dirty = false;

        if (applyLocationMoves && cabId && (item.added_from_mobile || item.status_choice === "standing" || item.status_choice === "lying_top")) {
          if (nextCabId !== cabId || nextShelf !== shelfNum) {
            nextCabId = cabId;
            nextShelf = shelfNum;
            nextOrientation = "standing"; // reset orientation on location move
            movedCount++;
            dirty = true;
          }
        }

        if (applyLyingTopStates && (item.status_choice === "lying_top" || item.status_choice === "standing")) {
          if (nextOrientation !== item.status_choice) {
            nextOrientation = item.status_choice;
            orientationUpdatedCount++;
            dirty = true;
          }
        }

        if (appendMissingNote && item.status_choice === "missing") {
          const marker = `[לא נמצא בבדיקת מדף ${dateHe}]`;
          if (!nextNotes.includes(marker)) {
            nextNotes = nextNotes ? `${nextNotes} · ${marker}` : marker;
            dirty = true;
          }
        }

        if (dirty) {
          db.run(
            "UPDATE books SET cabinet_id = ?, shelf_number = ?, placement_orientation = ?, notes = ?, updated_at = ? WHERE barcode = ?",
            nextCabId,
            nextShelf,
            nextOrientation,
            nextNotes,
            now,
            book.barcode
          );
          if (book.sync_id) {
            enqueueSyncOutbox(db, "book", String(book.sync_id), "upsert", { barcode: book.barcode });
          }
        }
      }

      // 3. Apply caliper anchor measurements as 'manual' and sync to identical standing siblings on this shelf
      const liveBooksOnShelf = cabId
        ? db.all<Record<string, any>>(
            "SELECT * FROM books WHERE cabinet_id = ? AND shelf_number = ? AND deleted_at IS NULL",
            cabId,
            shelfNum
          )
        : [];

      for (const anchor of anchors) {
        const thick = Number(anchor.thickness_mm);
        if (!Number.isFinite(thick) || thick <= 0) continue;
        const anchorBook = resolveBookForAuditItem(db, anchor);
        if (!anchorBook) continue;

        db.run(
          "UPDATE books SET thickness_mm = ?, thickness_source = 'manual', updated_at = ? WHERE barcode = ?",
          Math.round(thick * 10) / 10,
          now,
          anchorBook.barcode
        );
        if (anchorBook.sync_id) {
          enqueueSyncOutbox(db, "book", String(anchorBook.sync_id), "upsert", { barcode: anchorBook.barcode });
        }
        anchorsAppliedCount++;

        const anchorKey = buildIdenticalCopyKey({
          title: String(anchorBook.title || ""),
          volume: String(anchorBook.volume || ""),
          publisher: String(anchorBook.publisher || ""),
        });
        if (anchorKey) {
          for (const sibling of liveBooksOnShelf) {
            if (sibling.barcode === anchorBook.barcode) continue;
            if (String(sibling.placement_orientation || "") === "lying_top") continue;
            const siblingKey = buildIdenticalCopyKey({
              title: String(sibling.title || ""),
              volume: String(sibling.volume || ""),
              publisher: String(sibling.publisher || ""),
            });
            if (siblingKey === anchorKey && String(sibling.thickness_source || "") !== "manual") {
              db.run(
                "UPDATE books SET thickness_mm = ?, thickness_source = 'manual', updated_at = ? WHERE barcode = ?",
                Math.round(thick * 10) / 10,
                now,
                sibling.barcode
              );
              if (sibling.sync_id) {
                enqueueSyncOutbox(db, "book", String(sibling.sync_id), "upsert", { barcode: sibling.barcode });
              }
              anchorsAppliedCount++;
            }
          }
        }
      }

      db.run(
        "UPDATE shelf_audits SET approved_width_cm = COALESCE(?, approved_width_cm), diff_applied_at = ?, updated_at = ? WHERE id = ?",
        approvedWidthCm,
        now,
        now,
        id
      );
    });

    notifyLocalMutation();
    res.json({
      ok: true,
      updatedWidth,
      approvedWidthCm,
      movedCount,
      orientationUpdatedCount,
      anchorsAppliedCount,
    });
  });

  // Save calibration geometry & calibrated book thicknesses
  app.post("/api/shelf-audits/:id/calibrate", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db.get<Record<string, any>>("SELECT * FROM shelf_audits WHERE id = ?", id);
    if (!row) {
      return res.status(404).json({ error: "רשומת בדיקת המדף לא נמצאה" });
    }

    const calibration =
      req.body?.calibration && typeof req.body.calibration === "object" ? req.body.calibration : {};
    const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    const approvedWidthRaw = Number(req.body?.approvedWidthCm);
    const approvedWidthCm =
      Number.isFinite(approvedWidthRaw) && approvedWidthRaw > 0
        ? Math.round(approvedWidthRaw * 10) / 10
        : null;
    const markCalibrated = req.body?.markCalibrated !== false;
    const now = new Date().toISOString();

    let updatedBooks = 0;
    let skippedManualBooks = 0;

    db.transaction(() => {
      if (row.cabinet_id && approvedWidthCm && approvedWidthCm > 0) {
        const cab = db.get<{ id: number; sync_id: string; shelf_widths_json: string }>(
          "SELECT id, sync_id, shelf_widths_json FROM cabinets WHERE id = ? AND deleted_at IS NULL",
          Number(row.cabinet_id)
        );
        if (cab) {
          const widthMap = parseShelfWidthsJson(cab.shelf_widths_json);
          widthMap[String(Math.max(1, Number(row.shelf_number) || 1))] = approvedWidthCm;
          db.run(
            "UPDATE cabinets SET shelf_widths_json = ?, updated_at = ? WHERE id = ?",
            serializeShelfWidthsJson(widthMap),
            now,
            cab.id
          );
          if (cab.sync_id) {
            enqueueSyncOutbox(db, "cabinet", cab.sync_id, "upsert", { id: cab.id });
          }
        }
      }

      for (const u of updates) {
        const barcode = String(u?.barcode || "").trim();
        if (!barcode) continue;
        const book = db.get<Record<string, any>>(
          "SELECT barcode, sync_id, thickness_mm, thickness_source, placement_orientation FROM books WHERE barcode = ? AND deleted_at IS NULL",
          barcode
        );
        if (!book) continue;

        const existingSource = String(book.thickness_source || "");
        const forceOverwriteManual = Boolean(u?.forceOverwriteManual);
        const nextOrientation =
          u?.placementOrientation === "lying_top"
            ? "lying_top"
            : u?.placementOrientation === "standing"
            ? "standing"
            : String(book.placement_orientation || "") === "lying_top"
            ? "lying_top"
            : "standing";

        const rawThick = u?.thicknessMm;
        const parsedThick =
          rawThick !== null && rawThick !== "" && Number.isFinite(Number(rawThick)) && Number(rawThick) > 0
            ? Math.round(Number(rawThick) * 10) / 10
            : null;

        let finalThick = parsedThick;
        let finalSource =
          finalThick == null
            ? ""
            : u?.thicknessSource === "manual" || u?.thicknessSource === "photo" || u?.thicknessSource === "bulk"
            ? String(u.thicknessSource)
            : "photo";

        // Enforce manual protection unless explicitly overridden
        if (existingSource === "manual" && !forceOverwriteManual && finalThick !== book.thickness_mm) {
          finalThick = book.thickness_mm != null ? Number(book.thickness_mm) : null;
          finalSource = "manual";
          skippedManualBooks++;
        } else {
          updatedBooks++;
        }

        db.run(
          "UPDATE books SET thickness_mm = ?, thickness_source = ?, placement_orientation = ?, updated_at = ? WHERE barcode = ?",
          finalThick,
          finalSource,
          nextOrientation,
          now,
          barcode
        );
        if (book.sync_id) {
          enqueueSyncOutbox(db, "book", String(book.sync_id), "upsert", { barcode });
        }
      }

      const nextRotation = Number.isFinite(Number(calibration.imageRotation))
        ? ((Math.round(Number(calibration.imageRotation) / 90) * 90) % 360 + 360) % 360
        : Number(row.image_rotation || 0);

      db.run(
        "UPDATE shelf_audits SET approved_width_cm = COALESCE(?, approved_width_cm), image_rotation = ?, calibration_json = ?, status = ?, updated_at = ? WHERE id = ?",
        approvedWidthCm,
        nextRotation,
        JSON.stringify(calibration),
        markCalibrated ? "calibrated" : String(row.status || "pending"),
        now,
        id
      );
    });

    notifyLocalMutation();
    res.json({ ok: true, updatedBooks, skippedManualBooks });
  });

  // Archive / Reopen / Delete
  app.post("/api/shelf-audits/:id/status", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const st = String(req.body?.status || "").trim();
    if (!["pending", "calibrated", "archived"].includes(st)) {
      return res.status(400).json({ error: "סטטוס לא תקין" });
    }
    const now = new Date().toISOString();
    db.run("UPDATE shelf_audits SET status = ?, updated_at = ? WHERE id = ?", st, now, id);
    res.json({ ok: true });
  });

  app.delete("/api/shelf-audits/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db.get<{ image_path: string }>("SELECT image_path FROM shelf_audits WHERE id = ?", id);
    db.run("DELETE FROM shelf_audits WHERE id = ?", id);
    if (row?.image_path) {
      try {
        const resolved = path.resolve(row.image_path);
        const resolvedDir = path.resolve(auditDir);
        if (resolved.startsWith(resolvedDir) && fs.existsSync(resolved)) {
          fs.unlinkSync(resolved);
        }
      } catch {
        // ignore file cleanup errors
      }
    }
    res.json({ ok: true });
  });
}
