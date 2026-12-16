import {
  escapeRegExpCanon,
  extractVolumeNumberIndex,
  normalizeCanonInput,
} from "./gematriaAndCanon.ts";
import {
  splitTrailingVolumeFromSubSeries,
  stripOverlappingSubSeriesFromTitle,
  stripOverlappingVolumeFromTitle,
} from "./multiFieldNormalizers.ts";
import { isVolumeRedundantWithGlobalRange } from "./bookDisplayLayout.ts";

export interface ShelfSetVolumeInput {
  title?: string | null;
  volume?: string | null;
  sub_series?: string | null;
  set_global_number?: number | null;
  set_global_end?: number | null;
  coverage_range?: string | null;
  format_size?: string | null;
  pub_year?: string | null;
  copiesCount?: number | null;
  notes?: string | null;
  scanOrder?: number;
}

function cleanStr(val: unknown): string {
  return String(val ?? "").replace(/\s+/g, " ").trim();
}

const UNREADABLE_VOLUME_TOKENS_RE =
  /^(?:[?\-–—_.]+|unknown|unreadable|missing|illegible|n\/?a|none|null)$/i;

const UNREADABLE_VOLUME_PHRASE_RE =
  /^(?:(?:כרך|חלק|ספר|שדרה|השדרה)\s+)?(?:לא\s+ידוע[ה]?|לא\s+ברור[ה]?|לא\s+קריא[ה]?|בלתי\s+קריא[ה]?|לא\s+מזוהה|בלתי\s+מזוהה|מטושטש[ת]?|חסר[ה]?|קרוע[ה]?|קרוע[ה]?\s+וחסר[ה]?|חסר[ה]?\s+וקרוע[ה]?|פגומ[ה]?|אינ[הו]\s+קריא[ה]?|לא\s+ניתן\s+לקריאה)$/;

const UNREADABLE_SPINE_ISSUE_RE =
  /(?:לא\s+ידוע[ה]?|לא\s+ברור[ה]?|לא\s+קריא[ה]?|בלתי\s+קריא[ה]?|מטושטש[ת]?|שדרה\s+קרועה|השדרה\s+קרועה|שדרה\s+חסרה|השדרה\s+חסרה|קרועה\s+וחסרה|חסרה\s+וקרועה|אין\s+כיתוב|ללא\s+כיתוב|ללא\s+מספור|ללא\s+מספר|בלי\s+מספור|חסר\s+כיתוב|חסר\s+מספור)/;

const PHYSICAL_ISSUE_HINT_RE =
  /(?:קרוע|חסר|מטושטש|פגומ|מחוק|שחוק|שדרה|אין\s+כיתוב|ללא\s+כיתוב|ללא\s+מספור|ללא\s+מספר|בלי\s+מספור|אינה\s+קריאה|בלתי\s+קריא|לא\s+קריא|לא\s+ברור)/;

export function extractUnreadableVolumeNote(rawValue: unknown): {
  isUnreadable: boolean;
  suggestedNote: string;
} {
  const raw = cleanStr(rawValue);
  if (!raw) return { isUnreadable: false, suggestedNote: "" };
  const stripped = cleanStr(
    raw
      .replace(/[()[\]{}]/g, " ")
      .replace(/["'״׳]/g, "")
      .replace(/[?!.]+$/g, "")
  );
  const compactPunct = raw.replace(/\s+/g, "");
  const isMatch =
    UNREADABLE_VOLUME_TOKENS_RE.test(compactPunct) ||
    UNREADABLE_VOLUME_TOKENS_RE.test(stripped) ||
    UNREADABLE_VOLUME_PHRASE_RE.test(stripped) ||
    UNREADABLE_SPINE_ISSUE_RE.test(stripped);
  if (!isMatch) {
    return { isUnreadable: false, suggestedNote: "" };
  }
  const hasDescriptivePhysicalDetail = PHYSICAL_ISSUE_HINT_RE.test(raw);
  return {
    isUnreadable: true,
    suggestedNote: hasDescriptivePhysicalDetail ? raw : "השדרה אינה קריאה / חסרה",
  };
}

function mergeUnreadableNote(existingNotes: string, candidateNote: string): string {
  const cur = cleanStr(existingNotes);
  const cand = cleanStr(candidateNote);
  if (!cand) return cur;
  if (!cur) return cand;
  if (cur.includes(cand)) return cur;
  if (cand === "השדרה אינה קריאה / חסרה" && PHYSICAL_ISSUE_HINT_RE.test(cur)) {
    return cur;
  }
  return `${cur} · ${cand}`;
}

function canonEq(a: unknown, b: unknown): boolean {
  const ca = normalizeCanonInput(cleanStr(a)).toLowerCase();
  const cb = normalizeCanonInput(cleanStr(b)).toLowerCase();
  return Boolean(ca && cb && ca === cb);
}

export function stripLeadingSubSeriesFromVolume(volume: string, subSeries: string): string {
  const vol = cleanStr(volume);
  const sub = cleanStr(subSeries);
  if (!vol || !sub) return vol;
  if (canonEq(vol, sub)) return "";
  const normQuotesVol = vol.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const normQuotesSub = sub.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const re = new RegExp("^" + escapeRegExpCanon(normQuotesSub) + "(?:\\s*[-–—:/·]+\\s*|\\s+)(.+)$");
  const match = normQuotesVol.match(re);
  if (match && match[1]) {
    const restStart = normQuotesVol.length - match[1].length;
    return cleanStr(vol.slice(restStart));
  }
  return vol;
}

export function isShelfSetRowTitleRedundant(
  rowTitle: unknown,
  context?: {
    subSeries?: unknown;
    setName?: unknown;
    baseTitle?: unknown;
    volume?: unknown;
  }
): boolean {
  const title = cleanStr(rowTitle);
  if (!title) return false;
  const subSeries = cleanStr(context?.subSeries);
  const setName = cleanStr(context?.setName);
  const baseTitle = cleanStr(context?.baseTitle);
  const volume = cleanStr(context?.volume);
  if (subSeries && canonEq(title, subSeries)) return true;
  if (setName && canonEq(title, setName)) return true;
  if (baseTitle && canonEq(title, baseTitle)) return true;
  if (subSeries && volume && canonEq(title, `${subSeries} ${volume}`)) return true;
  if (setName && subSeries && canonEq(title, `${setName} ${subSeries}`)) return true;
  if (setName && subSeries && volume && canonEq(title, `${setName} ${subSeries} ${volume}`)) return true;
  return false;
}

const INTERNAL_SUB_PART_PREFIX_RE = /^(?:חלק|ח["'״׳]|ספר|שער|קונטרס|פרק|סימן|מאמר|מדור)/;

/**
 * Checks whether a spine volume label merely repeats the row's set_global_number
 * (e.g., "ז׳", "7", or "כרך א׳") when sub_series already identifies the volume.
 * Preserves explicit internal sub-parts (e.g., "חלק א׳"), differing internal indices,
 * empty-sub_series sets ("כרך ג׳"), and symbolic markers ("*").
 */
export function isRedundantGlobalVolumeMarker(
  volume: unknown,
  subSeries: unknown,
  setGlobalNumber: unknown
): boolean {
  const vol = cleanStr(volume);
  const sub = cleanStr(subSeries);
  if (!vol || !sub) return false;
  const gnRaw =
    setGlobalNumber != null && setGlobalNumber !== ("" as any)
      ? Number(setGlobalNumber)
      : Number.NaN;
  if (!Number.isFinite(gnRaw) || gnRaw <= 0) return false;
  const gn = Math.round(gnRaw);
  if (INTERNAL_SUB_PART_PREFIX_RE.test(vol)) return false;

  const volNoQuotes = vol.replace(/["'״׳]/g, "");
  const isPureNumericOrKerech =
    /^\d{1,3}$/.test(vol) ||
    /^[א-ת]{1,3}$/.test(volNoQuotes) ||
    /^כרך\s+(?:\d{1,3}|[א-ת]{1,3})(?:\s+בסט)?$/.test(volNoQuotes);
  if (!isPureNumericOrKerech) return false;

  const parsedIdx = extractVolumeNumberIndex(vol, null);
  return parsedIdx != null && parsedIdx === gn;
}

export function normalizeShelfSetVolumeRow<T extends ShelfSetVolumeInput>(
  row: T,
  context?: { setName?: unknown; baseTitle?: unknown }
): T {
  const rawSubSeries = cleanStr(row.sub_series);
  const rawVol = cleanStr(row.volume);
  let nextNotes = cleanStr(row.notes);
  const gnRaw = row.set_global_number != null && row.set_global_number !== ("" as any) ? Number(row.set_global_number) : Number.NaN;
  const cleanedGlobalNum = Number.isFinite(gnRaw) && gnRaw > 0 ? Math.round(gnRaw) : null;
  const gnEndRaw = row.set_global_end != null && row.set_global_end !== ("" as any) ? Number(row.set_global_end) : Number.NaN;
  const cleanedGlobalEnd =
    cleanedGlobalNum != null &&
    Number.isFinite(gnEndRaw) &&
    Math.round(gnEndRaw) > cleanedGlobalNum &&
    Math.round(gnEndRaw) - cleanedGlobalNum <= 25
      ? Math.round(gnEndRaw)
      : null;
  const volIssue = extractUnreadableVolumeNote(rawVol);
  const splitPair = splitTrailingVolumeFromSubSeries(rawSubSeries, volIssue.isUnreadable ? "" : rawVol);
  const subSeries = splitPair.subSeries;
  const strippedVolume = volIssue.isUnreadable
    ? ""
    : stripLeadingSubSeriesFromVolume(splitPair.volume, subSeries);
  const cleanedVolume =
    isRedundantGlobalVolumeMarker(strippedVolume, subSeries, cleanedGlobalNum) ||
    (!subSeries && isVolumeRedundantWithGlobalRange(strippedVolume, cleanedGlobalNum, cleanedGlobalEnd))
      ? ""
      : strippedVolume;
  if (volIssue.isUnreadable) {
    nextNotes = mergeUnreadableNote(nextNotes, volIssue.suggestedNote);
  }
  const rawTitle = cleanStr(row.title);
  const titleIssue = extractUnreadableVolumeNote(rawTitle);
  if (titleIssue.isUnreadable) {
    nextNotes = mergeUnreadableNote(nextNotes, titleIssue.suggestedNote);
  }
  const effectiveSetOrBase = cleanStr(context?.setName) || cleanStr(context?.baseTitle);
  const titleWithoutOverlap =
    !titleIssue.isUnreadable && rawTitle
      ? stripOverlappingSubSeriesFromTitle(
          strippedVolume ? stripOverlappingVolumeFromTitle(rawTitle, strippedVolume).cleanedTitle : rawTitle,
          subSeries,
          effectiveSetOrBase
        )
      : rawTitle;
  const cleanedTitle =
    titleIssue.isUnreadable ||
    isShelfSetRowTitleRedundant(titleWithoutOverlap, {
      subSeries,
      setName: context?.setName,
      baseTitle: context?.baseTitle,
      volume: cleanedVolume || (volIssue.isUnreadable ? "" : rawVol),
    })
      ? ""
      : titleWithoutOverlap;

  return {
    ...row,
    title: cleanedTitle,
    sub_series: subSeries,
    volume: cleanedVolume,
    set_global_number: cleanedGlobalNum,
    set_global_end: cleanedGlobalEnd,
    notes: nextNotes,
  };
}

function containsSegment(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  return haystack.includes(needle);
}

/**
 * Checks whether a shelf-set row contains any identifying book field
 * (title, volume, sub_series, coverage_range, notes, or set_global_number > 0).
 */
export function hasShelfSetRowContent(row: ShelfSetVolumeInput | null | undefined): boolean {
  if (!row || typeof row !== "object") return false;
  if (cleanStr(row.title)) return true;
  if (cleanStr(row.volume)) return true;
  if (cleanStr(row.sub_series)) return true;
  if (cleanStr(row.coverage_range)) return true;
  if (cleanStr(row.notes)) return true;
  const gn = Number(row.set_global_number);
  if (Number.isFinite(gn) && gn > 0) return true;
  return false;
}

/**
 * Filters active shelf-set rows for validation & submission.
 * Supports single-row fallback when the row itself is empty only if a non-empty top-level title/set name exists.
 */
export function selectApprovableShelfSetRows<T extends ShelfSetVolumeInput>(
  rows: T[],
  fallbackSetOrTitle?: string | null
): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const withContent = rows.filter((r) => hasShelfSetRowContent(r));
  if (withContent.length > 0) return withContent;
  if (rows.length === 1 && cleanStr(fallbackSetOrTitle)) {
    return rows;
  }
  return [];
}

/**
 * Resolves a clean, distinct book title for a shelf-set row without trailing dashes
 * or empty parentheses, ensuring rows with empty volume remain independent books
 * named by their explicit row title, sub_series, coverage_range, or notes.
 */
export function resolveShelfSetBookTitle(params: {
  rowTitle?: unknown;
  setName?: unknown;
  baseTitle?: unknown;
  subSeries?: unknown;
  volume?: unknown;
  setGlobalNumber?: unknown;
  setGlobalEnd?: unknown;
  coverageRange?: unknown;
  notes?: unknown;
}): string {
  const rawRowTitle = cleanStr(params.rowTitle);
  const setName = cleanStr(params.setName);
  const baseTitle = cleanStr(params.baseTitle);
  const rawSubSeries = cleanStr(params.subSeries);
  const rawVolume = cleanStr(params.volume);
  const volIssue = extractUnreadableVolumeNote(rawVolume);
  const splitPair = splitTrailingVolumeFromSubSeries(rawSubSeries, volIssue.isUnreadable ? "" : rawVolume);
  const subSeries = splitPair.subSeries;
  const gnRaw =
    params.setGlobalNumber != null && params.setGlobalNumber !== ("" as any)
      ? Number(params.setGlobalNumber)
      : Number.NaN;
  const cleanedGn = Number.isFinite(gnRaw) && gnRaw > 0 ? Math.round(gnRaw) : null;
  const gnEndRaw =
    params.setGlobalEnd != null && params.setGlobalEnd !== ("" as any)
      ? Number(params.setGlobalEnd)
      : Number.NaN;
  const cleanedGnEnd =
    cleanedGn != null && Number.isFinite(gnEndRaw) && Math.round(gnEndRaw) > cleanedGn
      ? Math.round(gnEndRaw)
      : null;
  const strippedVol = volIssue.isUnreadable
    ? ""
    : stripLeadingSubSeriesFromVolume(splitPair.volume, subSeries);
  const volume =
    isRedundantGlobalVolumeMarker(strippedVol, subSeries, cleanedGn) ||
    (!subSeries && isVolumeRedundantWithGlobalRange(strippedVol, cleanedGn, cleanedGnEnd))
      ? ""
      : strippedVol;
  const coverage = cleanStr(params.coverageRange);
  let notes = cleanStr(params.notes);
  if (volIssue.isUnreadable) {
    notes = mergeUnreadableNote(notes, volIssue.suggestedNote);
  }
  const titleIssue = extractUnreadableVolumeNote(rawRowTitle);
  if (titleIssue.isUnreadable) {
    notes = mergeUnreadableNote(notes, titleIssue.suggestedNote);
  }

  const stem = setName || baseTitle;
  const deOverlappedRowTitle =
    !titleIssue.isUnreadable && rawRowTitle
      ? stripOverlappingSubSeriesFromTitle(
          strippedVol ? stripOverlappingVolumeFromTitle(rawRowTitle, strippedVol).cleanedTitle : rawRowTitle,
          subSeries,
          stem
        )
      : rawRowTitle;

  const rowTitle =
    titleIssue.isUnreadable ||
    isShelfSetRowTitleRedundant(deOverlappedRowTitle, {
      subSeries,
      setName,
      baseTitle,
      volume: volume || strippedVol,
    })
      ? ""
      : deOverlappedRowTitle;

  if (rowTitle) {
    return rowTitle;
  }

  // Keep clean field separation: when stem exists and sub_series or volume are stored
  // in their dedicated DB columns, return the clean stem instead of gluing sub_series/volume into title.
  if (stem) {
    if (subSeries || volume || cleanedGn != null) {
      return stem;
    }
    if (coverage && !containsSegment(stem, coverage)) {
      return `${stem} - ${coverage}`;
    }
    if (notes && !containsSegment(stem, notes)) {
      return `${stem} - ${notes}`;
    }
    return stem;
  }

  if (subSeries && volume && !containsSegment(subSeries, volume)) {
    return `${subSeries} (${volume})`;
  }
  return subSeries || volume || coverage || notes || "";
}

export function ensureRowScanOrder<T extends { scanOrder?: number }>(rows: T[]): T[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row, idx) =>
    typeof row.scanOrder === "number" && Number.isFinite(row.scanOrder)
      ? row
      : { ...row, scanOrder: idx }
  );
}

export function sortRowsByScanOrder<T extends { scanOrder?: number }>(rows: T[]): T[] {
  if (!Array.isArray(rows)) return [];
  return ensureRowScanOrder(rows)
    .map((row, idx) => ({ row, idx }))
    .sort((a, b) => {
      const diff = (a.row.scanOrder as number) - (b.row.scanOrder as number);
      return diff !== 0 ? diff : a.idx - b.idx;
    })
    .map(({ row }) => row);
}

export function reverseShelfSetRows<T extends { scanOrder?: number }>(rows: T[]): T[] {
  if (!Array.isArray(rows)) return [];
  return [...rows].reverse().map((row, idx) => ({ ...row, scanOrder: idx }));
}
