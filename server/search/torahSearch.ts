import { normalizeHebrewText } from "../db/schema.ts";
import {
  compareSetBooks,
  extractQueryCoverageTargets,
  matchCoverageRange,
  parseHebrewOrArabicNumber,
  resolveBookAuthors,
  resolveBookTitles,
  resolveBookCategories,
} from "../../shared/torah/volumeAndCoverage.ts";

// Bidirectional Torah synonym & abbreviation groups
const TORAH_SYNONYM_GROUPS: string[][] = [
  ["שוע", "שולחן ערוך", "הרב יוסף קארו", "מרן"],
  ["רמבם", "משנה תורה", "היד החזקה", "יד החזקה", "הרמבם"],
  ["משנב", "מב", "משנה ברורה", "חפץ חיים"],
  ["שס", "תלמוד בבלי", "גמרא", "בבלי"],
  ["ירושלמי", "תלמוד ירושלמי"],
  ["תנך", "תורה נביאים כתובים", "מקראות גדולות", "חומש"],
  ["רשי", "רבי שלמה יצחקי"],
  ["רמבן", "רבי משה בן נחמן"],
  ["תוס", "תוספות"],
  ["בי", "בית יוסף"],
  ["רמא", "הרמא", "דרכי משה"],
  ["טז", "טורי זהב"],
  ["שך", "שפתי כהן"],
  ["פמג", "פרי מגדים"],
  ["קצוהח", "קצות החושן", "קצות"],
  ["נתיהמ", "נתיבות המשפט", "נתיבות"],
  ["חזווא", "חזוא", "חזון איש"],
  ["אגמ", "אגרות משה"],
  ["יביא", "יביע אומר"],
  ["רמחל", "מסילת ישרים", "דעת תבונות", "דרך השם"],
  ["אוח", "אורח חיים"],
  ["יוד", "יורה דעה"],
  ["אהע", "אבן העזר"],
  ["חומ", "חושן משפט"],
  ["בק", "בבא קמא"],
  ["במ", "בבא מציעא"],
  ["בב", "בבא בתרא"],
  ["עז", "עבודה זרה"],
  ["רה", "ראש השנה"],
  ["יוכ", "יום כיפור", "יומא"],
  ["מגי", "מגילה"],
  ["שוות", "שות", "שאלות ותשובות"],
];

// Build lookup map from normalized term -> normalized synonym terms
const SYNONYM_MAP = new Map<string, string[]>();
for (const group of TORAH_SYNONYM_GROUPS) {
  const normGroup = group.map((g) => normalizeHebrewText(g)).filter(Boolean);
  for (const term of normGroup) {
    const existing = SYNONYM_MAP.get(term) || [];
    const merged = Array.from(new Set([...existing, ...normGroup.filter((x) => x !== term)]));
    SYNONYM_MAP.set(term, merged);
  }
}

// Normalize ktiv maleh / ktiv chaser (full/defective Hebrew spelling)
export function skeletonHebrew(word: string): string {
  if (!word) return "";
  // Collapse double vav / double yod and strip internal vowel vav/yod (keep first/last char)
  const w = word.replace(/וו/g, "ו").replace(/יי/g, "י");
  if (w.length <= 2) return w;
  const head = w[0];
  const tail = w[w.length - 1];
  const mid = w.slice(1, -1).replace(/[וי]/g, "");
  return head + mid + tail;
}

function damerauLevenshtein(a: string, b: string): number {
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  if (Math.abs(al - bl) > 2) return 99;

  const dp: number[][] = Array.from({ length: al + 1 }, () => new Array(bl + 1).fill(0));
  for (let i = 0; i <= al; i++) dp[i][0] = i;
  for (let j = 0; j <= bl; j++) dp[0][j] = j;

  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[al][bl];
}

export interface SearchableBook {
  barcode: string;
  title: string;
  titles_json?: string;
  titles?: unknown;
  set_name?: string;
  sub_series?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
  coverage_range?: string;
  author: string;
  authors_json?: string;
  volume: string;
  publisher: string;
  pub_year?: string;
  edition?: string;
  category: string;
  categories_json?: string;
  categories?: unknown;
  tags: string;
  normalized_search: string;
  notes: string;
  [key: string]: unknown;
}

export interface ScoredBookResult<T extends SearchableBook> {
  book: T;
  score: number;
  matchHint: string;
}

export function searchBooksOffline<T extends SearchableBook>(books: T[], rawQuery: string): Array<ScoredBookResult<T>> {
  const normQuery = normalizeHebrewText(rawQuery);
  if (!normQuery) {
    return books.map((book) => ({ book, score: 1, matchHint: "" }));
  }

  const queryTokens = normQuery.split(" ").filter(Boolean);
  const fullPhraseSynonyms = SYNONYM_MAP.get(normQuery) || [];
  const coverageTargets = extractQueryCoverageTargets(rawQuery);
  const hasExplicitCoverageTarget = coverageTargets.some((t) => t.explicit);

  const results: Array<ScoredBookResult<T>> = [];
  const exactBarcodeResults: Array<ScoredBookResult<T>> = [];

  for (const book of books) {
    const normBarcode = normalizeHebrewText(book.barcode);
    if (normBarcode === normQuery) {
      exactBarcodeResults.push({ book, score: 1000, matchHint: "התאמת ברקוד מדויקת" });
      continue;
    }
    if (normBarcode.includes(normQuery)) {
      results.push({ book, score: 850, matchHint: "ברקוד" });
      continue;
    }

    const bookTitles = resolveBookTitles({ title: book.title, titles_json: book.titles_json, titles: book.titles });
    const normTitle = normalizeHebrewText([book.title, ...bookTitles].join(" "));
    const normSetName = normalizeHebrewText(String(book.set_name || ""));
    const normSubSeries = normalizeHebrewText(String(book.sub_series || ""));
    const normCoverage = normalizeHebrewText(String(book.coverage_range || ""));
    const bookAuthors = resolveBookAuthors({ author: book.author, authors_json: book.authors_json });
    const normAuthor = normalizeHebrewText([book.author, ...bookAuthors].join(" "));
    const bookCategories = resolveBookCategories({ category: book.category, categories_json: book.categories_json, categories: book.categories });
    const normCategory = normalizeHebrewText([book.category, ...bookCategories].join(" "));
    const normVolume = normalizeHebrewText(book.volume);
    const normPublisher = normalizeHebrewText(book.publisher);
    const normPubYear = normalizeHebrewText(String(book.pub_year || ""));
    const normEdition = normalizeHebrewText(String(book.edition || ""));
    const normNotes = normalizeHebrewText(book.notes);

    let parsedTags: string[] = [];
    try {
      const p = JSON.parse(book.tags || "[]");
      if (Array.isArray(p)) parsedTags = p.map((t) => normalizeHebrewText(String(t))).filter(Boolean);
    } catch {
      parsedTags = normalizeHebrewText(book.tags || "").split(" ").filter(Boolean);
    }

    const combinedText = [
      normTitle,
      normSetName,
      normSubSeries,
      normCoverage,
      normAuthor,
      normVolume,
      normPublisher,
      normPubYear,
      normEdition,
      normCategory,
      parsedTags.join(" "),
      normNotes,
      normalizeHebrewText(book.normalized_search || ""),
    ].join(" ");

    const combinedWords = Array.from(new Set(combinedText.split(" ").filter(Boolean)));
    const combinedSkeletons = combinedWords.map(skeletonHebrew);

    let totalScore = 0;
    let matchedTokens = 0;
    let hint = "";
    const unmatchedTokens: string[] = [];

    // Check full-phrase direct match
    if (normTitle.includes(normQuery)) {
      totalScore += 300;
      hint = "שם ספר";
    } else if (normSetName && normSetName.includes(normQuery)) {
      totalScore += 270;
      hint = "שם סט";
    } else if (normSubSeries && normSubSeries.includes(normQuery)) {
      totalScore += 260;
      hint = "תת-סדרה";
    } else if (normAuthor.includes(normQuery)) {
      totalScore += 240;
      hint = "מחבר";
    } else if (fullPhraseSynonyms.some((syn) => combinedText.includes(syn))) {
      totalScore += 220;
      hint = "כינוי / ר״ת תורניים";
    }

    // Check token-by-token (all tokens should match or closely fuzzy-match)
    for (const token of queryTokens) {
      const tokenSyns = SYNONYM_MAP.get(token) || [];
      const tokenSkel = skeletonHebrew(token);

      if (normTitle.includes(token) || (normSetName && normSetName.includes(token)) || (normSubSeries && normSubSeries.includes(token))) {
        totalScore += 100;
        matchedTokens++;
        if (!hint) hint = normTitle.includes(token) ? "שם ספר" : normSetName.includes(token) ? "שם סט" : "תת-סדרה";
      } else if (normAuthor.includes(token) || normCategory.includes(token) || normVolume.includes(token) || normCoverage.includes(token) || normPublisher.includes(token) || normPubYear.includes(token) || normEdition.includes(token)) {
        totalScore += 80;
        matchedTokens++;
        if (!hint) hint = normCoverage.includes(token) ? "טווח סימנים/דפים" : "פרטי ספר";
      } else if (parsedTags.some((t) => t.includes(token))) {
        totalScore += 75;
        matchedTokens++;
        if (!hint) hint = "תגיות נושא";
      } else if (tokenSyns.some((syn) => combinedText.includes(syn))) {
        totalScore += 70;
        matchedTokens++;
        if (!hint) hint = "כינוי / ר״ת תורניים";
      } else if (normNotes.includes(token)) {
        totalScore += 55;
        matchedTokens++;
        if (!hint) hint = "הערות";
      } else if (tokenSkel.length >= 2 && combinedSkeletons.some((sk) => sk === tokenSkel || (sk.length >= 3 && tokenSkel.length >= 3 && sk.includes(tokenSkel)))) {
        totalScore += 50;
        matchedTokens++;
        if (!hint) hint = "כתיב מלא/חסר";
      } else if (token.length >= 3) {
        const maxDist = token.length >= 6 ? 2 : 1;
        let bestDist = 99;
        for (const w of combinedWords) {
          if (w.length < 3) continue;
          const d = damerauLevenshtein(token, w);
          if (d < bestDist) bestDist = d;
          if (bestDist === 1) break;
        }
        if (bestDist <= maxDist) {
          totalScore += bestDist === 1 ? 40 : 25;
          matchedTokens++;
          if (!hint) hint = "התאמה קרובה";
        } else {
          unmatchedTokens.push(token);
        }
      } else {
        unmatchedTokens.push(token);
      }
    }

    const rawVolStr = String(book.volume || "").trim();
    const hasVolDashRange = rawVolStr.split(/[-–—]+/).some((part, idx, arr) =>
      idx < arr.length - 1 && /\d$/.test(part.trimEnd()) && /^\d/.test(arr[idx + 1].trimStart())
    );
    const rawCoverageSource =
      String(book.coverage_range || "").trim() ||
      (/(?:סימנ|סימן|דפ|דף|פרק)/.test(rawVolStr) || hasVolDashRange ? rawVolStr : "");
    if (rawCoverageSource && coverageTargets.length > 0 && (hasExplicitCoverageTarget || unmatchedTokens.length > 0)) {
      const covMatch = matchCoverageRange(rawCoverageSource, coverageTargets);
      if (covMatch) {
        const markerWords = new Set(["סימנ", "סימנימ", "סי", "דפ", "דפימ", "פרק", "פרקימ", "עמוד", "עמ", "עד"]);
        let credited = 0;
        for (const ut of unmatchedTokens) {
          const utNum = parseHebrewOrArabicNumber(ut);
          if ((covMatch.explicit && markerWords.has(ut)) || (utNum > 0 && utNum === covMatch.value)) {
            credited++;
          }
        }
        if (covMatch.explicit || credited > 0) {
          matchedTokens = Math.min(queryTokens.length, matchedTokens + credited);
          totalScore += covMatch.explicit ? 180 : 125;
          hint = covMatch.hint;
        }
      }
    }

    // Require all query tokens to match (or full-phrase synonym match)
    if (matchedTokens === queryTokens.length || totalScore >= 220) {
      results.push({ book, score: totalScore, matchHint: hint });
    }
  }

  if (exactBarcodeResults.length > 0) {
    return exactBarcodeResults;
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const setA = String(a.book.set_name || "").trim().toLowerCase();
    const setB = String(b.book.set_name || "").trim().toLowerCase();
    if (setA && setA === setB) {
      return compareSetBooks(a.book, b.book);
    }
    return a.book.title.localeCompare(b.book.title, "he");
  });
  return results;
}
