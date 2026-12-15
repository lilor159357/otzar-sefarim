import type { Express, Response } from "express";
import type { DbClient } from "../db/adapter.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox } from "../db/schema.ts";
import { resolvePreferredCoverageUnitForSet } from "../db/startupMigrations.ts";
import { resolveNextLocationUpdatedAt } from "../../shared/torah/measuredShelfStale.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { compareSetBooks, findAuthorityMatch, getAuthoritySuggestions, readCustomVolumeNotationRules } from "../search/torahAuthority.ts";
import {
  computeMissingSetSlots,
  inferDominantCoverageUnit,
  inferVolumesFromCoverage,
  joinAuthorsDisplay,
  makeMissingVolumeIgnoreKey,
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
  type CoverageUnit,
  type CoverageVolumeSuggestion,
} from "../../shared/torah/volumeAndCoverage.ts";
import { computeSharedSetTags, parseTagsSafe } from "../../shared/torah/tags.ts";
import { removePendingProposalsForBarcodes } from "./csvPendingProposalsStore.ts";
import { normalizeAiCsvStatus, resolveBookAiCsvStatus } from "../../shared/aiCsvStatus.ts";
import type { OtzarFirebaseSyncService } from "../sync/firebaseSync.ts";

export function readIgnoredMissingSet(db: DbClient): Set<string> {
  const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'ignored_missing_volumes'")?.value;
  if (!raw) return new Set<string>();
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.map((x) => String(x || "").trim()).filter(Boolean));
    }
  } catch {}
  return new Set<string>();
}

export function writeIgnoredMissingSet(db: DbClient, keys: Set<string>): void {
  db.run(
    "INSERT INTO settings (key, value) VALUES ('ignored_missing_volumes', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    JSON.stringify(Array.from(keys))
  );
}

export function registerBookSetRoutes(
  app: Express,
  db: DbClient,
  notifyLocalMutation: () => void,
  getSyncService: () => OtzarFirebaseSyncService | null
): void {
  // Suggestions API for Authority Autocomplete (author, set_name, publisher, category)
  app.get("/api/catalog/suggestions", (req, res) => {
    const field = String(req.query.field || "author") as "author" | "set_name" | "publisher" | "category";
    const q = String(req.query.q || "");
    const suggestions = getAuthoritySuggestions(db, field, q, 25);
    res.json({ suggestions });
  });

  // Safe unambiguous author match lookup (used on blur in AuthorsArrayInput)
  app.get("/api/catalog/author-match", (req, res) => {
    const q = String(req.query.q || "").trim();
    if (!q || q.length < 3) {
      return res.json({ match: null });
    }
    const result = findAuthorityMatch(db, "author", q);
    return res.json({ match: result });
  });

  // Multi-volume series / set query with natural Torah volume sort
  const handleGetBookSet = (rawSetName: unknown, res: Response) => {
    const setName = String(rawSetName || "").trim();
    if (!setName) return res.json({ books: [] });
    const rows = db.all<Record<string, unknown>>(
      `SELECT b.*, c.code AS cabinet_code, c.main_subject AS cabinet_subject
       FROM books b
       LEFT JOIN cabinets c ON b.cabinet_id = c.id
       WHERE b.set_name = ? AND b.deleted_at IS NULL`,
      setName
    );
    const customRules = readCustomVolumeNotationRules(db);
    rows.sort((a, b) =>
      compareSetBooks(
        {
          sub_series: String(a.sub_series || ""),
          set_global_number: a.set_global_number != null ? Number(a.set_global_number) : null,
          set_global_end: a.set_global_end != null ? Number(a.set_global_end) : null,
          volume: String(a.volume || ""),
          title: String(a.title || ""),
        },
        {
          sub_series: String(b.sub_series || ""),
          set_global_number: b.set_global_number != null ? Number(b.set_global_number) : null,
          set_global_end: b.set_global_end != null ? Number(b.set_global_end) : null,
          volume: String(b.volume || ""),
          title: String(b.title || ""),
        },
        customRules
      )
    );
    const cleanRows = rows.map((r) => {
      const { embedding: _drop, ...rest } = r;
      return {
        ...rest,
        tagsList: parseTagsSafe(r.tags),
        titlesList: resolveBookTitles({ title: String(r.title || ""), titles_json: String(r.titles_json || "[]") }),
        categoriesList: resolveBookCategories({ category: String(r.category || ""), categories_json: String(r.categories_json || "[]") }),
      };
    });
    const ignoredKeys = readIgnoredMissingSet(db);
    const missingSlots = computeMissingSetSlots(
      cleanRows.map((r: any) => ({
        barcode: String(r.barcode || ""),
        title: String(r.title || ""),
        set_name: String(r.set_name || ""),
        sub_series: String(r.sub_series || ""),
        volume: String(r.volume || ""),
        coverage_range: String(r.coverage_range || ""),
        set_global_number: r.set_global_number != null ? Number(r.set_global_number) : null,
        set_global_end: r.set_global_end != null ? Number(r.set_global_end) : null,
      })),
      setName,
      ignoredKeys
    );
    const dominantCoverageUnit = inferDominantCoverageUnit(cleanRows.map((r: any) => String(r.coverage_range || "")));
    res.json({ books: cleanRows, missingSlots, dominantCoverageUnit, ignoredKeys: Array.from(ignoredKeys) });
  };
  app.get("/api/books/set/:setName", (req, res) => handleGetBookSet(req.params.setName, res));
  app.post("/api/books/set-query", (req, res) => handleGetBookSet(req.body?.setName, res));

  // Canonical details of a set for auto-pull in edit/manual forms
  const handleGetSetDetails = (rawSetName: unknown, res: Response) => {
    const setName = String(rawSetName || "").trim();
    if (!setName) return res.json({ found: false, details: null });
    const rows = db.all<Record<string, any>>(
      "SELECT * FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL",
      setName
    );
    if (rows.length === 0) {
      return res.json({ found: false, details: null });
    }
    const nonBorrowed = rows.filter((r) => r.status !== "borrowed");
    const refCount = nonBorrowed.filter((r) => r.status === "reference_only").length;
    const availCount = nonBorrowed.filter((r) => r.status === "available").length;
    const canonicalStatus = refCount > availCount ? "reference_only" : (nonBorrowed[0]?.status || "available");

    const pickFrequent = (key: string): string => {
      const counts = new Map<string, number>();
      for (const r of rows) {
        const val = String(r[key] || "").trim();
        if (val) counts.set(val, (counts.get(val) || 0) + 1);
      }
      let best = "";
      let max = 0;
      for (const [k, c] of counts) {
        if (c > max) { max = c; best = k; }
      }
      return best;
    };

    const author = pickFrequent("author");
    const matchedAuthRow = rows.find((r) => String(r.author || "").trim() === author) || rows[0];
    const setAuthors = resolveBookAuthors({
      author: String(matchedAuthRow?.author || author || ""),
      authors_json: String(matchedAuthRow?.authors_json || "[]"),
    });
    const publisher = pickFrequent("publisher");
    const pub_year = pickFrequent("pub_year");
    const edition = pickFrequent("edition");
    const categoryCounts = new Map<string, number>();
    for (const r of rows) {
      for (const c of resolveBookCategories({ category: String(r.category || ""), categories_json: String(r.categories_json || "[]") })) {
        categoryCounts.set(c, (categoryCounts.get(c) || 0) + 1);
      }
    }
    let category = "";
    let maxCatCount = 0;
    for (const [k, c] of categoryCounts) {
      if (c > maxCatCount) { maxCatCount = c; category = k; }
    }
    const matchedCatRow = (category ? rows.find((r) => resolveBookCategories({ category: String(r.category || ""), categories_json: String(r.categories_json || "[]") }).includes(category)) : null) || rows[0];
    const setCategories = resolveBookCategories({
      category: String(matchedCatRow?.category || category || ""),
      categories_json: String(matchedCatRow?.categories_json || "[]"),
    });
    const format_size = pickFrequent("format_size");

    const sharedSetTags = computeSharedSetTags(rows, setName);

    const latestBook = rows[rows.length - 1];
    const dominantCoverageUnit = inferDominantCoverageUnit(rows.map((r) => String(r.coverage_range || "")));
    const sampleBooks = rows.slice(0, 15).map((r) => ({
      title: String(r.title || ""),
      set_name: String(r.set_name || ""),
      sub_series: String(r.sub_series || ""),
      volume: String(r.volume || ""),
      coverage_range: String(r.coverage_range || ""),
    }));

    res.json({
      found: true,
      details: {
        set_name: setName,
        count: rows.length,
        status: canonicalStatus,
        author,
        authors: setAuthors,
        publisher,
        pub_year,
        edition,
        category: setCategories[0] || category,
        categories: setCategories,
        format_size,
        tags: sharedSetTags,
        cabinet_id: latestBook.cabinet_id ? Number(latestBook.cabinet_id) : null,
        shelf_number: latestBook.shelf_number ? Number(latestBook.shelf_number) : null,
        dominantCoverageUnit,
        sampleBooks,
      },
    });
  };
  app.get("/api/books/set-details", (req, res) => handleGetSetDetails(req.query.setName, res));
  app.post("/api/books/set-details", (req, res) => handleGetSetDetails(req.body?.setName, res));

  // Summary of sets with active (non-ignored) missing volume slots + coverage-inferred volume suggestions
  app.get("/api/books/missing-sets-summary", (_req, res) => {
    const setNames = db.all<{ set_name: string }>(
      "SELECT DISTINCT set_name FROM books WHERE set_name IS NOT NULL AND set_name <> '' AND deleted_at IS NULL"
    ).map((r) => r.set_name.trim()).filter(Boolean);

    const ignoredKeys = readIgnoredMissingSet(db);
    const missingSets: Array<{
      setName: string;
      count: number;
      missingCount: number;
      slots: any[];
    }> = [];
    const volumeSuggestions: CoverageVolumeSuggestion[] = [];

    for (const sName of setNames) {
      const setBooks = db.all<{
        barcode: string;
        title: string;
        set_name: string;
        sub_series: string;
        volume: string;
        coverage_range: string;
        set_global_number: number | null;
        set_global_end: number | null;
      }>(
        "SELECT barcode, title, set_name, sub_series, volume, coverage_range, set_global_number, set_global_end FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL",
        sName
      );
      const slots = computeMissingSetSlots(setBooks, sName, ignoredKeys);
      const activeSlots = slots.filter((s) => !s.ignored);
      if (activeSlots.length > 0) {
        missingSets.push({
          setName: sName,
          count: setBooks.length,
          missingCount: activeSlots.length,
          slots: activeSlots,
        });
      }
      const inferred = inferVolumesFromCoverage(setBooks, sName);
      if (inferred.length > 0) {
        volumeSuggestions.push(...inferred);
      }
    }

    res.json({ missingSets, volumeSuggestions });
  });

  // Apply coverage-inferred volume labels across multiple books in one transaction
  app.post("/api/books/apply-volume-suggestions", requireAdmin, (req, res) => {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const cleanItems: Array<{ barcode: string; volume: string }> = [];
    const seenBarcodes = new Set<string>();
    for (const item of rawItems) {
      const bc = String(item?.barcode || "").trim();
      const vol = String(item?.volume || "").trim();
      if (!bc || !vol || seenBarcodes.has(bc)) continue;
      seenBarcodes.add(bc);
      cleanItems.push({ barcode: bc, volume: vol });
    }
    if (cleanItems.length === 0) {
      return res.status(400).json({ error: "לא סופקו ספרים להשלמת חלקים" });
    }

    const now = new Date().toISOString();
    let updatedCount = 0;

    db.transaction(() => {
      for (const item of cleanItems) {
        const existing = db.get<Record<string, any>>(
          "SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL",
          item.barcode
        );
        if (!existing) continue;
        const curVol = String(existing.volume || "").trim();
        if (curVol === item.volume) continue;

        const tagsArr = parseTagsSafe(existing.tags);
        const norm = buildNormalizedBookSearch([
          item.barcode,
          String(existing.title || ""),
          String(existing.set_name || ""),
          String(existing.sub_series || ""),
          String(existing.author || ""),
          item.volume,
          String(existing.coverage_range || ""),
          String(existing.publisher || ""),
          String(existing.pub_year || ""),
          String(existing.edition || ""),
          String(existing.category || ""),
          tagsArr.join(" "),
          String(existing.notes || ""),
        ]);

        db.run(
          "UPDATE books SET volume = ?, normalized_search = ?, updated_at = ? WHERE barcode = ?",
          item.volume,
          norm,
          now,
          item.barcode
        );
        if (existing.sync_id) {
          enqueueSyncOutbox(db, "book", String(existing.sync_id), "upsert", { barcode: item.barcode });
        }
        updatedCount++;
      }
    });

    if (updatedCount > 0) {
      notifyLocalMutation();
    }
    res.json({ ok: true, updatedCount });
  });

  // Selective multi-book bulk update (only modifies fields explicitly present in req.body.fields)
  app.post("/api/books/bulk-update", requireAdmin, (req, res) => {
    const rawBarcodes = Array.isArray(req.body?.barcodes) ? req.body.barcodes : [];
    const barcodes: string[] = Array.from(new Set<string>(rawBarcodes.map((b: unknown) => String(b || "").trim()).filter(Boolean)));
    const fields = req.body?.fields && typeof req.body.fields === "object" ? (req.body.fields as Record<string, any>) : {};
    const tagsMode = req.body?.tagsMode === "replace" ? "replace" : "merge";

    if (barcodes.length === 0) {
      return res.status(400).json({ error: "לא נבחרו ספרים לעדכון" });
    }
    const fieldKeys = Object.keys(fields);
    if (fieldKeys.length === 0) {
      return res.status(400).json({ error: "לא סומן אף שדה לעדכון" });
    }

    const now = new Date().toISOString();
    let updatedCount = 0;
    const barcodesLeavingPending: string[] = [];

    db.transaction(() => {
      for (const bc of barcodes) {
        const existing = db.get<Record<string, any>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", bc);
        if (!existing) continue;

        const existingTitlesArr = resolveBookTitles({ title: String(existing.title || ""), titles_json: String(existing.titles_json || "[]") });
        const nextTitlesArr = "titles" in fields && Array.isArray(fields.titles)
          ? normalizeTitlesList(fields.titles)
          : "title" in fields
          ? normalizeTitlesList([String(fields.title ?? "").trim(), ...existingTitlesArr.slice(1)])
          : existingTitlesArr;
        const nextTitle = nextTitlesArr[0] || String(existing.title || "");
        const nextTitlesJson = serializeTitlesJson(nextTitlesArr.length > 0 ? nextTitlesArr : (nextTitle ? [nextTitle] : []));
        const nextSetName = "set_name" in fields ? String(fields.set_name ?? "").trim() : String(existing.set_name || "");
        const nextSubSeries = "sub_series" in fields ? String(fields.sub_series ?? "").trim() : String(existing.sub_series || "");
        const nextGlobalRange =
          "set_global_number" in fields || "set_global_end" in fields
            ? normalizeGlobalNumberRange(
                "set_global_number" in fields ? fields.set_global_number : existing.set_global_number,
                "set_global_end" in fields ? fields.set_global_end : null
              )
            : normalizeGlobalNumberRange(existing.set_global_number, existing.set_global_end);
        const nextGlobalNum = nextGlobalRange?.start ?? null;
        const nextGlobalEnd = nextGlobalRange?.end ?? null;
        const nextAuthorsArr = "authors" in fields && Array.isArray(fields.authors)
          ? normalizeAuthorsList(fields.authors)
          : "author" in fields
          ? resolveBookAuthors({ author: String(fields.author ?? "").trim() })
          : resolveBookAuthors({ author: String(existing.author || ""), authors_json: String(existing.authors_json || "[]") });
        const nextAuthorsJson = serializeAuthorsJson(nextAuthorsArr);
        const nextAuthor = "authors" in fields || "author" in fields
          ? joinAuthorsDisplay(nextAuthorsArr)
          : String(existing.author || "");
        const nextVolume = "volume" in fields ? String(fields.volume ?? "").trim() : String(existing.volume || "");
        const prefUnit = nextSetName ? resolvePreferredCoverageUnitForSet(db, nextSetName) : "any";
        const nextCoverage =
          "coverage_range" in fields
            ? normalizeCoverageRange(String(fields.coverage_range ?? "").trim(), prefUnit)
            : String(existing.coverage_range || "");
        const nextPublisher = "publisher" in fields ? String(fields.publisher ?? "").trim() : String(existing.publisher || "");
        const nextPubYear = "pub_year" in fields ? String(fields.pub_year ?? "").trim() : String(existing.pub_year || "");
        const nextEdition = "edition" in fields ? String(fields.edition ?? "").trim() : String(existing.edition || "");
        const nextCategoriesArr = "categories" in fields && Array.isArray(fields.categories)
          ? normalizeCategoriesList(fields.categories)
          : "category" in fields
          ? resolveBookCategories({ category: String(fields.category ?? "").trim() })
          : resolveBookCategories({ category: String(existing.category || ""), categories_json: String(existing.categories_json || "[]") });
        const nextCategoriesJson = serializeCategoriesJson(nextCategoriesArr);
        const nextCategory = nextCategoriesArr[0] || "";
        const nextFormatSize = "format_size" in fields ? String(fields.format_size ?? "").trim() : String(existing.format_size || "");
        const rawNextThickness =
          "thickness_mm" in fields
            ? (fields.thickness_mm !== null && fields.thickness_mm !== "" && Number(fields.thickness_mm) > 0 ? Number(fields.thickness_mm) : null)
            : (existing.thickness_mm != null ? Number(existing.thickness_mm) : null);
        const existingSrc = String(existing.thickness_source || "");
        const allowOverwriteManual = fields.allowOverwriteManual === true;
        let nextThickness = rawNextThickness;
        let nextThicknessSource = existingSrc === "manual" || existingSrc === "photo" || existingSrc === "bulk" ? existingSrc : "";
        if ("thickness_mm" in fields) {
          if (rawNextThickness == null) {
            nextThicknessSource = "";
          } else if (existingSrc === "manual" && !allowOverwriteManual) {
            nextThickness = existing.thickness_mm != null ? Number(existing.thickness_mm) : rawNextThickness;
            nextThicknessSource = "manual";
          } else {
            nextThicknessSource = fields.thickness_source === "manual" || fields.thickness_source === "photo" ? fields.thickness_source : "bulk";
          }
        }
        const nextPages =
          "pages_count" in fields
            ? (fields.pages_count !== null && fields.pages_count !== "" && Number(fields.pages_count) > 0 ? Math.round(Number(fields.pages_count)) : null)
            : (existing.pages_count != null ? Number(existing.pages_count) : null);
        const nextNotes = "notes" in fields ? String(fields.notes ?? "").trim() : String(existing.notes || "");
        const hasBulkAiCsvField = "ai_csv_status" in fields || "ai_csv_checked_at" in fields;
        let nextAiCsvStatus = resolveBookAiCsvStatus(existing);
        let nextAiCsvCheckedAt = existing.ai_csv_checked_at ? String(existing.ai_csv_checked_at) : null;
        if ("ai_csv_status" in fields) {
          nextAiCsvStatus = normalizeAiCsvStatus(fields.ai_csv_status, fields.ai_csv_checked_at);
          if (nextAiCsvStatus === "checked") {
            nextAiCsvCheckedAt = fields.ai_csv_checked_at && fields.ai_csv_checked_at !== "now"
              ? String(fields.ai_csv_checked_at).trim()
              : (nextAiCsvCheckedAt || now);
          } else {
            nextAiCsvCheckedAt = null;
          }
        } else if ("ai_csv_checked_at" in fields) {
          nextAiCsvCheckedAt = fields.ai_csv_checked_at === "now"
            ? now
            : fields.ai_csv_checked_at
            ? String(fields.ai_csv_checked_at).trim()
            : null;
          nextAiCsvStatus = nextAiCsvCheckedAt ? "checked" : "unchecked";
        }
        const nextCabinetId =
          "cabinet_id" in fields
            ? (fields.cabinet_id !== null && fields.cabinet_id !== "" && Number(fields.cabinet_id) > 0 ? Number(fields.cabinet_id) : null)
            : (existing.cabinet_id != null ? Number(existing.cabinet_id) : null);
        const nextShelfNumber =
          "shelf_number" in fields
            ? (fields.shelf_number !== null && fields.shelf_number !== "" && Number(fields.shelf_number) > 0 ? Math.round(Number(fields.shelf_number)) : null)
            : (existing.shelf_number != null ? Number(existing.shelf_number) : null);
        const prevCabId = existing.cabinet_id != null ? Number(existing.cabinet_id) : null;
        const prevShelfNum = existing.shelf_number != null ? Number(existing.shelf_number) : null;
        const locationMoved = nextCabinetId !== prevCabId || nextShelfNumber !== prevShelfNum;
        const nextPlacementOrientation = locationMoved
          ? "standing"
          : ("placement_orientation" in fields && (fields.placement_orientation === "lying_top" || fields.placement_orientation === "standing")
              ? fields.placement_orientation
              : (existing.placement_orientation === "lying_top" ? "lying_top" : "standing"));

        // Protect books currently borrowed from bulk status override
        let nextStatus = String(existing.status || "available");
        if ("status" in fields && nextStatus !== "borrowed") {
          const st = String(fields.status || "").trim();
          if (["available", "borrowed", "reference_only", "lost"].includes(st)) {
            nextStatus = st;
          }
        }

        const curTags = parseTagsSafe(existing.tags);
        let nextTags = curTags;
        if ("tags" in fields) {
          const incTags = parseTagsSafe(fields.tags);
          nextTags = tagsMode === "replace" ? incTags : Array.from(new Set([...curTags, ...incTags])).filter(Boolean);
        }

        const norm = buildNormalizedBookSearch([
          bc,
          nextTitle,
          ...nextTitlesArr,
          nextSetName,
          nextSubSeries,
          nextAuthor,
          ...nextAuthorsArr,
          nextVolume,
          nextCoverage,
          nextPublisher,
          nextPubYear,
          nextEdition,
          nextCategory,
          ...nextCategoriesArr,
          nextTags.join(" "),
          nextNotes,
        ]);

        const nextLocationUpdatedAt = resolveNextLocationUpdatedAt({
          prevCabinetId: prevCabId,
          prevShelfNumber: prevShelfNum,
          prevLocationUpdatedAt: existing.location_updated_at ? String(existing.location_updated_at) : null,
          prevCreatedAt: existing.created_at ? String(existing.created_at) : null,
          prevUpdatedAt: existing.updated_at ? String(existing.updated_at) : null,
          nextCabinetId,
          nextShelfNumber,
          nowIso: now,
        });
        db.run(
          `UPDATE books
           SET title = ?, titles_json = ?, set_name = ?, sub_series = ?, set_global_number = ?, set_global_end = ?, author = ?, authors_json = ?, volume = ?, coverage_range = ?, publisher = ?, pub_year = ?, edition = ?, category = ?, categories_json = ?, tags = ?, normalized_search = ?, cabinet_id = ?, shelf_number = ?, notes = ?, status = ?, format_size = ?, thickness_mm = ?, thickness_source = ?, placement_orientation = ?, pages_count = ?, ai_csv_status = ?, ai_csv_checked_at = ?, location_updated_at = ?, updated_at = ?
           WHERE barcode = ?`,
          nextTitle || String(existing.title || ""),
          nextTitlesJson,
          nextSetName,
          nextSubSeries,
          nextGlobalNum,
          nextGlobalEnd,
          nextAuthor,
          nextAuthorsJson,
          nextVolume,
          nextCoverage,
          nextPublisher,
          nextPubYear,
          nextEdition,
          nextCategory,
          nextCategoriesJson,
          JSON.stringify(nextTags),
          norm,
          nextCabinetId,
          nextShelfNumber,
          nextNotes,
          nextStatus,
          nextFormatSize,
          nextThickness,
          nextThicknessSource,
          nextPlacementOrientation,
          nextPages,
          nextAiCsvStatus,
          nextAiCsvCheckedAt,
          nextLocationUpdatedAt,
          now,
          bc
        );
        if (nextAiCsvStatus !== "pending" && (hasBulkAiCsvField || resolveBookAiCsvStatus(existing) !== "pending")) {
          barcodesLeavingPending.push(bc);
        }
        if (existing.sync_id) {
          enqueueSyncOutbox(db, "book", String(existing.sync_id), "upsert", { barcode: bc });
        }
        updatedCount++;
      }
      if (barcodesLeavingPending.length > 0) {
        removePendingProposalsForBarcodes(db, barcodesLeavingPending);
      }
    });

    if (updatedCount > 0) {
      notifyLocalMutation();
    }
    res.json({ ok: true, updatedCount });
  });

  // Ignore / unignore a virtual missing volume slot
  app.post("/api/books/ignore-missing-volume", requireAdmin, (req, res) => {
    const rawKey = typeof req.body?.key === "string" ? req.body.key.trim() : "";
    const setName = String(req.body?.setName || "").trim();
    const subSeries = String(req.body?.subSeries || "").trim();
    const slotType = req.body?.slotType === "global" ? "global" : "volume";
    const index = Number(req.body?.index || 0);
    const ignore = req.body?.ignore !== false;

    const key = rawKey || (setName && index > 0 ? makeMissingVolumeIgnoreKey(setName, subSeries, slotType, Math.round(index)) : "");
    if (!key) {
      return res.status(400).json({ error: "מזהה חסר לעדכון" });
    }
    const curSet = readIgnoredMissingSet(db);
    if (ignore) {
      curSet.add(key);
    } else {
      curSet.delete(key);
    }
    writeIgnoredMissingSet(db, curSet);
    void getSyncService()?.pushLibraryMeta(true).catch(() => {});
    res.json({ ok: true, ignoredKeys: Array.from(curSet) });
  });

  // Normalize all coverage_range values across an entire set to uniform format
  app.post("/api/books/normalize-set-coverage", requireAdmin, (req, res) => {
    const setName = String(req.body?.setName || "").trim();
    const explicitUnit = String(req.body?.targetUnit || "").trim() as CoverageUnit | "";
    if (!setName) {
      return res.status(400).json({ error: "נדרש שם סט" });
    }
    const rows = db.all<Record<string, any>>(
      "SELECT * FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL",
      setName
    );
    const dominantUnit: CoverageUnit =
      explicitUnit && ["siman", "daf", "perek", "amud", "kerech"].includes(explicitUnit)
        ? explicitUnit
        : inferDominantCoverageUnit(rows.map((r) => String(r.coverage_range || "")));

    const now = new Date().toISOString();
    let updatedCount = 0;

    db.transaction(() => {
      for (const b of rows) {
        const curCov = String(b.coverage_range || "").trim();
        if (!curCov) continue;
        const normalized = normalizeCoverageRange(curCov, dominantUnit);
        if (normalized && normalized !== curCov) {
          const tagsArr = parseTagsSafe(b.tags);
          const norm = buildNormalizedBookSearch([
            String(b.barcode),
            String(b.title || ""),
            String(b.set_name || ""),
            String(b.sub_series || ""),
            String(b.author || ""),
            String(b.volume || ""),
            normalized,
            String(b.publisher || ""),
            String(b.pub_year || ""),
            String(b.edition || ""),
            String(b.category || ""),
            tagsArr.join(" "),
            String(b.notes || ""),
          ]);
          db.run(
            "UPDATE books SET coverage_range = ?, normalized_search = ?, updated_at = ? WHERE barcode = ?",
            normalized,
            norm,
            now,
            b.barcode
          );
          if (b.sync_id) {
            enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode: String(b.barcode) });
          }
          updatedCount++;
        }
      }
    });

    if (updatedCount > 0) {
      notifyLocalMutation();
    }
    res.json({ ok: true, updatedCount, dominantUnit });
  });

  // Clean spurious volume labels from single-volume units without coverage_range across a set
  app.post("/api/books/clean-set-single-volumes", requireAdmin, (req, res) => {
    const setName = String(req.body?.setName || "").trim();
    if (!setName) {
      return res.status(400).json({ error: "נדרש שם סט" });
    }
    const rows = db.all<Record<string, any>>(
      "SELECT * FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL",
      setName
    );
    const now = new Date().toISOString();
    let updatedCount = 0;

    db.transaction(() => {
      for (const b of rows) {
        if (!String(b.volume || "").trim()) continue;
        if (!shouldSuppressSingleVolumeLabel(
          {
            set_name: String(b.set_name || ""),
            sub_series: String(b.sub_series || ""),
            volume: String(b.volume || ""),
            coverage_range: String(b.coverage_range || ""),
            title: String(b.title || ""),
            set_global_number: b.set_global_number != null ? Number(b.set_global_number) : null,
            set_global_end: b.set_global_end != null ? Number(b.set_global_end) : null,
          },
          rows.map((r) => ({
            sub_series: String(r.sub_series || ""),
            volume: String(r.volume || ""),
            coverage_range: String(r.coverage_range || ""),
            title: String(r.title || ""),
            set_global_number: r.set_global_number != null ? Number(r.set_global_number) : null,
            set_global_end: r.set_global_end != null ? Number(r.set_global_end) : null,
          }))
        )) {
          continue;
        }
        const tagsArr = parseTagsSafe(b.tags);
        const norm = buildNormalizedBookSearch([
          String(b.barcode),
          String(b.title || ""),
          String(b.set_name || ""),
          String(b.sub_series || ""),
          String(b.author || ""),
          "",
          String(b.coverage_range || ""),
          String(b.publisher || ""),
          String(b.pub_year || ""),
          String(b.edition || ""),
          String(b.category || ""),
          tagsArr.join(" "),
          String(b.notes || ""),
        ]);
        db.run(
          "UPDATE books SET volume = '', normalized_search = ?, updated_at = ? WHERE barcode = ?",
          norm,
          now,
          b.barcode
        );
        if (b.sync_id) {
          enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode: String(b.barcode) });
        }
        updatedCount++;
      }
    });

    if (updatedCount > 0) {
      notifyLocalMutation();
    }
    res.json({ ok: true, updatedCount });
  });
}
