import {
  compareHebrewStrings,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  torahSubSeriesRank,
  type VolumeNotationRule,
} from "./gematriaAndCanon.ts";

export interface SetSortableBook {
  title?: string;
  volume?: string;
  sub_series?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
  barcode?: string;
}

function normalizePositiveGlobalNumber(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function compareSetBooks(
  a: SetSortableBook,
  b: SetSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  // Strict Weak Ordering:
  // Bucket 0: entries with explicit set_global_number > 0 ordered ascending by set_global_number.
  // Bucket 1: entries without set_global_number ordered by canonical sub-series, non-empty sub-series, volume, title, barcode.
  const ga = normalizePositiveGlobalNumber(a.set_global_number);
  const gb = normalizePositiveGlobalNumber(b.set_global_number);

  if (ga != null && gb == null) return -1;
  if (ga == null && gb != null) return 1;
  if (ga != null && gb != null) {
    if (ga !== gb) return ga - gb;
    const ea = normalizePositiveGlobalNumber(a.set_global_end) ?? ga;
    const eb = normalizePositiveGlobalNumber(b.set_global_end) ?? gb;
    if (ea !== eb) return ea - eb;
  }

  const sa = String(a.sub_series || "").trim();
  const sb = String(b.sub_series || "").trim();
  const ra = sa ? torahSubSeriesRank(sa) : 999999;
  const rb = sb ? torahSubSeriesRank(sb) : 999999;
  if (ra !== rb) return ra - rb;

  if (sa !== sb) {
    if (!sa) return 1;
    if (!sb) return -1;
    const subVolCmp = torahNaturalVolumeRank(sa, customRules) - torahNaturalVolumeRank(sb, customRules);
    if (subVolCmp !== 0) return subVolCmp;
    return compareHebrewStrings(sa, sb);
  }

  const volCmp = torahNaturalVolumeSort(a.volume, b.volume, customRules);
  if (volCmp !== 0) return volCmp;

  const titleCmp = compareHebrewStrings(String(a.title || ""), String(b.title || ""));
  if (titleCmp !== 0) return titleCmp;

  return compareHebrewStrings(String(a.barcode || ""), String(b.barcode || ""));
}

export interface CatalogSortableBook extends SetSortableBook {
  set_name?: string;
}

export function compareSetBooksByVolume(
  a: SetSortableBook,
  b: SetSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const ga = normalizePositiveGlobalNumber(a.set_global_number);
  const gb = normalizePositiveGlobalNumber(b.set_global_number);

  // Strict Weak Ordering:
  // 1. Entries with explicit set_global_number > 0 come first, ordered by set_global_number
  if (ga != null && gb == null) return -1;
  if (ga == null && gb != null) return 1;
  if (ga != null && gb != null) {
    if (ga !== gb) return ga - gb;
    const ea = normalizePositiveGlobalNumber(a.set_global_end) ?? ga;
    const eb = normalizePositiveGlobalNumber(b.set_global_end) ?? gb;
    if (ea !== eb) return ea - eb;
  }

  // 2. Natural Torah/numeric volume ranking (חלק א', חלק ב', ..., 1, 2, א-1)
  const va = String(a.volume || "").trim();
  const vb = String(b.volume || "").trim();
  const ra = torahNaturalVolumeRank(va, customRules);
  const rb = torahNaturalVolumeRank(vb, customRules);
  if (ra !== rb) return ra - rb;
  if (va !== vb) {
    const volTextCmp = compareHebrewStrings(va, vb);
    if (volTextCmp !== 0) return volTextCmp;
  }

  // 3. Tie-break deterministically via canonical/sub-series, title, barcode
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
  const grpCmp = compareHebrewStrings(groupA, groupB);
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
  const grpCmp = compareHebrewStrings(groupA, groupB);
  if (grpCmp !== 0) return grpCmp;
  return compareSetBooksByVolume(b, a, customRules);
}
