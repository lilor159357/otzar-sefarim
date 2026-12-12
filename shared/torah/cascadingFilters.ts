export type FacetDimension =
  | "status"
  | "category"
  | "cabinet"
  | "shelf"
  | "setType"
  | "specificSet"
  | "missingSetOnly"
  | "author"
  | "publisher"
  | "format"
  | "aiChecked";

export interface FacetAuthorRef {
  key: string;
  label: string;
}

export interface FacetBookItem<T = unknown> {
  raw: T;
  cabinetKey: string;
  shelfKey: string;
  setName: string;
  hasSet: boolean;
  hasMissingVolumes: boolean;
  authors: FacetAuthorRef[];
  isMultiAuthor: boolean;
  publisher: string;
  format: string;
  categories: string[];
  status: string;
  aiCsvStatus: string;
}

export interface FacetCabinetDef {
  key: string;
  code: string;
  mainSubject?: string;
  shelvesCount?: number;
}

export interface FacetOption {
  value: string;
  label: string;
  count: number;
  keywords?: string;
}

export interface CascadingFilterState {
  status: string;
  category: string;
  cabinet: string;
  shelf: string;
  setType: string;
  specificSet: string;
  missingSetOnly: boolean;
  author: string;
  publisher: string;
  format: string;
  aiChecked: string;
}

export const DEFAULT_CASCADING_FILTER_STATE: CascadingFilterState = {
  status: "all",
  category: "all",
  cabinet: "all",
  shelf: "all",
  setType: "all",
  specificSet: "all",
  missingSetOnly: false,
  author: "all",
  publisher: "all",
  format: "all",
  aiChecked: "all",
};

export interface CascadingFacetsResult<T = unknown> {
  filteredItems: FacetBookItem<T>[];
  cabinetOptions: FacetOption[];
  unassignedCabinetCount: number;
  shelfOptions: FacetOption[];
  setTypeCounts: { all: number; set_only: number; single_only: number };
  specificSetOptions: FacetOption[];
  missingSetBooksCount: number;
  missingSetNamesCount: number;
  authorOptions: { multiCount: number; opts: FacetOption[] };
  publisherOptions: FacetOption[];
  formatOptions: FacetOption[];
  categoryOptions: FacetOption[];
  statusCounts: { all: number; byValue: Record<string, number> };
  aiCheckedCounts: { all: number; unchecked: number; pending: number; checked: number };
}

/**
 * Normalizes Hebrew/Latin search queries for SearchableSelect comboboxes:
 * strips niqqud & cantillation, geresh/gershayim/quotes, hyphens/maqqef, and collapses whitespace.
 */
export function normalizeSearchableSelectQuery(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/['"״׳`´]/g, "")
    .replace(/[-–—\u05BE/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function toKtivHaserToken(token: string): string {
  if (token.length <= 2) return token;
  return token[0] + token.slice(1, -1).replace(/[וי]/g, "") + token[token.length - 1];
}

export function matchesSearchableSelectOption(
  label: string,
  query: string,
  keywords?: string
): boolean {
  const normQuery = normalizeSearchableSelectQuery(query);
  if (!normQuery) return true;
  const haystack = normalizeSearchableSelectQuery(
    keywords ? `${label} ${keywords}` : label
  );
  if (!haystack) return false;
  if (haystack.includes(normQuery)) return true;
  const tokens = normQuery.split(" ").filter(Boolean);
  if (tokens.length > 0 && tokens.every((tok) => haystack.includes(tok))) {
    return true;
  }
  const haystackTokens = haystack.split(" ").filter(Boolean).map(toKtivHaserToken);
  return (
    tokens.length > 0 &&
    tokens.every((tok) => {
      const skel = toKtivHaserToken(tok);
      return haystackTokens.some((ht) => ht.includes(skel));
    })
  );
}

export function matchesFacetBook<T>(
  item: FacetBookItem<T>,
  state: CascadingFilterState,
  omitDimension?: FacetDimension
): boolean {
  if (omitDimension !== "status" && state.status !== "all") {
    if (item.status !== state.status) return false;
  }

  if (omitDimension !== "category" && state.category !== "all") {
    if (!item.categories.includes(state.category)) return false;
  }

  if (omitDimension !== "cabinet") {
    if (state.cabinet === "unassigned") {
      if (item.cabinetKey && item.cabinetKey !== "unassigned") return false;
    } else if (state.cabinet !== "all") {
      if (item.cabinetKey !== state.cabinet) return false;
    }
  }

  const skipShelfForCabinetLeaveOneOut =
    omitDimension === "cabinet" && state.cabinet !== "all";
  if (
    omitDimension !== "shelf" &&
    !skipShelfForCabinetLeaveOneOut &&
    state.shelf !== "all" &&
    state.cabinet !== "unassigned"
  ) {
    if (item.shelfKey !== state.shelf) return false;
  }

  if (omitDimension !== "setType") {
    if (state.setType === "set_only" && !item.hasSet) return false;
    if (state.setType === "single_only" && item.hasSet) return false;
  }

  if (omitDimension !== "specificSet" && state.specificSet !== "all") {
    if (item.setName !== state.specificSet) return false;
  }

  if (omitDimension !== "missingSetOnly" && state.missingSetOnly) {
    if (!item.hasMissingVolumes) return false;
  }

  if (omitDimension !== "author") {
    if (state.author === "__multi__") {
      if (!item.isMultiAuthor) return false;
    } else if (state.author !== "all") {
      if (!item.authors.some((a) => a.key === state.author)) return false;
    }
  }

  if (omitDimension !== "publisher" && state.publisher !== "all") {
    if (item.publisher !== state.publisher) return false;
  }

  if (omitDimension !== "format" && state.format !== "all") {
    if (item.format !== state.format) return false;
  }

  if (omitDimension !== "aiChecked" && state.aiChecked !== "all") {
    if (item.aiCsvStatus !== state.aiChecked) return false;
  }

  return true;
}

function defaultPickAuthorLabel(variants: Map<string, number>): string {
  let best = "";
  let bestScore = -1;
  for (const [label, count] of variants.entries()) {
    const score = count * 100 - label.length * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = label;
    }
  }
  return best;
}

export function computeCascadingFacets<T>(
  items: FacetBookItem<T>[],
  state: CascadingFilterState,
  cabinets: FacetCabinetDef[],
  pickAuthorLabel: (variants: Map<string, number>) => string = defaultPickAuthorLabel
): CascadingFacetsResult<T> {
  const filteredItems = items.filter((it) => matchesFacetBook(it, state));

  // 1. Cabinet (omit cabinet + shelf)
  const cabPool = items.filter((it) => matchesFacetBook(it, state, "cabinet"));
  const cabCounts = new Map<string, number>();
  let unassignedCabinetCount = 0;
  for (const it of cabPool) {
    if (!it.cabinetKey || it.cabinetKey === "unassigned") {
      unassignedCabinetCount++;
    } else {
      cabCounts.set(it.cabinetKey, (cabCounts.get(it.cabinetKey) || 0) + 1);
    }
  }
  const populatedCabinets: FacetOption[] = [];
  const emptyCabinets: FacetOption[] = [];
  for (const cab of cabinets) {
    const count = cabCounts.get(cab.key) || 0;
    const opt: FacetOption = {
      value: cab.key,
      label: cab.mainSubject ? `ארון ${cab.code} · ${cab.mainSubject}` : `ארון ${cab.code}`,
      count,
      keywords: [cab.code, cab.mainSubject || ""].filter(Boolean).join(" "),
    };
    if (count > 0) {
      populatedCabinets.push(opt);
    } else {
      emptyCabinets.push(opt);
    }
  }
  const cabinetOptions: FacetOption[] = [...populatedCabinets, ...emptyCabinets];

  // 2. Shelf: full 1..shelvesCount for active cabinet (or 1..max across cabinets when "all")
  const shelfCounts = new Map<string, number>();
  if (state.cabinet !== "unassigned") {
    const activeCab =
      state.cabinet !== "all" ? cabinets.find((c) => c.key === state.cabinet) : undefined;
    const shelvesCount =
      state.cabinet !== "all"
        ? Math.max(1, Math.floor(Number(activeCab?.shelvesCount) || 5))
        : cabinets.reduce(
            (mx, c) => Math.max(mx, Math.floor(Number(c.shelvesCount) || 5)),
            5
          );
    for (let s = 1; s <= shelvesCount; s++) {
      shelfCounts.set(String(s), 0);
    }
    const shelfPool = items.filter((it) => matchesFacetBook(it, state, "shelf"));
    for (const it of shelfPool) {
      if (!it.shelfKey) continue;
      shelfCounts.set(it.shelfKey, (shelfCounts.get(it.shelfKey) || 0) + 1);
    }
  }
  const shelfOptions: FacetOption[] = Array.from(shelfCounts.entries())
    .sort((a, b) => {
      const na = Number(a[0]);
      const nb = Number(b[0]);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a[0].localeCompare(b[0], "he", { numeric: true });
    })
    .map(([key, count]) => ({
      value: key,
      label: `מדף ${key}`,
      count,
    }));

  // 3. Set Type
  const setTypePool = items.filter((it) => matchesFacetBook(it, state, "setType"));
  let setOnlyCount = 0;
  let singleOnlyCount = 0;
  for (const it of setTypePool) {
    if (it.hasSet) setOnlyCount++;
    else singleOnlyCount++;
  }

  // 4. Specific Set
  const setPool = items.filter((it) => matchesFacetBook(it, state, "specificSet"));
  const setCounts = new Map<string, number>();
  for (const it of setPool) {
    if (!it.setName) continue;
    setCounts.set(it.setName, (setCounts.get(it.setName) || 0) + 1);
  }
  const specificSetOptions: FacetOption[] = Array.from(setCounts.entries())
    .sort((a, b) => a[0].localeCompare(b[0], "he"))
    .map(([name, count]) => ({ value: name, label: name, count }));

  // 5. Missing Set Volumes
  const missingPool = items.filter((it) => matchesFacetBook(it, state, "missingSetOnly"));
  let missingSetBooksCount = 0;
  const missingSetNamesSet = new Set<string>();
  for (const it of missingPool) {
    if (it.hasMissingVolumes) {
      missingSetBooksCount++;
      if (it.setName) missingSetNamesSet.add(it.setName);
    }
  }

  // 6. Author
  const authorPool = items.filter((it) => matchesFacetBook(it, state, "author"));
  const authorGroups = new Map<string, { variants: Map<string, number>; count: number }>();
  let multiAuthorCount = 0;
  for (const it of authorPool) {
    if (it.isMultiAuthor) multiAuthorCount++;
    const seenKeys = new Set<string>();
    for (const ref of it.authors) {
      if (!ref.key) continue;
      let grp = authorGroups.get(ref.key);
      if (!grp) {
        grp = { variants: new Map(), count: 0 };
        authorGroups.set(ref.key, grp);
      }
      if (ref.label) {
        grp.variants.set(ref.label, (grp.variants.get(ref.label) || 0) + 1);
      }
      if (!seenKeys.has(ref.key)) {
        seenKeys.add(ref.key);
        grp.count++;
      }
    }
  }
  const authorOpts: FacetOption[] = Array.from(authorGroups.entries())
    .map(([key, grp]) => ({
      value: key,
      label: pickAuthorLabel(grp.variants) || key,
      count: grp.count,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "he"));

  // 7. Publisher
  const pubPool = items.filter((it) => matchesFacetBook(it, state, "publisher"));
  const pubCounts = new Map<string, number>();
  for (const it of pubPool) {
    if (!it.publisher) continue;
    pubCounts.set(it.publisher, (pubCounts.get(it.publisher) || 0) + 1);
  }
  const publisherOptions: FacetOption[] = Array.from(pubCounts.entries())
    .sort((a, b) => a[0].localeCompare(b[0], "he"))
    .map(([name, count]) => ({ value: name, label: name, count }));

  // 8. Format
  const fmtPool = items.filter((it) => matchesFacetBook(it, state, "format"));
  const fmtCounts = new Map<string, number>();
  for (const it of fmtPool) {
    if (!it.format) continue;
    fmtCounts.set(it.format, (fmtCounts.get(it.format) || 0) + 1);
  }
  const formatOptions: FacetOption[] = Array.from(fmtCounts.entries())
    .sort((a, b) => a[0].localeCompare(b[0], "he"))
    .map(([name, count]) => ({ value: name, label: name, count }));

  // 9. Category
  const catPool = items.filter((it) => matchesFacetBook(it, state, "category"));
  const catCounts = new Map<string, number>();
  for (const it of catPool) {
    const seen = new Set<string>();
    for (const c of it.categories) {
      if (!c || seen.has(c)) continue;
      seen.add(c);
      catCounts.set(c, (catCounts.get(c) || 0) + 1);
    }
  }
  const categoryOptions: FacetOption[] = Array.from(catCounts.entries())
    .sort((a, b) => a[0].localeCompare(b[0], "he"))
    .map(([name, count]) => ({ value: name, label: name, count }));

  // 10. Status
  const statusPool = items.filter((it) => matchesFacetBook(it, state, "status"));
  const statusByValue: Record<string, number> = {};
  for (const it of statusPool) {
    if (!it.status) continue;
    statusByValue[it.status] = (statusByValue[it.status] || 0) + 1;
  }

  // 11. AI CSV Checked
  const aiPool = items.filter((it) => matchesFacetBook(it, state, "aiChecked"));
  let unchecked = 0;
  let pending = 0;
  let checked = 0;
  for (const it of aiPool) {
    if (it.aiCsvStatus === "checked") checked++;
    else if (it.aiCsvStatus === "pending") pending++;
    else unchecked++;
  }

  return {
    filteredItems,
    cabinetOptions,
    unassignedCabinetCount,
    shelfOptions,
    setTypeCounts: {
      all: setTypePool.length,
      set_only: setOnlyCount,
      single_only: singleOnlyCount,
    },
    specificSetOptions,
    missingSetBooksCount,
    missingSetNamesCount: missingSetNamesSet.size,
    authorOptions: {
      multiCount: multiAuthorCount,
      opts: authorOpts,
    },
    publisherOptions,
    formatOptions,
    categoryOptions,
    statusCounts: {
      all: statusPool.length,
      byValue: statusByValue,
    },
    aiCheckedCounts: {
      all: aiPool.length,
      unchecked,
      pending,
      checked,
    },
  };
}

const DEFAULT_RESET_ORDER: FacetDimension[] = [
  "shelf",
  "specificSet",
  "missingSetOnly",
  "setType",
  "author",
  "publisher",
  "format",
  "category",
  "aiChecked",
  "status",
  "cabinet",
];

function isDimensionActive(state: CascadingFilterState, dim: FacetDimension): boolean {
  if (dim === "missingSetOnly") return Boolean(state.missingSetOnly);
  return state[dim] !== "all";
}

function resetDimensionValue(state: CascadingFilterState, dim: FacetDimension): void {
  if (dim === "missingSetOnly") {
    state.missingSetOnly = false;
  } else {
    (state as any)[dim] = "all";
  }
}

export function reconcileCascadingFilterChange<T, K extends FacetDimension>(
  items: FacetBookItem<T>[],
  currentState: CascadingFilterState,
  changedKey: K,
  nextValue: CascadingFilterState[K],
  dimensionLabels: Partial<Record<FacetDimension, string>> = {}
): {
  nextState: CascadingFilterState;
  resetDimensions: FacetDimension[];
  resetLabels: string[];
} {
  const nextState: CascadingFilterState = {
    ...currentState,
    [changedKey]: nextValue,
  };
  const resetDimensions: FacetDimension[] = [];

  const markReset = (dim: FacetDimension) => {
    if (!isDimensionActive(nextState, dim)) return;
    resetDimensionValue(nextState, dim);
    if (!resetDimensions.includes(dim)) {
      resetDimensions.push(dim);
    }
  };

  // Switching from an active cabinet clears shelf cleanly; narrowing from "all" keeps compatible shelf
  if (changedKey === "cabinet" && nextValue !== currentState.cabinet) {
    if (
      nextState.shelf !== "all" &&
      (currentState.cabinet !== "all" || nextValue === "unassigned")
    ) {
      markReset("shelf");
    }
  }

  // Only prune other active filters if there are items matching the newly selected value itself
  const isAnchorDefault =
    changedKey === "missingSetOnly" ? !nextValue : nextValue === "all";

  if (items.length > 0 && !isAnchorDefault) {
    const anchorOnlyState: CascadingFilterState = {
      ...DEFAULT_CASCADING_FILTER_STATE,
      ...(changedKey === "shelf" && nextState.cabinet !== "all" ? { cabinet: nextState.cabinet } : {}),
      [changedKey]: nextValue,
    };
    const anchorMatches = items.filter((it) => matchesFacetBook(it, anchorOnlyState));

    if (anchorMatches.length > 0) {
      // Pass 1: Clear any other active filter that has 0 overlap with the new anchor
      for (const dim of DEFAULT_RESET_ORDER) {
        if (dim === changedKey) continue;
        if (changedKey === "shelf" && dim === "cabinet") continue;
        if (!isDimensionActive(nextState, dim)) continue;
        const pairState: CascadingFilterState = {
          ...DEFAULT_CASCADING_FILTER_STATE,
          ...(changedKey === "shelf" && nextState.cabinet !== "all" ? { cabinet: nextState.cabinet } : {}),
          [changedKey]: nextValue,
          ...(dim === "shelf" && nextState.cabinet !== "all" ? { cabinet: nextState.cabinet } : {}),
          [dim]: nextState[dim],
        };
        if (!anchorMatches.some((it) => matchesFacetBook(it, pairState))) {
          markReset(dim);
        }
      }

      // Pass 2: If full intersection is still empty, drop other active filters in priority order until non-empty
      if (!anchorMatches.some((it) => matchesFacetBook(it, nextState))) {
        for (const dim of DEFAULT_RESET_ORDER) {
          if (dim === changedKey) continue;
          if (changedKey === "shelf" && dim === "cabinet") continue;
          if (!isDimensionActive(nextState, dim)) continue;
          markReset(dim);
          if (anchorMatches.some((it) => matchesFacetBook(it, nextState))) {
            break;
          }
        }
      }
    }
  }

  const resetLabels = resetDimensions.map((d) => dimensionLabels[d] || d);
  return { nextState, resetDimensions, resetLabels };
}
