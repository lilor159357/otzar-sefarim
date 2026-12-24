import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import {
  applyCategoryCleanup,
  applyLegacyEmunaMusar,
  buildCategoryCleanupPlan,
  countBooksPerCategory,
  getCategoryTaxonomy,
  mergeAndDeleteCanonicalCategory,
  previewLegacyEmunaMusar,
  renameCanonicalCategory,
  saveCategoryTaxonomy,
} from "../categories/categoryTaxonomyStore.ts";
import { getDefaultCategoryTaxonomy } from "../../shared/torah/categoryTaxonomy.ts";

interface MetaSyncHandle {
  pushLibraryMeta(markDirty?: boolean): Promise<void>;
}

export function registerCategoryTaxonomyRoutes(
  app: Express,
  db: DbClient,
  dataDir: string,
  notifyLocalMutation: () => void,
  getSyncService: () => MetaSyncHandle | null
): void {
  const pushMeta = () => {
    try {
      void getSyncService()?.pushLibraryMeta(true).catch(() => {});
    } catch {}
  };

  // Public read: used by catalog forms, autocomplete & kiosk filters
  app.get("/api/categories/taxonomy", (_req, res) => {
    const taxonomy = getCategoryTaxonomy(db);
    const counts = countBooksPerCategory(db);
    res.json({ ok: true, taxonomy, counts });
  });

  // Save full edited taxonomy (CRUD + aliases + order)
  app.put("/api/categories/taxonomy", requireAdmin, (req, res) => {
    try {
      const raw = (req.body as { taxonomy?: unknown })?.taxonomy ?? req.body;
      const saved = saveCategoryTaxonomy(db, raw, pushMeta);
      const counts = countBooksPerCategory(db);
      res.json({ ok: true, taxonomy: saved, counts });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "שמירת קטגוריות נכשלה" });
    }
  });

  // Reset taxonomy back to built-in 19 canonical categories + initial aliases (does NOT touch books)
  app.post("/api/categories/taxonomy/reset-defaults", requireAdmin, (_req, res) => {
    const saved = saveCategoryTaxonomy(db, getDefaultCategoryTaxonomy(), pushMeta);
    const counts = countBooksPerCategory(db);
    res.json({ ok: true, taxonomy: saved, counts });
  });

  // Rename canonical category (+ optional immediate update on books with backup)
  app.post("/api/categories/taxonomy/rename", requireAdmin, (req, res) => {
    try {
      const body = (req.body || {}) as {
        oldName?: string;
        newName?: string;
        updateBooks?: boolean;
      };
      const result = renameCanonicalCategory(db, dataDir, {
        oldName: String(body.oldName || ""),
        newName: String(body.newName || ""),
        updateBooks: body.updateBooks !== false,
        notifyLocalMutation,
        onMetaUpdated: pushMeta,
      });
      const counts = countBooksPerCategory(db);
      res.json({ ok: true, ...result, counts });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "שינוי שם הקטגוריה נכשל" });
    }
  });

  // Merge & delete canonical category into a mandatory target (prevents books without category)
  app.post("/api/categories/taxonomy/merge-delete", requireAdmin, (req, res) => {
    try {
      const body = (req.body || {}) as {
        sourceName?: string;
        targetName?: string;
        preserveSourceAsAlias?: boolean;
        preserveSourceAsTag?: boolean;
        updateBooks?: boolean;
      };
      const result = mergeAndDeleteCanonicalCategory(db, dataDir, {
        sourceName: String(body.sourceName || ""),
        targetName: String(body.targetName || ""),
        preserveSourceAsAlias: body.preserveSourceAsAlias !== false,
        preserveSourceAsTag: Boolean(body.preserveSourceAsTag),
        updateBooks: body.updateBooks !== false,
        notifyLocalMutation,
        onMetaUpdated: pushMeta,
      });
      const counts = countBooksPerCategory(db);
      res.json({ ok: true, ...result, counts });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "מיזוג הקטגוריה נכשל" });
    }
  });

  // Dry-run preview for full DB category cleanup (ZERO writes)
  app.get("/api/categories/cleanup/preview", requireAdmin, (_req, res) => {
    const preview = buildCategoryCleanupPlan(db);
    res.json({ ok: true, ...preview });
  });

  // Explicit apply with automatic SQLite backup (pre-category-cleanup)
  app.post("/api/categories/cleanup/apply", requireAdmin, (req, res) => {
    try {
      const body = (req.body || {}) as {
        barcodeOverrides?: Record<string, { categories: string[]; extraTags?: string[] }>;
      };
      const result = applyCategoryCleanup(db, dataDir, {
        barcodeOverrides: body.barcodeOverrides,
        notifyLocalMutation,
      });
      const counts = countBooksPerCategory(db);
      res.json({ ok: true, ...result, counts });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : "החלת ניקוי הקטגוריות נכשלה" });
    }
  });

  // Legacy import "אמונה ומוסר" / "ביוגרפיה ואישים" preview & apply
  app.get("/api/categories/legacy-emuna/preview", requireAdmin, (req, res) => {
    const rawMode = String(req.query.mode || "auto");
    const mode =
      rawMode === "emuna" || rawMode === "musar" || rawMode === "both" ? rawMode : "auto";
    const preview = previewLegacyEmunaMusar(db, mode);
    res.json({ ok: true, mode, ...preview });
  });

  app.post("/api/categories/legacy-emuna/apply", requireAdmin, (req, res) => {
    try {
      const body = (req.body || {}) as {
        mode?: string;
        itemOverrides?: Record<string, string>;
      };
      const mode =
        body.mode === "emuna" || body.mode === "musar" || body.mode === "both"
          ? body.mode
          : "auto";
      const result = applyLegacyEmunaMusar(db, dataDir, {
        mode,
        itemOverrides: body.itemOverrides,
        notifyLocalMutation,
      });
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : "עדכון קטגוריות הייבוא הישן נכשל" });
    }
  });
}
