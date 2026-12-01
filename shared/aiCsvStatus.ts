export type AiCsvStatus = "unchecked" | "pending" | "checked";

export function normalizeAiCsvStatus(rawStatus: unknown, checkedAt?: unknown): AiCsvStatus {
  const s = String(rawStatus ?? "").trim().toLowerCase();
  if (s === "pending") return "pending";
  if (s === "checked") return "checked";
  if (checkedAt && String(checkedAt).trim()) return "checked";
  return "unchecked";
}

export function resolveBookAiCsvStatus(
  book: { ai_csv_status?: unknown; ai_csv_checked_at?: unknown } | null | undefined
): AiCsvStatus {
  if (!book) return "unchecked";
  return normalizeAiCsvStatus(book.ai_csv_status, book.ai_csv_checked_at);
}
