import type { BookRow, VolumeNotationRule } from "../types.ts";
import {
  compareHebrewStrings,
  hebrewGematriya,
  numberToHebrewGematriya,
  formatHebrewGlobalNumber,
  formatHebrewGlobalRange,
  parseGlobalNumberInput,
  parseGlobalNumberRangeInput,
  normalizeGlobalNumberRange,
  type GlobalNumberRange,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  torahSubSeriesRank,
  compareSetBooks,
  compareSetBooksByVolume,
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  parseVolumeNotationRules,
  normalizeCoverageRange,
  inferDominantCoverageUnit,
  extractVolumeNumberIndex,
  buildMissingVolumeLabel,
  makeMissingVolumeIgnoreKey,
  computeMissingSetSlots,
  shouldSuppressSingleVolumeLabel,
  isVolumeAlreadyInTitle,
  isSubSeriesAlreadyInTitle,
  formatHebrewNumeralWithPunctuation,
  inferVolumesFromCoverage,
  detectCoverageAnomaliesForSet,
  detectBookCoverageTypoWarnings,
  makeCoverageAnomalyIgnoreKey,
  type CoverageVolumeSuggestion,
  type CoverageAnomalyWarning,
  type MissingVolumeSlot,
  deriveTitleFromSetTemplate,
  DISPLAY_FIELD_OPTIONS,
  GLOBAL_NUMBER_FORMAT_OPTIONS,
  DEFAULT_DISPLAY_LAYOUT_RULE,
  DEFAULT_BOOK_DISPLAY_LAYOUT,
  sanitizeGlobalNumberFormat,
  normalizeSetOverrideKey,
  sanitizeBookDisplayLayoutConfig,
  findSetDisplayOverride,
  formatSetGlobalNumberLabel,
  formatDisplayFieldValue,
  isSetGlobalNumberRedundantInAutoDisplay,
  formatBookDisplayParts,
  type GlobalNumberDisplayFormat,
  type DisplayFieldKey,
  type DisplayFieldOption,
  type DisplayLayoutRule,
  type SetDisplayOverrideRule,
  type BookDisplayLayoutConfig,
  type DisplayFormatBookInput,
  type FormattedBookDisplayParts,
  type TitleTemplateDerivationParams,
  type CoverageUnit,
  cleanRabbinicTitles,
  normalizeAuthorFilterKey,
  normalizeAuthorsList,
  parseAuthorsJson,
  serializeAuthorsJson,
  joinAuthorsDisplay,
  resolveBookAuthors,
  isMultiAuthorBook,
  normalizeTitlesList,
  parseTitlesJson,
  serializeTitlesJson,
  joinTitlesDisplay,
  resolveBookTitles,
  isMultiTitleBook,
  formatExtraTitlesDisplay,
  normalizeCategoriesList,
  parseCategoriesJson,
  serializeCategoriesJson,
  joinCategoriesDisplay,
  resolveBookCategories,
  isMultiCategoryBook,
  hasAuthorHonorificOrGenericPrefix,
  hasAuthorHonorificSuffix,
  pickPreferredUnifiedAuthorLabel,
  extractPartOrVolumeIndex,
  stripOverlappingVolumeFromTitle,
  detectRedundantTitleOverlap,
  dedupeRedundantTitles,
  parseSideWallMode,
  getSideWallFactor,
  getCabinetWallSidesGeometry,
  type SideWallMode,
  type WallCardinalEdge,
  computeCabinetCapacityMetrics,
  parseShelfWidthsJson,
  serializeShelfWidthsJson,
  getEffectiveShelfWidthCm,
  computeShelfLoadMetrics,
  buildIdenticalCopyKey,
  computeStandingRowCalibration,
  type CabinetCapacityDefaults,
  type CabinetCapacityInput,
  type CabinetCapacityMetrics,
  type ThicknessSource,
  type PlacementOrientation,
  type ShelfWidthsMap,
  type ShelfLoadMetrics,
  type CalibrationBookInput,
  type CalibrationBookAllocation,
  type StandingRowCalibrationResult,
  isVolumeRedundantWithGlobalRange,
  findSuspiciousCharsInText,
  detectSuspiciousCharsInBook,
  type SuspiciousCharFieldKey,
  type SuspiciousCharDetail,
  type SuspiciousFieldFinding,
  type BookSuspiciousCharWarning,
  type SuspiciousCharBookInput,
} from "../../../shared/torah/volumeAndCoverage.ts";

export {
  hebrewGematriya,
  numberToHebrewGematriya,
  formatHebrewGlobalNumber,
  formatHebrewGlobalRange,
  parseGlobalNumberInput,
  parseGlobalNumberRangeInput,
  normalizeGlobalNumberRange,
  type GlobalNumberRange,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  torahSubSeriesRank,
  compareSetBooks,
  compareSetBooksByVolume,
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  parseVolumeNotationRules,
  normalizeCoverageRange,
  inferDominantCoverageUnit,
  extractVolumeNumberIndex,
  buildMissingVolumeLabel,
  makeMissingVolumeIgnoreKey,
  makeCoverageAnomalyIgnoreKey,
  computeMissingSetSlots,
  inferVolumesFromCoverage,
  detectCoverageAnomaliesForSet,
  detectBookCoverageTypoWarnings,
  shouldSuppressSingleVolumeLabel,
  isVolumeAlreadyInTitle,
  isSubSeriesAlreadyInTitle,
  formatHebrewNumeralWithPunctuation,
  deriveTitleFromSetTemplate,
  DISPLAY_FIELD_OPTIONS,
  GLOBAL_NUMBER_FORMAT_OPTIONS,
  DEFAULT_DISPLAY_LAYOUT_RULE,
  DEFAULT_BOOK_DISPLAY_LAYOUT,
  sanitizeGlobalNumberFormat,
  normalizeSetOverrideKey,
  sanitizeBookDisplayLayoutConfig,
  findSetDisplayOverride,
  formatSetGlobalNumberLabel,
  formatDisplayFieldValue,
  isSetGlobalNumberRedundantInAutoDisplay,
  formatBookDisplayParts,
  type GlobalNumberDisplayFormat,
  type DisplayFieldKey,
  type DisplayFieldOption,
  type DisplayLayoutRule,
  type SetDisplayOverrideRule,
  type BookDisplayLayoutConfig,
  type DisplayFormatBookInput,
  type FormattedBookDisplayParts,
  type TitleTemplateDerivationParams,
  type MissingVolumeSlot,
  type CoverageVolumeSuggestion,
  type CoverageAnomalyWarning,
  type CoverageUnit,
  cleanRabbinicTitles,
  normalizeAuthorFilterKey,
  normalizeAuthorsList,
  parseAuthorsJson,
  serializeAuthorsJson,
  joinAuthorsDisplay,
  resolveBookAuthors,
  isMultiAuthorBook,
  normalizeTitlesList,
  parseTitlesJson,
  serializeTitlesJson,
  joinTitlesDisplay,
  resolveBookTitles,
  isMultiTitleBook,
  formatExtraTitlesDisplay,
  normalizeCategoriesList,
  parseCategoriesJson,
  serializeCategoriesJson,
  joinCategoriesDisplay,
  resolveBookCategories,
  isMultiCategoryBook,
  hasAuthorHonorificOrGenericPrefix,
  hasAuthorHonorificSuffix,
  pickPreferredUnifiedAuthorLabel,
  extractPartOrVolumeIndex,
  stripOverlappingVolumeFromTitle,
  detectRedundantTitleOverlap,
  dedupeRedundantTitles,
  parseSideWallMode,
  getSideWallFactor,
  getCabinetWallSidesGeometry,
  type SideWallMode,
  type WallCardinalEdge,
  computeCabinetCapacityMetrics,
  parseShelfWidthsJson,
  serializeShelfWidthsJson,
  getEffectiveShelfWidthCm,
  computeShelfLoadMetrics,
  buildIdenticalCopyKey,
  computeStandingRowCalibration,
  type CabinetCapacityDefaults,
  type CabinetCapacityInput,
  type CabinetCapacityMetrics,
  type ThicknessSource,
  type PlacementOrientation,
  type ShelfWidthsMap,
  type ShelfLoadMetrics,
  type CalibrationBookInput,
  type CalibrationBookAllocation,
  type StandingRowCalibrationResult,
  isVolumeRedundantWithGlobalRange,
  findSuspiciousCharsInText,
  detectSuspiciousCharsInBook,
  type SuspiciousCharFieldKey,
  type SuspiciousCharDetail,
  type SuspiciousFieldFinding,
  type BookSuspiciousCharWarning,
  type SuspiciousCharBookInput,
};

export function compareCatalogBooks(
  a: BookRow,
  b: BookRow,
  customRules?: VolumeNotationRule[]
): number {
  const sa = String(a.set_name || "").trim();
  const sb = String(b.set_name || "").trim();
  const groupA = sa || String(a.title || "").trim();
  const groupB = sb || String(b.title || "").trim();
  const grpCmp = compareHebrewStrings(groupA, groupB);
  if (grpCmp !== 0) return grpCmp;
  return compareSetBooks(a, b, customRules);
}

export function suggestNextVolume(currentVolume: string): string {
  const s = currentVolume.trim();
  if (!s) return "";
  let numEnd = s.length;
  while (numEnd > 0 && (s[numEnd - 1] < "0" || s[numEnd - 1] > "9")) numEnd--;
  if (numEnd > 0) {
    let numStart = numEnd;
    while (numStart > 0 && s[numStart - 1] >= "0" && s[numStart - 1] <= "9") numStart--;
    const nextNum = Number.parseInt(s.slice(numStart, numEnd), 10) + 1;
    return `${s.slice(0, numStart)}${nextNum}${s.slice(numEnd)}`;
  }
  const prefixMatch = s.match(/^(חלק\s+|כרך\s+|ספר\s+|ח['"״׳]\s*|כ['"״׳]\s*)?([א-ת]+)(['"״׳]?)$/);
  if (prefixMatch) {
    const prefix = prefixMatch[1] || "";
    const letters = prefixMatch[2];
    const gershayim = prefixMatch[3] || "";
    const gVal = hebrewGematriya(letters);
    if (gVal > 0 && gVal < 400) {
      const nextHeb = numberToHebrewGematriya(gVal + 1);
      const sep = gershayim && nextHeb.length === 1 ? gershayim : "";
      return `${prefix}${nextHeb}${sep}`;
    }
  }
  return "";
}

export interface SetVolumeGroup {
  groupKey: string;
  volumeLabel: string;
  rawVolume: string;
  hasExplicitVolume: boolean;
  subSeriesLabel: string;
  minGlobalNumber: number | null;
  minGlobalEnd: number | null;
  globalRangeLabel: string;
  coverageSummary: string;
  books: BookRow[];
  totalCopies: number;
  availableCount: number;
  borrowedCount: number;
  otherCount: number;
  locationSummary: string;
}

export interface SetSubSeriesSection {
  subSeriesLabel: string;
  volumes: SetVolumeGroup[];
  totalBooks: number;
}

export function groupSetVolumes(
  books: BookRow[],
  customRules?: VolumeNotationRule[]
): SetVolumeGroup[] {
  const map = new Map<string, BookRow[]>();
  for (const b of books) {
    const sub = String(b.sub_series || "").trim();
    const suppress = shouldSuppressSingleVolumeLabel(b, books);
    const rawVol = String(b.volume || "").trim();
    const volKey = suppress ? "__single__" : rawVol;
    const gRange = normalizeGlobalNumberRange(b.set_global_number, b.set_global_end);
    const gnStartKey = gRange ? String(gRange.start) : "";
    const gnEndKey = gRange?.end != null ? String(gRange.end) : "";
    const key = `${sub}\u0001${volKey}\u0001${gnStartKey}\u0001${gnEndKey}`;
    const arr = map.get(key) || [];
    arr.push(b);
    map.set(key, arr);
  }

  const groups: SetVolumeGroup[] = [];
  for (const [groupKey, list] of map.entries()) {
    const sortedList = [...list].sort((a, b) => compareSetBooks(a, b, customRules));
    const rep = sortedList[0];
    const suppress = shouldSuppressSingleVolumeLabel(rep, books);
    const rawVolume = suppress ? "" : String(rep.volume || "").trim();
    const hasExplicitVolume = Boolean(rawVolume);
    const subSeriesLabel = String(rep.sub_series || "").trim();
    const globalRanges = sortedList
      .map((x) => normalizeGlobalNumberRange(x.set_global_number, x.set_global_end))
      .filter((r): r is GlobalNumberRange => r != null);
    globalRanges.sort((a, b) => a.start - b.start || (a.end ?? a.start) - (b.end ?? b.start));
    const firstRange = globalRanges[0] ?? null;
    const minGlobalNumber = firstRange ? firstRange.start : null;
    const minGlobalEnd = firstRange ? firstRange.end : null;
    const globalRangeLabel = formatHebrewGlobalRange(minGlobalNumber, minGlobalEnd);
    const volumeLabel = suppress
      ? (subSeriesLabel || (globalRangeLabel ? `כרך ${globalRangeLabel}` : String(rep.title || "").trim() || "ספר יחיד"))
      : (rawVolume || (globalRangeLabel ? `כרך ${globalRangeLabel}` : "ללא ציון כרך"));
    const covs = Array.from(new Set(sortedList.map((x) => String(x.coverage_range || "").trim()).filter(Boolean)));
    const availableCount = sortedList.filter((x) => x.status === "available").length;
    const borrowedCount = sortedList.filter((x) => x.status === "borrowed").length;
    const otherCount = sortedList.length - availableCount - borrowedCount;
    const locs = Array.from(
      new Set(
        sortedList
          .filter((x) => x.cabinet_code)
          .map((x) => `ארון ${x.cabinet_code}${x.shelf_number ? ` מדף ${x.shelf_number}` : ""}`)
      )
    );
    groups.push({
      groupKey,
      volumeLabel,
      rawVolume,
      hasExplicitVolume,
      subSeriesLabel,
      minGlobalNumber,
      minGlobalEnd,
      globalRangeLabel,
      coverageSummary: covs.join(" · "),
      books: sortedList,
      totalCopies: sortedList.length,
      availableCount,
      borrowedCount,
      otherCount,
      locationSummary: locs.length > 0 ? locs.join(" / ") : "לא שויך",
    });
  }

  groups.sort((a, b) =>
    compareSetBooks(
      {
        volume: a.rawVolume,
        sub_series: a.subSeriesLabel,
        set_global_number: a.minGlobalNumber,
        set_global_end: a.minGlobalEnd,
        title: a.books[0]?.title,
        barcode: a.books[0]?.barcode,
      },
      {
        volume: b.rawVolume,
        sub_series: b.subSeriesLabel,
        set_global_number: b.minGlobalNumber,
        set_global_end: b.minGlobalEnd,
        title: b.books[0]?.title,
        barcode: b.books[0]?.barcode,
      },
      customRules
    )
  );
  return groups;
}

export function groupSetBySubSeries(
  books: BookRow[],
  customRules?: VolumeNotationRule[]
): SetSubSeriesSection[] {
  const volumes = groupSetVolumes(books, customRules);
  const bySub = new Map<string, SetVolumeGroup[]>();
  for (const v of volumes) {
    const key = v.subSeriesLabel || "";
    const arr = bySub.get(key) || [];
    arr.push(v);
    bySub.set(key, arr);
  }
  const sections: SetSubSeriesSection[] = [];
  for (const [subSeriesLabel, vols] of bySub.entries()) {
    const totalBooks = vols.reduce((acc, g) => acc + g.totalCopies, 0);
    sections.push({ subSeriesLabel, volumes: vols, totalBooks });
  }
  const getSectionMinGlobal = (sec: SetSubSeriesSection): { start: number | null; end: number | null } => {
    let best: { start: number; end: number | null } | null = null;
    for (const v of sec.volumes) {
      if (v.minGlobalNumber == null || v.minGlobalNumber <= 0) continue;
      if (
        !best ||
        v.minGlobalNumber < best.start ||
        (v.minGlobalNumber === best.start && (v.minGlobalEnd ?? v.minGlobalNumber) < (best.end ?? best.start))
      ) {
        best = { start: v.minGlobalNumber, end: v.minGlobalEnd };
      }
    }
    return best ?? { start: null, end: null };
  };
  const refineSederRank = (label: string, firstVol?: string) => {
    const r = label ? torahSubSeriesRank(label) : 999999;
    if (r >= 10000 && r <= 20000 && r % 2000 === 0 && firstVol) {
      const vr = torahSubSeriesRank(firstVol);
      if (vr < 999999) return vr;
    }
    return r;
  };
  sections.sort((a, b) => {
    const ga = getSectionMinGlobal(a);
    const gb = getSectionMinGlobal(b);
    if (ga.start != null && gb.start != null) {
      if (ga.start !== gb.start) return ga.start - gb.start;
      const ea = ga.end ?? ga.start;
      const eb = gb.end ?? gb.start;
      if (ea !== eb) return ea - eb;
    } else if (ga.start != null && gb.start == null) {
      return -1;
    } else if (ga.start == null && gb.start != null) {
      return 1;
    }
    const ra = refineSederRank(a.subSeriesLabel, a.volumes[0]?.rawVolume || a.volumes[0]?.volumeLabel);
    const rb = refineSederRank(b.subSeriesLabel, b.volumes[0]?.rawVolume || b.volumes[0]?.volumeLabel);
    if (ra !== rb) return ra - rb;
    if (!a.subSeriesLabel && b.subSeriesLabel) return 1;
    if (a.subSeriesLabel && !b.subSeriesLabel) return -1;
    const subVolCmp = torahNaturalVolumeRank(a.subSeriesLabel, customRules) - torahNaturalVolumeRank(b.subSeriesLabel, customRules);
    if (subVolCmp !== 0) return subVolCmp;
    return compareHebrewStrings(a.subSeriesLabel, b.subSeriesLabel);
  });
  return sections;
}
