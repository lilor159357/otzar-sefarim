import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  ChevronDown,
  CheckCircle2,
  X,
  BookOpen,
  ArrowUpDown,
  SlidersHorizontal,
  AlertCircle,
  FileSpreadsheet,
} from "lucide-react";
import type {
  BookRow,
  CabinetRow,
  MapEntrance,
  RoomDimensions,
  UnifiedShelfRow,
  VolumeNotationRule,
} from "../types.ts";
import { LocationModal } from "./LocationModal.tsx";
import { SetDisplayLayoutModal } from "./BookDisplayLayoutEditor.tsx";
import { useStrings } from "../lib/stringsContext.tsx";
import { resolveBookAiCsvStatus } from "../../../shared/aiCsvStatus.ts";
import {
  resolveBookAuthors,
  normalizeAuthorFilterKey,
  pickPreferredUnifiedAuthorLabel,
  isMultiAuthorBook,
  resolveBookCategories,
  computeMissingSetSlots,
  type BookDisplayLayoutConfig,
} from "../lib/torahUtils.ts";
import {
  SORT_STORAGE_KEY,
  sanitizeSortBy,
  sortDisplayBooks,
  type AiCheckedFilter,
} from "./search/searchSortUtils.ts";
import { SearchFilterSidebar } from "./search/SearchFilterSidebar.tsx";
import { ExpectedShelfCountBadge } from "./common/ExpectedShelfCountBadge.tsx";
import { SearchableSelect } from "./SearchableSelect.tsx";
import {
  computeCascadingFacets,
  reconcileCascadingFilterChange,
  type CascadingFilterState,
  type FacetBookItem,
  type FacetCabinetDef,
  type FacetDimension,
} from "../../../shared/torah/cascadingFilters.ts";
import { SearchBulkActionBar } from "./search/SearchBulkActionBar.tsx";
import { SearchResultsTable } from "./search/SearchResultsTable.tsx";
import { BulkEditModal } from "./search/BulkEditModal.tsx";
import { DeleteBookConfirmModal } from "./search/DeleteBookConfirmModal.tsx";

interface SearchModuleProps {
  isActive?: boolean;
  books: BookRow[];
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  entrance?: MapEntrance;
  roomDimensions?: RoomDimensions;
  volumeNotationRules?: VolumeNotationRule[];
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  loading: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: string;
  onStatusFilterChange: (s: string) => void;
  categoryFilter: string;
  onCategoryFilterChange: (c: string) => void;
  semanticMode?: boolean;
  onSemanticModeChange?: (v: boolean) => void;
  semanticNotice?: string | null;
  isAdmin?: boolean;
  onOpenSmartCsv?: (filteredBarcodes: string[]) => void;
  onOpenLabelsForShelf?: (cabinetCode: string, shelfNumber: number) => void;
  onReload: () => Promise<void>;
}

export const SearchModule: React.FC<SearchModuleProps> = ({
  isActive = true,
  books,
  cabinets,
  cabinetShelves,
  onRefreshCabinetShelves,
  entrance,
  roomDimensions,
  volumeNotationRules,
  bookDisplayLayout,
  loading,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  categoryFilter,
  onCategoryFilterChange,
  semanticMode = false,
  onSemanticModeChange,
  semanticNotice,
  isAdmin = false,
  onOpenSmartCsv,
  onOpenLabelsForShelf,
  onReload,
}) => {
  const { t } = useStrings();
  const [selectedBarcode, setSelectedBarcode] = useState<string | null>(null);
  const [openInEditMode, setOpenInEditMode] = useState(false);
  const [openInCloneMode, setOpenInCloneMode] = useState(false);
  const [confirmDeleteBook, setConfirmDeleteBook] = useState<BookRow | null>(null);
  const [deletingBook, setDeletingBook] = useState(false);
  const [deleteBookError, setDeleteBookError] = useState<string | null>(null);

  const [sortBy, setSortBy] = useState<string>(() => {
    try {
      return sanitizeSortBy(localStorage.getItem(SORT_STORAGE_KEY));
    } catch {
      return "torah_order";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SORT_STORAGE_KEY, sanitizeSortBy(sortBy));
    } catch {}
  }, [sortBy]);

  // Sidebar Filters
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 1280
  );
  const [cabinetFilter, setCabinetFilter] = useState<string>("all");
  const [shelfFilter, setShelfFilter] = useState<string>("all");

  useEffect(() => {
    if ((cabinetFilter === "all" || cabinetFilter === "unassigned") && shelfFilter !== "all") {
      setShelfFilter("all");
    }
  }, [cabinetFilter, shelfFilter]);

  useEffect(() => {
    if (
      cabinetFilter !== "all" &&
      cabinetFilter !== "unassigned" &&
      cabinets.length > 0 &&
      !cabinets.some((c) => String(c.id) === cabinetFilter)
    ) {
      setCabinetFilter("all");
      setShelfFilter("all");
    }
  }, [cabinets, cabinetFilter]);

  const [setTypeFilter, setSetTypeFilter] = useState<string>("all");
  const [specificSetFilter, setSpecificSetFilter] = useState<string>("all");
  const [editingSetLayoutName, setEditingSetLayoutName] = useState<string | null>(null);
  const [missingSetOnly, setMissingSetOnly] = useState<boolean>(false);
  const [authorFilter, setAuthorFilter] = useState<string>("all");
  const [publisherFilter, setPublisherFilter] = useState<string>("all");
  const [aiCheckedFilter, setAiCheckedFilter] = useState<AiCheckedFilter>("all");
  const effectiveAiCheckedFilter: AiCheckedFilter = isAdmin ? aiCheckedFilter : "all";
  const [filterResetToast, setFilterResetToast] = useState<string | null>(null);
  const filterToastTimerRef = useRef<number | null>(null);
  const [ignoredMissingKeys, setIgnoredMissingKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      if (filterToastTimerRef.current) {
        window.clearTimeout(filterToastTimerRef.current);
      }
    };
  }, []);

  const activeBooksRef = useRef(books);
  const activeCabinetsRef = useRef(cabinets);
  const activeQueryRef = useRef(searchQuery);
  const activeRulesRef = useRef(volumeNotationRules);
  const activeIgnoredMissingRef = useRef(ignoredMissingKeys);
  if (isActive) {
    activeBooksRef.current = books;
    activeCabinetsRef.current = cabinets;
    activeQueryRef.current = searchQuery;
    activeRulesRef.current = volumeNotationRules;
    activeIgnoredMissingRef.current = ignoredMissingKeys;
  }
  const effBooks = activeBooksRef.current;
  const effCabinets = activeCabinetsRef.current;
  const effSearchQuery = activeQueryRef.current;
  const effVolumeNotationRules = activeRulesRef.current;
  const effIgnoredMissingKeys = activeIgnoredMissingRef.current;

  useEffect(() => {
    if (!isActive) return;
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.ignored_missing_volumes)) {
          setIgnoredMissingKeys(
            new Set(d.ignored_missing_volumes.map((x: unknown) => String(x || "").trim()).filter(Boolean))
          );
        }
      })
      .catch(() => {});
  }, [effBooks, isActive]);

  const booksBySetMap = useMemo(() => {
    const map = new Map<string, BookRow[]>();
    for (const b of effBooks) {
      const s = (b.set_name || "").trim();
      if (!s) continue;
      const arr = map.get(s) || [];
      arr.push(b);
      map.set(s, arr);
    }
    return map;
  }, [effBooks]);

  const setsWithMissingSet = useMemo(() => {
    const setNamesWithGaps = new Set<string>();
    for (const [sName, list] of booksBySetMap.entries()) {
      const slots = computeMissingSetSlots(list, sName, effIgnoredMissingKeys);
      if (slots.some((sl) => !sl.ignored)) {
        setNamesWithGaps.add(sName);
      }
    }
    return setNamesWithGaps;
  }, [booksBySetMap, effIgnoredMissingKeys]);

  const cascadingState: CascadingFilterState = useMemo(
    () => ({
      status: statusFilter,
      category: categoryFilter,
      cabinet: cabinetFilter,
      shelf: shelfFilter,
      setType: setTypeFilter,
      specificSet: specificSetFilter,
      missingSetOnly,
      author: authorFilter,
      publisher: publisherFilter,
      format: "all",
      aiChecked: effectiveAiCheckedFilter,
    }),
    [
      statusFilter,
      categoryFilter,
      cabinetFilter,
      shelfFilter,
      setTypeFilter,
      specificSetFilter,
      missingSetOnly,
      authorFilter,
      publisherFilter,
      effectiveAiCheckedFilter,
    ]
  );

  const facetCabinets: FacetCabinetDef[] = useMemo(
    () =>
      effCabinets.map((c) => ({
        key: String(c.id),
        code: c.code,
        mainSubject: c.main_subject,
        shelvesCount: c.shelves_count || 5,
      })),
    [effCabinets]
  );

  const facetItems: FacetBookItem<BookRow>[] = useMemo(
    () =>
      effBooks.map((b) => {
        const rawSetName = (b.set_name || "").trim();
        const authorsList = resolveBookAuthors(b);
        return {
          raw: b,
          cabinetKey: b.cabinet_id ? String(b.cabinet_id) : "unassigned",
          shelfKey: b.shelf_number != null ? String(b.shelf_number) : "",
          setName: rawSetName,
          hasSet: Boolean(rawSetName),
          hasMissingVolumes: Boolean(rawSetName && setsWithMissingSet.has(rawSetName)),
          authors: authorsList
            .map((rawName) => ({
              key: normalizeAuthorFilterKey(rawName) || rawName.toLowerCase(),
              label: rawName,
            }))
            .filter((a) => Boolean(a.key)),
          isMultiAuthor: isMultiAuthorBook(b),
          publisher: (b.publisher || "").trim(),
          format: (b.format_size || "").trim(),
          categories: resolveBookCategories(b),
          status: b.status || "available",
          aiCsvStatus: resolveBookAiCsvStatus(b),
        };
      }),
    [effBooks, setsWithMissingSet]
  );

  const facets = useMemo(
    () => computeCascadingFacets(facetItems, cascadingState, facetCabinets, pickPreferredUnifiedAuthorLabel),
    [facetItems, cascadingState, facetCabinets]
  );

  const filterDimensionLabels: Partial<Record<FacetDimension, string>> = useMemo(
    () => ({
      status: t("search.filterStatusLabel"),
      category: t("search.filterCategoryLabel"),
      cabinet: t("search.filterCabinetLabel"),
      shelf: t("search.filterShelfLabel"),
      setType: t("search.filterSetTypeLabel"),
      specificSet: t("search.filterSpecificSetLabel"),
      missingSetOnly: t("search.filterMissingSetLabel"),
      author: t("search.filterAuthorLabel"),
      publisher: t("search.filterPublisherLabel"),
      format: t("search.filterFormatLabel"),
      aiChecked: t("search.filterAiCsvLabel"),
    }),
    [t]
  );

  const applyCascadingFilterChange = <K extends FacetDimension>(
    dim: K,
    nextVal: CascadingFilterState[K]
  ) => {
    const { nextState, resetLabels } = reconcileCascadingFilterChange(
      facetItems,
      cascadingState,
      dim,
      nextVal,
      filterDimensionLabels
    );
    if (nextState.status !== statusFilter) onStatusFilterChange(nextState.status);
    if (nextState.category !== categoryFilter) onCategoryFilterChange(nextState.category);
    if (nextState.cabinet !== cabinetFilter) setCabinetFilter(nextState.cabinet);
    if (nextState.shelf !== shelfFilter) setShelfFilter(nextState.shelf);
    if (nextState.setType !== setTypeFilter) setSetTypeFilter(nextState.setType);
    if (nextState.specificSet !== specificSetFilter) setSpecificSetFilter(nextState.specificSet);
    if (nextState.missingSetOnly !== missingSetOnly) setMissingSetOnly(nextState.missingSetOnly);
    if (nextState.author !== authorFilter) setAuthorFilter(nextState.author);
    if (nextState.publisher !== publisherFilter) setPublisherFilter(nextState.publisher);
    if (isAdmin && nextState.aiChecked !== aiCheckedFilter) setAiCheckedFilter(nextState.aiChecked as AiCheckedFilter);

    if (resetLabels.length > 0) {
      setFilterResetToast(t("search.filterResetNotice", { filters: resetLabels.join(", ") }));
      if (filterToastTimerRef.current) {
        window.clearTimeout(filterToastTimerRef.current);
      }
      filterToastTimerRef.current = window.setTimeout(() => {
        setFilterResetToast(null);
      }, 4500);
    }
  };

  const selectedFilterCabinet = useMemo(
    () => (cabinetFilter !== "all" && cabinetFilter !== "unassigned" ? cabinets.find((c) => String(c.id) === cabinetFilter) || null : null),
    [cabinets, cabinetFilter]
  );

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (statusFilter !== "all") n++;
    if (categoryFilter !== "all") n++;
    if (cabinetFilter !== "all") n++;
    if (shelfFilter !== "all") n++;
    if (setTypeFilter !== "all") n++;
    if (specificSetFilter !== "all") n++;
    if (missingSetOnly) n++;
    if (authorFilter !== "all") n++;
    if (publisherFilter !== "all") n++;
    if (effectiveAiCheckedFilter !== "all") n++;
    return n;
  }, [
    statusFilter,
    categoryFilter,
    cabinetFilter,
    shelfFilter,
    setTypeFilter,
    specificSetFilter,
    missingSetOnly,
    authorFilter,
    publisherFilter,
    effectiveAiCheckedFilter,
  ]);

  const resetAllFilters = () => {
    onStatusFilterChange("all");
    onCategoryFilterChange("all");
    setCabinetFilter("all");
    setShelfFilter("all");
    setSetTypeFilter("all");
    setSpecificSetFilter("all");
    setMissingSetOnly(false);
    setAuthorFilter("all");
    setPublisherFilter("all");
    setAiCheckedFilter("all");
    setFilterResetToast(null);
  };

  const displayBooks = useMemo(
    () =>
      sortDisplayBooks(
        facets.filteredItems.map((it) => it.raw),
        sortBy,
        effSearchQuery,
        effVolumeNotationRules
      ),
    [facets.filteredItems, sortBy, effSearchQuery, effVolumeNotationRules]
  );

  const resultsViewKey = useMemo(
    () =>
      [
        effSearchQuery,
        sortBy,
        statusFilter,
        categoryFilter,
        cabinetFilter,
        shelfFilter,
        setTypeFilter,
        specificSetFilter,
        missingSetOnly ? "1" : "0",
        authorFilter,
        publisherFilter,
        effectiveAiCheckedFilter,
      ].join("\u0000"),
    [
      effSearchQuery,
      sortBy,
      statusFilter,
      categoryFilter,
      cabinetFilter,
      shelfFilter,
      setTypeFilter,
      specificSetFilter,
      missingSetOnly,
      authorFilter,
      publisherFilter,
      effectiveAiCheckedFilter,
    ]
  );

  const selectedBook = books.find((b) => b.barcode === selectedBarcode) || null;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Multi-select & Quick Shelf Assign & Bulk Edit
  const [selectedBarcodes, setSelectedBarcodes] = useState<string[]>([]);
  const lastClickedIndexRef = useRef<number | null>(null);
  const selectedSet = useMemo(() => new Set(selectedBarcodes), [selectedBarcodes]);

  const [quickShelfCabId, setQuickShelfCabId] = useState<string>(() => (cabinets[0] ? String(cabinets[0].id) : ""));
  const [quickShelfNum, setQuickShelfNum] = useState<number>(1);
  const [applyingBulk, setApplyingBulk] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);

  useEffect(() => {
    if (!quickShelfCabId && cabinets[0]) {
      setQuickShelfCabId(String(cabinets[0].id));
    }
  }, [cabinets, quickShelfCabId]);

  const quickShelfCabinet = cabinets.find((c) => String(c.id) === quickShelfCabId) || null;
  const quickShelfMax = quickShelfCabinet?.shelves_count || 10;

  // Prune selection if books vanish
  useEffect(() => {
    const valid = new Set(books.map((b) => b.barcode));
    setSelectedBarcodes((prev) => {
      const next = prev.filter((bc) => valid.has(bc));
      return next.length === prev.length ? prev : next;
    });
  }, [books]);

  const toggleRowSelection = useCallback((barcode: string, index: number, shiftKey: boolean) => {
    if (shiftKey && lastClickedIndexRef.current !== null && lastClickedIndexRef.current !== index) {
      const start = Math.min(lastClickedIndexRef.current, index);
      const end = Math.max(lastClickedIndexRef.current, index);
      const rangeBarcodes = displayBooks.slice(start, end + 1).map((b) => b.barcode);
      setSelectedBarcodes((prev) => Array.from(new Set([...prev, ...rangeBarcodes])));
    } else {
      setSelectedBarcodes((prev) =>
        prev.includes(barcode) ? prev.filter((x) => x !== barcode) : [...prev, barcode]
      );
    }
    lastClickedIndexRef.current = index;
  }, [displayBooks]);

  const allDisplaySelected = useMemo(
    () => displayBooks.length > 0 && displayBooks.every((b) => selectedSet.has(b.barcode)),
    [displayBooks, selectedSet]
  );

  const toggleSelectAllInView = useCallback(() => {
    if (allDisplaySelected) {
      const displaySet = new Set(displayBooks.map((b) => b.barcode));
      setSelectedBarcodes((prev) => prev.filter((bc) => !displaySet.has(bc)));
    } else {
      const allView = displayBooks.map((b) => b.barcode);
      setSelectedBarcodes((prev) => Array.from(new Set([...prev, ...allView])));
    }
  }, [allDisplaySelected, displayBooks]);

  const handleConfirmDeleteBook = async () => {
    if (!confirmDeleteBook || deletingBook) return;
    setDeletingBook(true);
    setDeleteBookError(null);
    try {
      const res = await fetch("/api/books/" + encodeURIComponent(confirmDeleteBook.barcode), {
        method: "DELETE",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "לא ניתן למחוק ספר זה");
      }
      const deletedTitle = confirmDeleteBook.title;
      const deletedBarcode = confirmDeleteBook.barcode;
      setConfirmDeleteBook(null);
      setSelectedBarcodes((prev) => prev.filter((bc) => bc !== deletedBarcode));
      if (selectedBarcode === deletedBarcode) {
        setSelectedBarcode(null);
      }
      setSaveNotice(`הספר "${deletedTitle}" הועבר לסל המחזור.`);
      await onReload();
    } catch (err: any) {
      setDeleteBookError(err?.message || "שגיאה במחיקת הספר");
    } finally {
      setDeletingBook(false);
    }
  };

  const handleQuickAssignShelfBulk = async () => {
    if (!isAdmin || selectedBarcodes.length === 0 || !quickShelfCabId) return;
    setApplyingBulk(true);
    setSaveNotice(null);
    setSaveError(null);
    try {
      const cab = cabinets.find((c) => String(c.id) === quickShelfCabId);
      const res = await fetch("/api/books/bulk-update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barcodes: selectedBarcodes,
          fields: {
            cabinet_id: Number(quickShelfCabId),
            shelf_number: quickShelfNum,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בשיבוץ למדף");
      setSaveNotice(
        `${data.updatedCount || selectedBarcodes.length} ספרים שובצו לארון ${cab?.code || ""} · מדף ${quickShelfNum}.`
      );
      await onReload();
    } catch (err: any) {
      setSaveError(err?.message || "שגיאה בשיבוץ למדף");
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleBulkSendToQueue = async () => {
    if (!isAdmin || selectedBarcodes.length === 0) return;
    setApplyingBulk(true);
    setSaveNotice(null);
    setSaveError(null);
    try {
      const res = await fetch("/api/books/bulk-send-to-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barcodes: selectedBarcodes,
          autoProcess: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בשליחה לתור ה-AI");
      setSaveNotice(
        `${data.count || selectedBarcodes.length} ספרים נשלחו לתור קטלוג ה-AI לעיבוד ואישור מחדש (הברקוד ומצב המדבקה נשמרים).`
      );
      setSelectedBarcodes([]);
      await onReload();
    } catch (err: any) {
      setSaveError(err?.message || "שגיאה בשליחה לתור ה-AI");
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleBulkFieldsSubmit = async (fields: Record<string, any>, tagsMode: "merge" | "replace") => {
    if (Object.keys(fields).length === 0) {
      setSaveError("לא נבחר אף שדה תקין לעדכון");
      return;
    }
    setApplyingBulk(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const res = await fetch("/api/books/bulk-update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barcodes: selectedBarcodes,
          fields,
          tagsMode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בעדכון קבוצתי");
      setShowBulkModal(false);
      setSaveNotice(
        `עודכנו ${Object.keys(fields).length} שדות על ${data.updatedCount || selectedBarcodes.length} ספרים נבחרים.`
      );
      await onReload();
    } catch (err: any) {
      setSaveError(err?.message || "שגיאה בעדכון קבוצתי");
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleAssignOfficialBarcode = useCallback(async (oldBarcode: string) => {
    setSaveNotice(null);
    setSaveError(null);
    const res = await fetch(`/api/books/${encodeURIComponent(oldBarcode)}/assign-official-barcode`, {
      method: "POST",
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setSaveNotice(`הוקצה ברקוד רשמי ${data.newBarcode} והספר נוסף לתור הדפסת המדבקות.`);
      await onReload();
    } else {
      setSaveError(data.error || "שגיאה בהקצאת ברקוד רשמי");
    }
  }, [onReload]);

  const handleSelectBookRow = useCallback((barcode: string, editMode: boolean, cloneMode = false) => {
    setOpenInEditMode(editMode);
    setOpenInCloneMode(cloneMode);
    setSelectedBarcode(barcode);
  }, []);

  const handleAssignOfficialBarcodeRow = useCallback((barcode: string) => {
    void handleAssignOfficialBarcode(barcode);
  }, [handleAssignOfficialBarcode]);

  const handleRequestDeleteBookRow = useCallback((book: BookRow) => {
    setDeleteBookError(null);
    setConfirmDeleteBook(book);
  }, []);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && displayBooks.length === 1) {
      setOpenInEditMode(false);
      setSelectedBarcode(displayBooks[0].barcode);
    }
  };

  const firstSelectedBook = useMemo(
    () => books.find((b) => selectedSet.has(b.barcode)),
    [books, selectedSet]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-4 max-w-7xl w-full">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("search.pageTitle")}</h1>
          <p className="text-sm text-[var(--otzar-text-muted)] mt-0.5">{t("search.pageSubtitle")}</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap ${
              sidebarOpen || activeFilterCount > 0
                ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                : "border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>סינון צדדי</span>
            {activeFilterCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-[var(--otzar-accent)] text-white text-[10px] font-bold tabular-nums">
                {activeFilterCount}
              </span>
            )}
          </button>
          {isAdmin && onOpenSmartCsv && (
            <button
              type="button"
              onClick={() => onOpenSmartCsv(displayBooks.map((b) => b.barcode))}
              title="ייצוא חכם ל-AI וייבוא עדכוני CSV מתוך תוצאות החיפוש הנוכחיות"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:border-[var(--otzar-accent)] cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
              <span>{t("settings.smartCsvSearchQuickButton")} ({displayBooks.length})</span>
            </button>
          )}

        </div>
      </div>

      {/* Main Search & Top Sort Bar */}
      <div className="shrink-0 p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] space-y-3">
        <div className="relative">
          <Search className="w-5 h-5 text-[var(--otzar-text-muted)] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={t("search.placeholder")}
            className="w-full pr-11 pl-10 py-3 text-base rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] focus:outline-none focus:border-[var(--otzar-accent)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                onSearchChange("");
                searchInputRef.current?.focus();
              }}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
            >
              {t("search.clearSearch")}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Status segmented filter */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">
            {[
              { id: "all", label: t("search.filterAll"), count: facets.statusCounts.all },
              { id: "available", label: t("search.filterAvailable"), count: facets.statusCounts.byValue.available || 0 },
              { id: "borrowed", label: t("search.filterBorrowed"), count: facets.statusCounts.byValue.borrowed || 0 },
              { id: "reference_only", label: t("search.filterReferenceOnly"), count: facets.statusCounts.byValue.reference_only || 0 },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => applyCascadingFilterChange("status", st.id)}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                  statusFilter === st.id
                    ? "bg-[var(--otzar-accent)] text-white"
                    : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                }`}
              >
                {st.label} ({st.count})
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {onSemanticModeChange && (
              <button
                type="button"
                onClick={() => onSemanticModeChange(!semanticMode)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium border cursor-pointer transition-colors ${
                  semanticMode
                    ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent)] text-white"
                    : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:border-[var(--otzar-accent)]"
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                {t("search.semanticButton")}
              </button>
            )}

            <SearchableSelect
              id="search-top-category"
              ariaLabel={t("search.filterCategoryLabel")}
              value={categoryFilter}
              onChange={(val) => applyCascadingFilterChange("category", val)}
              allLabel={t("search.allCategories")}
              allValue="all"
              allCount={facets.categoryOptions.length}
              options={facets.categoryOptions}
              className="min-w-[165px]"
            />

            <div className="relative inline-flex items-center gap-1.5 pr-2.5 pl-2 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:border-[var(--otzar-accent)]/70">
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--otzar-accent)] shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="appearance-none bg-transparent text-xs font-medium text-right pl-5 pr-0.5 py-0.5 focus:outline-none cursor-pointer"
                aria-label="מיון רשימת ספרים"
              >
                <option value="torah_order">סדר תורני וסטים (קנוני)</option>
                <option value="volumes_asc">סדר חלקים וכרכים (א׳ ← ת׳)</option>
                <option value="volumes_desc">סדר חלקים וכרכים (ת׳ ← א׳)</option>
                {searchQuery.trim() && <option value="relevance">התאמה לחיפוש</option>}
                <option value="location_asc">ארון ומדף (א–ת)</option>
                <option value="location_desc">ארון ומדף (הפוך / לא שויך)</option>
                <option value="title_asc">שם ספר (א–ת)</option>
                <option value="title_desc">שם ספר (ת–א)</option>
                <option value="author_asc">מחבר (א–ת)</option>
                <option value="author_desc">מחבר (ת–א)</option>
                <option value="status_asc">זמינות (זמין תחילה)</option>
                <option value="status_desc">זמינות (מושאל תחילה)</option>
                <option value="map_asc">מפה (ממופים תחילה)</option>
                <option value="map_desc">מפה (חסרי מפה תחילה)</option>
                <option value="publisher_asc">הוצאה לאור (א–ת)</option>
                <option value="year_desc">שנת הוצאה (חדש ← ישן)</option>
                <option value="year_asc">שנת הוצאה (ישן ← חדש)</option>
                <option value="barcode_asc">ברקוד (סדר עולה)</option>
                <option value="barcode_desc">ברקוד (סדר יורד)</option>
                <option value="recent_desc">נוספו לאחרונה</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--otzar-text-muted)] pointer-events-none absolute left-2 top-1/2 -translate-y-1/2" />
            </div>

            <span className="text-[var(--otzar-text-muted)] tabular-nums">
              {t("search.showingCount", { count: displayBooks.length })}
            </span>
          </div>
        </div>
        {semanticNotice && (
          <div className="text-xs px-3 py-1.5 rounded-lg bg-[var(--otzar-surface)] border border-[var(--otzar-border)] text-[var(--otzar-text-muted)]">
            {semanticNotice}
          </div>
        )}
        {filterResetToast && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 text-xs px-3 py-1.5 rounded-lg bg-[var(--otzar-surface)] border border-[var(--otzar-border)] text-[var(--otzar-text-muted)]"
          >
            <span>{filterResetToast}</span>
            <button
              type="button"
              onClick={() => setFilterResetToast(null)}
              aria-label={t("common.close")}
              className="p-0.5 rounded hover:text-[var(--otzar-text)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {saveNotice && (
        <div className="shrink-0 flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{saveNotice}</span>
        </div>
      )}
      {saveError && (
        <div className="shrink-0 flex items-center gap-2 p-3 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-800 text-red-800 dark:text-red-200 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Dual-zone Workspace: RTL Filter Sidebar + Results Table */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 items-stretch overflow-hidden">
        {sidebarOpen && (
          <SearchFilterSidebar
            isAdmin={isAdmin}
            activeFilterCount={activeFilterCount}
            onResetAllFilters={resetAllFilters}
            facets={facets}
            cabinets={cabinets}
            cabinetFilter={cabinetFilter}
            onCabinetFilterChange={(val) => applyCascadingFilterChange("cabinet", val)}
            shelfFilter={shelfFilter}
            onShelfFilterChange={(val) => applyCascadingFilterChange("shelf", val)}
            selectedFilterCabinet={selectedFilterCabinet}
            setTypeFilter={setTypeFilter}
            onSetTypeFilterChange={(val) => applyCascadingFilterChange("setType", val)}
            specificSetFilter={specificSetFilter}
            onSpecificSetFilterChange={(val) => applyCascadingFilterChange("specificSet", val)}
            bookDisplayLayout={bookDisplayLayout}
            onOpenSetDisplayLayout={setEditingSetLayoutName}
            missingSetOnly={missingSetOnly}
            onMissingSetOnlyChange={(checked) => applyCascadingFilterChange("missingSetOnly", checked)}
            authorFilter={authorFilter}
            onAuthorFilterChange={(val) => applyCascadingFilterChange("author", val)}
            publisherFilter={publisherFilter}
            onPublisherFilterChange={(val) => applyCascadingFilterChange("publisher", val)}
            aiCheckedFilter={effectiveAiCheckedFilter}
            onAiCheckedFilterChange={(val) => applyCascadingFilterChange("aiChecked", val)}
          />
        )}

        {/* Right/Left Main Table Workspace */}
        <div className="flex-1 min-w-0 min-h-0 w-full flex flex-col gap-3">
          {isAdmin && selectedFilterCabinet && shelfFilter !== "all" && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--otzar-text-muted)]">
                <span className="font-bold text-[var(--otzar-text)]">
                  ביקורת מדף · ארון {selectedFilterCabinet.code} · מדף {shelfFilter}:
                </span>
                <ExpectedShelfCountBadge
                  cabinetId={selectedFilterCabinet.id}
                  shelfNumber={Number(shelfFilter)}
                  isAdmin={isAdmin}
                  refreshKey={books.length}
                  onUpdated={onRefreshCabinetShelves}
                />
              </div>
            </div>
          )}

          {isAdmin && selectedBarcodes.length > 0 && (
            <SearchBulkActionBar
              selectedCount={selectedBarcodes.length}
              onClearSelection={() => setSelectedBarcodes([])}
              cabinets={cabinets}
              quickShelfCabId={quickShelfCabId}
              onQuickShelfCabIdChange={setQuickShelfCabId}
              quickShelfNum={quickShelfNum}
              onQuickShelfNumChange={setQuickShelfNum}
              quickShelfMax={quickShelfMax}
              applyingBulk={applyingBulk}
              onQuickAssignShelfBulk={() => void handleQuickAssignShelfBulk()}
              onOpenBulkEditModal={() => {
                setSaveError(null);
                setSaveNotice(null);
                setShowBulkModal(true);
              }}
              onBulkSendToQueue={() => void handleBulkSendToQueue()}
              onOpenLabelsForShelf={onOpenLabelsForShelf}
            />
          )}

          <SearchResultsTable
            isAdmin={isAdmin}
            loading={loading}
            searchQuery={effSearchQuery}
            resultsViewKey={resultsViewKey}
            displayBooks={displayBooks}
            booksBySetMap={booksBySetMap}
            bookDisplayLayout={bookDisplayLayout}
            sortBy={sortBy}
            onSortByChange={setSortBy}
            selectedSet={selectedSet}
            allDisplaySelected={allDisplaySelected}
            onToggleSelectAllInView={toggleSelectAllInView}
            onToggleRowSelection={toggleRowSelection}
            onSelectBook={handleSelectBookRow}
            onAssignOfficialBarcode={handleAssignOfficialBarcodeRow}
            onRequestDeleteBook={handleRequestDeleteBookRow}
          />
        </div>
      </div>

      {isAdmin && showBulkModal && (
        <BulkEditModal
          selectedCount={selectedBarcodes.length}
          firstSelectedBook={firstSelectedBook}
          cabinets={cabinets}
          cabinetShelves={cabinetShelves}
          books={books}
          onRefreshCabinetShelves={onRefreshCabinetShelves}
          applyingBulk={applyingBulk}
          onSubmitFields={handleBulkFieldsSubmit}
          onClose={() => setShowBulkModal(false)}
        />
      )}

      {selectedBook && (
        <LocationModal
          book={selectedBook}
          cabinets={cabinets}
          cabinetShelves={cabinetShelves}
          books={books}
          onRefreshCabinetShelves={onRefreshCabinetShelves}
          entrance={entrance}
          roomDimensions={roomDimensions}
          volumeNotationRules={volumeNotationRules}
          bookDisplayLayout={bookDisplayLayout}
          isAdmin={isAdmin}
          initialEditMode={isAdmin && openInEditMode}
          initialCloneMode={isAdmin && openInCloneMode}
          onBookUpdated={onReload}
          onSelectBarcode={(bc, editMode) => {
            setOpenInEditMode(Boolean(editMode));
            setOpenInCloneMode(false);
            setSelectedBarcode(bc);
          }}
          onClose={() => {
            setSelectedBarcode(null);
            setOpenInEditMode(false);
            setOpenInCloneMode(false);
          }}
        />
      )}

      {confirmDeleteBook && (
        <DeleteBookConfirmModal
          book={confirmDeleteBook}
          deletingBook={deletingBook}
          deleteBookError={deleteBookError}
          onConfirm={() => void handleConfirmDeleteBook()}
          onCancel={() => setConfirmDeleteBook(null)}
        />
      )}

      {editingSetLayoutName && (
        <SetDisplayLayoutModal
          setName={editingSetLayoutName}
          sampleBook={(booksBySetMap.get(editingSetLayoutName) || [])[0] || books[0]}
          sameSetBooks={booksBySetMap.get(editingSetLayoutName) || []}
          layoutConfig={bookDisplayLayout}
          onSaved={onReload}
          onClose={() => setEditingSetLayoutName(null)}
        />
      )}
    </div>
  );
};