export interface ShelfSetVolumeInput {
  title?: string | null;
  volume?: string | null;
  sub_series?: string | null;
  set_global_number?: number | null;
  coverage_range?: string | null;
  format_size?: string | null;
  pub_year?: string | null;
  copiesCount?: number | null;
  notes?: string | null;
}

function cleanStr(val: unknown): string {
  return String(val ?? "").replace(/\s+/g, " ").trim();
}

function containsSegment(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  return haystack.includes(needle);
}

/**
 * Checks whether a shelf-set row contains any identifying book field
 * (title, volume, sub_series, coverage_range, notes, or set_global_number > 0).
 */
export function hasShelfSetRowContent(row: ShelfSetVolumeInput | null | undefined): boolean {
  if (!row || typeof row !== "object") return false;
  if (cleanStr(row.title)) return true;
  if (cleanStr(row.volume)) return true;
  if (cleanStr(row.sub_series)) return true;
  if (cleanStr(row.coverage_range)) return true;
  if (cleanStr(row.notes)) return true;
  const gn = Number(row.set_global_number);
  if (Number.isFinite(gn) && gn > 0) return true;
  return false;
}

/**
 * Filters active shelf-set rows for validation & submission.
 * Supports single-row fallback when the row itself is empty only if a non-empty top-level title/set name exists.
 */
export function selectApprovableShelfSetRows<T extends ShelfSetVolumeInput>(
  rows: T[],
  fallbackSetOrTitle?: string | null
): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const withContent = rows.filter((r) => hasShelfSetRowContent(r));
  if (withContent.length > 0) return withContent;
  if (rows.length === 1 && cleanStr(fallbackSetOrTitle)) {
    return rows;
  }
  return [];
}

/**
 * Resolves a clean, distinct book title for a shelf-set row without trailing dashes
 * or empty parentheses, ensuring rows with empty volume remain independent books
 * named by their explicit row title, sub_series, coverage_range, or notes.
 */
export function resolveShelfSetBookTitle(params: {
  rowTitle?: unknown;
  setName?: unknown;
  baseTitle?: unknown;
  subSeries?: unknown;
  volume?: unknown;
  coverageRange?: unknown;
  notes?: unknown;
}): string {
  const rowTitle = cleanStr(params.rowTitle);
  const setName = cleanStr(params.setName);
  const baseTitle = cleanStr(params.baseTitle);
  const subSeries = cleanStr(params.subSeries);
  const volume = cleanStr(params.volume);
  const coverage = cleanStr(params.coverageRange);
  const notes = cleanStr(params.notes);

  if (rowTitle) {
    return rowTitle;
  }

  // Prefer explicit baseTitle when genuinely different from setName, otherwise setName/baseTitle stem
  const stem = setName || baseTitle;
  if (stem) {
    const subPart = subSeries && !containsSegment(stem, subSeries) ? subSeries : "";
    const volPart =
      volume &&
      !containsSegment(stem, volume) &&
      (!subPart || !containsSegment(subPart, volume))
        ? volume
        : "";

    if (subPart && volPart) {
      return `${stem} - ${subPart} (${volPart})`;
    }
    if (subPart) {
      return `${stem} - ${subPart}`;
    }
    if (volPart) {
      return `${stem} ${volPart}`;
    }
    if (coverage && !containsSegment(stem, coverage)) {
      return `${stem} - ${coverage}`;
    }
    if (notes && !containsSegment(stem, notes)) {
      return `${stem} - ${notes}`;
    }
    return stem;
  }

  if (subSeries && volume && !containsSegment(subSeries, volume)) {
    return `${subSeries} (${volume})`;
  }
  return subSeries || volume || coverage || notes || "";
}
