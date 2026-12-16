import type { BookRow, VolumeNotationRule } from "../../types.ts";
import {
  HEBREW_COLLATOR,
  HEBREW_NUMERIC_COLLATOR,
  DEFAULT_NUMERIC_COLLATOR,
} from "../../../../shared/torah/gematriaAndCanon.ts";
import {
  compareCatalogBooks,
  compareSetBooks,
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  resolveBookAuthors,
  joinAuthorsDisplay,
} from "../../lib/torahUtils.ts";

export const SORT_STORAGE_KEY = "otzar_desktop_search_sort_v1";

export const ALLOWED_SORT_BY = [
  "torah_order",
  "volumes_asc",
  "volumes_desc",
  "relevance",
  "location_asc",
  "location_desc",
  "title_asc",
  "title_desc",
  "author_asc",
  "author_desc",
  "status_asc",
  "status_desc",
  "map_asc",
  "map_desc",
  "publisher_asc",
  "year_desc",
  "year_asc",
  "barcode_asc",
  "barcode_desc",
  "recent_desc",
] as const;

export type AiCheckedFilter = "all" | "unchecked" | "pending" | "checked";

export interface AuthorFilterOption {
  key: string;
  label: string;
  count: number;
}

export function sanitizeSortBy(val: unknown): string {
  return ALLOWED_SORT_BY.find((k) => k === val) ?? "torah_order";
}

export function sortDisplayBooks(
  list: BookRow[],
  sortBy: string,
  searchQuery: string,
  volumeNotationRules?: VolumeNotationRule[]
): BookRow[] {
  if (sortBy === "relevance" && searchQuery.trim()) {
    return list
      .map((book, idx) => ({ book, idx }))
      .sort((a, b) => {
        const sa = typeof a.book.searchScore === "number" ? a.book.searchScore : 0;
        const sb = typeof b.book.searchScore === "number" ? b.book.searchScore : 0;
        if (sb !== sa) return sb - sa;
        const setA = String(a.book.set_name || "").trim().toLowerCase();
        const setB = String(b.book.set_name || "").trim().toLowerCase();
        if (setA && setA === setB) {
          return compareSetBooks(a.book, b.book, volumeNotationRules);
        }
        return a.idx - b.idx;
      })
      .map((entry) => entry.book);
  }

  list.sort((a, b) => {
    switch (sortBy) {
      case "torah_order":
        return compareCatalogBooks(a, b, volumeNotationRules);
      case "volumes_asc":
        return compareCatalogBooksByVolume(a, b, volumeNotationRules);
      case "volumes_desc":
        return compareCatalogBooksByVolumeDesc(a, b, volumeNotationRules);
      case "title_asc": {
        const tCmp = HEBREW_COLLATOR.compare(a.title || "", b.title || "");
        return tCmp !== 0 ? tCmp : compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "title_desc": {
        const tCmp = HEBREW_COLLATOR.compare(b.title || "", a.title || "");
        return tCmp !== 0 ? tCmp : compareCatalogBooks(b, a, volumeNotationRules);
      }
      case "author_asc": {
        const aa = joinAuthorsDisplay(resolveBookAuthors(a), a.author);
        const ab = joinAuthorsDisplay(resolveBookAuthors(b), b.author);
        if (!aa && ab) return 1;
        if (aa && !ab) return -1;
        const cmp = HEBREW_COLLATOR.compare(aa, ab);
        return cmp !== 0 ? cmp : compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "author_desc": {
        const aa = joinAuthorsDisplay(resolveBookAuthors(a), a.author);
        const ab = joinAuthorsDisplay(resolveBookAuthors(b), b.author);
        if (!aa && ab) return 1;
        if (aa && !ab) return -1;
        const cmp = HEBREW_COLLATOR.compare(ab, aa);
        return cmp !== 0 ? cmp : compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "publisher_asc":
        return HEBREW_COLLATOR.compare(a.publisher || "", b.publisher || "");
      case "year_desc":
        return HEBREW_COLLATOR.compare(b.pub_year || "", a.pub_year || "");
      case "year_asc":
        return HEBREW_COLLATOR.compare(a.pub_year || "", b.pub_year || "");
      case "barcode_asc":
        return DEFAULT_NUMERIC_COLLATOR.compare(a.barcode || "", b.barcode || "");
      case "barcode_desc":
        return DEFAULT_NUMERIC_COLLATOR.compare(b.barcode || "", a.barcode || "");
      case "location_asc": {
        const cabA = a.cabinet_code || "תתת";
        const cabB = b.cabinet_code || "תתת";
        if (cabA !== cabB) return HEBREW_NUMERIC_COLLATOR.compare(cabA, cabB);
        const sA = a.shelf_number ?? 999;
        const sB = b.shelf_number ?? 999;
        if (sA !== sB) return sA - sB;
        return compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "location_desc": {
        const hasA = Boolean(a.cabinet_code);
        const hasB = Boolean(b.cabinet_code);
        if (hasA !== hasB) return hasA ? 1 : -1;
        const cabA = a.cabinet_code || "";
        const cabB = b.cabinet_code || "";
        if (cabA !== cabB) return HEBREW_NUMERIC_COLLATOR.compare(cabB, cabA);
        const sA = a.shelf_number ?? -1;
        const sB = b.shelf_number ?? -1;
        if (sA !== sB) return sB - sA;
        return compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "status_asc": {
        const rank: Record<string, number> = { available: 0, reference_only: 1, borrowed: 2 };
        const ra = rank[a.status] ?? 9;
        const rb = rank[b.status] ?? 9;
        return ra !== rb ? ra - rb : compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "status_desc": {
        const rank: Record<string, number> = { available: 0, reference_only: 1, borrowed: 2 };
        const ra = rank[a.status] ?? -1;
        const rb = rank[b.status] ?? -1;
        return ra !== rb ? rb - ra : compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "map_asc": {
        const mappedA = Boolean(a.cabinet_code && a.shelf_number != null);
        const mappedB = Boolean(b.cabinet_code && b.shelf_number != null);
        if (mappedA !== mappedB) return mappedA ? -1 : 1;
        const cabCmp = HEBREW_NUMERIC_COLLATOR.compare(a.cabinet_code || "", b.cabinet_code || "");
        if (cabCmp !== 0) return cabCmp;
        const sCmp = (a.shelf_number ?? 999) - (b.shelf_number ?? 999);
        return sCmp !== 0 ? sCmp : compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "map_desc": {
        const mappedA = Boolean(a.cabinet_code && a.shelf_number != null);
        const mappedB = Boolean(b.cabinet_code && b.shelf_number != null);
        if (mappedA !== mappedB) return mappedA ? 1 : -1;
        const cabCmp = HEBREW_NUMERIC_COLLATOR.compare(b.cabinet_code || "", a.cabinet_code || "");
        if (cabCmp !== 0) return cabCmp;
        const sCmp = (b.shelf_number ?? -1) - (a.shelf_number ?? -1);
        return sCmp !== 0 ? sCmp : compareCatalogBooks(a, b, volumeNotationRules);
      }
      case "recent_desc": {
        const ca = b.created_at || "";
        const cb = a.created_at || "";
        return ca < cb ? -1 : ca > cb ? 1 : 0;
      }
      default:
        return compareCatalogBooks(a, b, volumeNotationRules);
    }
  });

  return list;
}