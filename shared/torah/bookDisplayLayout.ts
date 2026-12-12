import {
  extractVolumeNumberIndex,
  normalizeCanonInput,
  numberToHebrewGematriya,
} from "./gematriaAndCanon.ts";
import { formatHebrewNumeralWithPunctuation } from "./coverageParsing.ts";
import {
  isVolumeAlreadyInTitle,
  shouldSuppressSingleVolumeLabel,
} from "./coverageInference.ts";
import {
  joinCategoriesDisplay,
  resolveBookCategories,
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

export interface DisplayFieldOption {
  key: DisplayFieldKey;
  label: string;
  example: string;
}

export const DISPLAY_FIELD_OPTIONS: DisplayFieldOption[] = [
  { key: "volume", label: "כרך / חלק", example: "חלק א׳" },
  { key: "sub_series", label: "תת-סדרה / מסכת", example: "אורח חיים חלק א׳" },
  { key: "coverage_range", label: "טווח סימנים / דפים", example: "דפים ב׳–ל״ו" },
  { key: "set_global_number", label: "מספר כרך כללי בסדרה", example: "כרך 1 בסט" },
  { key: "set_name", label: "שם הסט / סדרה", example: "סט: אגרות משה" },
  { key: "category", label: "קטגוריה", example: "שו״ת" },
  { key: "edition", label: "מהדורה", example: "מהדורה: רגילה" },
  { key: "pub_year", label: "שנת הוצאה", example: "שנת הוצאה: תשי״ט" },
  { key: "format_size", label: "פורמט / גודל", example: "בינוני" },
  { key: "thickness_mm", label: "עובי שדרה", example: "35 מ\"מ" },
];

const ALL_DISPLAY_FIELD_KEYS = new Set<DisplayFieldKey>(DISPLAY_FIELD_OPTIONS.map((o) => o.key));

export interface DisplayLayoutRule {
  headerFields: DisplayFieldKey[];
  subtitleFields: DisplayFieldKey[];
}

export interface SetDisplayOverrideRule extends DisplayLayoutRule {
  setName: string;
}

export interface BookDisplayLayoutConfig {
  global: {
    customized: boolean;
    headerFields: DisplayFieldKey[];
    subtitleFields: DisplayFieldKey[];
  };
  setOverrides: Record<string, SetDisplayOverrideRule>;
}

export const DEFAULT_DISPLAY_LAYOUT_RULE: DisplayLayoutRule = {
  headerFields: ["volume"],
  subtitleFields: [
    "set_name",
    "sub_series",
    "category",
    "coverage_range",
    "edition",
    "pub_year",
    "format_size",
    "thickness_mm",
  ],
};

export const DEFAULT_BOOK_DISPLAY_LAYOUT: BookDisplayLayoutConfig = {
  global: {
    customized: false,
    headerFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.headerFields],
    subtitleFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields],
  },
  setOverrides: {},
};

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
      headerFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.headerFields],
      subtitleFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields],
    },
    setOverrides: {},
  };
  if (!raw || typeof raw !== "object") return base;
  const rec = raw as Record<string, unknown>;
  if (rec.global && typeof rec.global === "object") {
    const g = rec.global as Record<string, unknown>;
    const customized = Boolean(g.customized);
    const headerFields = sanitizeDisplayFieldList(g.headerFields);
    const usedInHeader = new Set<DisplayFieldKey>(headerFields);
    const subtitleFields = sanitizeDisplayFieldList(g.subtitleFields, usedInHeader);
    base.global = {
      customized,
      headerFields: Array.isArray(g.headerFields) ? headerFields : [...DEFAULT_DISPLAY_LAYOUT_RULE.headerFields],
      subtitleFields: Array.isArray(g.subtitleFields) ? subtitleFields : [...DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields],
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
      const headerFields = sanitizeDisplayFieldList(ov.headerFields);
      const usedInHeader = new Set<DisplayFieldKey>(headerFields);
      const subtitleFields = sanitizeDisplayFieldList(ov.subtitleFields, usedInHeader);
      base.setOverrides[normKey] = {
        setName: setName || normKey,
        headerFields,
        subtitleFields,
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
  category?: string;
  categories?: unknown;
  categories_json?: unknown;
  edition?: string;
  pub_year?: string;
  format_size?: string;
  thickness_mm?: number | null;
}

export function formatDisplayFieldValue(book: DisplayFormatBookInput, key: DisplayFieldKey): string {
  switch (key) {
    case "sub_series":
      return String(book.sub_series || "").trim();
    case "volume":
      return String(book.volume || "").trim();
    case "coverage_range":
      return String(book.coverage_range || "").trim();
    case "set_global_number": {
      const n = book.set_global_number != null ? Number(book.set_global_number) : Number.NaN;
      return Number.isFinite(n) && n > 0 ? `כרך ${Math.round(n)} בסט` : "";
    }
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

function formatSetGlobalNumberAutoLabel(gnRaw: unknown): string {
  const n = gnRaw != null ? Number(gnRaw) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return "";
  const gn = Math.round(n);
  const heb =
    gn <= 999
      ? formatHebrewNumeralWithPunctuation(gn).replace(/'/g, "׳").replace(/"/g, "״")
      : String(gn);
  return `כרך ${heb} בסט`;
}

function isSetGlobalNumberRedundantInAutoDisplay(book: DisplayFormatBookInput): boolean {
  const n = book.set_global_number != null ? Number(book.set_global_number) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return true;
  const gn = Math.round(n);
  const vol = String(book.volume || "").trim();
  const sub = String(book.sub_series || "").trim();
  const titleStr = String(book.title || "").trim();
  const hebPlain = gn <= 999 ? numberToHebrewGematriya(gn) : String(gn);
  const hebPunct = gn <= 999 ? formatHebrewNumeralWithPunctuation(gn) : String(gn);

  if (vol) {
    const volIdx = extractVolumeNumberIndex(vol, null);
    if (volIdx != null && volIdx === gn) {
      if (!sub || /^(?:כרך|ספר)\b/.test(vol) || !/^חלק\b/.test(vol)) {
        return true;
      }
    }
  }
  if (
    titleStr &&
    (isVolumeAlreadyInTitle(titleStr, `כרך ${hebPunct}`) ||
      isVolumeAlreadyInTitle(titleStr, `כרך ${hebPlain}`) ||
      isVolumeAlreadyInTitle(titleStr, `כרך ${gn}`) ||
      (!sub && (isVolumeAlreadyInTitle(titleStr, hebPunct) || isVolumeAlreadyInTitle(titleStr, String(gn)))))
  ) {
    return true;
  }
  return false;
}

export interface FormattedBookDisplayParts {
  headerParts: string[];
  subtitleParts: string[];
  isCustomRule: boolean;
  source: "set_override" | "global_custom" | "auto";
}

export function formatBookDisplayParts(
  book: DisplayFormatBookInput,
  sameSetBooks?: Array<{
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
  }>,
  layout?: BookDisplayLayoutConfig | null,
  options?: { mode?: "desktop" | "mobile_list" | "mobile_detail" }
): FormattedBookDisplayParts {
  const setOverride = findSetDisplayOverride(layout, book.set_name);
  if (setOverride) {
    return {
      headerParts: setOverride.headerFields.map((k) => formatDisplayFieldValue(book, k)).filter(Boolean),
      subtitleParts: setOverride.subtitleFields.map((k) => formatDisplayFieldValue(book, k)).filter(Boolean),
      isCustomRule: true,
      source: "set_override",
    };
  }

  if (layout?.global?.customized) {
    return {
      headerParts: layout.global.headerFields.map((k) => formatDisplayFieldValue(book, k)).filter(Boolean),
      subtitleParts: layout.global.subtitleFields.map((k) => formatDisplayFieldValue(book, k)).filter(Boolean),
      isCustomRule: true,
      source: "global_custom",
    };
  }

  const showVol =
    Boolean(book.volume) &&
    !shouldSuppressSingleVolumeLabel(book, sameSetBooks) &&
    !isVolumeAlreadyInTitle(book.title, book.volume);
  const mode = options?.mode || "desktop";

  const titleNorm = normalizeCanonInput(book.title);
  const subTrim = String(book.sub_series || "").trim();
  const subNorm = normalizeCanonInput(subTrim);
  const showSub = Boolean(subTrim) && (!titleNorm || subNorm !== titleNorm);
  const globalAutoLabel = !isSetGlobalNumberRedundantInAutoDisplay(book)
    ? formatSetGlobalNumberAutoLabel(book.set_global_number)
    : "";

  if (mode === "mobile_list") {
    const headerParts = showVol && book.volume ? [String(book.volume).trim()] : [];
    const subtitleParts: string[] = [];
    const sn = String(book.set_name || "").trim();
    const titleStr = String(book.title || "").trim();
    if (sn && sn !== titleStr) subtitleParts.push(`סט: ${sn}`);
    if (showSub) subtitleParts.push(subTrim);
    if (globalAutoLabel) subtitleParts.push(globalAutoLabel);
    if (book.coverage_range && String(book.coverage_range).trim()) subtitleParts.push(String(book.coverage_range).trim());
    return {
      headerParts,
      subtitleParts,
      isCustomRule: false,
      source: "auto",
    };
  }

  if (mode === "mobile_detail") {
    const headerParts = showVol && book.volume ? [String(book.volume).trim()] : [];
    return {
      headerParts,
      subtitleParts: [],
      isCustomRule: false,
      source: "auto",
    };
  }

  const subtitleParts: string[] = [];
  if (book.set_name && String(book.set_name).trim()) subtitleParts.push(`סט: ${String(book.set_name).trim()}`);
  if (showSub) subtitleParts.push(subTrim);
  if (globalAutoLabel) subtitleParts.push(globalAutoLabel);
  subtitleParts.push(joinCategoriesDisplay(resolveBookCategories(book), book.category) || "כללי");
  if (book.coverage_range && String(book.coverage_range).trim()) subtitleParts.push(String(book.coverage_range).trim());
  if (book.edition && String(book.edition).trim()) subtitleParts.push(`מהדורה: ${String(book.edition).trim()}`);
  if (book.pub_year && String(book.pub_year).trim()) subtitleParts.push(`שנת הוצאה: ${String(book.pub_year).trim()}`);
  if (book.format_size && String(book.format_size).trim()) subtitleParts.push(String(book.format_size).trim());
  if (book.thickness_mm != null && Number(book.thickness_mm) > 0) subtitleParts.push(`${book.thickness_mm} מ"מ`);

  return {
    headerParts: showVol && book.volume ? [String(book.volume).trim()] : [],
    subtitleParts,
    isCustomRule: false,
    source: "auto",
  };
}
