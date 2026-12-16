import { resolveBookAuthors, resolveBookTitles } from "./multiFieldNormalizers.ts";

export type SuspiciousCharFieldKey =
  | "title"
  | "set_name"
  | "sub_series"
  | "author"
  | "volume"
  | "publisher"
  | "notes";

export interface SuspiciousCharDetail {
  char: string;
  codePoint: string;
  script: string;
  count: number;
}

export interface SuspiciousFieldFinding {
  field: SuspiciousCharFieldKey;
  fieldLabel: string;
  chars: SuspiciousCharDetail[];
  snippet: string;
}

export interface BookSuspiciousCharWarning {
  barcode: string;
  bookTitle: string;
  findings: SuspiciousFieldFinding[];
}

export interface SuspiciousCharBookInput {
  barcode?: string | null;
  title?: string | null;
  titles?: unknown;
  titles_json?: unknown;
  set_name?: string | null;
  sub_series?: string | null;
  author?: string | null;
  authors?: unknown;
  authors_json?: unknown;
  volume?: string | null;
  publisher?: string | null;
  notes?: string | null;
}

const FIELD_LABELS_HE: Record<SuspiciousCharFieldKey, string> = {
  title: "שם הספר",
  set_name: "שם הסט",
  sub_series: "תת-סדרה",
  author: "מחבר",
  volume: "כרך / חלק",
  publisher: "הוצאה לאור",
  notes: "הערות",
};

// Allowed: Hebrew letters (א-ת), niqqud/cantillation, Hebrew punctuation (־׳״),
// ASCII English letters, digits, whitespace/newlines, and standard punctuation.
const SUSPICIOUS_CHAR_RE =
  /[^\u0591-\u05C7\u05D0-\u05EA\u05BE\u05F3\u05F4A-Za-z0-9\s"'\u2018\u2019\u201C\u201D\-\u2013\u2014.,:;/()\[\]!?+&*\u00B7\u2022|]/g;

// Symbolic volume markers supported in Torah catalogs (e.g. "★", "✦") are allowed inside volume.
const VOLUME_SYMBOL_CHARS_RE = /[\u2605\u2726\u25CF\u25C6\u25AA\u25CA]/g;

function classifyCharScript(cp: number): string {
  if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f) || (cp >= 0x08a0 && cp <= 0x08ff) || (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff)) {
    return "ערבית";
  }
  if ((cp >= 0x0400 && cp <= 0x052f) || (cp >= 0x2de0 && cp <= 0x2dff) || (cp >= 0xa640 && cp <= 0xa69f)) {
    return "קירילית";
  }
  if ((cp >= 0x0370 && cp <= 0x03ff) || (cp >= 0x1f00 && cp <= 0x1fff)) {
    return "יוונית";
  }
  if (cp >= 0x00c0 && cp <= 0x024f) {
    return "לטינית מורחבת";
  }
  if (cp === 0xfffd) {
    return "תו פגום";
  }
  return "תו חריג";
}

function buildSnippetAround(text: string, firstIdx: number, maxLen = 60): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= maxLen) return flat;
  const start = Math.max(0, firstIdx - 18);
  const end = Math.min(flat.length, start + maxLen);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < flat.length ? "…" : "";
  return `${prefix}${flat.slice(start, end).trim()}${suffix}`;
}

export function findSuspiciousCharsInText(
  rawText: string | null | undefined,
  options?: { allowVolumeSymbols?: boolean }
): { chars: SuspiciousCharDetail[]; snippet: string } | null {
  const text = String(rawText || "");
  if (!text) return null;
  const normalizedForScan = options?.allowVolumeSymbols
    ? text.replace(VOLUME_SYMBOL_CHARS_RE, " ")
    : text;

  const counts = new Map<string, number>();
  let firstIdx = -1;
  SUSPICIOUS_CHAR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SUSPICIOUS_CHAR_RE.exec(normalizedForScan)) !== null) {
    const ch = m[0];
    if (firstIdx === -1) firstIdx = m.index;
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  if (counts.size === 0) return null;

  const chars: SuspiciousCharDetail[] = [];
  for (const [char, count] of counts.entries()) {
    const cp = char.codePointAt(0) ?? 0;
    chars.push({
      char,
      codePoint: "U+" + cp.toString(16).toUpperCase().padStart(4, "0"),
      script: classifyCharScript(cp),
      count,
    });
  }
  return {
    chars,
    snippet: buildSnippetAround(text, firstIdx),
  };
}

export function detectSuspiciousCharsInBook(book: SuspiciousCharBookInput): SuspiciousFieldFinding[] {
  const findings: SuspiciousFieldFinding[] = [];
  const check = (field: SuspiciousCharFieldKey, values: Array<string | null | undefined>, allowVolumeSymbols = false) => {
    const mergedText = values
      .map((v) => String(v || "").trim())
      .filter(Boolean)
      .join(" | ");
    if (!mergedText) return;
    const hit = findSuspiciousCharsInText(mergedText, { allowVolumeSymbols });
    if (!hit) return;
    findings.push({
      field,
      fieldLabel: FIELD_LABELS_HE[field],
      chars: hit.chars,
      snippet: hit.snippet,
    });
  };

  const titles = resolveBookTitles({
    title: book.title ?? undefined,
    titles: book.titles,
    titles_json: book.titles_json,
  });
  check("title", titles.length > 0 ? titles : [book.title]);
  check("set_name", [book.set_name]);
  check("sub_series", [book.sub_series]);

  const authors = resolveBookAuthors({
    author: book.author ?? undefined,
    authors: book.authors,
    authors_json: book.authors_json,
  });
  check("author", authors.length > 0 ? authors : [book.author]);
  check("volume", [book.volume], true);
  check("publisher", [book.publisher]);
  check("notes", [book.notes]);

  return findings;
}
