import type { DbClient } from "../db/adapter.ts";
import { categoryLookupKey } from "../../shared/torah/categoryTaxonomy.ts";
import { getCategoryTaxonomy } from "../categories/categoryTaxonomyStore.ts";
import { normalizeHebrewText } from "../db/schema.ts";
import {
  hebrewGematriya,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  compareSetBooks,
  parseVolumeNotationRules,
  RABBINIC_HONORIFIC_TOKENS,
  cleanRabbinicTitles,
  decomposeAuthorParentheses,
  hasAuthorHonorificOrGenericPrefix,
  pickPreferredUnifiedAuthorLabel,
  type AuthorParenthesesInfo,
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

  const candInfo = field === "author" ? decomposeAuthorParentheses(cleanCandidate) : null;
  const parsedAuthorRows =
    field === "author"
      ? rows
          .map((row) => {
            const known = String(row.val || "").trim();
            return known ? { known, c: row.c, info: decomposeAuthorParentheses(known) } : null;
          })
          .filter((x): x is { known: string; c: number; info: AuthorParenthesesInfo } => Boolean(x))
      : [];

  // Precompute distinct parenthetical signatures per baseKey to detect true ambiguity vs bare+parens unification
  const parensByBase = new Map<string, Set<string>>();
  for (const r of parsedAuthorRows) {
    if (!r.info.baseKey || !r.info.hasParentheses) continue;
    let set = parensByBase.get(r.info.baseKey);
    if (!set) {
      set = new Set<string>();
      parensByBase.set(r.info.baseKey, set);
    }
    set.add(r.info.parenSignature);
  }

  if (field === "author" && candInfo) {
    if (!candInfo.hasParentheses && candInfo.baseKey) {
      // 1A. Match by base name outside parentheses
      const baseRows = parsedAuthorRows.filter((r) => r.info.baseKey === candInfo.baseKey);
      const distinctBaseParens = parensByBase.get(candInfo.baseKey) || new Set<string>();

      if (distinctBaseParens.size >= 2) {
        // Two or more distinct parenthetical disambiguations share this base -> ambiguous, do not auto-upgrade
        return null;
      }

      if (distinctBaseParens.size === 1) {
        // DB has one canonical parenthetical entity for this base (even if bare rows also exist) -> prefer parens version
        const parenRowsOnly = baseRows.filter((r) => r.info.hasParentheses);
        const preferred = pickPreferredUnifiedAuthorLabel(parenRowsOnly.map((r) => [r.known, r.c] as [string, number]));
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

      // 1B. Check if candidate is a known alias that appears inside parentheses of a single unambiguous canonical author
      const aliasParenRows = parsedAuthorRows.filter(
        (r) => r.info.hasParentheses && r.info.parenAltKeys.includes(candInfo.baseAltKey)
      );
      if (aliasParenRows.length > 0) {
        const distinctAliasBases = new Set(aliasParenRows.map((r) => r.info.baseKey).filter(Boolean));
        if (distinctAliasBases.size >= 2) {
          // Two different authors share this parenthetical alias -> ambiguous
          return null;
        }
        if (distinctAliasBases.size === 1) {
          const preferred = pickPreferredUnifiedAuthorLabel(aliasParenRows.map((r) => [r.known, r.c] as [string, number]));
          const preferredHasHonorific = preferred ? hasAuthorHonorificOrGenericPrefix(preferred) : false;
          if (candidateHasBasicHonorific && !preferredHasHonorific) {
            return null;
          }
          if (preferred && preferred !== cleanCandidate) {
            return {
              match: preferred,
              confidence: "high",
              original: cleanCandidate,
              score: 1.0,
            };
          }
        }
      }

      if (baseRows.length > 0) {
        const preferred = pickPreferredUnifiedAuthorLabel(baseRows.map((r) => [r.known, r.c] as [string, number]));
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
    } else if (candInfo.hasParentheses && candInfo.baseKey) {
      // 1C. Candidate itself includes parentheses: match exact base + normalized parentheses
      const exactParenRows = parsedAuthorRows.filter(
        (r) => r.info.baseKey === candInfo.baseKey && r.info.hasParentheses && r.info.parenSignature === candInfo.parenSignature
      );
      if (exactParenRows.length > 0) {
        const preferred = pickPreferredUnifiedAuthorLabel(exactParenRows.map((r) => [r.known, r.c] as [string, number]));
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
      // If DB has rows with same baseKey but conflicting parentheses, do not fall through to fuzzy match
      const conflictingBase = parsedAuthorRows.some(
        (r) => r.info.baseKey === candInfo.baseKey && r.info.hasParentheses && r.info.parenSignature !== candInfo.parenSignature
      );
      if (conflictingBase) {
        return null;
      }
    }
  }

  let bestMatch: string | null = null;
  let bestScore = 0;
  let isHigh = false;

  for (const row of rows) {
    const known = String(row.val || "").trim();
    if (!known) continue;
    if (known === cleanCandidate) return null; // already identical, no substitution needed

    const rowAuthorInfo = field === "author" ? decomposeAuthorParentheses(known) : null;
    if (field === "author" && candInfo && rowAuthorInfo) {
      if (candInfo.hasParentheses && rowAuthorInfo.hasParentheses && candInfo.parenSignature !== rowAuthorInfo.parenSignature) {
        continue;
      }
      if (candInfo.hasParentheses && !rowAuthorInfo.hasParentheses) {
        continue;
      }
      const distinctForRowBase = parensByBase.get(rowAuthorInfo.baseKey);
      if (distinctForRowBase && distinctForRowBase.size >= 2) {
        continue;
      }
    }

    const coreKnown =
      field === "author" && rowAuthorInfo
        ? rowAuthorInfo.baseKey
        : normalizeHebrewText(cleanRabbinicTitles(known));
    const cmpCandidate =
      field === "author" && candInfo
        ? candInfo.baseKey
        : coreCandidate;

    if (field === "author" && candidateHasBasicHonorific && !hasAuthorHonorificOrGenericPrefix(known)) {
      continue;
    }

    // 1. Direct match on core name (without rabbinic titles)
    if (coreKnown && cmpCandidate && coreKnown === cmpCandidate) {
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
      cmpCandidate.length >= 6 &&
      (coreKnown.startsWith(cmpCandidate) || cmpCandidate.startsWith(coreKnown))
    ) {
      const lenRatio = Math.min(coreKnown.length, cmpCandidate.length) / Math.max(coreKnown.length, cmpCandidate.length);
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
    if (coreKnown.length >= 4 && cmpCandidate.length >= 4) {
      const maxLen = Math.max(coreKnown.length, cmpCandidate.length);
      const dist = damerauLevenshtein(coreKnown, cmpCandidate);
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

  if (field === "category") {
    const tax = getCategoryTaxonomy(db);
    const countsByKey = new Map<string, number>();
    for (const r of rows) {
      const k = categoryLookupKey(r.val);
      countsByKey.set(k, (countsByKey.get(k) || 0) + r.c);
    }
    const qNorm = categoryLookupKey(queryText || "");
    const canonMatches = tax.categories
      .filter((c) => !qNorm || categoryLookupKey(c.name).includes(qNorm))
      .map((c) => ({
        value: c.name,
        count: countsByKey.get(categoryLookupKey(c.name)) || 0,
      }));
    const canonKeys = new Set(tax.categories.map((c) => categoryLookupKey(c.name)));
    const otherMatches = rows
      .filter((r) => !canonKeys.has(categoryLookupKey(r.val)) && (!qNorm || categoryLookupKey(r.val).includes(qNorm)))
      .slice(0, Math.max(0, limitCount - canonMatches.length))
      .map((r) => ({ value: r.val, count: r.c }));
    return [...canonMatches, ...otherMatches].slice(0, limitCount);
  }

  if (field === "author") {
    const qInfo = decomposeAuthorParentheses(queryText || "");
    const rawNormQ = normalizeHebrewText(queryText || "");
    const hasQuery = Boolean(qInfo.baseKey || qInfo.parenSignature || rawNormQ);

    if (!hasQuery) {
      return [...rows]
        .sort((a, b) => {
          const ap = decomposeAuthorParentheses(a.val).hasParentheses ? 1 : 0;
          const bp = decomposeAuthorParentheses(b.val).hasParentheses ? 1 : 0;
          if (b.c !== a.c) return b.c - a.c;
          if (bp !== ap) return bp - ap;
          return a.val.localeCompare(b.val, "he");
        })
        .slice(0, limitCount)
        .map((r) => ({ value: r.val, count: r.c }));
    }

    const scored: Array<{ val: string; c: number; matchTier: number; hasParens: number }> = [];
    for (const r of rows) {
      const info = decomposeAuthorParentheses(r.val);
      if (qInfo.hasParentheses) {
        const parenMatch = info.parenAltKeys.some((p) => p.includes(qInfo.parenSignature));
        const baseMatch = !qInfo.baseKey || info.baseKey.includes(qInfo.baseKey);
        if (!parenMatch || !baseMatch) continue;
        const exact = info.baseKey === qInfo.baseKey && info.parenSignature === qInfo.parenSignature ? 3 : 2;
        scored.push({ val: r.val, c: r.c, matchTier: exact, hasParens: info.hasParentheses ? 1 : 0 });
        continue;
      }

      const exactBase = Boolean(qInfo.baseKey) && info.baseKey === qInfo.baseKey;
      const exactAlias = Boolean(qInfo.baseAltKey) && info.parenAltKeys.includes(qInfo.baseAltKey);
      const prefixBase = Boolean(qInfo.baseKey) && info.baseKey.startsWith(qInfo.baseKey);
      const prefixAlias = Boolean(qInfo.baseAltKey) && info.parenAltKeys.some((p) => p.startsWith(qInfo.baseAltKey));
      const subBase = Boolean(qInfo.baseKey) && info.baseKey.includes(qInfo.baseKey);
      const subAlias = Boolean(qInfo.baseAltKey) && info.parenAltKeys.some((p) => p.includes(qInfo.baseAltKey));
      const rawSub = Boolean(rawNormQ) && normalizeHebrewText(r.val).includes(rawNormQ);

      if (!exactBase && !exactAlias && !prefixBase && !prefixAlias && !subBase && !subAlias && !rawSub) {
        continue;
      }

      const matchTier =
        exactBase || exactAlias
          ? 3
          : prefixBase || prefixAlias
          ? 2
          : 1;
      scored.push({ val: r.val, c: r.c, matchTier, hasParens: info.hasParentheses ? 1 : 0 });
    }

    scored.sort((a, b) => {
      if (b.matchTier !== a.matchTier) return b.matchTier - a.matchTier;
      if (b.hasParens !== a.hasParens) return b.hasParens - a.hasParens;
      if (b.c !== a.c) return b.c - a.c;
      return a.val.localeCompare(b.val, "he");
    });

    return scored.slice(0, limitCount).map((r) => ({ value: r.val, count: r.c }));
  }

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
