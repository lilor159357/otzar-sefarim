export const MIN_RELAY_COPIES = 1;
export const MAX_RELAY_COPIES = 20;

export function normalizeRelayCopiesCount(raw: unknown): number | null {
  if (typeof raw === "boolean" || raw === null || raw === undefined) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 1) return null;
  return Math.max(MIN_RELAY_COPIES, Math.min(MAX_RELAY_COPIES, Math.round(num)));
}

export function applyInitialRelayCopiesCount(
  initialMeta: Record<string, unknown>,
  rawCopiesCount: unknown
): void {
  const copies = normalizeRelayCopiesCount(rawCopiesCount);
  if (copies !== null && copies > 1) {
    initialMeta._copies_count = copies;
  }
}

export function preserveRelayCopiesCount(
  preMeta: Record<string, unknown> | null | undefined,
  extracted: Record<string, unknown> | null | undefined
): void {
  const copies = normalizeRelayCopiesCount(preMeta?._copies_count);
  if (copies !== null && copies > 1 && extracted && typeof extracted === "object") {
    extracted._copies_count = copies;
  }
}

export function resolveReviewCopiesCount(
  extracted: Record<string, unknown> | null | undefined
): number {
  return normalizeRelayCopiesCount(extracted?._copies_count) ?? 1;
}

export function resolveShelfVolumeCopiesCount(
  rawVolCopies: unknown,
  extracted: Record<string, unknown> | null | undefined
): number {
  const volCopies = normalizeRelayCopiesCount(rawVolCopies);
  if (volCopies !== null && volCopies > 1) return volCopies;
  return resolveReviewCopiesCount(extracted);
}
