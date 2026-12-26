import React from "react";
import { ChevronDown, Filter, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { BookRow, CabinetRow } from "../../types.ts";
import { findSetDisplayOverride, type BookDisplayLayoutConfig } from "../../lib/torahUtils.ts";
import type { AiCheckedFilter } from "./searchSortUtils.ts";
import type { CascadingFacetsResult } from "../../../../shared/torah/cascadingFilters.ts";
import { SearchableSelect } from "../SearchableSelect.tsx";
import { useStrings } from "../../lib/stringsContext.tsx";

interface SearchFilterSidebarProps {
  isAdmin: boolean;
  activeFilterCount: number;
  onResetAllFilters: () => void;
  facets: CascadingFacetsResult<BookRow>;
  cabinets: CabinetRow[];
  cabinetFilter: string;
  onCabinetFilterChange: (val: string) => void;
  shelfFilter: string;
  onShelfFilterChange: (val: string) => void;
  selectedFilterCabinet: CabinetRow | null;
  setTypeFilter: string;
  onSetTypeFilterChange: (val: string) => void;
  specificSetFilter: string;
  onSpecificSetFilterChange: (val: string) => void;
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  onOpenSetDisplayLayout: (setName: string) => void;
  missingSetOnly: boolean;
  onMissingSetOnlyChange: (checked: boolean) => void;
  authorFilter: string;
  onAuthorFilterChange: (val: string) => void;
  publisherFilter: string;
  onPublisherFilterChange: (val: string) => void;
  aiCheckedFilter: AiCheckedFilter;
  onAiCheckedFilterChange: (val: AiCheckedFilter) => void;
}

export const SearchFilterSidebar: React.FC<SearchFilterSidebarProps> = ({
  isAdmin,
  activeFilterCount,
  onResetAllFilters,
  facets,
  cabinets,
  cabinetFilter,
  onCabinetFilterChange,
  shelfFilter,
  onShelfFilterChange,
  selectedFilterCabinet,
  setTypeFilter,
  onSetTypeFilterChange,
  specificSetFilter,
  onSpecificSetFilterChange,
  bookDisplayLayout,
  onOpenSetDisplayLayout,
  missingSetOnly,
  onMissingSetOnlyChange,
  authorFilter,
  onAuthorFilterChange,
  publisherFilter,
  onPublisherFilterChange,
  aiCheckedFilter,
  onAiCheckedFilterChange,
}) => {
  const { t } = useStrings();

  const cabinetSelectOptions = React.useMemo(() => {
    const opts = facets.cabinetOptions.map((o) => ({
      value: o.value,
      label: o.label,
      count: o.count,
      keywords: o.keywords,
    }));
    if (facets.unassignedCabinetCount > 0 || cabinetFilter === "unassigned") {
      opts.unshift({
        value: "unassigned",
        label: "ללא שיוך לארון",
        count: facets.unassignedCabinetCount,
        keywords: "ללא שיוך ארון",
      });
    }
    return opts;
  }, [facets.cabinetOptions, facets.unassignedCabinetCount, cabinetFilter]);

  const authorSelectOptions = React.useMemo(() => {
    const opts = facets.authorOptions.opts.map((o) => ({
      value: o.value,
      label: o.label,
      count: o.count,
    }));
    if (facets.authorOptions.multiCount > 0 || authorFilter === "__multi__") {
      opts.unshift({
        value: "__multi__",
        label: "מספר מחברים",
        count: facets.authorOptions.multiCount,
      });
    }
    return opts;
  }, [facets.authorOptions, authorFilter]);

  const cabinetAllCount = React.useMemo(
    () =>
      facets.unassignedCabinetCount +
      facets.cabinetOptions.reduce((sum, o) => sum + o.count, 0),
    [facets.cabinetOptions, facets.unassignedCabinetCount]
  );

  const authorAllCount = React.useMemo(() => {
    // Use total books matching other filters when no single author count is needed
    return facets.setTypeCounts.all;
  }, [facets.setTypeCounts.all]);

  const activeCabinet =
    selectedFilterCabinet ||
    (cabinetFilter !== "all" && cabinetFilter !== "unassigned"
      ? cabinets.find((c) => String(c.id) === cabinetFilter) || null
      : null);

  return (
    <aside className="w-full lg:w-[200px] xl:w-[216px] shrink-0 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-2.5 xl:p-3 space-y-3 text-xs lg:h-full max-h-[40vh] lg:max-h-none overflow-y-auto">
      <div className="flex items-center justify-between border-b border-[var(--otzar-border-muted)] pb-2">
        <div className="flex items-center gap-1.5 font-bold text-sm text-[var(--otzar-text)]">
          <Filter className="w-4 h-4 text-[var(--otzar-accent)]" />
          <span>מסננים</span>
        </div>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={onResetAllFilters}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            אפס הכל
          </button>
        )}
      </div>

      {/* Cabinet & Specific Shelf */}
      <div className="space-y-1.5">
        <label htmlFor="search-filter-cabinet" className="block font-semibold text-[var(--otzar-text-muted)]">
          ארון ומיקום
        </label>
        <SearchableSelect
          id="search-filter-cabinet"
          ariaLabel="ארון ומיקום"
          value={cabinetFilter}
          onChange={onCabinetFilterChange}
          allLabel={t("search.allCabinets")}
          allValue="all"
          allCount={cabinetAllCount}
          options={cabinetSelectOptions}
          compact
        />

        <div className="relative">
          <select
            aria-label="בחירת מדף"
            value={activeCabinet ? shelfFilter : "all"}
            disabled={!activeCabinet || facets.shelfOptions.length === 0}
            onChange={(e) => onShelfFilterChange(e.target.value)}
            className="w-full appearance-none pr-2.5 pl-7 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-right tabular-nums cursor-pointer focus:outline-none focus:border-[var(--otzar-accent)] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <option value="all">
              {activeCabinet
                ? t("search.filterAllShelves", { code: activeCabinet.code })
                : "בחר ארון קודם"}
            </option>
            {activeCabinet &&
              facets.shelfOptions.map((sh) => (
                <option key={sh.value} value={sh.value}>
                  {sh.label} ({sh.count})
                </option>
              ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-[var(--otzar-text-muted)] pointer-events-none absolute left-2 top-1/2 -translate-y-1/2" />
        </div>
      </div>

      {/* Sets & Missing Volumes */}
      <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
        <label htmlFor="search-filter-set-type" className="block font-semibold text-[var(--otzar-text-muted)]">
          סטים וסדרות
        </label>
        <div className="relative">
          <select
            id="search-filter-set-type"
            value={setTypeFilter}
            onChange={(e) => onSetTypeFilterChange(e.target.value)}
            className="w-full appearance-none pr-2.5 pl-7 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-right tabular-nums cursor-pointer focus:outline-none focus:border-[var(--otzar-accent)]"
          >
            <option value="all">הכל ({facets.setTypeCounts.all})</option>
            <option value="set_only">שייכים לסט בלבד ({facets.setTypeCounts.set_only})</option>
            <option value="single_only">ספרים בודדים ({facets.setTypeCounts.single_only})</option>
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-[var(--otzar-text-muted)] pointer-events-none absolute left-2 top-1/2 -translate-y-1/2" />
        </div>

        <SearchableSelect
          id="search-filter-specific-set"
          ariaLabel="סט ספציפי"
          value={specificSetFilter}
          onChange={onSpecificSetFilterChange}
          allLabel={t("search.filterAllSets")}
          allValue="all"
          allCount={facets.specificSetOptions.length}
          options={facets.specificSetOptions}
          compact
        />

        {isAdmin && specificSetFilter !== "all" && (
          <button
            type="button"
            onClick={() => onOpenSetDisplayLayout(specificSetFilter)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--otzar-accent)]/40 bg-[var(--otzar-bg)] text-xs font-semibold text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>
              תבנית תצוגה לסט
              {findSetDisplayOverride(bookDisplayLayout, specificSetFilter) ? " (מותאם)" : ""}
            </span>
          </button>
        )}
        {(facets.missingSetNamesCount > 0 || missingSetOnly) && (
          <label className="flex items-center gap-2 pt-1 cursor-pointer select-none text-amber-800 dark:text-amber-300 font-medium tabular-nums">
            <input
              type="checkbox"
              checked={missingSetOnly}
              onChange={(e) => onMissingSetOnlyChange(e.target.checked)}
              className="rounded accent-[var(--otzar-accent)]"
            />
            <span>רק סטים עם כרכים חסרים ({facets.missingSetNamesCount})</span>
          </label>
        )}
      </div>

      {/* Author */}
      <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
        <label htmlFor="search-filter-author" className="block font-semibold text-[var(--otzar-text-muted)]">
          מחבר / מפרש
        </label>
        <SearchableSelect
          id="search-filter-author"
          ariaLabel="מחבר / מפרש"
          value={authorFilter}
          onChange={onAuthorFilterChange}
          allLabel={t("search.filterAllAuthors")}
          allValue="all"
          allCount={authorAllCount}
          options={authorSelectOptions}
          compact
        />
      </div>

      {/* Publisher */}
      <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
        <label htmlFor="search-filter-publisher" className="block font-semibold text-[var(--otzar-text-muted)]">
          הוצאה / מכון
        </label>
        <SearchableSelect
          id="search-filter-publisher"
          ariaLabel="הוצאה / מכון"
          value={publisherFilter}
          onChange={onPublisherFilterChange}
          allLabel={t("search.filterAllPublishers")}
          allValue="all"
          allCount={facets.publisherOptions.length}
          options={facets.publisherOptions}
          compact
        />
      </div>

      {/* AI CSV Check Status (admin only) */}
      {isAdmin && (
        <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
          <label htmlFor="search-filter-ai-csv" className="block font-semibold text-[var(--otzar-text-muted)]">
            בדיקת AI CSV
          </label>
          <div className="relative">
            <select
              id="search-filter-ai-csv"
              value={aiCheckedFilter}
              onChange={(e) => onAiCheckedFilterChange(e.target.value as AiCheckedFilter)}
              className="w-full appearance-none pr-2.5 pl-7 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-right tabular-nums cursor-pointer focus:outline-none focus:border-[var(--otzar-accent)]"
            >
              <option value="all">הכל ({facets.aiCheckedCounts.all})</option>
              <option value="unchecked">טרם נבדק ({facets.aiCheckedCounts.unchecked})</option>
              <option value="pending">נבדק ולא אושר ({facets.aiCheckedCounts.pending})</option>
              <option value="checked">נבדק ({facets.aiCheckedCounts.checked})</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--otzar-text-muted)] pointer-events-none absolute left-2 top-1/2 -translate-y-1/2" />
          </div>
        </div>
      )}
    </aside>
  );
};
