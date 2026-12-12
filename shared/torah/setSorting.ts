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
  barcode?: string;
}

export function compareSetBooks(
  a: SetSortableBook,
  b: SetSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const sa = String(a.sub_series || "").trim();
  const sb = String(b.sub_series || "").trim();
  const ra = sa ? torahSubSeriesRank(sa) : 999999;
  const rb = sb ? torahSubSeriesRank(sb) : 999999;
  const ga = a.set_global_number != null && Number.isFinite(Number(a.set_global_number)) ? Number(a.set_global_number) : null;
  const gb = b.set_global_number != null && Number.isFinite(Number(b.set_global_number)) ? Number(b.set_global_number) : null;

  // Canonical Torah sub-series order takes precedence across distinct canonical sections
  if (ra < 999999 && rb < 999999 && ra !== rb) {
    return ra - rb;
  }
  if (ga != null && gb != null && ga !== gb && (sa === sb || ra === 999999 || rb === 999999)) {
    return ga - gb;
  }
  if (sa !== sb) {
    if (ra !== rb) return ra - rb;
    if (ga != null && gb == null) return -1;
    if (ga == null && gb != null) return 1;
    if (!sa) return 1;
    if (!sb) return -1;
    const subVolCmp = torahNaturalVolumeRank(sa, customRules) - torahNaturalVolumeRank(sb, customRules);
    if (subVolCmp !== 0) return subVolCmp;
    return compareHebrewStrings(sa, sb);
  }
  if (ga != null && gb == null) return -1;
  if (ga == null && gb != null) return 1;
  if (ga != null && gb != null && ga !== gb) return ga - gb;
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
  const ga = a.set_global_number != null && Number.isFinite(Number(a.set_global_number)) ? Number(a.set_global_number) : null;
  const gb = b.set_global_number != null && Number.isFinite(Number(b.set_global_number)) ? Number(b.set_global_number) : null;

  // 1. Explicit global volume index inside set (1, 2, 3...) when present on both
  if (ga != null && gb != null && ga !== gb) {
    return ga - gb;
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

  // 3. Fallback when only one book has set_global_number
  if (ga != null && gb == null) return -1;
  if (ga == null && gb != null) return 1;

  // 4. Fallback to canonical/sub-series, title, barcode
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
