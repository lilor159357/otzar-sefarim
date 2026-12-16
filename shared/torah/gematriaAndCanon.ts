export interface VolumeNotationRule {
  symbol: string;
  rank: number;
  label?: string;
}

export const GEMATRIYA_MAP: Record<string, number> = {
  א: 1, ב: 2, ג: 3, ד: 4, ה: 5, ו: 6, ז: 7, ח: 8, ט: 9,
  י: 10, כ: 20, ך: 20, ל: 30, מ: 40, ם: 40, נ: 50, ן: 50,
  ס: 60, ע: 70, פ: 80, ף: 80, צ: 90, ץ: 90, ק: 100, ר: 200, ש: 300, ת: 400,
};

export function hebrewGematriya(str: string): number {
  if (!str) return 0;
  const clean = str.replace(/["'״׳\s]/g, "").trim();
  if (!clean) return 0;
  let sum = 0;
  for (const ch of clean) {
    if (GEMATRIYA_MAP[ch]) {
      sum += GEMATRIYA_MAP[ch];
    } else {
      return 0;
    }
  }
  return sum;
}

export function numberToHebrewGematriya(num: number): string {
  if (!Number.isFinite(num) || num <= 0 || num > 999) return String(num);
  const hundreds = ["", "ק", "ר", "ש", "ת", "תק", "תר", "תש", "תת", "תתק"];
  const tens = ["", "י", "כ", "ל", "מ", "נ", "ס", "ע", "פ", "צ"];
  const ones = ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"];
  const h = Math.floor(num / 100);
  const rem = num % 100;
  if (rem === 15) return hundreds[h] + "טו";
  if (rem === 16) return hundreds[h] + "טז";
  const t = Math.floor(rem / 10);
  const o = rem % 10;
  return hundreds[h] + tens[t] + ones[o];
}

export function formatHebrewGlobalNumber(num: number | null | undefined): string {
  if (num == null) return "";
  const n = Math.round(Number(num));
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n > 999) return String(n);
  const letters = numberToHebrewGematriya(n);
  if (!letters) return String(n);
  if (letters.length === 1) return `${letters}׳`;
  return `${letters.slice(0, -1)}״${letters.slice(-1)}`;
}

function normalizeFinalHebrewLetters(letters: string): string {
  return letters
    .replace(/ך/g, "כ")
    .replace(/ם/g, "מ")
    .replace(/ן/g, "נ")
    .replace(/ף/g, "פ")
    .replace(/ץ/g, "צ");
}

export interface GlobalNumberRange {
  start: number;
  end: number | null;
}

const MAX_GLOBAL_NUMBER_RANGE_SPAN = 25;

function parseSingleGlobalNumberToken(rawToken: string): number | null {
  let s = String(rawToken || "").trim();
  if (!s) return null;
  s = s.replace(/^(?:כרך|חלק|מספר|מס[׳']?)\s+/i, "").replace(/^#+/, "").trim();
  if (!s || /\s/.test(s)) return null;
  if (/^\d{1,4}$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 && n <= 999 ? Math.round(n) : null;
  }
  const letters = normalizeFinalHebrewLetters(s.replace(/["'״׳]/g, ""));
  if (!/^[א-ת]{1,4}$/.test(letters)) return null;
  const val = hebrewGematriya(letters);
  if (val <= 0 || val > 999) return null;
  const canonical = numberToHebrewGematriya(val);
  if (letters === canonical) return val;
  const rem = val % 100;
  if (rem === 15 && canonical.endsWith("טו") && letters === canonical.slice(0, -2) + "יה") return val;
  if (rem === 16 && canonical.endsWith("טז") && letters === canonical.slice(0, -2) + "יו") return val;
  return null;
}

export function normalizeGlobalNumberRange(
  startRaw: unknown,
  endRaw?: unknown
): GlobalNumberRange | null {
  if (startRaw == null || startRaw === "") return null;
  if (typeof startRaw === "string" && (endRaw == null || endRaw === "")) {
    const parsed = parseGlobalNumberRangeInput(startRaw);
    if (parsed) return parsed;
  }
  const startNum = typeof startRaw === "number" ? Math.round(startRaw) : parseSingleGlobalNumberToken(String(startRaw));
  if (startNum == null || !Number.isFinite(startNum) || startNum <= 0 || startNum > 999) {
    return null;
  }
  if (endRaw == null || endRaw === "") {
    return { start: startNum, end: null };
  }
  const endNum = typeof endRaw === "number" ? Math.round(endRaw) : parseSingleGlobalNumberToken(String(endRaw));
  if (endNum == null || !Number.isFinite(endNum) || endNum <= 0 || endNum > 999) {
    return { start: startNum, end: null };
  }
  if (endNum === startNum) {
    return { start: startNum, end: null };
  }
  const start = Math.min(startNum, endNum);
  const end = Math.max(startNum, endNum);
  if (end - start > MAX_GLOBAL_NUMBER_RANGE_SPAN) {
    return { start, end: null };
  }
  return { start, end };
}

export function formatHebrewGlobalRange(
  start: number | null | undefined,
  end?: number | null | undefined
): string {
  const startStr = formatHebrewGlobalNumber(start);
  if (!startStr) return "";
  if (end == null) return startStr;
  const sNum = Math.round(Number(start));
  const eNum = Math.round(Number(end));
  if (!Number.isFinite(eNum) || eNum <= sNum || eNum - sNum > MAX_GLOBAL_NUMBER_RANGE_SPAN) {
    return startStr;
  }
  const endStr = formatHebrewGlobalNumber(eNum);
  return endStr ? `${startStr}–${endStr}` : startStr;
}

/**
 * Parses a single global number or contiguous range (e.g. "ג", "4", "ד-ה", "ד׳–ה׳", "4-5", "ד, ה", "א, ב, ג").
 * Reversed dash ranges (e.g. "ה-ד") are normalized to start..end.
 * Non-contiguous comma lists (e.g. "א, ג") return null so gaps are never falsely marked as covered.
 */
export function parseGlobalNumberRangeInput(
  raw: string | number | null | undefined
): GlobalNumberRange | null {
  if (raw == null) return null;
  if (typeof raw === "number") {
    const n = Math.round(raw);
    return Number.isFinite(n) && n > 0 && n <= 999 ? { start: n, end: null } : null;
  }
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/^(?:כרכים|חלקים|כרך|חלק|מספר|מס[׳']?)\s+/i, "").replace(/^#+/, "").trim();
  if (!s) return null;

  const isDigitToken = (tok: string) => /^\d+$/.test(tok.replace(/^(?:כרך|חלק|מספר|מס[׳']?)\s+/i, "").replace(/^#+/, "").trim());

  if (/[-–—]/.test(s)) {
    const parts = s.split(/\s*[-–—]+\s*/).filter(Boolean);
    if (parts.length !== 2) return null;
    if (isDigitToken(parts[0]) !== isDigitToken(parts[1])) return null;
    const a = parseSingleGlobalNumberToken(parts[0]);
    const b = parseSingleGlobalNumberToken(parts[1]);
    if (a == null || b == null) return null;
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    if (end - start > MAX_GLOBAL_NUMBER_RANGE_SPAN) return null;
    return { start, end: end > start ? end : null };
  }

  if (/[,،]/.test(s)) {
    const parts = s.split(/\s*[,،]+\s*/).filter(Boolean);
    if (parts.length < 2) return null;
    const nums: number[] = [];
    for (const p of parts) {
      const n = parseSingleGlobalNumberToken(p);
      if (n == null) return null;
      nums.push(n);
    }
    const uniqueSorted = Array.from(new Set(nums)).sort((x, y) => x - y);
    if (uniqueSorted.length === 1) {
      return { start: uniqueSorted[0], end: null };
    }
    for (let i = 1; i < uniqueSorted.length; i++) {
      if (uniqueSorted[i] !== uniqueSorted[i - 1] + 1) {
        return null;
      }
    }
    const start = uniqueSorted[0];
    const end = uniqueSorted[uniqueSorted.length - 1];
    if (end - start > MAX_GLOBAL_NUMBER_RANGE_SPAN) return null;
    return { start, end };
  }

  const single = parseSingleGlobalNumberToken(s);
  return single != null ? { start: single, end: null } : null;
}

export function parseGlobalNumberInput(raw: string | number | null | undefined): number | null {
  return parseGlobalNumberRangeInput(raw)?.start ?? null;
}

export function parseVolumeNotationRules(raw: unknown): VolumeNotationRule[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "string" && raw.trim()) {
    try {
      const p = JSON.parse(raw);
      if (Array.isArray(p)) list = p;
    } catch {
      return [];
    }
  }
  const out: VolumeNotationRule[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const symbol = String(rec.symbol || "").trim();
    const rank = Number(rec.rank);
    const label = rec.label ? String(rec.label).trim() : undefined;
    if (symbol && Number.isFinite(rank)) {
      out.push({ symbol, rank, ...(label ? { label } : {}) });
    }
  }
  out.sort((a, b) => b.symbol.length - a.symbol.length);
  return out;
}

const ROMAN_MAP: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };

export function collapseDashesWithSpaces(input: string): string {
  if (!/[-–—]/.test(input)) return input;
  const parts = input.split(/[-–—]+/);
  return parts
    .map((part, idx) => {
      let p = part;
      if (idx > 0) p = p.trimStart();
      if (idx < parts.length - 1) p = p.trimEnd();
      return p;
    })
    .join("-");
}

export function parseRomanNumeral(raw: string): number {
  let s = raw.trim().toUpperCase();
  while (s.length > 0 && (s.endsWith(".") || s.endsWith(")") || s.endsWith("]"))) {
    s = s.slice(0, -1);
  }
  if (!/^[IVXLC]{1,7}$/.test(s)) return 0;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = ROMAN_MAP[s[i]] || 0;
    const next = ROMAN_MAP[s[i + 1]] || 0;
    if (!cur) return 0;
    total += cur < next ? -cur : cur;
  }
  return total > 0 && total <= 100 ? total : 0;
}

export const HEBREW_ORDINAL_WORDS: Record<string, number> = {
  ראשון: 1,
  ראשונה: 1,
  הראשון: 1,
  הראשונה: 1,
  שני: 2,
  שניה: 2,
  שנייה: 2,
  השני: 2,
  השניה: 2,
  השנייה: 2,
  שלישי: 3,
  שלישית: 3,
  השלישי: 3,
  השלישית: 3,
  רביעי: 4,
  רביעית: 4,
  הרביעי: 4,
  הרביעית: 4,
  חמישי: 5,
  חמשי: 5,
  חמישית: 5,
  חמשית: 5,
  החמישי: 5,
  החמשי: 5,
  החמישית: 5,
  החמשית: 5,
  שישי: 6,
  ששי: 6,
  שישית: 6,
  ששית: 6,
  השישי: 6,
  הששי: 6,
  השישית: 6,
  הששית: 6,
  שביעי: 7,
  שביעית: 7,
  השביעי: 7,
  השביעית: 7,
  שמיני: 8,
  שמינית: 8,
  השמיני: 8,
  השמינית: 8,
  תשיעי: 9,
  תשיעית: 9,
  התשיעי: 9,
  התשיעית: 9,
  עשירי: 10,
  עשירית: 10,
  העשירי: 10,
  העשירית: 10,
};

const HEBREW_ORDINAL_WORDS_BY_VALUE = new Map<number, string[]>();
for (const [word, num] of Object.entries(HEBREW_ORDINAL_WORDS)) {
  const list = HEBREW_ORDINAL_WORDS_BY_VALUE.get(num) || [];
  list.push(word);
  HEBREW_ORDINAL_WORDS_BY_VALUE.set(num, list);
}

export function getHebrewOrdinalWordsForNumber(num: number): string[] {
  return HEBREW_ORDINAL_WORDS_BY_VALUE.get(num) || [];
}

export function parseHebrewOrdinalWord(raw: unknown): number | null {
  if (raw == null) return null;
  const token = String(raw)
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'״׳()[\]]/g, "")
    .trim();
  if (!token || /\s/.test(token)) return null;
  return HEBREW_ORDINAL_WORDS[token] ?? null;
}

const VOLUME_UNIT_PREFIX_RE =
  /^(?:כרך|חלק|ספר|שער|פרק|מחברת|מהדורה|כ['"״׳]|ח['"״׳])\s+/i;

export const TORAH_CANONICAL_ENTRIES: Array<[string, number, boolean?]> = [
  // Combined multi-Seder volumes (exact match, checked BEFORE single Masechet like "טהרות")
  ["זרעים מועד", 11000, true],
  ["נשים נזיקין", 14500, true],
  ["קדשים טהרות", 19000, true],
  ["קודשים טהרות", 19000, true],

  // 63 Masechtot (Mishnah / Shas) - checked BEFORE generic Seder names
  // Seder Zeraim (10000 - 11999)
  ["ברכות", 10010],
  ["פאה", 10020],
  ["דמאי", 10030],
  ["כלאים", 10040],
  ["כלאיים", 10040],
  ["שביעית", 10050],
  ["תרומות", 10060],
  ["מעשר שני", 10080],
  ["מעשרות", 10070],
  ["חלה", 10090],
  ["ערלה", 10100],
  ["בכורים", 10110],
  ["ביכורים", 10110],

  // Seder Moed (12000 - 13999)
  ["שבת", 12010],
  ["עירובין", 12020],
  ["ערובין", 12020],
  ["פסחים", 12030],
  ["שקלים", 12040],
  ["יומא", 12050],
  ["סוכה", 12060],
  ["ביצה", 12070],
  ["ראש השנה", 12080],
  ["תענית", 12090],
  ["מגילה", 12100],
  ["מועד קטן", 12110],
  ["חגיגה", 12120],

  // Seder Nashim (14000 - 15999)
  ["יבמות", 14010],
  ["כתובות", 14020],
  ["נדרים", 14030],
  ["נזיר", 14040],
  ["סוטה", 14050],
  ["גיטין", 14060],
  ["קידושין", 14070],

  // Seder Nezikin (16000 - 17999)
  ["בבא קמא", 16010],
  ["בבא מציעא", 16020],
  ["בבא בתרא", 16030],
  ["סנהדרין", 16040],
  ["מכות", 16050],
  ["שבועות", 16060],
  ["עדיות", 16070],
  ["עדויות", 16070],
  ["עבודה זרה", 16080],
  ["פרקי אבות", 16090],
  ["אבות", 16090],
  ["הוריות", 16100],

  // Seder Kodashim (18000 - 19999)
  ["זבחים", 18010],
  ["מנחות", 18020],
  ["חולין", 18030],
  ["בכורות", 18040],
  ["ערכין", 18050],
  ["תמורה", 18060],
  ["כריתות", 18070],
  ["מעילה", 18080],
  ["תמיד", 18090],
  ["מידות", 18100],
  ["מדות", 18100],
  ["קינים", 18110],
  ["קנים", 18110],

  // Seder Taharot (20000 - 21999)
  ["כלים", 20010],
  ["אהלות", 20020],
  ["אוהלות", 20020],
  ["נגעים", 20030],
  ["פרה", 20040],
  ["טהרות", 20050],
  ["מקוואות", 20060],
  ["מקואות", 20060],
  ["נידה", 20070],
  ["נדה", 20070],
  ["מכשירין", 20080],
  ["זבים", 20090],
  ["טבול יום", 20100],
  ["ידיים", 20110],
  ["ידים", 20110],
  ["עוקצין", 20120],
  ["עוקצים", 20120],

  // Generic Sedarim (only matched if no specific Masechet above matched)
  ["סדר זרעים", 10000],
  ["סדר מועד", 12000],
  ["סדר נשים", 14000],
  ["סדר נזיקין", 16000],
  ["סדר קדשים", 18000],
  ["סדר קודשים", 18000],
  ["סדר טהרות", 20000],

  // Tur / Shulchan Aruch (30000 - 30999)
  ["אורח חיים", 30010],
  ["אוח", 30010],
  ["יורה דעה", 30020],
  ["יוד", 30020],
  ["אבן העזר", 30030],
  ["אהע", 30030],
  ["חושן משפט", 30040],
  ["חומ", 30040],

  // Rambam Mishneh Torah (40000 - 41999) - explicit "ספר ..." before bare Tanach/Seder names
  ["ספר המדע", 40010],
  ["ספר מדע", 40010],
  ["המדע", 40010],
  ["מדע", 40010],
  ["ספר אהבה", 40020],
  ["אהבה", 40020],
  ["ספר זמנים", 40030],
  ["זמנים", 40030],
  ["ספר נשים", 40040],
  ["ספר קדושה", 40050],
  ["קדושה", 40050],
  ["ספר הפלאה", 40060],
  ["הפלאה", 40060],
  ["ספר זרעים", 40070],
  ["ספר עבודה", 40080],
  ["עבודה", 40080],
  ["ספר קרבנות", 40090],
  ["קרבנות", 40090],
  ["ספר טהרה", 40100],
  ["טהרה", 40100],
  ["ספר נזיקין", 40110],
  ["ספר קניין", 40120],
  ["ספר קנין", 40120],
  ["קניין", 40120],
  ["קנין", 40120],
  ["ספר משפטים", 40130],
  ["ספר שופטים", 40140],

  // Bare Seder names (exact-match only so thematic titles like "הלכות מועד" or Rambam "ספר נשים" never collide)
  ["זרעים", 10000, true],
  ["מועד", 12000, true],
  ["נשים", 14000, true],
  ["נזיקין", 16000, true],
  ["קדשים", 18000, true],
  ["קודשים", 18000, true],

  // Chumashim & Parshiot (1000 - 1500)
  ["פרשת בראשית", 1001],
  ["פרשת נח", 1002],
  ["לך לך", 1003],
  ["וירא", 1004],
  ["חיי שרה", 1005],
  ["פרשת תולדות", 1006],
  ["ויצא", 1007],
  ["וישלח", 1008],
  ["וישב", 1009],
  ["מקץ", 1010],
  ["ויגש", 1011],
  ["ויחי", 1012],
  ["בראשית", 1000],

  ["פרשת שמות", 1101],
  ["וארא", 1102],
  ["פרשת בא", 1103],
  ["בשלח", 1104],
  ["יתרו", 1105],
  ["פרשת משפטים", 1106],
  ["פרשת תרומה", 1107],
  ["תצוה", 1108],
  ["תצווה", 1108],
  ["כי תשא", 1109],
  ["ויקהל", 1110],
  ["פקודי", 1111],
  ["שמות", 1100],

  ["פרשת ויקרא", 1201],
  ["פרשת צו", 1202],
  ["שמיני", 1203],
  ["תזריע", 1204],
  ["מצורע", 1205],
  ["אחרי מות", 1206],
  ["קדושים", 1207],
  ["אמור", 1208],
  ["בהר", 1209],
  ["בחוקותי", 1210],
  ["בחקתי", 1210],
  ["ויקרא", 1200],

  ["פרשת במדבר", 1301],
  ["נשא", 1302],
  ["בהעלותך", 1303],
  ["בהעלתך", 1303],
  ["שלח לך", 1304],
  ["פרשת שלח", 1304],
  ["קורח", 1305],
  ["קרח", 1305],
  ["חוקת", 1306],
  ["חקת", 1306],
  ["בלק", 1307],
  ["פינחס", 1308],
  ["פנחס", 1308],
  ["מטות", 1309],
  ["מסעי", 1310],
  ["במדבר", 1300],

  ["פרשת דברים", 1401],
  ["ואתחנן", 1402],
  ["עקב", 1403],
  ["ראה", 1404],
  ["פרשת שופטים", 1405],
  ["כי תצא", 1406],
  ["כי תבוא", 1407],
  ["כי תבא", 1407],
  ["ניצבים", 1408],
  ["נצבים", 1408],
  ["וילך", 1409],
  ["האזינו", 1410],
  ["וזאת הברכה", 1411],
  ["דברים", 1400],

  ["משפטים", 40130],

  // Nevi'im (2000 - 2999)
  ["יהושע", 2010],
  ["שופטים", 2020],
  ["שמואל ב", 2040],
  ["שמואל א", 2030],
  ["שמואל", 2030],
  ["מלכים ב", 2060],
  ["מלכים א", 2050],
  ["מלכים", 2050],
  ["ישעיהו", 2070],
  ["ישעיה", 2070],
  ["ירמיהו", 2080],
  ["ירמיה", 2080],
  ["יחזקאל", 2090],
  ["תרי עשר", 2100],
  ["הושע", 2110],
  ["יואל", 2120],
  ["עמוס", 2130],
  ["עובדיה", 2140],
  ["יונה", 2150],
  ["מיכה", 2160],
  ["נחום", 2170],
  ["חבקוק", 2180],
  ["צפניה", 2190],
  ["חגי", 2200],
  ["זכריה", 2210],
  ["מלאכי", 2220],

  // Ketuvim (3000 - 3999)
  ["תהילים", 3010],
  ["תהלים", 3010],
  ["משלי", 3020],
  ["איוב", 3030],
  ["חמש מגילות", 3040],
  ["שיר השירים", 3050],
  ["רות", 3060],
  ["איכה", 3070],
  ["קהלת", 3080],
  ["אסתר", 3090],
  ["דניאל", 3100],
  ["עזרא", 3110],
  ["נחמיה", 3120],
  ["דברי הימים ב", 3140],
  ["דברי הימים א", 3130],
  ["דברי הימים", 3130],

  // Back matter / Indices
  ["מפתחות", 95010],
  ["מפתח", 95010],
  ["השלמה", 95020],
  ["נספחים", 95030],
];

export const HEBREW_COLLATOR = new Intl.Collator("he");
export const HEBREW_NUMERIC_COLLATOR = new Intl.Collator("he", { numeric: true });
export const DEFAULT_NUMERIC_COLLATOR = new Intl.Collator(undefined, { numeric: true });

export function compareHebrewStrings(a: string, b: string): number {
  if (a === b) return 0;
  return HEBREW_COLLATOR.compare(a, b);
}

export function compareHebrewNumericStrings(a: string, b: string): number {
  if (a === b) return 0;
  return HEBREW_NUMERIC_COLLATOR.compare(a, b);
}

export function escapeRegExpCanon(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeCanonInput(raw: unknown): string {
  return String(raw || "")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'״׳]/g, "")
    .replace(/[\-_\/\\.,:;!?()\[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TORAH_CANONICAL_PATTERNS: Array<{ rank: number; re: RegExp }> = TORAH_CANONICAL_ENTRIES.map(
  ([term, rank, exactOnly]) => ({
    rank,
    re: exactOnly
      ? new RegExp(`^${escapeRegExpCanon(term)}$`)
      : new RegExp(`(?:^|\\s)${escapeRegExpCanon(term)}(?=$|\\s)`),
  })
);

const MAX_TORAH_RANK_CACHE = 4096;
const subSeriesRankCache = new Map<string, number>();
const naturalVolumeRankCache = new Map<string, number>();
const volumeIndexCache = new Map<string, number | null>();

function setBoundedCache<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= MAX_TORAH_RANK_CACHE) {
    cache.clear();
  }
  cache.set(key, value);
  return value;
}

export function torahSubSeriesRank(val: unknown): number {
  if (val == null) return 999999;
  const rawStr = String(val);
  if (!rawStr) return 999999;
  const rawCached = subSeriesRankCache.get(rawStr);
  if (rawCached !== undefined) return rawCached;
  const norm = normalizeCanonInput(rawStr);
  if (!norm) return setBoundedCache(subSeriesRankCache, rawStr, 999999);
  for (let i = 0; i < TORAH_CANONICAL_PATTERNS.length; i++) {
    const entry = TORAH_CANONICAL_PATTERNS[i];
    if (entry.re.test(norm)) {
      return setBoundedCache(subSeriesRankCache, rawStr, entry.rank);
    }
  }
  return setBoundedCache(subSeriesRankCache, rawStr, 999999);
}

export function torahNaturalVolumeRank(val: unknown, customRules?: VolumeNotationRule[]): number {
  if (!val) return 999999;
  const s = String(val).trim();
  if (!s) return 999999;
  const useCache = !customRules || customRules.length === 0;
  if (useCache) {
    const cached = naturalVolumeRankCache.get(s);
    if (cached !== undefined) return cached;
  }
  const rank = computeTorahNaturalVolumeRank(s, customRules);
  return useCache ? setBoundedCache(naturalVolumeRankCache, s, rank) : rank;
}

function computeTorahNaturalVolumeRank(s: string, customRules?: VolumeNotationRule[]): number {
  const prefixMatch = s.match(/^(חלק|כרך|ספר|מסכת|שער|פרק|מחברת|מהדורה|ח['"״׳]|כ['"״׳])\s*/i);
  const hadVolumeUnitPrefix = Boolean(
    prefixMatch && /^(?:חלק|כרך|ספר|שער|פרק|מחברת|מהדורה|ח['"״׳]|כ['"״׳])\s*/i.test(prefixMatch[0])
  );
  const stripped = prefixMatch ? s.slice(prefixMatch[0].length).trim() : s.trim();

  // 1. Custom user-defined notation rules take highest priority
  if (customRules && customRules.length > 0) {
    const lowerFull = s.toLowerCase();
    const lowerStripped = stripped.toLowerCase();
    for (const rule of customRules) {
      const sym = rule.symbol.trim().toLowerCase();
      if (!sym) continue;
      if (lowerFull === sym || lowerStripped === sym) {
        return rule.rank;
      }
    }
    for (const rule of customRules) {
      const sym = rule.symbol.trim().toLowerCase();
      if (!sym) continue;
      if (lowerStripped.includes(sym)) {
        return rule.rank;
      }
    }
  }

  // 2. Repeated symbolic markers (*, **, •, ••, ★, ●, etc.)
  const symbolRunMatch = stripped.match(/(\*+|•+|★+|✦+|●+|◆+|▪+|◊+)/);
  if (symbolRunMatch) {
    return symbolRunMatch[1].length;
  }

  // 3. Combined Hebrew letter + number (e.g., א-1, ב-2, א/1) -> fractional sub-rank
  const hebNumMatch = stripped.match(/^([א-ת]{1,2})['"״׳]?[\s\-–—/]+(\d+)$/);
  if (hebNumMatch) {
    const g = hebrewGematriya(hebNumMatch[1]);
    const n = Number.parseInt(hebNumMatch[2], 10);
    if (g > 0 && Number.isFinite(n)) {
      return g + Math.min(999, n) / 1000;
    }
  }

  // 4. Roman numerals (standalone or after prefix)
  const firstToken = stripped.split(/[\s\-–—]+/)[0] || "";
  const romanVal = parseRomanNumeral(firstToken) || parseRomanNumeral(stripped);
  if (romanVal > 0) {
    return romanVal;
  }

  // 4b. Hebrew ordinal words (ראשון..עשירי / ראשונה..עשירית)
  // Takes precedence over canonical Torah names when an explicit volume unit prefix is present (e.g. "חלק שמיני" -> 8),
  // while preserving bare canonical names such as Parashat Shemini ("שמיני").
  const ordinalVal = parseHebrewOrdinalWord(stripped);
  if (ordinalVal != null && (hadVolumeUnitPrefix || torahSubSeriesRank(stripped) === 999999)) {
    return ordinalVal;
  }

  // 5. Canonical Torah / Shas / Tanach / Shulchan Aruch names (check before Gematriya so words like בראשית/שבת are not summed as numbers)
  const canonRank = torahSubSeriesRank(stripped);
  if (canonRank < 999999) {
    // Check if there is also a trailing volume number, Hebrew letter, or ordinal word (e.g., "בראשית / חלק א׳", "בראשית / חלק שני")
    const tailMatch = stripped.match(/(?:חלק|כרך|ספר|שער|פרק|מחברת)\s+([^\s\-–—·/()]+)\s*$/);
    if (tailMatch) {
      const tok = tailMatch[1].replace(/["'״׳]/g, "");
      const subNum = /^\d+$/.test(tok)
        ? Number.parseInt(tok, 10)
        : (parseHebrewOrdinalWord(tok) ?? (/^[א-ת]{1,2}$/.test(tok) ? hebrewGematriya(tok) : 0));
      if (subNum > 0) {
        return 100000 + canonRank + Math.min(999, subNum) / 1000;
      }
    }
    const strippedTrimEnd = stripped.trimEnd();
    let digitStart = strippedTrimEnd.length;
    while (digitStart > 0 && strippedTrimEnd[digitStart - 1] >= "0" && strippedTrimEnd[digitStart - 1] <= "9") {
      digitStart--;
    }
    const digitTailStr = strippedTrimEnd.slice(digitStart);
    if (digitTailStr) {
      const subNum = Number.parseInt(digitTailStr, 10);
      if (subNum > 0) {
        return 100000 + canonRank + Math.min(999, subNum) / 1000;
      }
    }
    return 100000 + canonRank;
  }

  // 6. Arabic digits
  const numMatch = stripped.match(/\d+/);
  if (numMatch) {
    return Number.parseInt(numMatch[0], 10);
  }

  // 7. Hebrew Gematriya token
  const g = hebrewGematriya(firstToken);
  if (g > 0) {
    return g;
  }

  return 999999;
}

export function torahNaturalVolumeSort(
  a: unknown,
  b: unknown,
  customRules?: VolumeNotationRule[]
): number {
  const ra = torahNaturalVolumeRank(a, customRules);
  const rb = torahNaturalVolumeRank(b, customRules);
  if (ra !== rb) return ra - rb;
  return compareHebrewStrings(String(a || ""), String(b || ""));
}

function parseVolumeNumberIndexFromText(s: string): number | null {
  const hasPrefix = VOLUME_UNIT_PREFIX_RE.test(s);
  const cleaned = s
    .replace(VOLUME_UNIT_PREFIX_RE, "")
    .replace(/["'״׳]/g, "")
    .trim();
  if (/^\d{1,3}$/.test(cleaned)) {
    const n = Number.parseInt(cleaned, 10);
    if (n > 0 && n <= 200) return n;
  }
  const roman = parseRomanNumeral(cleaned);
  if (roman > 0 && roman <= 100) return roman;
  // Check Hebrew ordinal words (1..10) BEFORE 1..3-letter Gematriya so "חלק שני" -> 2 instead of 360.
  // Without an explicit unit prefix, never match standalone multi-word titles or canonical entries like "שמיני".
  const ordVal = parseHebrewOrdinalWord(cleaned);
  if (ordVal != null && (hasPrefix || torahSubSeriesRank(cleaned) === 999999)) {
    return ordVal;
  }
  // Only interpret Hebrew letters as a volume number if <= 3 letters AND (hasPrefix or single/2-letter gematria <= 60)
  if (/^[א-ת]{1,3}$/.test(cleaned)) {
    const g = hebrewGematriya(cleaned);
    if (g > 0 && (hasPrefix || g <= 60) && torahSubSeriesRank(cleaned) === 999999) {
      return g;
    }
  }
  // Check explicit trailing volume number after dash e.g. "בראשית / חלק א'" or "מסכת שבת - כרך שני"
  const tail = s.match(/(?:כרך|חלק|ספר|שער|פרק|מחברת)\s+([^\s\-–—·/()]+)\s*$/);
  if (tail) {
    const tok = tail[1].replace(/["'״׳]/g, "");
    if (/^\d+$/.test(tok)) {
      const n = Number.parseInt(tok, 10);
      if (n > 0 && n <= 200) return n;
    }
    const tailOrd = parseHebrewOrdinalWord(tok);
    if (tailOrd != null) return tailOrd;
    if (/^[א-ת]{1,3}$/.test(tok)) {
      const g = hebrewGematriya(tok);
      if (g > 0 && g <= 100) return g;
    }
  }
  return null;
}

export function extractVolumeNumberIndex(
  volume: string | undefined | null,
  setGlobalNumber?: number | null
): number | null {
  const s = String(volume || "").trim();
  if (s) {
    let parsedIdx = volumeIndexCache.get(s);
    if (parsedIdx === undefined) {
      parsedIdx = parseVolumeNumberIndexFromText(s);
      setBoundedCache(volumeIndexCache, s, parsedIdx);
    }
    if (parsedIdx != null) return parsedIdx;
  }
  if (setGlobalNumber != null && Number.isFinite(Number(setGlobalNumber)) && Number(setGlobalNumber) > 0 && Number(setGlobalNumber) <= 200) {
    return Math.round(Number(setGlobalNumber));
  }
  return null;
}
