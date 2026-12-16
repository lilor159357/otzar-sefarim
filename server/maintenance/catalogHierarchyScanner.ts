import type { DbClient } from "../db/adapter.ts";
import { normalizeCanonInput } from "../../shared/torah/gematriaAndCanon.ts";
import {
  decomposeAuthorParentheses,
  hasAuthorHonorificOrGenericPrefix,
  normalizeAuthorsList,
  normalizeTitlesList,
  pickPreferredUnifiedAuthorLabel,
  resolveBookAuthors,
  resolveBookTitles,
  splitTrailingVolumeFromSubSeries,
  stripOverlappingSubSeriesFromTitle,
  stripOverlappingVolumeFromTitle,
} from "../../shared/torah/multiFieldNormalizers.ts";
import {
  isVolumeRedundantWithGlobalRange,
  detectSuspiciousCharsInBook,
  type BookSuspiciousCharWarning,
} from "../../shared/torah/volumeAndCoverage.ts";
import {
  buildDiffPreviewFromIncomingEntries,
  joinPipeValues,
  type CsvPatchPreviewResult,
  type IncomingDiffEntry,
} from "../routes/csvPatch.ts";

export interface LocalCatalogScanOptions {
  includeAuthorUnification?: boolean;
}

export interface LocalCatalogScanPreviewResult extends CsvPatchPreviewResult {
  includeAuthorUnification: boolean;
  scannedBooksCount: number;
  suspiciousCharWarnings: BookSuspiciousCharWarning[];
}

function cleanWhitespace(val: unknown): string {
  return String(val ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Deterministically scans all active catalog books for:
 * (a) title swallowed by sub_series while set_name holds the real set/book title
 * (b) title duplicating sub_series (e.g. "תורה שלמה - לך לך" -> "תורה שלמה")
 * (c) sub_series containing trailing volume/part qualifier ("זרעים חלק ג" -> "זרעים" + "חלק ג׳")
 * (d) optional unambiguous parenthetical author unification when includeAuthorUnification is true
 */
export function scanCatalogHierarchyAndAuthors(
  db: DbClient,
  options: LocalCatalogScanOptions = {}
): LocalCatalogScanPreviewResult {
  const includeAuthorUnification = Boolean(options.includeAuthorUnification);

  const allBooks = db.all<Record<string, any>>(
    `SELECT barcode, title, titles_json, set_name, sub_series, volume,
            set_global_number, set_global_end, author, authors_json,
            publisher, notes
       FROM books
      WHERE deleted_at IS NULL
      ORDER BY barcode ASC`
  );

  // Precompute unambiguous parenthetical author canonical map across ALL active books when requested
  const canonicalAuthorByRaw = new Map<string, string>();
  if (includeAuthorUnification) {
    const authorCounts = new Map<string, number>();
    for (const book of allBooks) {
      const authors = resolveBookAuthors({
        author: String(book.author || ""),
        authors_json: String(book.authors_json || "[]"),
      });
      for (const authorLabel of authors) {
        authorCounts.set(authorLabel, (authorCounts.get(authorLabel) || 0) + 1);
      }
    }

    const parensByBase = new Map<string, Set<string>>();
    const parenEntriesByBase = new Map<string, Array<[string, number]>>();
    for (const [label, count] of authorCounts.entries()) {
      const info = decomposeAuthorParentheses(label);
      if (!info.baseKey || !info.hasParentheses || !info.parenSignature) continue;
      let sigSet = parensByBase.get(info.baseKey);
      if (!sigSet) {
        sigSet = new Set<string>();
        parensByBase.set(info.baseKey, sigSet);
      }
      sigSet.add(info.parenSignature);
      const list = parenEntriesByBase.get(info.baseKey) || [];
      list.push([label, count]);
      parenEntriesByBase.set(info.baseKey, list);
    }

    for (const [label] of authorCounts.entries()) {
      const info = decomposeAuthorParentheses(label);
      if (info.hasParentheses || !info.baseKey) continue;
      const distinctParens = parensByBase.get(info.baseKey);
      if (!distinctParens || distinctParens.size !== 1) continue;
      const candidates = parenEntriesByBase.get(info.baseKey);
      if (!candidates || candidates.length === 0) continue;
      const preferred = pickPreferredUnifiedAuthorLabel(candidates);
      if (!preferred || preferred === label) continue;
      const rawHasBasicHonorific = /^(?:הרב|רבי)\s+/.test(label);
      if (rawHasBasicHonorific && !hasAuthorHonorificOrGenericPrefix(preferred)) continue;
      canonicalAuthorByRaw.set(label, preferred);
    }
  }

  const incomingEntries: IncomingDiffEntry[] = [];
  const suspiciousCharWarnings: BookSuspiciousCharWarning[] = [];

  for (const book of allBooks) {
    const barcode = cleanWhitespace(book.barcode);
    if (!barcode) continue;

    const proposedValues: Record<string, string> = {};

    // (c) Separate trailing volume/part qualifier out of sub_series
    const origSub = cleanWhitespace(book.sub_series);
    const origVol = cleanWhitespace(book.volume);
    const splitSub = splitTrailingVolumeFromSubSeries(origSub, origVol);
    const nextSub = splitSub.subSeries;
    const nextVol = splitSub.volume;

    if (nextSub !== origSub) {
      proposedValues.sub_series = nextSub;
    }

    // (a) + (b) Title hierarchy & sub_series overlap cleanup
    const currentTitles = resolveBookTitles({
      title: String(book.title || ""),
      titles_json: String(book.titles_json || "[]"),
    });
    const firstTitle = currentTitles[0] || "";
    const rawSet = cleanWhitespace(book.set_name);
    const normFirst = normalizeCanonInput(firstTitle);
    const normSet = normalizeCanonInput(rawSet);
    const normSub = normalizeCanonInput(nextSub);
    const firstWithoutVol = nextVol
      ? stripOverlappingVolumeFromTitle(firstTitle, nextVol).cleanedTitle
      : firstTitle;
    const normFirstWithoutVol = normalizeCanonInput(firstWithoutVol);

    let nextFirstTitle = firstTitle;

    if (
      rawSet &&
      nextSub &&
      normSet &&
      normSub &&
      normSet !== normSub &&
      (normFirst === normSub || (normFirstWithoutVol && normFirstWithoutVol === normSub))
    ) {
      nextFirstTitle = rawSet;
    } else if (firstTitle && nextSub) {
      const strippedDirect = stripOverlappingSubSeriesFromTitle(firstTitle, nextSub, rawSet);
      if (strippedDirect && strippedDirect !== firstTitle) {
        nextFirstTitle = strippedDirect;
      } else if (nextVol && firstWithoutVol && firstWithoutVol !== firstTitle) {
        const strippedAfterVol = stripOverlappingSubSeriesFromTitle(firstWithoutVol, nextSub, rawSet);
        if (strippedAfterVol && strippedAfterVol !== firstWithoutVol) {
          nextFirstTitle = strippedAfterVol;
        }
      }
    } else if (firstTitle && nextVol && firstWithoutVol && firstWithoutVol !== firstTitle) {
      nextFirstTitle = firstWithoutVol;
    }

    // Clear volume when there is no sub_series and volume strictly repeats set_global_number..end
    // (evaluated AFTER stripping overlapping volume from title using nextVol).
    const finalVol =
      !nextSub && nextVol && isVolumeRedundantWithGlobalRange(nextVol, book.set_global_number, book.set_global_end)
        ? ""
        : nextVol;
    if (finalVol !== origVol) {
      proposedValues.volume = finalVol;
    }

    // (e) Detect suspicious / foreign-script OCR characters across text fields (non-destructive warning)
    const charFindings = detectSuspiciousCharsInBook({
      barcode,
      title: String(book.title || ""),
      titles_json: String(book.titles_json || "[]"),
      set_name: String(book.set_name || ""),
      sub_series: String(book.sub_series || ""),
      author: String(book.author || ""),
      authors_json: String(book.authors_json || "[]"),
      volume: String(book.volume || ""),
      publisher: String(book.publisher || ""),
      notes: String(book.notes || ""),
    });
    if (charFindings.length > 0) {
      suspiciousCharWarnings.push({
        barcode,
        bookTitle: firstTitle || String(book.title || ""),
        findings: charFindings,
      });
    }

    if (nextFirstTitle && nextFirstTitle !== firstTitle) {
      const nextTitles = normalizeTitlesList([nextFirstTitle, ...currentTitles.slice(1)]);
      const nextTitlePipe = joinPipeValues(nextTitles);
      const curTitlePipe = joinPipeValues(currentTitles);
      if (nextTitlePipe && nextTitlePipe !== curTitlePipe) {
        proposedValues.title = nextTitlePipe;
      }
    }

    // (d) Optional unambiguous parenthetical author unification
    if (includeAuthorUnification) {
      const currentAuthors = resolveBookAuthors({
        author: String(book.author || ""),
        authors_json: String(book.authors_json || "[]"),
      });
      if (currentAuthors.length > 0) {
        let authorChanged = false;
        const mappedAuthors = currentAuthors.map((a) => {
          const canonical = canonicalAuthorByRaw.get(a);
          if (canonical && canonical !== a) {
            authorChanged = true;
            return canonical;
          }
          return a;
        });
        if (authorChanged) {
          const nextAuthors = normalizeAuthorsList(mappedAuthors);
          const curPipe = joinPipeValues(currentAuthors);
          const nextPipe = joinPipeValues(nextAuthors);
          if (nextPipe && nextPipe !== curPipe) {
            proposedValues.author = nextPipe;
          }
        }
      }
    }

    if (Object.keys(proposedValues).length > 0) {
      incomingEntries.push({
        barcode,
        values: proposedValues,
      });
    }
  }

  const activeColDefs = [
    { key: "title", locked: false },
    { key: "sub_series", locked: false },
    { key: "volume", locked: false },
    ...(includeAuthorUnification ? [{ key: "author", locked: false }] : []),
  ];

  const preview = buildDiffPreviewFromIncomingEntries(db, incomingEntries, activeColDefs, {
    allowOperationalFields: false,
    totalCsvRows: allBooks.length,
  });

  preview.summary.unchangedCount = Math.max(0, allBooks.length - preview.rows.length);

  return {
    ...preview,
    includeAuthorUnification,
    scannedBooksCount: allBooks.length,
    suspiciousCharWarnings,
  };
}
