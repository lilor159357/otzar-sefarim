import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox, newSyncId, normalizeHebrewText } from "../db/schema.ts";
import {
  cleanRabbinicTitles,
  hasAuthorHonorificOrGenericPrefix,
  joinAuthorsDisplay,
  normalizeAuthorFilterKey,
  normalizeAuthorsList,
  normalizeCategoriesList,
  pickPreferredUnifiedAuthorLabel,
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
  serializeAuthorsJson,
  serializeCategoriesJson,
} from "../../shared/torah/volumeAndCoverage.ts";

export type NormalizationField = "author" | "publisher" | "category";

const IGNORED_CLUSTERS_SETTING_KEY = "normalization_ignored_clusters";

interface ActiveBookRow {
  barcode: string;
  title: string;
  titles_json: string | null;
  author: string | null;
  authors_json: string | null;
  publisher: string | null;
  category: string | null;
  categories_json: string | null;
  volume: string | null;
  tags: string | null;
  notes: string | null;
  sync_id: string | null;
}

export interface NormalizationClusterItem {
  value: string;
  count: number;
}

export interface NormalizationCluster {
  id: string;
  signature: string;
  field: NormalizationField;
  reason: "honorific_diff" | "spelling_punctuation";
  reasonLabel: string;
  suggestedTarget: string;
  totalBooks: number;
  items: NormalizationClusterItem[];
}

function parsePrecisionPct(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 88;
  return Math.max(70, Math.min(100, Math.round(n)));
}

function damerauLevenshtein(a: string, b: string, maxDist = 2): number {
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  if (Math.abs(al - bl) > maxDist) return 99;
  const dp: number[][] = Array.from({ length: al + 1 }, () => new Array(bl + 1).fill(0));
  for (let i = 0; i <= al; i++) dp[i][0] = i;
  for (let j = 0; j <= bl; j++) dp[0][j] = j;
  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[al][bl];
}

function makeClusterSignature(field: NormalizationField, values: string[]): string {
  const uniqueSorted = Array.from(new Set(values.map((v) => v.trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, "he")
  );
  return `${field}::${uniqueSorted.join("||")}`;
}

function loadIgnoredSignatures(db: DbClient): Set<string> {
  try {
    const row = db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", IGNORED_CLUSTERS_SETTING_KEY);
    if (!row?.value) return new Set();
    const parsed = JSON.parse(row.value);
    if (Array.isArray(parsed)) {
      return new Set(parsed.map((x) => String(x || "").trim()).filter(Boolean));
    }
  } catch {}
  return new Set();
}

function saveIgnoredSignatures(db: DbClient, signatures: Set<string>): void {
  const serialized = JSON.stringify(Array.from(signatures).sort());
  db.run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    IGNORED_CLUSTERS_SETTING_KEY,
    serialized
  );
}

function normalizePublisherOrCategoryKey(val: string, field: "publisher" | "category"): string {
  let base = normalizeHebrewText(String(val || ""))
    .replace(/["״׳'`\u2018\u2019\u201C\u201D\-–—·•.,:;()/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (field === "publisher") {
    base = base.replace(/^(?:הוצאת\s+ספרים|הוצאת|דפוס|ספריית)\s+/, "").trim();
  }
  return base;
}

function parseTagsForSearch(raw: string | null): string {
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((t) => String(t || "").trim()).filter(Boolean).join(" ");
  } catch {}
  return String(raw).trim();
}

function scanFieldValues(db: DbClient, field: NormalizationField): Map<string, number> {
  const rows = db.all<ActiveBookRow>(
    `SELECT author, authors_json, publisher, category, categories_json
     FROM books
     WHERE deleted_at IS NULL`
  );
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (field === "author") {
      const authors = resolveBookAuthors({ author: row.author || "", authors_json: row.authors_json || "" });
      const seenInBook = new Set<string>();
      for (const raw of authors) {
        const clean = raw.trim();
        if (!clean || seenInBook.has(clean)) continue;
        seenInBook.add(clean);
        counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    } else if (field === "category") {
      const cats = resolveBookCategories({ category: row.category || "", categories_json: row.categories_json || "" });
      const seenInBook = new Set<string>();
      for (const raw of cats) {
        const clean = raw.trim();
        if (!clean || seenInBook.has(clean)) continue;
        seenInBook.add(clean);
        counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    } else {
      const pub = String(row.publisher || "").trim();
      if (pub) {
        counts.set(pub, (counts.get(pub) || 0) + 1);
      }
    }
  }
  return counts;
}

function buildClustersForField(
  db: DbClient,
  field: NormalizationField,
  precisionPct = 88
): {
  clusters: NormalizationCluster[];
  allValues: NormalizationClusterItem[];
  ignoredCount: number;
  precision: number;
} {
  const counts = scanFieldValues(db, field);
  const allValues: NormalizationClusterItem[] = Array.from(counts.entries())
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "he"));

  const ignoredSet = loadIgnoredSignatures(db);
  let ignoredCount = 0;
  for (const sig of ignoredSet) {
    if (sig.startsWith(`${field}::`)) ignoredCount++;
  }

  // Stage 1: exact normalized / honorific-stripped grouping
  const stage1Groups = new Map<string, NormalizationClusterItem[]>();
  for (const item of allValues) {
    const key =
      field === "author"
        ? normalizeAuthorFilterKey(item.value) || item.value.toLowerCase()
        : normalizePublisherOrCategoryKey(item.value, field) || item.value.toLowerCase();
    if (!key) continue;
    const arr = stage1Groups.get(key) || [];
    arr.push(item);
    stage1Groups.set(key, arr);
  }

  const rawClusters: Array<{
    items: NormalizationClusterItem[];
    reason: "honorific_diff" | "spelling_punctuation";
  }> = [];
  const singletonPool: Array<{ item: NormalizationClusterItem; cmpKey: string }> = [];

  for (const [cmpKey, groupItems] of stage1Groups.entries()) {
    if (groupItems.length >= 2) {
      let reason: "honorific_diff" | "spelling_punctuation" = "spelling_punctuation";
      if (field === "author") {
        const withHon = groupItems.some((x) => hasAuthorHonorificOrGenericPrefix(x.value));
        const withoutHon = groupItems.some((x) => !hasAuthorHonorificOrGenericPrefix(x.value));
        const coresDistinctHonorific = new Set(
          groupItems.map((x) => x.value.split(/\s+/)[0] || "")
        ).size > 1;
        if ((withHon && withoutHon) || coresDistinctHonorific) {
          reason = "honorific_diff";
        }
      }
      rawClusters.push({ items: groupItems, reason });
    } else if (groupItems.length === 1) {
      singletonPool.push({ item: groupItems[0], cmpKey });
    }
  }

  // Stage 2: Damerau-Levenshtein typo clustering controlled by precisionPct (70..100).
  // At 100%, Stage 2 is disabled so only exact normalized / honorific matches are grouped.
  const safePrecision = parsePrecisionPct(precisionPct);
  if (safePrecision < 100) {
    const threshold = safePrecision / 100;
    const maxDist = safePrecision >= 90 ? 1 : safePrecision >= 80 ? 2 : 3;
    const minFuzzyLen = safePrecision < 80 ? 5 : 6;
    const usedSingletons = new Set<number>();
    for (let i = 0; i < singletonPool.length; i++) {
      if (usedSingletons.has(i)) continue;
      const base = singletonPool[i];
      const baseCmp =
        field === "author"
          ? normalizeHebrewText(cleanRabbinicTitles(base.item.value)).replace(/\s+/g, " ").trim()
          : base.cmpKey;
      if (baseCmp.length < minFuzzyLen) continue;

      const matchedItems: NormalizationClusterItem[] = [base.item];
      for (let j = i + 1; j < singletonPool.length; j++) {
        if (usedSingletons.has(j)) continue;
        const cand = singletonPool[j];
        const candCmp =
          field === "author"
            ? normalizeHebrewText(cleanRabbinicTitles(cand.item.value)).replace(/\s+/g, " ").trim()
            : cand.cmpKey;
        if (candCmp.length < minFuzzyLen) continue;
        if (Math.abs(baseCmp.length - candCmp.length) > maxDist) continue;

        const dist = damerauLevenshtein(baseCmp, candCmp, maxDist);
        const maxLen = Math.max(baseCmp.length, candCmp.length);
        const sim = (maxLen - dist) / maxLen;
        const isMatch =
          dist <= maxDist &&
          (sim >= threshold || (safePrecision <= 88 && dist === 1 && maxLen >= 6));
        if (isMatch) {
          matchedItems.push(cand.item);
          usedSingletons.add(j);
        }
      }
      if (matchedItems.length >= 2) {
        usedSingletons.add(i);
        rawClusters.push({ items: matchedItems, reason: "spelling_punctuation" });
      }
    }
  }

  const clusters: NormalizationCluster[] = [];
  for (const rc of rawClusters) {
    const sortedItems = [...rc.items].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "he"));
    const signature = makeClusterSignature(
      field,
      sortedItems.map((x) => x.value)
    );
    if (ignoredSet.has(signature)) continue;

    const suggestedTarget =
      field === "author"
        ? pickPreferredUnifiedAuthorLabel(sortedItems.map((x) => [x.value, x.count])) || sortedItems[0].value
        : sortedItems[0].value;

    const totalBooks = sortedItems.reduce((sum, x) => sum + x.count, 0);
    clusters.push({
      id: signature,
      signature,
      field,
      reason: rc.reason,
      reasonLabel: rc.reason === "honorific_diff" ? "הבדלי תואר / כתיב" : "איות ופיסוק דומים",
      suggestedTarget,
      totalBooks,
      items: sortedItems,
    });
  }

  clusters.sort((a, b) => {
    if (a.reason !== b.reason) return a.reason === "honorific_diff" ? -1 : 1;
    return b.totalBooks - a.totalBooks || a.suggestedTarget.localeCompare(b.suggestedTarget, "he");
  });

  return { clusters, allValues, ignoredCount, precision: safePrecision };
}

export function registerNormalizationRoutes(
  app: Express,
  db: DbClient,
  onLocalMutation?: () => void
) {
  app.get("/api/maintenance/normalization/scan", requireAdmin, (req, res) => {
    const rawField = String(req.query.field || "author").trim();
    const field: NormalizationField =
      rawField === "publisher" || rawField === "category" ? rawField : "author";
    const precision = parsePrecisionPct(req.query.precision);
    const result = buildClustersForField(db, field, precision);
    res.json({
      ok: true,
      field,
      ...result,
    });
  });

  app.post("/api/maintenance/normalization/merge", requireAdmin, (req, res) => {
    const rawField = String(req.body?.field || "").trim();
    if (rawField !== "author" && rawField !== "publisher" && rawField !== "category") {
      return res.status(400).json({ error: "שדה לא תקין למיזוג" });
    }
    const field: NormalizationField = rawField;
    const fromValues: string[] = Array.isArray(req.body?.fromValues)
      ? Array.from(new Set(req.body.fromValues.map((v: unknown) => String(v ?? "").trim()).filter(Boolean)))
      : [];
    const targetValue = String(req.body?.targetValue ?? "").replace(/\s+/g, " ").trim();

    if (fromValues.length === 0) {
      return res.status(400).json({ error: "יש לבחור לפחות ערך מקור אחד לאיחוד" });
    }
    if (!targetValue) {
      return res.status(400).json({ error: "יש להזין ערך יעד תקני" });
    }

    const fromSet = new Set(fromValues);
    const now = new Date().toISOString();
    let updatedBooks = 0;

    db.transaction(() => {
      const books = db.all<ActiveBookRow>(
        `SELECT barcode, title, titles_json, author, authors_json, publisher, category, categories_json, volume, tags, notes, sync_id
         FROM books
         WHERE deleted_at IS NULL`
      );

      for (const bk of books) {
        let changed = false;
        let nextAuthorDisplay = String(bk.author || "").trim();
        let nextAuthors = resolveBookAuthors({ author: bk.author || "", authors_json: bk.authors_json || "" });
        let nextPublisher = String(bk.publisher || "").trim();
        let nextCategoryDisplay = String(bk.category || "").trim();
        let nextCategories = resolveBookCategories({ category: bk.category || "", categories_json: bk.categories_json || "" });

        if (field === "author") {
          const hadMatch = nextAuthors.some((a) => fromSet.has(a.trim()));
          if (hadMatch) {
            const replaced = nextAuthors.map((a) => (fromSet.has(a.trim()) ? targetValue : a.trim()));
            const normalized = normalizeAuthorsList(replaced);
            const joined = joinAuthorsDisplay(normalized);
            const jsonStr = serializeAuthorsJson(normalized);
            if (
              joined !== String(bk.author || "").trim() ||
              jsonStr !== String(bk.authors_json || "")
            ) {
              nextAuthors = normalized;
              nextAuthorDisplay = joined;
              changed = true;
            }
          }
        } else if (field === "category") {
          const hadMatch = nextCategories.some((c) => fromSet.has(c.trim()));
          if (hadMatch) {
            const replaced = nextCategories.map((c) => (fromSet.has(c.trim()) ? targetValue : c.trim()));
            const normalized = normalizeCategoriesList(replaced);
            const primaryCat = normalized[0] || "";
            const jsonStr = serializeCategoriesJson(normalized);
            if (
              primaryCat !== String(bk.category || "").trim() ||
              jsonStr !== String(bk.categories_json || "")
            ) {
              nextCategories = normalized;
              nextCategoryDisplay = primaryCat;
              changed = true;
            }
          }
        } else if (field === "publisher") {
          if (fromSet.has(nextPublisher) && nextPublisher !== targetValue) {
            nextPublisher = targetValue;
            changed = true;
          }
        }

        if (!changed) continue;

        const titlesList = resolveBookTitles({ title: bk.title || "", titles_json: bk.titles_json || "" });
        const normSearch = buildNormalizedBookSearch([
          bk.barcode,
          bk.title,
          ...titlesList,
          nextAuthorDisplay,
          ...nextAuthors,
          bk.volume,
          nextPublisher,
          nextCategoryDisplay,
          ...nextCategories,
          parseTagsForSearch(bk.tags),
          bk.notes,
        ]);
        const syncId = bk.sync_id || newSyncId();

        db.run(
          `UPDATE books
           SET author = ?, authors_json = ?, publisher = ?, category = ?, categories_json = ?,
               normalized_search = ?, sync_id = ?, updated_at = ?
           WHERE barcode = ?`,
          nextAuthorDisplay,
          serializeAuthorsJson(nextAuthors),
          nextPublisher,
          nextCategoryDisplay,
          serializeCategoriesJson(nextCategories),
          normSearch,
          syncId,
          now,
          bk.barcode
        );

        enqueueSyncOutbox(db, "book", syncId, "upsert", { barcode: bk.barcode });
        updatedBooks++;
      }
    });

    if (updatedBooks > 0) {
      try {
        onLocalMutation?.();
      } catch {}
    }

    res.json({ ok: true, updatedBooks, field, targetValue });
  });

  app.post("/api/maintenance/normalization/ignore", requireAdmin, (req, res) => {
    const action = String(req.body?.action || "ignore").trim();
    const rawField = String(req.body?.field || "").trim();
    const field: NormalizationField | null =
      rawField === "author" || rawField === "publisher" || rawField === "category" ? rawField : null;

    const ignored = loadIgnoredSignatures(db);

    if (action === "reset") {
      if (field) {
        for (const sig of Array.from(ignored)) {
          if (sig.startsWith(`${field}::`)) ignored.delete(sig);
        }
      } else {
        ignored.clear();
      }
      saveIgnoredSignatures(db, ignored);
      return res.json({ ok: true, remaining: ignored.size });
    }

    if (!field) {
      return res.status(400).json({ error: "שדה לא תקין" });
    }
    const values: string[] = Array.isArray(req.body?.values)
      ? req.body.values.map((v: unknown) => String(v ?? "").trim()).filter(Boolean)
      : [];
    if (values.length < 2) {
      return res.status(400).json({ error: "נדרשים לפחות שני ערכים להתעלמות מאשכול" });
    }

    const sig = makeClusterSignature(field, values);
    ignored.add(sig);
    saveIgnoredSignatures(db, ignored);
    res.json({ ok: true, signature: sig });
  });
}
