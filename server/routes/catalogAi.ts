import type { Express } from "express";
import fs from "fs";
import path from "path";
import type { DbClient } from "../db/adapter.ts";
import { resolveQueueRetryDecision } from "../ai/aiQueueRetry.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox, newSyncId } from "../db/schema.ts";
import { fallbackT, type StringsTranslateFn } from "../../shared/strings/engine.ts";
import { getLegacyImportItemsByIds } from "../legacyImport/legacyImportRepo.ts";
import {
  applyLegacyEnrichmentAfterQueueApprove,
  buildLegacySetAiContextPrompt,
  buildLegacySingleAiContextPrompt,
  parseLegacySetIdsField,
  type LegacyResolutionPayload,
} from "../legacyImport/legacyAiBridge.ts";
import {
  analyzeBookCoverImage,
  analyzeShelfSetImages,
  enrichBookWithGoogleSearch,
  buildBookEmbeddingText,
  float32ToBlob,
  formatGeminiError,
  generateTextEmbedding,
  getAiConfig,
  getAiKeyPoolPublicStatus,
  listSupportedGeminiModels,
  markApiKeySlowCooldown,
  reanalyzeApprovedBook,
  testGeminiModel,
  saveAiKeyPool,
  testGeminiConnection,
  testSinglePoolKey,
  type ExistingSetContext,
  type ExtractedBookMetadata,
  type ExtractedShelfSet,
} from "../ai/geminiService.ts";
import { findAuthorityMatch } from "../search/torahAuthority.ts";
import { computeSharedSetTags, filterSharedSetTags, parseTagsSafe } from "../../shared/torah/tags.ts";
import { preserveRelayCopiesCount } from "../../shared/torah/relayCopies.ts";
import {
  preserveRelayShelfMeasuredMeta,
  resolveNextLocationUpdatedAt,
  resolveRelaySessionMeasuredTarget,
} from "../../shared/torah/measuredShelfStale.ts";
import { shouldAttachSetFallbackLocation } from "../../shared/torah/continueSetLocation.ts";
import { normalizeShelfSetVolumeRow, resolveShelfSetBookTitle, selectApprovableShelfSetRows } from "../../shared/torah/shelfSetRows.ts";
import {
  compareSetBooks,
  computeMissingSetSlots,
  dedupeRedundantTitles,
  inferDominantCoverageUnit,
  isVolumeRedundantWithGlobalRange,
  joinAuthorsDisplay,
  normalizeAuthorsList,
  normalizeCategoriesList,
  normalizeCoverageRange,
  normalizeGlobalNumberRange,
  normalizeTitlesList,
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
  serializeAuthorsJson,
  serializeCategoriesJson,
  serializeTitlesJson,
  shouldSuppressSingleVolumeLabel,
  splitTrailingVolumeFromSubSeries,
  stripOverlappingSubSeriesFromTitle,
  stripOverlappingVolumeFromTitle,
  type CoverageUnit,
} from "../../shared/torah/volumeAndCoverage.ts";

function resolvePayloadAuthors(obj: { authors?: unknown; authors_json?: unknown; author?: unknown }): {
  authors: string[];
  authorsJson: string;
  authorDisplay: string;
} {
  const authors = Array.isArray(obj.authors)
    ? normalizeAuthorsList(obj.authors)
    : resolveBookAuthors({
        authors_json: typeof obj.authors_json === "string" ? obj.authors_json : undefined,
        author: obj.author != null ? String(obj.author) : "",
      });
  return {
    authors,
    authorsJson: serializeAuthorsJson(authors),
    authorDisplay: joinAuthorsDisplay(authors),
  };
}

function cleanupAiExtractedTitles(item: ExtractedBookMetadata): void {
  const vol = String(item.volume || "").trim();
  const rawPrimary = String(item.title || "").trim();
  const cleanedPrimary = vol ? stripOverlappingVolumeFromTitle(rawPrimary, vol).cleanedTitle : rawPrimary;
  const rawList = Array.isArray(item.titles) ? item.titles : [];
  const cleanedList = rawList.map((t) => (vol ? stripOverlappingVolumeFromTitle(String(t || ""), vol).cleanedTitle : String(t || "")));
  const finalTitles = dedupeRedundantTitles(
    [...(cleanedPrimary ? [cleanedPrimary] : []), ...cleanedList],
    {
      volume: vol,
      sub_series: String(item.sub_series || "").trim(),
      set_name: String(item.set_name || "").trim(),
    }
  );
  item.title = finalTitles[0] || cleanedPrimary;
  item.titles = finalTitles.length > 0 ? finalTitles : (item.title ? [item.title] : []);
}

function resolvePayloadTitles(obj: { titles?: unknown; titles_json?: unknown; title?: unknown }): {
  titles: string[];
  titlesJson: string;
  primaryTitle: string;
} {
  const titles = Array.isArray(obj.titles)
    ? normalizeTitlesList(obj.titles)
    : resolveBookTitles({
        titles_json: typeof obj.titles_json === "string" ? obj.titles_json : undefined,
        title: obj.title != null ? String(obj.title) : "",
      });
  return {
    titles,
    titlesJson: serializeTitlesJson(titles),
    primaryTitle: titles[0] || (obj.title != null ? String(obj.title).trim() : ""),
  };
}

function resolvePayloadCategories(obj: { categories?: unknown; categories_json?: unknown; category?: unknown }): {
  categories: string[];
  categoriesJson: string;
  primaryCategory: string;
} {
  const categories = Array.isArray(obj.categories)
    ? normalizeCategoriesList(obj.categories)
    : resolveBookCategories({
        categories_json: typeof obj.categories_json === "string" ? obj.categories_json : undefined,
        category: obj.category != null ? String(obj.category) : "",
      });
  return {
    categories,
    categoriesJson: serializeCategoriesJson(categories),
    primaryCategory: categories[0] || "",
  };
}

function applyAuthorAuthorityMatches(
  db: DbClient,
  rawAuthors: string[]
): {
  authors: string[];
  authorDisplay: string;
  authority_unified?: { field: string; original: string; matched: string };
  authority_suggestion?: { field: string; suggestion: string; confidence: number };
  canonical_author?: string;
} {
  const nextAuthors: string[] = [];
  let authority_unified: { field: string; original: string; matched: string } | undefined;
  let authority_suggestion: { field: string; suggestion: string; confidence: number } | undefined;
  let canonical_author: string | undefined;

  for (const a of normalizeAuthorsList(rawAuthors)) {
    const authMatch = findAuthorityMatch(db, "author", a);
    if (authMatch) {
      if (authMatch.confidence === "high") {
        if (!authority_unified) {
          authority_unified = { field: "author", original: a, matched: authMatch.match };
          canonical_author = authMatch.match;
        }
        nextAuthors.push(authMatch.match);
        continue;
      } else if (!authority_suggestion) {
        authority_suggestion = {
          field: "author",
          suggestion: authMatch.match,
          confidence: Math.round(authMatch.score * 100),
        };
      }
    }
    nextAuthors.push(a);
  }

  const deduped = normalizeAuthorsList(nextAuthors);
  return {
    authors: deduped,
    authorDisplay: joinAuthorsDisplay(deduped),
    authority_unified,
    authority_suggestion,
    canonical_author,
  };
}

const RETENTION_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
let isQueueWorkerRunning = false;
const activeQueueAborts = new Map<
  number,
  { controller: AbortController; reason?: "manual_refresh" | "timeout" | "deleted"; activeApiKey?: string }
>();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseTags(raw: unknown): string[] {
  return parseTagsSafe(raw);
}

function detectMimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

function parseExtraImages(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? p.map((x) => String(x || "")).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseSpineVolumes(
  raw: unknown
): Array<{ volume: string; sub_series?: string; set_global_number?: number | null; set_global_end?: number | null; coverage_range?: string; copiesCount: number; notes?: string }> {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

function getItemImagePaths(row: { image_path?: unknown; extra_images_json?: unknown }): string[] {
  const first = String(row.image_path || "").trim();
  const extras = parseExtraImages(row.extra_images_json);
  return [first, ...extras].filter(Boolean);
}

function normEditionToken(val?: string | null): string {
  return String(val || "")
    .trim()
    .toLowerCase()
    .replace(/^(הוצאת|מכון|מהדורת|מהדורה|דפוס)\s+/g, "")
    .replace(/["'״׳()\[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function editionsConflict(a?: string | null, b?: string | null): boolean {
  const na = normEditionToken(a);
  const nb = normEditionToken(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return false;
  return true;
}

function disambiguateSetNameWithEdition(
  db: DbClient,
  setName: string,
  edition?: string | null,
  publisher?: string | null
): string {
  const cleanSet = String(setName || "").trim();
  if (!cleanSet) return "";
  const rawQual = String(edition || publisher || "")
    .replace(/^(הוצאת|מכון|מהדורת)\s+/i, "")
    .trim();
  if (!rawQual) return cleanSet;

  if (/\([^)]{2,40}\)$/.test(cleanSet)) return cleanSet;

  const candidateQualified = `${cleanSet} (${rawQual})`;
  const existingQualRow = db.get<{ set_name: string }>(
    "SELECT set_name FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL LIMIT 1",
    candidateQualified
  );
  if (existingQualRow?.set_name) return String(existingQualRow.set_name).trim();

  const existingRows = db.all<{ edition: string; publisher: string }>(
    "SELECT edition, publisher FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 10",
    cleanSet
  );
  if (existingRows.length > 0) {
    const hasMatch = existingRows.some((r) => {
      const sameEd = edition && r.edition && !editionsConflict(edition, r.edition);
      const samePub = publisher && r.publisher && !editionsConflict(publisher, r.publisher);
      return sameEd || samePub;
    });
    if (hasMatch) return cleanSet;

    const hasConflict = existingRows.some((r) => {
      const edConf = edition && r.edition && editionsConflict(edition, r.edition);
      const pubConf = publisher && r.publisher && editionsConflict(publisher, r.publisher);
      return edConf || pubConf;
    });
    if (hasConflict) {
      return candidateQualified;
    }
  }
  return cleanSet;
}

function readIgnoredMissingSet(db: DbClient): Set<string> {
  const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'ignored_missing_volumes'")?.value;
  if (!raw) return new Set<string>();
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return new Set(arr.map((x) => String(x || "").trim()).filter(Boolean));
    }
  } catch {}
  return new Set<string>();
}

function resolveSetPreferredCoverageUnit(db: DbClient, setName: string): CoverageUnit {
  const clean = String(setName || "").trim();
  if (!clean) return "any";
  const rows = db.all<{ coverage_range: string }>(
    "SELECT coverage_range FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL AND COALESCE(coverage_range, '') <> ''",
    clean
  );
  return inferDominantCoverageUnit(rows.map((r) => r.coverage_range));
}

function lookupExistingSetContext(
  db: DbClient,
  setName: string,
  edition?: string | null,
  publisher?: string | null
): ExistingSetContext | undefined {
  const clean = String(setName || "").trim();
  if (!clean) return undefined;
  const resolvedName = disambiguateSetNameWithEdition(db, clean, edition, publisher);
  const row = db.get<{
    set_name: string;
    author: string;
    authors_json: string;
    publisher: string;
    pub_year: string;
    edition: string;
    category: string;
    categories_json: string;
    tags: string;
  }>(
    "SELECT set_name, author, authors_json, publisher, pub_year, edition, category, categories_json, tags, cabinet_id, shelf_number FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1",
    resolvedName
  );
  if (!row) return undefined;
  const canonicalSetName = String(row.set_name || resolvedName).trim();
  const sampleRows = db.all<{
    title: string;
    sub_series: string;
    volume: string;
    coverage_range: string;
    set_global_number: number | null;
    set_global_end: number | null;
    tags: string;
  }>(
    "SELECT title, sub_series, volume, coverage_range, set_global_number, set_global_end, tags FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL ORDER BY updated_at DESC",
    canonicalSetName
  );
  const seen = new Set<string>();
  const samplePatterns: Array<{ title: string; sub_series: string; volume: string; coverage_range?: string }> = [];
  for (const sr of sampleRows) {
    const t = String(sr.title || "").trim();
    const s = String(sr.sub_series || "").trim();
    const v = String(sr.volume || "").trim();
    const cov = String(sr.coverage_range || "").trim();
    const key = t + "|" + s + "|" + v;
    if (seen.has(key)) continue;
    seen.add(key);
    samplePatterns.push({ title: t, sub_series: s, volume: v, coverage_range: cov });
    if (samplePatterns.length >= 5) break;
  }
  const dominantCoverageUnit = inferDominantCoverageUnit(sampleRows.map((r) => r.coverage_range));
  const ignoredKeys = readIgnoredMissingSet(db);
  const missingSlots = computeMissingSetSlots(
    sampleRows.map((r) => ({
      barcode: String((r as any).barcode || ""),
      title: String(r.title || ""),
      set_name: canonicalSetName,
      sub_series: String(r.sub_series || ""),
      volume: String(r.volume || ""),
      coverage_range: String(r.coverage_range || ""),
      set_global_number: r.set_global_number != null ? Number(r.set_global_number) : null,
      set_global_end: r.set_global_end != null ? Number(r.set_global_end) : null,
    })),
    canonicalSetName,
    ignoredKeys
  )
    .filter((s) => !s.ignored && s.kind !== "anomaly")
    .map((s) => ({
      subSeries: s.subSeries,
      suggestedVolume: s.suggestedVolume,
      suggestedGlobalNumber: s.suggestedGlobalNumber,
      index: s.index,
    }));

  const ctxAuthors = resolveBookAuthors({ author: row.author, authors_json: row.authors_json });
  const ctxCategories = resolveBookCategories({ category: row.category, categories_json: row.categories_json });
  return {
    set_name: canonicalSetName,
    author: joinAuthorsDisplay(ctxAuthors) || String(row.author || "").trim(),
    authors: ctxAuthors,
    publisher: String(row.publisher || "").trim(),
    pub_year: String(row.pub_year || "").trim(),
    edition: String(row.edition || "").trim(),
    category: ctxCategories[0] || String(row.category || "").trim(),
    categories: ctxCategories,
    tags: computeSharedSetTags(sampleRows, canonicalSetName),
    cabinet_id: (row as any).cabinet_id ? Number((row as any).cabinet_id) : null,
    shelf_number: typeof (row as any).shelf_number === "number" ? Number((row as any).shelf_number) : null,
    dominantCoverageUnit,
    existingBooksSnapshot: sampleRows.slice(0, 40).map((r) => ({
      sub_series: String(r.sub_series || ""),
      volume: String(r.volume || ""),
      coverage_range: String(r.coverage_range || ""),
      set_global_number: r.set_global_number != null ? Number(r.set_global_number) : null,
      set_global_end: r.set_global_end != null ? Number(r.set_global_end) : null,
    })),
    missingSlots,
    samplePatterns,
  };
}

function isDiskFileStillReferenced(db: DbClient, filePath: string, excludeQueueId?: number): boolean {
  const clean = String(filePath || "").trim();
  if (!clean) return false;
  const nowIso = new Date().toISOString();
  const imgRef = db.get<{ c: number }>(
    `SELECT COUNT(*) AS c FROM book_images bi
     LEFT JOIN books b ON b.barcode = bi.book_barcode
     WHERE bi.file_path = ?
       AND (
         (bi.deleted_at IS NULL AND bi.expires_at > ?)
         OR (b.barcode IS NOT NULL AND b.deleted_at IS NOT NULL)
       )`,
    clean,
    nowIso
  );
  if ((imgRef?.c ?? 0) > 0) return true;

  const qRows = db.all<{ id: number; image_path: string; extra_images_json: string }>(
    `SELECT id, image_path, extra_images_json FROM ai_catalog_queue
     WHERE (approval_status = 'pending' AND deleted_at IS NULL)
        OR deleted_at IS NOT NULL`
  );
  for (const r of qRows) {
    if (excludeQueueId != null && r.id === excludeQueueId) continue;
    if (getItemImagePaths(r).includes(clean)) return true;
  }
  return false;
}

function safeUnlinkIfOrphaned(db: DbClient, filePath: string, excludeQueueId?: number): number {
  const clean = String(filePath || "").trim();
  if (!clean || isDiskFileStillReferenced(db, clean, excludeQueueId)) return 0;
  if (fs.existsSync(clean)) {
    try {
      const st = fs.statSync(clean);
      fs.unlinkSync(clean);
      return st.size;
    } catch {}
  }
  return 0;
}

function purgeExpiredRecycleAndImages(db: DbClient): void {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cutoffIso = new Date(nowMs - RETENTION_DAYS_MS).toISOString();

  const expiredImages = db.all<{ id: number; file_path: string }>(
    "SELECT id, file_path FROM book_images WHERE expires_at <= ? OR deleted_at IS NOT NULL",
    nowIso
  );
  if (expiredImages.length > 0) {
    db.transaction(() => {
      for (const img of expiredImages) {
        db.run("DELETE FROM book_images WHERE id = ?", img.id);
      }
    });
    for (const img of expiredImages) {
      safeUnlinkIfOrphaned(db, img.file_path);
    }
  }

  const expiredBooks = db.all<{ barcode: string }>(
    "SELECT barcode FROM books WHERE deleted_at IS NOT NULL AND deleted_at != '' AND deleted_at <= ?",
    cutoffIso
  );
  if (expiredBooks.length > 0) {
    const orphanPaths: string[] = [];
    db.transaction(() => {
      for (const bk of expiredBooks) {
        const imgs = db.all<{ file_path: string }>("SELECT file_path FROM book_images WHERE book_barcode = ?", bk.barcode);
        for (const im of imgs) orphanPaths.push(im.file_path);
        db.run("DELETE FROM book_images WHERE book_barcode = ?", bk.barcode);
        db.run("DELETE FROM books WHERE barcode = ?", bk.barcode);
      }
    });
    for (const p of orphanPaths) safeUnlinkIfOrphaned(db, p);
  }

  const expiredQueue = db.all<{ id: number; image_path: string; extra_images_json: string }>(
    `SELECT id, image_path, extra_images_json FROM ai_catalog_queue
     WHERE deleted_at IS NOT NULL AND deleted_at != ''
       AND (
         (recycle_expires_at IS NOT NULL AND recycle_expires_at != '' AND recycle_expires_at <= ?)
         OR ((recycle_expires_at IS NULL OR recycle_expires_at = '') AND deleted_at <= ?)
       )`,
    nowIso,
    cutoffIso
  );
  if (expiredQueue.length > 0) {
    const qPaths: string[] = [];
    db.transaction(() => {
      for (const q of expiredQueue) {
        for (const p of getItemImagePaths(q)) qPaths.push(p);
        db.run("DELETE FROM ai_catalog_queue WHERE id = ?", q.id);
      }
    });
    for (const p of qPaths) safeUnlinkIfOrphaned(db, p);
  }
}

export function registerCatalogAiRoutes(
  app: Express,
  db: DbClient,
  dataDir: string,
  onSyncTrigger?: () => void,
  t: StringsTranslateFn = fallbackT,
  getSyncService?: () => { isConnected(): boolean; pushLegacyImportItems(items: any[]): Promise<{ pushed: number }> } | null
) {
  const aiImagesDir = path.join(dataDir, "ai_images");
  fs.mkdirSync(aiImagesDir, { recursive: true });

  try {
    db.run(
      "UPDATE ai_catalog_queue SET processing_status = 'pending', processing_started_at = NULL WHERE processing_status = 'processing' AND deleted_at IS NULL"
    );
    purgeExpiredRecycleAndImages(db);
  } catch {}
  const retentionTimer = setInterval(() => {
    try { purgeExpiredRecycleAndImages(db); } catch {}
  }, 12 * 60 * 60 * 1000);
  if (typeof retentionTimer.unref === "function") retentionTimer.unref();

  async function processPendingQueue() {
    if (isQueueWorkerRunning) return;
    isQueueWorkerRunning = true;

    try {
      while (true) {
        const nextItem = db.get<{
          id: number;
          image_path: string;
          extra_images_json: string;
          is_shelf_set: number;
          extracted_json: string;
          default_cabinet_id?: number | null;
          default_shelf_number?: number | null;
          source_book_barcode?: string | null;
          legacy_item_id?: string | null;
          legacy_set_item_ids_json?: string | null;
        }>(
          "SELECT id, image_path, extra_images_json, is_shelf_set, extracted_json, default_cabinet_id, default_shelf_number, source_book_barcode, legacy_item_id, legacy_set_item_ids_json FROM ai_catalog_queue WHERE processing_status = 'pending' AND approval_status = 'pending' AND deleted_at IS NULL ORDER BY id ASC LIMIT 1"
        );
        if (!nextItem) break;

        const controller = new AbortController();
        const abortEntry: { controller: AbortController; reason?: "manual_refresh" | "timeout" | "deleted"; activeApiKey?: string } = { controller };
        activeQueueAborts.set(nextItem.id, abortEntry);

        db.run(
          "UPDATE ai_catalog_queue SET processing_status = 'processing', processing_started_at = ?, error_message = NULL WHERE id = ?",
          new Date().toISOString(),
          nextItem.id
        );

        try {
          const paths = getItemImagePaths(nextItem).filter((p) => fs.existsSync(p));
          const sourceBarcode = nextItem.source_book_barcode ? String(nextItem.source_book_barcode).trim() : "";
          if (paths.length === 0 && !sourceBarcode) {
            throw new Error("קובץ התמונה לא נמצא בדיסק");
          }

          let preMeta: Record<string, unknown> = {};
          try {
            preMeta = JSON.parse(nextItem.extracted_json || "{}") || {};
          } catch {}
          const presetSetName = preMeta?.set_name ? String(preMeta.set_name).trim() : "";
          const baseExistingSetCtx = presetSetName ? lookupExistingSetContext(db, presetSetName) : undefined;
          const queueLegacyItemId = nextItem.legacy_item_id ? String(nextItem.legacy_item_id).trim() : "";
          const queueLegacySetIds = parseLegacySetIdsField(nextItem.legacy_set_item_ids_json);
          const legacySetItems = queueLegacySetIds.length > 0 ? getLegacyImportItemsByIds(db, queueLegacySetIds) : [];
          const legacySingleItems = !legacySetItems.length && queueLegacyItemId ? getLegacyImportItemsByIds(db, [queueLegacyItemId]) : [];
          const legacyContextPrompt = legacySetItems.length > 0
            ? buildLegacySetAiContextPrompt(legacySetItems, presetSetName || legacySetItems[0]?.set_name)
            : legacySingleItems.length > 0
            ? buildLegacySingleAiContextPrompt(legacySingleItems[0])
            : "";
          const existingSetCtx = legacyContextPrompt
            ? { ...(baseExistingSetCtx || { set_name: presetSetName || legacySetItems[0]?.set_name || legacySingleItems[0]?.set_name || "" }), legacyContextPrompt }
            : baseExistingSetCtx;

          if (Number(nextItem.is_shelf_set) === 1) {
            const rawTitleCount =
              typeof preMeta._title_images_count === "number" && Number.isFinite(preMeta._title_images_count)
                ? Math.max(0, Math.min(paths.length, Math.round(preMeta._title_images_count)))
                : 1;
            const titlePaths = paths.slice(0, rawTitleCount);
            const spinePaths = paths.slice(rawTitleCount);

            if (titlePaths.length === 0 && !presetSetName) {
              throw new Error("נדרשת תמונת שער או בחירת סט קיים להמשך");
            }
            if (titlePaths.length === 0 && spinePaths.length === 0) {
              throw new Error("לא סופקו תמונות לפענוח הסט");
            }

            const titleParts = titlePaths.map((p) => ({
              buffer: fs.readFileSync(p),
              mimeType: detectMimeFromExt(p),
            }));
            const spineParts = spinePaths.map((p) => ({
              buffer: fs.readFileSync(p),
              mimeType: detectMimeFromExt(p),
            }));

            const retryCustomPrompt = typeof preMeta._retry_custom_prompt === "string" ? preMeta._retry_custom_prompt.trim() : "";
            const setExtracted: ExtractedShelfSet = await analyzeShelfSetImages(
              db,
              titleParts,
              spineParts,
              existingSetCtx,
              {
                abortSignal: controller.signal,
                customPrompt: retryCustomPrompt || undefined,
                onKeyPicked: (entry) => {
                  abortEntry.activeApiKey = entry.apiKey;
                },
              }
            );
            if (typeof preMeta._title_images_count === "number") {
              (setExtracted as any)._title_images_count = preMeta._title_images_count;
            }
            if (preMeta._batch_override && typeof preMeta._batch_override === "object") {
              (setExtracted as any)._batch_override = preMeta._batch_override;
            }
            preserveRelayCopiesCount(preMeta, setExtracted as any);
            preserveRelayShelfMeasuredMeta(preMeta, setExtracted as any);
            if (presetSetName) {
              setExtracted.set_name = presetSetName;
            }

            // Post-extraction edition disambiguation & auto set lookup
            if (setExtracted.set_name) {
              setExtracted.set_name = disambiguateSetNameWithEdition(db, setExtracted.set_name, setExtracted.edition, setExtracted.publisher);
            }
            const discoveredSetName = setExtracted.set_name || presetSetName;
            const resolvedSetCtx = existingSetCtx || (discoveredSetName ? lookupExistingSetContext(db, discoveredSetName, setExtracted.edition, setExtracted.publisher) : undefined);
            if (resolvedSetCtx) {
              const curSetAuth = resolvePayloadAuthors(setExtracted);
              if (curSetAuth.authors.length === 0 && (resolvedSetCtx.authors?.length || resolvedSetCtx.author)) {
                const fb = resolvedSetCtx.authors?.length ? resolvedSetCtx.authors : [resolvedSetCtx.author!];
                setExtracted.authors = fb;
                setExtracted.author = joinAuthorsDisplay(fb);
              }
              if (!setExtracted.publisher && resolvedSetCtx.publisher) setExtracted.publisher = resolvedSetCtx.publisher;
              if (!setExtracted.pub_year && resolvedSetCtx.pub_year) setExtracted.pub_year = resolvedSetCtx.pub_year;
              if (!setExtracted.edition && resolvedSetCtx.edition) setExtracted.edition = resolvedSetCtx.edition;
              const curSetCats = resolvePayloadCategories(setExtracted).categories;
              if ((curSetCats.length === 0 || (curSetCats.length === 1 && curSetCats[0] === "ספרים")) && (resolvedSetCtx.categories?.length || resolvedSetCtx.category)) {
                const fbCats = resolvedSetCtx.categories?.length ? resolvedSetCtx.categories : [resolvedSetCtx.category!];
                setExtracted.categories = fbCats;
                setExtracted.category = fbCats[0] || "";
              }
              // Smart Tag Merge: Base set tags + unique volume tags
              setExtracted.tags = Array.from(new Set([...(resolvedSetCtx.tags || []), ...(setExtracted.tags || [])])).filter(Boolean);
              if (shouldAttachSetFallbackLocation(nextItem.default_cabinet_id, nextItem.default_shelf_number)) {
                if (resolvedSetCtx.cabinet_id) {
                  (setExtracted as any)._cabinet_id = resolvedSetCtx.cabinet_id;
                }
                if (resolvedSetCtx.shelf_number) {
                  (setExtracted as any)._shelf_number = resolvedSetCtx.shelf_number;
                }
              }
            }

            // Edition qualification for sets: e.g. משנה ברורה (וגשל)
            if (setExtracted.set_name && setExtracted.edition && !setExtracted.set_name.includes(setExtracted.edition)) {
              const cleanEd = setExtracted.edition.replace(/[()]/g, "").trim();
              if (cleanEd && !setExtracted.set_name.includes(cleanEd)) {
                // Keep set_name clean but ensure edition is preserved in metadata
              }
            }

            if (existingSetCtx) {
              const curSetAuth = resolvePayloadAuthors(setExtracted);
              if (curSetAuth.authors.length === 0 && (existingSetCtx.authors?.length || existingSetCtx.author)) {
                const fb = existingSetCtx.authors?.length ? existingSetCtx.authors : [existingSetCtx.author!];
                setExtracted.authors = fb;
                setExtracted.author = joinAuthorsDisplay(fb);
              }
              if (!setExtracted.publisher && existingSetCtx.publisher) setExtracted.publisher = existingSetCtx.publisher;
              if (!setExtracted.pub_year && existingSetCtx.pub_year) setExtracted.pub_year = existingSetCtx.pub_year;
              if (!setExtracted.edition && existingSetCtx.edition) setExtracted.edition = existingSetCtx.edition;
              const curSetCats2 = resolvePayloadCategories(setExtracted).categories;
              if ((curSetCats2.length === 0 || (curSetCats2.length === 1 && curSetCats2[0] === "כללי")) && (existingSetCtx.categories?.length || existingSetCtx.category)) {
                const fbCats = existingSetCtx.categories?.length ? existingSetCtx.categories : [existingSetCtx.category!];
                setExtracted.categories = fbCats;
                setExtracted.category = fbCats[0] || "";
              }
              if ((!setExtracted.tags || setExtracted.tags.length === 0) && existingSetCtx.tags?.length) {
                setExtracted.tags = existingSetCtx.tags;
              }
            }

            
            const batchOv = preMeta._batch_override && typeof preMeta._batch_override === "object"
              ? (preMeta._batch_override as Record<string, any>)
              : null;
            if (batchOv) {
              if (batchOv.set_name) setExtracted.set_name = String(batchOv.set_name);
              if (Array.isArray(batchOv.authors) && batchOv.authors.length > 0) {
                setExtracted.authors = normalizeAuthorsList(batchOv.authors);
                setExtracted.author = joinAuthorsDisplay(setExtracted.authors);
              } else if (batchOv.author) {
                setExtracted.authors = [String(batchOv.author).trim()];
                setExtracted.author = String(batchOv.author).trim();
              }
              if (batchOv.publisher) setExtracted.publisher = String(batchOv.publisher);
              if (batchOv.pub_year) setExtracted.pub_year = String(batchOv.pub_year);
              if (Array.isArray(batchOv.categories) && batchOv.categories.length > 0) {
                setExtracted.categories = normalizeCategoriesList(batchOv.categories);
                setExtracted.category = setExtracted.categories[0] || "";
              } else if (batchOv.category) {
                setExtracted.categories = [String(batchOv.category).trim()];
                setExtracted.category = String(batchOv.category).trim();
              }
              if (batchOv.edition) setExtracted.edition = String(batchOv.edition);
              if (Array.isArray(batchOv.tags) && batchOv.tags.length > 0) {
                setExtracted.tags = Array.from(new Set([...(setExtracted.tags || []), ...batchOv.tags]));
              }
            }
            // Local authority normalization per author on extracted set
            const setRawAuthors = resolvePayloadAuthors(setExtracted).authors;
            if (setRawAuthors.length > 0) {
              const matchedSetAuth = applyAuthorAuthorityMatches(db, setRawAuthors);
              setExtracted.authors = matchedSetAuth.authors;
              setExtracted.author = matchedSetAuth.authorDisplay;
            } else {
              setExtracted.authors = [];
              setExtracted.author = "";
            }
            if (setExtracted.set_name) {
              const setMatch = findAuthorityMatch(db, "set_name", setExtracted.set_name);
              if (setMatch && setMatch.confidence === "high") {
                setExtracted.set_name = setMatch.match;
              }
            }
            if (setExtracted.publisher) {
              const pubMatch = findAuthorityMatch(db, "publisher", setExtracted.publisher);
              if (pubMatch && pubMatch.confidence === "high") {
                setExtracted.publisher = pubMatch.match;
              }
            }

            const shelfCovUnit: CoverageUnit =
              resolvedSetCtx?.dominantCoverageUnit && resolvedSetCtx.dominantCoverageUnit !== "any"
                ? resolvedSetCtx.dominantCoverageUnit
                : inferDominantCoverageUnit((setExtracted.volumes || []).map((v) => v.coverage_range));
            if (Array.isArray(setExtracted.volumes)) {
              const allSiblingRows = [
                ...(resolvedSetCtx?.existingBooksSnapshot || []),
                ...setExtracted.volumes.map((v) => ({
                  sub_series: String(v.sub_series || ""),
                  volume: String(v.volume || ""),
                  coverage_range: String(v.coverage_range || ""),
                  title: String((v as any).title || (setExtracted as any).title || setExtracted.set_name || ""),
                  set_global_number: (v as any).set_global_number != null ? Number((v as any).set_global_number) : null,
                  set_global_end: (v as any).set_global_end != null ? Number((v as any).set_global_end) : null,
                })),
              ];
              setExtracted.volumes = setExtracted.volumes.map((v) => {
                const cov = v.coverage_range ? normalizeCoverageRange(v.coverage_range, shelfCovUnit) : "";
                const cleaned = normalizeShelfSetVolumeRow(
                  {
                    title: (v as any).title ? String((v as any).title) : "",
                    sub_series: v.sub_series ? String(v.sub_series) : "",
                    volume: String(v.volume || ""),
                    set_global_number: (v as any).set_global_number ?? null,
                    set_global_end: (v as any).set_global_end ?? null,
                    notes: (v as any).notes ? String((v as any).notes) : "",
                  },
                  { setName: setExtracted.set_name, baseTitle: (setExtracted as any).title }
                );
                let volLabel = String(cleaned.volume || "").trim();
                if (volLabel && shouldSuppressSingleVolumeLabel({ set_name: setExtracted.set_name, sub_series: cleaned.sub_series || "", volume: volLabel, coverage_range: cov, title: String(cleaned.title || (setExtracted as any).title || setExtracted.set_name || ""), set_global_number: cleaned.set_global_number ?? null, set_global_end: cleaned.set_global_end ?? null }, allSiblingRows)) {
                  volLabel = "";
                }
                return {
                  ...v,
                  title: cleaned.title || undefined,
                  sub_series: cleaned.sub_series || "",
                  set_global_number: cleaned.set_global_number ?? null,
                  set_global_end: cleaned.set_global_end ?? null,
                  volume: volLabel,
                  coverage_range: cov,
                  notes: cleaned.notes ? String(cleaned.notes) : undefined,
                };
              });
            }
            const curRow = db.get<{ deleted_at: string | null }>("SELECT deleted_at FROM ai_catalog_queue WHERE id = ?", nextItem.id);
            if (!curRow?.deleted_at) {
              db.run(
                "UPDATE ai_catalog_queue SET processing_status = 'done', processing_started_at = NULL, extracted_json = ?, spine_extracted_json = ?, error_message = NULL WHERE id = ?",
                JSON.stringify(setExtracted),
                JSON.stringify(setExtracted.volumes || []),
                nextItem.id
              );
            }
          } else {
            const imageBuffers = paths.map((p) => ({
              buffer: fs.readFileSync(p),
              mimeType: detectMimeFromExt(p),
            }));
            const retryCustomPrompt = typeof preMeta._retry_custom_prompt === "string" ? preMeta._retry_custom_prompt.trim() : "";
            const retryStrongModel = Boolean(preMeta._retry_use_strong_model);
            const sourceBookRow = sourceBarcode
              ? db.get<Record<string, any>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", sourceBarcode)
              : undefined;
            const isCleanRequeue = Boolean(preMeta._clean_image_requeue);
            const extracted: ExtractedBookMetadata = (sourceBookRow && !isCleanRequeue)
              ? await reanalyzeApprovedBook(
                  db,
                  {
                    title: String(sourceBookRow.title || preMeta.title || ""),
                    titles_json: String(sourceBookRow.titles_json || "[]"),
                    titles: Array.isArray(preMeta.titles) ? preMeta.titles : undefined,
                    set_name: String(sourceBookRow.set_name || preMeta.set_name || ""),
                    sub_series: String(sourceBookRow.sub_series || preMeta.sub_series || ""),
                    set_global_number: sourceBookRow.set_global_number != null ? Number(sourceBookRow.set_global_number) : null,
                    set_global_end: sourceBookRow.set_global_end != null ? Number(sourceBookRow.set_global_end) : null,
                    coverage_range: String(sourceBookRow.coverage_range || preMeta.coverage_range || ""),
                    author: String(sourceBookRow.author || preMeta.author || ""),
                    authors_json: String(sourceBookRow.authors_json || "[]"),
                    authors: Array.isArray(preMeta.authors) ? preMeta.authors : undefined,
                    volume: String(sourceBookRow.volume || preMeta.volume || ""),
                    publisher: String(sourceBookRow.publisher || preMeta.publisher || ""),
                    pub_year: String(sourceBookRow.pub_year || preMeta.pub_year || ""),
                    edition: String(sourceBookRow.edition || preMeta.edition || ""),
                    category: String(sourceBookRow.category || preMeta.category || ""),
                    categories_json: String(sourceBookRow.categories_json || "[]"),
                    categories: Array.isArray(preMeta.categories) ? preMeta.categories : undefined,
                    notes: String(sourceBookRow.notes || preMeta.notes || ""),
                    tags: parseTags(sourceBookRow.tags),
                  },
                  imageBuffers,
                  retryCustomPrompt || undefined,
                  {
                    abortSignal: controller.signal,
                    existingSetContext: existingSetCtx || (sourceBookRow.set_name ? lookupExistingSetContext(db, String(sourceBookRow.set_name), String(sourceBookRow.edition || ""), String(sourceBookRow.publisher || "")) : undefined),
                    onKeyPicked: (entry) => {
                      abortEntry.activeApiKey = entry.apiKey;
                    },
                  }
                )
              : await analyzeBookCoverImage(db, imageBuffers, "image/jpeg", {
                  abortSignal: controller.signal,
                  customPrompt: [retryCustomPrompt, legacyContextPrompt].filter(Boolean).join("\n") || undefined,
                  useStrongModel: retryStrongModel,
                  existingSetContext: existingSetCtx,
                  onKeyPicked: (entry) => {
                    abortEntry.activeApiKey = entry.apiKey;
                  },
                });
            if (preMeta._batch_override && typeof preMeta._batch_override === "object") {
              (extracted as any)._batch_override = preMeta._batch_override;
            }
            preserveRelayCopiesCount(preMeta, extracted as any);
            preserveRelayShelfMeasuredMeta(preMeta, extracted as any);
            if (presetSetName) {
              extracted.set_name = presetSetName;
            }

            // Post-extraction edition disambiguation & auto set lookup for single cover
            if (extracted.set_name) {
              extracted.set_name = disambiguateSetNameWithEdition(db, extracted.set_name, extracted.edition, extracted.publisher);
            }
            const discoveredSetName = extracted.set_name || presetSetName;
            const resolvedSetCtx = existingSetCtx || (discoveredSetName ? lookupExistingSetContext(db, discoveredSetName, extracted.edition, extracted.publisher) : undefined);
            if (resolvedSetCtx) {
              const curExtAuth = resolvePayloadAuthors(extracted);
              if (curExtAuth.authors.length === 0 && (resolvedSetCtx.authors?.length || resolvedSetCtx.author)) {
                const fb = resolvedSetCtx.authors?.length ? resolvedSetCtx.authors : [resolvedSetCtx.author!];
                extracted.authors = fb;
                extracted.author = joinAuthorsDisplay(fb);
              }
              if (!extracted.publisher && resolvedSetCtx.publisher) extracted.publisher = resolvedSetCtx.publisher;
              if (!extracted.pub_year && resolvedSetCtx.pub_year) extracted.pub_year = resolvedSetCtx.pub_year;
              if (!extracted.edition && resolvedSetCtx.edition) extracted.edition = resolvedSetCtx.edition;
              const curExtCats = resolvePayloadCategories(extracted).categories;
              if ((curExtCats.length === 0 || (curExtCats.length === 1 && curExtCats[0] === "ספרים")) && (resolvedSetCtx.categories?.length || resolvedSetCtx.category)) {
                const fbCats = resolvedSetCtx.categories?.length ? resolvedSetCtx.categories : [resolvedSetCtx.category!];
                extracted.categories = fbCats;
                extracted.category = fbCats[0] || "";
              }
              // Smart Tag Merge (shared set tags only — never bleed tractate/sub-series tags across volumes)
              const sharedCtxTags = filterSharedSetTags(resolvedSetCtx.tags || [], {
                setName: String(extracted.set_name || resolvedSetCtx.set_name || ""),
                targetSubSeries: String(extracted.sub_series || ""),
              });
              extracted.tags = parseTagsSafe([...sharedCtxTags, ...parseTagsSafe(extracted.tags)]);
              if (shouldAttachSetFallbackLocation(nextItem.default_cabinet_id, nextItem.default_shelf_number)) {
                if (resolvedSetCtx.cabinet_id) {
                  (extracted as any)._cabinet_id = resolvedSetCtx.cabinet_id;
                }
                if (resolvedSetCtx.shelf_number) {
                  (extracted as any)._shelf_number = resolvedSetCtx.shelf_number;
                }
              }
            }

            
            const batchOv = preMeta._batch_override && typeof preMeta._batch_override === "object"
              ? (preMeta._batch_override as Record<string, any>)
              : null;
            if (batchOv) {
              if (batchOv.set_name) extracted.set_name = String(batchOv.set_name);
              if (Array.isArray(batchOv.authors) && batchOv.authors.length > 0) {
                extracted.authors = normalizeAuthorsList(batchOv.authors);
                extracted.author = joinAuthorsDisplay(extracted.authors);
              } else if (batchOv.author) {
                extracted.authors = [String(batchOv.author).trim()];
                extracted.author = String(batchOv.author).trim();
              }
              if (batchOv.publisher) extracted.publisher = String(batchOv.publisher);
              if (batchOv.pub_year) extracted.pub_year = String(batchOv.pub_year);
              if (Array.isArray(batchOv.categories) && batchOv.categories.length > 0) {
                extracted.categories = normalizeCategoriesList(batchOv.categories);
                extracted.category = extracted.categories[0] || "";
              } else if (batchOv.category) {
                extracted.categories = [String(batchOv.category).trim()];
                extracted.category = String(batchOv.category).trim();
              }
              if (batchOv.edition) extracted.edition = String(batchOv.edition);
              if (batchOv.format_size) (extracted as any).format_size = String(batchOv.format_size);
              if (Array.isArray(batchOv.tags) && batchOv.tags.length > 0) {
                extracted.tags = Array.from(new Set([...(extracted.tags || []), ...batchOv.tags]));
              }
            }
            // Optional Google Search enrichment if enabled
            try {
              const enrichSetting = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'ai_internet_enrichment'")?.value;
              if (enrichSetting !== "0" && enrichSetting !== "false" && extracted.title) {
                const enriched = await enrichBookWithGoogleSearch(db, {
                  title: extracted.title,
                  author: extracted.author,
                  publisher: extracted.publisher,
                  set_name: extracted.set_name,
                });
                if (enriched) {
                  if (!extracted.pub_year && enriched.pub_year) extracted.pub_year = enriched.pub_year;
                  if (!extracted.notes && enriched.description) extracted.notes = enriched.description;
                  if (enriched.tags?.length) {
                    extracted.tags = Array.from(new Set([...(extracted.tags || []), ...enriched.tags])).slice(0, 10);
                  }
                }
              }
            } catch (enrichErr: any) {
              console.warn("[catalogAi] Search enrichment warning:", enrichErr?.message);
            }

            if (existingSetCtx) {
              const curExtAuth = resolvePayloadAuthors(extracted);
              if (curExtAuth.authors.length === 0 && (existingSetCtx.authors?.length || existingSetCtx.author)) {
                const fb = existingSetCtx.authors?.length ? existingSetCtx.authors : [existingSetCtx.author!];
                extracted.authors = fb;
                extracted.author = joinAuthorsDisplay(fb);
              }
              if (!extracted.publisher && existingSetCtx.publisher) extracted.publisher = existingSetCtx.publisher;
              if (!extracted.pub_year && existingSetCtx.pub_year) extracted.pub_year = existingSetCtx.pub_year;
              if (!extracted.edition && existingSetCtx.edition) extracted.edition = existingSetCtx.edition;
              const curExtCats2 = resolvePayloadCategories(extracted).categories;
              if ((curExtCats2.length === 0 || (curExtCats2.length === 1 && curExtCats2[0] === "כללי")) && (existingSetCtx.categories?.length || existingSetCtx.category)) {
                const fbCats = existingSetCtx.categories?.length ? existingSetCtx.categories : [existingSetCtx.category!];
                extracted.categories = fbCats;
                extracted.category = fbCats[0] || "";
              }
            }

            // Local Authority Normalization per author (0 tokens, 100% database consistency)
            const extRawAuthors = resolvePayloadAuthors(extracted).authors;
            if (extRawAuthors.length > 0) {
              const matchedExtAuth = applyAuthorAuthorityMatches(db, extRawAuthors);
              extracted.authors = matchedExtAuth.authors;
              extracted.author = matchedExtAuth.authorDisplay;
              if (matchedExtAuth.authority_unified) extracted.authority_unified = matchedExtAuth.authority_unified;
              if (matchedExtAuth.canonical_author) extracted.canonical_author = matchedExtAuth.canonical_author;
              if (matchedExtAuth.authority_suggestion) extracted.authority_suggestion = matchedExtAuth.authority_suggestion;
            } else {
              extracted.authors = [];
              extracted.author = "";
            }

            if (extracted.set_name) {
              const setMatch = findAuthorityMatch(db, "set_name", extracted.set_name);
              if (setMatch && setMatch.confidence === "high") {
                extracted.set_name = setMatch.match;
              }
            }

            if (extracted.publisher) {
              const pubMatch = findAuthorityMatch(db, "publisher", extracted.publisher);
              if (pubMatch && pubMatch.confidence === "high") {
                extracted.publisher = pubMatch.match;
              }
            }

            const finalCovUnit: CoverageUnit =
              resolvedSetCtx?.dominantCoverageUnit ||
              (extracted.set_name ? resolveSetPreferredCoverageUnit(db, extracted.set_name) : "any");
            if (extracted.coverage_range) {
              extracted.coverage_range = normalizeCoverageRange(extracted.coverage_range, finalCovUnit);
            }
            if (extracted.volume && shouldSuppressSingleVolumeLabel(extracted, [...(resolvedSetCtx?.existingBooksSnapshot || []), extracted])) {
              extracted.volume = "";
            }
            cleanupAiExtractedTitles(extracted);
            const curRow = db.get<{ deleted_at: string | null }>("SELECT deleted_at FROM ai_catalog_queue WHERE id = ?", nextItem.id);
            if (!curRow?.deleted_at) {
              db.run(
                "UPDATE ai_catalog_queue SET processing_status = 'done', processing_started_at = NULL, extracted_json = ?, error_message = NULL WHERE id = ?",
                JSON.stringify(extracted),
                nextItem.id
              );
            }
          }
        } catch (err) {
          const curRow = db.get<{ deleted_at: string | null }>("SELECT deleted_at FROM ai_catalog_queue WHERE id = ?", nextItem.id);
          if (abortEntry.reason === "manual_refresh" && !curRow?.deleted_at) {
            db.run(
              "UPDATE ai_catalog_queue SET processing_status = 'pending', processing_started_at = NULL, error_message = NULL WHERE id = ?",
              nextItem.id
            );
          } else if (abortEntry.reason !== "deleted" && !curRow?.deleted_at) {
            const formattedMsg = formatGeminiError(err);
            let metaObj: Record<string, any> = {};
            try { metaObj = JSON.parse(nextItem.extracted_json || "{}"); } catch {}
            const curAttempts = Number(metaObj._retry_quota_attempts || 0);
            const decision = resolveQueueRetryDecision(formattedMsg, curAttempts);
            if (decision.shouldRetry) {
              metaObj._retry_quota_attempts = decision.nextAttempts;
              db.run(
                "UPDATE ai_catalog_queue SET processing_status = 'pending', processing_started_at = NULL, extracted_json = ?, error_message = ? WHERE id = ?",
                JSON.stringify(metaObj),
                `ממתין לשחרור מכסה (ניסיון ${decision.nextAttempts}/5): ${formattedMsg}`,
                nextItem.id
              );
              await sleep(decision.waitMs);
            } else {
              db.run(
                "UPDATE ai_catalog_queue SET processing_status = 'error', processing_started_at = NULL, error_message = ? WHERE id = ?",
                formattedMsg,
                nextItem.id
              );
            }
          }
        } finally {
          activeQueueAborts.delete(nextItem.id);
        }

        const more = db.get<{ c: number }>(
          "SELECT COUNT(*) AS c FROM ai_catalog_queue WHERE processing_status = 'pending' AND approval_status = 'pending' AND deleted_at IS NULL"
        );
        if ((more?.c ?? 0) > 0) {
          const cfg = getAiConfig(db);
          const readyKeys = getAiKeyPoolPublicStatus(db).filter((k) => k.enabled && k.status === "ready").length;
          const effectiveDelay =
            readyKeys > 1 ? Math.max(1000, Math.round(cfg.delayMs / Math.min(readyKeys, 4))) : cfg.delayMs;
          await sleep(effectiveDelay);
        }
      }
    } finally {
      isQueueWorkerRunning = false;
    }
  }

  // AI Key Pool Roulette Management
  app.get("/api/ai/keys", requireAdmin, (_req, res) => {
    res.json({ keys: getAiKeyPoolPublicStatus(db) });
  });

  app.put("/api/ai/keys", requireAdmin, (req, res) => {
    const incoming = Array.isArray(req.body?.keys) ? req.body.keys : [];
    saveAiKeyPool(db, incoming);
    res.json({ ok: true, keys: getAiKeyPoolPublicStatus(db) });
  });

  app.post("/api/ai/keys/:id/test", requireAdmin, async (req, res) => {
    const id = String(req.params.id || "").trim();
    const result = await testSinglePoolKey(db, id);
    res.json({ ...result, keys: getAiKeyPoolPublicStatus(db) });
  });

  // Test AI API connection (via key roulette)
  app.post("/api/ai/test", requireAdmin, async (_req, res) => {
    const result = await testGeminiConnection(db);
    res.json({ ...result, keys: getAiKeyPoolPublicStatus(db) });
  });

  // Live model discovery via @google/genai models.list
  app.post("/api/ai/models/list", requireAdmin, async (_req, res) => {
    try {
      const data = await listSupportedGeminiModels(db);
      res.json({ ok: true, ...data, keys: getAiKeyPoolPublicStatus(db) });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: formatGeminiError(err), keys: getAiKeyPoolPublicStatus(db) });
    }
  });

  // Single model health check ("OK" ping)
  app.post("/api/ai/models/test", requireAdmin, async (req, res) => {
    const model = String(req.body?.model || "").trim();
    const mode = req.body?.mode === "embed" ? "embed" : "generate";
    const result = await testGeminiModel(db, model, mode);
    res.json({ ...result, keys: getAiKeyPoolPublicStatus(db) });
  });

  // Embeddings coverage stats
  app.get("/api/ai/embeddings-stats", requireAdmin, (_req, res) => {
    const totalBooks = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE deleted_at IS NULL")?.c ?? 0;
    const indexedBooks =
      db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE deleted_at IS NULL AND embedding IS NOT NULL")?.c ??
      0;
    res.json({
      totalBooks,
      indexedBooks,
      missingBooks: Math.max(0, totalBooks - indexedBooks),
    });
  });

  // Index missing books with 768d embeddings
  app.post("/api/ai/reindex-embeddings", requireAdmin, async (req, res) => {
    const forceAll = Boolean(req.body?.forceAll);
    const cfg = getAiConfig(db);
    if (!cfg.hasAnyKey) {
      return res.status(400).json({ error: t("errors.aiNoActiveKeys") });
    }

    const rows = db.all<Record<string, unknown>>(
      forceAll
        ? "SELECT barcode, sync_id, title, titles_json, set_name, sub_series, coverage_range, author, authors_json, volume, publisher, pub_year, edition, category, categories_json, tags, notes FROM books WHERE deleted_at IS NULL"
        : "SELECT barcode, sync_id, title, titles_json, set_name, sub_series, coverage_range, author, authors_json, volume, publisher, pub_year, edition, category, categories_json, tags, notes FROM books WHERE deleted_at IS NULL AND embedding IS NULL"
    );

    let indexed = 0;
    let failed = 0;
    let lastError = "";

    for (let i = 0; i < rows.length; i++) {
      const b = rows[i];
      try {
        const text = buildBookEmbeddingText({
          title: String(b.title || ""),
          titles_json: String(b.titles_json || "[]"),
          set_name: String(b.set_name || ""),
          sub_series: String(b.sub_series || ""),
          coverage_range: String(b.coverage_range || ""),
          author: String(b.author || ""),
          authors_json: String(b.authors_json || "[]"),
          volume: String(b.volume || ""),
          publisher: String(b.publisher || ""),
          pub_year: String(b.pub_year || ""),
          edition: String(b.edition || ""),
          category: String(b.category || ""),
          categories_json: String(b.categories_json || "[]"),
          tags: String(b.tags || "[]"),
          notes: String(b.notes || ""),
        });
        const vec = await generateTextEmbedding(db, text);
        const blob = float32ToBlob(vec);
        const nowIso = new Date().toISOString();
        db.run("UPDATE books SET embedding = ?, updated_at = ? WHERE barcode = ?", blob, nowIso, String(b.barcode));
        if (b.sync_id) enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode: String(b.barcode) });
        indexed++;
      } catch (err) {
        failed++;
        lastError = formatGeminiError(err);
        if (lastError.includes("אין חיבור") || lastError.includes("403")) {
          break;
        }
      }
      if (i < rows.length - 1) {
        await sleep(350);
      }
    }

    const statsAfter =
      db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE deleted_at IS NULL AND embedding IS NOT NULL")?.c ??
      0;
    const totalBooks = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE deleted_at IS NULL")?.c ?? 0;
    res.json({
      ok: failed === 0 || indexed > 0,
      attempted: rows.length,
      indexed,
      failed,
      lastError: lastError || undefined,
      totalBooks,
      indexedBooks: statsAfter,
      missingBooks: Math.max(0, totalBooks - statsAfter),
    });
  });

  // Cleanup unreferenced/expired cover images from disk (preserves 30-day retained book_images & Recycle Bin)
  app.post("/api/ai/cleanup-images", requireAdmin, (_req, res) => {
    purgeExpiredRecycleAndImages(db);
    const rows = db.all<{ id: number; image_path: string; extra_images_json: string }>(
      "SELECT id, image_path, extra_images_json FROM ai_catalog_queue WHERE approval_status IN ('approved', 'rejected') AND deleted_at IS NULL AND (image_path != '' OR extra_images_json != '[]')"
    );
    let deletedFiles = 0;
    let freedBytes = 0;
    for (const r of rows) {
      let allOrphaned = true;
      for (const p of getItemImagePaths(r)) {
        if (isDiskFileStillReferenced(db, p, r.id)) {
          allOrphaned = false;
        } else {
          const freed = safeUnlinkIfOrphaned(db, p, r.id);
          if (freed > 0) {
            freedBytes += freed;
            deletedFiles++;
          }
        }
      }
      if (allOrphaned) {
        db.run("UPDATE ai_catalog_queue SET image_path = '', extra_images_json = '[]' WHERE id = ?", r.id);
      }
    }
    res.json({
      ok: true,
      deletedFiles,
      freedKb: Math.round(freedBytes / 1024),
    });
  });

  // List AI queue items
  app.get("/api/ai-queue", requireAdmin, (req, res) => {
    const approval = typeof req.query.approval === "string" ? req.query.approval : "pending";
    const whereClause = approval === "all" ? "WHERE deleted_at IS NULL" : "WHERE approval_status = 'pending' AND deleted_at IS NULL";
    const rows = db.all<Record<string, unknown>>(
      `SELECT * FROM ai_catalog_queue ${whereClause} ORDER BY id ASC`
    );

    const mapped = rows.map((r) => {
      let extracted = null;
      if (typeof r.extracted_json === "string" && r.extracted_json) {
        try {
          extracted = JSON.parse(r.extracted_json);
        } catch {}
      }
      const existingPaths = getItemImagePaths(r as any).filter((p) => fs.existsSync(p));
      return {
        id: r.id,
        has_image: existingPaths.length > 0,
        image_count: existingPaths.length,
        default_cabinet_id: r.default_cabinet_id ?? null,
        default_shelf_number: r.default_shelf_number ?? null,
        source_relay_id: r.source_relay_id || null,
        source_book_barcode: r.source_book_barcode ? String(r.source_book_barcode) : null,
        legacy_item_id: (r as any).legacy_item_id ? String((r as any).legacy_item_id) : null,
        legacy_set_item_ids: parseLegacySetIdsField((r as any).legacy_set_item_ids_json),
        set_batch_id: r.set_batch_id ? String(r.set_batch_id) : null,
        is_shelf_set: Boolean(r.is_shelf_set),
        spine_extracted: parseSpineVolumes(r.spine_extracted_json),
        processing_status: r.processing_status,
        processing_started_at: r.processing_started_at || null,
        extracted,
        error_message: r.error_message || null,
        approval_status: r.approval_status,
        created_at: r.created_at,
      };
    });

    res.json({ items: mapped, workerRunning: isQueueWorkerRunning });
  });

  // Stream queue cover image (supports ?index=0,1,2... for multi-page items)
  app.get("/api/ai-queue/image/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const idx = Math.max(0, Number(req.query.index) || 0);
    const row = db.get<{ image_path: string; extra_images_json: string }>(
      "SELECT image_path, extra_images_json FROM ai_catalog_queue WHERE id = ?",
      id
    );
    if (!row) return res.status(404).send("Image not found");
    const existingPaths = getItemImagePaths(row).filter((p) => fs.existsSync(p));
    const targetPath = existingPaths[idx] || existingPaths[0];
    if (!targetPath) {
      return res.status(404).send("Image not found");
    }
    res.type(detectMimeFromExt(targetPath));
    res.sendFile(path.resolve(targetPath));
  });

  // Save quick 90-deg image orientation fix directly onto stored queue image file on disk
  app.post("/api/ai-queue/:id/rotate-image", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const idx = Math.max(0, Math.round(Number(req.body?.imageIndex ?? 0) || 0));
    const rawB64 = String(req.body?.imageBase64 || "").trim();
    if (!rawB64) {
      return res.status(400).json({ error: "חסר תוכן תמונה מסובבת" });
    }
    const cleanB64 = rawB64.includes(",") ? rawB64.split(",")[1] : rawB64;
    if (!cleanB64) {
      return res.status(400).json({ error: "נתוני התמונה אינם תקינים" });
    }
    const row = db.get<{ id: number; image_path: string; extra_images_json: string; deleted_at: string | null }>("SELECT id, image_path, extra_images_json, deleted_at FROM ai_catalog_queue WHERE id = ?", id);
    if (!row || row.deleted_at) {
      return res.status(404).json({ error: t("errors.aiQueueItemNotFound") });
    }
    const existingPaths = getItemImagePaths(row).filter((p) => fs.existsSync(p));
    const targetRaw = existingPaths[idx];
    if (!targetRaw) {
      return res.status(404).json({ error: "קובץ התמונה לא נמצא בתור" });
    }
    const resolvedDir = path.resolve(aiImagesDir);
    const resolvedTarget = path.resolve(targetRaw);
    if (!resolvedTarget.startsWith(resolvedDir + path.sep)) {
      return res.status(403).json({ error: "נתיב קובץ לא מורשה" });
    }
    const buf = Buffer.from(cleanB64, "base64");
    if (!buf || buf.length < 100 || buf.length > 20 * 1024 * 1024) {
      return res.status(400).json({ error: "גודל תמונה אינו תקין" });
    }
    const tmpPath = resolvedTarget + ".rot.tmp";
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, resolvedTarget);
    res.json({ ok: true, id, imageIndex: idx, imageCount: existingPaths.length, bytes: buf.length, updatedAt: new Date().toISOString() });
  });

  const saveBase64ToFile = (rawB64Input: unknown, mimeInput: unknown): string | null => {
    const rawB64 = String(rawB64Input || "");
    if (!rawB64) return null;
    const cleanB64 = rawB64.includes(",") ? rawB64.split(",")[1] : rawB64;
    const mime = String(mimeInput || "image/jpeg");
    const ext = mime.includes("webp") ? ".webp" : mime.includes("png") ? ".png" : ".jpg";
    const fileName = `cover_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
    const destPath = path.join(aiImagesDir, fileName);
    fs.writeFileSync(destPath, Buffer.from(cleanB64, "base64"));
    return destPath;
  };

  // Upload compressed cover image(s) to AI queue (supports continuous set batch)
  app.post("/api/ai-queue/upload", requireAdmin, (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const autoProcess = req.body?.autoProcess !== false;
    const globalSetBatchId = req.body?.set_batch_id ? String(req.body.set_batch_id).trim() : null;
    const globalPresetSetName = req.body?.preset_set_name ? String(req.body.preset_set_name).trim() : "";

    if (items.length === 0) {
      return res.status(400).json({ error: t("errors.aiNoImagesUploaded") });
    }

    const now = new Date().toISOString();
    const createdIds: number[] = [];

    db.transaction(() => {
      for (const item of items) {
        const savedPaths: string[] = [];
        if (Array.isArray(item?.images) && item.images.length > 0) {
          for (const sub of item.images) {
            const p = saveBase64ToFile(sub?.imageBase64, sub?.mimeType);
            if (p) savedPaths.push(p);
          }
        } else {
          const p = saveBase64ToFile(item?.imageBase64, item?.mimeType);
          if (p) savedPaths.push(p);
        }
        if (savedPaths.length === 0) continue;

        const [firstPath, ...extraPaths] = savedPaths;
        const setBatchId = item?.set_batch_id ? String(item.set_batch_id).trim() : globalSetBatchId;
        const defaultCabId = item?.default_cabinet_id != null ? Number(item.default_cabinet_id) : null;
        const defaultShelf = item?.default_shelf_number != null ? Number(item.default_shelf_number) : null;

        const presetSetName = item?.preset_set_name ? String(item.preset_set_name).trim() : globalPresetSetName;
        const initialExtractedJson = presetSetName ? JSON.stringify({ set_name: presetSetName }) : "";
        const info = db.run(
          "INSERT INTO ai_catalog_queue (image_path, extra_images_json, default_cabinet_id, default_shelf_number, set_batch_id, extracted_json, processing_status, approval_status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', 'pending', ?)",
          firstPath,
          JSON.stringify(extraPaths),
          defaultCabId,
          defaultShelf,
          setBatchId,
          initialExtractedJson,
          now
        );
        createdIds.push(info.lastInsertRowid);
      }
    });

    if (autoProcess && createdIds.length > 0) {
      void processPendingQueue();
    }
    res.status(201).json({ ok: true, count: createdIds.length, ids: createdIds });
  });

  // Upload whole Shelf Set: 0..4 Title/Detail pages + Spine shelf photos
  app.post("/api/ai-queue/upload-shelf-set", requireAdmin, (req, res) => {
    const {
      titleImage,
      titleImages,
      spineImages = [],
      default_cabinet_id,
      default_shelf_number,
      set_batch_id,
      preset_set_name,
    } = req.body || {};
    const cleanPreset = preset_set_name ? String(preset_set_name).trim() : "";
    const rawTitleList = Array.isArray(titleImages)
      ? titleImages.slice(0, 4)
      : titleImage
      ? [titleImage]
      : [];

    const titlePaths: string[] = [];
    for (const tp of rawTitleList) {
      const p = saveBase64ToFile(tp?.imageBase64 || tp, tp?.mimeType);
      if (p) titlePaths.push(p);
    }

    const spinePaths: string[] = [];
    for (const sp of Array.isArray(spineImages) ? spineImages : []) {
      const p = saveBase64ToFile(sp?.imageBase64 || sp, sp?.mimeType);
      if (p) spinePaths.push(p);
    }

    if (titlePaths.length === 0 && !cleanPreset) {
      return res.status(400).json({ error: t("errors.aiCoverOrSetRequired") });
    }
    if (titlePaths.length === 0 && spinePaths.length === 0) {
      return res.status(400).json({ error: t("errors.aiSpineRequired") });
    }

    const allPaths = [...titlePaths, ...spinePaths];
    const [firstPath, ...extraPaths] = allPaths;
    const now = new Date().toISOString();
    const initialMeta: Record<string, unknown> = {
      _title_images_count: titlePaths.length,
    };
    if (cleanPreset) {
      initialMeta.set_name = cleanPreset;
    }

    const info = db.run(
      "INSERT INTO ai_catalog_queue (image_path, extra_images_json, default_cabinet_id, default_shelf_number, set_batch_id, is_shelf_set, extracted_json, processing_status, approval_status, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, 'pending', 'pending', ?)",
      firstPath,
      JSON.stringify(extraPaths),
      default_cabinet_id ? Number(default_cabinet_id) : null,
      default_shelf_number ? Number(default_shelf_number) : 1,
      set_batch_id ? String(set_batch_id).trim() : null,
      JSON.stringify(initialMeta),
      now
    );

    void processPendingQueue();
    res.status(201).json({ ok: true, id: info.lastInsertRowid });
  });

  // Apply unified set details across all pending items in a batch
  app.post("/api/ai-queue/batch-apply-set", requireAdmin, (req, res) => {
    const {
      batchId,
      set_name,
      author,
      authors,
      publisher,
      category,
      categories,
      default_cabinet_id,
      default_shelf_number,
      format_size,
      edition,
      pub_year,
      tags,
    } = req.body || {};
    if (!batchId && !set_name) return res.status(400).json({ error: t("errors.aiBatchIdRequired") });

    const cleanBatchId = batchId ? String(batchId).trim() : null;
    const cleanSetName = set_name ? String(set_name).trim() : null;
    const pendingInBatch = db.all<{ id: number; extracted_json: string }>(
      `SELECT id, extracted_json FROM ai_catalog_queue 
       WHERE approval_status = 'pending' AND deleted_at IS NULL
         AND (
           (? IS NOT NULL AND set_batch_id = ?) 
           OR (? IS NOT NULL AND json_extract(extracted_json, '$.set_name') = ?)
         )`,
      cleanBatchId,
      cleanBatchId,
      cleanSetName,
      cleanSetName
    );

    let updatedCount = 0;
    db.transaction(() => {
      for (const item of pendingInBatch) {
        let ext: Record<string, unknown> = {};
        try {
          ext = JSON.parse(item.extracted_json || "{}");
        } catch {}

        if (set_name !== undefined) ext.set_name = String(set_name).trim();
        const batchAuthorsResolved = Array.isArray(authors)
          ? normalizeAuthorsList(authors)
          : author !== undefined
          ? (String(author).trim() ? [String(author).trim()] : [])
          : undefined;
        if (batchAuthorsResolved !== undefined) {
          ext.authors = batchAuthorsResolved;
          ext.author = joinAuthorsDisplay(batchAuthorsResolved);
        }
        if (publisher !== undefined) ext.publisher = String(publisher).trim();
        const batchCategoriesResolved = Array.isArray(categories)
          ? normalizeCategoriesList(categories)
          : category !== undefined
          ? resolveBookCategories({ category: String(category).trim() })
          : undefined;
        if (batchCategoriesResolved !== undefined) {
          ext.categories = batchCategoriesResolved;
          ext.category = batchCategoriesResolved[0] || "";
        }
        if (format_size !== undefined) ext.format_size = String(format_size).trim();
        if (edition !== undefined) ext.edition = String(edition).trim();
        if (pub_year !== undefined) ext.pub_year = String(pub_year).trim();
        if (Array.isArray(tags)) {
          const existingTags = parseTags(ext.tags);
          const sharedBatchTags = filterSharedSetTags(tags, {
            setName: String(set_name ?? ext.set_name ?? ""),
            targetSubSeries: String(ext.sub_series ?? ""),
          });
          ext.tags = parseTagsSafe([...existingTags, ...sharedBatchTags]);
        }
        ext._batch_override = {
          set_name: set_name !== undefined ? String(set_name).trim() : undefined,
          authors: batchAuthorsResolved,
          author: batchAuthorsResolved !== undefined ? joinAuthorsDisplay(batchAuthorsResolved) : undefined,
          publisher: publisher !== undefined ? String(publisher).trim() : undefined,
          pub_year: pub_year !== undefined ? String(pub_year).trim() : undefined,
          categories: batchCategoriesResolved,
          category: batchCategoriesResolved !== undefined ? (batchCategoriesResolved[0] || "") : undefined,
          format_size: format_size !== undefined ? String(format_size).trim() : undefined,
          edition: edition !== undefined ? String(edition).trim() : undefined,
          tags: Array.isArray(tags) ? filterSharedSetTags(tags, { setName: set_name !== undefined ? String(set_name).trim() : undefined }) : undefined,
        };

        db.run(
          `UPDATE ai_catalog_queue 
           SET extracted_json = ?, 
               default_cabinet_id = COALESCE(?, default_cabinet_id), 
               default_shelf_number = COALESCE(?, default_shelf_number) 
           WHERE id = ?`,
          JSON.stringify(ext),
          default_cabinet_id != null ? Number(default_cabinet_id) : null,
          default_shelf_number != null ? Number(default_shelf_number) : null,
          item.id
        );
        updatedCount++;
      }
    });

    res.json({ ok: true, updatedCount });
  });

  // Trigger queue processing manually
  app.post("/api/ai-queue/process", requireAdmin, (_req, res) => {
    void processPendingQueue();
    res.json({ ok: true, started: true });
  });

  // Retry all failed items in queue
  app.post("/api/ai-queue/retry-errors", requireAdmin, (_req, res) => {
    const info = db.run(
      "UPDATE ai_catalog_queue SET processing_status = 'pending', processing_started_at = NULL, error_message = NULL WHERE processing_status = 'error' AND approval_status = 'pending' AND deleted_at IS NULL"
    );
    void processPendingQueue();
    res.json({ ok: true, requeued: info.changes });
  });

  // Retry / Re-analyze item (supports both error and done items, customPrompt, useStrongModel, preserving all images)
  app.post("/api/ai-queue/:id/retry", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const customPrompt = typeof req.body?.customPrompt === "string" ? req.body.customPrompt.trim() : "";
    const useStrongModel = Boolean(req.body?.useStrongModel);

    const row = db.get<{
      id: number;
      is_shelf_set: number;
      extracted_json: string | null;
      deleted_at: string | null;
    }>("SELECT id, is_shelf_set, extracted_json, deleted_at FROM ai_catalog_queue WHERE id = ?", id);

    if (!row || row.deleted_at) {
      return res.status(404).json({ error: t("errors.aiQueueItemNotFound") });
    }

    const active = activeQueueAborts.get(id);
    if (active) {
      active.reason = "manual_refresh";
      try { active.controller.abort(new Error("MANUAL_REFRESH")); } catch {}
    }

    let prevMeta: Record<string, any> = {};
    if (row.extracted_json) {
      try { prevMeta = JSON.parse(row.extracted_json) || {}; } catch {}
    }
    const nextSeedMeta: Record<string, any> = {};
    if (typeof prevMeta._title_images_count === "number") {
      nextSeedMeta._title_images_count = prevMeta._title_images_count;
    }
    if (prevMeta._batch_override && typeof prevMeta._batch_override === "object") {
      nextSeedMeta._batch_override = prevMeta._batch_override;
    }
    preserveRelayCopiesCount(prevMeta, nextSeedMeta);
    preserveRelayShelfMeasuredMeta(prevMeta, nextSeedMeta);
    if (prevMeta.set_name && (Number(row.is_shelf_set) === 1 || prevMeta._preset_set_locked)) {
      nextSeedMeta.set_name = String(prevMeta.set_name);
    }
    if (customPrompt) nextSeedMeta._retry_custom_prompt = customPrompt;
    if (useStrongModel) nextSeedMeta._retry_use_strong_model = true;

    try {
      db.run(
        "UPDATE ai_catalog_queue SET processing_status = 'pending', processing_started_at = NULL, error_message = NULL, spine_extracted_json = '[]', extracted_json = ? WHERE id = ? AND deleted_at IS NULL",
        Object.keys(nextSeedMeta).length > 0 ? JSON.stringify(nextSeedMeta) : null,
        id
      );
      setTimeout(() => { void processPendingQueue(); }, 100);
      void processPendingQueue();
      res.json({ ok: true, id });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "שגיאה בהפעלת פענוח מחדש" });
    }
  });

  // Manual instant refresh + API key rotation for stuck/slow AI decoding item
  app.post("/api/ai-queue/:id/refresh", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db.get<{ id: number; deleted_at: string | null }>(
      "SELECT id, deleted_at FROM ai_catalog_queue WHERE id = ?",
      id
    );
    if (!row || row.deleted_at) {
      return res.status(404).json({ error: t("errors.aiQueueItemNotFound") });
    }
    const active = activeQueueAborts.get(id);
    let rotatedKey = false;
    if (active) {
      active.reason = "manual_refresh";
      if (active.activeApiKey) {
        markApiKeySlowCooldown(active.activeApiKey, 25_000, "הוחלף ידנית עקב חשיבה ארוכה");
        rotatedKey = true;
      }
      try { active.controller.abort(new Error("MANUAL_REFRESH")); } catch {}
    }
    db.run(
      "UPDATE ai_catalog_queue SET processing_status = 'pending', processing_started_at = NULL, error_message = NULL WHERE id = ? AND deleted_at IS NULL",
      id
    );
    setTimeout(() => { void processPendingQueue(); }, 120);
    void processPendingQueue();
    res.json({ ok: true, aborted: Boolean(active), rotatedKey });
  });

  // Approve queue item -> creates book(s) with sequential barcodes + print queue + optional async embedding
  app.post("/api/ai-queue/:id/approve", requireAdmin, (req, res) => {
    const id = Number(req.params.id);

    const {
      title = "",
      titles,
      titles_json,
      set_name = "",
      sub_series = "",
      set_global_number = null,
      set_global_end = null,
      author = "",
      authors,
      volume = "",
      coverage_range = "",
      publisher = "",
      pub_year = "",
      edition = "",
      category = "",
      categories,
      categories_json,
      tags = [],
      cabinet_id = null,
      shelf_number = 1,
      notes = "",
      status = "available",
      format_size = "",
      thickness_mm = null,
      pages_count = null,
      copiesCount = 1,
      reprintLabel = false,
      volumes, // optional array for batch shelf-set approval
      legacyResolution,
    } = req.body || {};

    const existingRow = db.get<{ id: number; image_path: string; extra_images_json: string; source_book_barcode?: string | null; legacy_item_id?: string | null; legacy_set_item_ids_json?: string | null; extracted_json?: string | null }>(
      "SELECT id, image_path, extra_images_json, source_book_barcode, legacy_item_id, legacy_set_item_ids_json, extracted_json FROM ai_catalog_queue WHERE id = ? AND deleted_at IS NULL",
      id
    );
    if (!existingRow) {
      return res.status(404).json({ error: t("errors.aiQueueItemNotFound") });
    }
    let parsedQueueMeta: Record<string, unknown> | null = null;
    if (existingRow.extracted_json) {
      try {
        parsedQueueMeta = JSON.parse(existingRow.extracted_json) as Record<string, unknown>;
      } catch {
        parsedQueueMeta = null;
      }
    }
    const approveSessionMeasuredTarget = resolveRelaySessionMeasuredTarget(parsedQueueMeta);

    const prefix = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'barcode_prefix'")?.value ?? "";
    let nextNum =
      Number.parseInt(db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'next_barcode'")?.value ?? "100001", 10) ||
      100001;
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + RETENTION_DAYS_MS).toISOString();
    const queueImagePaths = getItemImagePaths(existingRow).filter((p) => fs.existsSync(p));
    const tagsArr = parseTags(tags);
    const resolvedApproveAuthors = resolvePayloadAuthors({ authors, author });
    const resolvedApproveTitles = resolvePayloadTitles({ titles, titles_json, title });
    const resolvedApproveCategories = resolvePayloadCategories({ categories, categories_json, category });
    const createdBarcodes: string[] = [];

    const parsedThickness =
      thickness_mm !== null && thickness_mm !== "" && Number(thickness_mm) > 0 ? Number(thickness_mm) : null;
    const parsedPages =
      pages_count !== null && pages_count !== "" && Number(pages_count) > 0 ? Math.round(Number(pages_count)) : null;
    const parsedTopGlobalRange = normalizeGlobalNumberRange(set_global_number, set_global_end);
    const parsedTopGlobalNum = parsedTopGlobalRange?.start ?? null;
    const parsedTopGlobalEnd = parsedTopGlobalRange?.end ?? null;

    const cleanTopSetName = String(set_name || "").trim();
    const prefUnit: CoverageUnit = cleanTopSetName ? resolveSetPreferredCoverageUnit(db, cleanTopSetName) : "any";
    const batchUnit: CoverageUnit =
      Array.isArray(volumes) && volumes.length > 0
        ? (prefUnit !== "any" ? prefUnit : inferDominantCoverageUnit(volumes.map((v: any) => String(v?.coverage_range ?? coverage_range ?? ""))))
        : prefUnit;

    const srcBarcode = existingRow.source_book_barcode ? String(existingRow.source_book_barcode).trim() : "";
    const existingBookForRequeue = srcBarcode
      ? db.get<Record<string, any>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", srcBarcode)
      : undefined;

    // Single existing book re-queue approval: update existing book in place without creating duplicate shelf-set books
    if (existingBookForRequeue) {
      let effTitle = title;
      let effSub = sub_series;
      let effVol = volume;
      let effGlobalNum = parsedTopGlobalNum;
      let effGlobalEnd = parsedTopGlobalEnd;
      let effCov = coverage_range;
      let effPubYear = pub_year;
      let effFormatSize = format_size;
      let effNotes = notes;

      if (Array.isArray(volumes) && volumes.length > 0) {
        const selIdx = typeof req.body?.selectedVolumeIndex === "number" && req.body.selectedVolumeIndex >= 0 && req.body.selectedVolumeIndex < volumes.length
          ? req.body.selectedVolumeIndex
          : 0;
        const matchedVol = volumes[selIdx] || volumes[0];
        if (matchedVol) {
          if (matchedVol.title) effTitle = String(matchedVol.title).trim();
          if (matchedVol.volume) effVol = String(matchedVol.volume).trim();
          if (matchedVol.sub_series) effSub = String(matchedVol.sub_series).trim();
          if (matchedVol.coverage_range) effCov = String(matchedVol.coverage_range).trim();
          if (matchedVol.set_global_number != null || matchedVol.set_global_end != null) {
            const matchedRange = normalizeGlobalNumberRange(matchedVol.set_global_number, matchedVol.set_global_end);
            effGlobalNum = matchedRange?.start ?? null;
            effGlobalEnd = matchedRange?.end ?? null;
          }
          if (matchedVol.pub_year) effPubYear = String(matchedVol.pub_year).trim();
          if (matchedVol.format_size) effFormatSize = String(matchedVol.format_size).trim();
          if (matchedVol.notes) effNotes = matchedVol.notes ? (notes ? notes + " | " + matchedVol.notes : matchedVol.notes) : notes;
          if (!effTitle) {
            effTitle = resolveShelfSetBookTitle({
              rowTitle: matchedVol.title,
              setName: cleanTopSetName,
              baseTitle: "",
              subSeries: effSub,
              volume: effVol,
              setGlobalNumber: effGlobalNum,
              setGlobalEnd: effGlobalEnd,
              coverageRange: effCov,
              notes: matchedVol.notes,
            });
          }
        }
      }

      const splitRequeueSubVol = splitTrailingVolumeFromSubSeries(String(effSub || "").trim(), String(effVol || "").trim());
      const cleanSubSeries = splitRequeueSubVol.subSeries;
      const normalizedCoverage = normalizeCoverageRange(String(effCov || "").trim(), prefUnit);
      const splitRequeueVol = splitRequeueSubVol.volume;
      if (effTitle) {
        const volStripped = splitRequeueVol ? stripOverlappingVolumeFromTitle(effTitle, splitRequeueVol).cleanedTitle : effTitle;
        effTitle = (cleanSubSeries ? stripOverlappingSubSeriesFromTitle(volStripped, cleanSubSeries, cleanTopSetName) : volStripped) || cleanTopSetName || effTitle;
      }
      const finalVolume =
        !cleanSubSeries && isVolumeRedundantWithGlobalRange(splitRequeueVol, effGlobalNum, effGlobalEnd)
          ? ""
          : splitRequeueVol;

      db.transaction(() => {
        const code = String(existingBookForRequeue.barcode);
        const nextStatus =
          String(existingBookForRequeue.status || "") === "borrowed"
            ? "borrowed"
            : String(status || existingBookForRequeue.status || "available");
        const preservedLabelPrinted = Boolean(reprintLabel) ? 0 : Number(existingBookForRequeue.label_printed || 0);
        const effCleanTitle = String(effTitle || "").trim() || resolvedApproveTitles.primaryTitle;
        const effTitlesList = effCleanTitle
          ? normalizeTitlesList([effCleanTitle, ...resolvedApproveTitles.titles.slice(1)])
          : resolvedApproveTitles.titles;
        const effTitlesJson = serializeTitlesJson(effTitlesList);
        const norm = buildNormalizedBookSearch([
          code,
          effTitlesList[0] || effCleanTitle,
          ...effTitlesList,
          cleanTopSetName,
          cleanSubSeries,
          resolvedApproveAuthors.authorDisplay,
          ...resolvedApproveAuthors.authors,
          finalVolume,
          normalizedCoverage,
          String(publisher || "").trim(),
          String(effPubYear || "").trim(),
          String(edition || "").trim(),
          resolvedApproveCategories.primaryCategory,
          ...resolvedApproveCategories.categories,
          tagsArr.join(" "),
          String(effNotes || "").trim(),
        ]);

        const nextRequeueCabId = cabinet_id ? Number(cabinet_id) : (existingBookForRequeue.cabinet_id != null ? Number(existingBookForRequeue.cabinet_id) : null);
        const nextRequeueShelf = shelf_number ? Number(shelf_number) : (existingBookForRequeue.shelf_number != null ? Number(existingBookForRequeue.shelf_number) : null);
        const requeueLocUpdatedAt = resolveNextLocationUpdatedAt({
          prevCabinetId: existingBookForRequeue.cabinet_id != null ? Number(existingBookForRequeue.cabinet_id) : null,
          prevShelfNumber: existingBookForRequeue.shelf_number != null ? Number(existingBookForRequeue.shelf_number) : null,
          prevLocationUpdatedAt: existingBookForRequeue.location_updated_at ? String(existingBookForRequeue.location_updated_at) : null,
          prevCreatedAt: existingBookForRequeue.created_at ? String(existingBookForRequeue.created_at) : null,
          prevUpdatedAt: existingBookForRequeue.updated_at ? String(existingBookForRequeue.updated_at) : null,
          nextCabinetId: nextRequeueCabId,
          nextShelfNumber: nextRequeueShelf,
          nowIso: now,
          sessionMeasuredTarget: approveSessionMeasuredTarget,
        });
        db.run(
          "UPDATE books SET title = ?, titles_json = ?, set_name = ?, sub_series = ?, set_global_number = ?, set_global_end = ?, author = ?, authors_json = ?, volume = ?, coverage_range = ?, publisher = ?, pub_year = ?, edition = ?, category = ?, categories_json = ?, tags = ?, normalized_search = ?, cabinet_id = ?, shelf_number = ?, notes = ?, status = ?, label_printed = ?, format_size = ?, thickness_mm = ?, pages_count = ?, location_updated_at = ?, updated_at = ? WHERE barcode = ?",
          effTitlesList[0] || effCleanTitle,
          effTitlesJson,
          cleanTopSetName,
          cleanSubSeries,
          effGlobalNum,
          effGlobalEnd,
          resolvedApproveAuthors.authorDisplay,
          resolvedApproveAuthors.authorsJson,
          finalVolume,
          normalizedCoverage,
          String(publisher || "").trim(),
          String(effPubYear || "").trim(),
          String(edition || "").trim(),
          resolvedApproveCategories.primaryCategory,
          resolvedApproveCategories.categoriesJson,
          JSON.stringify(tagsArr),
          norm,
          nextRequeueCabId,
          nextRequeueShelf,
          String(effNotes || "").trim(),
          nextStatus,
          preservedLabelPrinted,
          String(effFormatSize || "").trim(),
          parsedThickness,
          parsedPages,
          requeueLocUpdatedAt,
          now,
          code
        );

        for (const imgPath of queueImagePaths) {
          db.run(
            "INSERT INTO book_images (book_barcode, file_path, mime_type, source_type, queue_id, created_at, expires_at) VALUES (?, ?, ?, 'ai_queue', ?, ?, ?)",
            code,
            imgPath,
            detectMimeFromExt(imgPath),
            id,
            now,
            expiresAt
          );
        }

        if (existingBookForRequeue.sync_id) {
          enqueueSyncOutbox(db, "book", String(existingBookForRequeue.sync_id), "upsert", { barcode: code });
        }
        db.run("UPDATE ai_catalog_queue SET approval_status = 'approved' WHERE id = ?", id);
        createdBarcodes.push(code);
      });

      const legItemForRequeue = existingRow.legacy_item_id ? String(existingRow.legacy_item_id).trim() : "";
      if (legItemForRequeue && !legacyResolution?.splitAsNewEdition) {
        try {
          const cabCodeRq = cabinet_id ? (db.get<{ code: string }>("SELECT code FROM cabinets WHERE id = ?", Number(cabinet_id))?.code || "") : "";
          const legRq = applyLegacyEnrichmentAfterQueueApprove(db, {
            legacyItemId: legItemForRequeue,
            resolvedFields: legacyResolution?.resolvedFields || {
              title: String(effTitle || "").trim() || undefined,
              author: resolvedApproveAuthors.authorDisplay || undefined,
              publisher: String(publisher || "").trim() || undefined,
              pub_year: String(effPubYear || "").trim() || undefined,
              category: resolvedApproveCategories.primaryCategory || undefined,
              notes: String(effNotes || "").trim() || undefined,
            },
            propagateFields: legacyResolution?.propagateFields || {},
            cabinet_id: cabinet_id ? Number(cabinet_id) : null,
            cabinet_code: cabCodeRq,
            shelf_number: shelf_number ? Number(shelf_number) : null,
            createdBarcodes,
          });
          const syncRq = getSyncService?.();
          if (syncRq?.isConnected() && legRq.updatedLegacyItems.length > 0) {
            void syncRq.pushLegacyImportItems(legRq.updatedLegacyItems).catch(() => {});
          }
        } catch {}
      }
      return res.json({ ok: true, barcodes: createdBarcodes, updatedExisting: true });
    }

    // Batch shelf-set approval (supports empty volume via title / sub_series / coverage_range / notes)
    if (Array.isArray(volumes) && volumes.length > 0) {
      const topBaseTitle = resolvedApproveTitles.primaryTitle || (title ? String(title).trim() : "");
      const rawApprovableVolumes = selectApprovableShelfSetRows(volumes, topBaseTitle || cleanTopSetName);
      const legacyHandledSetIds = new Set<string>(
        legacyResolution && !legacyResolution.splitAsNewEdition && Array.isArray(legacyResolution.matchedSetItems)
          ? legacyResolution.matchedSetItems
              .filter((m: any) => m && m.legacy_id)
              .map((m: any) => String(m.legacy_id).trim())
          : []
      );
      const approvableVolumes = legacyHandledSetIds.size > 0
        ? rawApprovableVolumes.filter((v: any) => !v?.legacy_id || !legacyHandledSetIds.has(String(v.legacy_id).trim()))
        : rawApprovableVolumes;
      if (approvableVolumes.length === 0 && legacyHandledSetIds.size === 0) {
        return res.status(400).json({ error: t("catalog.shelfSetMissingRowContent") });
      }
      db.transaction(() => {
        for (const volItem of approvableVolumes) {
          const hasRowGlobal = volItem?.set_global_number != null && volItem?.set_global_number !== "";
          const rowGlobalRange = normalizeGlobalNumberRange(
            hasRowGlobal ? volItem.set_global_number : parsedTopGlobalNum,
            hasRowGlobal ? volItem?.set_global_end : parsedTopGlobalEnd
          );
          const cleanedRow = normalizeShelfSetVolumeRow(
            {
              title: volItem?.title ? String(volItem.title) : "",
              sub_series: volItem?.sub_series ?? sub_series ?? "",
              volume: volItem?.volume ? String(volItem.volume) : "",
              set_global_number: rowGlobalRange?.start ?? null,
              set_global_end: rowGlobalRange?.end ?? null,
              notes: volItem?.notes ? String(volItem.notes) : "",
            },
            { setName: cleanTopSetName, baseTitle: topBaseTitle }
          );
          const vName = String(cleanedRow.volume || "").trim();
          const vRowTitle = String(cleanedRow.title || "").trim();
          const vSubSeries = String(cleanedRow.sub_series || "").trim();
          const vGlobalNum = cleanedRow.set_global_number ?? null;
          const vGlobalEnd = cleanedRow.set_global_end ?? null;
          const vCoverage = normalizeCoverageRange(String(volItem?.coverage_range ?? coverage_range ?? "").trim(), batchUnit);
          const vPubYear = String(volItem?.pub_year ?? pub_year ?? "").trim();
          const vFormatSize = String(volItem?.format_size ?? format_size ?? "").trim();
          const vCopies = Math.max(1, Math.min(20, Number(volItem.copiesCount) || 1));
          const vRowNotes = String(cleanedRow.notes || "").trim();
          const vTitle = resolveShelfSetBookTitle({
            rowTitle: vRowTitle,
            setName: cleanTopSetName,
            baseTitle: topBaseTitle,
            subSeries: vSubSeries,
            volume: vName,
            setGlobalNumber: vGlobalNum,
            setGlobalEnd: vGlobalEnd,
            coverageRange: vCoverage,
            notes: vRowNotes,
          });
          const vTitles = resolvedApproveTitles.titles.length > 0
            ? normalizeTitlesList([vTitle, ...resolvedApproveTitles.titles.slice(1)])
            : (vTitle ? [vTitle] : []);
          const vTitlesJson = serializeTitlesJson(vTitles);
          const vNotes = vRowNotes ? `${notes ? notes + " | " : ""}${vRowNotes}` : notes;

          for (let c = 0; c < vCopies; c++) {
            while (db.get("SELECT barcode FROM books WHERE barcode = ?", prefix + String(nextNum))) {
              nextNum++;
            }
            const code = prefix + String(nextNum);
            nextNum++;
            const syncId = newSyncId();
            const norm = buildNormalizedBookSearch([
              code,
              vTitles[0] || vTitle,
              ...vTitles,
              String(set_name || ""),
              vSubSeries,
              resolvedApproveAuthors.authorDisplay,
              ...resolvedApproveAuthors.authors,
              vName,
              vCoverage,
              String(publisher || ""),
              String(pub_year || ""),
              String(edition || ""),
              resolvedApproveCategories.primaryCategory,
              ...resolvedApproveCategories.categories,
              tagsArr.join(" "),
              vNotes,
            ]);

            const batchCabId = cabinet_id ? Number(cabinet_id) : null;
            const batchShelfNum = shelf_number ? Number(shelf_number) : 1;
            const batchLocUpdatedAt = resolveNextLocationUpdatedAt({
              isNew: true,
              nextCabinetId: batchCabId,
              nextShelfNumber: batchShelfNum,
              nowIso: now,
              sessionMeasuredTarget: approveSessionMeasuredTarget,
            });
            db.run(
              `INSERT INTO books (barcode, title, titles_json, set_name, sub_series, set_global_number, set_global_end, author, authors_json, volume, coverage_range, publisher, pub_year, edition, category, categories_json, tags, normalized_search, cabinet_id, shelf_number, notes, status, label_printed, created_at, format_size, thickness_mm, pages_count, barcode_status, location_updated_at, sync_id, updated_at) 
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'assigned', ?, ?, ?)`,
              code,
              vTitles[0] || vTitle,
              vTitlesJson,
              String(set_name || "").trim(),
              vSubSeries,
              vGlobalNum,
              vGlobalEnd,
              resolvedApproveAuthors.authorDisplay,
              resolvedApproveAuthors.authorsJson,
              vName,
              vCoverage,
              String(publisher || "").trim(),
              vPubYear,
              String(edition || "").trim(),
              resolvedApproveCategories.primaryCategory,
              resolvedApproveCategories.categoriesJson,
              JSON.stringify(tagsArr),
              norm,
              batchCabId,
              batchShelfNum,
              String(vNotes).trim(),
              String(status),
              now,
              vFormatSize,
              parsedThickness,
              parsedPages,
              batchLocUpdatedAt,
              syncId,
              now
            );
            for (const imgPath of queueImagePaths) {
              db.run(
                "INSERT INTO book_images (book_barcode, file_path, mime_type, source_type, queue_id, created_at, expires_at) VALUES (?, ?, ?, 'ai_queue', ?, ?, ?)",
                code,
                imgPath,
                detectMimeFromExt(imgPath),
                id,
                now,
                expiresAt
              );
            }
            enqueueSyncOutbox(db, "book", syncId, "upsert", { barcode: code });
            createdBarcodes.push(code);
          }
        }
        db.run(
          "INSERT INTO settings (key, value) VALUES ('next_barcode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          String(nextNum)
        );
        db.run("UPDATE ai_catalog_queue SET approval_status = 'approved' WHERE id = ?", id);
      });
    } else {
      // Standard single queue item approval
      if (!resolvedApproveTitles.primaryTitle) {
        return res.status(400).json({ error: t("errors.aiTitleRequiredBeforeApprove") });
      }

      const splitSingleSubVol = splitTrailingVolumeFromSubSeries(String(sub_series || "").trim(), String(volume || "").trim());
      const cleanSubSeries = splitSingleSubVol.subSeries;
      const normalizedCoverage = normalizeCoverageRange(String(coverage_range || "").trim(), prefUnit);
      const splitSingleVol = splitSingleSubVol.volume;
      const cleanApproveSingleTitle = (raw: string): string => {
        const volStripped = splitSingleVol ? stripOverlappingVolumeFromTitle(raw, splitSingleVol).cleanedTitle : raw;
        return cleanSubSeries ? stripOverlappingSubSeriesFromTitle(volStripped, cleanSubSeries, cleanTopSetName) : volStripped;
      };
      const cleanedSingleTitlesList = dedupeRedundantTitles(
        resolvedApproveTitles.titles.map((t) => cleanApproveSingleTitle(t) || cleanTopSetName || t).filter(Boolean),
        { volume: splitSingleVol, sub_series: cleanSubSeries, set_name: cleanTopSetName }
      );
      const finalVolume =
        !cleanSubSeries && isVolumeRedundantWithGlobalRange(splitSingleVol, parsedTopGlobalNum, parsedTopGlobalEnd)
          ? ""
          : splitSingleVol;
      const finalSinglePrimaryTitle = cleanedSingleTitlesList[0] || cleanApproveSingleTitle(resolvedApproveTitles.primaryTitle) || cleanTopSetName || resolvedApproveTitles.primaryTitle;
      const finalSingleTitlesJson = serializeTitlesJson(cleanedSingleTitlesList.length > 0 ? cleanedSingleTitlesList : (finalSinglePrimaryTitle ? [finalSinglePrimaryTitle] : []));
      const srcBarcode = existingRow.source_book_barcode ? String(existingRow.source_book_barcode).trim() : "";

      const existingBookForRequeue = srcBarcode
        ? db.get<Record<string, any>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", srcBarcode)
        : undefined;

      if (existingBookForRequeue) {
        db.transaction(() => {
          const code = String(existingBookForRequeue.barcode);
          const nextStatus =
            String(existingBookForRequeue.status || "") === "borrowed"
              ? "borrowed"
              : String(status || existingBookForRequeue.status || "available");
          const preservedLabelPrinted = Boolean(reprintLabel) ? 0 : Number(existingBookForRequeue.label_printed || 0);
          const norm = buildNormalizedBookSearch([
            code,
            finalSinglePrimaryTitle,
            ...cleanedSingleTitlesList,
            cleanTopSetName,
            cleanSubSeries,
            resolvedApproveAuthors.authorDisplay,
            ...resolvedApproveAuthors.authors,
            finalVolume,
            normalizedCoverage,
            String(publisher),
            String(pub_year),
            String(edition),
            resolvedApproveCategories.primaryCategory,
            ...resolvedApproveCategories.categories,
            tagsArr.join(" "),
            String(notes),
          ]);
          const nextSingleReqCabId = cabinet_id ? Number(cabinet_id) : null;
          const nextSingleReqShelf = shelf_number ? Number(shelf_number) : null;
          const singleReqLocUpdatedAt = resolveNextLocationUpdatedAt({
            prevCabinetId: existingBookForRequeue.cabinet_id != null ? Number(existingBookForRequeue.cabinet_id) : null,
            prevShelfNumber: existingBookForRequeue.shelf_number != null ? Number(existingBookForRequeue.shelf_number) : null,
            prevLocationUpdatedAt: existingBookForRequeue.location_updated_at ? String(existingBookForRequeue.location_updated_at) : null,
            prevCreatedAt: existingBookForRequeue.created_at ? String(existingBookForRequeue.created_at) : null,
            prevUpdatedAt: existingBookForRequeue.updated_at ? String(existingBookForRequeue.updated_at) : null,
            nextCabinetId: nextSingleReqCabId,
            nextShelfNumber: nextSingleReqShelf,
            nowIso: now,
            sessionMeasuredTarget: approveSessionMeasuredTarget,
          });
          db.run(
            "UPDATE books SET title = ?, titles_json = ?, set_name = ?, sub_series = ?, set_global_number = ?, set_global_end = ?, author = ?, authors_json = ?, volume = ?, coverage_range = ?, publisher = ?, pub_year = ?, edition = ?, category = ?, categories_json = ?, tags = ?, normalized_search = ?, cabinet_id = ?, shelf_number = ?, notes = ?, status = ?, label_printed = ?, format_size = ?, thickness_mm = ?, pages_count = ?, location_updated_at = ?, updated_at = ? WHERE barcode = ?",
            finalSinglePrimaryTitle,
            finalSingleTitlesJson,
            cleanTopSetName,
            cleanSubSeries,
            parsedTopGlobalNum,
            parsedTopGlobalEnd,
            resolvedApproveAuthors.authorDisplay,
            resolvedApproveAuthors.authorsJson,
            finalVolume,
            normalizedCoverage,
            String(publisher).trim(),
            String(pub_year).trim(),
            String(edition).trim(),
            resolvedApproveCategories.primaryCategory,
            resolvedApproveCategories.categoriesJson,
            JSON.stringify(tagsArr),
            norm,
            nextSingleReqCabId,
            nextSingleReqShelf,
            String(notes).trim(),
            nextStatus,
            preservedLabelPrinted,
            String(format_size || "").trim(),
            parsedThickness,
            parsedPages,
            singleReqLocUpdatedAt,
            now,
            code
          );
          const existingImgPaths = new Set(
            db.all<{ file_path: string }>("SELECT file_path FROM book_images WHERE book_barcode = ? AND deleted_at IS NULL", code).map((r) => r.file_path)
          );
          for (const imgPath of queueImagePaths) {
            if (existingImgPaths.has(imgPath)) continue;
            db.run(
              "INSERT INTO book_images (book_barcode, file_path, mime_type, source_type, queue_id, created_at, expires_at) VALUES (?, ?, ?, 'ai_queue', ?, ?, ?)",
              code,
              imgPath,
              detectMimeFromExt(imgPath),
              id,
              now,
              expiresAt
            );
          }
          if (existingBookForRequeue.sync_id) {
            enqueueSyncOutbox(db, "book", String(existingBookForRequeue.sync_id), "upsert", { barcode: code });
          }
          db.run("UPDATE ai_catalog_queue SET approval_status = 'approved' WHERE id = ?", id);
          createdBarcodes.push(code);
        });
      } else {
        const count = Math.max(1, Math.min(200, Number(copiesCount) || 1));
        db.transaction(() => {
          for (let i = 0; i < count; i++) {
          while (db.get("SELECT barcode FROM books WHERE barcode = ?", prefix + String(nextNum))) {
            nextNum++;
          }
          const code = prefix + String(nextNum);
          nextNum++;
          const syncId = newSyncId();
          const norm = buildNormalizedBookSearch([
            code,
            finalSinglePrimaryTitle,
            ...cleanedSingleTitlesList,
            cleanTopSetName,
            cleanSubSeries,
            resolvedApproveAuthors.authorDisplay,
            ...resolvedApproveAuthors.authors,
            finalVolume,
            normalizedCoverage,
            String(publisher),
            String(pub_year),
            String(edition),
            resolvedApproveCategories.primaryCategory,
            ...resolvedApproveCategories.categories,
            tagsArr.join(" "),
            String(notes),
          ]);
          const singleCabId = cabinet_id ? Number(cabinet_id) : null;
          const singleShelfNum = shelf_number ? Number(shelf_number) : 1;
          const singleLocUpdatedAt = resolveNextLocationUpdatedAt({
            isNew: true,
            nextCabinetId: singleCabId,
            nextShelfNumber: singleShelfNum,
            nowIso: now,
            sessionMeasuredTarget: approveSessionMeasuredTarget,
          });
          db.run(
            "INSERT INTO books (barcode, title, titles_json, set_name, sub_series, set_global_number, set_global_end, author, authors_json, volume, coverage_range, publisher, pub_year, edition, category, categories_json, tags, normalized_search, cabinet_id, shelf_number, notes, status, label_printed, created_at, format_size, thickness_mm, pages_count, barcode_status, location_updated_at, sync_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'assigned', ?, ?, ?)",
            code,
            finalSinglePrimaryTitle,
            finalSingleTitlesJson,
            cleanTopSetName,
            cleanSubSeries,
            parsedTopGlobalNum,
            parsedTopGlobalEnd,
            resolvedApproveAuthors.authorDisplay,
            resolvedApproveAuthors.authorsJson,
            finalVolume,
            normalizedCoverage,
            String(publisher).trim(),
            String(pub_year).trim(),
            String(edition).trim(),
            resolvedApproveCategories.primaryCategory,
            resolvedApproveCategories.categoriesJson,
            JSON.stringify(tagsArr),
            norm,
            singleCabId,
            singleShelfNum,
            String(notes).trim(),
            String(status),
            now,
            String(format_size || "").trim(),
            parsedThickness,
            parsedPages,
            singleLocUpdatedAt,
            syncId,
            now
          );
          for (const imgPath of queueImagePaths) {
            db.run(
              "INSERT INTO book_images (book_barcode, file_path, mime_type, source_type, queue_id, created_at, expires_at) VALUES (?, ?, ?, 'ai_queue', ?, ?, ?)",
              code,
              imgPath,
              detectMimeFromExt(imgPath),
              id,
              now,
              expiresAt
            );
          }
          enqueueSyncOutbox(db, "book", syncId, "upsert", { barcode: code });
          createdBarcodes.push(code);
        }
        db.run(
          "INSERT INTO settings (key, value) VALUES ('next_barcode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          String(nextNum)
        );
        db.run("UPDATE ai_catalog_queue SET approval_status = 'approved' WHERE id = ?", id);
      });
      }
    }

    // Best-effort non-blocking 768d embedding generation when online & API key configured
    const cfg = getAiConfig(db);
    if (cfg.hasAnyKey && createdBarcodes.length > 0) {
      const embText = buildBookEmbeddingText({
        title: resolvedApproveTitles.primaryTitle,
        titles: resolvedApproveTitles.titles,
        set_name,
        sub_series,
        coverage_range,
        author: resolvedApproveAuthors.authorDisplay,
        authors: resolvedApproveAuthors.authors,
        volume,
        publisher,
        pub_year,
        edition,
        category: resolvedApproveCategories.primaryCategory,
        categories: resolvedApproveCategories.categories,
        tags: tagsArr,
        notes,
      });
      void generateTextEmbedding(db, embText)
        .then((vec) => {
          const blob = float32ToBlob(vec);
          const embNow = new Date().toISOString();
          for (const bc of createdBarcodes) {
            db.run("UPDATE books SET embedding = ?, updated_at = ? WHERE barcode = ?", blob, embNow, bc);
            const row = db.get<{ sync_id: string }>("SELECT sync_id FROM books WHERE barcode = ?", bc);
            if (row?.sync_id) enqueueSyncOutbox(db, "book", row.sync_id, "upsert", { barcode: bc });
          }
          onSyncTrigger?.();
        })
        .catch(() => {});
    }

    // Link approved AI queue item back to legacy_import_items (single or shelf-set)
    let legacyUpdatedCount = 0;
    let legacyPropagatedCount = 0;
    const rowLegacyItemId = existingRow.legacy_item_id ? String(existingRow.legacy_item_id).trim() : "";
    const rowLegacySetIds = parseLegacySetIdsField(existingRow.legacy_set_item_ids_json);
    const legResInput = legacyResolution && typeof legacyResolution === "object" ? (legacyResolution as LegacyResolutionPayload) : null;
    if (legResInput || rowLegacyItemId || rowLegacySetIds.length > 0) {
      try {
        const cabCodeForLegacy = cabinet_id
          ? (db.get<{ code: string }>("SELECT code FROM cabinets WHERE id = ?", Number(cabinet_id))?.code || "")
          : "";
        const legOutcome = applyLegacyEnrichmentAfterQueueApprove(db, {
          legacyItemId: legResInput?.legacyItemId ?? (rowLegacyItemId || null),
          legacySetItemIds: legResInput?.legacySetItemIds?.length ? legResInput.legacySetItemIds : rowLegacySetIds,
          splitAsNewEdition: Boolean(legResInput?.splitAsNewEdition),
          resolvedFields: legResInput?.resolvedFields || {
            title: String(title || "").trim() || undefined,
            author: resolvedApproveAuthors.authorDisplay || undefined,
            publisher: String(publisher || "").trim() || undefined,
            pub_year: String(pub_year || "").trim() || undefined,
            edition: String(edition || "").trim() || undefined,
            category: resolvedApproveCategories.primaryCategory || undefined,
            notes: String(notes || "").trim() || undefined,
          },
          propagateFields: legResInput?.propagateFields || {},
          matchedSetItems: Array.isArray(legResInput?.matchedSetItems) ? legResInput!.matchedSetItems : undefined,
          cabinet_id: cabinet_id ? Number(cabinet_id) : null,
          cabinet_code: cabCodeForLegacy,
          shelf_number: shelf_number ? Number(shelf_number) : null,
          copiesCount: Number(copiesCount) || 1,
          createdBarcodes,
        });
        legacyUpdatedCount = legOutcome.updatedLegacyItems.length;
        legacyPropagatedCount = legOutcome.propagatedCount;
        const sync = getSyncService?.();
        if (sync?.isConnected() && legOutcome.updatedLegacyItems.length > 0) {
          void sync.pushLegacyImportItems(legOutcome.updatedLegacyItems).catch(() => {});
        }
      } catch (legErr) {
        console.warn("[LegacyAiApprove] Failed linking legacy item:", legErr);
      }
    }

    res.status(201).json({ ok: true, barcodes: createdBarcodes, nextBarcode: prefix + String(nextNum), legacyUpdatedCount, legacyPropagatedCount });
  });

  app.post("/api/ai-queue/:id/reject", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const active = activeQueueAborts.get(id);
    if (active) {
      active.reason = "deleted";
      try { active.controller.abort(new Error("SOFT_DELETED")); } catch {}
    }
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + RETENTION_DAYS_MS).toISOString();
    db.run(
      `UPDATE ai_catalog_queue
       SET approval_status = 'rejected',
           processing_status = CASE WHEN processing_status = 'processing' THEN 'pending' ELSE processing_status END,
           processing_started_at = NULL,
           deleted_at = COALESCE(deleted_at, ?),
           recycle_expires_at = COALESCE(recycle_expires_at, ?)
       WHERE id = ?`,
      nowIso,
      expiresAt,
      id
    );
    res.json({ ok: true, recycled: true, expiresAt });
  });

  app.delete("/api/ai-queue/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const active = activeQueueAborts.get(id);
    if (active) {
      active.reason = "deleted";
      try { active.controller.abort(new Error("SOFT_DELETED")); } catch {}
    }
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + RETENTION_DAYS_MS).toISOString();
    db.run(
      `UPDATE ai_catalog_queue
       SET approval_status = 'rejected',
           processing_status = CASE WHEN processing_status = 'processing' THEN 'pending' ELSE processing_status END,
           processing_started_at = NULL,
           deleted_at = COALESCE(deleted_at, ?),
           recycle_expires_at = COALESCE(recycle_expires_at, ?)
       WHERE id = ?`,
      nowIso,
      expiresAt,
      id
    );
    res.json({ ok: true, recycled: true, expiresAt });
  });

  // --- 30-Day Retained Book Images & Post-Approval AI Re-Edit ---
  app.get("/api/books/:barcode/images", requireAdmin, (req, res) => {
    const barcode = String(req.params.barcode || "").trim();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const rows = db.all<{
      id: number;
      book_barcode: string;
      file_path: string;
      mime_type: string;
      source_type: string;
      created_at: string;
      expires_at: string;
    }>(
      "SELECT id, book_barcode, file_path, mime_type, source_type, created_at, expires_at FROM book_images WHERE book_barcode = ? AND deleted_at IS NULL AND expires_at > ? ORDER BY id ASC",
      barcode,
      nowIso
    );
    const images = rows
      .filter((r) => fs.existsSync(r.file_path))
      .map((r) => ({
        id: r.id,
        book_barcode: r.book_barcode,
        mime_type: r.mime_type || detectMimeFromExt(r.file_path),
        source_type: r.source_type,
        created_at: r.created_at,
        expires_at: r.expires_at,
        days_remaining: Math.max(1, Math.ceil((Date.parse(r.expires_at) - nowMs) / 86_400_000)),
      }));
    res.json({ images });
  });

  app.get("/api/books/:barcode/images/:imageId", requireAdmin, (req, res) => {
    const barcode = String(req.params.barcode || "").trim();
    const imageId = Number(req.params.imageId);
    const row = db.get<{ file_path: string; mime_type: string }>(
      "SELECT file_path, mime_type FROM book_images WHERE id = ? AND book_barcode = ? AND deleted_at IS NULL",
      imageId,
      barcode
    );
    if (!row || !row.file_path || !fs.existsSync(row.file_path)) {
      return res.status(404).send("Image not found");
    }
    res.type(row.mime_type || detectMimeFromExt(row.file_path));
    res.sendFile(path.resolve(row.file_path));
  });

  app.post("/api/books/:barcode/ai-reanalyze", requireAdmin, async (req, res) => {
    const barcode = String(req.params.barcode || "").trim();
    const book = db.get<Record<string, unknown>>(
      "SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL",
      barcode
    );
    if (!book) {
      return res.status(404).json({ error: t("errors.bookNotFound") });
    }
    const cfg = getAiConfig(db);
    if (!cfg.hasAnyKey) {
      return res.status(400).json({ error: t("errors.aiNoActiveKeys") });
    }

    const customPrompt = typeof req.body?.customPrompt === "string" ? req.body.customPrompt.trim() : "";
    const rawExtraImages = Array.isArray(req.body?.extraImages) ? req.body.extraImages.slice(0, 6) : [];
    const saveExtraImages = req.body?.saveExtraImages !== false;

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + RETENTION_DAYS_MS).toISOString();
    const savedRows = db.all<{ id: number; file_path: string; mime_type: string }>(
      "SELECT id, file_path, mime_type FROM book_images WHERE book_barcode = ? AND deleted_at IS NULL AND expires_at > ? ORDER BY id ASC",
      barcode,
      nowIso
    ).filter((r) => fs.existsSync(r.file_path));

    const imageParts: Array<{ buffer: Buffer; mimeType: string }> = savedRows.map((r) => ({
      buffer: fs.readFileSync(r.file_path),
      mimeType: r.mime_type || detectMimeFromExt(r.file_path),
    }));

    let usedExtraImagesCount = 0;
    for (const ex of rawExtraImages) {
      const rawB64 = String(ex?.imageBase64 || ex || "");
      if (!rawB64) continue;
      const cleanB64 = rawB64.includes(",") ? rawB64.split(",")[1] : rawB64;
      const mime = String(ex?.mimeType || "image/jpeg");
      const buf = Buffer.from(cleanB64, "base64");
      if (buf.length === 0) continue;
      imageParts.push({ buffer: buf, mimeType: mime });
      usedExtraImagesCount++;
      if (saveExtraImages) {
        const savedPath = saveBase64ToFile(rawB64, mime);
        if (savedPath) {
          db.run(
            "INSERT INTO book_images (book_barcode, file_path, mime_type, source_type, created_at, expires_at) VALUES (?, ?, ?, 'reedit_upload', ?, ?)",
            barcode,
            savedPath,
            mime,
            nowIso,
            expiresAt
          );
        }
      }
    }

    if (imageParts.length === 0 && !customPrompt) {
      return res.status(400).json({ error: "לא נמצאו תמונות שמורות ולא סופקה הנחיית עריכה" });
    }

    try {
      const bookSetCtx = book.set_name
        ? lookupExistingSetContext(db, String(book.set_name), String(book.edition || ""), String(book.publisher || ""))
        : undefined;
      const proposed = await reanalyzeApprovedBook(
        db,
        {
          title: String(book.title || ""),
          titles_json: String(book.titles_json || "[]"),
          set_name: String(book.set_name || ""),
          sub_series: String(book.sub_series || ""),
          set_global_number: book.set_global_number != null ? Number(book.set_global_number) : null,
          set_global_end: book.set_global_end != null ? Number(book.set_global_end) : null,
          coverage_range: String(book.coverage_range || ""),
          author: String(book.author || ""),
          authors_json: String(book.authors_json || "[]"),
          volume: String(book.volume || ""),
          publisher: String(book.publisher || ""),
          pub_year: String(book.pub_year || ""),
          edition: String(book.edition || ""),
          category: String(book.category || ""),
          categories_json: String(book.categories_json || "[]"),
          notes: String(book.notes || ""),
          tags: parseTags(book.tags),
        },
        imageParts,
        customPrompt,
        { timeoutMs: 45_000, existingSetContext: bookSetCtx }
      );
      const proposedAuthors = resolvePayloadAuthors(proposed).authors;
      if (proposedAuthors.length > 0) {
        const matchedProp = applyAuthorAuthorityMatches(db, proposedAuthors);
        proposed.authors = matchedProp.authors;
        proposed.author = matchedProp.authorDisplay;
      } else {
        proposed.authors = [];
        proposed.author = "";
      }
      if (proposed.set_name) {
        const setMatch = findAuthorityMatch(db, "set_name", proposed.set_name);
        if (setMatch && setMatch.confidence === "high") proposed.set_name = setMatch.match;
      }
      if (proposed.publisher) {
        const pubMatch = findAuthorityMatch(db, "publisher", proposed.publisher);
        if (pubMatch && pubMatch.confidence === "high") proposed.publisher = pubMatch.match;
      }
      cleanupAiExtractedTitles(proposed);
      res.json({
        ok: true,
        proposed,
        usedSavedImagesCount: savedRows.length,
        usedExtraImagesCount,
      });
    } catch (err) {
      res.status(502).json({ error: formatGeminiError(err) });
    }
  });

  // Send an approved book back to the AI catalog queue (preserving barcode & label_printed on re-approval)
  app.post("/api/books/:barcode/send-to-queue", requireAdmin, (req, res) => {
    const barcode = String(req.params.barcode || "").trim();
    const book = db.get<Record<string, any>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", barcode);
    if (!book) {
      return res.status(404).json({ error: t("errors.bookNotFound") });
    }
    const customPrompt = typeof req.body?.customPrompt === "string" ? req.body.customPrompt.trim() : "";
    const useStrongModel = Boolean(req.body?.useStrongModel);
    const autoProcess = req.body?.autoProcess !== false;
    const rawExtraImages = Array.isArray(req.body?.extraImages) ? req.body.extraImages.slice(0, 6) : [];

    const nowIso = new Date().toISOString();
    const savedRows = db.all<{ id: number; file_path: string }>(
      "SELECT id, file_path FROM book_images WHERE book_barcode = ? AND deleted_at IS NULL AND expires_at > ? ORDER BY id ASC",
      barcode,
      nowIso
    ).filter((r) => fs.existsSync(r.file_path));

    const imagePaths: string[] = savedRows.map((r) => r.file_path);
    for (const ex of rawExtraImages) {
      const savedPath = saveBase64ToFile(ex?.imageBase64 || ex, ex?.mimeType || "image/jpeg");
      if (savedPath) imagePaths.push(savedPath);
    }

    const firstPath = imagePaths[0] || "";
    const extraPaths = imagePaths.slice(1);
    const origQueue = db.get<{ is_shelf_set: number; extracted_json: string }>(
      "SELECT q.is_shelf_set, q.extracted_json FROM book_images bi JOIN ai_catalog_queue q ON bi.queue_id = q.id WHERE bi.book_barcode = ? AND bi.deleted_at IS NULL ORDER BY bi.id DESC LIMIT 1",
      barcode
    );
    const origIsShelfSet = Number(origQueue?.is_shelf_set) === 1;
    let origPresetSet = "";
    try {
      const pm = JSON.parse(origQueue?.extracted_json || "{}");
      if (pm?.set_name) origPresetSet = String(pm.set_name).trim();
    } catch {}

    const initialMeta: Record<string, any> = {
      _clean_image_requeue: true,
      ...(origIsShelfSet || origPresetSet ? { set_name: String(book.set_name || origPresetSet || "").trim() } : {}),
    };
    if (customPrompt) initialMeta._retry_custom_prompt = customPrompt;
    if (useStrongModel) initialMeta._retry_use_strong_model = true;

    const existingPending = db.get<{ id: number }>(
      "SELECT id FROM ai_catalog_queue WHERE source_book_barcode = ? AND approval_status = 'pending' AND deleted_at IS NULL",
      barcode
    );

    let queueId: number;
    if (existingPending) {
      queueId = existingPending.id;
      db.run(
        "UPDATE ai_catalog_queue SET image_path = ?, extra_images_json = ?, default_cabinet_id = ?, default_shelf_number = ?, extracted_json = ?, processing_status = 'pending', processing_started_at = NULL, error_message = NULL WHERE id = ?",
        firstPath,
        JSON.stringify(extraPaths),
        book.cabinet_id ? Number(book.cabinet_id) : null,
        book.shelf_number ? Number(book.shelf_number) : null,
        JSON.stringify(initialMeta),
        queueId
      );
    } else {
      const info = db.run(
        "INSERT INTO ai_catalog_queue (image_path, extra_images_json, default_cabinet_id, default_shelf_number, source_book_barcode, extracted_json, processing_status, approval_status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', 'pending', ?)",
        firstPath,
        JSON.stringify(extraPaths),
        book.cabinet_id ? Number(book.cabinet_id) : null,
        book.shelf_number ? Number(book.shelf_number) : null,
        barcode,
        JSON.stringify(initialMeta),
        nowIso
      );
      queueId = info.lastInsertRowid;
    }

    if (autoProcess) {
      void processPendingQueue();
    }
    res.status(201).json({ ok: true, id: queueId, source_book_barcode: barcode });
  });

  app.post("/api/books/bulk-send-to-queue", requireAdmin, (req, res) => {
    const rawBarcodes = Array.isArray(req.body?.barcodes) ? req.body.barcodes : [];
    const barcodes = Array.from(new Set(rawBarcodes.map((b: unknown) => String(b || "").trim()).filter(Boolean)));
    const customPrompt = typeof req.body?.customPrompt === "string" ? req.body.customPrompt.trim() : "";
    const useStrongModel = Boolean(req.body?.useStrongModel);
    const autoProcess = req.body?.autoProcess !== false;

    if (barcodes.length === 0) {
      return res.status(400).json({ error: "לא נבחרו ספרים לשליחה לתור" });
    }

    const nowIso = new Date().toISOString();
    const ids: number[] = [];

    db.transaction(() => {
      for (const barcode of barcodes) {
        const book = db.get<Record<string, any>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", barcode);
        if (!book) continue;
        const savedRows = db.all<{ file_path: string }>(
          "SELECT file_path FROM book_images WHERE book_barcode = ? AND deleted_at IS NULL AND expires_at > ? ORDER BY id ASC",
          barcode,
          nowIso
        ).filter((r) => fs.existsSync(r.file_path));
        const imagePaths = savedRows.map((r) => r.file_path);
        const firstPath = imagePaths[0] || "";
        const extraPaths = imagePaths.slice(1);
        const origQueue = db.get<{ is_shelf_set: number; extracted_json: string }>(
          "SELECT q.is_shelf_set, q.extracted_json FROM book_images bi JOIN ai_catalog_queue q ON bi.queue_id = q.id WHERE bi.book_barcode = ? AND bi.deleted_at IS NULL ORDER BY bi.id DESC LIMIT 1",
          barcode
        );
        const origIsShelfSet = Number(origQueue?.is_shelf_set) === 1;
        let origPresetSet = "";
        try {
          const pm = JSON.parse(origQueue?.extracted_json || "{}");
          if (pm?.set_name) origPresetSet = String(pm.set_name).trim();
        } catch {}

        const initialMeta: Record<string, any> = {
          _clean_image_requeue: true,
          ...(origIsShelfSet || origPresetSet ? { set_name: String(book.set_name || origPresetSet || "").trim() } : {}),
        };
        if (customPrompt) initialMeta._retry_custom_prompt = customPrompt;
        if (useStrongModel) initialMeta._retry_use_strong_model = true;

        const existingPending = db.get<{ id: number }>(
          "SELECT id FROM ai_catalog_queue WHERE source_book_barcode = ? AND approval_status = 'pending' AND deleted_at IS NULL",
          barcode
        );
        if (existingPending) {
          db.run(
            "UPDATE ai_catalog_queue SET image_path = ?, extra_images_json = ?, default_cabinet_id = ?, default_shelf_number = ?, extracted_json = ?, processing_status = 'pending', processing_started_at = NULL, error_message = NULL WHERE id = ?",
            firstPath,
            JSON.stringify(extraPaths),
            book.cabinet_id ? Number(book.cabinet_id) : null,
            book.shelf_number ? Number(book.shelf_number) : null,
            JSON.stringify(initialMeta),
            existingPending.id
          );
          ids.push(existingPending.id);
        } else {
          const info = db.run(
            "INSERT INTO ai_catalog_queue (image_path, extra_images_json, default_cabinet_id, default_shelf_number, source_book_barcode, extracted_json, processing_status, approval_status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', 'pending', ?)",
            firstPath,
            JSON.stringify(extraPaths),
            book.cabinet_id ? Number(book.cabinet_id) : null,
            book.shelf_number ? Number(book.shelf_number) : null,
            barcode,
            JSON.stringify(initialMeta),
            nowIso
          );
          ids.push(info.lastInsertRowid);
        }
      }
    });

    if (autoProcess && ids.length > 0) {
      void processPendingQueue();
    }
    res.status(201).json({ ok: true, count: ids.length, ids });
  });

  // --- Cross-Set Field Sync (Safety-Enforced) & Highlight-to-Parameter Pattern Builder ---
  const handleSetSyncCount = (req: import("express").Request, res: import("express").Response) => {
    const setName = String(req.body?.setName ?? req.query.setName ?? "").trim();
    const excludeBarcode = String(req.body?.excludeBarcode ?? req.query.excludeBarcode ?? "").trim();
    const excludeQueueIdRaw = Number(req.body?.excludeQueueId ?? req.query.excludeQueueId ?? 0);
    const excludeQueueId = Number.isFinite(excludeQueueIdRaw) && excludeQueueIdRaw > 0 ? excludeQueueIdRaw : 0;
    if (!setName) {
      return res.json({ booksCount: 0, queueCount: 0, items: [] });
    }
    const allBooks = db.all<{ barcode: string; title: string; volume: string; sub_series: string; set_global_number: number | null; set_global_end: number | null }>(
      "SELECT barcode, title, volume, sub_series, set_global_number, set_global_end FROM books WHERE set_name = ? AND deleted_at IS NULL",
      setName
    );
    allBooks.sort((a, b) => compareSetBooks(a, b));
    const matchingBooks = allBooks.filter((b) => !excludeBarcode || b.barcode !== excludeBarcode);

    const pendingRows = db.all<{ id: number; extracted_json: string | null }>(
      "SELECT id, extracted_json FROM ai_catalog_queue WHERE approval_status = 'pending' AND deleted_at IS NULL ORDER BY id ASC"
    );
    const matchingQueue: Array<{ id: number; title: string; volume: string; sub_series: string }> = [];
    for (const q of pendingRows) {
      if (excludeQueueId && q.id === excludeQueueId) continue;
      if (!q.extracted_json) continue;
      try {
        const ex = JSON.parse(q.extracted_json);
        if (String(ex?.set_name || "").trim() === setName) {
          matchingQueue.push({
            id: q.id,
            title: String(ex.title || ""),
            volume: String(ex.volume || ""),
            sub_series: String(ex.sub_series || ""),
          });
        }
      } catch {}
    }
    const items = [
      ...allBooks.map((b) => ({ kind: "book" as const, id: b.barcode, title: b.title || "", volume: b.volume || "", sub_series: b.sub_series || "" })),
      ...matchingQueue.map((q) => ({ kind: "queue" as const, id: q.id, title: q.title, volume: q.volume, sub_series: q.sub_series })),
    ];
    res.json({
      booksCount: matchingBooks.length,
      queueCount: matchingQueue.length,
      items,
    });
  };
  app.get("/api/books/set-sync-count", requireAdmin, handleSetSyncCount);
  app.post("/api/books/set-sync-count", requireAdmin, handleSetSyncCount);

  app.post("/api/books/sync-set-fields", requireAdmin, (req, res) => {
    const setName = String(req.body?.setName || "").trim();
    const excludeBarcode = String(req.body?.excludeBarcode || "").trim();
    const excludeQueueIdRaw = Number(req.body?.excludeQueueId || 0);
    const excludeQueueId = Number.isFinite(excludeQueueIdRaw) && excludeQueueIdRaw > 0 ? excludeQueueIdRaw : 0;
    const rawFields = (req.body?.fields && typeof req.body.fields === "object" ? req.body.fields : {}) as Record<string, any>;
    if (!setName) {
      return res.status(400).json({ error: "נדרש שם סט לסנכרון שדות" });
    }

    // STRICT SAFETY: Never synchronize set_name itself across books!
    const allowed: Record<string, any> = {};
    if (typeof rawFields.sub_series === "string") allowed.sub_series = rawFields.sub_series.trim();
    if (typeof rawFields.coverage_range === "string") {
      const prefCovUnit = resolveSetPreferredCoverageUnit(db, setName);
      allowed.coverage_range = normalizeCoverageRange(rawFields.coverage_range.trim(), prefCovUnit);
    }
    if ("authors" in rawFields && Array.isArray(rawFields.authors)) {
      const nextArr = normalizeAuthorsList(rawFields.authors);
      allowed.authors = nextArr;
      allowed.author = joinAuthorsDisplay(nextArr);
    } else if (typeof rawFields.author === "string") {
      const a = rawFields.author.trim();
      allowed.authors = a ? [a] : [];
      allowed.author = a;
    }
    if (typeof rawFields.publisher === "string") allowed.publisher = rawFields.publisher.trim();
    if (typeof rawFields.pub_year === "string") allowed.pub_year = rawFields.pub_year.trim();
    if (typeof rawFields.edition === "string") allowed.edition = rawFields.edition.trim();
    if ("categories" in rawFields && Array.isArray(rawFields.categories)) {
      const nextCats = normalizeCategoriesList(rawFields.categories);
      allowed.categories = nextCats;
      allowed.category = nextCats[0] || "";
    } else if (typeof rawFields.category === "string") {
      const c = rawFields.category.trim();
      allowed.categories = c ? [c] : [];
      allowed.category = c;
    }
    if (typeof rawFields.format_size === "string") allowed.format_size = rawFields.format_size.trim();
    if (typeof rawFields.notes === "string") allowed.notes = rawFields.notes.trim();
    if ("thickness_mm" in rawFields) {
      const n = Number(rawFields.thickness_mm);
      allowed.thickness_mm = rawFields.thickness_mm !== null && rawFields.thickness_mm !== "" && Number.isFinite(n) && n > 0 ? n : null;
    }
    if ("pages_count" in rawFields) {
      const n = Number(rawFields.pages_count);
      allowed.pages_count = rawFields.pages_count !== null && rawFields.pages_count !== "" && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    }
    if (typeof rawFields.status === "string") {
      const st = rawFields.status.trim();
      if (["available", "borrowed", "reference_only", "lost"].includes(st)) {
        allowed.status = st;
      }
    }
    if ("cabinet_id" in rawFields) allowed.cabinet_id = rawFields.cabinet_id ? Number(rawFields.cabinet_id) : null;
    if ("shelf_number" in rawFields) allowed.shelf_number = rawFields.shelf_number ? Math.max(1, Number(rawFields.shelf_number)) : 1;
    const rawIncomingTags = "tags" in rawFields ? parseTags(rawFields.tags) : null;

    if (Object.keys(allowed).length === 0 && rawIncomingTags === null) {
      return res.json({ ok: true, updatedBooks: 0, updatedQueue: 0 });
    }

    const now = new Date().toISOString();
    let updatedBooks = 0;
    let updatedQueue = 0;

    db.transaction(() => {
      const books = db.all<Record<string, any>>(
        "SELECT * FROM books WHERE set_name = ? AND deleted_at IS NULL",
        setName
      );
      const allSubSeriesInSet = Array.from(new Set(books.map((r) => String(r.sub_series || "").trim()).filter(Boolean)));
      const incomingTags = rawIncomingTags !== null ? filterSharedSetTags(rawIncomingTags, { setName, allSubSeriesInSet }) : null;
      for (const b of books) {
        if (excludeBarcode && b.barcode === excludeBarcode) continue;
        const nextSubSeries = "sub_series" in allowed ? allowed.sub_series : String(b.sub_series || "");
        const nextCoverage = "coverage_range" in allowed ? allowed.coverage_range : String(b.coverage_range || "");
        const nextAuthorsArr = "authors" in allowed ? (allowed.authors as string[]) : resolveBookAuthors({ author: String(b.author || ""), authors_json: String(b.authors_json || "[]") });
        const nextAuthorsJson = serializeAuthorsJson(nextAuthorsArr);
        const nextAuthor = "author" in allowed ? allowed.author : (joinAuthorsDisplay(nextAuthorsArr) || String(b.author || ""));
        const nextPublisher = "publisher" in allowed ? allowed.publisher : String(b.publisher || "");
        const nextPubYear = "pub_year" in allowed ? allowed.pub_year : String(b.pub_year || "");
        const nextEdition = "edition" in allowed ? allowed.edition : String(b.edition || "");
        const nextCategoriesArr = "categories" in allowed ? (allowed.categories as string[]) : resolveBookCategories({ category: String(b.category || ""), categories_json: String(b.categories_json || "[]") });
        const nextCategoriesJson = serializeCategoriesJson(nextCategoriesArr);
        const nextCategory = "category" in allowed ? allowed.category : (nextCategoriesArr[0] || String(b.category || ""));
        const existingTitlesArr = resolveBookTitles({ title: String(b.title || ""), titles_json: String(b.titles_json || "[]") });
        const nextFormat = "format_size" in allowed ? allowed.format_size : String(b.format_size || "");
        const existingThicknessSource = String(b.thickness_source || "");
        const nextThickness =
          "thickness_mm" in allowed
            ? (existingThicknessSource === "manual" && allowed.thickness_mm != null ? (b.thickness_mm ?? allowed.thickness_mm) : allowed.thickness_mm)
            : (b.thickness_mm ?? null);
        const nextThicknessSource =
          "thickness_mm" in allowed
            ? (nextThickness == null ? "" : existingThicknessSource === "manual" ? "manual" : "bulk")
            : existingThicknessSource;
        const nextPagesCount = "pages_count" in allowed ? allowed.pages_count : (b.pages_count ?? null);
        const nextNotes = "notes" in allowed ? allowed.notes : String(b.notes || "");
        const nextCabinetId = "cabinet_id" in allowed ? allowed.cabinet_id : b.cabinet_id;
        const nextShelf = "shelf_number" in allowed ? allowed.shelf_number : b.shelf_number;
        const locChanged = (nextCabinetId ?? null) !== (b.cabinet_id ?? null) || (nextShelf ?? null) !== (b.shelf_number ?? null);
        const nextPlacementOrientation = locChanged ? "standing" : (String(b.placement_orientation || "") === "lying_top" ? "lying_top" : "standing");
        const nextStatus =
          "status" in allowed && String(b.status || "") !== "borrowed"
            ? allowed.status
            : String(b.status || "available");
        // MANDATORY MERGE for tags (preserve unique per-volume tags)
        const existingTags = parseTags(b.tags);
        const nextTags = incomingTags !== null
          ? Array.from(new Set([...existingTags, ...incomingTags])).filter(Boolean)
          : existingTags;
        const norm = buildNormalizedBookSearch([
          String(b.barcode),
          String(b.title || ""),
          ...existingTitlesArr,
          String(b.set_name || ""),
          nextSubSeries,
          nextAuthor,
          ...nextAuthorsArr,
          String(b.volume || ""),
          nextCoverage,
          nextPublisher,
          nextPubYear,
          nextEdition,
          nextCategory,
          ...nextCategoriesArr,
          nextTags.join(" "),
          nextNotes,
        ]);
        const nextBulkLocUpdatedAt = resolveNextLocationUpdatedAt({
          prevCabinetId: b.cabinet_id != null ? Number(b.cabinet_id) : null,
          prevShelfNumber: b.shelf_number != null ? Number(b.shelf_number) : null,
          prevLocationUpdatedAt: b.location_updated_at ? String(b.location_updated_at) : null,
          prevCreatedAt: b.created_at ? String(b.created_at) : null,
          prevUpdatedAt: b.updated_at ? String(b.updated_at) : null,
          nextCabinetId: nextCabinetId != null ? Number(nextCabinetId) : null,
          nextShelfNumber: nextShelf != null ? Number(nextShelf) : null,
          nowIso: now,
        });
        db.run(
          "UPDATE books SET sub_series = ?, coverage_range = ?, author = ?, authors_json = ?, publisher = ?, pub_year = ?, edition = ?, category = ?, categories_json = ?, format_size = ?, thickness_mm = ?, thickness_source = ?, placement_orientation = ?, pages_count = ?, notes = ?, status = ?, cabinet_id = ?, shelf_number = ?, tags = ?, normalized_search = ?, location_updated_at = ?, updated_at = ? WHERE barcode = ?",
          nextSubSeries,
          nextCoverage,
          nextAuthor,
          nextAuthorsJson,
          nextPublisher,
          nextPubYear,
          nextEdition,
          nextCategory,
          nextCategoriesJson,
          nextFormat,
          nextThickness,
          nextThicknessSource,
          nextPlacementOrientation,
          nextPagesCount,
          nextNotes,
          nextStatus,
          nextCabinetId,
          nextShelf,
          JSON.stringify(nextTags),
          norm,
          nextBulkLocUpdatedAt,
          now,
          b.barcode
        );
        if (b.sync_id) {
          enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode: String(b.barcode) });
        }
        updatedBooks += 1;
      }

      const qRows = db.all<{ id: number; extracted_json: string | null; default_cabinet_id: number | null; default_shelf_number: number | null }>(
        "SELECT id, extracted_json, default_cabinet_id, default_shelf_number FROM ai_catalog_queue WHERE approval_status = 'pending' AND deleted_at IS NULL"
      );
      for (const q of qRows) {
        if (excludeQueueId && q.id === excludeQueueId) continue;
        if (!q.extracted_json) continue;
        try {
          const ex = JSON.parse(q.extracted_json);
          if (String(ex?.set_name || "").trim() !== setName) continue;
          if ("sub_series" in allowed) ex.sub_series = allowed.sub_series;
          if ("coverage_range" in allowed) ex.coverage_range = allowed.coverage_range;
          if ("authors" in allowed) ex.authors = allowed.authors;
          if ("author" in allowed) ex.author = allowed.author;
          if ("publisher" in allowed) ex.publisher = allowed.publisher;
          if ("pub_year" in allowed) ex.pub_year = allowed.pub_year;
          if ("edition" in allowed) ex.edition = allowed.edition;
          if ("categories" in allowed) ex.categories = allowed.categories;
          if ("category" in allowed) ex.category = allowed.category;
          if ("format_size" in allowed) ex.format_size = allowed.format_size;
          if ("thickness_mm" in allowed) ex.thickness_mm = allowed.thickness_mm;
          if ("pages_count" in allowed) ex.pages_count = allowed.pages_count;
          if ("notes" in allowed) ex.notes = allowed.notes;
          if ("status" in allowed) ex.status = allowed.status;
          if (incomingTags !== null) {
            const curTags = parseTags(ex.tags);
            ex.tags = parseTagsSafe([...curTags, ...incomingTags]);
          }
          const nextCab = "cabinet_id" in allowed ? allowed.cabinet_id : q.default_cabinet_id;
          const nextShelf = "shelf_number" in allowed ? allowed.shelf_number : q.default_shelf_number;
          db.run(
            "UPDATE ai_catalog_queue SET extracted_json = ?, default_cabinet_id = ?, default_shelf_number = ? WHERE id = ?",
            JSON.stringify(ex),
            nextCab,
            nextShelf,
            q.id
          );
          updatedQueue += 1;
        } catch {}
      }
    });

    if (updatedBooks > 0) onSyncTrigger?.();
    res.json({ ok: true, updatedBooks, updatedQueue });
  });

  app.post("/api/books/apply-set-pattern", requireAdmin, (req, res) => {
    const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    if (updates.length === 0) {
      return res.json({ ok: true, updatedBooks: 0, updatedQueue: 0 });
    }
    const now = new Date().toISOString();
    let updatedBooks = 0;
    let updatedQueue = 0;

    db.transaction(() => {
      for (const u of updates) {
        const kind = u?.kind === "queue" ? "queue" : "book";
        const hasTitle = typeof u?.newTitle === "string" && u.newTitle.trim().length > 0;
        const hasSubSeries = typeof u?.newSubSeries === "string";
        const hasVolume = typeof u?.newVolume === "string";
        if (!hasTitle && !hasSubSeries && !hasVolume) continue;

        if (kind === "book") {
          const barcode = String(u?.id || "").trim();
          if (!barcode) continue;
          const b = db.get<Record<string, any>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", barcode);
          if (!b) continue;
          const nextTitle = hasTitle ? u.newTitle.trim() : String(b.title || "");
          const curTitles = resolveBookTitles({ title: String(b.title || ""), titles_json: String(b.titles_json || "[]") });
          const nextTitles = hasTitle ? normalizeTitlesList([nextTitle, ...curTitles.slice(1)]) : curTitles;
          const nextTitlesJson = serializeTitlesJson(nextTitles);
          const curCategories = resolveBookCategories({ category: String(b.category || ""), categories_json: String(b.categories_json || "[]") });
          const nextSubSeries = hasSubSeries ? u.newSubSeries.trim() : String(b.sub_series || "");
          const nextVolume = hasVolume ? u.newVolume.trim() : String(b.volume || "");
          const tagsArr = parseTags(b.tags);
          const norm = buildNormalizedBookSearch([
            barcode,
            nextTitle,
            ...nextTitles,
            String(b.set_name || ""),
            nextSubSeries,
            ...resolveBookAuthors({ author: String(b.author || ""), authors_json: String(b.authors_json || "[]") }),
            String(b.author || ""),
            nextVolume,
            String(b.coverage_range || ""),
            String(b.publisher || ""),
            String(b.pub_year || ""),
            String(b.edition || ""),
            String(b.category || ""),
            ...curCategories,
            tagsArr.join(" "),
            String(b.notes || ""),
          ]);
          db.run(
            "UPDATE books SET title = ?, titles_json = ?, sub_series = ?, volume = ?, normalized_search = ?, updated_at = ? WHERE barcode = ?",
            nextTitle,
            nextTitlesJson,
            nextSubSeries,
            nextVolume,
            norm,
            now,
            barcode
          );
          if (b.sync_id) {
            enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode });
          }
          updatedBooks += 1;
        } else {
          const qid = Number(u?.id);
          if (!Number.isFinite(qid) || qid <= 0) continue;
          const q = db.get<{ id: number; extracted_json: string | null }>(
            "SELECT id, extracted_json FROM ai_catalog_queue WHERE id = ? AND deleted_at IS NULL",
            qid
          );
          if (!q || !q.extracted_json) continue;
          try {
            const ex = JSON.parse(q.extracted_json);
            if (hasTitle) {
              ex.title = u.newTitle.trim();
              const qTitles = resolvePayloadTitles(ex).titles;
              ex.titles = normalizeTitlesList([u.newTitle.trim(), ...qTitles.slice(1)]);
            }
            if (hasSubSeries) ex.sub_series = u.newSubSeries.trim();
            if (hasVolume) ex.volume = u.newVolume.trim();
            db.run("UPDATE ai_catalog_queue SET extracted_json = ? WHERE id = ?", JSON.stringify(ex), qid);
            updatedQueue += 1;
          } catch {}
        }
      }
    });

    if (updatedBooks > 0) onSyncTrigger?.();
    res.json({ ok: true, updatedBooks, updatedQueue });
  });

  app.post("/api/books/assign-set-unassigned-location", requireAdmin, (req, res) => {
    const setName = String(req.body?.setName || "").trim();
    const cabinetId = Number(req.body?.cabinet_id || 0);
    const shelfNumber = Math.max(1, Number(req.body?.shelf_number || 1));
    if (!setName || !Number.isFinite(cabinetId) || cabinetId <= 0) {
      return res.status(400).json({ error: "נדרשים שם סט וארון תקין לשיוך" });
    }
    const cab = db.get<{ id: number }>("SELECT id FROM cabinets WHERE id = ? AND deleted_at IS NULL", cabinetId);
    if (!cab) {
      return res.status(404).json({ error: "הארון שנבחר לא נמצא במאגר" });
    }
    const now = new Date().toISOString();
    let updatedBooks = 0;
    let updatedQueue = 0;

    db.transaction(() => {
      const unassigned = db.all<{ barcode: string; sync_id: string | null; cabinet_id: number | null; shelf_number: number | null; location_updated_at: string | null; created_at: string | null; updated_at: string | null }>(
        "SELECT barcode, sync_id, cabinet_id, shelf_number, location_updated_at, created_at, updated_at FROM books WHERE set_name = ? AND deleted_at IS NULL AND (cabinet_id IS NULL OR cabinet_id = 0)",
        setName
      );
      for (const b of unassigned) {
        const nextLocUpdatedAt = resolveNextLocationUpdatedAt({
          prevCabinetId: b.cabinet_id,
          prevShelfNumber: b.shelf_number,
          prevLocationUpdatedAt: b.location_updated_at,
          prevCreatedAt: b.created_at,
          prevUpdatedAt: b.updated_at,
          nextCabinetId: cabinetId,
          nextShelfNumber: shelfNumber,
          nowIso: now,
        });
        db.run(
          "UPDATE books SET cabinet_id = ?, shelf_number = ?, location_updated_at = ?, updated_at = ? WHERE barcode = ?",
          cabinetId,
          shelfNumber,
          nextLocUpdatedAt,
          now,
          b.barcode
        );
        if (b.sync_id) {
          enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode: String(b.barcode) });
        }
        updatedBooks += 1;
      }

      const qRows = db.all<{ id: number; extracted_json: string | null; default_cabinet_id: number | null }>(
        "SELECT id, extracted_json, default_cabinet_id FROM ai_catalog_queue WHERE approval_status = 'pending' AND deleted_at IS NULL"
      );
      for (const q of qRows) {
        if (q.default_cabinet_id) continue;
        if (!q.extracted_json) continue;
        try {
          const ex = JSON.parse(q.extracted_json);
          if (String(ex?.set_name || "").trim() !== setName) continue;
          db.run(
            "UPDATE ai_catalog_queue SET default_cabinet_id = ?, default_shelf_number = ? WHERE id = ?",
            cabinetId,
            shelfNumber,
            q.id
          );
          updatedQueue += 1;
        } catch {}
      }
    });

    if (updatedBooks > 0) onSyncTrigger?.();
    res.json({ ok: true, updatedBooks, updatedQueue });
  });

  // --- 30-Day Recycle Bin (Deleted Books & Rejected/Deleted AI Scans) ---
  app.get("/api/recycle-bin", requireAdmin, (_req, res) => {
    purgeExpiredRecycleAndImages(db);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const deletedBooks = db.all<Record<string, unknown>>(
      `SELECT b.barcode, b.title, b.set_name, b.sub_series, b.set_global_number, b.set_global_end, b.author, b.volume, b.coverage_range,
              b.publisher, b.pub_year, b.edition, b.category, b.tags, b.cabinet_id, b.shelf_number, b.notes, b.deleted_at,
              c.code AS cabinet_code
       FROM books b
       LEFT JOIN cabinets c ON b.cabinet_id = c.id AND c.deleted_at IS NULL
       WHERE b.deleted_at IS NOT NULL AND b.deleted_at != ''
       ORDER BY b.deleted_at DESC`
    );

    const booksOut = deletedBooks.map((b) => {
      const delMs = Date.parse(String(b.deleted_at || nowIso)) || nowMs;
      const expiresMs = delMs + RETENTION_DAYS_MS;
      const imgs = db.all<{ id: number; file_path: string }>(
        "SELECT id, file_path FROM book_images WHERE book_barcode = ? AND deleted_at IS NULL AND expires_at > ?",
        String(b.barcode),
        nowIso
      ).filter((im) => fs.existsSync(im.file_path));
      return {
        barcode: String(b.barcode),
        title: String(b.title || ""),
        set_name: String(b.set_name || ""),
        sub_series: String(b.sub_series || ""),
        set_global_number: b.set_global_number != null ? Number(b.set_global_number) : null,
        set_global_end: b.set_global_end != null ? Number(b.set_global_end) : null,
        author: String(b.author || ""),
        volume: String(b.volume || ""),
        coverage_range: String(b.coverage_range || ""),
        publisher: String(b.publisher || ""),
        pub_year: String(b.pub_year || ""),
        edition: String(b.edition || ""),
        category: String(b.category || ""),
        tags: parseTags(b.tags),
        cabinet_id: b.cabinet_id != null ? Number(b.cabinet_id) : null,
        cabinet_code: b.cabinet_code ? String(b.cabinet_code) : null,
        shelf_number: b.shelf_number != null ? Number(b.shelf_number) : null,
        notes: String(b.notes || ""),
        deleted_at: String(b.deleted_at || nowIso),
        days_remaining: Math.max(0, Math.ceil((expiresMs - nowMs) / 86_400_000)),
        images_count: imgs.length,
      };
    });

    const deletedAi = db.all<Record<string, unknown>>(
      "SELECT * FROM ai_catalog_queue WHERE deleted_at IS NOT NULL AND deleted_at != '' ORDER BY deleted_at DESC"
    );
    const aiItemsOut = deletedAi.map((r) => {
      let extracted = null;
      if (typeof r.extracted_json === "string" && r.extracted_json) {
        try { extracted = JSON.parse(r.extracted_json); } catch {}
      }
      const existingPaths = getItemImagePaths(r as any).filter((p) => fs.existsSync(p));
      const delMs = Date.parse(String(r.deleted_at || nowIso)) || nowMs;
      const expStr = String(r.recycle_expires_at || new Date(delMs + RETENTION_DAYS_MS).toISOString());
      const expMs = Date.parse(expStr) || delMs + RETENTION_DAYS_MS;
      return {
        id: Number(r.id),
        has_image: existingPaths.length > 0,
        image_count: existingPaths.length,
        is_shelf_set: Boolean(r.is_shelf_set),
        processing_status: String(r.processing_status || "pending"),
        extracted,
        deleted_at: String(r.deleted_at || nowIso),
        recycle_expires_at: expStr,
        days_remaining: Math.max(0, Math.ceil((expMs - nowMs) / 86_400_000)),
        created_at: String(r.created_at || nowIso),
      };
    });

    res.json({ books: booksOut, aiItems: aiItemsOut, retentionDays: 30 });
  });

  app.post("/api/recycle-bin/books/:barcode/restore", requireAdmin, (req, res) => {
    const barcode = String(req.params.barcode || "").trim();
    const existing = db.get<{ sync_id: string | null; cabinet_id: number | null; shelf_number: number | null; location_updated_at: string | null; created_at: string | null; updated_at: string | null; deleted_at: string | null }>(
      "SELECT sync_id, cabinet_id, shelf_number, location_updated_at, created_at, updated_at, deleted_at FROM books WHERE barcode = ?",
      barcode
    );
    if (!existing || !existing.deleted_at) {
      return res.status(404).json({ error: t("errors.bookNotFound") });
    }
    const nowIso = new Date().toISOString();
    const syncId = existing.sync_id || newSyncId();
    const cabActive =
      existing.cabinet_id != null
        ? db.get<{ id: number }>("SELECT id FROM cabinets WHERE id = ? AND deleted_at IS NULL", existing.cabinet_id)?.id ?? null
        : null;
    const restoredLocUpdatedAt = resolveNextLocationUpdatedAt({
      isNew: cabActive != null,
      prevCabinetId: existing.cabinet_id,
      prevShelfNumber: existing.shelf_number,
      prevLocationUpdatedAt: existing.location_updated_at,
      prevCreatedAt: existing.created_at,
      prevUpdatedAt: existing.updated_at,
      nextCabinetId: cabActive,
      nextShelfNumber: cabActive != null ? existing.shelf_number : null,
      nowIso,
    });
    db.transaction(() => {
      db.run(
        "UPDATE books SET deleted_at = NULL, location_updated_at = ?, updated_at = ?, sync_id = ?, cabinet_id = ?, shelf_number = CASE WHEN ? IS NULL THEN NULL ELSE shelf_number END WHERE barcode = ?",
        restoredLocUpdatedAt,
        nowIso,
        syncId,
        cabActive,
        cabActive,
        barcode
      );
      db.run("UPDATE book_images SET deleted_at = NULL WHERE book_barcode = ?", barcode);
      enqueueSyncOutbox(db, "book", syncId, "upsert", { barcode });
    });
    onSyncTrigger?.();
    res.json({ ok: true, barcode });
  });

  app.post("/api/recycle-bin/ai-queue/:id/restore", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.get<{ id: number; processing_status: string; extracted_json: string; deleted_at: string | null }>(
      "SELECT id, processing_status, extracted_json, deleted_at FROM ai_catalog_queue WHERE id = ?",
      id
    );
    if (!existing || !existing.deleted_at) {
      return res.status(404).json({ error: t("errors.aiQueueItemNotFound") });
    }
    const restoredProcStatus =
      existing.processing_status === "processing"
        ? existing.extracted_json && existing.extracted_json.trim().length > 2
          ? "done"
          : "pending"
        : existing.processing_status || "pending";
    db.run(
      "UPDATE ai_catalog_queue SET approval_status = 'pending', processing_status = ?, processing_started_at = NULL, deleted_at = NULL, recycle_expires_at = NULL WHERE id = ?",
      restoredProcStatus,
      id
    );
    if (restoredProcStatus === "pending") {
      void processPendingQueue();
    }
    res.json({ ok: true, id });
  });

  app.delete("/api/recycle-bin/books/:barcode", requireAdmin, (req, res) => {
    const barcode = String(req.params.barcode || "").trim();
    const imgs = db.all<{ file_path: string }>("SELECT file_path FROM book_images WHERE book_barcode = ?", barcode);
    db.transaction(() => {
      db.run("DELETE FROM book_images WHERE book_barcode = ?", barcode);
      db.run("DELETE FROM books WHERE barcode = ? AND deleted_at IS NOT NULL", barcode);
    });
    for (const im of imgs) safeUnlinkIfOrphaned(db, im.file_path);
    res.json({ ok: true });
  });

  app.delete("/api/recycle-bin/ai-queue/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db.get<{ image_path: string; extra_images_json: string }>(
      "SELECT image_path, extra_images_json FROM ai_catalog_queue WHERE id = ? AND deleted_at IS NOT NULL",
      id
    );
    const paths = row ? getItemImagePaths(row) : [];
    db.run("DELETE FROM ai_catalog_queue WHERE id = ? AND deleted_at IS NOT NULL", id);
    for (const p of paths) safeUnlinkIfOrphaned(db, p);
    res.json({ ok: true });
  });

  app.post("/api/recycle-bin/empty", requireAdmin, (_req, res) => {
    const deletedBooks = db.all<{ barcode: string }>("SELECT barcode FROM books WHERE deleted_at IS NOT NULL");
    const deletedAi = db.all<{ id: number; image_path: string; extra_images_json: string }>(
      "SELECT id, image_path, extra_images_json FROM ai_catalog_queue WHERE deleted_at IS NOT NULL"
    );
    const candidatePaths: string[] = [];
    db.transaction(() => {
      for (const b of deletedBooks) {
        const imgs = db.all<{ file_path: string }>("SELECT file_path FROM book_images WHERE book_barcode = ?", b.barcode);
        for (const im of imgs) candidatePaths.push(im.file_path);
        db.run("DELETE FROM book_images WHERE book_barcode = ?", b.barcode);
        db.run("DELETE FROM books WHERE barcode = ?", b.barcode);
      }
      for (const q of deletedAi) {
        for (const p of getItemImagePaths(q)) candidatePaths.push(p);
        db.run("DELETE FROM ai_catalog_queue WHERE id = ?", q.id);
      }
    });
    for (const p of candidatePaths) safeUnlinkIfOrphaned(db, p);
    res.json({ ok: true, deletedBooks: deletedBooks.length, deletedAiItems: deletedAi.length });
  });

  return {
    triggerQueueProcessing: () => {
      void processPendingQueue();
    },
  };
}
