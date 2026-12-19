import {
  escapeRegExpCanon,
  extractVolumeNumberIndex,
  formatHebrewGlobalNumber,
  HEBREW_ORDINAL_WORDS,
  hebrewGematriya,
  normalizeCanonInput,
  numberToHebrewGematriya,
  parseHebrewOrdinalWord,
  torahSubSeriesRank,
} from "./gematriaAndCanon.ts";

// =========================================================================
// Direct Multi-Author Model & Rabbinic Honorific Normalization (Desktop + Mobile)
// =========================================================================

export const RABBINIC_HONORIFIC_TOKENS = new Set<string>([
  "הרהג", "הרהצ", "הרהח", "אדמור", "זצוקללהה", "זצוקל", "מוהרר", "מוהרא", "מוהרי", "מוהראש",
  "הגאון", "רבינו", "רבנו", "החכם", "המחבר", "הקדוש", "מרן", "הרב", "רבי", "כק", "רב",
  "זצל", "זל", "שליטא", "עה", "זתע", "היד", "תנצבה", "נע", "זיעא", "עיו", "היו",
]);

export function cleanRabbinicTitles(name: string): string {
  if (!name) return "";
  const s = String(name)
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["״׳'`\u2018\u2019\u201C\u201D]/g, "")
    .replace(/[\-\u05BE\u2013\u2014,]/g, " ")
    .replace(/עוד יוסף חי/g, " ");
  const tokens = s
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t && !RABBINIC_HONORIFIC_TOKENS.has(t.toLowerCase()));
  return tokens.join(" ");
}

const AUTHOR_FINAL_LETTERS: Record<string, string> = {
  ך: "כ",
  ם: "מ",
  ן: "נ",
  ף: "פ",
  ץ: "צ",
};

export function normalizeAuthorFilterKey(name: string): string {
  const cleaned = cleanRabbinicTitles(String(name || ""));
  const base = (cleaned || String(name || ""))
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["״׳'`\u2018\u2019\u201C\u201D\-_.]/g, "")
    .toLowerCase()
    .trim();
  let out = "";
  for (const ch of base) {
    out += AUTHOR_FINAL_LETTERS[ch] ?? ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

export interface AuthorParenthesesInfo {
  baseRaw: string;
  baseKey: string;
  baseAltKey: string;
  parensRaw: string[];
  parenKeys: string[];
  parenAltKeys: string[];
  parenSignature: string;
  hasParentheses: boolean;
}

function stripLeadingHeForAuthorAlias(key: string): string {
  const clean = String(key || "").trim();
  if (clean.startsWith("ה") && clean.length >= 4 && !clean.includes(" ")) {
    return clean.slice(1);
  }
  if (clean.startsWith("ה") && clean.length >= 5) {
    return clean.slice(1);
  }
  return clean;
}

function normalizeAuthorCompareSegment(raw: string): string {
  const cleanedRaw = String(raw || "")
    .replace(/[()\[\]{}.,:;!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleanedRaw) return "";
  return normalizeAuthorFilterKey(cleanedRaw)
    .replace(/[()\[\]{}.,:;!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function decomposeAuthorParentheses(raw: string): AuthorParenthesesInfo {
  const input = String(raw || "").replace(/\s+/g, " ").trim();
  const parensRaw: string[] = [];
  const re = /\(([^()]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const inner = String(m[1] || "").replace(/\s+/g, " ").trim();
    if (inner) parensRaw.push(inner);
  }
  const baseRaw = input.replace(/\([^()]*\)/g, " ").replace(/\s+/g, " ").trim();
  const baseKey = normalizeAuthorCompareSegment(baseRaw);
  const baseAltKey = stripLeadingHeForAuthorAlias(baseKey);
  const parenKeys = parensRaw.map((p) => normalizeAuthorCompareSegment(p)).filter(Boolean);
  const parenAltKeys = parenKeys.map((p) => stripLeadingHeForAuthorAlias(p)).filter(Boolean);
  const parenSignature = parenAltKeys.join("|");
  return {
    baseRaw,
    baseKey,
    baseAltKey,
    parensRaw,
    parenKeys,
    parenAltKeys,
    parenSignature,
    hasParentheses: parenKeys.length > 0,
  };
}

export function normalizeAuthorsList(rawAuthors: unknown[]): string[] {
  if (!Array.isArray(rawAuthors)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawAuthors) {
    const val = String(item ?? "").replace(/\s+/g, " ").trim();
    if (!val) continue;
    const dedupKey = val.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(val);
  }
  return out;
}

export function parseAuthorsJson(rawJson: unknown, fallbackAuthor?: unknown): string[] {
  if (Array.isArray(rawJson)) {
    const list = normalizeAuthorsList(rawJson);
    if (list.length > 0) return list;
  } else if (typeof rawJson === "string") {
    const trimmed = rawJson.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const list = normalizeAuthorsList(parsed);
          if (list.length > 0) return list;
        }
      } catch {}
    }
  }
  const fb = String(fallbackAuthor ?? "").replace(/\s+/g, " ").trim();
  return fb ? [fb] : [];
}

export function serializeAuthorsJson(rawAuthors: unknown[], fallbackAuthor?: unknown): string {
  const list = Array.isArray(rawAuthors) ? normalizeAuthorsList(rawAuthors) : [];
  if (list.length > 0) return JSON.stringify(list);
  const fb = String(fallbackAuthor ?? "").replace(/\s+/g, " ").trim();
  return fb ? JSON.stringify([fb]) : "[]";
}

export function joinAuthorsDisplay(rawAuthors: unknown[], fallbackAuthor?: unknown): string {
  const list = Array.isArray(rawAuthors) ? normalizeAuthorsList(rawAuthors) : [];
  if (list.length > 0) return list.join(", ");
  return String(fallbackAuthor ?? "").replace(/\s+/g, " ").trim();
}

export function resolveBookAuthors(book: {
  authors?: unknown;
  authors_json?: unknown;
  author?: unknown;
}): string[] {
  if (Array.isArray(book.authors)) {
    const direct = normalizeAuthorsList(book.authors);
    if (direct.length > 0) return direct;
  }
  return parseAuthorsJson(book.authors_json, book.author);
}

export function isMultiAuthorBook(book: {
  authors?: unknown;
  authors_json?: unknown;
  author?: unknown;
}): boolean {
  return resolveBookAuthors(book).length >= 2;
}

// =========================================================================
// Direct Multi-Title & Multi-Category Model (Desktop + Mobile)
// =========================================================================

export function normalizeTitlesList(rawTitles: unknown[]): string[] {
  if (!Array.isArray(rawTitles)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawTitles) {
    const val = String(item ?? "").replace(/\s+/g, " ").trim();
    if (!val) continue;
    const dedupKey = val.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(val);
  }
  return out;
}

export function parseTitlesJson(rawJson: unknown, fallbackTitle?: unknown): string[] {
  if (Array.isArray(rawJson)) {
    const list = normalizeTitlesList(rawJson);
    if (list.length > 0) return list;
  } else if (typeof rawJson === "string") {
    const trimmed = rawJson.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const list = normalizeTitlesList(parsed);
          if (list.length > 0) return list;
        }
      } catch {}
    }
  }
  const fb = String(fallbackTitle ?? "").replace(/\s+/g, " ").trim();
  return fb ? [fb] : [];
}

export function serializeTitlesJson(rawTitles: unknown[], fallbackTitle?: unknown): string {
  const list = Array.isArray(rawTitles) ? normalizeTitlesList(rawTitles) : [];
  if (list.length > 0) return JSON.stringify(list);
  const fb = String(fallbackTitle ?? "").replace(/\s+/g, " ").trim();
  return fb ? JSON.stringify([fb]) : "[]";
}

export function joinTitlesDisplay(rawTitles: unknown[], fallbackTitle?: unknown): string {
  const list = Array.isArray(rawTitles) ? normalizeTitlesList(rawTitles) : [];
  if (list.length > 0) return list.join(" · ");
  return String(fallbackTitle ?? "").replace(/\s+/g, " ").trim();
}

export function resolveBookTitles(book: {
  titles?: unknown;
  titles_json?: unknown;
  title?: unknown;
}): string[] {
  if (Array.isArray(book.titles)) {
    const direct = normalizeTitlesList(book.titles);
    if (direct.length > 0) return direct;
  }
  const parsed = parseTitlesJson(book.titles_json, book.title);
  const fb = String(book.title ?? "").replace(/\s+/g, " ").trim();
  if (fb && parsed.length > 0 && parsed[0].toLowerCase() !== fb.toLowerCase()) {
    return normalizeTitlesList([fb, ...parsed]);
  }
  return parsed;
}

export function isMultiTitleBook(book: {
  titles?: unknown;
  titles_json?: unknown;
  title?: unknown;
}): boolean {
  return resolveBookTitles(book).length >= 2;
}

export function formatExtraTitlesDisplay(book: {
  titles?: unknown;
  titles_json?: unknown;
  title?: unknown;
}): string[] {
  return resolveBookTitles(book).slice(1);
}

/**
 * Converts ASCII double/single quotes inside Hebrew category tokens to standard
 * Hebrew gershayim (״) and geresh (׳) to prevent split duplicates like שו\"ת vs שו״ת.
 */
export function normalizeCategoryPunctuation(raw: string): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([\u0590-\u05FF])"([\u0590-\u05FF])/g, "$1״$2")
    .replace(/([\u0590-\u05FF])'([\u0590-\u05FF])/g, "$1׳$2")
    .replace(/([\u0590-\u05FF])'(?=\s|$|[,;|)\]])/g, "$1׳");
}

export function normalizeCategoriesList(rawCategories: unknown[]): string[] {
  if (!Array.isArray(rawCategories)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawCategories) {
    const val = normalizeCategoryPunctuation(String(item ?? ""));
    if (!val) continue;
    const dedupKey = val.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(val);
  }
  return out;
}

export function parseCategoriesJson(rawJson: unknown, fallbackCategory?: unknown): string[] {
  if (Array.isArray(rawJson)) {
    const list = normalizeCategoriesList(rawJson);
    if (list.length > 0) return list;
  } else if (typeof rawJson === "string") {
    const trimmed = rawJson.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const list = normalizeCategoriesList(parsed);
          if (list.length > 0) return list;
        }
      } catch {}
    }
  }
  const fb = String(fallbackCategory ?? "").replace(/\s+/g, " ").trim();
  return fb ? [fb] : [];
}

export function serializeCategoriesJson(rawCategories: unknown[], fallbackCategory?: unknown): string {
  const list = Array.isArray(rawCategories) ? normalizeCategoriesList(rawCategories) : [];
  if (list.length > 0) return JSON.stringify(list);
  const fb = String(fallbackCategory ?? "").replace(/\s+/g, " ").trim();
  return fb ? JSON.stringify([fb]) : "[]";
}

export function joinCategoriesDisplay(rawCategories: unknown[], fallbackCategory?: unknown): string {
  const list = Array.isArray(rawCategories) ? normalizeCategoriesList(rawCategories) : [];
  if (list.length > 0) return list.join(", ");
  return String(fallbackCategory ?? "").replace(/\s+/g, " ").trim();
}

export function resolveBookCategories(book: {
  categories?: unknown;
  categories_json?: unknown;
  category?: unknown;
}): string[] {
  if (Array.isArray(book.categories)) {
    const direct = normalizeCategoriesList(book.categories);
    if (direct.length > 0) return direct;
  }
  const parsed = parseCategoriesJson(book.categories_json, book.category);
  const fb = String(book.category ?? "").replace(/\s+/g, " ").trim();
  if (fb && parsed.length > 0 && parsed[0].toLowerCase() !== fb.toLowerCase()) {
    return normalizeCategoriesList([fb, ...parsed]);
  }
  return parsed;
}

export function isMultiCategoryBook(book: {
  categories?: unknown;
  categories_json?: unknown;
  category?: unknown;
}): boolean {
  return resolveBookCategories(book).length >= 2;
}

// =========================================================================
// Honorific Recognition, Unified Author Label, Title Overlap & Volume Strip
// =========================================================================

const GENERIC_AUTHOR_LABELS = new Set<string>([
  "מספר מחברים",
  "מחברים שונים",
  "כמה מחברים",
  "קבוצת מחברים",
  "מחברים רבים",
  "ללא מחבר",
  "לא ידוע",
  "מחבר לא ידוע",
  "אנונימי",
  "אלמוני",
  "בעילום שם",
  "עורכים שונים",
  "צוות מחברים",
  "צוות עורכים",
  "מלקטים שונים",
]);

const HONORIFIC_PREFIX_RE = /^(?:ר['׳]|הר['׳]|ר["״]ר|הר["״]ר|הרב|רבי|רב|מרן|רבנו|רבינו|הראי["״]?ה|הגאון|האדמו["״]?ר|אדמו["״]?ר|כ["״]?ק|הרה["״]?[גצחמק]|מוהר["״]?[ראי]?|הגר[א-ת]*["״]?[א-ת]+|ה?מהר[א-ת]*["״]?[א-ת]+|הר[מנשיל][א-ת]*["״]?[א-ת]+|החכם|הקדוש|הצדיק|הבעש["״]?ט|החת["״]?ם|החפץ חיים|הש["״]?ך|הט["״]?ז|המג["״]?א|המאירי|החינוך|הטור|החזון איש|הסטייפלר|רש["״]?י|רמב["״]?[םן]|רשב["״]?א|ריטב["״]?א|רא["״]?ש|רי["״]?ף)(?:\s|$)/;

const BASIC_HONORIFIC_PREFIX_RE = /^(?:הרב|רבי)\s+/;

const TRAILING_HONORIFIC_SUFFIX_RE = /(?:^|\s)(?:זצ["״]?ל|זצוק["״]?ל(?:להה)?|שליט["״]?א|ז["״]?ל|ע["״]?ה|הי["״]?ד|נ["״]?ע|זיע["״]?א|נ["״]?י|תנצב["״]?ה|ז["״]?ת|ע["״]?י|ה["״]?י)(?:[.,;:!?]*)$/;

export function hasAuthorHonorificOrGenericPrefix(name: string): boolean {
  const s = String(name || "").replace(/\s+/g, " ").trim();
  if (!s) return false;
  const normalizedGeneric = s
    .replace(/["״׳']/g, "")
    .replace(/[-_.,:;()\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (GENERIC_AUTHOR_LABELS.has(normalizedGeneric)) return true;
  if (HONORIFIC_PREFIX_RE.test(s)) return true;
  return false;
}

export function hasAuthorHonorificSuffix(name: string): boolean {
  const s = String(name || "").replace(/\s+/g, " ").trim();
  if (!s) return false;
  return TRAILING_HONORIFIC_SUFFIX_RE.test(s);
}

export function pickPreferredUnifiedAuthorLabel(
  variants: Map<string, number> | Array<[string, number]>
): string {
  const entries = Array.isArray(variants) ? variants : Array.from(variants.entries());
  let bestLabel = "";
  let bestTier = -1;
  let bestHasParens = -1;
  let bestCount = -1;
  for (const [rawLabel, cnt] of entries) {
    const label = String(rawLabel || "").trim();
    if (!label) continue;
    const cleanOfSuffix = !hasAuthorHonorificSuffix(label);
    const hasBasicHonorific = BASIC_HONORIFIC_PREFIX_RE.test(label);
    const hasOtherHonorific = !hasBasicHonorific && HONORIFIC_PREFIX_RE.test(label);
    const hasParens = decomposeAuthorParentheses(label).hasParentheses ? 1 : 0;
    let tier = 0;
    if (cleanOfSuffix && hasBasicHonorific) tier = 3;
    else if (cleanOfSuffix && hasOtherHonorific) tier = 2;
    else if (cleanOfSuffix) tier = 1;
    if (
      tier > bestTier ||
      (tier === bestTier && hasParens > bestHasParens) ||
      (tier === bestTier && hasParens === bestHasParens && cnt > bestCount) ||
      (tier === bestTier && hasParens === bestHasParens && cnt === bestCount && bestLabel && label.length < bestLabel.length)
    ) {
      bestTier = tier;
      bestHasParens = hasParens;
      bestCount = cnt;
      bestLabel = label;
    }
  }
  return bestLabel;
}

export function extractPartOrVolumeIndex(val: string | undefined | null): number | null {
  const s = String(val || "").trim();
  if (!s) return null;
  const direct = extractVolumeNumberIndex(s, null);
  if (direct != null) return direct;
  const cleaned = s
    .replace(/^(?:כרך|חלק|ספר|שער|פרק|מחברת|מהדורה|ח["״׳']|כ["״׳'])\s*/i, "")
    .replace(/["'״׳()\[\]]/g, "")
    .trim();
  const ordVal = parseHebrewOrdinalWord(cleaned);
  if (ordVal != null) return ordVal;
  if (HEBREW_ORDINAL_WORDS[cleaned] != null) return HEBREW_ORDINAL_WORDS[cleaned];
  const abbrMatch = s.match(/^(?:ח|כ)["״]([א-ת]{1,2})['׳]?$/);
  if (abbrMatch) {
    const g = hebrewGematriya(abbrMatch[1]);
    if (g > 0 && g <= 60) return g;
  }
  return null;
}

export function stripOverlappingVolumeFromTitle(
  title: string | undefined | null,
  volume: string | undefined | null
): { cleanedTitle: string; matchedSuffix: string | null } {
  const rawTitle = String(title || "").replace(/\s+/g, " ").trim();
  const rawVolume = String(volume || "").replace(/\s+/g, " ").trim();
  if (!rawTitle || !rawVolume) return { cleanedTitle: rawTitle, matchedSuffix: null };

  const volIdx = extractPartOrVolumeIndex(rawVolume);
  const normVolFull = normalizeCanonInput(rawVolume);
  const normVolBare = normalizeCanonInput(
    rawVolume.replace(/^(?:חלק|כרך|ספר|ח["״׳']|כ["״׳'])\s*/i, "")
  );

  const explicitMatch = rawTitle.match(
    /(?:[\s,\-–—·•:/]*\(?((?:חלק|כרך)\s+(?:ראשון|ראשונה|הראשון|הראשונה|שני|שניה|שנייה|השני|השניה|השנייה|שלישי|שלישית|השלישי|השלישית|רביעי|רביעית|הרביעי|הרביעית|חמישי|חמשי|חמישית|חמשית|החמישי|החמשי|החמישית|החמשית|שישי|ששי|שישית|ששית|השישי|הששי|השישית|הששית|שביעי|שביעית|השביעי|השביעית|שמיני|שמינית|השמיני|השמינית|תשיעי|תשיעית|התשיעי|התשיעית|עשירי|עשירית|העשירי|העשירית|[א-ת]{1,3}["״׳']?|\d{1,3}|[IVXivx]{1,5})|(?:ח|כ)["״][א-ת]{1,2}['׳]?)\)?\s*)$/
  );
  if (explicitMatch && explicitMatch[1]) {
    const suffixText = explicitMatch[1].trim();
    const cutIdx = rawTitle.length - explicitMatch[0].length;
    const prefix = rawTitle
      .slice(0, cutIdx)
      .replace(/[\s,\-–—·•:/(]+$/, "")
      .trim();
    if (prefix.length >= 2) {
      const sufIdx = extractPartOrVolumeIndex(suffixText);
      const normSuf = normalizeCanonInput(suffixText);
      const normSufBare = normalizeCanonInput(
        suffixText.replace(/^(?:חלק|כרך|ח["״׳']|כ["״׳'])\s*/i, "")
      );
      const overlaps =
        (volIdx != null && sufIdx != null && volIdx === sufIdx) ||
        (Boolean(normVolFull) &&
          Boolean(normSuf) &&
          (normVolFull === normSuf || (Boolean(normVolBare) && Boolean(normSufBare) && normVolBare === normSufBare)));
      if (overlaps) {
        return { cleanedTitle: prefix, matchedSuffix: suffixText };
      }
    }
  }

  const normTitleForSep = rawTitle.replace(/["״]/g, "\"").replace(/['׳]/g, "'");
  const normVolForSep = rawVolume.replace(/["״]/g, "\"").replace(/['׳]/g, "'");
  const escVol = escapeRegExpCanon(normVolForSep);
  if (escVol) {
    try {
      const sepRe = new RegExp("(?:\\s*[\\-–—·•:/]|\\s*\\()\\s*(" + escVol + ")\\)?\\s*$");
      const m = normTitleForSep.match(sepRe);
      if (m && m[1]) {
        const prefix = rawTitle
          .slice(0, rawTitle.length - m[0].length)
          .replace(/[\s,\-–—·•:/(]+$/, "")
          .trim();
        if (prefix.length >= 2 && torahSubSeriesRank(m[1]) === 999999) {
          return { cleanedTitle: prefix, matchedSuffix: m[1].trim() };
        }
      }
    } catch {}
  }

  return { cleanedTitle: rawTitle, matchedSuffix: null };
}

function normalizeTitleComparisonKey(s: string): string {
  return String(s || "")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["״׳'`\u2018\u2019\u201C\u201D()\[\]\-–—·•:/,]/g, " ")
    .replace(/^ספר\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isPurelyVolumeOrMetaTail(
  tail: string,
  context?: { volume?: string; sub_series?: string; set_name?: string }
): boolean {
  const t = tail.replace(/["״׳'`()\[\]\-–—·•:/,]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return true;
  if (/^(?:חלק|כרך|ספר|מהדורה|הוצאה)\b/.test(t) && t.split(" ").length <= 3) return true;
  if (extractPartOrVolumeIndex(t) != null) return true;
  const cmpTail = normalizeTitleComparisonKey(t);
  if (context?.volume && cmpTail === normalizeTitleComparisonKey(context.volume)) return true;
  if (context?.sub_series && cmpTail === normalizeTitleComparisonKey(context.sub_series)) return true;
  if (context?.set_name && cmpTail === normalizeTitleComparisonKey(context.set_name)) return true;
  return false;
}

export function detectRedundantTitleOverlap(
  rawTitles: unknown[],
  context?: { volume?: string; sub_series?: string; set_name?: string }
): { hasSuggestion: boolean; cleanedTitles: string[]; reason?: string } {
  const baseList = normalizeTitlesList(rawTitles);
  if (baseList.length <= 1) {
    return { hasSuggestion: false, cleanedTitles: baseList };
  }

  const keys = baseList.map((t) => normalizeTitleComparisonKey(t));
  const dropIndices = new Set<number>();

  for (let i = 0; i < baseList.length; i++) {
    if (dropIndices.has(i)) continue;
    for (let j = i + 1; j < baseList.length; j++) {
      if (dropIndices.has(j)) continue;
      const ki = keys[i];
      const kj = keys[j];
      if (!ki || !kj) continue;

      if (ki === kj) {
        dropIndices.add(j);
        continue;
      }

      const iContainsJ = ki.startsWith(kj + " ");
      const jContainsI = kj.startsWith(ki + " ");
      if (!iContainsJ && !jContainsI) continue;

      const tail = iContainsJ ? ki.slice(kj.length).trim() : kj.slice(ki.length).trim();
      if (!tail) continue;

      if (/^(?:ו(?:ספר|חיבור|קונטרס|שו["״]?ת|פירוש|חידושי)|עם\s+(?:פירוש|ספר|ביאור|הגהות))\b/.test(tail)) {
        continue;
      }

      if (isPurelyVolumeOrMetaTail(tail, context)) {
        if (iContainsJ) {
          dropIndices.add(i);
          break;
        } else {
          dropIndices.add(j);
          continue;
        }
      }

      dropIndices.add(j);
    }
  }

  if (dropIndices.size === 0) {
    return { hasSuggestion: false, cleanedTitles: baseList };
  }

  const cleanedTitles = baseList.filter((_, idx) => !dropIndices.has(idx));
  return {
    hasSuggestion: true,
    cleanedTitles: cleanedTitles.length > 0 ? cleanedTitles : [baseList[0]],
    reason: "זוהו שמות ספרים חופפים מאותו חיבור ברשימת השמות",
  };
}

export function dedupeRedundantTitles(
  rawTitles: unknown[],
  context?: { volume?: string; sub_series?: string; set_name?: string }
): string[] {
  return detectRedundantTitleOverlap(rawTitles, context).cleanedTitles;
}

function normalizeExtractedPartLabel(partLabel: string): string {
  const clean = String(partLabel || "").replace(/\s+/g, " ").trim();
  const m = clean.match(/^(חלק|כרך)\s+([א-ת]{1,3})$/);
  if (m) {
    const prefix = m[1];
    const letters = m[2];
    if (HEBREW_ORDINAL_WORDS[letters] == null) {
      const g = hebrewGematriya(letters);
      if (g > 0 && g <= 999 && numberToHebrewGematriya(g) === letters) {
        const formatted = formatHebrewGlobalNumber(g);
        if (formatted) return `${prefix} ${formatted}`;
      }
    }
  }
  const abbr = clean.match(/^(ח|כ)["״]([א-ת]{1,2})['׳]?$/);
  if (abbr) {
    const prefix = abbr[1] === "ח" ? "חלק" : "כרך";
    const letters = abbr[2];
    const g = hebrewGematriya(letters);
    if (g > 0 && g <= 999 && numberToHebrewGematriya(g) === letters) {
      const formatted = formatHebrewGlobalNumber(g);
      if (formatted) return `${prefix} ${formatted}`;
    }
  }
  return clean;
}

/**
 * Separates a trailing volume/part qualifier (e.g. "חלק ג", "כרך ב׳") that was erroneously appended
 * onto sub_series (e.g. sub_series="זרעים חלק ג", volume="ג׳" -> sub_series="זרעים", volume="חלק ג׳").
 * Preserves topical names such as "... פרק ד" or "ספר המדע" intact.
 */
export function splitTrailingVolumeFromSubSeries(
  subSeries: string | undefined | null,
  volume: string | undefined | null
): { subSeries: string; volume: string } {
  const rawSub = String(subSeries || "").replace(/\s+/g, " ").trim();
  const rawVol = String(volume || "").replace(/\s+/g, " ").trim();
  if (!rawSub) return { subSeries: rawSub, volume: rawVol };

  const m = rawSub.match(
    /(?:^|[\s,\-–—·•:/]+)\(?((?:חלק|כרך)\s+(?:ראשון|ראשונה|הראשון|הראשונה|שני|שניה|שנייה|השני|השניה|השנייה|שלישי|שלישית|השלישי|השלישית|רביעי|רביעית|הרביעי|הרביעית|חמישי|חמשי|חמישית|חמשית|החמישי|החמשי|החמישית|החמשית|שישי|ששי|שישית|ששית|השישי|הששי|השישית|הששית|שביעי|שביעית|השביעי|השביעית|שמיני|שמינית|השמיני|השמינית|תשיעי|תשיעית|התשיעי|התשיעית|עשירי|עשירית|העשירי|העשירית|[א-ת]{1,3}["״׳']?|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?|[IVXivx]{1,5})|(?:ח|כ)["״][א-ת]{1,2}['׳]?)\)?\s*$/
  );
  if (!m || !m[1]) {
    return { subSeries: rawSub, volume: rawVol };
  }

  const cutIdx = rawSub.length - m[0].length;
  const cleanPrefix = rawSub.slice(0, cutIdx).replace(/[\s,\-–—·•:/(]+$/, "").trim();
  if (cleanPrefix.length < 2) {
    return { subSeries: rawSub, volume: rawVol };
  }

  const extractedPart = normalizeExtractedPartLabel(m[1]);
  if (!rawVol) {
    return { subSeries: cleanPrefix, volume: extractedPart };
  }

  const volIdx = extractPartOrVolumeIndex(rawVol);
  const partIdx = extractPartOrVolumeIndex(extractedPart);
  const normVolFull = normalizeCanonInput(rawVol);
  const normPartFull = normalizeCanonInput(extractedPart);
  const normVolBare = normalizeCanonInput(rawVol.replace(/^(?:חלק|כרך|ספר|ח["״׳']|כ["״׳'])\s*/i, ""));
  const normPartBare = normalizeCanonInput(extractedPart.replace(/^(?:חלק|כרך|ספר|ח["״׳']|כ["״׳'])\s*/i, ""));

  const overlaps =
    (volIdx != null && partIdx != null && volIdx === partIdx) ||
    (Boolean(normVolFull) &&
      Boolean(normPartFull) &&
      (normVolFull === normPartFull || (Boolean(normVolBare) && Boolean(normPartBare) && normVolBare === normPartBare)));

  if (overlaps) {
    return { subSeries: cleanPrefix, volume: extractedPart };
  }
  return { subSeries: rawSub, volume: rawVol };
}

/**
 * Strips an overlapping sub_series suffix from a book title when sub_series is already stored
 * in its dedicated field (e.g. title="תורה שלמה - לך לך", sub_series="לך לך" -> title="תורה שלמה").
 */
export function stripOverlappingSubSeriesFromTitle(
  title: string | undefined | null,
  subSeries: string | undefined | null,
  setName?: string | undefined | null
): string {
  const rawTitle = String(title || "").replace(/\s+/g, " ").trim();
  const rawSub = String(subSeries || "").replace(/\s+/g, " ").trim();
  const rawSet = String(setName || "").replace(/\s+/g, " ").trim();
  if (!rawTitle || !rawSub) return rawTitle;

  const normTitle = normalizeCanonInput(rawTitle);
  const normSub = normalizeCanonInput(rawSub);
  const normSet = normalizeCanonInput(rawSet);
  if (!normTitle || !normSub) return rawTitle;
  if (normSet && normTitle === normSet) return rawTitle;
  if (normTitle === normSub) return rawSet || rawTitle;

  // Strip optional trailing volume suffix first before checking structural separator + sub_series
  const normQuotesTitle = rawTitle.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const normQuotesSub = rawSub.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const escSub = escapeRegExpCanon(normQuotesSub);
  if (escSub && normSub.length >= 2) {
    try {
      const sepSubRe = new RegExp(
        "(?:[\\-–—·•:/]|\\()\\s*" +
          escSub +
          "(?:\\)?\\s*(?:[\\-–—·•:/(\\s]+(?:(?:חלק|כרך|ספר)\\s+(?:[א-ת]{1,3}['\"]?|\\d{1,3}|[IVXivx]{1,5})|\\((?:(?:חלק|כרך|ספר)\\s+)?(?:[א-ת]{1,3}['\"]?|\\d{1,3}|[IVXivx]{1,5})\\)))?\\s*$"
      );
      const m = normQuotesTitle.match(sepSubRe);
      if (m) {
        const prefix = rawTitle
          .slice(0, rawTitle.length - m[0].length)
          .replace(/[\s,\-–—·•:/(]+$/, "")
          .trim();
        if (prefix.length >= 2) {
          if (!normSet) return prefix;
          const normPref = normalizeCanonInput(prefix);
          if (normPref === normSet || normPref.startsWith(normSet) || normSet.startsWith(normPref)) {
            return prefix;
          }
        }
      }
    } catch {}
  }

  if (normSet && normTitle.startsWith(normSet + " ")) {
    const rest = normTitle.slice(normSet.length).trim();
    if (rest === normSub) {
      return rawSet;
    }
  }

  return rawTitle;
}
