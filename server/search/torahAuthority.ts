import type { DbClient } from "../db/adapter.ts";
import { normalizeHebrewText } from "../db/schema.ts";
import {
  hebrewGematriya,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  compareSetBooks,
  parseVolumeNotationRules,
  RABBINIC_HONORIFIC_TOKENS,
  cleanRabbinicTitles,
  hasAuthorHonorificOrGenericPrefix,
  pickPreferredUnifiedAuthorLabel,
  normalizeAuthorFilterKey,
  normalizeAuthorsList,
  parseAuthorsJson,
  serializeAuthorsJson,
  joinAuthorsDisplay,
  resolveBookAuthors,
  resolveBookCategories,
  type VolumeNotationRule,
  type SetSortableBook,
} from "../../shared/torah/volumeAndCoverage.ts";

export {
  hebrewGematriya,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  compareSetBooks,
  parseVolumeNotationRules,
  RABBINIC_HONORIFIC_TOKENS,
  cleanRabbinicTitles,
  normalizeAuthorFilterKey,
  normalizeAuthorsList,
  parseAuthorsJson,
  serializeAuthorsJson,
  joinAuthorsDisplay,
  resolveBookAuthors,
  type VolumeNotationRule,
  type SetSortableBook,
};

export function readCustomVolumeNotationRules(db: DbClient): VolumeNotationRule[] {
  try {
    const row = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'volume_notation_rules'");
    return parseVolumeNotationRules(row?.value);
  } catch {
    return [];
  }
}

function loadKnownAuthorCounts(db: DbClient, limitCount = 500): Array<{ val: string; c: number }> {
  const rawRows = db.all<{ author: string; authors_json: string; c: number }>(
    `SELECT author, authors_json, COUNT(*) AS c
     FROM books
     WHERE deleted_at IS NULL
       AND ((author IS NOT NULL AND author != '') OR (authors_json IS NOT NULL AND authors_json != '' AND authors_json != '[]'))
     GROUP BY author, authors_json`
  );
  const counts = new Map<string, number>();
  for (const row of rawRows) {
    const authors = resolveBookAuthors({ author: row.author, authors_json: row.authors_json });
    for (const a of authors) {
      const clean = a.trim();
      if (!clean) continue;
      counts.set(clean, (counts.get(clean) || 0) + (Number(row.c) || 1));
    }
  }
  return Array.from(counts.entries())
    .map(([val, c]) => ({ val, c }))
    .sort((a, b) => b.c - a.c || a.val.localeCompare(b.val, "he"))
    .slice(0, limitCount);
}

function loadKnownCategoryCounts(db: DbClient, limitCount = 500): Array<{ val: string; c: number }> {
  const rawRows = db.all<{ category: string; categories_json: string; c: number }>(
    `SELECT category, categories_json, COUNT(*) AS c
     FROM books
     WHERE deleted_at IS NULL
       AND ((category IS NOT NULL AND category != '') OR (categories_json IS NOT NULL AND categories_json != '' AND categories_json != '[]'))
     GROUP BY category, categories_json`
  );
  const counts = new Map<string, number>();
  for (const row of rawRows) {
    const cats = resolveBookCategories({ category: row.category, categories_json: row.categories_json });
    for (const cat of cats) {
      const clean = cat.trim();
      if (!clean) continue;
      counts.set(clean, (counts.get(clean) || 0) + (Number(row.c) || 1));
    }
  }
  return Array.from(counts.entries())
    .map(([val, c]) => ({ val, c }))
    .sort((a, b) => b.c - a.c || a.val.localeCompare(b.val, "he"))
    .slice(0, limitCount);
}

function damerauLevenshtein(a: string, b: string): number {
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  if (Math.abs(al - bl) > 3) return 99;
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

export interface AuthorityMatchResult {
  match: string;
  confidence: "high" | "suggestion";
  original: string;
  score: number;
}

export function findAuthorityMatch(
  db: DbClient,
  field: "author" | "set_name" | "publisher",
  candidateRaw: string
): AuthorityMatchResult | null {
  const cleanCandidate = String(candidateRaw || "").trim();
  if (cleanCandidate.length < 3) return null;

  const colName = field === "author" ? "author" : field === "set_name" ? "set_name" : "publisher";
  const rows =
    field === "author"
      ? loadKnownAuthorCounts(db, 500)
      : db.all<{ val: string; c: number }>(
          `SELECT ${colName} AS val, COUNT(*) AS c 
           FROM books 
           WHERE ${colName} IS NOT NULL AND ${colName} != '' AND deleted_at IS NULL 
           GROUP BY ${colName} 
           ORDER BY c DESC 
           LIMIT 400`
        );

  const normCandidate = normalizeHebrewText(cleanCandidate);
  const coreCandidate = normalizeHebrewText(cleanRabbinicTitles(cleanCandidate));
  const candidateHasBasicHonorific = /^(?:הרב|רבי)\s+/.test(cleanCandidate);

  if (field === "author" && coreCandidate) {
    const coreMatches: Array<[string, number]> = [];
    for (const row of rows) {
      const known = String(row.val || "").trim();
      if (!known) continue;
      const coreKnown = normalizeHebrewText(cleanRabbinicTitles(known));
      if (coreKnown === coreCandidate) {
        coreMatches.push([known, row.c]);
      }
    }
    if (coreMatches.length > 0) {
      const preferred = pickPreferredUnifiedAuthorLabel(coreMatches);
      const preferredHasHonorific = preferred ? hasAuthorHonorificOrGenericPrefix(preferred) : false;
      if (candidateHasBasicHonorific && !preferredHasHonorific) {
        return null;
      }
      if (!preferred || preferred === cleanCandidate) {
        return null;
      }
      return {
        match: preferred,
        confidence: "high",
        original: cleanCandidate,
        score: 1.0,
      };
    }
  }

  let bestMatch: string | null = null;
  let bestScore = 0;
  let isHigh = false;

  for (const row of rows) {
    const known = String(row.val || "").trim();
    if (!known) continue;
    if (known === cleanCandidate) return null; // already identical, no substitution needed

    const normKnown = normalizeHebrewText(known);
    const coreKnown = normalizeHebrewText(cleanRabbinicTitles(known));
    if (field === "author" && candidateHasBasicHonorific && !hasAuthorHonorificOrGenericPrefix(known)) {
      continue;
    }

    // 1. Direct match on core name (without rabbinic titles)
    if (coreKnown && coreCandidate && coreKnown === coreCandidate) {
      return {
        match: known,
        confidence: "high",
        original: cleanCandidate,
        score: 1.0,
      };
    }

    // 2. High overlap or prefix containment
    if (
      coreKnown.length >= 6 &&
      coreCandidate.length >= 6 &&
      (coreKnown.startsWith(coreCandidate) || coreCandidate.startsWith(coreKnown))
    ) {
      const lenRatio = Math.min(coreKnown.length, coreCandidate.length) / Math.max(coreKnown.length, coreCandidate.length);
      if (lenRatio >= 0.82) {
        return {
          match: known,
          confidence: lenRatio >= 0.92 ? "high" : "suggestion",
          original: cleanCandidate,
          score: lenRatio,
        };
      }
    }

    // 3. Edit distance on core normalized name
    if (coreKnown.length >= 4 && coreCandidate.length >= 4) {
      const maxLen = Math.max(coreKnown.length, coreCandidate.length);
      const dist = damerauLevenshtein(coreKnown, coreCandidate);
      const sim = (maxLen - dist) / maxLen;
      if (sim > bestScore) {
        bestScore = sim;
        bestMatch = known;
        isHigh = sim >= 0.94;
      }
    }
  }

  if (bestMatch && bestScore >= 0.85) {
    return {
      match: bestMatch,
      confidence: isHigh ? "high" : "suggestion",
      original: cleanCandidate,
      score: bestScore,
    };
  }

  return null;
}

export function getAuthoritySuggestions(
  db: DbClient,
  field: "author" | "set_name" | "publisher" | "category",
  queryText: string,
  limitCount = 20
): Array<{ value: string; count: number }> {
  const colName =
    field === "author"
      ? "author"
      : field === "set_name"
      ? "set_name"
      : field === "publisher"
      ? "publisher"
      : "category";

  const rows =
    field === "author"
      ? loadKnownAuthorCounts(db, 600)
      : field === "category"
      ? loadKnownCategoryCounts(db, 600)
      : db.all<{ val: string; c: number }>(
          `SELECT ${colName} AS val, COUNT(*) AS c 
           FROM books 
           WHERE ${colName} IS NOT NULL AND ${colName} != '' AND deleted_at IS NULL 
           GROUP BY ${colName} 
           ORDER BY c DESC 
           LIMIT 500`
        );

  const cleanQ = normalizeHebrewText(cleanRabbinicTitles(queryText || ""));
  if (!cleanQ) {
    return rows.slice(0, limitCount).map((r) => ({ value: r.val, count: r.c }));
  }

  const filtered = rows.filter((r) => {
    const norm = normalizeHebrewText(cleanRabbinicTitles(r.val));
    return norm.includes(cleanQ) || normalizeHebrewText(r.val).includes(normalizeHebrewText(queryText));
  });

  return filtered.slice(0, limitCount).map((r) => ({ value: r.val, count: r.c }));
}
