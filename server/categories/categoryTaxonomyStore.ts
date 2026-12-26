import type { DbClient } from "../db/adapter.ts";
import {
  CATEGORY_TAXONOMY_SETTING_KEY,
  categoryLookupKey,
  classifyLegacyEmunaMusar,
  getDefaultCategoryTaxonomy,
  mergeTagsDedupe,
  normalizeBookCategoriesWithTaxonomy,
  normalizeCategoryQuotes,
  resolveSingleCategory,
  sanitizeCategoryTaxonomy,
  type CategoryTaxonomyConfig,
} from "../../shared/torah/categoryTaxonomy.ts";
import { parseTagsSafe } from "../../shared/torah/tags.ts";
import {
  buildNormalizedBookSearch,
  enqueueSyncOutbox,
  newSyncId,
} from "../db/schema.ts";
import {
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
  serializeCategoriesJson,
} from "../../shared/torah/volumeAndCoverage.ts";
import { createBackupFile } from "../routes/updater.ts";

interface ActiveBookRow {
  barcode: string;
  title: string | null;
  titles_json: string | null;
  author: string | null;
  authors_json: string | null;
  set_name?: string | null;
  sub_series?: string | null;
  publisher: string | null;
  category: string | null;
  categories_json: string | null;
  volume: string | null;
  tags: string | null;
  notes: string | null;
  sync_id: string | null;
}

export interface CategoryCleanupBookDiff {
  barcode: string;
  title: string;
  author: string;
  setName: string;
  subSeries: string;
  beforeCategory: string;
  beforeCategories: string[];
  afterCategory: string;
  afterCategories: string[];
  tagsToAdd: string[];
  unrecognized: string[];
  reviewItems: Array<{ raw: string; note: string }>;
  changed: boolean;
}

export interface CategoryCleanupPreview {
  totalBooks: number;
  changedBooks: number;
  unchangedBooks: number;
  tagsAddedBooks: number;
  totalTagsAdded: number;
  unrecognizedBooks: number;
  reviewBooks: number;
  unrecognizedSummary: Array<{ value: string; count: number }>;
  diffs: CategoryCleanupBookDiff[];
  reviewDiffs: CategoryCleanupBookDiff[];
}

export interface LegacyEmunaPreviewItem {
  id: string;
  title: string;
  raw_text: string;
  legacy_shelf: string;
  currentCategory: string;
  suggestedTargets: string[];
  matchedKeywords: string[];
  preserveTag: string | null;
}

/**
 * Reads active category taxonomy from SQLite settings without writing anything on read.
 */
export function getCategoryTaxonomy(db: DbClient): CategoryTaxonomyConfig {
  try {
    const row = db.get<{ value: string }>(
      "SELECT value FROM settings WHERE key = ?",
      CATEGORY_TAXONOMY_SETTING_KEY
    );
    if (row?.value) {
      return sanitizeCategoryTaxonomy(JSON.parse(row.value));
    }
  } catch {
    // safe fallback to defaults
  }
  return getDefaultCategoryTaxonomy();
}

export function saveCategoryTaxonomy(
  db: DbClient,
  rawConfig: unknown,
  onMetaUpdated?: () => void
): CategoryTaxonomyConfig {
  const sanitized = sanitizeCategoryTaxonomy(rawConfig);
  const now = new Date().toISOString();
  const withTs: CategoryTaxonomyConfig = {
    ...sanitized,
    version: Math.max(1, sanitized.version),
    updatedAt: now,
  };
  db.run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    CATEGORY_TAXONOMY_SETTING_KEY,
    JSON.stringify(withTs)
  );
  onMetaUpdated?.();
  return withTs;
}

export function countBooksPerCategory(db: DbClient): Record<string, number> {
  const rows = db.all<{ category: string | null; categories_json: string | null }>(
    "SELECT category, categories_json FROM books WHERE deleted_at IS NULL OR deleted_at = ''"
  );
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const cats = resolveBookCategories({
      category: r.category || "",
      categories_json: r.categories_json || "[]",
    });
    const seen = new Set<string>();
    for (const c of cats) {
      const clean = c.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      counts[clean] = (counts[clean] || 0) + 1;
    }
  }
  return counts;
}

function serializeTagsForDb(rawExisting: string | null, merged: string[]): string {
  const s = String(rawExisting || "").trim();
  if (s.startsWith("[")) {
    return JSON.stringify(merged);
  }
  return merged.join(", ");
}

function updateBookCategoriesAndTags(
  db: DbClient,
  bk: ActiveBookRow,
  nextCategories: string[],
  nextTags: string[],
  now: string
): boolean {
  const primaryCategory = nextCategories[0] || "";
  if (!primaryCategory) return false;

  const nextJson = serializeCategoriesJson(nextCategories);
  const nextTagsStr = serializeTagsForDb(bk.tags, nextTags);
  const beforeCat = String(bk.category || "").trim();
  const beforeJson = String(bk.categories_json || "");
  const beforeTags = String(bk.tags || "");

  if (
    beforeCat === primaryCategory &&
    beforeJson === nextJson &&
    beforeTags === nextTagsStr
  ) {
    return false;
  }

  const titlesList = resolveBookTitles({
    title: bk.title || "",
    titles_json: bk.titles_json || "",
  });
  const authorsList = resolveBookAuthors({
    author: bk.author || "",
    authors_json: bk.authors_json || "",
  });
  const normSearch = buildNormalizedBookSearch([
    bk.barcode,
    bk.title || "",
    ...titlesList,
    bk.author || "",
    ...authorsList,
    bk.volume || "",
    bk.publisher || "",
    primaryCategory,
    ...nextCategories,
    nextTags.join(" "),
    bk.notes || "",
  ]);
  const syncId = bk.sync_id || newSyncId();

  db.run(
    `UPDATE books
     SET category = ?, categories_json = ?, tags = ?, normalized_search = ?,
         embedding = NULL, sync_id = ?, updated_at = ?
     WHERE barcode = ?`,
    primaryCategory,
    nextJson,
    nextTagsStr,
    normSearch,
    syncId,
    now,
    bk.barcode
  );
  enqueueSyncOutbox(db, "book", syncId, "upsert", { barcode: bk.barcode });
  return true;
}

export function buildCategoryCleanupPlan(
  db: DbClient,
  configOverride?: CategoryTaxonomyConfig
): CategoryCleanupPreview {
  const config = configOverride ? sanitizeCategoryTaxonomy(configOverride) : getCategoryTaxonomy(db);
  const books = db.all<ActiveBookRow>(
    `SELECT barcode, title, titles_json, author, authors_json, set_name, sub_series, publisher, category, categories_json, volume, tags, notes, sync_id
     FROM books
     WHERE deleted_at IS NULL OR deleted_at = ''
     ORDER BY title ASC, barcode ASC`
  );

  const diffs: CategoryCleanupBookDiff[] = [];
  const reviewDiffs: CategoryCleanupBookDiff[] = [];
  const unrecMap = new Map<string, number>();

  let changedBooks = 0;
  let tagsAddedBooks = 0;
  let totalTagsAdded = 0;
  let unrecognizedBooks = 0;
  let reviewBooks = 0;

  for (const bk of books) {
    const res = normalizeBookCategoriesWithTaxonomy(
      {
        category: bk.category,
        categories_json: bk.categories_json,
        tags: bk.tags,
      },
      config
    );

    const authorDisplay =
      resolveBookAuthors({
        author: bk.author || "",
        authors_json: bk.authors_json || "[]",
      }).join(", ") || String(bk.author || "").trim();
    const diff: CategoryCleanupBookDiff = {
      barcode: bk.barcode,
      title: String(bk.title || ""),
      author: authorDisplay,
      setName: String(bk.set_name || "").trim(),
      subSeries: String(bk.sub_series || "").trim(),
      beforeCategory: res.beforeCategory,
      beforeCategories: res.beforeCategories,
      afterCategory: res.primaryCategory,
      afterCategories: res.categories,
      tagsToAdd: res.tagsToAdd,
      unrecognized: res.unrecognized,
      reviewItems: res.reviewItems,
      changed: res.changed,
    };

    if (res.changed) {
      changedBooks++;
      diffs.push(diff);
    }
    if (res.tagsToAdd.length > 0) {
      tagsAddedBooks++;
      totalTagsAdded += res.tagsToAdd.length;
    }
    if (res.unrecognized.length > 0) {
      unrecognizedBooks++;
      for (const u of res.unrecognized) {
        unrecMap.set(u, (unrecMap.get(u) || 0) + 1);
      }
    }
    if (res.reviewItems.length > 0) {
      reviewBooks++;
      reviewDiffs.push(diff);
    }
  }

  return {
    totalBooks: books.length,
    changedBooks,
    unchangedBooks: books.length - changedBooks,
    tagsAddedBooks,
    totalTagsAdded,
    unrecognizedBooks,
    reviewBooks,
    unrecognizedSummary: [...unrecMap.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "he"))
      .map(([value, count]) => ({ value, count })),
    diffs,
    reviewDiffs,
  };
}

export function applyCategoryCleanup(
  db: DbClient,
  dataDir: string,
  options?: {
    barcodeOverrides?: Record<string, { categories: string[]; extraTags?: string[] }>;
    notifyLocalMutation?: () => void;
    config?: CategoryTaxonomyConfig;
  }
): {
  backupPath: string;
  updatedBooks: number;
  tagsAddedTotal: number;
  skippedUnchanged: number;
} {
  const config = options?.config ? sanitizeCategoryTaxonomy(options.config) : getCategoryTaxonomy(db);
  const overrides = options?.barcodeOverrides || {};
  const backupPath = createBackupFile(db, dataDir, "pre-category-cleanup");
  const now = new Date().toISOString();

  let updatedBooks = 0;
  let tagsAddedTotal = 0;
  let skippedUnchanged = 0;

  db.transaction(() => {
    const books = db.all<ActiveBookRow>(
      `SELECT barcode, title, titles_json, author, authors_json, publisher, category, categories_json, volume, tags, notes, sync_id
       FROM books
       WHERE deleted_at IS NULL OR deleted_at = ''`
    );

    for (const bk of books) {
      const ov = overrides[bk.barcode];
      let nextCategories: string[];
      let nextTags: string[];
      let addedCount = 0;

      if (ov && Array.isArray(ov.categories) && ov.categories.length > 0) {
        const cleanOvCats = Array.from(
          new Set(ov.categories.map((c) => normalizeCategoryQuotes(c)).filter(Boolean))
        );
        const existingTags = parseTagsSafe(bk.tags);
        const mergedRes = mergeTagsDedupe(existingTags, ov.extraTags || []);
        nextCategories = cleanOvCats;
        nextTags = mergedRes.merged;
        addedCount = mergedRes.added.length;
      } else {
        const res = normalizeBookCategoriesWithTaxonomy(
          {
            category: bk.category,
            categories_json: bk.categories_json,
            tags: bk.tags,
          },
          config
        );
        if (!res.changed) {
          skippedUnchanged++;
          continue;
        }
        nextCategories = res.categories;
        nextTags = res.mergedTags;
        addedCount = res.tagsToAdd.length;
      }

      if (nextCategories.length === 0) {
        skippedUnchanged++;
        continue;
      }

      const didUpdate = updateBookCategoriesAndTags(db, bk, nextCategories, nextTags, now);
      if (didUpdate) {
        updatedBooks++;
        tagsAddedTotal += addedCount;
      } else {
        skippedUnchanged++;
      }
    }
  });

  if (updatedBooks > 0) {
    try {
      options?.notifyLocalMutation?.();
    } catch {}
  }

  return { backupPath, updatedBooks, tagsAddedTotal, skippedUnchanged };
}

export function renameCanonicalCategory(
  db: DbClient,
  dataDir: string,
  params: {
    oldName: string;
    newName: string;
    updateBooks?: boolean;
    notifyLocalMutation?: () => void;
    onMetaUpdated?: () => void;
  }
): {
  taxonomy: CategoryTaxonomyConfig;
  updatedBooks: number;
  backupPath: string | null;
} {
  const oldNorm = normalizeCategoryQuotes(params.oldName);
  const newNorm = normalizeCategoryQuotes(params.newName);
  if (!oldNorm || !newNorm) {
    throw new Error("יש להזין שם קטגוריה ישן וחדש תקינים");
  }
  const oldKey = categoryLookupKey(oldNorm);
  const newKey = categoryLookupKey(newNorm);

  const current = getCategoryTaxonomy(db);
  const entryIdx = current.categories.findIndex((c) => categoryLookupKey(c.name) === oldKey);
  if (entryIdx === -1) {
    throw new Error("הקטגוריה שנבחרה לשינוי שם לא נמצאה");
  }
  if (
    oldKey !== newKey &&
    current.categories.some((c, i) => i !== entryIdx && categoryLookupKey(c.name) === newKey)
  ) {
    throw new Error("כבר קיימת קטגוריה תקנית בשם זה — השתמש בפעולת מיזוג");
  }

  const nextCategories = current.categories.map((c, i) =>
    i === entryIdx ? { ...c, name: newNorm } : { ...c }
  );
  const nextAliases = current.aliases.map((al) => ({
    ...al,
    targets: Array.from(
      new Set(
        al.targets.map((t) => (categoryLookupKey(t) === oldKey ? newNorm : t))
      )
    ),
  }));

  let backupPath: string | null = null;
  let updatedBooks = 0;

  if (params.updateBooks && oldNorm !== newNorm) {
    backupPath = createBackupFile(db, dataDir, "pre-category-cleanup");
    const now = new Date().toISOString();
    db.transaction(() => {
      const books = db.all<ActiveBookRow>(
        `SELECT barcode, title, titles_json, author, authors_json, publisher, category, categories_json, volume, tags, notes, sync_id
         FROM books
         WHERE deleted_at IS NULL OR deleted_at = ''`
      );
      for (const bk of books) {
        const cats = resolveBookCategories({
          category: bk.category || "",
          categories_json: bk.categories_json || "[]",
        });
        const hasMatch = cats.some((c) => categoryLookupKey(c) === oldKey);
        if (!hasMatch) continue;
        const replaced = Array.from(
          new Set(cats.map((c) => (categoryLookupKey(c) === oldKey ? newNorm : c)))
        );
        const tags = parseTagsSafe(bk.tags);
        if (updateBookCategoriesAndTags(db, bk, replaced, tags, now)) {
          updatedBooks++;
        }
      }
    });
  }

  const saved = saveCategoryTaxonomy(
    db,
    { ...current, categories: nextCategories, aliases: nextAliases },
    params.onMetaUpdated
  );
  if (updatedBooks > 0) {
    try {
      params.notifyLocalMutation?.();
    } catch {}
  }

  return { taxonomy: saved, updatedBooks, backupPath };
}

export function mergeAndDeleteCanonicalCategory(
  db: DbClient,
  dataDir: string,
  params: {
    sourceName: string;
    targetName: string;
    preserveSourceAsAlias?: boolean;
    preserveSourceAsTag?: boolean;
    updateBooks?: boolean;
    notifyLocalMutation?: () => void;
    onMetaUpdated?: () => void;
  }
): {
  taxonomy: CategoryTaxonomyConfig;
  updatedBooks: number;
  backupPath: string | null;
} {
  const srcNorm = normalizeCategoryQuotes(params.sourceName);
  const tgtNorm = normalizeCategoryQuotes(params.targetName);
  if (!srcNorm || !tgtNorm) {
    throw new Error("יש לבחור קטגוריית מקור וקטגוריית יעד");
  }
  const srcKey = categoryLookupKey(srcNorm);
  const tgtKey = categoryLookupKey(tgtNorm);
  if (srcKey === tgtKey) {
    throw new Error("אי אפשר למזג קטגוריה לתוך עצמה");
  }

  const current = getCategoryTaxonomy(db);
  if (current.categories.length <= 1) {
    throw new Error("חייבת להישאר לפחות קטגוריה תקנית אחת במערכת");
  }
  const hasSrc = current.categories.some((c) => categoryLookupKey(c.name) === srcKey);
  const targetEntry = current.categories.find((c) => categoryLookupKey(c.name) === tgtKey);
  if (!hasSrc) throw new Error("קטגוריית המקור לא נמצאה");
  if (!targetEntry) throw new Error("קטגוריית היעד לא נמצאה");

  const nextCategories = current.categories
    .filter((c) => categoryLookupKey(c.name) !== srcKey)
    .map((c, idx) => ({ ...c, order: idx + 1 }));

  const nextAliases = current.aliases.map((al) => ({
    ...al,
    targets: Array.from(
      new Set(
        al.targets.map((t) => (categoryLookupKey(t) === srcKey ? targetEntry.name : t))
      )
    ),
  }));

  if (params.preserveSourceAsAlias !== false) {
    const existingIdx = nextAliases.findIndex((al) => categoryLookupKey(al.from) === srcKey);
    const rule = {
      from: srcNorm,
      targets: [targetEntry.name],
      preserveAsTag: Boolean(params.preserveSourceAsTag),
    };
    if (existingIdx >= 0) nextAliases[existingIdx] = rule;
    else nextAliases.push(rule);
  }

  let backupPath: string | null = null;
  let updatedBooks = 0;

  if (params.updateBooks !== false) {
    backupPath = createBackupFile(db, dataDir, "pre-category-cleanup");
    const now = new Date().toISOString();
    db.transaction(() => {
      const books = db.all<ActiveBookRow>(
        `SELECT barcode, title, titles_json, author, authors_json, publisher, category, categories_json, volume, tags, notes, sync_id
         FROM books
         WHERE deleted_at IS NULL OR deleted_at = ''`
      );
      for (const bk of books) {
        const cats = resolveBookCategories({
          category: bk.category || "",
          categories_json: bk.categories_json || "[]",
        });
        if (!cats.some((c) => categoryLookupKey(c) === srcKey)) continue;
        const replaced = Array.from(
          new Set(cats.map((c) => (categoryLookupKey(c) === srcKey ? targetEntry.name : c)))
        );
        const existingTags = parseTagsSafe(bk.tags);
        const mergedTags = params.preserveSourceAsTag
          ? mergeTagsDedupe(existingTags, [srcNorm]).merged
          : existingTags;
        if (updateBookCategoriesAndTags(db, bk, replaced, mergedTags, now)) {
          updatedBooks++;
        }
      }
    });
  }

  const saved = saveCategoryTaxonomy(
    db,
    { ...current, categories: nextCategories, aliases: nextAliases },
    params.onMetaUpdated
  );
  if (updatedBooks > 0) {
    try {
      params.notifyLocalMutation?.();
    } catch {}
  }

  return { taxonomy: saved, updatedBooks, backupPath };
}

export function previewLegacyEmunaMusar(
  db: DbClient,
  mode: "auto" | "emuna" | "musar" | "both" = "auto"
): {
  totalEmunaMusar: number;
  bioCount: number;
  countsBySuggestion: Record<string, number>;
  items: LegacyEmunaPreviewItem[];
} {
  const rows = db.all<{
    id: string;
    title: string | null;
    raw_text: string | null;
    legacy_shelf: string | null;
    category: string | null;
    notes: string | null;
    tags: string | null;
  }>(
    `SELECT id, title, raw_text, legacy_shelf, category, notes, tags
     FROM legacy_import_items
     WHERE verify_status = 'pending' AND category IN ('אמונה ומוסר', 'ביוגרפיה ואישים')
     ORDER BY id ASC`
  );

  const cfg = getCategoryTaxonomy(db);
  const items: LegacyEmunaPreviewItem[] = [];
  const countsBySuggestion: Record<string, number> = {};
  let totalEmunaMusar = 0;
  let bioCount = 0;

  for (const r of rows) {
    const cat = String(r.category || "").trim();
    if (cat === "ביוגרפיה ואישים") {
      bioCount++;
      const res = resolveSingleCategory(cat, cfg);
      const targets = res.matched ? res.targets : ["ביוגרפיה והיסטוריה"];
      const key = targets.join(" + ");
      countsBySuggestion[key] = (countsBySuggestion[key] || 0) + 1;
      items.push({
        id: r.id,
        title: String(r.title || ""),
        raw_text: String(r.raw_text || ""),
        legacy_shelf: String(r.legacy_shelf || ""),
        currentCategory: cat,
        suggestedTargets: targets,
        matchedKeywords: [],
        preserveTag: "ביוגרפיה ואישים",
      });
      continue;
    }

    totalEmunaMusar++;
    let suggestedTargets: string[];
    let matchedKeywords: string[] = [];
    if (mode === "emuna") {
      suggestedTargets = ["אמונה ומחשבה"];
    } else if (mode === "musar") {
      suggestedTargets = ["מוסר ומידות"];
    } else if (mode === "both") {
      suggestedTargets = ["אמונה ומחשבה", "מוסר ומידות"];
    } else {
      const cls = classifyLegacyEmunaMusar(r);
      matchedKeywords = cls.matchedKeywords;
      suggestedTargets =
        cls.suggested === "אמונה ומחשבה"
          ? ["אמונה ומחשבה"]
          : cls.suggested === "מוסר ומידות"
          ? ["מוסר ומידות"]
          : ["אמונה ומחשבה", "מוסר ומידות"];
    }
    const key = suggestedTargets.join(" + ");
    countsBySuggestion[key] = (countsBySuggestion[key] || 0) + 1;
    items.push({
      id: r.id,
      title: String(r.title || ""),
      raw_text: String(r.raw_text || ""),
      legacy_shelf: String(r.legacy_shelf || ""),
      currentCategory: cat,
      suggestedTargets,
      matchedKeywords,
      preserveTag: "אמונה ומוסר",
    });
  }

  return { totalEmunaMusar, bioCount, countsBySuggestion, items };
}

export function applyLegacyEmunaMusar(
  db: DbClient,
  dataDir: string,
  options: {
    mode: "auto" | "emuna" | "musar" | "both";
    itemOverrides?: Record<string, string>;
    notifyLocalMutation?: () => void;
  }
): { backupPath: string; updatedItems: number } {
  const plan = previewLegacyEmunaMusar(db, options.mode);
  const overrides = options.itemOverrides || {};
  const backupPath = createBackupFile(db, dataDir, "pre-category-cleanup");
  const now = new Date().toISOString();
  let updatedItems = 0;

  db.transaction(() => {
    for (const item of plan.items) {
      const rawOv = overrides[item.id];
      const nextPrimary = rawOv
        ? normalizeCategoryQuotes(rawOv)
        : item.suggestedTargets[0] || "";
      if (!nextPrimary) continue;

      const existing = db.get<{ tags: string | null }>(
        "SELECT tags FROM legacy_import_items WHERE id = ?",
        item.id
      );
      const existingTags = parseTagsSafe(existing?.tags || "");
      const additions = [
        ...(item.preserveTag ? [item.preserveTag] : []),
        ...(item.suggestedTargets.length > 1 && !rawOv ? item.suggestedTargets.slice(1) : []),
      ];
      const mergedTags = mergeTagsDedupe(existingTags, additions).merged;
      const nextTagsStr = mergedTags.join(", ");

      db.run(
        `UPDATE legacy_import_items
         SET category = ?, tags = ?, updated_at = ?
         WHERE id = ? AND verify_status = 'pending'`,
        nextPrimary,
        nextTagsStr,
        now,
        item.id
      );
      updatedItems++;
    }
  });

  if (updatedItems > 0) {
    try {
      options.notifyLocalMutation?.();
    } catch {}
  }

  return { backupPath, updatedItems };
}
