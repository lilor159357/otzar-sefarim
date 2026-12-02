// =========================================================================
// Pure TypeScript Hebrew Spoken Number Parser (for Shelf Width & Caliper)
// =========================================================================

const UNITS_MAP: Record<string, number> = {
  אפס: 0,
  אחד: 1,
  אחת: 1,
  שניים: 2,
  שתיים: 2,
  שנים: 2,
  שתים: 2,
  שני: 2,
  שתי: 2,
  שלושה: 3,
  שלוש: 3,
  שלשה: 3,
  שלש: 3,
  ארבעה: 4,
  ארבע: 4,
  חמישה: 5,
  חמש: 5,
  חמשה: 5,
  שישה: 6,
  שש: 6,
  ששה: 6,
  שבעה: 7,
  שבע: 7,
  שמונה: 8,
  תשעה: 9,
  תשע: 9,
};

const TEENS_COMPOUND_MAP: Record<string, number> = {
  עשר: 10,
  עשרה: 10,
  "אחד עשר": 11,
  "אחת עשרה": 11,
  "שנים עשר": 12,
  "שתים עשרה": 12,
  "שניים עשר": 12,
  "שתיים עשרה": 12,
  "שלושה עשר": 13,
  "שלוש עשרה": 13,
  "שלשה עשר": 13,
  "שלש עשרה": 13,
  "ארבעה עשר": 14,
  "ארבע עשרה": 14,
  "חמישה עשר": 15,
  "חמש עשרה": 15,
  "חמשה עשר": 15,
  "שישה עשר": 16,
  "שש עשרה": 16,
  "ששה עשר": 16,
  "שבעה עשר": 17,
  "שבע עשרה": 17,
  "שמונה עשר": 18,
  "שמונה עשרה": 18,
  "תשעה עשר": 19,
  "תשע עשרה": 19,
};

const TENS_MAP: Record<string, number> = {
  עשרים: 20,
  שלושים: 30,
  שלשים: 30,
  ארבעים: 40,
  חמישים: 50,
  חמשים: 50,
  שישים: 60,
  ששים: 60,
  שבעים: 70,
  שמונים: 80,
  תשעים: 90,
};

const HUNDREDS_MAP: Record<string, number> = {
  מאה: 100,
  מאתיים: 200,
  מאתים: 200,
  "שלוש מאות": 300,
  "שלש מאות": 300,
  "ארבע מאות": 400,
  "חמש מאות": 500,
  "שש מאות": 600,
  "שבע מאות": 700,
  "שמונה מאות": 800,
  "תשע מאות": 900,
};

const THOUSANDS_MAP: Record<string, number> = {
  אלף: 1000,
  אלפיים: 2000,
  אלפים: 2000,
  "שלושת אלפים": 3000,
  "ארבעת אלפים": 4000,
  "חמשת אלפים": 5000,
  "ששת אלפים": 6000,
  "שבעת אלפים": 7000,
  "שמונת אלפים": 8000,
  "תשעת אלפים": 9000,
};

function stripLeadingVav(tok: string): string {
  if (!tok.startsWith("ו") || tok.length < 3) return tok;
  const candidate = tok.slice(1);
  if (
    candidate in UNITS_MAP ||
    candidate in TENS_MAP ||
    candidate in HUNDREDS_MAP ||
    candidate in THOUSANDS_MAP ||
    candidate === "עשר" ||
    candidate === "עשרה" ||
    candidate === "מאות" ||
    candidate === "אלף" ||
    candidate === "אלפים" ||
    candidate === "חצי" ||
    candidate === "רבע" ||
    candidate === "שליש" ||
    candidate === "שלושת" ||
    candidate === "שלשת" ||
    candidate === "שני"
  ) {
    return candidate;
  }
  return tok;
}

const FILLER_UNIT_WORDS = new Set([
  "סנטימטרים",
  "סנטימטר",
  "סמ",
  "מילימטרים",
  "מילימטר",
  "ממ",
  "רוחב",
  "עובי",
  "מדף",
  "בערך",
  "שווה",
  "הוא",
  "של",
]);

function cleanSpokenText(raw: string): string {
  const s = String(raw || "")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["\u05F4'\u05F3]/g, "")
    .replace(/[\-\u05BE]/g, " ")
    .trim();

  if (!s) return "";
  return s
    .split(/\s+/)
    .filter((tok) => tok && !FILLER_UNIT_WORDS.has(tok))
    .join(" ")
    .trim();
}

function parseHebrewIntegerTokens(tokensInput: string[]): number | null {
  const tokens = tokensInput.map(stripLeadingVav).filter(Boolean);
  if (tokens.length === 0) return null;

  // Handle pure numeric token inside words
  if (tokens.length === 1 && /^\d+$/.test(tokens[0])) {
    return Number(tokens[0]);
  }

  let total = 0;
  let matchedAny = false;
  let i = 0;

  while (i < tokens.length) {
    const t0 = tokens[i];
    const t1 = tokens[i + 1];
    const pair = t1 ? `${t0} ${t1}` : "";

    if (/^\d+$/.test(t0)) {
      total += Number(t0);
      matchedAny = true;
      i += 1;
      continue;
    }

    if (pair && pair in THOUSANDS_MAP) {
      total += THOUSANDS_MAP[pair];
      matchedAny = true;
      i += 2;
      continue;
    }
    if (t0 in THOUSANDS_MAP) {
      total += THOUSANDS_MAP[t0];
      matchedAny = true;
      i += 1;
      continue;
    }

    if (pair && pair in HUNDREDS_MAP) {
      total += HUNDREDS_MAP[pair];
      matchedAny = true;
      i += 2;
      continue;
    }
    if (t0 in HUNDREDS_MAP) {
      total += HUNDREDS_MAP[t0];
      matchedAny = true;
      i += 1;
      continue;
    }

    if (pair && pair in TEENS_COMPOUND_MAP) {
      total += TEENS_COMPOUND_MAP[pair];
      matchedAny = true;
      i += 2;
      continue;
    }
    if (t0 in TEENS_COMPOUND_MAP) {
      total += TEENS_COMPOUND_MAP[t0];
      matchedAny = true;
      i += 1;
      continue;
    }

    if (t0 in TENS_MAP) {
      total += TENS_MAP[t0];
      matchedAny = true;
      i += 1;
      continue;
    }

    if (t0 in UNITS_MAP) {
      total += UNITS_MAP[t0];
      matchedAny = true;
      i += 1;
      continue;
    }

    // Unknown token breaks strict integer match
    return null;
  }

  return matchedAny ? total : null;
}

function parseFractionalTail(str: string): { rest: string; fraction: number } {
  let s = str.trim();
  const patterns: Array<{ re: RegExp; val: number }> = [
    { re: /(?:^|\s)ו?(?:שלושת|שלשת)\s+רבעי$/i, val: 0.75 },
    { re: /(?:^|\s)ו?שני\s+שליש(?:ים)?$/i, val: 0.67 },
    { re: /(?:^|\s)ו?חצי$/i, val: 0.5 },
    { re: /(?:^|\s)ו?רבע$/i, val: 0.25 },
    { re: /(?:^|\s)ו?שליש$/i, val: 0.33 },
  ];
  for (const p of patterns) {
    if (p.re.test(s)) {
      const rest = s.replace(p.re, "").trim();
      return { rest, fraction: p.val };
    }
  }
  return { rest: s, fraction: 0 };
}

function parseSpokenDecimalAfterPoint(rightRaw: string): number | null {
  const cleaned = rightRaw.trim();
  if (!cleaned) return null;

  if (/^\d+$/.test(cleaned)) {
    return Number("0." + cleaned);
  }

  const rawTokens = cleaned.split(/\s+/).map(stripLeadingVav).filter(Boolean);
  if (rawTokens.length === 0) return null;

  // If every token is a single digit word or digit character (e.g. "אפס חמש" -> ".05", "חמש" -> ".5")
  const allSingleDigits = rawTokens.every(
    (tk) => /^\d$/.test(tk) || tk in UNITS_MAP
  );
  if (allSingleDigits) {
    const digits = rawTokens
      .map((tk) => (/^\d$/.test(tk) ? tk : String(UNITS_MAP[tk])))
      .join("");
    const parsed = Number("0." + digits);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // Compound number after decimal point, e.g. "נקודה עשרים וחמש" -> 0.25
  const intVal = parseHebrewIntegerTokens(rawTokens);
  if (intVal != null && intVal >= 0) {
    const digits = String(Math.round(intVal));
    const parsed = Number("0." + digits);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseHebrewSpokenNumber(transcript: string): number | null {
  const cleaned = cleanSpokenText(transcript);
  if (!cleaned) return null;

  // Normalize comma decimal in direct numeric format e.g. "94,5" -> "94.5"
  const directNumeric = cleaned.replace(/^(\d+),(\d+)$/, "$1.$2");
  if (/^\d+(?:\.\d+)?$/.test(directNumeric)) {
    const n = Number(directNumeric);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }

  // Spoken decimal separator ("נקודה" or "פסיק")
  const pointSplit = cleaned.split(/\s*(?:נקודה|פסיק)\s+/);
  if (pointSplit.length === 2) {
    const leftRaw = pointSplit[0].trim();
    const rightRaw = pointSplit[1].trim();
    const intPart = leftRaw === "" ? 0 : parseHebrewIntegerTokens(leftRaw.split(/\s+/));
    const decPart = parseSpokenDecimalAfterPoint(rightRaw);
    if (intPart != null && decPart != null) {
      return Math.round((intPart + decPart) * 100) / 100;
    }
  }

  // Trailing spoken fraction ("תשעים וארבע וחצי", "34 וחצי", "חצי")
  const { rest, fraction } = parseFractionalTail(cleaned);
  if (fraction > 0) {
    if (!rest) return fraction;
    const baseNum = parseHebrewIntegerTokens(rest.split(/\s+/));
    if (baseNum != null) {
      return Math.round((baseNum + fraction) * 100) / 100;
    }
  }

  // Pure integer words ("עשרים ושמונה")
  const intOnly = parseHebrewIntegerTokens(cleaned.split(/\s+/));
  if (intOnly != null) {
    return intOnly;
  }

  // Last resort: extract embedded decimal/number if accompanied by extra unrecognized chatter
  const embedded = cleaned.match(/(\d+(?:[.,]\d+)?)/);
  if (embedded) {
    const n = Number(embedded[1].replace(",", "."));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }

  return null;
}
