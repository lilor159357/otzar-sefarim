// Shared Pure Module: Editable Category Taxonomy, Alias Mapping & Cleanup Helpers
// Identical between Desktop (OtzarSefarim) and Mobile (OtzarSefarimMobile).

export interface CategoryTaxonomyEntry {
  id: string;
  name: string;
  order: number;
  description?: string;
}

export interface CategoryAliasRule {
  from: string;
  targets: string[];
  preserveAsTag: boolean;
  extraTags?: string[];
  needsReview?: boolean;
  reviewNote?: string;
}

export interface CategoryTaxonomyConfig {
  version: number;
  categories: CategoryTaxonomyEntry[];
  aliases: CategoryAliasRule[];
  updatedAt?: string;
}

export interface CategoryResolution {
  raw: string;
  normalized: string;
  matched: boolean;
  matchType: "canonical" | "alias" | "unrecognized";
  targets: string[];
  tags: string[];
  needsReview: boolean;
  reviewNote?: string;
}

export interface BookCategoryNormalizationInput {
  category?: string | null;
  categories?: string[] | null;
  categories_json?: string | null;
  tags?: string[] | string | null;
}

export interface BookCategoryNormalizationResult {
  beforeCategory: string;
  beforeCategories: string[];
  categories: string[];
  primaryCategory: string;
  tagsToAdd: string[];
  mergedTags: string[];
  changed: boolean;
  unrecognized: string[];
  reviewItems: Array<{ raw: string; note: string }>;
  appliedRules: Array<{ raw: string; targets: string[]; tagsAdded: string[] }>;
}

export const CATEGORY_TAXONOMY_SETTING_KEY = "category_taxonomy";

/**
 * Normalizes Hebrew geresh/gershayim and whitespace:
 * - Straight/curly double quotes -> Hebrew gershayim (״ U+05F4)
 * - Straight/curly single quotes -> Hebrew geresh (׳ U+05F3)
 */
export function normalizeCategoryQuotes(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[\u201C\u201D\u0022]/g, "״")
    .replace(/[\u2018\u2019\u0027`]/g, "׳")
    .replace(/\s+/g, " ")
    .trim();
}

export function categoryLookupKey(raw: unknown): string {
  return normalizeCategoryQuotes(raw).toLowerCase();
}

export function slugifyCategoryId(name: string, fallbackIndex = 0): string {
  const base = normalizeCategoryQuotes(name)
    .replace(/[^א-תa-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return base ? `cat_${base}` : `cat_${fallbackIndex + 1}`;
}

export function mergeTagsDedupe(existing: string[], additions: string[]): {
  merged: string[];
  added: string[];
} {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const t of existing) {
    const clean = String(t ?? "").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = categoryLookupKey(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(clean);
  }
  const added: string[] = [];
  for (const t of additions) {
    const clean = normalizeCategoryQuotes(t);
    if (!clean) continue;
    const key = categoryLookupKey(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(clean);
    added.push(clean);
  }
  return { merged, added };
}

function parseTagsInput(raw: string[] | string | null | undefined): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x ?? "").trim()).filter(Boolean);
  }
  const s = String(raw ?? "").trim();
  if (!s) return [];
  if (s.startsWith("[")) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) {
        return parsed.map((x) => String(x ?? "").trim()).filter(Boolean);
      }
    } catch {
      // fall through to comma split
    }
  }
  return s
    .split(/[,،;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function parseCategoriesInput(input: BookCategoryNormalizationInput): {
  beforeCategory: string;
  beforeCategories: string[];
} {
  const beforeCategory = String(input.category ?? "").trim();
  const list: string[] = [];
  const seen = new Set<string>();
  const push = (val: unknown) => {
    const s = String(val ?? "").trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    list.push(s);
  };

  if (Array.isArray(input.categories) && input.categories.length > 0) {
    for (const c of input.categories) push(c);
  } else if (input.categories_json) {
    try {
      const parsed = JSON.parse(String(input.categories_json));
      if (Array.isArray(parsed)) {
        for (const c of parsed) push(c);
      }
    } catch {
      // ignore malformed json
    }
  }
  if (beforeCategory) {
    // Ensure primary category is considered even when missing from categories_json
    if (!seen.has(beforeCategory)) {
      list.unshift(beforeCategory);
      seen.add(beforeCategory);
    }
  }
  return { beforeCategory, beforeCategories: list };
}

// =========================================================================
// Default 19 Canonical Categories
// =========================================================================

export const DEFAULT_CANONICAL_CATEGORIES: CategoryTaxonomyEntry[] = [
  { id: "cat_mikra", name: "מקרא ומפרשיו", order: 1, description: "תנ״ך, חומשים, נ״ך, מגילות ופרשנות המקרא" },
  { id: "cat_mishna", name: "משנה", order: 2, description: "משניות, תוספתא, מסכת אבות ומפרשיהן" },
  { id: "cat_bavli", name: "תלמוד בבלי", order: 3, description: "ש״ס בבלי, ראשונים, אחרונים וחידושי סוגיות" },
  { id: "cat_yerushalmi", name: "תלמוד ירושלמי", order: 4, description: "תלמוד ירושלמי ופירושיו" },
  { id: "cat_midrash", name: "מדרש ואגדה", order: 5, description: "מדרשי הלכה ואגדה, מדרש רבה, תנא דבי אליהו" },
  { id: "cat_rambam", name: "רמב״ם", order: 6, description: "משנה תורה לרמב״ם ונושאי כליו" },
  { id: "cat_shulchan_aruch", name: "שולחן ערוך וטור", order: 7, description: "ארבעה טורים, שולחן ערוך ונושאי כליהם" },
  { id: "cat_halacha", name: "הלכה", order: 8, description: "פוסקים, הלכה למעשה, שבת, כשרות, שביעית, סת״ם ומשפט עברי" },
  { id: "cat_shut", name: "שו״ת", order: 9, description: "שאלות ותשובות ופסקי דין" },
  { id: "cat_emuna", name: "אמונה ומחשבה", order: 10, description: "מחשבת ישראל, השקפה, פילוסופיה יהודית וספרי יסוד" },
  { id: "cat_musar", name: "מוסר ומידות", order: 11, description: "ספרי מוסר, מידות והנהגות" },
  { id: "cat_chassidut", name: "חסידות", order: 12, description: "ספרי חסידות ואדמו״רים" },
  { id: "cat_kabbalah", name: "קבלה", order: 13, description: "זוהר, כתבי האר״י ותורת הסוד" },
  { id: "cat_tefila", name: "תפילה ומועדים", order: 14, description: "סידורים, פירושי תפילה, זמנים ולוח השנה" },
  { id: "cat_drash", name: "דרש ומאמרים", order: 15, description: "דרשות, דרושים, מאמרים, פרשת השבוע וקבצים תורניים" },
  { id: "cat_chinuch", name: "חינוך והדרכה", order: 16, description: "חינוך, הדרכה, ספרי עזר ולימוד" },
  { id: "cat_biography", name: "ביוגרפיה והיסטוריה", order: 17, description: "תולדות גדולי ישראל, שושלת הדורות והיסטוריה יהודית" },
  { id: "cat_israel", name: "ארץ ישראל ומדינה", order: 18, description: "ארץ ישראל, הלכה ומדינה וציונות דתית" },
  { id: "cat_army", name: "צבא והלכה", order: 19, description: "הלכות צבא ומלחמה וצבא ויהדות" },
];

// Compact helper to keep alias definitions readable and exact
function a(
  from: string,
  targets: string[],
  preserveAsTag = true,
  opts?: { extraTags?: string[]; needsReview?: boolean; reviewNote?: string }
): CategoryAliasRule {
  return {
    from: normalizeCategoryQuotes(from),
    targets: targets.map((t) => normalizeCategoryQuotes(t)),
    preserveAsTag,
    ...(opts?.extraTags?.length ? { extraTags: opts.extraTags.map((t) => normalizeCategoryQuotes(t)) } : {}),
    ...(opts?.needsReview ? { needsReview: true } : {}),
    ...(opts?.reviewNote ? { reviewNote: opts.reviewNote } : {}),
  };
}

/**
 * Initial smart alias map covering ALL 258 unique categories found in otzar.db
 * plus legacy_import_items variants (`ביוגרפיה ואישים`).
 * Note: `אמונה ומוסר` is handled interactively via the dedicated legacy classifier tab.
 */
export const DEFAULT_CATEGORY_ALIASES: CategoryAliasRule[] = [
  // --- Quote / phrasing duplicates of canonical categories ---
  a("שו\"ת", ["שו״ת"], false),
  a("שאלות ותשובות", ["שו״ת"], false),
  a("ספרי שו\"ת", ["שו״ת"], false),
  a("ספרי שאלות ותשובות", ["שו״ת"], false),
  a("רמב\"ם", ["רמב״ם"], false),
  a("מדרש", ["מדרש ואגדה"], false),
  a("אגדה", ["מדרש ואגדה"], true),
  a("מוסר", ["מוסר ומידות"], false),
  a("ספרי מוסר", ["מוסר ומידות"], false),
  a("תפילה", ["תפילה ומועדים"], true),
  a("חינוך", ["חינוך והדרכה"], false),
  a("דרשות", ["דרש ומאמרים"], true),
  a("דרושים", ["דרש ומאמרים"], true),
  a("מאמרים", ["דרש ומאמרים"], true),
  a("ש״ס", ["תלמוד בבלי"], false),
  a("תלמוד", ["תלמוד בבלי"], false),
  a("תלמוד ירושלים", ["תלמוד ירושלמי"], false),
  a("שולחן ערוך", ["שולחן ערוך וטור"], true),
  a("תנ״ך", ["מקרא ומפרשיו"], true),
  a("תנ״ך ומפרשיו", ["מקרא ומפרשיו"], true),
  a("חומש", ["מקרא ומפרשיו"], true),
  a("חומש ומפרשיו", ["מקרא ומפרשיו"], true),
  a("חומשים ופרשנות", ["מקרא ומפרשיו"], true),
  a("תורה שבכתב", ["מקרא ומפרשיו"], true),
  a("חמש מגילות", ["מקרא ומפרשיו"], true),
  a("מגילות", ["מקרא ומפרשיו"], true),
  a("קריאת התורה", ["מקרא ומפרשיו"], true),
  a("מחשבה", ["אמונה ומחשבה"], false),
  a("מחשבת ישראל", ["אמונה ומחשבה"], true),
  a("השקפה", ["אמונה ומחשבה"], true),
  a("השקפה ומחשבה", ["אמונה ומחשבה"], true),
  a("פילוסופיה יהודית", ["אמונה ומחשבה"], true),
  a("אמונה בטחון והשקפה", ["אמונה ומחשבה"], false, { extraTags: ["אמונה וביטחון", "השקפה"] }),
  a("ביוגרפיה ואישים", ["ביוגרפיה והיסטוריה"], true),
  a("היסטוריה יהודית", ["ביוגרפיה והיסטוריה"], true),
  a("היסטוריה תורנית", ["ביוגרפיה והיסטוריה"], true),
  a("שושלת הדורות", ["ביוגרפיה והיסטוריה"], true),
  a("ספרי זיכרון ותולדות", ["ביוגרפיה והיסטוריה"], true),
  a("רבנים", ["ביוגרפיה והיסטוריה"], true),
  a("רבנים פוסקים", ["הלכה", "ביוגרפיה והיסטוריה"], true),
  a("ארץ ישראל", ["ארץ ישראל ומדינה"], true),
  a("הלכה ומדינה", ["ארץ ישראל ומדינה", "הלכה"], true),
  a("ישראל והזמן", ["ארץ ישראל ומדינה"], true, { needsReview: true, reviewNote: "נושא כללי — כדאי לוודא התאמה לארץ ישראל ומדינה" }),
  a("הלכות צבא", ["צבא והלכה"], true),
  a("הלכה צבאית", ["צבא והלכה"], true),
  a("ספרי צבא והלכה", ["צבא והלכה"], false),
  a("צבא ויהדות", ["צבא והלכה"], true),
  a("צבא ומלחמה", ["צבא והלכה"], true),
  a("ספרי חינוך והדרכה", ["חינוך והדרכה"], false),

  // --- Combined multi-category splits ("א׳ וב׳") ---
  a("שו״ת והלכה", ["שו״ת", "הלכה"], false),
  a("הלכה ושו״ת", ["הלכה", "שו״ת"], false),
  a("חסידות וקבלה", ["חסידות", "קבלה"], false),
  a("קבלה וחסידות", ["קבלה", "חסידות"], false),
  a("תנ״ך ותלמוד", ["מקרא ומפרשיו", "תלמוד בבלי"], false),
  a("מוסר ומחשבה", ["מוסר ומידות", "אמונה ומחשבה"], false),
  a("מחשבה ומוסר", ["אמונה ומחשבה", "מוסר ומידות"], false),
  a("ספרי מוסר ומחשבה", ["מוסר ומידות", "אמונה ומחשבה"], false),
  a("ספרי מחשבה ומוסר", ["אמונה ומחשבה", "מוסר ומידות"], false),
  a("חסידות ומחשבה", ["חסידות", "אמונה ומחשבה"], false),
  a("חסידות והשקפה", ["חסידות", "אמונה ומחשבה"], false),
  a("חסידות והלכה", ["חסידות", "הלכה"], false),
  a("חסידות ומוסר", ["חסידות", "מוסר ומידות"], false),
  a("מוסר וחסידות", ["מוסר ומידות", "חסידות"], false),
  a("ספרי חסידות ומוסר", ["חסידות", "מוסר ומידות"], false),
  a("מחשבה וקבלה", ["אמונה ומחשבה", "קבלה"], false),
  a("אגדה וקבלה", ["מדרש ואגדה", "קבלה"], false),
  a("מדרש ואגדה", ["מדרש ואגדה"], false),
  a("מוסר ואגדה", ["מוסר ומידות", "מדרש ואגדה"], false),
  a("ספרי מוסר ואגדה", ["מוסר ומידות", "מדרש ואגדה"], false),
  a("הגדה ואגדה", ["תפילה ומועדים", "מדרש ואגדה"], true),
  a("דרוש ומחשבה", ["דרש ומאמרים", "אמונה ומחשבה"], false),
  a("ספרי מחשבה ודרוש", ["אמונה ומחשבה", "דרש ומאמרים"], false),
  a("ספרי דרוש ומוסר", ["דרש ומאמרים", "מוסר ומידות"], false),
  a("תשב״ח ודרושים", ["דרש ומאמרים"], true, { needsReview: true, reviewNote: "מונח לא חד-משמעי (תשב״ח/תשב״ץ) — מומלץ לבדוק ידנית" }),
  a("הלכה ומחשבה", ["הלכה", "אמונה ומחשבה"], false),
  a("ספרי הלכה ומחשבה", ["הלכה", "אמונה ומחשבה"], false),
  a("הלכה וחינוך", ["הלכה", "חינוך והדרכה"], false),
  a("הלכה ומנהגים", ["הלכה"], true, { extraTags: ["מנהגים"] }),
  a("ספרי הלכה ומנהג", ["הלכה"], true, { extraTags: ["מנהגים"] }),
  a("מנהגים ומוסר", ["הלכה", "מוסר ומידות"], true, { extraTags: ["מנהגים"] }),
  a("רפואה והלכה", ["הלכה"], true),
  a("שו״ת ודברי אגדה", ["שו״ת", "מדרש ואגדה"], false),
  a("שו״ת וחידושים", ["שו״ת", "תלמוד בבלי"], false, { extraTags: ["חידושים"] }),
  a("חידושים ושו״ת", ["שו״ת", "תלמוד בבלי"], false, { extraTags: ["חידושים"] }),
  a("שו״ת וחידושי הלכה", ["שו״ת", "הלכה"], false, { extraTags: ["חידושי הלכה"] }),
  a("ספרי שאלות ותשובות ודרושים", ["שו״ת", "דרש ומאמרים"], false),
  a("ספרי שאלות ותשובות וחידושים", ["שו״ת", "תלמוד בבלי"], false, { extraTags: ["חידושים"] }),
  a("ספרי שאלות ותשובות ופוסקים", ["שו״ת", "הלכה"], false, { extraTags: ["פוסקים"] }),
  a("שו״ת ומאמרים", ["שו״ת", "דרש ומאמרים"], false),
  a("מאמרים ושו״ת", ["דרש ומאמרים", "שו״ת"], false),
  a("מכתבים ותשובות", ["שו״ת"], true),
  a("דרשות וחידושים", ["דרש ומאמרים", "תלמוד בבלי"], true, { extraTags: ["חידושים"] }),
  a("דרשות ושיעורים", ["דרש ומאמרים"], true),
  a("משנה ופוסקים", ["משנה", "הלכה"], false, { extraTags: ["פוסקים"] }),
  a("ש״ס ופוסקים", ["תלמוד בבלי", "הלכה"], false, { extraTags: ["פוסקים"] }),
  a("תלמוד ופוסקים", ["תלמוד בבלי", "הלכה"], false, { extraTags: ["פוסקים"] }),
  a("ראשונים ופוסקים", ["תלמוד בבלי", "הלכה"], true, { extraTags: ["ראשונים", "פוסקים"] }),
  a("רמב״ם והלכה", ["רמב״ם", "הלכה"], false),
  a("ארבעה טורים ושולחן ערוך", ["שולחן ערוך וטור"], false, { extraTags: ["ארבעה טורים", "שולחן ערוך"] }),
  a("שולחן ערוך ופוסקים", ["שולחן ערוך וטור", "הלכה"], false, { extraTags: ["פוסקים"] }),
  a("חושן משפט ואבן העזר ויורה דעה", ["הלכה"], false, { extraTags: ["חושן משפט", "אבן העזר", "יורה דעה"] }),
  a("אורח חיים ויורה דעה", ["הלכה"], false, { extraTags: ["אורח חיים", "יורה דעה"] }),
  a("חושן משפט ואורח חיים", ["הלכה"], false, { extraTags: ["חושן משפט", "אורח חיים"] }),
  a("תורה שבכתב ושבעל פה", ["מקרא ומפרשיו", "תלמוד בבלי"], true, { extraTags: ["תורה שבעל פה"] }),
  a("תנא דבי אליהו ואבות", ["מדרש ואגדה", "משנה"], false, { extraTags: ["תנא דבי אליהו", "מסכת אבות"] }),
  a("מדרש ותנא דבי אליהו", ["מדרש ואגדה"], false, { extraTags: ["תנא דבי אליהו"] }),
  a("מפרשי תנ״ך ואגדה", ["מקרא ומפרשיו", "מדרש ואגדה"], true),
  a("אבות ומוסר", ["משנה", "מוסר ומידות"], false, { extraTags: ["מסכת אבות"] }),
  a("מוסר ואתיקה", ["מוסר ומידות"], true),
  a("מוסר ומחשבת ישראל", ["מוסר ומידות", "אמונה ומחשבה"], false),
  a("מוסר והנהגות", ["מוסר ומידות"], true),
  a("מחשבה ויהדות", ["אמונה ומחשבה"], true),
  a("מחשבה וענייני דת", ["אמונה ומחשבה"], true),
  a("מחשבה ופילוסופיה יהודית", ["אמונה ומחשבה"], false, { extraTags: ["פילוסופיה יהודית"] }),
  a("מחשבה וביאורים", ["אמונה ומחשבה"], true),
  a("מדעים ויהדות", ["אמונה ומחשבה"], true),
  a("תורה ופרשת השבוע", ["מקרא ומפרשיו", "דרש ומאמרים"], false, { extraTags: ["פרשת השבוע"] }),
  a("פרשת השבוע", ["דרש ומאמרים"], true),

  // --- Sub-topics, sections, periods & rabbinic attributions preserved as tags ---
  a("משנה תורה להרמב״ם", ["רמב״ם"], true, { extraTags: ["משנה תורה"] }),
  a("משנה תורה", ["רמב״ם"], true),
  a("משנת הרמב״ם", ["רמב״ם"], true),
  a("רמב״ם ונושאי כליו", ["רמב״ם"], true),
  a("יד פשוטה", ["רמב״ם"], true),

  a("ארבעה טורים", ["שולחן ערוך וטור"], true),
  a("ארבעה טורים - אורח חיים", ["שולחן ערוך וטור"], true, { extraTags: ["אורח חיים"] }),
  a("ארבעה חלקי שולחן ערוך", ["שולחן ערוך וטור"], true),
  a("שולחן ערוך ונושאי כלים", ["שולחן ערוך וטור"], true),
  a("שולחן ערוך ונושאי כליהם", ["שולחן ערוך וטור"], true),
  a("שולחן ערוך ונושאי כליו", ["שולחן ערוך וטור"], true),
  a("נושאי כלי השולחן ערוך", ["שולחן ערוך וטור"], true),

  a("פוסקים", ["הלכה"], true),
  a("פסיקת הלכה", ["הלכה"], true),
  a("פסקי הלכה", ["הלכה"], true),
  a("הלכה ופוסקים", ["הלכה"], true),
  a("הלכה ופסיקת דין", ["הלכה"], true),
  a("הלכה למעשה", ["הלכה"], true),
  a("ספרי הלכה", ["הלכה"], false),
  a("פסקי דין", ["שו״ת", "הלכה"], true),
  a("שו״ת ופוסקים", ["שו״ת", "הלכה"], false, { extraTags: ["פוסקים"] }),
  a("שו״ת ופסקים", ["שו״ת"], true),
  a("שו״ת ופסקי דינים", ["שו״ת"], true),
  a("תשובות הגאונים", ["שו״ת"], true, { extraTags: ["גאונים"] }),
  a("מנהגים", ["הלכה"], true),
  a("אורח חיים", ["הלכה"], true),
  a("יורה דעה", ["הלכה"], true),
  a("אבן העזר", ["הלכה"], true),
  a("חושן משפט", ["הלכה"], true),
  a("חושן המשפט", ["הלכה"], false, { extraTags: ["חושן משפט"] }),
  a("שבת", ["הלכה"], true),
  a("כשרות", ["הלכה"], true),
  a("שחיטה", ["הלכה"], true),
  a("הלכות ריבית", ["הלכה"], true),
  a("שביעית", ["הלכה", "ארץ ישראל ומדינה"], true),
  a("מצוות התלויות בארץ", ["הלכה", "ארץ ישראל ומדינה"], true),
  a("טהרת המשפחה", ["הלכה"], true),
  a("מצוות נשים", ["הלכה"], true),
  a("סת״ם", ["הלכה"], true),
  a("ספרי סת״ם", ["הלכה"], false, { extraTags: ["סת״ם"] }),
  a("ספרות סת״ם", ["הלכה"], false, { extraTags: ["סת״ם"] }),
  a("ספר תורה וסת״ם", ["הלכה"], true, { extraTags: ["סת״ם"] }),
  a("משפט עברי", ["הלכה"], true),
  a("זמני היום", ["תפילה ומועדים"], true),
  a("לוח השנה וזמנים", ["תפילה ומועדים"], true),
  a("לוחות שנה וזמנים", ["תפילה ומועדים"], true),
  a("לוח השנה וקידוש החודש", ["תפילה ומועדים"], true),
  a("ספרי חגים ומגילות", ["תפילה ומועדים"], true),
  a("תרי״ג מצוות", ["הלכה"], true),
  a("ספרי מצוות", ["הלכה"], true),
  a("מפרשי ספר החינוך", ["הלכה"], true, { extraTags: ["ספר החינוך"] }),
  a("ספרי עזר למוהלים", ["הלכה"], true, { extraTags: ["ברית מילה"] }),
  a("חידושי דינים", ["הלכה"], true),

  a("ראשונים", ["תלמוד בבלי"], true),
  a("אחרונים", ["תלמוד בבלי"], true),
  a("ראשונים ואחרונים", ["תלמוד בבלי"], true),
  a("ספרי ראשונים", ["תלמוד בבלי"], true),
  a("ספרי ראשונים ואחרונים", ["תלמוד בבלי"], true),
  a("תנאים", ["משנה"], true),
  a("חז״ל", ["מדרש ואגדה"], true),
  a("ספרות חז״ל", ["מדרש ואגדה"], true),
  a("ספרי", ["מדרש ואגדה"], true),
  a("מדרש רבה", ["מדרש ואגדה"], true),
  a("מדרשי הלכה", ["מדרש ואגדה"], true),
  a("מסכתות קטנות", ["תלמוד בבלי"], true),
  a("סדר קדשים", ["תלמוד בבלי"], true),
  a("חידושי סוגיות", ["תלמוד בבלי"], true),
  a("ביאורי סוגיות", ["תלמוד בבלי"], true),
  a("חידושי ש״ס", ["תלמוד בבלי"], true),
  a("חידושי תורה", ["תלמוד בבלי"], true),
  a("חידושים", ["תלמוד בבלי"], true),
  a("חידושים וביאורים", ["תלמוד בבלי"], true),
  a("חידושים ובאורים", ["תלמוד בבלי"], false, { extraTags: ["חידושים וביאורים"] }),
  a("ספרי חידושים", ["תלמוד בבלי"], true),
  a("עיון ולמדנות", ["תלמוד בבלי"], true),
  a("עיון וחידושים", ["תלמוד בבלי"], true),
  a("תלמוד ונושאי כליו", ["תלמוד בבלי"], true),
  a("תלמוד ופרשניו", ["תלמוד בבלי"], true),
  a("תלמוד ומפרשיו", ["תלמוד בבלי"], false, { extraTags: ["תלמוד ופרשניו"] }),
  a("פירושים על הש״ס", ["תלמוד בבלי"], true),
  a("פירושים על תלמוד ירושלמי", ["תלמוד ירושלמי"], true),
  a("תורה שבעל פה", ["תלמוד בבלי"], true),
  a("אבות", ["משנה"], true, { extraTags: ["מסכת אבות"] }),
  a("מסכת אבות", ["משנה"], true),
  a("פרקי אבות", ["משנה"], true),
  a("פרושים על מסכת אבות", ["משנה"], false, { extraTags: ["פירושים על מסכת אבות"] }),
  a("פירושים על המשנה", ["משנה"], true),
  a("משנה ומפרשיה", ["משנה"], true),
  a("משנה וברייתות", ["משנה"], true),
  a("משנה ותוספתא", ["משנה"], true),
  a("שש סדר משנה", ["משנה"], false, { extraTags: ["ששה סדרי משנה"] }),

  // --- Rabbinic authors / publishers / collections ---
  a("ספרי מרן הרב עובדיה יוסף", ["הלכה"], true),
  a("ספרי מהר״ל מפראג", ["אמונה ומחשבה"], true),
  a("ספרי הבן איש חי", ["הלכה"], true),
  a("ספרי חכמי תוניסיה וג׳רבה", ["הלכה"], true),
  a("ספרי מוסד הרב קוק", ["אמונה ומחשבה"], true, { needsReview: true, reviewNote: "שם הוצאה ולא קטגוריה — מומלץ לאמת נושא הספר" }),
  a("ספרי תימן", ["הלכה"], true, { needsReview: true, reviewNote: "ייחוס גיאוגרפי — כדאי לוודא נושא עיקרי" }),
  a("ספרי גניזה", ["מדרש ואגדה"], true, { needsReview: true, reviewNote: "מקור כתבי יד — מומלץ לוודא נושא הספר" }),
  a("ספרי כתבי יד", ["תלמוד בבלי"], true, { needsReview: true, reviewNote: "פורמט מקור — מומלץ לוודא נושא הספר" }),
  a("ספרים נדירים וחידושים", ["תלמוד בבלי"], true, { needsReview: true, reviewNote: "תיאור כללי — מומלץ לוודא נושא הספר" }),

  // --- General / scholarly / study / periodicals / typos ---
  a("קבצים תורניים", ["דרש ומאמרים"], true),
  a("קבצים וכתבי עת", ["דרש ומאמרים"], true),
  a("כתבי עת תורניים", ["דרש ומאמרים"], true),
  a("ספרי דרש", ["דרש ומאמרים"], true),
  a("ספרי שיעורים", ["דרש ומאמרים"], true),
  a("ספרי יסוד", ["אמונה ומחשבה"], true),
  a("ספרי לימוד", ["חינוך והדרכה"], true),
  a("ספרי ליקוט", ["חינוך והדרכה"], true),
  a("ספרי עזר ועיון", ["חינוך והדרכה"], true),
  a("ספרי עזר לבן תורה", ["חינוך והדרכה"], true),
  a("מבחנים תורניים", ["חינוך והדרכה"], true),
  a("תלמוד תורה", ["חינוך והדרכה"], true),
  a("כתיבה ועריכה תורנית", ["חינוך והדרכה"], true),
  a("לשון ומליצה", ["חינוך והדרכה"], true),
  a("מפתחות", ["חינוך והדרכה"], true),
  a("מפרשים", ["מקרא ומפרשיו"], true, { needsReview: true, reviewNote: "שם כללי מדי — לוודא אם על תנ״ך, משנה או ש״ס" }),
  a("מחקר תורני", ["דרש ומאמרים"], true),
  a("מחקרים תורניים", ["דרש ומאמרים"], true),
  a("ספרות רבנית", ["הלכה"], true, { needsReview: true, reviewNote: "שם כללי — מומלץ לוודא נושא מדויק" }),
  a("ספרים תורניים", ["אמונה ומחשבה"], true, { needsReview: true, reviewNote: "שם כללי — מומלץ לוודא נושא מדויק" }),
  a("ספרות התורנית", ["אמונה ומחשבה"], false, { extraTags: ["ספרות תורנית"], needsReview: true, reviewNote: "שם כללי (תקלדה קלה) — מומלץ לוודא נושא מדויק" }),
  a("עולם הבא", ["אמונה ומחשבה"], true),
  a("ספרי חישול ומוסר", ["מוסר ומידות"], true, { needsReview: true, reviewNote: "תקלדה לא ברורה ('חישול') — מומלץ לבדוק ידנית את הספר" }),
  a("השקפה ומחשבה יהודית", ["אמונה ומחשבה"], true),
  a("חברה ויהדות", ["אמונה ומחשבה", "ארץ ישראל ומדינה"], true, { needsReview: true, reviewNote: "נושא כללי — כדאי לוודא התאמה לקטגוריות שנבחרו" }),
  a("ספרות תורנית", ["אמונה ומחשבה"], true, { needsReview: true, reviewNote: "שם כללי — מומלץ לוודא נושא מדויק" }),
  a("מחשבה יהודית", ["אמונה ומחשבה"], true),
  a("עם ישראל וארצו", ["ארץ ישראל ומדינה"], true),
  a("ספרות תורנית לציבור הרחב", ["חינוך והדרכה"], true, { needsReview: true, reviewNote: "תיאור כללי — מומלץ לוודא נושא מדויק" }),
  a("מחשבה ופרשת שבוע", ["אמונה ומחשבה", "דרש ומאמרים"], false, { extraTags: ["פרשת השבוע"] }),
  a("ספרי הדרכה תורניים", ["חינוך והדרכה"], true),
  a("הנהגות והלכות מעשיות", ["הלכה", "מוסר ומידות"], true),
];

export function getDefaultCategoryTaxonomy(): CategoryTaxonomyConfig {
  return {
    version: 1,
    categories: DEFAULT_CANONICAL_CATEGORIES.map((c) => ({ ...c })),
    aliases: DEFAULT_CATEGORY_ALIASES.map((al) => ({
      ...al,
      targets: [...al.targets],
      ...(al.extraTags ? { extraTags: [...al.extraTags] } : {}),
    })),
  };
}

/**
 * Safely validates and normalizes a raw taxonomy config coming from SQLite or Firestore.
 * Falls back to defaults if empty or malformed.
 */
export function sanitizeCategoryTaxonomy(raw: unknown): CategoryTaxonomyConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return getDefaultCategoryTaxonomy();
  }
  const obj = raw as Record<string, unknown>;
  const rawCats = Array.isArray(obj.categories) ? obj.categories : [];
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  const categories: CategoryTaxonomyEntry[] = [];

  for (let i = 0; i < rawCats.length; i++) {
    const item = rawCats[i] as Record<string, unknown> | null;
    if (!item || typeof item !== "object") continue;
    const name = normalizeCategoryQuotes(item.name);
    if (!name) continue;
    const nameKey = categoryLookupKey(name);
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);

    let id = String(item.id || "").trim() || slugifyCategoryId(name, i);
    while (seenIds.has(id)) {
      id = `${id}_${i + 1}`;
    }
    seenIds.add(id);

    const order = Number.isFinite(Number(item.order)) ? Number(item.order) : i + 1;
    const description =
      typeof item.description === "string" && item.description.trim()
        ? item.description.trim()
        : undefined;

    categories.push({
      id,
      name,
      order,
      ...(description ? { description } : {}),
    });
  }

  if (categories.length === 0) {
    return getDefaultCategoryTaxonomy();
  }

  categories.sort((x, y) => x.order - y.order || x.name.localeCompare(y.name, "he"));
  categories.forEach((c, idx) => {
    c.order = idx + 1;
  });

  const validByKey = new Map<string, string>();
  for (const c of categories) {
    validByKey.set(categoryLookupKey(c.name), c.name);
  }

  const rawAliases = Array.isArray(obj.aliases) ? obj.aliases : [];
  const seenAlias = new Set<string>();
  const aliases: CategoryAliasRule[] = [];

  for (const rawAl of rawAliases) {
    const al = rawAl as Record<string, unknown> | null;
    if (!al || typeof al !== "object") continue;
    const from = normalizeCategoryQuotes(al.from);
    if (!from) continue;
    const fromKey = categoryLookupKey(from);
    if (seenAlias.has(fromKey)) continue;

    const rawTargets = Array.isArray(al.targets) ? al.targets : [];
    const targets: string[] = [];
    const seenT = new Set<string>();
    for (const rt of rawTargets) {
      const normT = normalizeCategoryQuotes(rt);
      const canon = validByKey.get(categoryLookupKey(normT));
      if (canon && !seenT.has(canon)) {
        seenT.add(canon);
        targets.push(canon);
      }
    }
    if (targets.length === 0) continue;
    // Skip redundant self-alias without extraTags/review metadata
    const isSelfOnly =
      targets.length === 1 &&
      categoryLookupKey(targets[0]) === fromKey &&
      !al.needsReview &&
      (!Array.isArray(al.extraTags) || al.extraTags.length === 0);
    if (isSelfOnly) continue;

    seenAlias.add(fromKey);
    const extraTags = Array.isArray(al.extraTags)
      ? Array.from(new Set(al.extraTags.map((x) => normalizeCategoryQuotes(x)).filter(Boolean)))
      : undefined;

    aliases.push({
      from,
      targets,
      preserveAsTag: al.preserveAsTag !== false,
      ...(extraTags && extraTags.length > 0 ? { extraTags } : {}),
      ...(al.needsReview ? { needsReview: true } : {}),
      ...(typeof al.reviewNote === "string" && al.reviewNote.trim()
        ? { reviewNote: al.reviewNote.trim() }
        : {}),
    });
  }

  return {
    version: Number.isFinite(Number(obj.version)) ? Number(obj.version) : 1,
    categories,
    aliases,
    ...(typeof obj.updatedAt === "string" && obj.updatedAt.trim()
      ? { updatedAt: obj.updatedAt.trim() }
      : {}),
  };
}

/**
 * Resolves a single raw category string against the active taxonomy.
 */
export function resolveSingleCategory(
  raw: string,
  config: CategoryTaxonomyConfig
): CategoryResolution {
  const normalized = normalizeCategoryQuotes(raw);
  const key = categoryLookupKey(normalized);
  if (!key) {
    return {
      raw,
      normalized: "",
      matched: false,
      matchType: "unrecognized",
      targets: [],
      tags: [],
      needsReview: false,
    };
  }

  const canonByKey = new Map<string, string>();
  for (const c of config.categories) {
    canonByKey.set(categoryLookupKey(c.name), c.name);
  }

  const exactCanon = canonByKey.get(key);
  if (exactCanon) {
    return {
      raw,
      normalized,
      matched: true,
      matchType: "canonical",
      targets: [exactCanon],
      tags: [],
      needsReview: false,
    };
  }

  const aliasRule = config.aliases.find((al) => categoryLookupKey(al.from) === key);
  if (aliasRule) {
    const validTargets = aliasRule.targets
      .map((t) => canonByKey.get(categoryLookupKey(t)) || "")
      .filter(Boolean);
    if (validTargets.length > 0) {
      const tags: string[] = [];
      if (aliasRule.preserveAsTag) tags.push(normalized);
      if (aliasRule.extraTags?.length) {
        for (const et of aliasRule.extraTags) {
          if (et) tags.push(normalizeCategoryQuotes(et));
        }
      }
      return {
        raw,
        normalized,
        matched: true,
        matchType: "alias",
        targets: Array.from(new Set(validTargets)),
        tags: Array.from(new Set(tags)),
        needsReview: Boolean(aliasRule.needsReview),
        ...(aliasRule.reviewNote ? { reviewNote: aliasRule.reviewNote } : {}),
      };
    }
  }

  return {
    raw,
    normalized,
    matched: false,
    matchType: "unrecognized",
    targets: [],
    tags: [],
    needsReview: true,
    reviewNote: "קטגוריה לא מוכרת בטקסונומיה — יש למפות או ליצור קטגוריה חדשה",
  };
}

/**
 * Computes full Dry-Run normalization result for a book record.
 * Guarantees:
 * - primaryCategory === categories[0] (when non-empty)
 * - deduplicated categories & deduplicated added tags
 * - zero silent loss of unrecognized entries
 */
export function normalizeBookCategoriesWithTaxonomy(
  input: BookCategoryNormalizationInput,
  config: CategoryTaxonomyConfig
): BookCategoryNormalizationResult {
  const { beforeCategory, beforeCategories } = parseCategoriesInput(input);
  const existingTags = parseTagsInput(input.tags);

  const nextCats: string[] = [];
  const seenCats = new Set<string>();
  const pushCat = (c: string) => {
    const key = categoryLookupKey(c);
    if (!key || seenCats.has(key)) return;
    seenCats.add(key);
    nextCats.push(c);
  };

  const pendingTags: string[] = [];
  const unrecognized: string[] = [];
  const reviewItems: Array<{ raw: string; note: string }> = [];
  const appliedRules: Array<{ raw: string; targets: string[]; tagsAdded: string[] }> = [];

  for (const rawCat of beforeCategories) {
    const res = resolveSingleCategory(rawCat, config);
    if (res.matchType === "canonical") {
      pushCat(res.targets[0]);
    } else if (res.matchType === "alias") {
      for (const t of res.targets) pushCat(t);
      pendingTags.push(...res.tags);
      appliedRules.push({
        raw: rawCat,
        targets: res.targets,
        tagsAdded: res.tags,
      });
      if (res.needsReview && res.reviewNote) {
        reviewItems.push({ raw: rawCat, note: res.reviewNote });
      }
    } else if (res.normalized) {
      // Keep unrecognized value untouched in nextCats so no data is ever lost silently!
      pushCat(res.normalized);
      unrecognized.push(res.normalized);
      reviewItems.push({ raw: rawCat, note: res.reviewNote || "קטגוריה לא מוכרת" });
    }
  }

  const { merged: mergedTags, added: tagsToAdd } = mergeTagsDedupe(existingTags, pendingTags);
  const primaryCategory = nextCats[0] || "";

  let rawJsonParsed: string[] | null = null;
  if (input.categories_json != null) {
    try {
      const p = JSON.parse(String(input.categories_json));
      if (Array.isArray(p)) rawJsonParsed = p.map((x) => String(x ?? "").trim()).filter(Boolean);
    } catch {
      rawJsonParsed = null;
    }
  }

  const jsonDiffers =
    rawJsonParsed === null
      ? nextCats.length > 0
      : rawJsonParsed.length !== nextCats.length ||
        rawJsonParsed.some((v, idx) => v !== nextCats[idx]);

  const changed =
    beforeCategory !== primaryCategory || jsonDiffers || tagsToAdd.length > 0;

  return {
    beforeCategory,
    beforeCategories,
    categories: nextCats,
    primaryCategory,
    tagsToAdd,
    mergedTags,
    changed,
    unrecognized,
    reviewItems,
    appliedRules,
  };
}

/**
 * Classifies legacy import rows tagged "אמונה ומוסר" by clear Torah keywords.
 */
const EMUNA_KEYWORDS = [
  "אמונה", "בטחון", "ביטחון", "מחשבה", "השקפה", "כוונה", "כוזרי", "מורה נבוכים",
  "עיקרים", "דעת תבונות", "אורות", "שמונה פרקים", "יסוד", "פילוסופיה", "שכר ועונש",
  "עולם הבא", "השגחה", "בחירה", "גאולה", "נצח", "מהר״ל", "מהר\"ל", "דרך ה׳", "דרך השם",
];
const MUSAR_KEYWORDS = [
  "מוסר", "מידות", "מידה", "מסילת ישרים", "חובות הלבבות", "אורחות צדיקים", "שערי תשובה",
  "תשובה", "ענוה", "ענווה", "כעס", "גאווה", "לשון הרע", "שמירת הלשון", "חפץ חיים",
  "הנהגות", "יראה", "קדושה", "תיקון", "הליכות", "דרך ארץ", "פלא יועץ", "מנורת המאור",
];

export function classifyLegacyEmunaMusar(text: {
  title?: string | null;
  raw_text?: string | null;
  notes?: string | null;
  tags?: string | null;
}): {
  suggested: "אמונה ומחשבה" | "מוסר ומידות" | "both";
  matchedKeywords: string[];
} {
  const hay = normalizeCategoryQuotes(
    [text.title, text.raw_text, text.notes, text.tags].filter(Boolean).join(" ")
  );
  const emunaHits = EMUNA_KEYWORDS.filter((kw) => hay.includes(normalizeCategoryQuotes(kw)));
  const musarHits = MUSAR_KEYWORDS.filter((kw) => hay.includes(normalizeCategoryQuotes(kw)));
  const matchedKeywords = Array.from(new Set([...emunaHits, ...musarHits]));

  if (emunaHits.length > 0 && musarHits.length === 0) {
    return { suggested: "אמונה ומחשבה", matchedKeywords };
  }
  if (musarHits.length > 0 && emunaHits.length === 0) {
    return { suggested: "מוסר ומידות", matchedKeywords };
  }
  return { suggested: "both", matchedKeywords };
}

/**
 * Generates the dynamic system prompt instruction enforcing canonical categories only.
 */
export function buildTaxonomyPromptBlock(config: CategoryTaxonomyConfig): string {
  const ordered = [...config.categories].sort((x, y) => x.order - y.order);
  const listStr = ordered.map((c) => c.name).join(" | ");
  return [
    "",
    "",
    "[טקסונומיית קטגוריות קבועה — חובה מוחלטת]:",
    `בחר בשדות category ו-categories אך ורק מתוך רשימת הקטגוריות הבאה (${ordered.length} קטגוריות תקניות):`,
    listStr,
    "איסור מוחלט להמציא קטגוריות חדשות, להוסיף קידומת 'ספרי', או לשלב שני נושאים במחרוזת אחת (לדוגמה במקום 'שו״ת והלכה' החזר categories: [\"שו״ת\", \"הלכה\"]).",
    "השתמש תמיד בגרשיים עבריים (״ ו-׳) ולא בגרשיים ישרים. תתי-נושאים ספציפיים (כגון שבת, כשרות, אורח חיים, ראשונים, אחרונים, מסכת אבות, שמות מחברים/הוצאות) הכנס לשדה tags בלבד ולא ל-category.",
  ].join("\n");
}
