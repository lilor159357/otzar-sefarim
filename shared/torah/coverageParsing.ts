import {
  collapseDashesWithSpaces,
  GEMATRIYA_MAP,
  hebrewGematriya,
  numberToHebrewGematriya,
} from "./gematriaAndCanon.ts";

export type CoverageUnit = "siman" | "daf" | "perek" | "amud" | "kerech" | "any";

export interface ParsedCoverageSegment {
  unit: CoverageUnit;
  start: number;
  end: number;
  raw: string;
}

export interface CoverageQueryTarget {
  unit: CoverageUnit;
  value: number;
  displayToken: string;
  explicit: boolean;
  tokenStartIdx: number;
  tokenCount: number;
}

export interface CoverageMatchResult {
  matched: boolean;
  explicit: boolean;
  unit: CoverageUnit;
  value: number;
  hint: string;
}

const COMMON_NON_NUMERAL_HEBREW_WORDS = new Set<string>([
  "עד",
  "של",
  "על",
  "עם",
  "שם",
  "רב",
  "נח",
  "יד",
  "לב",
  "כל",
  "רם",
  "קץ",
  "תו",
  "צם",
  "טב",
]);

export function isCanonicalHebrewNumeralLetters(rawLetters: string): boolean {
  const letters = String(rawLetters || "").replace(/["'״׳\s]/g, "").trim();
  if (!letters) return false;
  if (letters.length === 1) {
    return Boolean(GEMATRIYA_MAP[letters]) && !/[ךםןףץ]/.test(letters);
  }
  return /^(?:תתק|תת|תש|תר|תק|ת|ש|ר|ק)?(?:[יכלמנסעפצ][אבגדהוזחט]?|[ךםןףץ]|[אבגדהוזחט]|טו|טז)$/.test(letters);
}

export function parseHebrewOrArabicNumber(
  raw: string,
  options?: { hasNumericContext?: boolean; afterExplicitUnit?: boolean }
): number {
  const cleaned = String(raw || "")
    .replace(/[()\[\],.;:]/g, "")
    .trim();
  if (!cleaned) return 0;
  if (/^\d+$/.test(cleaned)) {
    const n = Number.parseInt(cleaned, 10);
    return n > 0 && n <= 20000 ? n : 0;
  }
  const hasGereshOrGershayim = /["'״׳]/.test(cleaned);
  const letters = cleaned.replace(/["'״׳\s]/g, "");
  if (!isCanonicalHebrewNumeralLetters(letters)) return 0;
  if (letters.length >= 2) {
    if (COMMON_NON_NUMERAL_HEBREW_WORDS.has(letters) && !hasGereshOrGershayim && !options?.afterExplicitUnit) {
      return 0;
    }
    if (!hasGereshOrGershayim && !options?.hasNumericContext) {
      return 0;
    }
  }
  const g = hebrewGematriya(letters);
  return g > 0 && g <= 2000 ? g : 0;
}

function detectUnitFromText(segment: string, fallback: CoverageUnit = "any"): CoverageUnit {
  const s = segment.trim();
  if (/(?:^|[\s·,;/(])(כרכים|כרך)(?=\s|$|[א-ת0-9"'״׳])/.test(s)) return "kerech";
  if (/(?:^|[\s·,;/(])(סימנים|סימן|סי['׳"״])(?=\s|$|[א-ת0-9"'״׳])/.test(s)) return "siman";
  if (/(?:^|[\s·,;/(])(דפים|דף)(?=\s|$|[א-ת0-9"'״׳])/.test(s) || /(?:^|[\s·,;/(])ד['׳](?=\s+[א-ת0-9])/.test(s)) return "daf";
  if (/(?:^|[\s·,;/(])(פרקים|פרק)(?=\s|$|[א-ת0-9"'״׳])/.test(s) || /(?:^|[\s·,;/(])פ['׳](?=\s+[א-ת0-9])/.test(s)) return "perek";
  if (/(?:^|[\s·,;/(])(עמודים|עמוד|עמ['׳])(?=\s|$|[א-ת0-9"'״׳])/.test(s)) return "amud";
  return fallback;
}

export interface DetailedCoverageSegment extends ParsedCoverageSegment {
  rawStart: number;
  rawEnd: number;
  isReversed: boolean;
  hasExplicitOtherPrefix?: boolean;
}

export function parseCoverageRangesDetailed(coverageStr: string | undefined | null): DetailedCoverageSegment[] {
  const raw = String(coverageStr || "").trim();
  if (!raw) return [];
  const parts = raw.split(/[,;/|·\u00B7]+/).map((p) => p.trim()).filter(Boolean);
  const out: DetailedCoverageSegment[] = [];
  let lastUnit: CoverageUnit = "any";

  for (const part of parts) {
    const unit = detectUnitFromText(part, lastUnit);
    if (unit !== "any") lastUnit = unit;
    const stripped = part
      .replace(/(סימנים|סימן|סי['׳"״]|דפים|דף|פרקים|פרק|עמודים|עמוד|עמ['׳]|כרכים|כרך)/g, " ")
      .replace(/\s+/g, " ")
      .replace(/ עד /g, "-")
      .trim();

    const rangeRegex = /([א-ת"'״׳]{1,6}|\d{1,5})\s*[\-–—]+\s*([א-ת"'״׳]{1,6}|\d{1,5})/g;
    let matchedAnyRange = false;
    let m: RegExpExecArray | null;
    const leftoverWithoutNums = stripped
      .replace(rangeRegex, " ")
      .replace(/[0-9"'״׳\-–—.,()\[\]]+/g, " ")
      .trim();
    const hasExplicitOtherPrefix = unit === "any" && /[א-ת]{2,}/.test(leftoverWithoutNums);
    rangeRegex.lastIndex = 0;
    while ((m = rangeRegex.exec(stripped)) !== null) {
      const a = parseHebrewOrArabicNumber(m[1], { hasNumericContext: true, afterExplicitUnit: unit !== "any" });
      const b = parseHebrewOrArabicNumber(m[2], { hasNumericContext: true, afterExplicitUnit: unit !== "any" });
      if (a > 0 && b > 0) {
        out.push({
          unit,
          start: Math.min(a, b),
          end: Math.max(a, b),
          rawStart: a,
          rawEnd: b,
          isReversed: a > b,
          hasExplicitOtherPrefix,
          raw: part,
        });
        matchedAnyRange = true;
      }
    }
    if (!matchedAnyRange) {
      const tokens = stripped.split(/\s+/).filter(Boolean);
      const otherWords =
        unit === "any" &&
        tokens.some(
          (tok) =>
            tok.replace(/["'״׳]/g, "").length >= 2 &&
            parseHebrewOrArabicNumber(tok, { hasNumericContext: false, afterExplicitUnit: false }) === 0
        );
      for (const tok of tokens) {
        const val = parseHebrewOrArabicNumber(tok, {
          hasNumericContext: unit !== "any",
          afterExplicitUnit: unit !== "any",
        });
        if (val > 0) {
          out.push({ unit, start: val, end: val, rawStart: val, rawEnd: val, isReversed: false, hasExplicitOtherPrefix: otherWords, raw: part });
        }
      }
    }
  }
  return out;
}

export function parseCoverageRanges(coverageStr: string | undefined | null): ParsedCoverageSegment[] {
  return parseCoverageRangesDetailed(coverageStr).map(({ unit, start, end, raw }) => ({
    unit,
    start,
    end,
    raw,
  }));
}

export function extractQueryCoverageTargets(rawQuery: string): CoverageQueryTarget[] {
  const q = String(rawQuery || "").trim();
  if (!q) return [];
  const tokens = q
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/[()\[\],]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const targets: CoverageQueryTarget[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const cur = tokens[i];
    const cleanCur = cur.replace(/["'״׳]/g, "");
    let markerUnit: CoverageUnit | null = null;
    if (/^(סימן|סימנים|סי)$/.test(cleanCur)) markerUnit = "siman";
    else if (/^(דף|דפים)$/.test(cleanCur)) markerUnit = "daf";
    else if (/^(פרק|פרקים)$/.test(cleanCur)) markerUnit = "perek";
    else if (/^(עמוד|עמודים|עמ)$/.test(cleanCur)) markerUnit = "amud";
    else if (/^(כרך|כרכים)$/.test(cleanCur)) markerUnit = "kerech";

    if (markerUnit && i + 1 < tokens.length) {
      const val = parseHebrewOrArabicNumber(tokens[i + 1], { hasNumericContext: true, afterExplicitUnit: true });
      if (val > 0) {
        targets.push({
          unit: markerUnit,
          value: val,
          displayToken: formatCoverageDisplayValue(tokens[i + 1], val),
          explicit: true,
          tokenStartIdx: i,
          tokenCount: 2,
        });
        i++;
        continue;
      }
    }

    // Handle attached prefix like ס"ה / 65 / כ"ד when multiple tokens exist
    const numVal = parseHebrewOrArabicNumber(cur, { hasNumericContext: false, afterExplicitUnit: false });
    if (numVal > 0 && (/^\d+$/.test(cur) || cur.length >= 2 || tokens.length > 1)) {
      targets.push({
        unit: "any",
        value: numVal,
        displayToken: formatCoverageDisplayValue(cur, numVal),
        explicit: false,
        tokenStartIdx: i,
        tokenCount: 1,
      });
    }
  }
  return targets;
}

function formatCoverageDisplayValue(rawToken: string, numVal: number): string {
  const trimmed = rawToken.trim();
  if (/^\d+$/.test(trimmed)) {
    return numberToHebrewGematriya(numVal);
  }
  return trimmed;
}

export function unitLabelHe(unit: CoverageUnit): string {
  if (unit === "siman") return "סימן";
  if (unit === "daf") return "דף";
  if (unit === "perek") return "פרק";
  if (unit === "amud") return "עמוד";
  if (unit === "kerech") return "כרך";
  return "סימן/קטע";
}

export function matchCoverageRange(
  coverageRange: string | undefined | null,
  targets: CoverageQueryTarget[]
): CoverageMatchResult | null {
  const cleanCov = String(coverageRange || "").trim();
  if (!cleanCov || targets.length === 0) return null;
  const segments = parseCoverageRanges(cleanCov);
  if (segments.length === 0) return null;

  let best: CoverageMatchResult | null = null;
  for (const t of targets) {
    for (const seg of segments) {
      const unitMatches = seg.unit === "any" || t.unit === "any" || seg.unit === t.unit;
      if (!unitMatches) continue;
      if (t.value >= seg.start && t.value <= seg.end) {
        const effUnit = t.unit !== "any" ? t.unit : seg.unit;
        const hint = `מכיל ${unitLabelHe(effUnit)} ${t.displayToken} · ${cleanCov}`;
        const candidate: CoverageMatchResult = {
          matched: true,
          explicit: t.explicit,
          unit: effUnit,
          value: t.value,
          hint,
        };
        if (!best || (candidate.explicit && !best.explicit)) {
          best = candidate;
        }
      }
    }
  }
  return best;
}


export function formatHebrewNumeralWithPunctuation(num: number): string {
  const letters = numberToHebrewGematriya(num);
  if (!letters || /^\d+$/.test(letters)) return letters;
  if (letters.length === 1) return letters + "'";
  return letters.slice(0, -1) + '"' + letters.slice(-1);
}

function unitPluralLabelHe(unit: CoverageUnit): string {
  if (unit === "siman") return "סימנים";
  if (unit === "daf") return "דפים";
  if (unit === "perek") return "פרקים";
  if (unit === "amud") return "עמודים";
  if (unit === "kerech") return "כרכים";
  return "";
}

function unitSingularLabelHe(unit: CoverageUnit): string {
  if (unit === "siman") return "סימן";
  if (unit === "daf") return "דף";
  if (unit === "perek") return "פרק";
  if (unit === "amud") return "עמוד";
  if (unit === "kerech") return "כרך";
  return "";
}

export function inferDominantCoverageUnit(ranges: Array<string | undefined | null>): CoverageUnit {
  const counts: Record<Exclude<CoverageUnit, "any">, number> = {
    siman: 0,
    daf: 0,
    perek: 0,
    amud: 0,
    kerech: 0,
  };
  for (const r of ranges) {
    const clean = String(r || "").trim();
    if (!clean) continue;
    const segs = parseCoverageRanges(clean);
    for (const s of segs) {
      if (s.unit !== "any") counts[s.unit]++;
    }
  }
  let best: CoverageUnit = "any";
  let bestCount = 0;
  for (const u of ["siman", "daf", "perek", "amud", "kerech"] as const) {
    if (counts[u] > bestCount) {
      bestCount = counts[u];
      best = u;
    }
  }
  return best;
}

export function normalizeCoverageRange(
  raw: string | undefined | null,
  preferredUnit: CoverageUnit = "any"
): string {
  const str = String(raw || "").trim();
  if (!str) return "";
  const segs = parseCoverageRangesDetailed(str);
  if (segs.length === 0) {
    // Standardize dashes & Hebrew punctuation to ASCII
    return collapseDashesWithSpaces(
      str
        .replace(/([א-ת])['`׳]/g, "$1'")
        .replace(/([א-ת])["״]/g, '$1"')
    )
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  const formattedSegments = segs.map((seg) => {
    if (seg.unit === "any" && seg.hasExplicitOtherPrefix) {
      return collapseDashesWithSpaces(
        seg.raw
          .replace(/([א-ת])['`׳]/g, "$1'")
          .replace(/([א-ת])["״]/g, '$1"')
      )
        .replace(/\s{2,}/g, " ")
        .trim();
    }
    const unit = seg.unit !== "any" ? seg.unit : preferredUnit;
    const startHeb = formatHebrewNumeralWithPunctuation(seg.start);
    const endHeb = formatHebrewNumeralWithPunctuation(seg.end);
    if (seg.start === seg.end) {
      const prefix = unitSingularLabelHe(unit);
      return prefix ? `${prefix} ${startHeb}` : startHeb;
    }
    const prefix = unitPluralLabelHe(unit);
    return prefix ? `${prefix} ${startHeb}-${endHeb}` : `${startHeb}-${endHeb}`;
  });
  return Array.from(new Set(formattedSegments)).join(" · ");
}
