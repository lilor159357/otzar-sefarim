import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { resetUnifiedShelfInDb, upsertUnifiedShelfInDb } from "../db/cabinetShelvesRepo.ts";
import { normalizeShelfNumber, parseShelfType } from "../../shared/torah/shelfModel.ts";

export function registerCabinetShelvesRoutes(
  app: Express,
  db: DbClient,
  notifyLocalMutation: () => void
): void {
  app.get("/api/cabinet-shelves", (_req, res) => {
    const rows = db.all(
      `SELECT cs.*, c.sync_id AS cabinet_sync_id, c.code AS cabinet_code
       FROM cabinet_shelves cs
       JOIN cabinets c ON cs.cabinet_id = c.id AND c.deleted_at IS NULL
       WHERE cs.deleted_at IS NULL
       ORDER BY c.code ASC, cs.shelf_number ASC`
    );
    res.json(rows);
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
    const lyingCm = rawLying != null && rawLying !== "" ? Number(rawLying) : 0;

    if (widthCm != null && (!Number.isFinite(widthCm) || widthCm <= 0 || widthCm > 1000)) {
      return res.status(400).json({ error: "רוחב מדף אינו תקין" });
    }
    if (freeCm != null && (!Number.isFinite(freeCm) || freeCm < 0)) {
      return res.status(400).json({ error: "שטח פנוי שנותר אינו תקין" });
    }
    if (standingCm != null && (!Number.isFinite(standingCm) || standingCm < 0)) {
      return res.status(400).json({ error: "אורך ספרים עומדים אינו תקין" });
    }
    if (!Number.isFinite(lyingCm) || lyingCm < 0) {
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
