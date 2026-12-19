import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox, newSyncId } from "../db/schema.ts";
import { resolvePreferredCoverageUnitForSet } from "../db/startupMigrations.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { searchBooksOffline, type SearchableBook } from "../search/torahSearch.ts";
import type { StringsTranslateFn } from "../../shared/strings/engine.ts";
import { parseTagsSafe } from "../../shared/torah/tags.ts";
import { resolveNextLocationUpdatedAt } from "../../shared/torah/measuredShelfStale.ts";
import { normalizeAiCsvStatus, resolveBookAiCsvStatus } from "../../shared/aiCsvStatus.ts";
import { removePendingProposalsForBarcodes } from "./csvPendingProposalsStore.ts";
import {
  compareSetBooks,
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
} from "../../shared/torah/volumeAndCoverage.ts";
import { blobToFloat32, buildBookEmbeddingText, cosineSimilarity, float32ToBlob, generateTextEmbedding, getAiConfig } from "../ai/geminiService.ts";

export function registerBookRoutes(
  app: Express,
  db: DbClient,
  t: StringsTranslateFn,
  notifyLocalMutation: () => void
): void {
  // Books API with Smart Offline Torah Search + Optional 768d Semantic Hybrid Blending
  app.get("/api/books", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const semantic = req.query.semantic === "1" || req.query.semantic === "true";
    const statusFilter = typeof req.query.status === "string" ? req.query.status : "all";
    const categoryFilter = typeof req.query.category === "string" ? req.query.category : "all";
    const cabinetFilter = typeof req.query.cabinetId === "string" ? req.query.cabinetId : "all";

    let rows = db.all(
      `SELECT b.*, c.code AS cabinet_code, c.main_subject AS cabinet_subject, c.shelves_count AS cabinet_shelves_count
       FROM books b
       LEFT JOIN cabinets c ON b.cabinet_id = c.id
       WHERE b.deleted_at IS NULL
       ORDER BY b.barcode DESC`
    ) as Array<SearchableBook & Record<string, unknown>>;

    if (statusFilter !== "all") {
      rows = rows.filter((r) => r.status === statusFilter);
    }
    if (categoryFilter !== "all") {
      rows = rows.filter((r) => resolveBookCategories({ category: String(r.category || ""), categories_json: String((r as any).categories_json || "[]") }).includes(categoryFilter));
    }
    if (cabinetFilter !== "all") {
      rows = rows.filter((r) => String(r.cabinet_id ?? "") === cabinetFilter);
    }

    const offlineScored = searchBooksOffline(rows, q);
    const isExactBarcodeMatch =
      offlineScored.length > 0 && offlineScored.every((r) => r.matchHint === "התאמת ברקוד מדויקת");

    if (!semantic || q.trim().length < 2 || isExactBarcodeMatch) {
      res.setHeader("X-Semantic-Status", "off");
      const out = offlineScored.map(({ book, score, matchHint }) => {
        const { embedding: _dropBlob, ...rest } = book;
        return {
          ...rest,
          tagsList: parseTagsSafe(book.tags),
          authorsList: resolveBookAuthors({ author: String(book.author || ""), authors_json: String(book.authors_json || "[]") }),
          titlesList: resolveBookTitles({ title: String(book.title || ""), titles_json: String((book as any).titles_json || "[]") }),
          categoriesList: resolveBookCategories({ category: String(book.category || ""), categories_json: String((book as any).categories_json || "[]") }),
          searchScore: score,
          matchHint,
        };
      });
      return res.json(out);
    }

    const cfg = getAiConfig(db);
    const hasVectors = rows.some((r) => Boolean(r.embedding));
    if (!cfg.hasAnyKey) {
      res.setHeader("X-Semantic-Status", "fallback:no_key");
    } else if (!hasVectors) {
      res.setHeader("X-Semantic-Status", "fallback:no_vectors");
    } else {
      try {
        const qVec = await generateTextEmbedding(db, q.trim());
        const offlineMap = new Map<string, { score: number; matchHint: string }>();
        for (const item of offlineScored) {
          offlineMap.set(item.book.barcode, { score: item.score, matchHint: item.matchHint });
        }

        const hybridResults: Array<{ book: SearchableBook & Record<string, unknown>; score: number; matchHint: string }> = [];
        for (const book of rows) {
          const off = offlineMap.get(book.barcode);
          const vec = blobToFloat32(book.embedding);
          const sim = vec ? cosineSimilarity(qVec, vec) : 0;

          if (off || sim >= 0.45) {
            const semBoost = sim > 0 ? Math.round(sim * 220) : 0;
            const totalScore = (off?.score || 0) + semBoost;
            const pct = Math.max(0, Math.min(99, Math.round(sim * 100)));
            const hint = off?.matchHint
              ? sim >= 0.5
                ? `${off.matchHint} + סמנטי (${pct}%)`
                : off.matchHint
              : `התאמה סמנטית (${pct}%)`;
            hybridResults.push({ book, score: totalScore, matchHint: hint });
          }
        }
        hybridResults.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          const setA = String(a.book.set_name || "").trim().toLowerCase();
          const setB = String(b.book.set_name || "").trim().toLowerCase();
          if (setA && setA === setB) {
            return compareSetBooks(a.book, b.book);
          }
          return a.book.title.localeCompare(b.book.title, "he");
        });
        res.setHeader("X-Semantic-Status", "used");
        const out = hybridResults.map(({ book, score, matchHint }) => {
          const { embedding: _dropBlob, ...rest } = book;
          return {
            ...rest,
            tagsList: parseTagsSafe(book.tags),
            authorsList: resolveBookAuthors({ author: String(book.author || ""), authors_json: String(book.authors_json || "[]") }),
            titlesList: resolveBookTitles({ title: String(book.title || ""), titles_json: String((book as any).titles_json || "[]") }),
            categoriesList: resolveBookCategories({ category: String(book.category || ""), categories_json: String((book as any).categories_json || "[]") }),
            searchScore: score,
            matchHint,
          };
        });
        return res.json(out);
      } catch {
        res.setHeader("X-Semantic-Status", "fallback:offline");
      }
    }

    const out = offlineScored.map(({ book, score, matchHint }) => {
      const { embedding: _dropBlob, ...rest } = book;
      return {
        ...rest,
        tagsList: parseTagsSafe(book.tags),
        authorsList: resolveBookAuthors({ author: String(book.author || ""), authors_json: String(book.authors_json || "[]") }),
        titlesList: resolveBookTitles({ title: String(book.title || ""), titles_json: String((book as any).titles_json || "[]") }),
        categoriesList: resolveBookCategories({ category: String(book.category || ""), categories_json: String((book as any).categories_json || "[]") }),
        searchScore: score,
        matchHint,
      };
    });
    res.json(out);
  });

  app.post("/api/books", requireAdmin, (req, res) => {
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
      shelf_number = null,
      notes = "",
      status = "available",
      format_size = "",
      thickness_mm = null,
      thickness_source,
      placement_orientation,
      pages_count = null,
      barcode_status = "assigned",
      copiesCount = 1,
      barcode: explicitBarcode,
    } = req.body || {};
    const postGlobalRange = normalizeGlobalNumberRange(set_global_number, set_global_end);
    const parsedGlobalNum = postGlobalRange?.start ?? null;
    const parsedGlobalEnd = postGlobalRange?.end ?? null;

    const postTitles = Array.isArray(titles)
      ? normalizeTitlesList(titles)
      : typeof titles_json === "string"
      ? resolveBookTitles({ title: String(title || ""), titles_json })
      : resolveBookTitles({ title: String(title || "") });
    const primaryTitle = postTitles[0] || (typeof title === "string" ? title.trim() : "");
    if (!primaryTitle) {
      return res.status(400).json({ error: t("errors.bookTitleRequired") });
    }
    const finalPostTitles = postTitles.length > 0 ? postTitles : [primaryTitle];
    const postTitlesJson = serializeTitlesJson(finalPostTitles);

    const postCategories = Array.isArray(categories)
      ? normalizeCategoriesList(categories)
      : typeof categories_json === "string"
      ? resolveBookCategories({ category: String(category || ""), categories_json })
      : resolveBookCategories({ category: String(category || "") });
    const primaryCategory = postCategories[0] || "";
    const postCategoriesJson = serializeCategoriesJson(postCategories);

    const parsedThickness = thickness_mm !== null && thickness_mm !== "" && Number(thickness_mm) > 0 ? Number(thickness_mm) : null;
    const postThicknessSource = parsedThickness == null ? "" : (thickness_source === "photo" || thickness_source === "bulk" ? String(thickness_source) : "manual");
    const postOrientation = placement_orientation === "lying_top" ? "lying_top" : "standing";
    const parsedPages = pages_count !== null && pages_count !== "" && Number(pages_count) > 0 ? Math.round(Number(pages_count)) : null;

    const count = Math.max(1, Math.min(200, Number(copiesCount) || 1));
    const prefix = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'barcode_prefix'")?.value ?? "";
    let nextNum = Number.parseInt(db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'next_barcode'")?.value ?? "100001", 10) || 100001;
    const cleanSetName = String(set_name || "").trim();
    const cleanSubSeries = String(sub_series || "").trim();
    const preferredCovUnit = cleanSetName ? resolvePreferredCoverageUnitForSet(db, cleanSetName) : "any";
    const normalizedCov = normalizeCoverageRange(String(coverage_range || ""), preferredCovUnit);
    const finalVolume = String(volume || "").trim();
    const now = new Date().toISOString();
    const tagsArr = parseTagsSafe(tags);
    const postAuthors = Array.isArray(authors)
      ? normalizeAuthorsList(authors)
      : resolveBookAuthors({ author: String(author || "") });
    const postAuthorsJson = serializeAuthorsJson(postAuthors);
    const postAuthorDisplay = joinAuthorsDisplay(postAuthors) || String(author || "").trim();
    const createdBarcodes: string[] = [];

    db.transaction(() => {
      for (let i = 0; i < count; i++) {
        let code = i === 0 && explicitBarcode ? String(explicitBarcode).trim() : "";
        if (!code) {
          while (db.get("SELECT barcode FROM books WHERE barcode = ?", prefix + String(nextNum))) {
            nextNum++;
          }
          code = prefix + String(nextNum);
          nextNum++;
        }
        const syncId = newSyncId();
        const norm = buildNormalizedBookSearch([code, primaryTitle, ...finalPostTitles, cleanSetName, cleanSubSeries, postAuthorDisplay, ...postAuthors, finalVolume, normalizedCov, publisher, pub_year, edition, primaryCategory, ...postCategories, tagsArr.join(" "), notes]);
        const nextLocUpdatedAt = resolveNextLocationUpdatedAt({
          isNew: true,
          nextCabinetId: cabinet_id ? Number(cabinet_id) : null,
          nextShelfNumber: shelf_number ? Number(shelf_number) : null,
          nowIso: now,
        });
        db.run(
          `INSERT INTO books (barcode, title, titles_json, set_name, sub_series, set_global_number, set_global_end, author, authors_json, volume, coverage_range, publisher, pub_year, edition, category, categories_json, tags, normalized_search, cabinet_id, shelf_number, notes, status, label_printed, created_at, format_size, thickness_mm, thickness_source, placement_orientation, pages_count, barcode_status, location_updated_at, sync_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          code, primaryTitle, postTitlesJson, cleanSetName, cleanSubSeries, parsedGlobalNum, parsedGlobalEnd, postAuthorDisplay, postAuthorsJson, finalVolume, normalizedCov, String(publisher).trim(),
          String(pub_year).trim(), String(edition).trim(),
          primaryCategory, postCategoriesJson, JSON.stringify(tagsArr), norm, cabinet_id ? Number(cabinet_id) : null,
          shelf_number ? Number(shelf_number) : null, String(notes).trim(), status, now,
          String(format_size || "").trim(), parsedThickness, postThicknessSource, postOrientation, parsedPages,
          barcode_status === "pending_barcode" ? "pending_barcode" : "assigned",
          nextLocUpdatedAt,
          syncId, now
        );
        enqueueSyncOutbox(db, "book", syncId, "upsert", { barcode: code });
        createdBarcodes.push(code);
      }
      db.run("INSERT INTO settings (key, value) VALUES ('next_barcode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(nextNum));
    });

    const cfg = getAiConfig(db);
    if (cfg.hasAnyKey && createdBarcodes.length > 0) {
      const embText = buildBookEmbeddingText({ title: primaryTitle, titles: finalPostTitles, set_name, sub_series, coverage_range, author: postAuthorDisplay, authors: postAuthors, volume, publisher, pub_year, edition, category: primaryCategory, categories: postCategories, tags: tagsArr, notes });
      void generateTextEmbedding(db, embText)
        .then((vec) => {
          const blob = float32ToBlob(vec);
          const embNow = new Date().toISOString();
          for (const bc of createdBarcodes) {
            db.run("UPDATE books SET embedding = ?, updated_at = ? WHERE barcode = ?", blob, embNow, bc);
            const row = db.get<{ sync_id: string }>("SELECT sync_id FROM books WHERE barcode = ?", bc);
            if (row?.sync_id) enqueueSyncOutbox(db, "book", row.sync_id, "upsert", { barcode: bc });
          }
          notifyLocalMutation();
        })
        .catch(() => {});
    }

    res.status(201).json({ ok: true, barcodes: createdBarcodes, nextBarcode: prefix + String(nextNum) });
  });

  app.put("/api/books/:barcode", requireAdmin, (req, res) => {
    const barcode = req.params.barcode;
    const existing = db.get<Record<string, unknown>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", barcode);
    if (!existing) {
      return res.status(404).json({ error: t("errors.bookNotFound") });
    }
    const bodyObj = (req.body || {}) as Record<string, unknown>;
    const {
      title = existing.title,
      titles,
      titles_json,
      set_name = existing.set_name || "",
      sub_series = existing.sub_series || "",
      set_global_number = existing.set_global_number ?? null,
      set_global_end = "set_global_number" in bodyObj || "set_global_end" in bodyObj ? null : (existing.set_global_end ?? null),
      author,
      authors,
      volume = existing.volume,
      coverage_range = existing.coverage_range || "",
      publisher = existing.publisher,
      pub_year = existing.pub_year || "",
      edition = existing.edition || "",
      category = existing.category,
      categories,
      categories_json,
      tags,
      cabinet_id = existing.cabinet_id,
      shelf_number = existing.shelf_number,
      notes = existing.notes,
      status = existing.status,
      format_size = existing.format_size || "",
      thickness_mm = existing.thickness_mm ?? null,
      pages_count = existing.pages_count ?? null,
      barcode_status = existing.barcode_status || "assigned",
    } = req.body || {};

    const parsedThickness = thickness_mm !== null && thickness_mm !== "" && Number(thickness_mm) > 0 ? Number(thickness_mm) : null;
    const prevThickness = existing.thickness_mm != null ? Number(existing.thickness_mm) : null;
    const prevThicknessSource = String(existing.thickness_source || "");
    const nextThicknessSource = !("thickness_mm" in bodyObj)
      ? prevThicknessSource
      : parsedThickness == null
      ? ""
      : parsedThickness !== prevThickness
      ? "manual"
      : (prevThicknessSource || "manual");
    const nextCabIdNum = cabinet_id ? Number(cabinet_id) : null;
    const nextShelfNum = shelf_number ? Number(shelf_number) : null;
    const prevCabIdNum = existing.cabinet_id != null ? Number(existing.cabinet_id) : null;
    const prevShelfNum = existing.shelf_number != null ? Number(existing.shelf_number) : null;
    const locationChanged = nextCabIdNum !== prevCabIdNum || nextShelfNum !== prevShelfNum;
    const nextPlacementOrientation = locationChanged
      ? "standing"
      : bodyObj.placement_orientation === "lying_top"
      ? "lying_top"
      : bodyObj.placement_orientation === "standing"
      ? "standing"
      : String(existing.placement_orientation || "") === "lying_top"
      ? "lying_top"
      : "standing";
    const parsedPages = pages_count !== null && pages_count !== "" && Number(pages_count) > 0 ? Math.round(Number(pages_count)) : null;
    const putGlobalRange = normalizeGlobalNumberRange(set_global_number, set_global_end);
    const parsedGlobalNum = putGlobalRange?.start ?? null;
    const parsedGlobalEnd = putGlobalRange?.end ?? null;
    const cleanSetName = String(set_name || "").trim();
    const cleanSubSeries = String(sub_series || "").trim();
    const preferredCovUnit = cleanSetName ? resolvePreferredCoverageUnitForSet(db, cleanSetName) : "any";
    const normalizedCov = normalizeCoverageRange(String(coverage_range || ""), preferredCovUnit);
    const finalVolume = String(volume || "").trim();
    const now = new Date().toISOString();
    const nextLocationUpdatedAt = resolveNextLocationUpdatedAt({
      prevCabinetId: prevCabIdNum,
      prevShelfNumber: prevShelfNum,
      prevLocationUpdatedAt: existing.location_updated_at ? String(existing.location_updated_at) : null,
      prevCreatedAt: existing.created_at ? String(existing.created_at) : null,
      prevUpdatedAt: existing.updated_at ? String(existing.updated_at) : null,
      nextCabinetId: nextCabIdNum,
      nextShelfNumber: nextShelfNum,
      nowIso: now,
    });

    const putAuthors = Array.isArray(authors)
      ? normalizeAuthorsList(authors)
      : author !== undefined
      ? resolveBookAuthors({ author: String(author ?? "") })
      : resolveBookAuthors({ author: String(existing.author || ""), authors_json: String(existing.authors_json || "[]") });
    const putAuthorsJson = serializeAuthorsJson(putAuthors);
    const putAuthorDisplay = joinAuthorsDisplay(putAuthors) || (author !== undefined ? String(author ?? "").trim() : String(existing.author || "").trim());

    const existingTitlesList = resolveBookTitles({ title: String(existing.title || ""), titles_json: String(existing.titles_json || "[]") });
    const putTitles = Array.isArray(titles)
      ? normalizeTitlesList(titles)
      : typeof titles_json === "string"
      ? resolveBookTitles({ title: String(title ?? ""), titles_json })
      : "title" in bodyObj
      ? normalizeTitlesList([String(title ?? "").trim(), ...existingTitlesList.slice(1)])
      : existingTitlesList;
    const putPrimaryTitle = putTitles[0] || String(title || existing.title || "").trim();
    const finalPutTitles = putTitles.length > 0 ? putTitles : putPrimaryTitle ? [putPrimaryTitle] : [];
    const putTitlesJson = serializeTitlesJson(finalPutTitles);

    const existingCategoriesList = resolveBookCategories({ category: String(existing.category || ""), categories_json: String(existing.categories_json || "[]") });
    const putCategories = Array.isArray(categories)
      ? normalizeCategoriesList(categories)
      : typeof categories_json === "string"
      ? resolveBookCategories({ category: String(category ?? ""), categories_json })
      : "category" in bodyObj
      ? resolveBookCategories({ category: String(category ?? "").trim() })
      : existingCategoriesList;
    const putPrimaryCategory = putCategories[0] || "";
    const putCategoriesJson = serializeCategoriesJson(putCategories);

    let nextAiCsvStatus = resolveBookAiCsvStatus(existing);
    let nextAiCsvCheckedAt = existing.ai_csv_checked_at ? String(existing.ai_csv_checked_at) : null;
    if ("ai_csv_status" in bodyObj) {
      nextAiCsvStatus = normalizeAiCsvStatus(bodyObj.ai_csv_status, bodyObj.ai_csv_checked_at);
      if (nextAiCsvStatus === "checked") {
        nextAiCsvCheckedAt =
          bodyObj.ai_csv_checked_at && bodyObj.ai_csv_checked_at !== "now"
            ? String(bodyObj.ai_csv_checked_at).trim()
            : (nextAiCsvCheckedAt || now);
      } else {
        nextAiCsvCheckedAt = null;
      }
    } else if ("ai_csv_checked_at" in bodyObj) {
      nextAiCsvCheckedAt =
        bodyObj.ai_csv_checked_at === "now"
          ? now
          : bodyObj.ai_csv_checked_at
          ? String(bodyObj.ai_csv_checked_at).trim()
          : null;
      nextAiCsvStatus = nextAiCsvCheckedAt ? "checked" : "unchecked";
    }

    const tagsArr = tags !== undefined ? parseTagsSafe(tags) : parseTagsSafe(existing.tags);
    const norm = buildNormalizedBookSearch([
      barcode,
      putPrimaryTitle,
      ...finalPutTitles,
      cleanSetName,
      cleanSubSeries,
      putAuthorDisplay,
      ...putAuthors,
      finalVolume,
      normalizedCov,
      String(publisher),
      String(pub_year),
      String(edition),
      putPrimaryCategory,
      ...putCategories,
      tagsArr.join(" "),
      String(notes),
    ]);

    db.transaction(() => {
      db.run(
        `UPDATE books
         SET title = ?, titles_json = ?, set_name = ?, sub_series = ?, set_global_number = ?, set_global_end = ?, author = ?, authors_json = ?, volume = ?, coverage_range = ?, publisher = ?, pub_year = ?, edition = ?, category = ?, categories_json = ?, tags = ?, normalized_search = ?, cabinet_id = ?, shelf_number = ?, notes = ?, status = ?, format_size = ?, thickness_mm = ?, thickness_source = ?, placement_orientation = ?, pages_count = ?, barcode_status = ?, ai_csv_status = ?, ai_csv_checked_at = ?, location_updated_at = ?, updated_at = ?
         WHERE barcode = ?`,
        putPrimaryTitle,
        putTitlesJson,
        cleanSetName,
        cleanSubSeries,
        parsedGlobalNum,
        parsedGlobalEnd,
        putAuthorDisplay,
        putAuthorsJson,
        finalVolume,
        normalizedCov,
        String(publisher).trim(),
        String(pub_year).trim(),
        String(edition).trim(),
        putPrimaryCategory,
        putCategoriesJson,
        JSON.stringify(tagsArr),
        norm,
        nextCabIdNum,
        nextShelfNum,
        String(notes).trim(),
        String(status),
        String(format_size || "").trim(),
        parsedThickness,
        nextThicknessSource,
        nextPlacementOrientation,
        parsedPages,
        String(barcode_status || "assigned"),
        nextAiCsvStatus,
        nextAiCsvCheckedAt,
        nextLocationUpdatedAt,
        now,
        barcode
      );

      if (nextAiCsvStatus !== "pending") {
        removePendingProposalsForBarcodes(db, [barcode]);
      }

      if (existing.sync_id) {
        enqueueSyncOutbox(db, "book", String(existing.sync_id), "upsert", { barcode });
      }
    });

    // Keep the previous embedding intact until the refreshed vector succeeds.
    const cfg = getAiConfig(db);
    if (cfg.hasAnyKey) {
      const embText = buildBookEmbeddingText({
        title: putPrimaryTitle,
        titles: finalPutTitles,
        set_name: cleanSetName,
        sub_series: cleanSubSeries,
        coverage_range: normalizedCov,
        author: putAuthorDisplay,
        authors: putAuthors,
        volume: finalVolume,
        publisher: String(publisher),
        pub_year: String(pub_year),
        edition: String(edition),
        category: putPrimaryCategory,
        categories: putCategories,
        tags: tagsArr,
        notes: String(notes),
      });
      void generateTextEmbedding(db, embText)
        .then((vec) => {
          const embNow = new Date().toISOString();
          db.run("UPDATE books SET embedding = ?, updated_at = ? WHERE barcode = ?", float32ToBlob(vec), embNow, barcode);
          if (existing.sync_id) {
            enqueueSyncOutbox(db, "book", String(existing.sync_id), "upsert", { barcode });
            notifyLocalMutation();
          }
        })
        .catch(() => {});
    }

    res.json({ ok: true });
  });

  app.delete("/api/books/:barcode", requireAdmin, (req, res) => {
    const barcode = req.params.barcode;
    const existing = db.get<{ sync_id: string }>("SELECT sync_id FROM books WHERE barcode = ? AND deleted_at IS NULL", barcode);
    if (!existing) return res.status(404).json({ error: t("errors.bookNotFound") });
    const nowIso = new Date().toISOString();
    db.transaction(() => {
      if (existing?.sync_id) {
        enqueueSyncOutbox(db, "book", existing.sync_id, "delete", { barcode, deleted_at: nowIso });
      }
      db.run("UPDATE books SET deleted_at = ?, updated_at = ? WHERE barcode = ?", nowIso, nowIso, barcode);
      removePendingProposalsForBarcodes(db, [barcode]);
    });
    notifyLocalMutation();
    res.json({ ok: true, recycled: true });
  });
}
