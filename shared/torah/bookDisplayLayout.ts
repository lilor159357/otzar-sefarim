import {
  escapeRegExpCanon,
  formatHebrewGlobalNumber,
  formatHebrewGlobalRange,
  normalizeCanonInput,
  numberToHebrewGematriya,
  extractVolumeNumberIndex,
  parseGlobalNumberRangeInput,
  parseHebrewOrdinalWord,
} from "./gematriaAndCanon.ts";
import { formatHebrewNumeralWithPunctuation } from "./coverageParsing.ts";
import {
  isVolumeAlreadyInTitle,
  shouldSuppressSingleVolumeLabel,
} from "./coverageInference.ts";
import {
  extractPartOrVolumeIndex,
  joinCategoriesDisplay,
  resolveBookCategories,
  resolveBookTitles,
} from "./multiFieldNormalizers.ts";

export type DisplayFieldKey =
  | "sub_series"
  | "volume"
  | "coverage_range"
  | "set_global_number"
  | "category"
  | "edition"
  | "pub_year"
  | "format_size"
  | "thickness_mm"
  | "set_name";

export type GlobalNumberDisplayFormat = "letter" | "chelek" | "kerech";

export const GLOBAL_NUMBER_FORMAT_OPTIONS: Array<{
  value: GlobalNumberDisplayFormat;
  label: string;
  example: string;
}> = [
  { value: "letter", label: "אות בלבד (ג׳)", example: "ג׳" },
  { value: "chelek", label: "חלק (חלק ג׳)", example: "חלק ג׳" },
  { value: "kerech", label: "כרך (כרך ג׳)", example: "כרך ג׳" },
];

export interface DisplayFieldOption {
  key: DisplayFieldKey;
  label: string;
  example: string;
}

export const DISPLAY_FIELD_OPTIONS: DisplayFieldOption[] = [
  { key: "set_global_number", label: "מספר חלק/כרך כללי בסדרה", example: "ג׳" },
  { key: "sub_series", label: "תת-סדרה / מסכת", example: "מועד" },
  { key: "volume", label: "כרך / חלק פנימי", example: "חלק א׳" },
  { key: "coverage_range", label: "טווח סימנים / דפים", example: "דפים ב׳–ל״ו" },
  { key: "set_name", label: "שם הסט / סדרה", example: "סט: אגרות משה" },
  { key: "category", label: "קטגוריה", example: "שו״ת" },
  { key: "edition", label: "מהדורה", example: "מהדורה: רגילה" },
  { key: "pub_year", label: "שנת הוצאה", example: "שנת הוצאה: תשי״ט" },
  { key: "format_size", label: "פורמט / גודל", example: "בינוני" },
  { key: "thickness_mm", label: "עובי שדרה", example: "35 מ\"מ" },
];

const ALL_DISPLAY_FIELD_KEYS = new Set<DisplayFieldKey>(DISPLAY_FIELD_OPTIONS.map((o) => o.key));

export interface DisplayLayoutRule {
  prefixFields: DisplayFieldKey[];
  headerFields: DisplayFieldKey[];
  subtitleFields: DisplayFieldKey[];
  globalNumberFormat?: GlobalNumberDisplayFormat;
}

export interface SetDisplayOverrideRule extends DisplayLayoutRule {
  setName: string;
  disableAutoDedupe?: boolean;
}

export interface BookDisplayLayoutConfig {
  global: {
    customized: boolean;
    prefixFields: DisplayFieldKey[];
    headerFields: DisplayFieldKey[];
    subtitleFields: DisplayFieldKey[];
    globalNumberFormat?: GlobalNumberDisplayFormat;
  };
  setOverrides: Record<string, SetDisplayOverrideRule>;
}

export const DEFAULT_DISPLAY_LAYOUT_RULE: DisplayLayoutRule = {
  prefixFields: ["set_global_number"],
  headerFields: ["sub_series", "volume"],
  subtitleFields: [
    "set_name",
    "category",
    "coverage_range",
    "edition",
    "pub_year",
    "thickness_mm",
  ],
  globalNumberFormat: "letter",
};

export const DEFAULT_BOOK_DISPLAY_LAYOUT: BookDisplayLayoutConfig = {
  global: {
    customized: false,
    prefixFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.prefixFields],
    headerFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.headerFields],
    subtitleFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields],
    globalNumberFormat: DEFAULT_DISPLAY_LAYOUT_RULE.globalNumberFormat,
  },
  setOverrides: {},
};

export function sanitizeGlobalNumberFormat(raw: unknown): GlobalNumberDisplayFormat {
  if (raw === "chelek" || raw === "kerech" || raw === "letter") return raw;
  return "letter";
}

export function normalizeSetOverrideKey(setName: string | undefined | null): string {
  const raw = String(setName || "").trim();
  if (!raw) return "";
  return normalizeCanonInput(raw) || raw.toLowerCase();
}

function sanitizeDisplayFieldList(raw: unknown, exclude?: Set<DisplayFieldKey>): DisplayFieldKey[] {
  if (!Array.isArray(raw)) return [];
  const out: DisplayFieldKey[] = [];
  const seen = new Set<DisplayFieldKey>();
  for (const item of raw) {
    const k = String(item || "").trim() as DisplayFieldKey;
    if (!ALL_DISPLAY_FIELD_KEYS.has(k)) continue;
    if (seen.has(k)) continue;
    if (exclude && exclude.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

export function sanitizeBookDisplayLayoutConfig(raw: unknown): BookDisplayLayoutConfig {
  const base: BookDisplayLayoutConfig = {
    global: {
      customized: false,
      prefixFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.prefixFields],
      headerFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.headerFields],
      subtitleFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields],
      globalNumberFormat: DEFAULT_DISPLAY_LAYOUT_RULE.globalNumberFormat,
    },
    setOverrides: {},
  };
  if (!raw || typeof raw !== "object") return base;
  const rec = raw as Record<string, unknown>;
  if (rec.global && typeof rec.global === "object") {
    const g = rec.global as Record<string, unknown>;
    const customized = Boolean(g.customized);
    const prefixFields = Array.isArray(g.prefixFields)
      ? sanitizeDisplayFieldList(g.prefixFields)
      : customized
      ? []
      : [...DEFAULT_DISPLAY_LAYOUT_RULE.prefixFields];
    const usedInPrefix = new Set<DisplayFieldKey>(prefixFields);
    const headerFields = Array.isArray(g.headerFields)
      ? sanitizeDisplayFieldList(g.headerFields, usedInPrefix)
      : DEFAULT_DISPLAY_LAYOUT_RULE.headerFields.filter((k) => !usedInPrefix.has(k));
    const usedBeforeSubtitle = new Set<DisplayFieldKey>([...prefixFields, ...headerFields]);
    const subtitleFields = Array.isArray(g.subtitleFields)
      ? sanitizeDisplayFieldList(g.subtitleFields, usedBeforeSubtitle)
      : DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields.filter((k) => !usedBeforeSubtitle.has(k));
    base.global = {
      customized,
      prefixFields,
      headerFields,
      subtitleFields,
      globalNumberFormat: sanitizeGlobalNumberFormat(g.globalNumberFormat),
    };
  }
  if (rec.setOverrides && typeof rec.setOverrides === "object" && !Array.isArray(rec.setOverrides)) {
    const overridesObj = rec.setOverrides as Record<string, unknown>;
    for (const [k, v] of Object.entries(overridesObj)) {
      if (!v || typeof v !== "object") continue;
      const ov = v as Record<string, unknown>;
      const setName = String(ov.setName || k).trim();
      const normKey = normalizeSetOverrideKey(setName || k);
      if (!normKey) continue;
      const prefixFields = Array.isArray(ov.prefixFields) ? sanitizeDisplayFieldList(ov.prefixFields) : [];
      const usedInPrefix = new Set<DisplayFieldKey>(prefixFields);
      const headerFields = sanitizeDisplayFieldList(ov.headerFields, usedInPrefix);
      const usedBeforeSubtitle = new Set<DisplayFieldKey>([...prefixFields, ...headerFields]);
      const subtitleFields = sanitizeDisplayFieldList(ov.subtitleFields, usedBeforeSubtitle);
      base.setOverrides[normKey] = {
        setName: setName || normKey,
        prefixFields,
        headerFields,
        subtitleFields,
        globalNumberFormat: sanitizeGlobalNumberFormat(ov.globalNumberFormat),
        ...(ov.disableAutoDedupe ? { disableAutoDedupe: true } : {}),
      };
    }
  }
  return base;
}

export function findSetDisplayOverride(
  layout: BookDisplayLayoutConfig | undefined | null,
  setName: string | undefined | null
): SetDisplayOverrideRule | null {
  if (!layout || !layout.setOverrides || !setName) return null;
  const normKey = normalizeSetOverrideKey(setName);
  if (normKey && layout.setOverrides[normKey]) return layout.setOverrides[normKey];
  const trimmed = String(setName).trim();
  if (trimmed && layout.setOverrides[trimmed]) return layout.setOverrides[trimmed];
  return null;
}

export interface DisplayFormatBookInput {
  title?: string;
  titles?: unknown;
  titles_json?: unknown;
  set_name?: string;
  sub_series?: string;
  volume?: string;
  coverage_range?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
  category?: string;
  categories?: unknown;
  categories_json?: unknown;
  edition?: string;
  pub_year?: string;
  format_size?: string;
  thickness_mm?: number | null;
}

export function formatSetGlobalNumberLabel(
  gnRaw: unknown,
  format: GlobalNumberDisplayFormat = "letter",
  gnEndRaw?: unknown
): string {
  const heb =
    gnEndRaw != null
      ? formatHebrewGlobalRange(gnRaw as number | null | undefined, gnEndRaw as number | null | undefined)
      : formatHebrewGlobalNumber(gnRaw as number | null | undefined);
  if (!heb) return "";
  if (format === "chelek") return `חלק ${heb}`;
  if (format === "kerech") return `כרך ${heb}`;
  return heb;
}

export function formatDisplayFieldValue(
  book: DisplayFormatBookInput,
  key: DisplayFieldKey,
  globalNumberFormat: GlobalNumberDisplayFormat = "letter"
): string {
  switch (key) {
    case "sub_series":
      return String(book.sub_series || "").trim();
    case "volume":
      return String(book.volume || "").trim();
    case "coverage_range":
      return String(book.coverage_range || "").trim();
    case "set_global_number":
      return formatSetGlobalNumberLabel(book.set_global_number, globalNumberFormat, book.set_global_end);
    case "category":
      return joinCategoriesDisplay(resolveBookCategories(book), book.category);
    case "edition": {
      const ed = String(book.edition || "").trim();
      return ed ? `מהדורה: ${ed}` : "";
    }
    case "pub_year": {
      const yr = String(book.pub_year || "").trim();
      return yr ? `שנת הוצאה: ${yr}` : "";
    }
    case "format_size":
      return String(book.format_size || "").trim();
    case "thickness_mm": {
      const th = book.thickness_mm != null ? Number(book.thickness_mm) : Number.NaN;
      return Number.isFinite(th) && th > 0 ? `${th} מ"מ` : "";
    }
    case "set_name": {
      const sn = String(book.set_name || "").trim();
      return sn ? `סט: ${sn}` : "";
    }
    default:
      return "";
  }
}

function hasSelfExpressingVolumeNumber(vol: string): boolean {
  if (!vol) return false;
  if (extractVolumeNumberIndex(vol, null) != null) return true;
  const normalized = vol.replace(/["״]/g, '"').replace(/['׳]/g, "'").trim();
  if (/^(\*+|•+|★+|✦+|●+|◆+|▪+|◊+)$/.test(normalized)) return true;
  if (/^(?:כרך|כרכים|חלק|חלקים|ספר|שער|פרק|מחברת|מהדורה|כ['"]|ח['"])(?:\s+|$)/.test(normalized)) return true;
  if (/^(?:[א-ת]{1,2}['"]?|\d{1,3})(?:\s*[-–—,/]\s*(?:[א-ת]{1,2}['"]?|\d{1,3}))+$/.test(normalized)) return true;
  return false;
}

/**
 * Returns true when `volume` expresses strictly the same ordinal/number/range as
 * `set_global_number..set_global_end` (e.g. "חלק ראשון" with 1, "חלק א׳" with 1,
 * "כרך ב׳" with 2, or "חלק ג׳–ד׳" with 3..4). Returns false for special labels
 * (e.g. "מפתח", "מילואים", "*"), mismatched numbers/ranges, or extra text.
 */
export function isVolumeRedundantWithGlobalRange(
  volume: string | undefined | null,
  setGlobalNumber: unknown,
  setGlobalEnd?: unknown
): boolean {
  const n = setGlobalNumber != null && setGlobalNumber !== "" ? Number(setGlobalNumber) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return false;
  const gn = Math.round(n);
  const endRaw = setGlobalEnd != null && setGlobalEnd !== "" ? Number(setGlobalEnd) : Number.NaN;
  const gnEnd = Number.isFinite(endRaw) && Math.round(endRaw) > gn ? Math.round(endRaw) : null;

  const raw = String(volume || "").replace(/\s+/g, " ").trim();
  if (!raw) return false;
  const norm = raw.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const unitPrefixRe = /^(?:(?:כרכים|חלקים|כרך|חלק)\s+|(?:כ|ח)["']\s*)/;
  const hadUnitPrefix = unitPrefixRe.test(norm);
  const core = norm.replace(unitPrefixRe, "").trim();
  if (!core) return false;

  const ordCore = core.replace(/["'()\[\]]/g, "").trim();
  const ordVal = parseHebrewOrdinalWord(ordCore);
  if (ordVal != null && (hadUnitPrefix || ordCore !== "שמיני")) {
    return gnEnd == null && ordVal === gn;
  }

  const parsedRange = parseGlobalNumberRangeInput(core);
  if (!parsedRange) return false;
  return parsedRange.start === gn && (parsedRange.end ?? null) === gnEnd;
}

const PURE_VOLUME_UNIT_PREFIX_RE = /^(?:(?:כרכים|חלקים|כרך|חלק)\s+|(?:כ|ח)["']\s*)/;

/**
 * Returns true ONLY when `subSeries` is strictly an explicit volume/part label
 * (e.g. "חלק ראשון", "חלק א׳", "כרך ב", "כרך ג׳–ד׳", "ח\"א") matching
 * `setGlobalNumber..setGlobalEnd` exactly. Requires an explicit unit prefix so
 * topical names like "שמיני", "בראשית", or bare letters are never matched.
 */
export function isPurePartOrVolumeSubSeries(
  subSeries: string | undefined | null,
  setGlobalNumber: unknown,
  setGlobalEnd?: unknown
): boolean {
  const raw = String(subSeries || "").replace(/\s+/g, " ").trim();
  if (!raw) return false;
  const norm = raw.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  if (!PURE_VOLUME_UNIT_PREFIX_RE.test(norm)) return false;
  return isVolumeRedundantWithGlobalRange(raw, setGlobalNumber, setGlobalEnd);
}

/**
 * Returns true when `book.sub_series` is a pure part/volume label matching
 * `set_global_number..set_global_end` (gn > 0), `book.volume` is empty or also
 * strictly redundant with that global range, and no sibling under the same
 * normalized `sub_series` carries a distinct internal volume or different
 * global number (protecting 2-level sets like "חלק ראשון" -> "כרך א׳" / "כרך ב׳").
 */
export function isRedundantPureVolumeSubSeries(
  book: Pick<DisplayFormatBookInput, "sub_series" | "volume" | "set_global_number" | "set_global_end">,
  sameSetOrSubSiblings?: Array<{
    sub_series?: string | null;
    volume?: string | null;
    set_global_number?: number | null;
    set_global_end?: number | null;
  }>
): boolean {
  const subTrim = String(book.sub_series || "").trim();
  if (!subTrim) return false;
  if (!isPurePartOrVolumeSubSeries(subTrim, book.set_global_number, book.set_global_end)) {
    return false;
  }
  const volTrim = String(book.volume || "").trim();
  if (volTrim && !isVolumeRedundantWithGlobalRange(volTrim, book.set_global_number, book.set_global_end)) {
    return false;
  }

  const gn = Math.round(Number(book.set_global_number));
  const endRaw = book.set_global_end != null ? Number(book.set_global_end) : Number.NaN;
  const gnEnd = Number.isFinite(endRaw) && Math.round(endRaw) > gn ? Math.round(endRaw) : null;
  const normTargetSub = normalizeCanonInput(subTrim) || subTrim;
  const normTargetVol = volTrim ? normalizeCanonInput(volTrim) || volTrim : "";
  const targetVolIdx = volTrim ? extractPartOrVolumeIndex(volTrim) : null;

  if (Array.isArray(sameSetOrSubSiblings) && sameSetOrSubSiblings.length > 0) {
    for (const s of sameSetOrSubSiblings) {
      const sSubRaw = String(s.sub_series || "").trim();
      if (!sSubRaw) continue;
      const sSubNorm = normalizeCanonInput(sSubRaw) || sSubRaw;
      if (sSubNorm !== normTargetSub) continue;

      const sgnRaw = s.set_global_number != null ? Number(s.set_global_number) : Number.NaN;
      const sgn = Number.isFinite(sgnRaw) && sgnRaw > 0 ? Math.round(sgnRaw) : null;
      const sgnEndRaw = s.set_global_end != null ? Number(s.set_global_end) : Number.NaN;
      const sgnEnd =
        sgn != null && Number.isFinite(sgnEndRaw) && Math.round(sgnEndRaw) > sgn ? Math.round(sgnEndRaw) : null;
      if (sgn !== null && (sgn !== gn || sgnEnd !== gnEnd)) {
        return false;
      }

      const sVolRaw = String(s.volume || "").trim();
      if (sVolRaw) {
        if (!isVolumeRedundantWithGlobalRange(sVolRaw, gn, gnEnd)) {
          return false;
        }
        const sVolIdx = extractPartOrVolumeIndex(sVolRaw);
        const sVolNorm = normalizeCanonInput(sVolRaw) || sVolRaw;
        if (targetVolIdx != null && sVolIdx != null && sVolIdx !== targetVolIdx) {
          return false;
        }
        if (normTargetVol && sVolNorm !== normTargetVol && (targetVolIdx == null || sVolIdx == null)) {
          return false;
        }
      }
    }
  }

  return true;
}

function getBookTitleCandidates(book: Pick<DisplayFormatBookInput, "title" | "titles" | "titles_json">): string[] {
  const resolved = resolveBookTitles({
    title: book.title,
    titles: book.titles,
    titles_json: book.titles_json,
  });
  if (resolved.length > 0) return resolved;
  const primary = String(book.title || "").trim();
  return primary ? [primary] : [];
}

function isBareCoverageAlreadyInTitles(titles: string[], coverage: string): boolean {
  const cov = String(coverage || "").trim();
  if (!cov || titles.length === 0) return false;
  if (parseGlobalNumberRangeInput(cov) == null) return false;
  return titles.some((t) => isVolumeAlreadyInTitle(t, cov));
}

export function isSubSeriesAlreadyInTitle(
  title: string | undefined | null,
  subSeries: string | undefined | null
): boolean {
  const rawTitle = String(title || "").replace(/\s+/g, " ").trim();
  const rawSub = String(subSeries || "").replace(/\s+/g, " ").trim();
  if (!rawTitle || !rawSub) return false;

  const normTitle = normalizeCanonInput(rawTitle);
  const normSub = normalizeCanonInput(rawSub);
  if (!normTitle || !normSub) return false;
  if (normTitle === normSub) return true;
  if (normSub.length < 2) return false;

  const normQuotesTitle = rawTitle.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const normQuotesSub = rawSub.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const escSub = escapeRegExpCanon(normQuotesSub);
  if (escSub) {
    try {
      const sepOrEndRe = new RegExp(
        "(?:(?:^|[\\-–—·:/(])\\s*" +
          escSub +
          "(?=$|\\s|\\)|[\\-–—·:/(])|(?:^|\\s)" +
          escSub +
          "(?=$|\\)|[\\-–—·:/(]))"
      );
      if (sepOrEndRe.test(normQuotesTitle)) return true;
    } catch {}
  }

  if (normTitle.endsWith(" " + normSub)) return true;

  const withoutTrailingVol = rawTitle
    .replace(
      /(?:[\s,\-–—·•:/]*\((?:(?:חלק|כרך|ספר)\s+)?(?:[א-ת]{1,3}["״׳']?|\d{1,3}|[IVXivx]{1,5})\)\s*|[\s,\-–—·•:/]+(?:חלק|כרך|ספר)\s+(?:[א-ת]{1,3}["״׳']?|\d{1,3}|[IVXivx]{1,5})\s*)$/,
      ""
    )
    .trim();
  if (withoutTrailingVol && withoutTrailingVol !== rawTitle) {
    const normStripped = normalizeCanonInput(withoutTrailingVol);
    if (normStripped === normSub || normStripped.endsWith(" " + normSub)) {
      return true;
    }
  }

  return false;
}

export function isSetGlobalNumberRedundantInAutoDisplay(
  book: DisplayFormatBookInput,
  options?: {
    showSub?: boolean;
    showVol?: boolean;
  }
): boolean {
  const n = book.set_global_number != null ? Number(book.set_global_number) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return true;
  const gn = Math.round(n);
  const gnEnd = book.set_global_end != null ? Number(book.set_global_end) : Number.NaN;
  const hasGlobalRange = Number.isFinite(gnEnd) && Math.round(gnEnd) > gn;
  const vol = String(book.volume || "").trim();
  const sub = String(book.sub_series || "").trim();
  const titleStr = String(book.title || "").trim();
  const titleCandidates = getBookTitleCandidates(book);
  const showSub =
    options?.showSub !== undefined
      ? options.showSub
      : Boolean(sub) && !titleCandidates.some((t) => isSubSeriesAlreadyInTitle(t, sub));
  const hebPlain = gn <= 999 ? numberToHebrewGematriya(gn) : String(gn);
  const hebPunct = gn <= 999 ? formatHebrewNumeralWithPunctuation(gn) : String(gn);
  const volMatchesGlobalExactly =
    Boolean(vol) && isVolumeRedundantWithGlobalRange(vol, gn, hasGlobalRange ? Math.round(gnEnd) : null);

  // When there is no sub_series and volume expresses a DIFFERENT/special numbering (e.g. Tashbetz "חלק ג׳–ד׳" with gn=2),
  // omit global prefix so there are no competing numbers. When volume strictly matches set_global_number..end,
  // keep the prefix ("א׳ · שו״ת מנחת אשר") and suppress the redundant volume in headerParts instead.
  if (!sub && vol && hasSelfExpressingVolumeNumber(vol) && !volMatchesGlobalExactly) {
    return true;
  }

  const volIdx = vol ? extractPartOrVolumeIndex(vol) : null;
  const hasDistinctInternalVol =
    Boolean(vol) && (volIdx == null ? hasSelfExpressingVolumeNumber(vol) : volIdx !== gn);

  // When sub_series was hidden because it matches/is embedded in title (e.g. #101189),
  // hide prefix only if volume is NOT an exact match to set_global_number..end (otherwise prefix wins).
  const showVol =
    options?.showVol !== undefined
      ? options.showVol
      : Boolean(vol) && !isVolumeAlreadyInTitle(titleStr, vol) && !isVolumeAlreadyInTitle(sub, vol);
  if (
    !showSub &&
    showVol &&
    vol &&
    !hasDistinctInternalVol &&
    !hasGlobalRange &&
    hasSelfExpressingVolumeNumber(vol) &&
    !volMatchesGlobalExactly
  ) {
    return true;
  }

  const hasExplicitGlobalInSegment = (rawText: string): boolean => {
    const candidates = [rawText];
    const withoutParen = rawText.replace(/\s*\([^)]*\)\s*$/, "").trim();
    if (withoutParen && withoutParen !== rawText) candidates.push(withoutParen);
    return candidates.some(
      (txt) =>
        isVolumeAlreadyInTitle(txt, `כרך ${hebPunct}`) ||
        isVolumeAlreadyInTitle(txt, `כרך ${hebPlain}`) ||
        isVolumeAlreadyInTitle(txt, `כרך ${gn}`) ||
        isVolumeAlreadyInTitle(txt, `חלק ${hebPunct}`) ||
        isVolumeAlreadyInTitle(txt, `חלק ${hebPlain}`) ||
        isVolumeAlreadyInTitle(txt, `חלק ${gn}`) ||
        isVolumeAlreadyInTitle(txt, `ספר ${hebPunct}`) ||
        isVolumeAlreadyInTitle(txt, `ספר ${hebPlain}`) ||
        isVolumeAlreadyInTitle(txt, `פרק ${hebPunct}`) ||
        isVolumeAlreadyInTitle(txt, `פרק ${hebPlain}`) ||
        isVolumeAlreadyInTitle(txt, `פרק ${gn}`) ||
        isVolumeAlreadyInTitle(txt, `שער ${hebPunct}`) ||
        isVolumeAlreadyInTitle(txt, `שער ${hebPlain}`) ||
        isVolumeAlreadyInTitle(txt, `שער ${gn}`) ||
        isVolumeAlreadyInTitle(txt, `מחברת ${hebPunct}`) ||
        isVolumeAlreadyInTitle(txt, `מחברת ${hebPlain}`) ||
        isVolumeAlreadyInTitle(txt, `מחברת ${gn}`)
    );
  };

  if (
    titleStr &&
    (hasExplicitGlobalInSegment(titleStr) ||
      (!sub && (isVolumeAlreadyInTitle(titleStr, hebPunct) || isVolumeAlreadyInTitle(titleStr, String(gn)))))
  ) {
    if (!hasDistinctInternalVol) {
      return true;
    }
  }

  if (showSub && sub && !hasDistinctInternalVol && hasExplicitGlobalInSegment(sub)) {
    return true;
  }

  return false;
}

export interface FormattedBookDisplayParts {
  prefixParts: string[];
  headerParts: string[];
  subtitleParts: string[];
  isCustomRule: boolean;
  source: "set_override" | "global_custom" | "auto";
}

function buildAutoHeaderParts(showSub: boolean, subTrim: string, showVol: boolean, volTrim: string): string[] {
  if (showSub && showVol && volTrim) {
    return [`${subTrim} (${volTrim})`];
  }
  if (showSub) return [subTrim];
  if (showVol && volTrim) return [volTrim];
  return [];
}

function resolveRuleFieldGroup(
  book: DisplayFormatBookInput,
  fields: DisplayFieldKey[],
  options: {
    showVol: boolean;
    showSub: boolean;
    subTrim: string;
    volTrim: string;
    hideGlobalNum: boolean;
    numberFormat: GlobalNumberDisplayFormat;
    mode: "desktop" | "mobile_list" | "mobile_detail";
    pairSubAndVol: boolean;
  }
): string[] {
  const { showVol, showSub, subTrim, volTrim, hideGlobalNum, numberFormat, mode, pairSubAndVol } = options;
  const hasBothSubAndVol = pairSubAndVol && fields.includes("sub_series") && fields.includes("volume");
  const out: string[] = [];
  let emittedPairedSubVol = false;

  for (const key of fields) {
    if (key === "sub_series") {
      if (hasBothSubAndVol) {
        if (!emittedPairedSubVol) {
          emittedPairedSubVol = true;
          out.push(...buildAutoHeaderParts(showSub, subTrim, showVol, volTrim));
        }
        continue;
      }
      if (showSub) out.push(subTrim);
      continue;
    }
    if (key === "volume") {
      if (hasBothSubAndVol) {
        if (!emittedPairedSubVol) {
          emittedPairedSubVol = true;
          out.push(...buildAutoHeaderParts(showSub, subTrim, showVol, volTrim));
        }
        continue;
      }
      if (showVol && volTrim) out.push(volTrim);
      continue;
    }
    if (key === "set_global_number") {
      if (!hideGlobalNum) {
        const val = formatSetGlobalNumberLabel(book.set_global_number, numberFormat, book.set_global_end);
        if (val) out.push(val);
      }
      continue;
    }
    if (key === "set_name" && mode !== "desktop") {
      const sn = String(book.set_name || "").trim();
      const titleStr = String(book.title || "").trim();
      if (sn && sn !== titleStr) out.push(`סט: ${sn}`);
      continue;
    }
    const val = formatDisplayFieldValue(book, key, numberFormat);
    if (val) out.push(val);
  }
  return out;
}

function isSingleSubSeriesVolumeRedundantWithGlobalPrefix(
  book: DisplayFormatBookInput,
  sameSetBooks: Array<{
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
    set_global_end?: number | null;
  }> | undefined,
  showSub: boolean,
  volTrim: string,
  hideGlobalNum: boolean
): boolean {
  if (!showSub || !volTrim || hideGlobalNum) return false;
  const n = book.set_global_number != null ? Number(book.set_global_number) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return false;
  const gn = Math.round(n);
  if (book.set_global_end != null && Number(book.set_global_end) > gn) return false;

  const volIdx = extractPartOrVolumeIndex(volTrim);
  if (volIdx == null || volIdx !== gn) return false;

  const normVol = volTrim.replace(/["״]/g, '"').replace(/['׳]/g, "'").trim();
  if (/^(?:[א-ת]{1,2}'?|\d{1,3})\s*[-–—,/]\s*(?:[א-ת]{1,2}'?|\d{1,3})/.test(normVol)) {
    return false;
  }

  const normTargetSub = normalizeCanonInput(String(book.sub_series || "")) || String(book.sub_series || "").trim();
  if (Array.isArray(sameSetBooks) && sameSetBooks.length > 0) {
    const distinctVolIndices = new Set<number>();
    const distinctVolLabels = new Set<string>();
    const distinctGlobalNums = new Set<number>();
    for (const s of sameSetBooks) {
      const sSub = normalizeCanonInput(String(s.sub_series || "")) || String(s.sub_series || "").trim();
      if (sSub !== normTargetSub) continue;
      const sv = String(s.volume || "").trim();
      if (sv) {
        distinctVolLabels.add(normalizeCanonInput(sv) || sv);
        const si = extractPartOrVolumeIndex(sv);
        if (si != null) distinctVolIndices.add(si);
      }
      const sgn = s.set_global_number != null ? Number(s.set_global_number) : Number.NaN;
      if (Number.isFinite(sgn) && sgn > 0) distinctGlobalNums.add(Math.round(sgn));
    }
    if (distinctVolIndices.size <= 1 && distinctVolLabels.size <= 1 && distinctGlobalNums.size <= 1) {
      return true;
    }
    // If the ENTIRE set consists of a single sub_series and every volume purely repeats its own
    // set_global_number (e.g. אוצרות החכמה היהודית: פרקי אבות חלק א׳=1, חלק ב׳=2), suppress the
    // duplicate parenthetical "(חלק ב׳)" because the global prefix ("ב׳ ·") already displays it.
    const allDistinctSubs = new Set<string>();
    let allVolumesMatchGlobal = true;
    for (const s of sameSetBooks) {
      const sSub = normalizeCanonInput(String(s.sub_series || "")) || String(s.sub_series || "").trim();
      allDistinctSubs.add(sSub);
      const sv = String(s.volume || "").trim();
      if (sv && !isVolumeRedundantWithGlobalRange(sv, s.set_global_number, s.set_global_end)) {
        allVolumesMatchGlobal = false;
      }
    }
    if (allDistinctSubs.size === 1 && allVolumesMatchGlobal && isVolumeRedundantWithGlobalRange(volTrim, gn, book.set_global_end)) {
      return true;
    }
    return false;
  }

  return !/^(?:חלק|ח["'״׳])/.test(normVol);
}

export function formatBookDisplayParts(
  book: DisplayFormatBookInput,
  sameSetBooks?: Array<{
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
    set_global_end?: number | null;
  }>,
  layout?: BookDisplayLayoutConfig | null,
  options?: { mode?: "desktop" | "mobile_list" | "mobile_detail" }
): FormattedBookDisplayParts {
  const mode = options?.mode || "desktop";
  const setOverride = findSetDisplayOverride(layout, book.set_name);
  const disableAutoDedupe = Boolean(setOverride?.disableAutoDedupe);
  const subTrim = String(book.sub_series || "").trim();
  const baseShowVol =
    Boolean(book.volume) &&
    (disableAutoDedupe ||
      (!shouldSuppressSingleVolumeLabel(book, sameSetBooks) &&
        !isVolumeAlreadyInTitle(book.title, book.volume) &&
        !isVolumeAlreadyInTitle(subTrim, book.volume)));
  const baseVolTrim = baseShowVol && book.volume ? String(book.volume).trim() : "";

  const titleCandidates = getBookTitleCandidates(book);
  const hidePureVolumeSub =
    !disableAutoDedupe && Boolean(subTrim) && isRedundantPureVolumeSubSeries(book, sameSetBooks);
  const showSub =
    Boolean(subTrim) &&
    (disableAutoDedupe || (!hidePureVolumeSub && !titleCandidates.some((t) => isSubSeriesAlreadyInTitle(t, subTrim))));
  const hideGlobalNum = disableAutoDedupe
    ? false
    : isSetGlobalNumberRedundantInAutoDisplay(book, { showSub, showVol: baseShowVol });

  const activeCustomRule = setOverride || (layout?.global?.customized ? layout.global : null);
  const globalShownInHeadline =
    !hideGlobalNum &&
    (activeCustomRule
      ? (activeCustomRule.prefixFields || []).includes("set_global_number") ||
        (activeCustomRule.headerFields || []).includes("set_global_number")
      : true);

  const suppressRedundantDirectVol =
    !disableAutoDedupe &&
    globalShownInHeadline &&
    !showSub &&
    Boolean(baseVolTrim) &&
    isVolumeRedundantWithGlobalRange(baseVolTrim, book.set_global_number, book.set_global_end);
  const suppressRedundantSubVol =
    !disableAutoDedupe &&
    globalShownInHeadline &&
    isSingleSubSeriesVolumeRedundantWithGlobalPrefix(book, sameSetBooks, showSub, baseVolTrim, hideGlobalNum);
  const showVol = baseShowVol && !suppressRedundantDirectVol && !suppressRedundantSubVol;
  const volTrim = showVol ? baseVolTrim : "";

  if (setOverride) {
    const numberFormat = sanitizeGlobalNumberFormat(setOverride.globalNumberFormat);
    const sharedOpts = {
      showVol,
      showSub,
      subTrim,
      volTrim,
      hideGlobalNum,
      numberFormat,
      mode,
    };
    return {
      prefixParts: resolveRuleFieldGroup(book, setOverride.prefixFields || [], { ...sharedOpts, pairSubAndVol: false }),
      headerParts: resolveRuleFieldGroup(book, setOverride.headerFields || [], { ...sharedOpts, pairSubAndVol: true }),
      subtitleParts: resolveRuleFieldGroup(book, setOverride.subtitleFields || [], { ...sharedOpts, pairSubAndVol: false }),
      isCustomRule: true,
      source: "set_override",
    };
  }

  if (layout?.global?.customized) {
    const numberFormat = sanitizeGlobalNumberFormat(layout.global.globalNumberFormat);
    const sharedOpts = {
      showVol,
      showSub,
      subTrim,
      volTrim,
      hideGlobalNum,
      numberFormat,
      mode,
    };
    return {
      prefixParts: resolveRuleFieldGroup(book, layout.global.prefixFields || [], { ...sharedOpts, pairSubAndVol: false }),
      headerParts: resolveRuleFieldGroup(book, layout.global.headerFields || [], { ...sharedOpts, pairSubAndVol: true }),
      subtitleParts: resolveRuleFieldGroup(book, layout.global.subtitleFields || [], { ...sharedOpts, pairSubAndVol: false }),
      isCustomRule: true,
      source: "global_custom",
    };
  }

  const numberFormat = sanitizeGlobalNumberFormat(layout?.global?.globalNumberFormat);
  const globalAutoLabel = !hideGlobalNum
    ? formatSetGlobalNumberLabel(book.set_global_number, numberFormat, book.set_global_end)
    : "";
  const prefixParts = globalAutoLabel ? [globalAutoLabel] : [];
  const headerParts = buildAutoHeaderParts(showSub, subTrim, showVol, volTrim);

  if (mode === "mobile_list") {
    const subtitleParts: string[] = [];
    const sn = String(book.set_name || "").trim();
    const titleStr = String(book.title || "").trim();
    if (sn && sn !== titleStr) subtitleParts.push(`סט: ${sn}`);
    const covList = String(book.coverage_range || "").trim();
    if (covList && !isBareCoverageAlreadyInTitles(titleCandidates, covList)) subtitleParts.push(covList);
    return {
      prefixParts,
      headerParts,
      subtitleParts,
      isCustomRule: false,
      source: "auto",
    };
  }

  if (mode === "mobile_detail") {
    const subtitleParts: string[] = [];
    const sn = String(book.set_name || "").trim();
    const titleStr = String(book.title || "").trim();
    if (sn && sn !== titleStr) subtitleParts.push(`סט: ${sn}`);
    const covDetail = String(book.coverage_range || "").trim();
    if (covDetail && !isBareCoverageAlreadyInTitles(titleCandidates, covDetail)) subtitleParts.push(covDetail);
    if (book.edition && String(book.edition).trim()) subtitleParts.push(`מהדורה: ${String(book.edition).trim()}`);
    if (book.pub_year && String(book.pub_year).trim()) subtitleParts.push(`שנת הוצאה: ${String(book.pub_year).trim()}`);
    return {
      prefixParts,
      headerParts,
      subtitleParts,
      isCustomRule: false,
      source: "auto",
    };
  }

  const subtitleParts: string[] = [];
  if (book.set_name && String(book.set_name).trim()) subtitleParts.push(`סט: ${String(book.set_name).trim()}`);
  subtitleParts.push(joinCategoriesDisplay(resolveBookCategories(book), book.category) || "כללי");
  const covDesktop = String(book.coverage_range || "").trim();
  if (covDesktop && !isBareCoverageAlreadyInTitles(titleCandidates, covDesktop)) subtitleParts.push(covDesktop);
  if (book.edition && String(book.edition).trim()) subtitleParts.push(`מהדורה: ${String(book.edition).trim()}`);
  if (book.pub_year && String(book.pub_year).trim()) subtitleParts.push(`שנת הוצאה: ${String(book.pub_year).trim()}`);
  if (book.thickness_mm != null && Number(book.thickness_mm) > 0) subtitleParts.push(`${book.thickness_mm} מ"מ`);

  return {
    prefixParts,
    headerParts,
    subtitleParts,
    isCustomRule: false,
    source: "auto",
  };
}

/**
 * Builds the `sameSetBooks` array for pre-approval AI review previews so that
 * `formatBookDisplayParts` evaluates redundancy identically to `SearchResultsTable`
 * and `LocationModal` (including the draft book itself and excluding the replaced
 * record during re-analysis). Returns `undefined` when `set_name` is empty.
 */
export interface PreviewSameSetEntry {
  barcode?: string;
  set_name?: string;
  sub_series?: string;
  volume?: string;
  coverage_range?: string;
  title?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
}

export function buildPreviewSameSetBooks<
  T extends PreviewSameSetEntry,
  D extends PreviewSameSetEntry,
>(
  existingBooks: readonly T[] | undefined,
  draftBook: D,
  options?: { excludeBarcode?: string | null }
): Array<T | D> | undefined {
  const sn = String(draftBook.set_name || "").trim();
  if (!sn) return undefined;
  const exclude = String(options?.excludeBarcode || "").trim();
  const siblings = Array.isArray(existingBooks)
    ? existingBooks.filter(
        (b) =>
          String(b.set_name || "").trim() === sn &&
          (!exclude || String(b.barcode || "").trim() !== exclude)
      )
    : [];
  return [...siblings, draftBook];
}
