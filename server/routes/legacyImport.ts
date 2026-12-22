import express, { type Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import {
  getAllLegacyImportItems,
  getLegacyImportItemsByIds,
  getLegacyImportStats,
  listLegacyImportItems,
  listLegacyShelvesSummary,
  loadLegacyImportFromContent,
  loadLegacyImportFromDataJs,
  processLegacyVerifyRequest,
  resolveLegacyDataJsPath,
  safeMergeLegacyRows,
  type LegacyImportItemDto,
  type LegacyVerifyAction,
} from "../legacyImport/legacyImportRepo.ts";

export interface LegacyImportSyncBridge {
  isConnected(): boolean;
  pushLegacyImportItems(items: LegacyImportItemDto[]): Promise<{ pushed: number }>;
  pullLegacyImportItemsFromCloud(): Promise<{ pulled: number; inserted: number; updated: number; skipped: number }>;
  getLegacyPendingRequestCount(): number;
  getDesktopDeviceId(): string;
  isLegacyVerifyProcessorEnabled(): boolean;
  setLegacyVerifyProcessorEnabled(enabled: boolean): void;
}

export function registerLegacyImportRoutes(
  app: Express,
  db: DbClient,
  rootDir: string,
  notifyLocalMutation: () => void,
  getSyncService: () => LegacyImportSyncBridge | null,
  dataDir?: string
): void {
  app.get("/api/legacy-import/summary", requireAdmin, (_req, res) => {
    const stats = getLegacyImportStats(db);
    const shelves = listLegacyShelvesSummary(db);
    const sync = getSyncService();
    const dataJsPathFound = resolveLegacyDataJsPath(rootDir, dataDir);
    res.json({
      stats,
      shelves,
      dataJsExists: Boolean(dataJsPathFound),
      dataJsPathFound,
      connected: Boolean(sync?.isConnected()),
      pendingSyncRequests: sync?.getLegacyPendingRequestCount() ?? 0,
      desktopDeviceId: sync?.getDesktopDeviceId() ?? "local",
      processorEnabled: sync ? sync.isLegacyVerifyProcessorEnabled() : true,
    });
  });

  app.get("/api/legacy-import/context", requireAdmin, (req, res) => {
    const rawIds = typeof req.query.ids === "string" ? req.query.ids : "";
    const ids = Array.from(new Set(rawIds.split(",").map((x) => x.trim()).filter(Boolean)));
    const items = getLegacyImportItemsByIds(db, ids);
    let pendingSiblingCount = 0;
    if (items.length > 0 && items[0].set_name) {
      const placeholders = items.map(() => "?").join(",");
      const row = db.get<{ c: number }>(
        `SELECT COUNT(*) AS c FROM legacy_import_items WHERE set_name = ? AND legacy_shelf = ? AND verify_status = 'pending' AND id NOT IN (${placeholders})`,
        items[0].set_name,
        items[0].legacy_shelf,
        ...items.map((x) => x.id)
      );
      pendingSiblingCount = Number(row?.c || 0);
    }
    res.json({ items, pendingSiblingCount });
  });

  app.post("/api/legacy-import/processor-mode", requireAdmin, (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const sync = getSyncService();
    db.run(
      "INSERT INTO settings (key, value) VALUES ('legacy_verify_processor_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      enabled ? "1" : "0"
    );
    sync?.setLegacyVerifyProcessorEnabled(enabled);
    res.json({
      ok: true,
      processorEnabled: enabled,
      desktopDeviceId: sync?.getDesktopDeviceId() ?? "local",
    });
  });

  app.post("/api/legacy-import/pull-cloud", requireAdmin, async (_req, res) => {
    const sync = getSyncService();
    if (!sync?.isConnected()) {
      return res.status(503).json({ error: "לא מחובר ל-Firebase כרגע" });
    }
    try {
      const result = await sync.pullLegacyImportItemsFromCloud();
      res.json({
        ok: true,
        ...result,
        stats: getLegacyImportStats(db),
        shelves: listLegacyShelvesSummary(db),
      });
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message || "שגיאה במשיכת legacy_import_items מהענן") });
    }
  });

  app.get("/api/legacy-import/items", requireAdmin, (req, res) => {
    const shelf = typeof req.query.shelf === "string" ? req.query.shelf : "all";
    const status = typeof req.query.status === "string" ? req.query.status : "all";
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const onlyCandidates = req.query.onlyCandidates === "1" || req.query.onlyCandidates === "true";
    const limit = Number(req.query.limit) || 80;
    const offset = Number(req.query.offset) || 0;
    const data = listLegacyImportItems(db, { shelf, status, q, onlyCandidates, limit, offset });
    res.json(data);
  });

  app.post(
    "/api/legacy-import/load",
    requireAdmin,
    express.json({ limit: "20mb" }),
    async (req, res) => {
      const body = (req.body && typeof req.body === "object") ? req.body : {};
      const uploadedContent = typeof body.content === "string" ? body.content : "";
      const uploadedRows = Array.isArray(body.rows) ? body.rows : null;
      const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "";
      const foundPath = resolveLegacyDataJsPath(rootDir, dataDir);
      try {
        let result;
        let sourceLabel = "";
        if (uploadedContent.trim()) {
          result = loadLegacyImportFromContent(db, uploadedContent);
          sourceLabel = fileName || "קובץ שנבחר ידנית";
        } else if (uploadedRows) {
          const validRows = uploadedRows.filter((x: unknown): x is Record<string, unknown> => Boolean(x && typeof x === "object" && (x as any).id));
          result = safeMergeLegacyRows(db, validRows);
          sourceLabel = fileName || "מערך רשומות";
        } else {
          if (!foundPath) {
            return res.status(404).json({ error: "לא נמצא data.js אוטומטי במחשב זה — ניתן לבחור קובץ ידנית" });
          }
          result = loadLegacyImportFromDataJs(db, foundPath);
          sourceLabel = foundPath;
        }
        let cloudPushed = 0;
        const sync = getSyncService();
        if (sync?.isConnected() && result.changedIds.length > 0) {
          try {
            const changed = getLegacyImportItemsByIds(db, result.changedIds);
            const pushRes = await sync.pushLegacyImportItems(changed);
            cloudPushed = pushRes.pushed;
          } catch (err: any) {
            console.warn("[LegacyImport] Cloud push after load failed:", err?.message || err);
          }
        }
        res.json({
          ok: true,
          ...result,
          cloudPushed,
          sourceLabel,
          dataJsExists: Boolean(foundPath),
          dataJsPathFound: foundPath,
          stats: getLegacyImportStats(db),
          shelves: listLegacyShelvesSummary(db),
        });
      } catch (err: any) {
        res.status(400).json({ error: String(err?.message || "שגיאה בטעינת data.js / JSON") });
      }
    }
  );

  app.post("/api/legacy-import/push-all", requireAdmin, async (_req, res) => {
    const sync = getSyncService();
    if (!sync?.isConnected()) {
      return res.status(503).json({ error: "לא מחובר ל-Firebase כרגע — התחבר בהגדרות ונסה שוב" });
    }
    try {
      const all = getAllLegacyImportItems(db);
      const pushRes = await sync.pushLegacyImportItems(all);
      res.json({ ok: true, pushed: pushRes.pushed, total: all.length });
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message || "שגיאה בסנכרון legacy_import_items לענן") });
    }
  });

  app.post("/api/legacy-import/items/:id/action", requireAdmin, async (req, res) => {
    const id = String(req.params.id || "").trim();
    const body = req.body || {};
    const action = String(body.action || "") as LegacyVerifyAction;
    if (!["verify", "missing", "skip", "pending", "update_fields"].includes(action)) {
      return res.status(400).json({ error: "פעולה לא תקינה" });
    }
    const requestId =
      typeof body.request_id === "string" && body.request_id.trim()
        ? body.request_id.trim()
        : `desk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const result = processLegacyVerifyRequest(db, {
      request_id: requestId,
      item_id: id,
      action,
      copies: body.copies != null ? Number(body.copies) : undefined,
      cabinet_id: body.cabinet_id != null && body.cabinet_id !== "" ? Number(body.cabinet_id) : undefined,
      cabinet_code: typeof body.cabinet_code === "string" ? body.cabinet_code : undefined,
      shelf_number: body.shelf_number != null && body.shelf_number !== "" ? Number(body.shelf_number) : undefined,
      author: typeof body.author === "string" ? body.author : undefined,
      publisher: typeof body.publisher === "string" ? body.publisher : undefined,
      pub_year: typeof body.pub_year === "string" ? body.pub_year : undefined,
      title: typeof body.title === "string" ? body.title : undefined,
      notes_append: typeof body.notes_append === "string" ? body.notes_append : undefined,
      apply_to_set: Boolean(body.apply_to_set),
      device_id: "desktop",
    });

    if (!result.ok) {
      return res.status(400).json({ error: result.error || "שגיאה בביצוע הפעולה" });
    }

    if (result.createdBarcodes.length > 0) {
      notifyLocalMutation();
    }

    const sync = getSyncService();
    let cloudPushed = 0;
    if (sync?.isConnected() && result.updatedItems.length > 0) {
      try {
        const pr = await sync.pushLegacyImportItems(result.updatedItems);
        cloudPushed = pr.pushed;
      } catch (err: any) {
        console.warn("[LegacyImport] Cloud push after action failed:", err?.message || err);
      }
    }

    res.json({
      ...result,
      cloudPushed,
      stats: getLegacyImportStats(db),
      shelves: listLegacyShelvesSummary(db),
    });
  });
}