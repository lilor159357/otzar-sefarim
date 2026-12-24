import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { isAdminRequest, requireAdmin } from "../auth/adminAuth.ts";
import { getAiPromptsConfig, hasConfiguredAiKeys, saveAiPromptsConfig } from "../ai/geminiService.ts";
import { saveUiPrefs, type UiPrefsSnapshot } from "../sync/releaseNotes.ts";
import type { OtzarFirebaseSyncService } from "../sync/firebaseSync.ts";

export interface HealthAndSettingsRouteDeps {
  db: DbClient;
  dataDir: string;
  appVersion: string;
  isElectron?: boolean;
  migratedFrom?: string | null;
  certSummary?: { loadedCount: number; mode: string } | null;
  getThemeSnapshot: () => UiPrefsSnapshot;
  getSyncService: () => OtzarFirebaseSyncService | null;
}

export function registerHealthAndSettingsRoutes(app: Express, deps: HealthAndSettingsRouteDeps): void {
  const { db, dataDir, appVersion, isElectron, migratedFrom, certSummary, getThemeSnapshot, getSyncService } = deps;

  // Health & DB verification
  app.get("/api/health", (_req, res) => {
    const books = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE deleted_at IS NULL")?.c ?? 0;
    const cabinets = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM cabinets WHERE deleted_at IS NULL")?.c ?? 0;
    const borrowers = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM borrowers WHERE deleted_at IS NULL")?.c ?? 0;
    const activeLoans = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM loans WHERE return_date IS NULL AND deleted_at IS NULL")?.c ?? 0;
    const printQueue = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE label_printed = 0 AND deleted_at IS NULL")?.c ?? 0;
    const aiQueue = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM ai_catalog_queue WHERE approval_status = 'pending' AND deleted_at IS NULL")?.c ?? 0;
    const recycleBooks = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE deleted_at IS NOT NULL AND deleted_at != ''")?.c ?? 0;
    const recycleAi = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM ai_catalog_queue WHERE deleted_at IS NOT NULL AND deleted_at != ''")?.c ?? 0;
    res.json({
      ok: true,
      driver: db.driverName,
      dbPath: db.dbPath,
      dataDir,
      isElectron: Boolean(isElectron),
      appVersion,
      migratedFrom: migratedFrom ?? null,
      certSummary: certSummary ?? null,
      counts: { books, cabinets, borrowers, activeLoans, printQueue, aiQueue, recycleBin: recycleBooks + recycleAi },
    });
  });

  // Settings API (filters sensitive keys for regular kiosk users)
  app.get("/api/settings", (req, res) => {
    const admin = isAdminRequest(req);
    const rows = db.all<{ key: string; value: string }>("SELECT key, value FROM settings");
    const publicKeys = new Set(["library_name", "default_loan_days", "theme_preset", "theme_mode", "map_entrance", "room_dimensions", "volume_notation_rules", "ignored_missing_volumes", "book_display_layout", "category_taxonomy", "default_wall_thickness_cm", "default_shelf_thickness_cm", "default_cabinet_height_cm"]);
    const out: Record<string, unknown> = {};
    const hasApiKey = hasConfiguredAiKeys(db);
    for (const r of rows) {
      if (r.key === "ai_api_key" || r.key === "ai_keys_pool") {
        if (!admin) continue;
      }
      if (r.key === "ai_keys_pool") continue;
      if (r.key === "admin_pin") continue;
      if (r.key === "firebase_password") continue;
      if (r.key === "bug_report_webhook_secret") continue;
      if (!admin && !publicKeys.has(r.key)) continue;
      try {
        if (r.value.startsWith("{") || r.value.startsWith("[")) {
          out[r.key] = JSON.parse(r.value);
        } else {
          out[r.key] = r.value;
        }
      } catch {
        out[r.key] = r.value;
      }
    }
    out.has_api_key = hasApiKey;
    res.json(out);
  });

  app.put("/api/settings", requireAdmin, (req, res) => {
    const body = req.body as Record<string, unknown>;
    if (!body || typeof body !== "object") {
      return res.status(400).json({ error: "גוף בקשה לא תקין" });
    }
    db.transaction(() => {
      for (const [key, val] of Object.entries(body)) {
        if (val === null) {
          db.run("DELETE FROM settings WHERE key = ?", key);
          continue;
        }
        const str = typeof val === "string" ? val : JSON.stringify(val);
        db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, str);
      }
    });
    if ("theme_preset" in body || "theme_mode" in body) {
      saveUiPrefs(dataDir, getThemeSnapshot());
    }
    if (["library_name", "default_loan_days", "map_entrance", "room_dimensions", "volume_notation_rules", "ignored_missing_volumes", "book_display_layout", "category_taxonomy", "default_wall_thickness_cm", "default_shelf_thickness_cm", "default_cabinet_height_cm"].some((k) => k in body)) {
      void getSyncService()?.pushLibraryMeta(true).catch(() => {});
    }
    res.json({ ok: true });
  });

  app.get("/api/ai/prompts", requireAdmin, (_req, res) => {
    res.json(getAiPromptsConfig(db));
  });

  app.put("/api/ai/prompts", requireAdmin, (req, res) => {
    const body = (req.body || {}) as { singleBookPrompt?: string | null; shelfSetPrompt?: string | null };
    const updated = saveAiPromptsConfig(db, {
      singleBookPrompt: body.singleBookPrompt,
      shelfSetPrompt: body.shelfSetPrompt,
    });
    res.json({ ok: true, ...updated });
  });

  // Read-only next barcode preview (used by Safe Book Duplication without advancing settings.next_barcode)
  app.get("/api/settings/preview-next-barcode", requireAdmin, (_req, res) => {
    const prefix = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'barcode_prefix'")?.value ?? "";
    let nextNum = Number.parseInt(db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'next_barcode'")?.value ?? "100001", 10) || 100001;
    while (db.get("SELECT barcode FROM books WHERE barcode = ?", prefix + String(nextNum))) {
      nextNum++;
    }
    res.json({ ok: true, nextBarcode: prefix + String(nextNum), numericValue: nextNum, prefix });
  });
}
