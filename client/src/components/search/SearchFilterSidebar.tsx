import React from "react";
import { Filter, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { BookRow, CabinetRow } from "../../types.ts";
import { findSetDisplayOverride, type BookDisplayLayoutConfig } from "../../lib/torahUtils.ts";
import type { AiCheckedFilter, AuthorFilterOption } from "./searchSortUtils.ts";

interface SearchFilterSidebarProps {
  isAdmin: boolean;
  activeFilterCount: number;
  onResetAllFilters: () => void;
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
  setNames: string[];
  booksBySetMap: Map<string, BookRow[]>;
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  onOpenSetDisplayLayout: (setName: string) => void;
  setsWithMissingSet: Set<string>;
  missingSetOnly: boolean;
  onMissingSetOnlyChange: (checked: boolean) => void;
  authorFilter: string;
  onAuthorFilterChange: (val: string) => void;
  authorsFilterOptions: { opts: AuthorFilterOption[]; multiCount: number };
  publisherFilter: string;
  onPublisherFilterChange: (val: string) => void;
  publishersList: string[];
  formatFilter: string;
  onFormatFilterChange: (val: string) => void;
  formatsList: string[];
  aiCheckedFilter: AiCheckedFilter;
  onAiCheckedFilterChange: (val: AiCheckedFilter) => void;
}

export const SearchFilterSidebar: React.FC<SearchFilterSidebarProps> = ({
  isAdmin,
  activeFilterCount,
  onResetAllFilters,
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
  setNames,
  booksBySetMap,
  bookDisplayLayout,
  onOpenSetDisplayLayout,
  setsWithMissingSet,
  missingSetOnly,
  onMissingSetOnlyChange,
  authorFilter,
  onAuthorFilterChange,
  authorsFilterOptions,
  publisherFilter,
  onPublisherFilterChange,
  publishersList,
  formatFilter,
  onFormatFilterChange,
  formatsList,
  aiCheckedFilter,
  onAiCheckedFilterChange,
}) => {
  return (
    <aside className="w-full lg:w-[252px] shrink-0 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3.5 space-y-3 text-xs lg:h-full max-h-[38vh] lg:max-h-none overflow-y-auto">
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
        <label htmlFor="search-filter-cabinet" className="block font-semibold text-[var(--otzar-text-muted)]">ארון ומיקום</label>
        <select
          id="search-filter-cabinet"
          value={cabinetFilter}
          onChange={(e) => {
            onCabinetFilterChange(e.target.value);
            onShelfFilterChange("all");
          }}
          className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
        >
          <option value="all">כל הארונות</option>
          <option value="unassigned">ללא שיוך לארון</option>
          {cabinets.map((c) => (
            <option key={c.id} value={String(c.id)}>
              ארון {c.code}{c.main_subject ? ` · ${c.main_subject}` : ""}
            </option>
          ))}
        </select>

        {selectedFilterCabinet && (
          <select
            value={shelfFilter}
            onChange={(e) => onShelfFilterChange(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          >
            <option value="all">כל המדפים בארון {selectedFilterCabinet.code}</option>
            {Array.from({ length: selectedFilterCabinet.shelves_count || 6 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={String(n)}>
                מדף {n}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Sets & Missing Volumes */}
      <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
        <label htmlFor="search-filter-set-type" className="block font-semibold text-[var(--otzar-text-muted)]">סטים וסדרות</label>
        <select
          id="search-filter-set-type"
          value={setTypeFilter}
          onChange={(e) => onSetTypeFilterChange(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
        >
          <option value="all">הכל (סטים ובודדים)</option>
          <option value="set_only">שייכים לסט בלבד</option>
          <option value="single_only">ספרים בודדים (ללא סט)</option>
        </select>

        <select
          value={specificSetFilter}
          onChange={(e) => onSpecificSetFilterChange(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
        >
          <option value="all">כל הסטים ({setNames.length})</option>
          {setNames.map((sn) => (
            <option key={sn} value={sn}>
              {sn} ({booksBySetMap.get(sn)?.length || 0})
            </option>
          ))}
        </select>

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
        {setsWithMissingSet.size > 0 && (
          <label className="flex items-center gap-2 pt-1 cursor-pointer select-none text-amber-800 dark:text-amber-300 font-medium">
            <input
              type="checkbox"
              checked={missingSetOnly}
              onChange={(e) => onMissingSetOnlyChange(e.target.checked)}
              className="rounded accent-[var(--otzar-accent)]"
            />
            <span>רק סטים עם כרכים חסרים ({setsWithMissingSet.size})</span>
          </label>
        )}
      </div>

      {/* Author */}
      <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
        <label htmlFor="search-filter-author" className="block font-semibold text-[var(--otzar-text-muted)]">מחבר / מפרש</label>
        <select
          id="search-filter-author"
          value={authorFilter}
          onChange={(e) => onAuthorFilterChange(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
        >
          <option value="all">כל המחברים</option>
          {authorsFilterOptions.multiCount > 0 && (
            <option value="__multi__">מספר מחברים ({authorsFilterOptions.multiCount})</option>
          )}
          {authorsFilterOptions.opts.map((a) => (
            <option key={a.key} value={a.key}>
              {a.label} ({a.count})
            </option>
          ))}
        </select>
      </div>

      {/* Publisher */}
      <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
        <label htmlFor="search-filter-publisher" className="block font-semibold text-[var(--otzar-text-muted)]">הוצאה / מכון</label>
        <select
          id="search-filter-publisher"
          value={publisherFilter}
          onChange={(e) => onPublisherFilterChange(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
        >
          <option value="all">כל ההוצאות</option>
          {publishersList.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {/* Format */}
      <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
        <label htmlFor="search-filter-format" className="block font-semibold text-[var(--otzar-text-muted)]">גודל / פורמט</label>
        <select
          id="search-filter-format"
          value={formatFilter}
          onChange={(e) => onFormatFilterChange(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
        >
          <option value="all">כל הפורמטים</option>
          {formatsList.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </div>

      {/* AI CSV Check Status */}
      <div className="space-y-1.5 border-t border-[var(--otzar-border-muted)] pt-2.5">
        <label htmlFor="search-filter-ai-csv" className="block font-semibold text-[var(--otzar-text-muted)]">בדיקת AI CSV</label>
        <select
          id="search-filter-ai-csv"
          value={aiCheckedFilter}
          onChange={(e) => onAiCheckedFilterChange(e.target.value as AiCheckedFilter)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
        >
          <option value="all">הכול</option>
          <option value="unchecked">טרם נבדק</option>
          <option value="pending">נבדק ולא אושר</option>
          <option value="checked">נבדק</option>
        </select>
      </div>
    </aside>
  );
};