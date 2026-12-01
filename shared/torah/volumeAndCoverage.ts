export type CoverageUnit = "siman" | "daf" | "perek" | "amud" | "kerech" | "any";

export interface VolumeNotationRule {
  symbol: string;
  rank: number;
  label?: string;
}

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

const GEMATRIYA_MAP: Record<string, number> = {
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

function collapseDashesWithSpaces(input: string): string {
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

export const TORAH_CANONICAL_ENTRIES: Array<[string, number]> = [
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

function escapeRegExpCanon(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeCanonInput(raw: unknown): string {
  return String(raw || "")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'״׳]/g, "")
    .replace(/[\-_\/\\.,:;!?()\[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function torahSubSeriesRank(val: unknown): number {
  const norm = normalizeCanonInput(val);
  if (!norm) return 999999;
  for (const [term, rank] of TORAH_CANONICAL_ENTRIES) {
    const re = new RegExp(`(?:^|\\s)${escapeRegExpCanon(term)}(?=$|\\s)`);
    if (re.test(norm)) {
      return rank;
    }
  }
  return 999999;
}

export function torahNaturalVolumeRank(val: unknown, customRules?: VolumeNotationRule[]): number {
  if (!val) return 999999;
  const s = String(val).trim();
  if (!s) return 999999;

  const stripped = s
    .replace(/^(חלק|כרך|ספר|מסכת|ח['"״׳]|כ['"״׳])\s*/i, "")
    .trim();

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

  // 5. Canonical Torah / Shas / Tanach / Shulchan Aruch names (check before Gematriya so words like בראשית/שבת are not summed as numbers)
  const canonRank = torahSubSeriesRank(stripped);
  if (canonRank < 999999) {
    // Check if there is also a trailing volume number or Hebrew letter (e.g., "בראשית / חלק א׳" vs "בראשית / חלק ב׳")
    const tailMatch = stripped.match(/(?:חלק|כרך|ספר)\s*([א-ת]{1,2}|\d+)['"״׳]?\s*$/);
    if (tailMatch) {
      const subNum = /^\d+$/.test(tailMatch[1]) ? Number.parseInt(tailMatch[1], 10) : hebrewGematriya(tailMatch[1]);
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
  return String(a || "").localeCompare(String(b || ""), "he");
}

export interface SetSortableBook {
  title?: string;
  volume?: string;
  sub_series?: string;
  set_global_number?: number | null;
  barcode?: string;
}

export function compareSetBooks(
  a: SetSortableBook,
  b: SetSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const sa = String(a.sub_series || "").trim();
  const sb = String(b.sub_series || "").trim();
  const ra = sa ? torahSubSeriesRank(sa) : 999999;
  const rb = sb ? torahSubSeriesRank(sb) : 999999;
  const ga = a.set_global_number != null && Number.isFinite(Number(a.set_global_number)) ? Number(a.set_global_number) : null;
  const gb = b.set_global_number != null && Number.isFinite(Number(b.set_global_number)) ? Number(b.set_global_number) : null;

  // Canonical Torah sub-series order takes precedence across distinct canonical sections
  if (ra < 999999 && rb < 999999 && ra !== rb) {
    return ra - rb;
  }
  if (ga != null && gb != null && ga !== gb && (sa === sb || ra === 999999 || rb === 999999)) {
    return ga - gb;
  }
  if (sa !== sb) {
    if (ra !== rb) return ra - rb;
    if (ga != null && gb == null) return -1;
    if (ga == null && gb != null) return 1;
    if (!sa) return 1;
    if (!sb) return -1;
    const subVolCmp = torahNaturalVolumeRank(sa, customRules) - torahNaturalVolumeRank(sb, customRules);
    if (subVolCmp !== 0) return subVolCmp;
    return sa.localeCompare(sb, "he");
  }
  if (ga != null && gb == null) return -1;
  if (ga == null && gb != null) return 1;
  if (ga != null && gb != null && ga !== gb) return ga - gb;
  const volCmp = torahNaturalVolumeSort(a.volume, b.volume, customRules);
  if (volCmp !== 0) return volCmp;
  const titleCmp = String(a.title || "").localeCompare(String(b.title || ""), "he");
  if (titleCmp !== 0) return titleCmp;
  return String(a.barcode || "").localeCompare(String(b.barcode || ""), "he");
}

export interface CatalogSortableBook extends SetSortableBook {
  set_name?: string;
}

export function compareSetBooksByVolume(
  a: SetSortableBook,
  b: SetSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const ga = a.set_global_number != null && Number.isFinite(Number(a.set_global_number)) ? Number(a.set_global_number) : null;
  const gb = b.set_global_number != null && Number.isFinite(Number(b.set_global_number)) ? Number(b.set_global_number) : null;

  // 1. Explicit global volume index inside set (1, 2, 3...) when present on both
  if (ga != null && gb != null && ga !== gb) {
    return ga - gb;
  }

  // 2. Natural Torah/numeric volume ranking (חלק א', חלק ב', ..., 1, 2, א-1)
  const va = String(a.volume || "").trim();
  const vb = String(b.volume || "").trim();
  const ra = torahNaturalVolumeRank(va, customRules);
  const rb = torahNaturalVolumeRank(vb, customRules);
  if (ra !== rb) return ra - rb;
  if (va !== vb) {
    const volTextCmp = va.localeCompare(vb, "he");
    if (volTextCmp !== 0) return volTextCmp;
  }

  // 3. Fallback when only one book has set_global_number
  if (ga != null && gb == null) return -1;
  if (ga == null && gb != null) return 1;

  // 4. Fallback to canonical/sub-series, title, barcode
  return compareSetBooks(a, b, customRules);
}

export function compareCatalogBooksByVolume(
  a: CatalogSortableBook,
  b: CatalogSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const sa = String(a.set_name || "").trim();
  const sb = String(b.set_name || "").trim();
  const groupA = sa || String(a.title || "").trim();
  const groupB = sb || String(b.title || "").trim();
  const grpCmp = groupA.localeCompare(groupB, "he");
  if (grpCmp !== 0) return grpCmp;
  return compareSetBooksByVolume(a, b, customRules);
}

export function compareCatalogBooksByVolumeDesc(
  a: CatalogSortableBook,
  b: CatalogSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const sa = String(a.set_name || "").trim();
  const sb = String(b.set_name || "").trim();
  const groupA = sa || String(a.title || "").trim();
  const groupB = sb || String(b.title || "").trim();
  const grpCmp = groupA.localeCompare(groupB, "he");
  if (grpCmp !== 0) return grpCmp;
  return compareSetBooksByVolume(b, a, customRules);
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

function unitLabelHe(unit: CoverageUnit): string {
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

export function extractVolumeNumberIndex(
  volume: string | undefined | null,
  setGlobalNumber?: number | null
): number | null {
  const s = String(volume || "").trim();
  if (s) {
    const cleaned = s
      .replace(/^(כרך|חלק|ספר|כ['"״׳]|ח['"״׳])\s+/i, "")
      .replace(/["'״׳]/g, "")
      .trim();
    // Avoid matching full tractate / Chumash names as volume numbers
    const hasPrefix = /^(כרך|חלק|ספר|כ['"״׳]|ח['"״׳])\s+/i.test(s);
    if (/^\d{1,3}$/.test(cleaned)) {
      const n = Number.parseInt(cleaned, 10);
      if (n > 0 && n <= 200) return n;
    }
    const roman = parseRomanNumeral(cleaned);
    if (roman > 0 && roman <= 100) return roman;
    // Only interpret Hebrew letters as a volume number if <= 3 letters AND (hasPrefix or single/2-letter gematria <= 60)
    if (/^[א-ת]{1,3}$/.test(cleaned)) {
      const g = hebrewGematriya(cleaned);
      if (g > 0 && (hasPrefix || g <= 60) && torahSubSeriesRank(cleaned) === 999999) {
        return g;
      }
    }
    // Check explicit trailing volume number after dash e.g. "בראשית / חלק א'" or "מסכת שבת - כרך ג'"
    const tail = s.match(/(?:כרך|חלק|ספר)\s+([א-ת]{1,3}['"״׳]?|\d{1,3})\s*$/);
    if (tail) {
      const tok = tail[1].replace(/["'״׳]/g, "");
      if (/^\d+$/.test(tok)) {
        const n = Number.parseInt(tok, 10);
        if (n > 0 && n <= 200) return n;
      }
      const g = hebrewGematriya(tok);
      if (g > 0 && g <= 100) return g;
    }
  }
  if (setGlobalNumber != null && Number.isFinite(Number(setGlobalNumber)) && Number(setGlobalNumber) > 0 && Number(setGlobalNumber) <= 200) {
    return Math.round(Number(setGlobalNumber));
  }
  return null;
}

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

  // Track global numbers across the set
  const globalIndexToBook = new Map<number, BookEntry>();
  let explicitGlobalCount = 0;
  for (const b of books) {
    const gn = b.set_global_number != null ? Number(b.set_global_number) : 0;
    if (Number.isFinite(gn) && gn > 0) {
      explicitGlobalCount += 1;
      const rounded = Math.round(gn);
      if (!globalIndexToBook.has(rounded)) globalIndexToBook.set(rounded, b);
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
      const idx = extractVolumeNumberIndex(b.volume, null) ?? inferred?.inferredIndex ?? null;
      if (idx != null && idx > 0 && !volIndexToBook.has(idx)) {
        volIndexToBook.set(idx, b);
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
  const stripped = vol.replace(/^(חלק|כרך|ספר|מסכת|ח['"״׳]|כ['"״׳])\s*/i, "").trim();
  if (/(?:חלק|כרך|ספר)\s*([א-ת]{1,2}|\d+)['"״׳]?\s*$/.test(stripped)) return true;
  if (/\d$/.test(stripped.trimEnd())) return true;
  return false;
}

export function isVolumeAlreadyInTitle(title: string | undefined | null, volume: string | undefined | null): boolean {
  const rawTitle = String(title || "").trim().replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const rawVol = String(volume || "").trim().replace(/["״]/g, '"').replace(/['׳]/g, "'");
  if (!rawTitle || !rawVol) return false;
  const normTitle = normalizeCanonInput(rawTitle);
  const normVol = normalizeCanonInput(rawVol);
  if (!normTitle || !normVol) return false;
  if (normTitle === normVol) return true;
  const escRaw = escapeRegExpCanon(rawVol);
  let sepEndRe: RegExp;
  try {
    sepEndRe = new RegExp("(?:[\\-–—·/(]|^)\\s*" + escRaw + "\\)?\\s*$");
  } catch {
    return normTitle.endsWith(" " + normVol) || rawTitle.endsWith(rawVol);
  }
  if (normVol.length <= 2) {
    return sepEndRe.test(rawTitle);
  }
  return normTitle.endsWith(" " + normVol) || sepEndRe.test(rawTitle);
}

export function shouldSuppressSingleVolumeLabel(
  book: {
    set_name?: string;
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
  },
  sameSetBooks?: Array<{
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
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
  const setHasNumberedVolumes =
    setBooks.filter((b) => b.set_global_number != null && Number(b.set_global_number) > 0).length >= 2;
  const distinctSetVolIndices = new Set(
    setBooks
      .map((b) => extractVolumeNumberIndex(b.volume, null))
      .filter((n): n is number => n != null && n > 0)
  );

  if (sub) {
    const isCompoundSub = /[,/\-–—]/.test(sub);
    if (
      hasExplicitNum &&
      (isCompoundSub ||
        (globalNum != null && setHasNumberedVolumes) ||
        distinctSetVolIndices.size >= 2)
    ) {
      return false;
    }
    const siblings = setBooks.filter((b) => String(b.sub_series || "").trim() === sub);
    if (siblings.length <= 1) return true;
    const distinctVols = new Set(siblings.map((b) => String(b.volume || "").trim()).filter(Boolean));
    const anyCov = siblings.some((b) => Boolean(String(b.coverage_range || "").trim()));
    if (distinctVols.size <= 1 && !anyCov) return true;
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
    if (hasExplicitNum && ((globalNum != null && setHasNumberedVolumes) || distinctSetVolIndices.size >= 2)) {
      return false;
    }
    const allSubs = setBooks.map((b) => String(b.sub_series || "").trim()).filter(Boolean);
    if (allSubs.length >= 2 && !hasExplicitNum) {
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

  const validTitles = samples
    .map((s) => String(s.title || "").trim())
    .filter((t) => t.length > 0 && t.startsWith(cleanSet));

  if (validTitles.length > 0) {
    let sampleSep = " · ";
    const firstSample = validTitles[0];
    const afterSet = firstSample.slice(cleanSet.length).trim();
    if (afterSet.startsWith("·")) sampleSep = " · ";
    else if (afterSet.startsWith("-") || afterSet.startsWith("–") || afterSet.startsWith("—")) sampleSep = " - ";
    else if (afterSet.startsWith("/")) sampleSep = " / ";

    if (cleanSub && cleanVol) {
      if (firstSample.includes("(") && firstSample.includes(")") && firstSample.includes(cleanSub)) {
        return `${cleanSet}${sampleSep}${cleanSub} (${cleanVol})`;
      }
      return `${cleanSet}${sampleSep}${cleanSub}${sampleSep}${cleanVol}`;
    }
    if (cleanSub) {
      return `${cleanSet}${sampleSep}${cleanSub}`;
    }
    if (cleanVol) {
      return `${cleanSet}${sampleSep}${cleanVol}`;
    }
    return cleanSet;
  }

  if (cleanSub && cleanVol) {
    return `${cleanSet} · ${cleanSub} · ${cleanVol}`;
  }
  if (cleanSub) {
    return `${cleanSet} · ${cleanSub}`;
  }
  if (cleanVol) {
    return `${cleanSet} · ${cleanVol}`;
  }
  return cleanSet;
}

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

  if (mode === "mobile_list") {
    const headerParts = showVol && book.volume ? [String(book.volume).trim()] : [];
    const subtitleParts: string[] = [];
    const sn = String(book.set_name || "").trim();
    const titleStr = String(book.title || "").trim();
    if (sn && sn !== titleStr) subtitleParts.push(`סט: ${sn}`);
    if (book.sub_series && String(book.sub_series).trim()) subtitleParts.push(String(book.sub_series).trim());
    if (book.coverage_range && String(book.coverage_range).trim()) subtitleParts.push(String(book.coverage_range).trim());
    if (book.set_global_number != null && Number(book.set_global_number) > 0) {
      subtitleParts.push(`כרך #${Number(book.set_global_number)}`);
    }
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
  if (book.sub_series && String(book.sub_series).trim()) subtitleParts.push(String(book.sub_series).trim());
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

export function normalizeCategoriesList(rawCategories: unknown[]): string[] {
  if (!Array.isArray(rawCategories)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawCategories) {
    const val = String(item ?? "").replace(/\s+/g, " ").trim();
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
// Cabinet Structural Capacity Calculation (Wall, Shelf, Height & Dividers)
// =========================================================================

export interface CabinetCapacityDefaults {
  default_wall_thickness_cm?: number | null;
  default_shelf_thickness_cm?: number | null;
  default_cabinet_height_cm?: number | null;
}

export interface CabinetCapacityInput {
  width_cm?: number | null;
  height_cm?: number | null;
  shelves_count?: number | null;
  wall_thickness_cm?: number | null;
  shelf_thickness_cm?: number | null;
  internal_dividers?: number | null;
}

export interface CabinetCapacityMetrics {
  effectiveWallCm: number;
  effectiveShelfCm: number;
  effectiveHeightCm: number | null;
  dividersCount: number;
  usableWidthCm: number;
  usableShelfHeightCm: number | null;
}

export function computeCabinetCapacityMetrics(
  cab: CabinetCapacityInput,
  defaults?: CabinetCapacityDefaults
): CabinetCapacityMetrics {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const defWall = Number(defaults?.default_wall_thickness_cm);
  const defShelf = Number(defaults?.default_shelf_thickness_cm);
  const defHeight = Number(defaults?.default_cabinet_height_cm);

  const cabWall = cab.wall_thickness_cm != null ? Number(cab.wall_thickness_cm) : Number.NaN;
  const cabShelf = cab.shelf_thickness_cm != null ? Number(cab.shelf_thickness_cm) : Number.NaN;
  const cabHeight = cab.height_cm != null ? Number(cab.height_cm) : Number.NaN;

  const effectiveWallCm =
    Number.isFinite(cabWall) && cabWall >= 0
      ? round1(cabWall)
      : Number.isFinite(defWall) && defWall >= 0
      ? round1(defWall)
      : 2;

  const effectiveShelfCm =
    Number.isFinite(cabShelf) && cabShelf >= 0
      ? round1(cabShelf)
      : Number.isFinite(defShelf) && defShelf >= 0
      ? round1(defShelf)
      : 2;

  const effectiveHeightCm =
    Number.isFinite(cabHeight) && cabHeight > 0
      ? round1(cabHeight)
      : Number.isFinite(defHeight) && defHeight > 0
      ? round1(defHeight)
      : null;

  const dividersCount = Math.max(0, Math.floor(Number(cab.internal_dividers) || 0));
  const shelvesCount = Math.max(1, Math.floor(Number(cab.shelves_count) || 5));

  const cabWidth = cab.width_cm != null ? Number(cab.width_cm) : Number.NaN;
  const usableWidthCm =
    Number.isFinite(cabWidth) && cabWidth > 0
      ? Math.max(10, round1(cabWidth - (2 + dividersCount) * effectiveWallCm))
      : 116;

  const usableShelfHeightCm =
    effectiveHeightCm != null && effectiveHeightCm > 0
      ? Math.max(5, round1((effectiveHeightCm - (shelvesCount + 1) * effectiveShelfCm) / shelvesCount))
      : null;

  return {
    effectiveWallCm,
    effectiveShelfCm,
    effectiveHeightCm,
    dividersCount,
    usableWidthCm,
    usableShelfHeightCm,
  };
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
  let bestCount = -1;
  for (const [rawLabel, cnt] of entries) {
    const label = String(rawLabel || "").trim();
    if (!label) continue;
    const cleanOfSuffix = !hasAuthorHonorificSuffix(label);
    const hasBasicHonorific = BASIC_HONORIFIC_PREFIX_RE.test(label);
    const hasOtherHonorific = !hasBasicHonorific && HONORIFIC_PREFIX_RE.test(label);
    let tier = 0;
    if (cleanOfSuffix && hasBasicHonorific) tier = 3;
    else if (cleanOfSuffix && hasOtherHonorific) tier = 2;
    else if (cleanOfSuffix) tier = 1;
    if (
      tier > bestTier ||
      (tier === bestTier && cnt > bestCount) ||
      (tier === bestTier && cnt === bestCount && bestLabel && label.length < bestLabel.length)
    ) {
      bestTier = tier;
      bestCount = cnt;
      bestLabel = label;
    }
  }
  return bestLabel;
}

const HEBREW_ORDINAL_WORDS: Record<string, number> = {
  ראשון: 1,
  הראשון: 1,
  שני: 2,
  השני: 2,
  שלישי: 3,
  השלישי: 3,
  רביעי: 4,
  הרביעי: 4,
  חמישי: 5,
  החמישי: 5,
  שישי: 6,
  ששי: 6,
  השישי: 6,
  הששי: 6,
  שביעי: 7,
  השביעי: 7,
  שמיני: 8,
  השמיני: 8,
  תשיעי: 9,
  התשיעי: 9,
  עשירי: 10,
  העשירי: 10,
};

export function extractPartOrVolumeIndex(val: string | undefined | null): number | null {
  const s = String(val || "").trim();
  if (!s) return null;
  const direct = extractVolumeNumberIndex(s, null);
  if (direct != null) return direct;
  const cleaned = s
    .replace(/^(?:כרך|חלק|ספר|ח["״׳']|כ["״׳'])\s*/i, "")
    .replace(/["'״׳()\[\]]/g, "")
    .trim();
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
    /(?:[\s,\-–—·•:/]*\(?((?:חלק|כרך)\s+(?:ראשון|הראשון|שני|השני|שלישי|השלישי|רביעי|הרביעי|חמישי|החמישי|שישי|ששי|השישי|הששי|שביעי|השביעי|שמיני|השמיני|תשיעי|התשיעי|עשירי|העשירי|[א-ת]{1,3}["״׳']?|\d{1,3}|[IVXivx]{1,5})|(?:ח|כ)["״][א-ת]{1,2}['׳]?)\)?\s*)$/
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
