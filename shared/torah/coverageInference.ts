import {
  escapeRegExpCanon,
  extractVolumeNumberIndex,
  getHebrewOrdinalWordsForNumber,
  hebrewGematriya,
  normalizeCanonInput,
  numberToHebrewGematriya,
  parseGlobalNumberRangeInput,
  parseHebrewOrdinalWord,
  torahSubSeriesRank,
} from "./gematriaAndCanon.ts";
import {
  formatHebrewNumeralWithPunctuation,
  inferDominantCoverageUnit,
  isCanonicalHebrewNumeralLetters,
  parseCoverageRangesDetailed,
  unitLabelHe,
  type CoverageUnit,
  type DetailedCoverageSegment,
} from "./coverageParsing.ts";

export function buildMissingVolumeLabel(index: number, sampleVolume?: string): string {
  const sample = String(sampleVolume || "").trim();
  if (/^\d+$/.test(sample)) return String(index);
  if (/^חלק\s+/.test(sample)) return `חלק ${formatHebrewNumeralWithPunctuation(index)}`;
  if (/^ספר\s+/.test(sample)) return `ספר ${formatHebrewNumeralWithPunctuation(index)}`;
  return `כרך ${formatHebrewNumeralWithPunctuation(index)}`;
}

export interface MissingVolumeSlot {
  key: string;
  setName: string;
  subSeries: string;
  slotType: "volume" | "global";
  kind?: "missing" | "anomaly";
  index: number;
  gapSize?: number;
  suggestedVolume: string;
  suggestedGlobalNumber: number | null;
  sourceBookBarcode?: string;
  sourceBookTitle?: string;
  anomalyMessage?: string;
  ignored: boolean;
}

export interface CoverageBookInput {
  barcode?: string;
  title?: string;
  set_name?: string;
  sub_series?: string;
  volume?: string;
  coverage_range?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
}

export interface CoverageVolumeSuggestion {
  barcode: string;
  title: string;
  setName: string;
  subSeries: string;
  coverageRange: string;
  unit: CoverageUnit;
  start: number;
  end: number;
  inferredIndex: number;
  suggestedVolume: string;
  startsAfterNaturalBeginning: boolean;
  startWarning?: string;
}

export type CoverageAnomalyKind =
  | "reversed_range"
  | "volume_order_inversion"
  | "significant_overlap"
  | "outlier_span"
  | "outlier_jump";

export interface CoverageAnomalyWarning {
  key: string;
  kind: CoverageAnomalyKind;
  barcode: string;
  title: string;
  setName: string;
  subSeries: string;
  coverageRange: string;
  volIndex: number | null;
  message: string;
  siblingHint?: string;
  ignored: boolean;
}

export function makeMissingVolumeIgnoreKey(
  setName: string,
  subSeries: string,
  slotType: "volume" | "global",
  index: number
): string {
  return `${setName.trim().toLowerCase()}::${subSeries.trim().toLowerCase()}::${slotType}::${index}`;
}

export function makeCoverageAnomalyIgnoreKey(
  setName: string,
  subSeries: string,
  anomalyKind: CoverageAnomalyKind,
  barcode: string,
  coverageRange: string
): string {
  const normCov = String(coverageRange || "").trim().toLowerCase().replace(/\s+/g, " ");
  return `cov_anomaly::${setName.trim().toLowerCase()}::${subSeries.trim().toLowerCase()}::${anomalyKind}::${barcode.trim()}::${normCov}`;
}

function getPrimaryDetailedSegment(
  coverageStr: string | undefined | null,
  dominantUnit: CoverageUnit
): DetailedCoverageSegment | null {
  const segs = parseCoverageRangesDetailed(coverageStr);
  if (segs.length === 0) return null;
  if (dominantUnit !== "any") {
    const exact = segs.find((s) => s.unit === dominantUnit);
    if (exact) return exact;
    const generic = segs.find((s) => s.unit === "any");
    if (generic) return { ...generic, unit: dominantUnit };
  }
  return segs[0];
}

function detectPrefixStyleForGroup(
  groupBooks: CoverageBookInput[],
  allSetBooks: CoverageBookInput[],
  subSeries: string
): string {
  const collectSample = (list: CoverageBookInput[]) => {
    for (const b of list) {
      const v = String(b.volume || "").trim();
      if (!v) continue;
      if (/^\d+$/.test(v) || /^חלק\s+/.test(v) || /^כרך\s+/.test(v) || /^ספר\s+/.test(v)) {
        return v;
      }
    }
    return "";
  };
  const fromGroup = collectSample(groupBooks);
  if (fromGroup) return fromGroup;
  const fromSet = collectSample(allSetBooks);
  if (fromSet) return fromSet;
  return subSeries ? "חלק א'" : "כרך א'";
}

function isNaturalCoverageStart(unit: CoverageUnit, startVal: number): boolean {
  if (unit === "daf") return startVal <= 2;
  return startVal <= 1;
}

export function inferVolumesFromCoverage(
  books: CoverageBookInput[],
  setName: string
): CoverageVolumeSuggestion[] {
  const cleanSet = String(setName || "").trim();
  if (!cleanSet || !Array.isArray(books) || books.length < 2) return [];

  const bySub = new Map<string, CoverageBookInput[]>();
  for (const b of books) {
    const sub = String(b.sub_series || "").trim();
    const arr = bySub.get(sub) || [];
    arr.push(b);
    bySub.set(sub, arr);
  }

  const suggestions: CoverageVolumeSuggestion[] = [];

  for (const [subSeries, groupBooks] of bySub.entries()) {
    const domUnit = inferDominantCoverageUnit(groupBooks.map((b) => String(b.coverage_range || "")));
    type RangeItem = {
      book: CoverageBookInput;
      seg: DetailedCoverageSegment;
      effectiveUnit: CoverageUnit;
      explicitIdx: number | null;
      rangeKey: string;
    };
    const items: RangeItem[] = [];
    for (const b of groupBooks) {
      const seg = getPrimaryDetailedSegment(b.coverage_range, domUnit);
      if (!seg || seg.isReversed) continue;
      const effUnit = seg.unit !== "any" ? seg.unit : domUnit;
      if (domUnit !== "any" && effUnit !== domUnit) continue;
      const explicitIdx = extractVolumeNumberIndex(b.volume, null);
      items.push({
        book: b,
        seg,
        effectiveUnit: effUnit,
        explicitIdx,
        rangeKey: `${seg.start}-${seg.end}`,
      });
    }

    const clusterMap = new Map<string, { start: number; end: number; unit: CoverageUnit; items: RangeItem[] }>();
    for (const it of items) {
      const existing = clusterMap.get(it.rangeKey);
      if (existing) {
        existing.items.push(it);
      } else {
        clusterMap.set(it.rangeKey, {
          start: it.seg.start,
          end: it.seg.end,
          unit: it.effectiveUnit,
          items: [it],
        });
      }
    }

    // Require at least 2 distinct coverage ranges in this sub-series/group
    if (clusterMap.size < 2) continue;

    const sortedClusters = Array.from(clusterMap.values()).sort((a, b) =>
      a.start !== b.start ? a.start - b.start : a.end - b.end
    );

    const sampleVolStyle = detectPrefixStyleForGroup(groupBooks, books, subSeries);
    const hasExplicitVol1 = groupBooks.some((b) => extractVolumeNumberIndex(b.volume, null) === 1);
    const firstCluster = sortedClusters[0];
    const startsAfterNaturalBeginning =
      !hasExplicitVol1 && !isNaturalCoverageStart(firstCluster.unit, firstCluster.start);
    const startWarning = startsAfterNaturalBeginning
      ? `הטווח הראשון מתחיל מ-${unitLabelHe(firstCluster.unit)} ${formatHebrewNumeralWithPunctuation(firstCluster.start)} — ייתכן שהכרך הראשון חסר`
      : undefined;

    let nextMinIndex = 1;
    for (const cluster of sortedClusters) {
      const explicitIndices = cluster.items
        .map((x) => x.explicitIdx)
        .filter((n): n is number => n != null && n > 0);
      let assignedIdx = nextMinIndex;
      if (explicitIndices.length > 0) {
        const anchor = Math.min(...explicitIndices);
        if (anchor >= nextMinIndex) {
          assignedIdx = anchor;
        }
      }
      nextMinIndex = Math.max(nextMinIndex, assignedIdx) + 1;

      for (const it of cluster.items) {
        const rawVol = String(it.book.volume || "").trim();
        const bc = String(it.book.barcode || "").trim();
        if (!rawVol && it.explicitIdx == null && bc) {
          suggestions.push({
            barcode: bc,
            title: String(it.book.title || "").trim(),
            setName: cleanSet,
            subSeries,
            coverageRange: String(it.book.coverage_range || "").trim(),
            unit: cluster.unit,
            start: cluster.start,
            end: cluster.end,
            inferredIndex: assignedIdx,
            suggestedVolume: buildMissingVolumeLabel(assignedIdx, sampleVolStyle),
            startsAfterNaturalBeginning,
            ...(startWarning ? { startWarning } : {}),
          });
        }
      }
    }
  }

  return suggestions;
}

function medianPositive(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function formatUnitValue(unit: CoverageUnit, val: number): string {
  const lbl = unit === "any" ? "" : `${unitLabelHe(unit)} `;
  return `${lbl}${formatHebrewNumeralWithPunctuation(val)}`.trim();
}

export function detectCoverageAnomaliesForSet(
  books: CoverageBookInput[],
  setName: string,
  ignoredKeys?: Set<string>
): CoverageAnomalyWarning[] {
  const cleanSet = String(setName || "").trim();
  if (!cleanSet || !Array.isArray(books) || books.length === 0) return [];

  const warnings: CoverageAnomalyWarning[] = [];
  const emittedKeys = new Set<string>();

  const pushWarning = (w: Omit<CoverageAnomalyWarning, "key" | "ignored">) => {
    const key = makeCoverageAnomalyIgnoreKey(cleanSet, w.subSeries, w.kind, w.barcode, w.coverageRange);
    if (emittedKeys.has(key)) return;
    emittedKeys.add(key);
    warnings.push({
      ...w,
      key,
      ignored: Boolean(ignoredKeys?.has(key)),
    });
  };

  const bySub = new Map<string, CoverageBookInput[]>();
  for (const b of books) {
    const sub = String(b.sub_series || "").trim();
    const arr = bySub.get(sub) || [];
    arr.push(b);
    bySub.set(sub, arr);
  }

  for (const [subSeries, groupBooks] of bySub.entries()) {
    const domUnit = inferDominantCoverageUnit(groupBooks.map((b) => String(b.coverage_range || "")));
    type ParsedEntry = {
      book: CoverageBookInput;
      barcode: string;
      title: string;
      coverageRange: string;
      seg: DetailedCoverageSegment;
      effectiveUnit: CoverageUnit;
      volIdx: number | null;
      span: number;
    };

    const parsedEntries: ParsedEntry[] = [];

    for (const b of groupBooks) {
      const bc = String(b.barcode || "").trim();
      const title = String(b.title || "").trim();
      const cov = String(b.coverage_range || "").trim();
      if (!cov) continue;
      const detailed = parseCoverageRangesDetailed(cov);
      if (detailed.length === 0) continue;

      const volIdx = extractVolumeNumberIndex(b.volume, null);
      const rev = detailed.find((s) => s.isReversed);
      if (rev) {
        pushWarning({
          kind: "reversed_range",
          barcode: bc,
          title,
          setName: cleanSet,
          subSeries,
          coverageRange: cov,
          volIndex: volIdx,
          message: `טווח הפוך בספר ${bc ? `#${bc}` : ""} (${title || subSeries || cleanSet}): "${rev.raw}" מתחיל מ-${formatHebrewNumeralWithPunctuation(rev.rawStart)} ומסתיים ב-${formatHebrewNumeralWithPunctuation(rev.rawEnd)}`,
        });
      }

      const primary = getPrimaryDetailedSegment(cov, domUnit);
      if (primary && !primary.isReversed) {
        const effUnit = primary.unit !== "any" ? primary.unit : domUnit;
        parsedEntries.push({
          book: b,
          barcode: bc,
          title,
          coverageRange: cov,
          seg: primary,
          effectiveUnit: effUnit,
          volIdx,
          span: primary.end - primary.start + 1,
        });
      }
    }

    const byUnit = new Map<CoverageUnit, ParsedEntry[]>();
    for (const e of parsedEntries) {
      const arr = byUnit.get(e.effectiveUnit) || [];
      arr.push(e);
      byUnit.set(e.effectiveUnit, arr);
    }

    for (const [unit, unitEntries] of byUnit.entries()) {
      if (unitEntries.length < 2) continue;

      // 1. Volume order inversion
      const withVol = unitEntries
        .filter((e) => e.volIdx != null && e.volIdx > 0)
        .sort((a, b) => (a.volIdx! !== b.volIdx! ? a.volIdx! - b.volIdx! : a.seg.start - b.seg.start));
      for (let i = 1; i < withVol.length; i++) {
        const prev = withVol[i - 1];
        const curr = withVol[i];
        if (curr.volIdx! > prev.volIdx! && curr.seg.start < prev.seg.start) {
          pushWarning({
            kind: "volume_order_inversion",
            barcode: curr.barcode,
            title: curr.title,
            setName: cleanSet,
            subSeries,
            coverageRange: curr.coverageRange,
            volIndex: curr.volIdx,
            message: `חוסר התאמה בין מספר החלק לטווח בספר ${curr.barcode ? `#${curr.barcode}` : ""}: חלק ${formatHebrewNumeralWithPunctuation(curr.volIdx!)} מתחיל ב-${formatUnitValue(unit, curr.seg.start)} לפני חלק ${formatHebrewNumeralWithPunctuation(prev.volIdx!)} שמתחיל ב-${formatUnitValue(unit, prev.seg.start)}`,
            siblingHint: `חלק ${formatHebrewNumeralWithPunctuation(prev.volIdx!)} (#${prev.barcode}): ${prev.coverageRange}`,
          });
        }
      }

      // 2. Significant overlap across distinct volumes (allowing 1-unit boundary overlap)
      const allSpans = unitEntries.map((e) => e.span);
      const groupMedSpan = medianPositive(allSpans);
      for (let i = 0; i < unitEntries.length; i++) {
        for (let j = i + 1; j < unitEntries.length; j++) {
          const a = unitEntries[i];
          const b = unitEntries[j];
          if (a.volIdx != null && b.volIdx != null && a.volIdx === b.volIdx) continue;
          if (a.seg.start === b.seg.start && a.seg.end === b.seg.end) continue;

          const overlap = Math.min(a.seg.end, b.seg.end) - Math.max(a.seg.start, b.seg.start) + 1;
          const minSpan = Math.min(a.span, b.span);
          const oneContainsOther =
            (a.seg.start <= b.seg.start && a.seg.end >= b.seg.end) ||
            (b.seg.start <= a.seg.start && b.seg.end >= a.seg.end);

          if (overlap >= 4 || (oneContainsOther && minSpan >= 3 && overlap >= 3)) {
            const diffA = Math.abs(a.span - groupMedSpan);
            const diffB = Math.abs(b.span - groupMedSpan);
            const suspect = diffA > diffB ? a : b;
            const other = suspect === a ? b : a;
            pushWarning({
              kind: "significant_overlap",
              barcode: suspect.barcode,
              title: suspect.title,
              setName: cleanSet,
              subSeries,
              coverageRange: suspect.coverageRange,
              volIndex: suspect.volIdx,
              message: `חשד לחפיפת טווח שגויה בספר ${suspect.barcode ? `#${suspect.barcode}` : ""} (${suspect.coverageRange}) מול כרך אחר (${other.barcode ? `#${other.barcode}: ` : ""}${other.coverageRange}) — חפיפה של ${overlap} יחידות`,
              siblingHint: `כרך מקביל (#${other.barcode}): ${other.coverageRange}`,
            });
          }
        }
      }

      // 3. Outlier span or implausible jump (requires >= 3 books so >= 2 reference siblings exist)
      if (unitEntries.length >= 3) {
        for (let i = 0; i < unitEntries.length; i++) {
          const cand = unitEntries[i];
          const otherSpans = unitEntries.filter((_, idx) => idx !== i).map((x) => x.span);
          const medOther = medianPositive(otherSpans);
          if (medOther >= 3 && cand.span >= Math.max(60, medOther * 3.5)) {
            pushWarning({
              kind: "outlier_span",
              barcode: cand.barcode,
              title: cand.title,
              setName: cleanSet,
              subSeries,
              coverageRange: cand.coverageRange,
              volIndex: cand.volIdx,
              message: `חשד לטעות הקלדה בטווח בספר ${cand.barcode ? `#${cand.barcode}` : ""} (${cand.coverageRange}) — אורך חריג של ${cand.span} יחידות לעומת ~ ${Math.round(medOther)} בכרכים המקבילים`,
            });
          }
        }

        if (withVol.length >= 3) {
          for (let i = 1; i < withVol.length; i++) {
            const prev = withVol[i - 1];
            const curr = withVol[i];
            if (curr.volIdx! === prev.volIdx! + 1 && curr.seg.start > prev.seg.end) {
              const otherSpans = withVol.filter((_, idx) => idx !== i).map((x) => x.span);
              const medOther = medianPositive(otherSpans);
              const gap = curr.seg.start - prev.seg.end;
              if (medOther >= 3 && gap > Math.max(60, medOther * 3)) {
                pushWarning({
                  kind: "outlier_jump",
                  barcode: curr.barcode,
                  title: curr.title,
                  setName: cleanSet,
                  subSeries,
                  coverageRange: curr.coverageRange,
                  volIndex: curr.volIdx,
                  message: `חשד לטעות הקלדה בתחילת הטווח בספר ${curr.barcode ? `#${curr.barcode}` : ""} (${curr.coverageRange}) — קפיצה של ${gap} יחידות אחרי סיום הכרך הקודם (${formatUnitValue(unit, prev.seg.end)})`,
                  siblingHint: `כרך קודם (#${prev.barcode}): ${prev.coverageRange}`,
                });
              }
            }
          }
        }
      }
    }
  }

  return warnings;
}

export function detectBookCoverageTypoWarnings(
  draftBook: CoverageBookInput,
  setBooks: CoverageBookInput[],
  ignoredKeys?: Set<string>
): CoverageAnomalyWarning[] {
  const cleanSet = String(draftBook.set_name || "").trim();
  const bc = String(draftBook.barcode || "").trim();
  const merged: CoverageBookInput[] = [];
  let replaced = false;
  for (const b of setBooks || []) {
    if (bc && String(b.barcode || "").trim() === bc) {
      merged.push(draftBook);
      replaced = true;
    } else {
      merged.push(b);
    }
  }
  if (!replaced) merged.push(draftBook);

  const effectiveSet = cleanSet || String(setBooks?.[0]?.set_name || "").trim() || "__single__";
  const all = detectCoverageAnomaliesForSet(merged, effectiveSet, ignoredKeys);
  const direct = all.filter((w) => !w.ignored && w.barcode === bc);

  const cov = String(draftBook.coverage_range || "").trim();
  if (!cov) return direct;
  const sub = String(draftBook.sub_series || "").trim();
  const sameSub = merged.filter((b) => String(b.sub_series || "").trim() === sub);
  const domUnit = inferDominantCoverageUnit(sameSub.map((b) => String(b.coverage_range || "")));
  const draftSeg = getPrimaryDetailedSegment(cov, domUnit);
  const draftVol = extractVolumeNumberIndex(draftBook.volume, null);
  if (draftSeg && !draftSeg.isReversed) {
    const draftUnit = draftSeg.unit !== "any" ? draftSeg.unit : domUnit;
    for (const sib of sameSub) {
      const sibBc = String(sib.barcode || "").trim();
      if (!sibBc || sibBc === bc) continue;
      const sibCov = String(sib.coverage_range || "").trim();
      const sibSeg = getPrimaryDetailedSegment(sibCov, domUnit);
      if (!sibSeg || sibSeg.isReversed) continue;
      const sibUnit = sibSeg.unit !== "any" ? sibSeg.unit : domUnit;
      if (sibUnit !== draftUnit) continue;
      const sibVol = extractVolumeNumberIndex(sib.volume, null);
      if (draftVol != null && sibVol != null && draftVol !== sibVol) {
        if (draftVol < sibVol && draftSeg.start > sibSeg.start) {
          const k = makeCoverageAnomalyIgnoreKey(effectiveSet, sub, "volume_order_inversion", bc, cov);
          if (!ignoredKeys?.has(k) && !direct.some((d) => d.key === k)) {
            direct.push({
              key: k,
              kind: "volume_order_inversion",
              barcode: bc,
              title: String(draftBook.title || "").trim(),
              setName: effectiveSet,
              subSeries: sub,
              coverageRange: cov,
              volIndex: draftVol,
              message: `חוסר התאמה בין מספר החלק לטווח: חלק ${formatHebrewNumeralWithPunctuation(draftVol)} מתחיל ב-${formatUnitValue(draftUnit, draftSeg.start)} אחרי חלק ${formatHebrewNumeralWithPunctuation(sibVol)} (#${sibBc}: ${sibCov})`,
              siblingHint: `חלק ${formatHebrewNumeralWithPunctuation(sibVol)} (#${sibBc}): ${sibCov}`,
              ignored: false,
            });
          }
        }
        const overlap = Math.min(draftSeg.end, sibSeg.end) - Math.max(draftSeg.start, sibSeg.start) + 1;
        const minSpan = Math.min(draftSeg.end - draftSeg.start + 1, sibSeg.end - sibSeg.start + 1);
        const oneContainsOther =
          (draftSeg.start <= sibSeg.start && draftSeg.end >= sibSeg.end) ||
          (sibSeg.start <= draftSeg.start && sibSeg.end >= draftSeg.end);
        if (overlap >= 4 || (oneContainsOther && minSpan >= 3 && overlap >= 3)) {
          const k = makeCoverageAnomalyIgnoreKey(effectiveSet, sub, "significant_overlap", bc, cov);
          if (!ignoredKeys?.has(k) && !direct.some((d) => d.key === k)) {
            direct.push({
              key: k,
              kind: "significant_overlap",
              barcode: bc,
              title: String(draftBook.title || "").trim(),
              setName: effectiveSet,
              subSeries: sub,
              coverageRange: cov,
              volIndex: draftVol,
              message: `חפיפה של ${overlap} יחידות מול כרך #${sibBc} (${sibCov})`,
              siblingHint: `כרך מקביל (#${sibBc}): ${sibCov}`,
              ignored: false,
            });
          }
        }
      }
    }
  }

  return direct;
}

export function computeMissingSetSlots(
  books: CoverageBookInput[],
  setName: string,
  ignoredKeys?: Set<string>
): MissingVolumeSlot[] {
  const cleanSet = String(setName || "").trim();
  if (!cleanSet || !Array.isArray(books) || books.length === 0) return [];

  const slots: MissingVolumeSlot[] = [];
  const seenKeys = new Set<string>();

  type BookEntry = (typeof books)[number];
  const bySub = new Map<string, BookEntry[]>();
  for (const b of books) {
    const sub = String(b.sub_series || "").trim();
    const arr = bySub.get(sub) || [];
    arr.push(b);
    bySub.set(sub, arr);
  }

  // Detect consecutive single-book sub-series across the set (e.g., Chumashim Bereshit..Devarim where volume is חלק א'..ה')
  const namedSubs = Array.from(bySub.entries()).filter(([s]) => s !== "");
  const singleSubCandidates = namedSubs.filter(([, list]) => {
    if (list.length !== 1) return false;
    const b = list[0];
    if (String(b.coverage_range || "").trim()) return false;
    const idx = extractVolumeNumberIndex(b.volume, null);
    return idx != null && idx > 0;
  });
  const distinctSingleSubIndices = new Set(
    singleSubCandidates
      .map(([, list]) => extractVolumeNumberIndex(list[0].volume, null))
      .filter((n): n is number => n != null && n > 0)
  );
  const consecutiveSingleBookSubSeriesNames = new Set<string>();
  const singleSubGlobalCandidates = new Map<number, BookEntry>();
  if (
    namedSubs.length >= 2 &&
    singleSubCandidates.length >= 2 &&
    distinctSingleSubIndices.size === singleSubCandidates.length
  ) {
    for (const [subName, list] of singleSubCandidates) {
      consecutiveSingleBookSubSeriesNames.add(subName);
      const idx = extractVolumeNumberIndex(list[0].volume, null)!;
      if (!singleSubGlobalCandidates.has(idx)) {
        singleSubGlobalCandidates.set(idx, list[0]);
      }
    }
  }

  // Helper to find gaps vs. >20 gap anomalies from sorted index->sourceBook entries
  const emitSequenceGapsAndAnomalies = (
    indexToBook: Map<number, BookEntry>,
    subSeries: string,
    slotType: "volume" | "global",
    sampleVol: string,
    hasGlobalInSet: boolean,
    maxAllowed: number
  ) => {
    const sortedEntries = Array.from(indexToBook.entries())
      .filter(([idx]) => idx > 0 && idx <= maxAllowed)
      .sort((a, b) => a[0] - b[0]);
    if (sortedEntries.length === 0) return;
    const maxIdx = sortedEntries[sortedEntries.length - 1][0];
    if (maxIdx < 2) return;

    let prev = 0;
    for (const [currIdx, srcBook] of sortedEntries) {
      const gap = currIdx - prev - 1;
      const srcBarcode = String(srcBook.barcode || "").trim() || undefined;
      const srcTitle = String(srcBook.title || "").trim() || undefined;
      if (gap > 20) {
        const aKey = makeMissingVolumeIgnoreKey(cleanSet, subSeries, slotType, currIdx);
        if (!seenKeys.has(aKey)) {
          seenKeys.add(aKey);
          slots.push({
            key: aKey,
            setName: cleanSet,
            subSeries,
            slotType,
            kind: "anomaly",
            index: currIdx,
            gapSize: gap,
            suggestedVolume: buildMissingVolumeLabel(currIdx, sampleVol),
            suggestedGlobalNumber: slotType === "global" ? currIdx : null,
            sourceBookBarcode: srcBarcode,
            sourceBookTitle: srcTitle,
            anomalyMessage: `טעות מספור אפשרית בספר ${srcBarcode ? `#${srcBarcode}` : ""}${srcTitle ? ` (${srcTitle})` : ""} — פער של ${gap} כרכים לפני כרך ${currIdx}`,
            ignored: Boolean(ignoredKeys?.has(aKey)),
          });
        }
      } else if (gap > 0) {
        for (let i = prev + 1; i < currIdx; i++) {
          if (slotType === "global") {
            const rootVolKey = makeMissingVolumeIgnoreKey(cleanSet, "", "volume", i);
            if (seenKeys.has(rootVolKey)) continue;
          }
          if (slotType === "volume" && subSeries === "" && globalIndexToBook.has(i)) {
            continue;
          }
          const key = makeMissingVolumeIgnoreKey(cleanSet, subSeries, slotType, i);
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          slots.push({
            key,
            setName: cleanSet,
            subSeries,
            slotType,
            kind: "missing",
            index: i,
            suggestedVolume:
              slotType === "global" && bySub.size > 1 ? "" : buildMissingVolumeLabel(i, sampleVol),
            suggestedGlobalNumber:
              slotType === "global" ? i : subSeries === "" && hasGlobalInSet ? i : null,
            sourceBookBarcode: srcBarcode,
            sourceBookTitle: srcTitle,
            ignored: Boolean(ignoredKeys?.has(key)),
          });
        }
      }
      prev = currIdx;
    }
  };

  // Track global numbers across the set (covering both single numbers and start..end ranges)
  const globalIndexToBook = new Map<number, BookEntry>();
  let explicitGlobalCount = 0;
  for (const b of books) {
    const gn = b.set_global_number != null ? Number(b.set_global_number) : 0;
    if (Number.isFinite(gn) && gn > 0) {
      explicitGlobalCount += 1;
      const start = Math.round(gn);
      const rawEnd = b.set_global_end != null ? Number(b.set_global_end) : 0;
      const end =
        Number.isFinite(rawEnd) && rawEnd > start && rawEnd - start <= 25
          ? Math.round(rawEnd)
          : start;
      for (let k = start; k <= end; k++) {
        if (!globalIndexToBook.has(k)) globalIndexToBook.set(k, b);
      }
    }
  }

  const inferredCoverageVols = inferVolumesFromCoverage(books, cleanSet);
  const inferredByBarcode = new Map<string, CoverageVolumeSuggestion>(
    inferredCoverageVols.map((s) => [s.barcode, s])
  );

  // 1. Per sub_series volume sequence gaps (skipping consecutive single-book sub-series)
  for (const [subSeries, list] of bySub.entries()) {
    if (subSeries && consecutiveSingleBookSubSeriesNames.has(subSeries)) {
      continue;
    }
    const volIndexToBook = new Map<number, BookEntry>();
    let sampleVol = "";
    for (const b of list) {
      const bc = String(b.barcode || "").trim();
      const inferred = bc ? inferredByBarcode.get(bc) : undefined;
      if (!sampleVol && String(b.volume || "").trim()) sampleVol = String(b.volume || "").trim();
      if (!sampleVol && inferred?.suggestedVolume) sampleVol = inferred.suggestedVolume;
      const volRange = parseGlobalNumberRangeInput(b.volume);
      if (volRange && volRange.end != null && volRange.end > volRange.start) {
        for (let k = volRange.start; k <= volRange.end; k++) {
          if (!volIndexToBook.has(k)) volIndexToBook.set(k, b);
        }
      } else {
        const idx = extractVolumeNumberIndex(b.volume, null) ?? inferred?.inferredIndex ?? null;
        if (idx != null && idx > 0) {
          const gnStart = b.set_global_number != null ? Math.round(Number(b.set_global_number)) : 0;
          const gnEnd = b.set_global_end != null ? Math.round(Number(b.set_global_end)) : 0;
          const end =
            !subSeries && gnStart === idx && Number.isFinite(gnEnd) && gnEnd > idx && gnEnd - idx <= 25
              ? gnEnd
              : idx;
          for (let k = idx; k <= end; k++) {
            if (!volIndexToBook.has(k)) volIndexToBook.set(k, b);
          }
        }
      }
    }
    if (volIndexToBook.size === 0) continue;
    emitSequenceGapsAndAnomalies(
      volIndexToBook,
      subSeries,
      "volume",
      sampleVol,
      explicitGlobalCount > 0,
      150
    );
  }

  // 1b. Coverage range typo / anomaly detection across sibling volumes
  const covAnomalies = detectCoverageAnomaliesForSet(books, cleanSet, ignoredKeys);
  for (const ca of covAnomalies) {
    if (seenKeys.has(ca.key)) continue;
    seenKeys.add(ca.key);
    slots.push({
      key: ca.key,
      setName: cleanSet,
      subSeries: ca.subSeries,
      slotType: "volume",
      kind: "anomaly",
      index: ca.volIndex || 0,
      suggestedVolume: "",
      suggestedGlobalNumber: null,
      sourceBookBarcode: ca.barcode || undefined,
      sourceBookTitle: ca.title || undefined,
      anomalyMessage: ca.message,
      ignored: ca.ignored,
    });
  }

  // 2. Overall set_global_number sequence gaps across the whole set
  // Only run when at least 50% of books in the set actually carry set_global_number (or consecutive single-book sub-series)
  const useGlobalThreshold = explicitGlobalCount >= Math.ceil(books.length * 0.5);
  const useSingleSubGlobal = consecutiveSingleBookSubSeriesNames.size >= 2 && namedSubs.length === consecutiveSingleBookSubSeriesNames.size;

  if (useGlobalThreshold || useSingleSubGlobal) {
    if (useSingleSubGlobal) {
      for (const [idx, b] of singleSubGlobalCandidates.entries()) {
        if (!globalIndexToBook.has(idx)) {
          globalIndexToBook.set(idx, b);
        }
      }
    }
    let sampleGlobalVol = "";
    for (const b of books) {
      if (!sampleGlobalVol && String(b.volume || "").trim()) sampleGlobalVol = String(b.volume || "").trim();
    }
    emitSequenceGapsAndAnomalies(
      globalIndexToBook,
      "",
      "global",
      sampleGlobalVol,
      true,
      200
    );
  }

  return slots;
}

function isSymbolicVolumeMarker(vol: string): boolean {
  return /(\*+|•+|★+|✦+|●+|◆+|▪+|◊+)/.test(vol);
}

function hasExplicitVolumeNumberSuffix(vol: string): boolean {
  if (extractVolumeNumberIndex(vol, null) != null) return true;
  const stripped = vol.replace(/^(חלק|כרך|ספר|מסכת|שער|פרק|מחברת|מהדורה|ח['"״׳]|כ['"״׳])\s*/i, "").trim();
  if (/(?:חלק|כרך|ספר|שער|פרק|מחברת)\s*([א-ת]{1,2}|\d+)['"״׳]?\s*$/.test(stripped)) return true;
  if (/\d$/.test(stripped.trimEnd())) return true;
  return false;
}

const UNIT_KEYWORD_PATTERN = "(?:חלק|כרך|ספר|שער|פרק|מחברת)";
const VOLUME_UNIT_PREFIX_TEST_RE = /^(?:חלק|כרך|ספר|שער|פרק|מחברת|מהדורה|ח["'״׳]|כ["'״׳])\s+/i;
const sepEndReCache = new Map<string, RegExp | null>();
const kwNormEndReCache = new Map<string, RegExp | null>();
const sepBareEndReCache = new Map<string, RegExp | null>();
const ordinalUnitEndReCache = new Map<number, RegExp | null>();
const numeralUnitEndReCache = new Map<number, RegExp | null>();

export function isVolumeAlreadyInTitle(title: string | undefined | null, volume: string | undefined | null): boolean {
  const rawTitle = String(title || "").trim().replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const rawVol = String(volume || "").trim().replace(/["״]/g, '"').replace(/['׳]/g, "'");
  if (!rawTitle || !rawVol) return false;
  const normTitle = normalizeCanonInput(rawTitle);
  const normVol = normalizeCanonInput(rawVol);
  if (!normTitle || !normVol) return false;
  if (normTitle === normVol) return true;

  // Bare ordinal words (without unit prefix) must never match standalone phrases like "בית שני", "ראשון לציון", or "תורה שלמה - שמיני"
  const isBareOrdinalVol = !VOLUME_UNIT_PREFIX_TEST_RE.test(rawVol) && parseHebrewOrdinalWord(normVol) != null;

  if (!isBareOrdinalVol) {
    let sepEndRe = sepEndReCache.get(rawVol);
    if (sepEndRe === undefined) {
      try {
        sepEndRe = new RegExp("(?:[\\-–—·/(]|^|(?:^|\\s)" + UNIT_KEYWORD_PATTERN + "\\s+)\\s*" + escapeRegExpCanon(rawVol) + "\\)?\\s*$");
      } catch {
        sepEndRe = null;
      }
      if (sepEndReCache.size >= 2048) sepEndReCache.clear();
      sepEndReCache.set(rawVol, sepEndRe);
    }
    if (sepEndRe && sepEndRe.test(rawTitle)) return true;
  }

  // Match keyword + quote-stripped numeral/ordinal token (e.g. "זרעים חלק ג" vs "ג׳", "חלק שני" vs "שני")
  let kwNormEndRe = kwNormEndReCache.get(normVol);
  if (kwNormEndRe === undefined) {
    try {
      kwNormEndRe = new RegExp("(?:^|[\\s\\-–—·/(])" + UNIT_KEYWORD_PATTERN + "\\s+" + escapeRegExpCanon(normVol) + "\\)?\\s*$");
    } catch {
      kwNormEndRe = null;
    }
    if (kwNormEndReCache.size >= 2048) kwNormEndReCache.clear();
    kwNormEndReCache.set(normVol, kwNormEndRe);
  }
  if (kwNormEndRe && kwNormEndRe.test(normTitle)) return true;

  // Cross-match equivalent numeric & Hebrew ordinal representations only when preceded by an explicit unit keyword
  // (e.g. "שו״ת יביע אומר חלק שני" matches "חלק ב׳"/"ב׳"/"2"; "שו״ת מנחת אשר חלק א׳" matches "חלק ראשון")
  const volIdx = extractVolumeNumberIndex(rawVol, null);
  if (volIdx != null && volIdx > 0) {
    if (volIdx <= 10) {
      let ordRe = ordinalUnitEndReCache.get(volIdx);
      if (ordRe === undefined) {
        const ordWords = getHebrewOrdinalWordsForNumber(volIdx);
        if (ordWords.length > 0) {
          try {
            ordRe = new RegExp(
              "(?:^|[\\s\\-–—·/(])" +
                UNIT_KEYWORD_PATTERN +
                "\\s+(?:" +
                ordWords.map((w) => escapeRegExpCanon(w)).join("|") +
                ")\\)?\\s*$"
            );
          } catch {
            ordRe = null;
          }
        } else {
          ordRe = null;
        }
        ordinalUnitEndReCache.set(volIdx, ordRe);
      }
      if (ordRe && ordRe.test(normTitle)) return true;
    }

    if (volIdx <= 200) {
      let numUnitRe = numeralUnitEndReCache.get(volIdx);
      if (numUnitRe === undefined) {
        const hebPlain = numberToHebrewGematriya(volIdx);
        const tokens = [String(volIdx), hebPlain].filter(Boolean).map((t) => escapeRegExpCanon(t));
        try {
          numUnitRe = new RegExp(
            "(?:^|[\\s\\-–—·/(])" +
              UNIT_KEYWORD_PATTERN +
              "\\s+(?:" +
              tokens.join("|") +
              ")\\)?\\s*$"
          );
        } catch {
          numUnitRe = null;
        }
        if (numeralUnitEndReCache.size >= 512) numeralUnitEndReCache.clear();
        numeralUnitEndReCache.set(volIdx, numUnitRe);
      }
      if (numUnitRe && numUnitRe.test(normTitle)) return true;
    }
  }

  if (isBareOrdinalVol) {
    return false;
  }

  // Match explicit punctuation separator followed by bare token + optional geresh/gershayim
  let sepBareEndRe = sepBareEndReCache.get(normVol);
  if (sepBareEndRe === undefined) {
    try {
      sepBareEndRe = new RegExp("[\\-–—·/(]\\s*" + escapeRegExpCanon(normVol) + "['\"]?\\)?\\s*$");
    } catch {
      sepBareEndRe = null;
    }
    if (sepBareEndReCache.size >= 2048) sepBareEndReCache.clear();
    sepBareEndReCache.set(normVol, sepBareEndRe);
  }
  if (sepBareEndRe && sepBareEndRe.test(rawTitle)) return true;

  // Match trailing punctuated Hebrew numeral at end of title even without dash or unit keyword
  // (e.g. "אבות לדור ב׳" vs "ב׳", "מסכת אבות ... מגן אבות א׳" vs "א׳", "ספר ... י״ב" vs "י״ב").
  // Requires explicit geresh (single letter) or gershayim (multi-letter) plus canonical numeral validation.
  if (volIdx != null && volIdx > 0 && volIdx <= 200) {
    const trailingPunctHebMatch = rawTitle.match(/(?:^|\s)([א-ת]'|[א-ת]{1,2}"[א-ת])\s*$/);
    if (trailingPunctHebMatch && trailingPunctHebMatch[1]) {
      const letters = trailingPunctHebMatch[1].replace(/['"]/g, "");
      if (isCanonicalHebrewNumeralLetters(letters) && hebrewGematriya(letters) === volIdx) {
        return true;
      }
    }
  }

  if (normVol.length <= 2) {
    return false;
  }
  return normTitle.endsWith(" " + normVol) || rawTitle.endsWith(rawVol);
}

interface SameSetMetaBook {
  sub_series?: string;
  volume?: string;
  coverage_range?: string;
  title?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
}

interface PrecomputedSetSubSeriesStats {
  count: number;
  distinctVolsSize: number;
  anyCov: boolean;
}

interface PrecomputedSetDisplayMeta {
  setHasNumberedVolumes: boolean;
  distinctSetVolIndicesCount: number;
  allSubsCount: number;
  bySubSeries: Map<string, PrecomputedSetSubSeriesStats>;
}

const setDisplayMetaCache = new WeakMap<
  readonly SameSetMetaBook[],
  { length: number; meta: PrecomputedSetDisplayMeta }
>();

const EMPTY_SET_DISPLAY_META: PrecomputedSetDisplayMeta = {
  setHasNumberedVolumes: false,
  distinctSetVolIndicesCount: 0,
  allSubsCount: 0,
  bySubSeries: new Map(),
};

function getPrecomputedSetDisplayMeta(setBooks: readonly SameSetMetaBook[]): PrecomputedSetDisplayMeta {
  if (setBooks.length === 0) return EMPTY_SET_DISPLAY_META;
  const cached = setDisplayMetaCache.get(setBooks);
  if (cached && cached.length === setBooks.length) {
    return cached.meta;
  }
  let numberedCount = 0;
  const distinctSetVolIndices = new Set<number>();
  let allSubsCount = 0;
  const subBuckets = new Map<string, { count: number; distinctVols: Set<string>; anyCov: boolean }>();

  for (let i = 0; i < setBooks.length; i++) {
    const b = setBooks[i];
    if (b.set_global_number != null && Number.isFinite(Number(b.set_global_number)) && Number(b.set_global_number) > 0) {
      numberedCount++;
    }
    const idx = extractVolumeNumberIndex(b.volume, null);
    if (idx != null && idx > 0) {
      distinctSetVolIndices.add(idx);
    }
    const bSub = String(b.sub_series || "").trim();
    if (bSub) {
      allSubsCount++;
      let bucket = subBuckets.get(bSub);
      if (!bucket) {
        bucket = { count: 0, distinctVols: new Set<string>(), anyCov: false };
        subBuckets.set(bSub, bucket);
      }
      bucket.count++;
      const bVol = String(b.volume || "").trim();
      if (bVol) bucket.distinctVols.add(bVol);
      if (!bucket.anyCov && String(b.coverage_range || "").trim()) {
        bucket.anyCov = true;
      }
    }
  }

  const bySubSeries = new Map<string, PrecomputedSetSubSeriesStats>();
  for (const [k, bucket] of subBuckets.entries()) {
    bySubSeries.set(k, {
      count: bucket.count,
      distinctVolsSize: bucket.distinctVols.size,
      anyCov: bucket.anyCov,
    });
  }

  const meta: PrecomputedSetDisplayMeta = {
    setHasNumberedVolumes: numberedCount >= 2,
    distinctSetVolIndicesCount: distinctSetVolIndices.size,
    allSubsCount,
    bySubSeries,
  };
  setDisplayMetaCache.set(setBooks, { length: setBooks.length, meta });
  return meta;
}

export function shouldSuppressSingleVolumeLabel(
  book: {
    set_name?: string;
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
    set_global_end?: number | null;
  },
  sameSetBooks?: Array<{
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
    set_global_end?: number | null;
  }>
): boolean {
  const vol = String(book.volume || "").trim();
  if (!vol) return false;

  const sub = String(book.sub_series || "").trim();
  const titleStr = String(book.title || "").trim();

  // Always suppress pure non-numeric tractate / Chumash / sub-series labels misplaced in volume
  // (e.g. volume="מסכת מכות" when sub_series/title already has "מסכת מכות", even if coverage_range exists)
  if (!isSymbolicVolumeMarker(vol) && !hasExplicitVolumeNumberSuffix(vol)) {
    const volWithoutPrefix = vol.replace(/^(?:כרך|חלק|ספר|מסכת|חומש)\s+/g, "").trim();
    if (torahSubSeriesRank(volWithoutPrefix) < 999999 || torahSubSeriesRank(vol) < 999999) {
      return true;
    }
    const normVol = normalizeCanonInput(vol);
    const normSub = normalizeCanonInput(sub);
    if (normVol && normSub && (normVol === normSub || normSub.startsWith(normVol) || normSub.endsWith(normVol))) {
      return true;
    }
    const normTitle = normalizeCanonInput(titleStr);
    if (normVol && normTitle && (normTitle === normVol || normTitle.endsWith(" " + normVol))) {
      return true;
    }
  }

  const cov = String(book.coverage_range || "").trim();
  if (cov) return false;

  const setBooks = Array.isArray(sameSetBooks) ? sameSetBooks : [];

  const hasExplicitNum = hasExplicitVolumeNumberSuffix(vol) || isSymbolicVolumeMarker(vol);
  const volNumIdx = extractVolumeNumberIndex(vol, null);
  // Explicit volume > 1 (e.g. ב', חלק ב', 2, **) is never a redundant default single-volume "א'" label
  if (hasExplicitNum && volNumIdx != null && volNumIdx > 1) {
    return false;
  }

  const globalNum = book.set_global_number != null && Number.isFinite(Number(book.set_global_number)) && Number(book.set_global_number) > 0
    ? Number(book.set_global_number)
    : null;
  const setMeta = getPrecomputedSetDisplayMeta(setBooks);
  const setHasNumberedVolumes = setMeta.setHasNumberedVolumes;

  if (sub) {
    const isCompoundSub = /[,/\-–—]/.test(sub);
    const isCanonicalSingleUnitSub = torahSubSeriesRank(sub) < 999999;
    if (
      hasExplicitNum &&
      (!isCanonicalSingleUnitSub ||
        isCompoundSub ||
        (globalNum != null && (setHasNumberedVolumes || (volNumIdx != null && globalNum !== volNumIdx))) ||
        setMeta.distinctSetVolIndicesCount >= 2)
    ) {
      return false;
    }
    const subStats = setMeta.bySubSeries.get(sub);
    if (!subStats || subStats.count <= 1) return true;
    if (subStats.distinctVolsSize <= 1 && !subStats.anyCov) return true;
    return false;
  }

  // When sub_series is empty, check if volume is just a tractate / Chumash name without distinct numerals
  if (/^[א-ת]/.test(vol.trimStart()) && !hasExplicitNum) {
    const volWithoutPrefix = vol.replace(/^(?:כרך|חלק|ספר|מסכת|חומש)\s+/g, "").trim();
    if (torahSubSeriesRank(volWithoutPrefix) < 999999 || torahSubSeriesRank(vol) < 999999) {
      return true;
    }
  }

  if (setBooks.length > 0) {
    if (hasExplicitNum && ((globalNum != null && setHasNumberedVolumes) || setMeta.distinctSetVolIndicesCount >= 2)) {
      return false;
    }
    if (setMeta.allSubsCount >= 2 && !hasExplicitNum) {
      return true;
    }
  }

  return false;
}

export interface TitleTemplateDerivationParams {
  setName: string;
  subSeries?: string;
  volume?: string;
  coverageRange?: string;
  sampleBooks?: Array<{
    title?: string;
    set_name?: string;
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
  }>;
}

export function deriveTitleFromSetTemplate(params: TitleTemplateDerivationParams): string {
  const cleanSet = String(params.setName || "").trim();
  const cleanSub = String(params.subSeries || "").trim();
  let cleanVol = String(params.volume || "").trim();
  const cleanCov = String(params.coverageRange || "").trim();
  const samples = Array.isArray(params.sampleBooks) ? params.sampleBooks : [];

  if (!cleanSet) {
    if (cleanSub && cleanVol) return `${cleanSub} · ${cleanVol}`;
    return cleanSub || cleanVol || "";
  }

  if (cleanVol && shouldSuppressSingleVolumeLabel(
    { set_name: cleanSet, sub_series: cleanSub, volume: cleanVol, coverage_range: cleanCov },
    samples
  )) {
    cleanVol = "";
  }

  // Check if existing sample books in the set omit volume from their title (e.g. "Set - מסכת ברכות")
  if (cleanSub && cleanVol && samples.length > 0) {
    const samplesWithSubAndVol = samples.filter(
      (s) =>
        String(s.title || "").trim().length > 0 &&
        String(s.sub_series || "").trim().length > 0 &&
        String(s.volume || "").trim().length > 0
    );
    const samplesIncludingVolInTitle = samplesWithSubAndVol.filter((s) => {
      const st = String(s.title || "").trim();
      const sv = String(s.volume || "").trim();
      if (st.includes(sv)) return true;
      const stripped = sv.replace(/^(?:כרך|חלק|ספר)\s+/g, "").trim();
      return Boolean(
        stripped &&
          (st.endsWith(` ${stripped}`) ||
            st.endsWith(`-${stripped}`) ||
            st.includes(`(${stripped})`) ||
            st.includes(`(${sv})`))
      );
    });
    const anySampleEndsWithSub = samples.some((s) => {
      const st = String(s.title || "").trim();
      const ss = String(s.sub_series || "").trim();
      return Boolean(st && ss && st.endsWith(ss));
    });
    const anySampleHasVolInTitle = samples.some((s) => {
      const st = String(s.title || "").trim();
      const sv = String(s.volume || "").trim();
      if (!st || !sv) return false;
      if (st.includes(sv)) return true;
      const stripped = sv.replace(/^(?:כרך|חלק|ספר)\s+/g, "").trim();
      return Boolean(
        stripped &&
          (st.endsWith(` ${stripped}`) || st.endsWith(`-${stripped}`) || st.includes(`(${stripped})`))
      );
    });
    if (
      (samplesWithSubAndVol.length > 0 && samplesIncludingVolInTitle.length === 0) ||
      (anySampleEndsWithSub && !anySampleHasVolInTitle)
    ) {
      cleanVol = "";
    }
  }

  // Keep clean field separation: when cleanSet is given and sub_series / volume live in their own columns,
  // avoid gluing sub_series or volume back into title so the UI and DB stay free of duplication.
  return cleanSet;
}
