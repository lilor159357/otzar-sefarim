import { useEffect, useState } from "react";
import {
  getDefaultCategoryTaxonomy,
  sanitizeCategoryTaxonomy,
  slugifyCategoryId,
  normalizeCategoryQuotes,
  categoryLookupKey,
  type CategoryTaxonomyConfig,
} from "../../../shared/torah/categoryTaxonomy.ts";

interface TaxonomyCacheState {
  taxonomy: CategoryTaxonomyConfig;
  counts: Record<string, number>;
  loaded: boolean;
}

let cachedState: TaxonomyCacheState = {
  taxonomy: getDefaultCategoryTaxonomy(),
  counts: {},
  loaded: false,
};
let inflight: Promise<TaxonomyCacheState> | null = null;
const listeners = new Set<(s: TaxonomyCacheState) => void>();

function broadcast(next: TaxonomyCacheState) {
  cachedState = next;
  for (const fn of listeners) fn(next);
}

export async function refreshCategoryTaxonomy(): Promise<TaxonomyCacheState> {
  if (inflight) return inflight;
  inflight = fetch("/api/categories/taxonomy")
    .then(async (res) => {
      if (!res.ok) return cachedState;
      const data = await res.json();
      const next: TaxonomyCacheState = {
        taxonomy: sanitizeCategoryTaxonomy(data.taxonomy),
        counts: data.counts && typeof data.counts === "object" ? data.counts : {},
        loaded: true,
      };
      broadcast(next);
      return next;
    })
    .catch(() => cachedState)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function setCategoryTaxonomyCache(
  taxonomy: CategoryTaxonomyConfig,
  counts?: Record<string, number>
): void {
  broadcast({
    taxonomy: sanitizeCategoryTaxonomy(taxonomy),
    counts: counts ?? cachedState.counts,
    loaded: true,
  });
}

export async function addCanonicalCategoryQuick(
  rawName: string
): Promise<{ ok: boolean; name?: string; error?: string }> {
  const name = normalizeCategoryQuotes(rawName);
  if (!name) return { ok: false, error: "שם קטגוריה ריק" };
  const current = cachedState.loaded ? cachedState.taxonomy : (await refreshCategoryTaxonomy()).taxonomy;
  if (current.categories.some((c) => categoryLookupKey(c.name) === categoryLookupKey(name))) {
    return { ok: true, name };
  }
  const next: CategoryTaxonomyConfig = {
    ...current,
    categories: [
      ...current.categories,
      {
        id: slugifyCategoryId(name, current.categories.length),
        name,
        order: current.categories.length + 1,
      },
    ],
  };
  const res = await fetch("/api/categories/taxonomy", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ taxonomy: next }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: data.error || "נדרשת הרשאת מנהל ליצירת קטגוריה חדשה" };
  }
  setCategoryTaxonomyCache(data.taxonomy, data.counts);
  return { ok: true, name };
}

export function useCategoryTaxonomy() {
  const [state, setState] = useState<TaxonomyCacheState>(cachedState);

  useEffect(() => {
    const listener = (next: TaxonomyCacheState) => setState(next);
    listeners.add(listener);
    if (!cachedState.loaded) {
      void refreshCategoryTaxonomy();
    }
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return {
    taxonomy: state.taxonomy,
    counts: state.counts,
    loaded: state.loaded,
    refresh: refreshCategoryTaxonomy,
  };
}
