import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MapPin,
  Barcode,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Copy,
  Pencil,
  Trash2,
} from "lucide-react";
import type { BookRow } from "../../types.ts";
import { STATUS_LABELS } from "../../types.ts";
import {
  resolveBookAuthors,
  resolveBookTitles,
  formatBookDisplayParts,
  type BookDisplayLayoutConfig,
} from "../../lib/torahUtils.ts";

const RESULTS_BATCH_SIZE = 90;

interface SearchResultsTableProps {
  isAdmin: boolean;
  loading: boolean;
  searchQuery: string;
  resultsViewKey?: string;
  displayBooks: BookRow[];
  booksBySetMap: Map<string, BookRow[]>;
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  sortBy: string;
  onSortByChange: (nextSort: string) => void;
  selectedSet: Set<string>;
  allDisplaySelected: boolean;
  onToggleSelectAllInView: () => void;
  onToggleRowSelection: (barcode: string, index: number, shiftKey: boolean) => void;
  onSelectBook: (barcode: string, editMode: boolean, cloneMode?: boolean) => void;
  onAssignOfficialBarcode: (barcode: string) => void;
  onRequestDeleteBook: (book: BookRow) => void;
}

const SORTABLE_COLUMNS = [
  { key: "barcode", label: "ברקוד", align: "text-right" },
  { key: "title", label: "שם הספר", align: "text-right" },
  { key: "author", label: "מחבר", align: "text-right" },
  { key: "location", label: "מיקום", align: "text-right" },
  { key: "status", label: "זמינות", align: "text-right" },
  { key: "map", label: "מפה", align: "text-left" },
] as const;

export const SearchResultsTable: React.FC<SearchResultsTableProps> = React.memo(({
  isAdmin,
  loading,
  searchQuery,
  resultsViewKey,
  displayBooks,
  booksBySetMap,
  bookDisplayLayout,
  sortBy,
  onSortByChange,
  selectedSet,
  allDisplaySelected,
  onToggleSelectAllInView,
  onToggleRowSelection,
  onSelectBook,
  onAssignOfficialBarcode,
  onRequestDeleteBook,
}) => {
  const [visibleCount, setVisibleCount] = useState(RESULTS_BATCH_SIZE);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const loadMoreRowRef = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    setVisibleCount(RESULTS_BATCH_SIZE);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [resultsViewKey]);

  const loadMoreRows = useCallback(() => {
    setVisibleCount((prev) =>
      prev >= displayBooks.length ? prev : Math.min(displayBooks.length, prev + RESULTS_BATCH_SIZE)
    );
  }, [displayBooks.length]);

  const handleContainerScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (visibleCount >= displayBooks.length) return;
      const el = e.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 280) {
        loadMoreRows();
      }
    },
    [visibleCount, displayBooks.length, loadMoreRows]
  );

  useEffect(() => {
    const sentinel = loadMoreRowRef.current;
    const root = scrollContainerRef.current;
    if (!sentinel || !root || visibleCount >= displayBooks.length || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMoreRows();
        }
      },
      { root, rootMargin: "220px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleCount, displayBooks.length, loadMoreRows]);

  const visibleBooks = useMemo(
    () => (displayBooks.length <= visibleCount ? displayBooks : displayBooks.slice(0, visibleCount)),
    [displayBooks, visibleCount]
  );
  const hasMoreRows = visibleBooks.length < displayBooks.length;

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleContainerScroll}
      className="flex-1 min-h-0 rounded-xl border border-[var(--otzar-border-muted)] overflow-auto bg-[var(--otzar-bg)]"
    >
      <table className="w-full text-sm text-right border-collapse">
        <thead className="sticky top-0 z-10 bg-[var(--otzar-surface-alt)] border-b border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] text-xs shadow-[0_1px_0_var(--otzar-border-muted)]">
          <tr>
            {isAdmin && (
              <th className="py-2.5 px-2 w-8 text-center">
                <input
                  type="checkbox"
                  checked={allDisplaySelected}
                  onChange={onToggleSelectAllInView}
                  title="בחר הכל בתצוגה (Shift לבחירת טווח)"
                  className="rounded accent-[var(--otzar-accent)] cursor-pointer"
                />
              </th>
            )}
            {SORTABLE_COLUMNS.map((col) => {
              const isAsc = sortBy === `${col.key}_asc`;
              const isDesc = sortBy === `${col.key}_desc`;
              const isColActive = isAsc || isDesc;
              const nextLabel = isAsc
                ? "לחץ למיון יורד"
                : isDesc
                ? "לחץ לחזרה לסדר תורני"
                : "לחץ למיון עולה";
              return (
                <th
                  key={col.key}
                  aria-sort={isAsc ? "ascending" : isDesc ? "descending" : "none"}
                  className={`py-2.5 px-2 font-semibold ${col.align} ${col.key === "title" ? "min-w-[220px]" : ""}`}
                >
                  <button
                    type="button"
                    title={`${col.label} — ${nextLabel}`}
                    onClick={() => {
                      if (isAsc) onSortByChange(`${col.key}_desc`);
                      else if (isDesc) onSortByChange("torah_order");
                      else onSortByChange(`${col.key}_asc`);
                    }}
                    className={`group inline-flex items-center gap-1 px-1.5 py-1 -mx-1.5 rounded-md whitespace-nowrap cursor-pointer select-none transition-colors hover:bg-black/5 dark:hover:bg-white/5 hover:text-[var(--otzar-accent)] ${
                      col.align === "text-left" ? "flex-row-reverse" : ""
                    } ${isColActive ? "bg-[var(--otzar-accent)]/10 text-[var(--otzar-accent)] font-bold" : ""}`}
                  >
                    <span>{col.label}</span>
                    {isAsc ? (
                      <ArrowUp className="w-3.5 h-3.5 shrink-0 text-[var(--otzar-accent)]" />
                    ) : isDesc ? (
                      <ArrowDown className="w-3.5 h-3.5 shrink-0 text-[var(--otzar-accent)]" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 shrink-0 opacity-45 group-hover:opacity-100 transition-opacity" />
                    )}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--otzar-border-muted)]">
          {loading ? (
            <tr>
              <td colSpan={isAdmin ? 7 : 6} className="py-10 text-center text-[var(--otzar-text-muted)]">
                מחפש במאגר המקומי...
              </td>
            </tr>
          ) : displayBooks.length === 0 ? (
            <tr>
              <td colSpan={isAdmin ? 7 : 6} className="py-10 text-center text-[var(--otzar-text-muted)]">
                לא נמצאו ספרים התואמים לחיפוש &quot;{searchQuery}&quot;. נסה לקצר מילים או להחליף סינון.
              </td>
            </tr>
          ) : (
            <>
              {visibleBooks.map((b, idx) => {
              const isChecked = selectedSet.has(b.barcode);
              const sameSet = b.set_name ? booksBySetMap.get(b.set_name.trim()) : undefined;
              const displayParts = formatBookDisplayParts(b, sameSet, bookDisplayLayout, { mode: "desktop" });
              return (
                <tr
                  key={b.barcode}
                  onClick={() => onSelectBook(b.barcode, false, false)}
                  className={`transition-colors cursor-pointer ${
                    isChecked
                      ? "bg-[var(--otzar-surface)]"
                      : "hover:bg-[var(--otzar-surface)]"
                  }`}
                >
                  {isAdmin && (
                    <td
                      className="py-2.5 px-2 text-center"
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleRowSelection(b.barcode, idx, e.shiftKey);
                        }}
                        onChange={() => {}}
                        className="rounded accent-[var(--otzar-accent)] cursor-pointer"
                      />
                    </td>
                  )}
                  <td className="py-2.5 px-2 font-mono text-xs tabular-nums font-medium whitespace-nowrap">
                    <div>{b.barcode}</div>
                    {b.barcode_status === "pending_barcode" && (
                      <div className="text-[11px] font-sans text-amber-700 dark:text-amber-400 font-medium">
                        ממתין לברקוד רשמי
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-2 min-w-[220px]">
                    <div className="font-semibold leading-snug">
                      {displayParts.prefixParts.length > 0 ? (
                        <span className="text-[var(--otzar-text-muted)] font-normal tabular-nums whitespace-nowrap">
                          {displayParts.prefixParts.join(" · ")} ·{" "}
                        </span>
                      ) : null}
                      <span>{b.title}</span>
                      {resolveBookTitles(b).length > 1 && (
                        <span className="text-[var(--otzar-text-muted)] font-normal">
                          {" "}· {resolveBookTitles(b).slice(1).join(" · ")}
                        </span>
                      )}
                      {displayParts.headerParts.length > 0 ? (
                        <span className="text-[var(--otzar-text-muted)] font-normal">
                          {" "}· {displayParts.headerParts.join(" · ")}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs text-[var(--otzar-text-muted)] mt-0.5 tabular-nums">
                      {displayParts.subtitleParts.join(" · ")}
                      {b.matchHint ? (
                        <span className="text-[var(--otzar-accent)] font-medium">
                          {displayParts.subtitleParts.length > 0 ? ` · ${b.matchHint}` : b.matchHint}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-2.5 px-2 text-[var(--otzar-text-muted)] text-xs">
                    {(() => {
                      const authorsArr = resolveBookAuthors(b);
                      if (authorsArr.length >= 2) {
                        return (
                          <div className="max-w-[130px] xl:max-w-[140px]" title={authorsArr.join(", ")}>
                            <span className="font-medium text-[var(--otzar-text)]">מספר מחברים ({authorsArr.length})</span>
                            <div className="text-[11px] text-[var(--otzar-text-muted)] truncate">{authorsArr.join(", ")}</div>
                          </div>
                        );
                      }
                      const singleAuthor = authorsArr[0] || b.author || "—";
                      return (
                        <div className="max-w-[130px] xl:max-w-[140px] truncate" title={singleAuthor !== "—" ? singleAuthor : undefined}>
                          {singleAuthor}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="py-2.5 px-2 text-xs tabular-nums whitespace-nowrap">
                    {b.cabinet_code
                      ? `ארון ${b.cabinet_code} · מדף ${b.shelf_number ?? "-"}`
                      : "לא שויך"}
                  </td>
                  <td className="py-2.5 px-2 text-xs font-semibold whitespace-nowrap">
                    <span
                      className={
                        b.status === "available"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : b.status === "reference_only"
                          ? "text-amber-700 dark:text-amber-400"
                          : "text-red-700 dark:text-red-400"
                      }
                    >
                      {STATUS_LABELS[b.status] || b.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-2 text-left whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectBook(b.barcode, false, false);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-[var(--otzar-border)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer whitespace-nowrap"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        אתר במפה
                      </button>
                      {isAdmin && b.barcode_status === "pending_barcode" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAssignOfficialBarcode(b.barcode);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border border-amber-400 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer whitespace-nowrap"
                          title="הקצה ברקוד סדרתי רשמי ושלח להדפסת מדבקות"
                        >
                          <Barcode className="w-3.5 h-3.5" />
                          הקצה ברקוד
                        </button>
                      )}
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectBook(b.barcode, true, true);
                            }}
                            className="p-1 rounded-md border border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                            title="שכפל ספר"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectBook(b.barcode, true, false);
                            }}
                            className="p-1 rounded-md border border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                            title="ערוך ספר"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRequestDeleteBook(b);
                            }}
                            className="p-1 rounded-md border border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:text-red-600 hover:border-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            title="מחק ספר (העבר לסל מחזור)"
                            aria-label="מחק ספר"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
              {hasMoreRows && (
                <tr ref={loadMoreRowRef} className="bg-[var(--otzar-surface-alt)]/60">
                  <td colSpan={isAdmin ? 7 : 6} className="py-3 px-4 text-center">
                    <button
                      type="button"
                      onClick={loadMoreRows}
                      className="inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer tabular-nums"
                    >
                      <span>
                        טען עוד {Math.min(RESULTS_BATCH_SIZE, displayBooks.length - visibleBooks.length)} תוצאות (מציג {visibleBooks.length} מתוך {displayBooks.length})
                      </span>
                    </button>
                  </td>
                </tr>
              )}
            </>
          )}
        </tbody>
      </table>
    </div>
  );
});