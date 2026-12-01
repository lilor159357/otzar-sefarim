export const CANONICAL_FORMAT_SIZES = [
  "רגיל",
  "גדול (פוליו)",
  "בינוני",
  "קטן (כיס)",
] as const;

export type CanonicalFormatSize = (typeof CANONICAL_FORMAT_SIZES)[number];

const FORMAT_SIZE_ALIAS_MAP = new Map<string, CanonicalFormatSize>([
  ["pocket", "קטן (כיס)"],
  ["small", "קטן (כיס)"],
  ["כיס", "קטן (כיס)"],
  ["קטן", "קטן (כיס)"],
  ["קטן (כיס)", "קטן (כיס)"],
  ["קטן / כיס", "קטן (כיס)"],
  ["קטן/כיס", "קטן (כיס)"],
  ["פורמט כיס", "קטן (כיס)"],
  ["ספר כיס", "קטן (כיס)"],

  ["medium", "בינוני"],
  ["בינוני", "בינוני"],

  ["standard", "רגיל"],
  ["regular", "רגיל"],
  ["normal", "רגיל"],
  ["רגיל", "רגיל"],
  ["סטנדרטי", "רגיל"],

  ["large", "גדול (פוליו)"],
  ["folio", "גדול (פוליו)"],
  ["big", "גדול (פוליו)"],
  ["oversize", "גדול (פוליו)"],
  ["oversized", "גדול (פוליו)"],
  ["גדול", "גדול (פוליו)"],
  ["מוגדל", "גדול (פוליו)"],
  ["פוליו", "גדול (פוליו)"],
  ["גדול (פוליו)", "גדול (פוליו)"],
  ["גדול / פוליו", "גדול (פוליו)"],
  ["גדול/פוליו", "גדול (פוליו)"],
]);

export function normalizeFormatSize(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const compact = s
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const mapped = FORMAT_SIZE_ALIAS_MAP.get(compact);
  if (mapped) return mapped;
  const noParens = compact.replace(/[()]/g, "").replace(/\s+/g, " ").trim();
  const mappedNoParens = FORMAT_SIZE_ALIAS_MAP.get(noParens);
  if (mappedNoParens) return mappedNoParens;
  return s;
}

export function formatSizeEquals(a: unknown, b: unknown): boolean {
  return normalizeFormatSize(a) === normalizeFormatSize(b);
}
