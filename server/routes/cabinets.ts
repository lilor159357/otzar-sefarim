import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox, newSyncId } from "../db/schema.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import type { StringsTranslateFn } from "../../shared/strings/engine.ts";
import { parseTagsSafe } from "../../shared/torah/tags.ts";
import { resolveNextLocationUpdatedAt } from "../../shared/torah/measuredShelfStale.ts";
import { parseShelfWidthsJson, parseSideWallMode, serializeShelfWidthsJson } from "../../shared/torah/cabinetCapacity.ts";
import {
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
  serializeAuthorsJson,
  serializeCategoriesJson,
  serializeTitlesJson,
} from "../../shared/torah/volumeAndCoverage.ts";

const toLockBit = (val: unknown): number => (val === true || val === 1 || val === "1" || val === "true" ? 1 : 0);

export function registerCabinetRoutes(app: Express, db: DbClient, t: StringsTranslateFn): void {
  // Cabinets API (Full CRUD + Batch Layout Save for 2D Editor)
  app.get("/api/cabinets", (_req, res) => {
    const rows = db.all(
      `SELECT c.*, (SELECT COUNT(*) FROM books b WHERE b.cabinet_id = c.id AND b.deleted_at IS NULL) AS books_count
       FROM cabinets c
       WHERE c.deleted_at IS NULL
       ORDER BY c.code ASC`
    );
    res.json(rows);
  });

  app.post("/api/cabinets", requireAdmin, (req, res) => {
    const { code, main_subject = "", shelves_count = 5, x = 60, y = 60, width = 160, height = 64, width_cm = null, depth_cm = null, height_cm = null, wall_thickness_cm = null, shelf_thickness_cm = null, internal_dividers = 0, left_wall_mode = "full", right_wall_mode = "full", shelf_widths_json = "{}", rotation = 0, lock_position = 0, lock_dimensions = 0 } = req.body || {};
    if (!code || !String(code).trim()) {
      return res.status(400).json({ error: "יש להזין קוד ארון" });
    }
    const parsedWidthCm = width_cm != null && width_cm !== "" && Number(width_cm) > 0 ? Number(width_cm) : null;
    const parsedDepthCm = depth_cm != null && depth_cm !== "" && Number(depth_cm) > 0 ? Number(depth_cm) : null;
    const parsedHeightCm = height_cm != null && height_cm !== "" && Number(height_cm) > 0 ? Number(height_cm) : null;
    const parsedWallThick = wall_thickness_cm != null && wall_thickness_cm !== "" && Number(wall_thickness_cm) >= 0 ? Number(wall_thickness_cm) : null;
    const parsedShelfThick = shelf_thickness_cm != null && shelf_thickness_cm !== "" && Number(shelf_thickness_cm) >= 0 ? Number(shelf_thickness_cm) : null;
    const parsedDividers = Math.max(0, Math.min(20, Math.round(Number(internal_dividers) || 0)));
    const parsedLeftWall = parseSideWallMode(left_wall_mode);
    const parsedRightWall = parseSideWallMode(right_wall_mode);
    const parsedShelfWidthsJson = serializeShelfWidthsJson(parseShelfWidthsJson(shelf_widths_json));
    try {
      const now = new Date().toISOString();
      const syncId = newSyncId();
      const info = db.run(
        `INSERT INTO cabinets (code, main_subject, shelves_count, x, y, width, height, width_cm, depth_cm, height_cm, wall_thickness_cm, shelf_thickness_cm, internal_dividers, left_wall_mode, right_wall_mode, shelf_widths_json, rotation, lock_position, lock_dimensions, sync_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        String(code).trim(),
        String(main_subject).trim(),
        Math.max(1, Math.min(30, Number(shelves_count) || 5)),
        Number(x) || 60,
        Number(y) || 60,
        Math.max(8, Number(width) || 160),
        Math.max(8, Number(height) || 64),
        parsedWidthCm,
        parsedDepthCm,
        parsedHeightCm,
        parsedWallThick,
        parsedShelfThick,
        parsedDividers,
        parsedLeftWall,
        parsedRightWall,
        parsedShelfWidthsJson,
        Number(rotation) || 0,
        toLockBit(lock_position),
        toLockBit(lock_dimensions),
        syncId,
        now
      );
      enqueueSyncOutbox(db, "cabinet", syncId, "upsert", { id: info.lastInsertRowid });
      const created = db.get("SELECT * FROM cabinets WHERE id = ?", info.lastInsertRowid);
      res.status(201).json(created);
    } catch (err: any) {
      if (String(err?.message || "").includes("UNIQUE")) {
        return res.status(409).json({ error: "קוד ארון זה כבר קיים במפה" });
      }
      res.status(500).json({ error: err?.message || "שגיאה ביצירת ארון" });
    }
  });

  app.put("/api/cabinets/layout/batch", requireAdmin, (req, res) => {
    const items = Array.isArray(req.body?.cabinets) ? req.body.cabinets : [];
    const now = new Date().toISOString();
    db.transaction(() => {
      for (const c of items) {
        const cabId = Number(c.id);
        const existingCab = db.get<{
          sync_id: string;
          width_cm: number | null;
          depth_cm: number | null;
          height_cm: number | null;
          wall_thickness_cm: number | null;
          shelf_thickness_cm: number | null;
          internal_dividers: number;
          left_wall_mode: string | null;
          right_wall_mode: string | null;
          lock_position: number;
          lock_dimensions: number;
        }>("SELECT sync_id, width_cm, depth_cm, height_cm, wall_thickness_cm, shelf_thickness_cm, internal_dividers, left_wall_mode, right_wall_mode, lock_position, lock_dimensions FROM cabinets WHERE id = ?", cabId);
        const wCm = c.width_cm != null && c.width_cm !== "" && Number(c.width_cm) > 0 ? Number(c.width_cm) : null;
        const dCm = c.depth_cm != null && c.depth_cm !== "" && Number(c.depth_cm) > 0 ? Number(c.depth_cm) : null;
        const hCm = "height_cm" in c ? (c.height_cm != null && c.height_cm !== "" && Number(c.height_cm) > 0 ? Number(c.height_cm) : null) : (existingCab?.height_cm ?? null);
        const wallThick = "wall_thickness_cm" in c ? (c.wall_thickness_cm != null && c.wall_thickness_cm !== "" && Number(c.wall_thickness_cm) >= 0 ? Number(c.wall_thickness_cm) : null) : (existingCab?.wall_thickness_cm ?? null);
        const shelfThick = "shelf_thickness_cm" in c ? (c.shelf_thickness_cm != null && c.shelf_thickness_cm !== "" && Number(c.shelf_thickness_cm) >= 0 ? Number(c.shelf_thickness_cm) : null) : (existingCab?.shelf_thickness_cm ?? null);
        const dividers = "internal_dividers" in c ? Math.max(0, Math.min(20, Math.round(Number(c.internal_dividers) || 0))) : (existingCab?.internal_dividers ?? 0);
        const leftWall = "left_wall_mode" in c ? parseSideWallMode(c.left_wall_mode) : parseSideWallMode(existingCab?.left_wall_mode);
        const rightWall = "right_wall_mode" in c ? parseSideWallMode(c.right_wall_mode) : parseSideWallMode(existingCab?.right_wall_mode);
        const lockPos = "lock_position" in c ? toLockBit(c.lock_position) : toLockBit(existingCab?.lock_position);
        const lockDim = "lock_dimensions" in c ? toLockBit(c.lock_dimensions) : toLockBit(existingCab?.lock_dimensions);
        db.run(
          `UPDATE cabinets
           SET code = ?, main_subject = ?, shelves_count = ?, x = ?, y = ?, width = ?, height = ?, width_cm = COALESCE(?, width_cm), depth_cm = COALESCE(?, depth_cm), height_cm = ?, wall_thickness_cm = ?, shelf_thickness_cm = ?, internal_dividers = ?, left_wall_mode = ?, right_wall_mode = ?, rotation = ?, lock_position = ?, lock_dimensions = ?, updated_at = ?
           WHERE id = ?`,
          String(c.code || "").trim(),
          String(c.main_subject || "").trim(),
          Math.max(1, Math.min(30, Number(c.shelves_count) || 5)),
          Number(c.x) || 0,
          Number(c.y) || 0,
          Math.max(8, Number(c.width) || 140),
          Math.max(8, Number(c.height) || 60),
          wCm,
          dCm,
          hCm,
          wallThick,
          shelfThick,
          dividers,
          leftWall,
          rightWall,
          Number(c.rotation) || 0,
          lockPos,
          lockDim,
          now,
          cabId
        );
        if (existingCab?.sync_id) enqueueSyncOutbox(db, "cabinet", existingCab.sync_id, "upsert", { id: cabId });
      }
    });
    res.json({ ok: true });
  });

  app.put("/api/cabinets/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const { code, main_subject = "", shelves_count = 5, x = 60, y = 60, width = 160, height = 64, width_cm, depth_cm, height_cm, wall_thickness_cm, shelf_thickness_cm, internal_dividers, left_wall_mode, right_wall_mode, shelf_widths_json, rotation = 0, lock_position, lock_dimensions } = req.body || {};
    if (!code || !String(code).trim()) {
      return res.status(400).json({ error: "יש להזין קוד ארון" });
    }
    const existingCab = db.get<{ width_cm: number | null; depth_cm: number | null; height_cm: number | null; wall_thickness_cm: number | null; shelf_thickness_cm: number | null; internal_dividers: number; left_wall_mode: string | null; right_wall_mode: string | null; shelf_widths_json: string; lock_position: number; lock_dimensions: number }>("SELECT width_cm, depth_cm, height_cm, wall_thickness_cm, shelf_thickness_cm, internal_dividers, left_wall_mode, right_wall_mode, shelf_widths_json, lock_position, lock_dimensions FROM cabinets WHERE id = ?", id);
    const parsedWidthCm = width_cm !== undefined ? (width_cm != null && width_cm !== "" && Number(width_cm) > 0 ? Number(width_cm) : null) : existingCab?.width_cm ?? null;
    const parsedDepthCm = depth_cm !== undefined ? (depth_cm != null && depth_cm !== "" && Number(depth_cm) > 0 ? Number(depth_cm) : null) : existingCab?.depth_cm ?? null;
    const parsedHeightCm = height_cm !== undefined ? (height_cm != null && height_cm !== "" && Number(height_cm) > 0 ? Number(height_cm) : null) : existingCab?.height_cm ?? null;
    const parsedWallThick = wall_thickness_cm !== undefined ? (wall_thickness_cm != null && wall_thickness_cm !== "" && Number(wall_thickness_cm) >= 0 ? Number(wall_thickness_cm) : null) : existingCab?.wall_thickness_cm ?? null;
    const parsedShelfThick = shelf_thickness_cm !== undefined ? (shelf_thickness_cm != null && shelf_thickness_cm !== "" && Number(shelf_thickness_cm) >= 0 ? Number(shelf_thickness_cm) : null) : existingCab?.shelf_thickness_cm ?? null;
    const parsedDividers = internal_dividers !== undefined ? Math.max(0, Math.min(20, Math.round(Number(internal_dividers) || 0))) : (existingCab?.internal_dividers ?? 0);
    const parsedLeftWall = left_wall_mode !== undefined ? parseSideWallMode(left_wall_mode) : parseSideWallMode(existingCab?.left_wall_mode);
    const parsedRightWall = right_wall_mode !== undefined ? parseSideWallMode(right_wall_mode) : parseSideWallMode(existingCab?.right_wall_mode);
    const parsedShelfWidthsJson = shelf_widths_json !== undefined ? serializeShelfWidthsJson(parseShelfWidthsJson(shelf_widths_json)) : serializeShelfWidthsJson(parseShelfWidthsJson(existingCab?.shelf_widths_json));
    const parsedLockPos = lock_position !== undefined ? toLockBit(lock_position) : toLockBit(existingCab?.lock_position);
    const parsedLockDim = lock_dimensions !== undefined ? toLockBit(lock_dimensions) : toLockBit(existingCab?.lock_dimensions);
    try {
      const now = new Date().toISOString();
      db.run(
        `UPDATE cabinets SET code = ?, main_subject = ?, shelves_count = ?, x = ?, y = ?, width = ?, height = ?, width_cm = ?, depth_cm = ?, height_cm = ?, wall_thickness_cm = ?, shelf_thickness_cm = ?, internal_dividers = ?, left_wall_mode = ?, right_wall_mode = ?, shelf_widths_json = ?, rotation = ?, lock_position = ?, lock_dimensions = ?, updated_at = ? WHERE id = ?`,
        String(code).trim(),
        String(main_subject).trim(),
        Math.max(1, Math.min(30, Number(shelves_count) || 5)),
        Number(x) || 0,
        Number(y) || 0,
        Math.max(8, Number(width) || 160),
        Math.max(8, Number(height) || 64),
        parsedWidthCm,
        parsedDepthCm,
        parsedHeightCm,
        parsedWallThick,
        parsedShelfThick,
        parsedDividers,
        parsedLeftWall,
        parsedRightWall,
        parsedShelfWidthsJson,
        Number(rotation) || 0,
        parsedLockPos,
        parsedLockDim,
        now,
        id
      );
      const updated = db.get<Record<string, unknown>>("SELECT * FROM cabinets WHERE id = ?", id);
      if (updated?.sync_id) enqueueSyncOutbox(db, "cabinet", String(updated.sync_id), "upsert", { id });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || t("errors.cabinetUpdateFailed") });
    }
  });

  app.delete("/api/cabinets/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.get<{ sync_id: string }>("SELECT sync_id FROM cabinets WHERE id = ?", id);
    const shelvesToDelete = db.all<{ sync_id: string }>(
      "SELECT sync_id FROM cabinet_shelves WHERE cabinet_id = ? AND deleted_at IS NULL",
      id
    );
    const delNow = new Date().toISOString();
    db.transaction(() => {
      for (const sh of shelvesToDelete) {
        if (sh.sync_id) {
          enqueueSyncOutbox(db, "cabinet_shelf", sh.sync_id, "delete", { deleted_at: delNow });
        }
      }
      if (existing?.sync_id) {
        enqueueSyncOutbox(db, "cabinet", existing.sync_id, "delete", { id, deleted_at: delNow });
      }
      db.run("DELETE FROM cabinets WHERE id = ?", id);
    });
    res.json({ ok: true });
  });

  app.post("/api/cabinets/:id/duplicate", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const orig = db.get<Record<string, unknown>>("SELECT * FROM cabinets WHERE id = ? AND deleted_at IS NULL", id);
    if (!orig) {
      return res.status(404).json({ error: "הארון לא נמצא" });
    }
    const copyBooks = Boolean(req.body?.copyBooks);
    const baseCode = String(req.body?.code || (String(orig.code || "ארון") + "-העתק")).trim();
    let newCode = baseCode;
    let suffix = 2;
    while (db.get("SELECT id FROM cabinets WHERE code = ?", newCode)) {
      newCode = `${baseCode}-${suffix}`;
      suffix++;
    }

    const now = new Date().toISOString();
    const cabSyncId = newSyncId();
    let newCabId = 0;
    let copiedBooksCount = 0;

    db.transaction(() => {
      const info = db.run(
        `INSERT INTO cabinets (code, main_subject, shelves_count, x, y, width, height, width_cm, depth_cm, height_cm, wall_thickness_cm, shelf_thickness_cm, internal_dividers, left_wall_mode, right_wall_mode, shelf_widths_json, rotation, lock_position, lock_dimensions, sync_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        newCode,
        String(orig.main_subject || ""),
        Math.max(1, Number(orig.shelves_count) || 5),
        (Number(orig.x) || 60) + 32,
        (Number(orig.y) || 60) + 32,
        Math.max(8, Number(orig.width) || 160),
        Math.max(8, Number(orig.height) || 64),
        orig.width_cm != null ? Number(orig.width_cm) : null,
        orig.depth_cm != null ? Number(orig.depth_cm) : null,
        orig.height_cm != null ? Number(orig.height_cm) : null,
        orig.wall_thickness_cm != null ? Number(orig.wall_thickness_cm) : null,
        orig.shelf_thickness_cm != null ? Number(orig.shelf_thickness_cm) : null,
        orig.internal_dividers != null ? Math.max(0, Math.round(Number(orig.internal_dividers))) : 0,
        parseSideWallMode(orig.left_wall_mode),
        parseSideWallMode(orig.right_wall_mode),
        serializeShelfWidthsJson(parseShelfWidthsJson(typeof orig.shelf_widths_json === "string" ? orig.shelf_widths_json : "{}")),
        Number(orig.rotation) || 0,
        0,
        toLockBit(orig.lock_dimensions),
        cabSyncId,
        now
      );
      newCabId = Number(info.lastInsertRowid);
      enqueueSyncOutbox(db, "cabinet", cabSyncId, "upsert", { id: newCabId });

      if (copyBooks) {
        const srcBooks = db.all<Record<string, unknown>>(
          "SELECT * FROM books WHERE cabinet_id = ? AND deleted_at IS NULL ORDER BY shelf_number ASC, barcode ASC",
          id
        );
        if (srcBooks.length > 0) {
          const prefix = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'barcode_prefix'")?.value ?? "";
          let nextNum = Number.parseInt(db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'next_barcode'")?.value ?? "100001", 10) || 100001;
          for (const b of srcBooks) {
            while (db.get("SELECT barcode FROM books WHERE barcode = ?", prefix + String(nextNum))) nextNum++;
            const code = prefix + String(nextNum);
            nextNum++;
            const bSyncId = newSyncId();
            const tagsArr = parseTagsSafe(b.tags);
            const dupBookAuthors = resolveBookAuthors({ author: String(b.author || ""), authors_json: String(b.authors_json || "[]") });
            const dupBookAuthorsJson = serializeAuthorsJson(dupBookAuthors);
            const dupBookTitles = resolveBookTitles({ title: String(b.title || ""), titles_json: String(b.titles_json || "[]") });
            const dupBookTitlesJson = serializeTitlesJson(dupBookTitles);
            const dupBookCategories = resolveBookCategories({ category: String(b.category || ""), categories_json: String(b.categories_json || "[]") });
            const dupBookCategoriesJson = serializeCategoriesJson(dupBookCategories);
            const norm = buildNormalizedBookSearch([
              code,
              String(b.title || ""),
              ...dupBookTitles,
              String(b.set_name || ""),
              String(b.sub_series || ""),
              String(b.author || ""),
              ...dupBookAuthors,
              String(b.volume || ""),
              String(b.coverage_range || ""),
              String(b.publisher || ""),
              String(b.pub_year || ""),
              String(b.edition || ""),
              String(b.category || ""),
              ...dupBookCategories,
              tagsArr.join(" "),
              String(b.notes || ""),
            ]);
            const dupShelf = b.shelf_number != null ? Number(b.shelf_number) : 1;
            const dupLocUpdatedAt = resolveNextLocationUpdatedAt({
              isNew: true,
              nextCabinetId: newCabId,
              nextShelfNumber: dupShelf,
              nowIso: now,
            });
            db.run(
              `INSERT INTO books (barcode, title, titles_json, set_name, sub_series, set_global_number, author, authors_json, volume, coverage_range, publisher, pub_year, edition, category, categories_json, tags, normalized_search, cabinet_id, shelf_number, notes, status, label_printed, created_at, format_size, thickness_mm, pages_count, barcode_status, location_updated_at, sync_id, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', 0, ?, ?, ?, ?, 'assigned', ?, ?, ?)`,
              code,
              dupBookTitles[0] || String(b.title || ""),
              dupBookTitlesJson,
              String(b.set_name || ""),
              String(b.sub_series || ""),
              b.set_global_number != null ? Number(b.set_global_number) : null,
              String(b.author || ""),
              dupBookAuthorsJson,
              String(b.volume || ""),
              String(b.coverage_range || ""),
              String(b.publisher || ""),
              String(b.pub_year || ""),
              String(b.edition || ""),
              dupBookCategories[0] || String(b.category || ""),
              dupBookCategoriesJson,
              JSON.stringify(tagsArr),
              norm,
              newCabId,
              dupShelf,
              String(b.notes || ""),
              now,
              String(b.format_size || ""),
              b.thickness_mm != null ? Number(b.thickness_mm) : null,
              b.pages_count != null ? Number(b.pages_count) : null,
              dupLocUpdatedAt,
              bSyncId,
              now
            );
            enqueueSyncOutbox(db, "book", bSyncId, "upsert", { barcode: code });
            copiedBooksCount++;
          }
          db.run("INSERT INTO settings (key, value) VALUES ('next_barcode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(nextNum));
        }
      }
    });

    const created = db.get("SELECT *, (SELECT COUNT(*) FROM books b WHERE b.cabinet_id = cabinets.id AND b.deleted_at IS NULL) AS books_count FROM cabinets WHERE id = ?", newCabId);
    res.status(201).json({ ok: true, cabinet: created, copiedBooksCount });
  });

  app.post("/api/cabinets/:id/shelves/action", requireAdmin, (req, res) => {
    const sourceCabId = Number(req.params.id);
    const sourceCab = db.get<Record<string, unknown>>("SELECT * FROM cabinets WHERE id = ? AND deleted_at IS NULL", sourceCabId);
    if (!sourceCab) {
      return res.status(404).json({ error: "הארון לא נמצא" });
    }
    const action = String(req.body?.action || "").trim();
    const now = new Date().toISOString();

    if (action === "add_shelf") {
      if (toLockBit(sourceCab.lock_dimensions) === 1) {
        return res.status(400).json({ error: "מידות הארון נעולות — יש לבטל את נעילת המידות לפני הוספת מדף" });
      }
      const nextCount = Math.min(30, (Number(sourceCab.shelves_count) || 5) + 1);
      db.run("UPDATE cabinets SET shelves_count = ?, updated_at = ? WHERE id = ?", nextCount, now, sourceCabId);
      if (sourceCab.sync_id) enqueueSyncOutbox(db, "cabinet", String(sourceCab.sync_id), "upsert", { id: sourceCabId });
      return res.json({ ok: true, shelves_count: nextCount });
    }

    const sourceShelf = Math.max(1, Number(req.body?.sourceShelf) || 1);
    const targetCabId = Number(req.body?.targetCabinetId || sourceCabId);
    const targetCab = db.get<Record<string, unknown>>("SELECT * FROM cabinets WHERE id = ? AND deleted_at IS NULL", targetCabId);
    if (!targetCab) {
      return res.status(404).json({ error: "ארון היעד לא נמצא" });
    }
    const targetShelf = Math.max(1, Math.min(Number(targetCab.shelves_count) || 5, Number(req.body?.targetShelf) || 1));
    const filterBarcodes: string[] | null = Array.isArray(req.body?.barcodes)
      ? req.body.barcodes.map((b: unknown) => String(b).trim()).filter(Boolean)
      : null;

    const matchingBooks = db.all<Record<string, unknown>>(
      "SELECT * FROM books WHERE cabinet_id = ? AND shelf_number = ? AND deleted_at IS NULL ORDER BY barcode ASC",
      sourceCabId,
      sourceShelf
    ).filter((b) => !filterBarcodes || filterBarcodes.includes(String(b.barcode)));

    if (action === "move_books") {
      db.transaction(() => {
        for (const b of matchingBooks) {
          const moved = Number(b.cabinet_id) !== targetCabId || Number(b.shelf_number) !== targetShelf;
          const nextLocUpdatedAt = resolveNextLocationUpdatedAt({
            prevCabinetId: b.cabinet_id != null ? Number(b.cabinet_id) : null,
            prevShelfNumber: b.shelf_number != null ? Number(b.shelf_number) : null,
            prevLocationUpdatedAt: b.location_updated_at ? String(b.location_updated_at) : null,
            prevCreatedAt: b.created_at ? String(b.created_at) : null,
            prevUpdatedAt: b.updated_at ? String(b.updated_at) : null,
            nextCabinetId: targetCabId,
            nextShelfNumber: targetShelf,
            nowIso: now,
          });
          db.run(
            moved
              ? "UPDATE books SET cabinet_id = ?, shelf_number = ?, placement_orientation = 'standing', location_updated_at = ?, updated_at = ? WHERE barcode = ?"
              : "UPDATE books SET cabinet_id = ?, shelf_number = ?, location_updated_at = ?, updated_at = ? WHERE barcode = ?",
            targetCabId,
            targetShelf,
            nextLocUpdatedAt,
            now,
            String(b.barcode)
          );
          if (b.sync_id) enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode: String(b.barcode) });
        }
      });
      return res.json({ ok: true, movedCount: matchingBooks.length });
    }

    if (action === "copy_books") {
      const prefix = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'barcode_prefix'")?.value ?? "";
      let nextNum = Number.parseInt(db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'next_barcode'")?.value ?? "100001", 10) || 100001;
      const createdBarcodes: string[] = [];
      db.transaction(() => {
        for (const b of matchingBooks) {
          while (db.get("SELECT barcode FROM books WHERE barcode = ?", prefix + String(nextNum))) nextNum++;
          const code = prefix + String(nextNum);
          nextNum++;
          const bSyncId = newSyncId();
          const tagsArr = parseTagsSafe(b.tags);
          const copyBookAuthors = resolveBookAuthors({ author: String(b.author || ""), authors_json: String(b.authors_json || "[]") });
          const copyBookAuthorsJson = serializeAuthorsJson(copyBookAuthors);
          const copyBookTitles = resolveBookTitles({ title: String(b.title || ""), titles_json: String(b.titles_json || "[]") });
          const copyBookTitlesJson = serializeTitlesJson(copyBookTitles);
          const copyBookCategories = resolveBookCategories({ category: String(b.category || ""), categories_json: String(b.categories_json || "[]") });
          const copyBookCategoriesJson = serializeCategoriesJson(copyBookCategories);
          const norm = buildNormalizedBookSearch([
            code,
            String(b.title || ""),
            ...copyBookTitles,
            String(b.set_name || ""),
            String(b.sub_series || ""),
            String(b.author || ""),
            ...copyBookAuthors,
            String(b.volume || ""),
            String(b.coverage_range || ""),
            String(b.publisher || ""),
            String(b.pub_year || ""),
            String(b.edition || ""),
            String(b.category || ""),
            ...copyBookCategories,
            tagsArr.join(" "),
            String(b.notes || ""),
          ]);
          const copyLocUpdatedAt = resolveNextLocationUpdatedAt({
            isNew: true,
            nextCabinetId: targetCabId,
            nextShelfNumber: targetShelf,
            nowIso: now,
          });
          db.run(
            `INSERT INTO books (barcode, title, titles_json, set_name, sub_series, set_global_number, author, authors_json, volume, coverage_range, publisher, pub_year, edition, category, categories_json, tags, normalized_search, cabinet_id, shelf_number, notes, status, label_printed, created_at, format_size, thickness_mm, pages_count, barcode_status, location_updated_at, sync_id, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', 0, ?, ?, ?, ?, 'assigned', ?, ?, ?)`,
            code,
            copyBookTitles[0] || String(b.title || ""),
            copyBookTitlesJson,
            String(b.set_name || ""),
            String(b.sub_series || ""),
            b.set_global_number != null ? Number(b.set_global_number) : null,
            String(b.author || ""),
            copyBookAuthorsJson,
            String(b.volume || ""),
            String(b.coverage_range || ""),
            String(b.publisher || ""),
            String(b.pub_year || ""),
            String(b.edition || ""),
            copyBookCategories[0] || String(b.category || ""),
            copyBookCategoriesJson,
            JSON.stringify(tagsArr),
            norm,
            targetCabId,
            targetShelf,
            String(b.notes || ""),
            now,
            String(b.format_size || ""),
            b.thickness_mm != null ? Number(b.thickness_mm) : null,
            b.pages_count != null ? Number(b.pages_count) : null,
            copyLocUpdatedAt,
            bSyncId,
            now
          );
          enqueueSyncOutbox(db, "book", bSyncId, "upsert", { barcode: code });
          createdBarcodes.push(code);
        }
        db.run("INSERT INTO settings (key, value) VALUES ('next_barcode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(nextNum));
      });
      return res.status(201).json({ ok: true, copiedCount: createdBarcodes.length, barcodes: createdBarcodes });
    }

    return res.status(400).json({ error: "פעולת מדף לא מוכרת" });
  });
}
