import React, { useEffect, useMemo, useRef, useState } from "react";

import {

  Search,

  MapPin,

  Plus,

  CheckCircle2,

  X,

  BookOpen,

  Pencil,

  Barcode,

  ArrowUpDown,
  ArrowUp,
  ArrowDown,

  Filter,

  Send,

  Layers,

  CheckSquare,

  RotateCcw,

  SlidersHorizontal,

  AlertCircle,

  Copy,

  Trash2,

  FileSpreadsheet,

} from "lucide-react";

import type {

  BookRow,

  CabinetRow,

  MapEntrance,

  RoomDimensions,

  VolumeNotationRule,

} from "../types.ts";

import { FORMAT_SIZE_OPTIONS, STATUS_LABELS } from "../types.ts";

import { LocationModal } from "./LocationModal.tsx";
import { SetDisplayLayoutModal } from "./BookDisplayLayoutEditor.tsx";

import { AutocompleteInput } from "./AutocompleteInput.tsx";
import { AuthorsArrayInput } from "./AuthorsArrayInput.tsx";
import { CategoriesArrayInput } from "./CategoriesArrayInput.tsx";

import { useStrings } from "../lib/stringsContext.tsx";
import { resolveBookAiCsvStatus } from "../../../shared/aiCsvStatus.ts";

import {

  compareCatalogBooks,

  compareCatalogBooksByVolume,

  compareCatalogBooksByVolumeDesc,
  resolveBookAuthors,
  normalizeAuthorFilterKey,
  pickPreferredUnifiedAuthorLabel,
  normalizeAuthorsList,
  joinAuthorsDisplay,
  isMultiAuthorBook,
  resolveBookTitles,
  resolveBookCategories,
  normalizeCategoriesList,
  joinCategoriesDisplay,

  computeMissingSetSlots,

  formatBookDisplayParts,

  findSetDisplayOverride,

  type BookDisplayLayoutConfig,

} from "../lib/torahUtils.ts";



interface SearchModuleProps {
  isActive?: boolean;
  books: BookRow[];

  cabinets: CabinetRow[];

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

  onReload: () => Promise<void>;

}



const SORT_STORAGE_KEY = "otzar_desktop_search_sort_v1";



export const SearchModule: React.FC<SearchModuleProps> = ({
  isActive = true,
  books,

  cabinets,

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

  onReload,

}) => {

  const { t } = useStrings();

  const [selectedBarcode, setSelectedBarcode] = useState<string | null>(null);

  const [openInEditMode, setOpenInEditMode] = useState(false);

  const [openInCloneMode, setOpenInCloneMode] = useState(false);

  const [confirmDeleteBook, setConfirmDeleteBook] = useState<BookRow | null>(null);

  const [deletingBook, setDeletingBook] = useState(false);

  const [deleteBookError, setDeleteBookError] = useState<string | null>(null);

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



  const ALLOWED_SORT_BY = [
    "torah_order", "volumes_asc", "volumes_desc", "relevance",
    "location_asc", "location_desc", "title_asc", "title_desc",
    "author_asc", "author_desc", "status_asc", "status_desc",
    "map_asc", "map_desc", "publisher_asc", "year_desc",
    "year_asc", "barcode_asc", "barcode_desc", "recent_desc",
  ] as const;
  const sanitizeSortBy = (val: unknown): string =>
    ALLOWED_SORT_BY.find((k) => k === val) ?? "torah_order";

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

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);

  const [cabinetFilter, setCabinetFilter] = useState<string>("all");

  const [shelfFilter, setShelfFilter] = useState<string>("all");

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

  const [formatFilter, setFormatFilter] = useState<string>("all");
  const [aiCheckedFilter, setAiCheckedFilter] = useState<"all" | "unchecked" | "pending" | "checked">("all");

  const [ignoredMissingKeys, setIgnoredMissingKeys] = useState<Set<string>>(new Set());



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
  }, [books, isActive]);



  const booksBySetMap = useMemo(() => {

    const map = new Map<string, BookRow[]>();

    for (const b of books) {

      const s = (b.set_name || "").trim();

      if (!s) continue;

      const arr = map.get(s) || [];

      arr.push(b);

      map.set(s, arr);

    }

    return map;

  }, [books]);



  const setsWithMissingSet = useMemo(() => {

    const setNamesWithGaps = new Set<string>();

    for (const [sName, list] of booksBySetMap.entries()) {

      const slots = computeMissingSetSlots(list, sName, ignoredMissingKeys);

      if (slots.some((sl) => !sl.ignored)) {

        setNamesWithGaps.add(sName);

      }

    }

    return setNamesWithGaps;

  }, [booksBySetMap, ignoredMissingKeys]);



  const setNames = useMemo(

    () => Array.from(booksBySetMap.keys()).sort((a, b) => a.localeCompare(b, "he")),

    [booksBySetMap]

  );



  const authorsFilterOptions = useMemo(() => {
    const groups = new Map<string, { variants: Map<string, number>; bookCount: number }>();
    let multiCount = 0;
    books.forEach((b) => {
      const list = resolveBookAuthors(b);
      if (list.length >= 2) multiCount++;
      const seenKeys = new Set<string>();
      for (const rawName of list) {
        const key = normalizeAuthorFilterKey(rawName) || rawName.toLowerCase();
        if (!key) continue;
        let entry = groups.get(key);
        if (!entry) {
          entry = { variants: new Map(), bookCount: 0 };
          groups.set(key, entry);
        }
        entry.variants.set(rawName, (entry.variants.get(rawName) || 0) + 1);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          entry.bookCount++;
        }
      }
    });
    const opts = Array.from(groups.entries()).map(([key, g]) => ({
      key,
      label: pickPreferredUnifiedAuthorLabel(g.variants),
      count: g.bookCount,
    }));
    opts.sort((a, b) => a.label.localeCompare(b.label, "he"));
    return { opts, multiCount };
  }, [books]);



  const publishersList = useMemo(() => {

    const s = new Set<string>();

    books.forEach((b) => {

      const p = (b.publisher || "").trim();

      if (p) s.add(p);

    });

    return Array.from(s).sort((a, b) => a.localeCompare(b, "he"));

  }, [books]);



  const formatsList = useMemo(() => {

    const s = new Set<string>();

    books.forEach((b) => {

      const f = (b.format_size || "").trim();

      if (f) s.add(f);

    });

    return Array.from(s).sort((a, b) => a.localeCompare(b, "he"));

  }, [books]);



  const categories = useMemo(() => {

    const set = new Set<string>();

    books.forEach((b) => {

      resolveBookCategories(b).forEach((c) => set.add(c));

    });

    return Array.from(set).sort((a, b) => a.localeCompare(b, "he"));

  }, [books]);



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

    if (formatFilter !== "all") n++;
    if (aiCheckedFilter !== "all") n++;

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

    formatFilter,
    aiCheckedFilter,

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

    setFormatFilter("all");
    setAiCheckedFilter("all");

  };



  const displayBooks = useMemo(() => {

    let list = [...books];



    if (cabinetFilter === "unassigned") {

      list = list.filter((b) => !b.cabinet_id);

    } else if (cabinetFilter !== "all") {

      list = list.filter((b) => String(b.cabinet_id) === cabinetFilter);

      if (shelfFilter !== "all") {

        list = list.filter((b) => String(b.shelf_number ?? "") === shelfFilter);

      }

    }



    if (setTypeFilter === "set_only") {

      list = list.filter((b) => Boolean(b.set_name?.trim()));

    } else if (setTypeFilter === "single_only") {

      list = list.filter((b) => !b.set_name?.trim());

    }



    if (specificSetFilter !== "all") {

      list = list.filter((b) => (b.set_name || "").trim() === specificSetFilter);

    }



    if (missingSetOnly) {

      list = list.filter((b) => {

        const s = (b.set_name || "").trim();

        return Boolean(s && setsWithMissingSet.has(s));

      });

    }



    if (authorFilter === "__multi__") {
      list = list.filter((b) => isMultiAuthorBook(b));
    } else if (authorFilter !== "all") {
      list = list.filter((b) =>
        resolveBookAuthors(b).some((a) => (normalizeAuthorFilterKey(a) || a.toLowerCase()) === authorFilter)
      );
    }

    if (publisherFilter !== "all") {

      list = list.filter((b) => (b.publisher || "").trim() === publisherFilter);

    }

    if (formatFilter !== "all") {

      list = list.filter((b) => (b.format_size || "").trim() === formatFilter);

    }

    if (aiCheckedFilter !== "all") {
      list = list.filter((b) => resolveBookAiCsvStatus(b) === aiCheckedFilter);
    }



    if (sortBy === "relevance" && searchQuery.trim()) {

      return list;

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
          const tCmp = (a.title || "").localeCompare(b.title || "", "he");
          return tCmp !== 0 ? tCmp : compareCatalogBooks(a, b, volumeNotationRules);
        }
        case "title_desc": {
          const tCmp = (b.title || "").localeCompare(a.title || "", "he");
          return tCmp !== 0 ? tCmp : compareCatalogBooks(b, a, volumeNotationRules);
        }
        case "author_asc": {
          const aa = joinAuthorsDisplay(resolveBookAuthors(a), a.author);
          const ab = joinAuthorsDisplay(resolveBookAuthors(b), b.author);
          if (!aa && ab) return 1;
          if (aa && !ab) return -1;
          const cmp = aa.localeCompare(ab, "he");
          return cmp !== 0 ? cmp : compareCatalogBooks(a, b, volumeNotationRules);
        }
        case "author_desc": {
          const aa = joinAuthorsDisplay(resolveBookAuthors(a), a.author);
          const ab = joinAuthorsDisplay(resolveBookAuthors(b), b.author);
          if (!aa && ab) return 1;
          if (aa && !ab) return -1;
          const cmp = ab.localeCompare(aa, "he");
          return cmp !== 0 ? cmp : compareCatalogBooks(a, b, volumeNotationRules);
        }
        case "publisher_asc":
          return (a.publisher || "").localeCompare(b.publisher || "", "he");
        case "year_desc":
          return (b.pub_year || "").localeCompare(a.pub_year || "", "he");
        case "year_asc":
          return (a.pub_year || "").localeCompare(b.pub_year || "", "he");
        case "barcode_asc":
          return (a.barcode || "").localeCompare(b.barcode || "", undefined, { numeric: true });
        case "barcode_desc":
          return (b.barcode || "").localeCompare(a.barcode || "", undefined, { numeric: true });
        case "location_asc": {
          const cabA = a.cabinet_code || "תתת";
          const cabB = b.cabinet_code || "תתת";
          if (cabA !== cabB) return cabA.localeCompare(cabB, "he", { numeric: true });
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
          if (cabA !== cabB) return cabB.localeCompare(cabA, "he", { numeric: true });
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
          const cabCmp = (a.cabinet_code || "").localeCompare(b.cabinet_code || "", "he", { numeric: true });
          if (cabCmp !== 0) return cabCmp;
          const sCmp = (a.shelf_number ?? 999) - (b.shelf_number ?? 999);
          return sCmp !== 0 ? sCmp : compareCatalogBooks(a, b, volumeNotationRules);
        }
        case "map_desc": {
          const mappedA = Boolean(a.cabinet_code && a.shelf_number != null);
          const mappedB = Boolean(b.cabinet_code && b.shelf_number != null);
          if (mappedA !== mappedB) return mappedA ? 1 : -1;
          const cabCmp = (b.cabinet_code || "").localeCompare(a.cabinet_code || "", "he", { numeric: true });
          if (cabCmp !== 0) return cabCmp;
          const sCmp = (b.shelf_number ?? -1) - (a.shelf_number ?? -1);
          return sCmp !== 0 ? sCmp : compareCatalogBooks(a, b, volumeNotationRules);
        }

        case "recent_desc":

          return (b.created_at || "").localeCompare(a.created_at || "");

        default:

          return compareCatalogBooks(a, b, volumeNotationRules);

      }

    });

    return list;

  }, [

    books,

    cabinetFilter,

    shelfFilter,

    setTypeFilter,

    specificSetFilter,

    missingSetOnly,

    setsWithMissingSet,

    authorFilter,

    publisherFilter,

    formatFilter,
    aiCheckedFilter,

    sortBy,

    searchQuery,

    volumeNotationRules,

  ]);



  const selectedBook = books.find((b) => b.barcode === selectedBarcode) || null;

  const [showQuickAdd, setShowQuickAdd] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);



  // Quick Add state

  const [newTitle, setNewTitle] = useState("");

  const [newAuthors, setNewAuthors] = useState<string[]>([""]);

  const [newCategory, setNewCategory] = useState("הלכה");

  const [newCabinetId, setNewCabinetId] = useState(() => (cabinets[0] ? String(cabinets[0].id) : ""));

  const [newShelf, setNewShelf] = useState("1");

  const [newCopies, setNewCopies] = useState("1");

  const [savingBook, setSavingBook] = useState(false);

  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const [saveError, setSaveError] = useState<string | null>(null);



  // Multi-select & Quick Shelf Assign & Bulk Edit

  const [selectedBarcodes, setSelectedBarcodes] = useState<string[]>([]);

  const lastClickedIndexRef = useRef<number | null>(null);

  const selectedSet = useMemo(() => new Set(selectedBarcodes), [selectedBarcodes]);



  const [quickShelfCabId, setQuickShelfCabId] = useState<string>(() => (cabinets[0] ? String(cabinets[0].id) : ""));

  const [quickShelfNum, setQuickShelfNum] = useState<number>(1);

  const [applyingBulk, setApplyingBulk] = useState(false);



  // Bulk Edit Modal State (selective opt-in per field)

  const [showBulkModal, setShowBulkModal] = useState(false);

  const [bulkEnabled, setBulkEnabled] = useState<Record<string, boolean>>({});

  const [bulkTitle, setBulkTitle] = useState("");

  const [bulkSetName, setBulkSetName] = useState("");

  const [bulkSubSeries, setBulkSubSeries] = useState("");

  const [bulkSetGlobalNum, setBulkSetGlobalNum] = useState("");

  const [bulkVolume, setBulkVolume] = useState("");

  const [bulkCoverage, setBulkCoverage] = useState("");

  const [bulkAuthors, setBulkAuthors] = useState<string[]>([""]);

  const [bulkPublisher, setBulkPublisher] = useState("");

  const [bulkPubYear, setBulkPubYear] = useState("");

  const [bulkEdition, setBulkEdition] = useState("");

  const [bulkCategories, setBulkCategories] = useState<string[]>([""]);

  const [bulkFormatSize, setBulkFormatSize] = useState("");

  const [bulkThicknessMm, setBulkThicknessMm] = useState("");

  const [bulkPagesCount, setBulkPagesCount] = useState("");

  const [bulkStatus, setBulkStatus] = useState<"available" | "reference_only" | "lost">("available");

  const [bulkCabinetId, setBulkCabinetId] = useState("");

  const [bulkShelfNumber, setBulkShelfNumber] = useState<number>(1);

  const [bulkTags, setBulkTags] = useState("");

  const [bulkTagsMode, setBulkTagsMode] = useState<"merge" | "replace">("merge");

  const [bulkNotes, setBulkNotes] = useState("");
  const [bulkAiCsvAction, setBulkAiCsvAction] = useState<"mark" | "pending" | "clear">("mark");



  useEffect(() => {

    if (!quickShelfCabId && cabinets[0]) {

      setQuickShelfCabId(String(cabinets[0].id));

    }

  }, [cabinets, quickShelfCabId]);



  const quickShelfCabinet = cabinets.find((c) => String(c.id) === quickShelfCabId) || null;

  const quickShelfMax = quickShelfCabinet?.shelves_count || 10;



  const bulkCabinet = cabinets.find((c) => String(c.id) === bulkCabinetId) || null;

  const bulkShelfMax = bulkCabinet?.shelves_count || 15;



  // Prune selection if books vanish

  useEffect(() => {

    const valid = new Set(books.map((b) => b.barcode));

    setSelectedBarcodes((prev) => {

      const next = prev.filter((bc) => valid.has(bc));

      return next.length === prev.length ? prev : next;

    });

  }, [books]);



  const toggleRowSelection = (barcode: string, index: number, shiftKey: boolean) => {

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

  };



  const allDisplaySelected =

    displayBooks.length > 0 && displayBooks.every((b) => selectedSet.has(b.barcode));



  const toggleSelectAllInView = () => {

    if (allDisplaySelected) {

      const displaySet = new Set(displayBooks.map((b) => b.barcode));

      setSelectedBarcodes((prev) => prev.filter((bc) => !displaySet.has(bc)));

    } else {

      const allView = displayBooks.map((b) => b.barcode);

      setSelectedBarcodes((prev) => Array.from(new Set([...prev, ...allView])));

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



  const openBulkEditModal = () => {

    setBulkEnabled({});

    const firstSelected = books.find((b) => selectedSet.has(b.barcode));

    setBulkTitle("");

    setBulkSetName(firstSelected?.set_name || "");

    setBulkSubSeries(firstSelected?.sub_series || "");

    setBulkSetGlobalNum("");

    setBulkVolume("");

    setBulkCoverage("");

    const initBulkAuthors = firstSelected ? resolveBookAuthors(firstSelected) : []; setBulkAuthors(initBulkAuthors.length > 0 ? initBulkAuthors : [""]);

    setBulkPublisher(firstSelected?.publisher || "");

    setBulkPubYear(firstSelected?.pub_year || "");

    setBulkEdition(firstSelected?.edition || "");

    const initBulkCats = firstSelected ? resolveBookCategories(firstSelected) : []; setBulkCategories(initBulkCats.length > 0 ? initBulkCats : [""]);

    setBulkFormatSize(firstSelected?.format_size || "");

    setBulkThicknessMm("");

    setBulkPagesCount("");

    setBulkStatus("available");

    setBulkCabinetId(firstSelected?.cabinet_id ? String(firstSelected.cabinet_id) : cabinets[0] ? String(cabinets[0].id) : "");

    setBulkShelfNumber(firstSelected?.shelf_number ?? 1);

    setBulkTags("");

    setBulkTagsMode("merge");

    setBulkNotes("");
    setBulkAiCsvAction("mark");
    setShowBulkModal(true);

  };



  const enabledBulkFieldCount = Object.values(bulkEnabled).filter(Boolean).length;



  const handleBulkModalSubmit = async (e: React.FormEvent) => {

    e.preventDefault();

    if (selectedBarcodes.length === 0 || enabledBulkFieldCount === 0) return;



    const fields: Record<string, any> = {};

    if (bulkEnabled.title && bulkTitle.trim()) fields.title = bulkTitle.trim();

    if (bulkEnabled.set_name) fields.set_name = bulkSetName.trim();

    if (bulkEnabled.sub_series) fields.sub_series = bulkSubSeries.trim();

    if (bulkEnabled.set_global_number) {

      fields.set_global_number = bulkSetGlobalNum.trim() ? Number(bulkSetGlobalNum) : null;

    }

    if (bulkEnabled.volume) fields.volume = bulkVolume.trim();

    if (bulkEnabled.coverage_range) fields.coverage_range = bulkCoverage.trim();

    if (bulkEnabled.author) { fields.authors = normalizeAuthorsList(bulkAuthors); fields.author = joinAuthorsDisplay(bulkAuthors); }

    if (bulkEnabled.publisher) fields.publisher = bulkPublisher.trim();

    if (bulkEnabled.pub_year) fields.pub_year = bulkPubYear.trim();

    if (bulkEnabled.edition) fields.edition = bulkEdition.trim();

    if (bulkEnabled.category) { fields.categories = normalizeCategoriesList(bulkCategories); fields.category = joinCategoriesDisplay(bulkCategories); }

    if (bulkEnabled.format_size) fields.format_size = bulkFormatSize.trim();

    if (bulkEnabled.thickness_mm) {

      fields.thickness_mm = bulkThicknessMm.trim() ? Number(bulkThicknessMm) : null;

    }

    if (bulkEnabled.pages_count) {

      fields.pages_count = bulkPagesCount.trim() ? Number(bulkPagesCount) : null;

    }

    if (bulkEnabled.status) fields.status = bulkStatus;

    if (bulkEnabled.location) {

      fields.cabinet_id = bulkCabinetId ? Number(bulkCabinetId) : null;

      fields.shelf_number = bulkCabinetId ? bulkShelfNumber : null;

    }

    if (bulkEnabled.tags) {

      fields.tags = bulkTags

        .split(",")

        .map((x) => x.trim())

        .filter(Boolean);

    }

    if (bulkEnabled.notes) fields.notes = bulkNotes.trim();
    if (bulkEnabled.ai_csv_checked_at) {
      fields.ai_csv_status =
        bulkAiCsvAction === "mark" ? "checked" : bulkAiCsvAction === "pending" ? "pending" : "unchecked";
      fields.ai_csv_checked_at = bulkAiCsvAction === "mark" ? "now" : null;
    }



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

          tagsMode: bulkTagsMode,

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



  const handleAssignOfficialBarcode = async (oldBarcode: string) => {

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

  };



  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {

    if (e.key === "Enter" && displayBooks.length === 1) {

      setOpenInEditMode(false);

      setSelectedBarcode(displayBooks[0].barcode);

    }

  };



  const handleQuickAdd = async (e: React.FormEvent) => {

    e.preventDefault();

    if (!newTitle.trim()) return;

    setSavingBook(true);

    setSaveNotice(null);

    setSaveError(null);

    try {

      const res = await fetch("/api/books", {

        method: "POST",

        headers: { "Content-Type": "application/json" },

        body: JSON.stringify({

          title: newTitle.trim(),

          authors: normalizeAuthorsList(newAuthors),
          author: joinAuthorsDisplay(newAuthors),

          category: newCategory.trim(),

          cabinet_id: newCabinetId ? Number(newCabinetId) : cabinets[0]?.id ?? null,

          shelf_number: newShelf ? Number(newShelf) : 1,

          copiesCount: Number(newCopies) || 1,

        }),

      });

      const data = await res.json();

      if (!res.ok) throw new Error(data.error || "שגיאה בשמירה");

      setNewTitle("");

      setNewAuthors([""]);

      setNewCopies("1");

      setSaveNotice("נוצרו ברקודים: " + data.barcodes.join(", "));

      await onReload();

    } catch (err: any) {

      setSaveError(err?.message || "שגיאה בהוספה");

    } finally {

      setSavingBook(false);

    }

  };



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

          {isAdmin && (

            <button

              type="button"

              onClick={() => setShowQuickAdd((v) => !v)}

              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-soft)] cursor-pointer whitespace-nowrap shrink-0"

            >

              {showQuickAdd ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}

              {showQuickAdd ? t("search.quickAddClose") : t("search.quickAddOpen")}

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

              { id: "all", label: t("search.filterAll") },

              { id: "available", label: t("search.filterAvailable") },

              { id: "borrowed", label: t("search.filterBorrowed") },

              { id: "reference_only", label: t("search.filterReferenceOnly") },

            ].map((st) => (

              <button

                key={st.id}

                type="button"

                onClick={() => onStatusFilterChange(st.id)}

                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${

                  statusFilter === st.id

                    ? "bg-[var(--otzar-accent)] text-white"

                    : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"

                }`}

              >

                {st.label}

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



            <select

              value={categoryFilter}

              onChange={(e) => onCategoryFilterChange(e.target.value)}

              className="px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"

            >

              <option value="all">{t("search.allCategories")}</option>

              {categories.map((cat) => (

                <option key={cat} value={cat}>

                  {cat}

                </option>

              ))}

            </select>



            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">

              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />

              <select

                value={sortBy}

                onChange={(e) => setSortBy(e.target.value)}

                className="bg-transparent text-xs font-medium focus:outline-none cursor-pointer"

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

      </div>



      {isAdmin && showQuickAdd && (

        <form

          onSubmit={handleQuickAdd}

          className="shrink-0 max-h-[42vh] overflow-y-auto p-4 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] grid grid-cols-1 md:grid-cols-6 gap-3 items-end"

        >

          <div className="md:col-span-2">

            <label htmlFor="search-new-book-title" className="block text-xs font-medium mb-1">שם הספר</label>

            <input

              id="search-new-book-title"

              type="text"

              required

              value={newTitle}

              onChange={(e) => setNewTitle(e.target.value)}

              placeholder="למשל: קצות החושן - חלק א׳"

              className="w-full px-3 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"

            />

          </div>

          <div>
            <AuthorsArrayInput
              label="מחבר"
              values={newAuthors}
              onChange={setNewAuthors}
              placeholder="בעל קצות החושן"
              inputClassName="!py-1.5 !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
            />
          </div>

          <div>

            <label htmlFor="search-new-book-cabinet" className="block text-xs font-medium mb-1">ארון</label>

            <select

              id="search-new-book-cabinet"

              value={newCabinetId}

              onChange={(e) => setNewCabinetId(e.target.value)}

              className="w-full px-3 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"

            >

              {cabinets.map((c) => (

                <option key={c.id} value={c.id}>

                  ארון {c.code}

                </option>

              ))}

            </select>

          </div>

          <div>

            <label htmlFor="search-new-book-shelf" className="block text-xs font-medium mb-1">מדף</label>

            <input

              id="search-new-book-shelf"

              type="number"

              min={1}

              max={15}

              value={newShelf}

              onChange={(e) => setNewShelf(e.target.value)}

              className="w-full px-3 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"

            />

          </div>

          <div>

            <button

              type="submit"

              disabled={savingBook}

              className="w-full px-4 py-1.5 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"

            >

              {savingBook ? "שומר..." : "שמור"}

            </button>

          </div>

        </form>

      )}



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

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4 items-stretch overflow-hidden">

        {sidebarOpen && (

          <aside className="w-full lg:w-[252px] shrink-0 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3.5 space-y-3 text-xs lg:h-full max-h-[38vh] lg:max-h-none overflow-y-auto">

            <div className="flex items-center justify-between border-b border-[var(--otzar-border-muted)] pb-2">

              <div className="flex items-center gap-1.5 font-bold text-sm text-[var(--otzar-text)]">

                <Filter className="w-4 h-4 text-[var(--otzar-accent)]" />

                <span>מסננים</span>

              </div>

              {activeFilterCount > 0 && (

                <button

                  type="button"

                  onClick={resetAllFilters}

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

                  setCabinetFilter(e.target.value);

                  setShelfFilter("all");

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

                  onChange={(e) => setShelfFilter(e.target.value)}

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

                onChange={(e) => setSetTypeFilter(e.target.value)}

                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"

              >

                <option value="all">הכל (סטים ובודדים)</option>

                <option value="set_only">שייכים לסט בלבד</option>

                <option value="single_only">ספרים בודדים (ללא סט)</option>

              </select>



              <select

                value={specificSetFilter}

                onChange={(e) => setSpecificSetFilter(e.target.value)}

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
                  onClick={() => setEditingSetLayoutName(specificSetFilter)}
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

                    onChange={(e) => setMissingSetOnly(e.target.checked)}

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

                onChange={(e) => setAuthorFilter(e.target.value)}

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

                onChange={(e) => setPublisherFilter(e.target.value)}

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

                onChange={(e) => setFormatFilter(e.target.value)}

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
                onChange={(e) => setAiCheckedFilter(e.target.value as "all" | "unchecked" | "pending" | "checked")}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                <option value="all">הכול</option>
                <option value="unchecked">טרם נבדק</option>
                <option value="pending">נבדק ולא אושר</option>
                <option value="checked">נבדק</option>
              </select>
            </div>
          </aside>

        )}



        {/* Right/Left Main Table Workspace */}

        <div className="flex-1 min-w-0 min-h-0 w-full flex flex-col gap-3">

          {/* Bulk Action Bar (visible when admin selects 1+ books) */}

          {isAdmin && selectedBarcodes.length > 0 && (

            <div className="shrink-0 p-3 rounded-xl border border-[var(--otzar-accent)]/50 bg-[var(--otzar-surface)] flex flex-wrap items-center justify-between gap-3 text-xs">

              <div className="flex items-center gap-2 font-bold text-[var(--otzar-accent)] tabular-nums">

                <CheckSquare className="w-4 h-4 shrink-0" />

                <span>נבחרו {selectedBarcodes.length} ספרים</span>

                <button

                  type="button"

                  onClick={() => setSelectedBarcodes([])}

                  className="text-[11px] font-normal text-[var(--otzar-text-muted)] hover:underline cursor-pointer mr-1"

                >

                  נקה בחירה

                </button>

              </div>



              <div className="flex flex-wrap items-center gap-2">

                {/* Quick Shelf Placement */}

                <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">

                  <span className="font-semibold text-[var(--otzar-text-muted)]">שבץ למדף:</span>

                  <select

                    value={quickShelfCabId}

                    onChange={(e) => {

                      setQuickShelfCabId(e.target.value);

                      setQuickShelfNum(1);

                    }}

                    className="bg-transparent border-none text-xs font-semibold focus:outline-none cursor-pointer"

                  >

                    {cabinets.map((c) => (

                      <option key={c.id} value={String(c.id)}>

                        ארון {c.code}

                      </option>

                    ))}

                  </select>

                  <select

                    value={quickShelfNum}

                    onChange={(e) => setQuickShelfNum(Number(e.target.value) || 1)}

                    className="bg-transparent border-none text-xs font-semibold tabular-nums focus:outline-none cursor-pointer"

                  >

                    {Array.from({ length: quickShelfMax }, (_, i) => i + 1).map((n) => (

                      <option key={n} value={n}>

                        מדף {n}

                      </option>

                    ))}

                  </select>

                  <button

                    type="button"

                    disabled={applyingBulk || !quickShelfCabId}

                    onClick={handleQuickAssignShelfBulk}

                    className="px-2.5 py-1 rounded bg-emerald-600 text-white font-bold hover:bg-emerald-700 cursor-pointer disabled:opacity-50"

                  >

                    {applyingBulk ? "משבץ..." : "החל מיקום"}

                  </button>

                </div>



                {/* Full Selective Bulk Edit */}

                <button

                  type="button"

                  disabled={applyingBulk}

                  onClick={openBulkEditModal}

                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold bg-[var(--otzar-accent)] text-white hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"

                >

                  <Layers className="w-3.5 h-3.5" />

                  <span>עריכה קבוצתית לכל השדות</span>

                </button>



                {/* Bulk Send Back to AI Queue */}

                <button

                  type="button"

                  disabled={applyingBulk}

                  onClick={handleBulkSendToQueue}

                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold border border-[var(--otzar-accent)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-50"

                >

                  <Send className="w-3.5 h-3.5" />

                  <span>שלח נבחרים לתור AI</span>

                </button>

              </div>

            </div>

          )}



          {/* Results Table */}

          <div className="flex-1 min-h-0 rounded-xl border border-[var(--otzar-border-muted)] overflow-auto bg-[var(--otzar-bg)]">

            <table className="w-full text-sm text-right border-collapse">

              <thead className="sticky top-0 z-10 bg-[var(--otzar-surface-alt)] border-b border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] text-xs shadow-[0_1px_0_var(--otzar-border-muted)]">

                <tr>

                  {isAdmin && (

                    <th className="py-2.5 px-3 w-10 text-center">

                      <input

                        type="checkbox"

                        checked={allDisplaySelected}

                        onChange={toggleSelectAllInView}

                        title="בחר הכל בתצוגה (Shift לבחירת טווח)"

                        className="rounded accent-[var(--otzar-accent)] cursor-pointer"

                      />

                    </th>

                  )}

                  {([
                    { key: "barcode", label: "ברקוד", align: "text-right" },
                    { key: "title", label: "שם הספר", align: "text-right" },
                    { key: "author", label: "מחבר", align: "text-right" },
                    { key: "location", label: "מיקום", align: "text-right" },
                    { key: "status", label: "זמינות", align: "text-right" },
                    { key: "map", label: "מפה", align: "text-left" },
                  ] as const).map((col) => {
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
                        className={`py-2.5 px-4 font-semibold ${col.align}`}
                      >
                        <button
                          type="button"
                          title={`${col.label} — ${nextLabel}`}
                          onClick={() => {
                            if (isAsc) setSortBy(`${col.key}_desc`);
                            else if (isDesc) setSortBy("torah_order");
                            else setSortBy(`${col.key}_asc`);
                          }}
                          className={`group inline-flex items-center gap-1.5 px-2 py-1 -mx-2 rounded-md whitespace-nowrap cursor-pointer select-none transition-colors hover:bg-black/5 dark:hover:bg-white/5 hover:text-[var(--otzar-accent)] ${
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

                  displayBooks.map((b, idx) => {

                    const isChecked = selectedSet.has(b.barcode);

                    const sameSet = b.set_name ? booksBySetMap.get(b.set_name.trim()) : undefined;

                    const displayParts = formatBookDisplayParts(b, sameSet, bookDisplayLayout, { mode: "desktop" });

                    return (

                      <tr

                        key={b.barcode}

                        onClick={() => {

                          setOpenInEditMode(false);

                          setOpenInCloneMode(false);

                          setSelectedBarcode(b.barcode);

                        }}

                        className={`transition-colors cursor-pointer ${

                          isChecked

                            ? "bg-[var(--otzar-surface)]"

                            : "hover:bg-[var(--otzar-surface)]"

                        }`}

                      >

                        {isAdmin && (

                          <td

                            className="py-3 px-3 text-center"

                            onClick={(e) => {

                              e.stopPropagation();

                            }}

                          >

                            <input

                              type="checkbox"

                              checked={isChecked}

                              onClick={(e) => {

                                e.stopPropagation();

                                toggleRowSelection(b.barcode, idx, e.shiftKey);

                              }}

                              onChange={() => {}}

                              className="rounded accent-[var(--otzar-accent)] cursor-pointer"

                            />

                          </td>

                        )}

                        <td className="py-3 px-4 font-mono tabular-nums font-medium">

                          <div>{b.barcode}</div>

                          {b.barcode_status === "pending_barcode" && (

                            <div className="text-[11px] font-sans text-amber-700 dark:text-amber-400 font-medium">

                              ממתין לברקוד רשמי

                            </div>

                          )}

                        </td>

                        <td className="py-3 px-4">

                          <div className="font-semibold flex flex-wrap items-baseline gap-x-1">

                            <span>{b.title}</span>

                            {resolveBookTitles(b).length > 1 && (

                              <span className="text-[var(--otzar-text-muted)] font-normal">

                                · {resolveBookTitles(b).slice(1).join(" · ")}

                              </span>

                            )}

                            {displayParts.headerParts.length > 0 ? (

                              <span className="text-[var(--otzar-text-muted)] font-normal">

                                · {displayParts.headerParts.join(" · ")}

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

                        <td className="py-3 px-4 text-[var(--otzar-text-muted)]">
                          {(() => {
                            const authorsArr = resolveBookAuthors(b);
                            if (authorsArr.length >= 2) {
                              return (
                                <div title={authorsArr.join(", ")}>
                                  <span className="font-medium text-[var(--otzar-text)]">מספר מחברים ({authorsArr.length})</span>
                                  <div className="text-[11px] text-[var(--otzar-text-muted)] truncate max-w-[190px]">{authorsArr.join(", ")}</div>
                                </div>
                              );
                            }
                            return authorsArr[0] || b.author || "—";
                          })()}
                        </td>

                        <td className="py-3 px-4 tabular-nums">

                          {b.cabinet_code

                            ? `ארון ${b.cabinet_code} · מדף ${b.shelf_number ?? "-"}`

                            : "לא שויך"}

                        </td>

                        <td className="py-3 px-4 font-semibold whitespace-nowrap">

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

                        <td className="py-3 px-4 text-left">

                          <div className="inline-flex items-center gap-1.5">

                            <button

                              type="button"

                              onClick={(e) => {

                                e.stopPropagation();

                                setOpenInEditMode(false);

                                setSelectedBarcode(b.barcode);

                              }}

                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-[var(--otzar-border)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer whitespace-nowrap"

                            >

                              <MapPin className="w-3.5 h-3.5" />

                              אתר במפה

                            </button>

                            {isAdmin && b.barcode_status === "pending_barcode" && (

                              <button

                                type="button"

                                onClick={(e) => {

                                  e.stopPropagation();

                                  void handleAssignOfficialBarcode(b.barcode);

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

                                    setOpenInEditMode(true);

                                    setOpenInCloneMode(true);

                                    setSelectedBarcode(b.barcode);

                                  }}

                                  className="p-1.5 rounded-md border border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"

                                  title="שכפל ספר"

                                >

                                  <Copy className="w-3.5 h-3.5" />

                                </button>

                                <button

                                  type="button"

                                  onClick={(e) => {

                                    e.stopPropagation();

                                    setOpenInEditMode(true);

                                    setOpenInCloneMode(false);

                                    setSelectedBarcode(b.barcode);

                                  }}

                                  className="p-1.5 rounded-md border border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"

                                  title="ערוך ספר"

                                >

                                  <Pencil className="w-3.5 h-3.5" />

                                </button>

                                <button

                                  type="button"

                                  onClick={(e) => {

                                    e.stopPropagation();

                                    setDeleteBookError(null);

                                    setConfirmDeleteBook(b);

                                  }}

                                  className="p-1.5 rounded-md border border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:text-red-600 hover:border-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"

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

                  })

                )}

              </tbody>

            </table>

          </div>

        </div>

      </div>



      {/* Selective Multi-Field Bulk Edit Modal */}

      {isAdmin && showBulkModal && (

        <div

          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"

          role="dialog"

          aria-modal="true"

        >

          <button

            type="button"

            aria-label="סגור"

            tabIndex={-1}

            onClick={() => setShowBulkModal(false)}

            className="fixed inset-0 cursor-default bg-transparent"

          />

          <div className="relative z-10 w-full max-w-3xl max-h-[90vh] rounded-2xl bg-[var(--otzar-bg)] border border-[var(--otzar-border)] shadow-2xl overflow-hidden flex flex-col">

            <div className="px-6 py-4 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] flex items-center justify-between">

              <div>

                <h2 className="text-lg font-bold">

                  עריכה קבוצתית סלקטיבית ({selectedBarcodes.length} ספרים נבחרים)

                </h2>

                <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">

                  סמן אך ורק את השדות שברצונך לשנות — כל שאר הערכים הייחודיים בספרים הנבחרים לא יידרסו.

                </p>

              </div>

              <button

                type="button"

                onClick={() => setShowBulkModal(false)}

                className="p-1.5 rounded-lg hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] cursor-pointer"

              >

                <X className="w-5 h-5" />

              </button>

            </div>



            <form onSubmit={handleBulkModalSubmit} className="p-6 overflow-y-auto space-y-4 text-xs">

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">

                {/* title */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.title ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.title)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, title: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>שם הספר</span>

                  </label>

                  <input

                    type="text"

                    disabled={!bulkEnabled.title}

                    value={bulkTitle}

                    onChange={(e) => setBulkTitle(e.target.value)}

                    placeholder="הקלד כותר חדש..."

                    className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                  />

                </div>



                {/* set_name */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.set_name ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.set_name)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, set_name: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>שם הסט / סדרה</span>

                  </label>

                  <AutocompleteInput

                    field="set_name"

                    value={bulkSetName}

                    onChange={setBulkSetName}

                    placeholder="שם סט (ריק ינתק מסט)"

                    inputClassName="!py-1.5 !text-xs !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"

                  />

                </div>



                {/* sub_series */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.sub_series ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.sub_series)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, sub_series: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>תת-סדרה / מסכת</span>

                  </label>

                  <input

                    type="text"

                    disabled={!bulkEnabled.sub_series}

                    value={bulkSubSeries}

                    onChange={(e) => setBulkSubSeries(e.target.value)}

                    placeholder="למשל: מסכת שבת / אורח חיים"

                    className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                  />

                </div>



                {/* volume & set_global_number */}

                <div className="grid grid-cols-2 gap-2">

                  <div className={`p-2.5 rounded-lg border ${bulkEnabled.volume ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                    <label className="flex items-center gap-1.5 font-semibold mb-1.5 cursor-pointer">

                      <input

                        type="checkbox"

                        checked={Boolean(bulkEnabled.volume)}

                        onChange={(e) => setBulkEnabled((p) => ({ ...p, volume: e.target.checked }))}

                        className="rounded accent-[var(--otzar-accent)]"

                      />

                      <span>כרך / חלק</span>

                    </label>

                    <input

                      type="text"

                      disabled={!bulkEnabled.volume}

                      value={bulkVolume}

                      onChange={(e) => setBulkVolume(e.target.value)}

                      placeholder="כרך א׳ / ריק"

                      className="w-full px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                    />

                  </div>

                  <div className={`p-2.5 rounded-lg border ${bulkEnabled.set_global_number ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                    <label className="flex items-center gap-1.5 font-semibold mb-1.5 cursor-pointer">

                      <input

                        type="checkbox"

                        checked={Boolean(bulkEnabled.set_global_number)}

                        onChange={(e) => setBulkEnabled((p) => ({ ...p, set_global_number: e.target.checked }))}

                        className="rounded accent-[var(--otzar-accent)]"

                      />

                      <span>מספר כללי</span>

                    </label>

                    <input

                      type="number"

                      min={1}

                      disabled={!bulkEnabled.set_global_number}

                      value={bulkSetGlobalNum}

                      onChange={(e) => setBulkSetGlobalNum(e.target.value)}

                      placeholder="1..N"

                      className="w-full px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums disabled:opacity-50"

                    />

                  </div>

                </div>



                {/* author */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.author ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.author)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, author: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>מחבר / מפרש</span>

                  </label>

                  <AuthorsArrayInput
                    label=""
                    values={bulkAuthors}
                    onChange={setBulkAuthors}
                    disabled={!bulkEnabled.author}
                    placeholder="שם המחבר..."
                    inputClassName="!py-1.5 !text-xs !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
                  />

                </div>



                {/* category */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.category ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.category)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, category: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>קטגוריה</span>

                  </label>

                  <CategoriesArrayInput

                    label=""

                    values={bulkCategories}

                    onChange={setBulkCategories}

                    disabled={!bulkEnabled.category}

                    placeholder="הלכה / ש״ס בבלי..."

                    inputClassName="!py-1.5 !text-xs !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"

                  />

                </div>



                {/* publisher */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.publisher ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.publisher)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, publisher: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>הוצאה לאור / מכון</span>

                  </label>

                  <AutocompleteInput

                    field="publisher"

                    value={bulkPublisher}

                    onChange={setBulkPublisher}

                    inputClassName="!py-1.5 !text-xs !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"

                  />

                </div>



                {/* edition & pub_year */}

                <div className="grid grid-cols-2 gap-2">

                  <div className={`p-2.5 rounded-lg border ${bulkEnabled.edition ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                    <label className="flex items-center gap-1.5 font-semibold mb-1.5 cursor-pointer">

                      <input

                        type="checkbox"

                        checked={Boolean(bulkEnabled.edition)}

                        onChange={(e) => setBulkEnabled((p) => ({ ...p, edition: e.target.checked }))}

                        className="rounded accent-[var(--otzar-accent)]"

                      />

                      <span>מהדורה</span>

                    </label>

                    <input

                      type="text"

                      disabled={!bulkEnabled.edition}

                      value={bulkEdition}

                      onChange={(e) => setBulkEdition(e.target.value)}

                      className="w-full px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                    />

                  </div>

                  <div className={`p-2.5 rounded-lg border ${bulkEnabled.pub_year ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                    <label className="flex items-center gap-1.5 font-semibold mb-1.5 cursor-pointer">

                      <input

                        type="checkbox"

                        checked={Boolean(bulkEnabled.pub_year)}

                        onChange={(e) => setBulkEnabled((p) => ({ ...p, pub_year: e.target.checked }))}

                        className="rounded accent-[var(--otzar-accent)]"

                      />

                      <span>שנת הוצאה</span>

                    </label>

                    <input

                      type="text"

                      disabled={!bulkEnabled.pub_year}

                      value={bulkPubYear}

                      onChange={(e) => setBulkPubYear(e.target.value)}

                      className="w-full px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                    />

                  </div>

                </div>



                {/* coverage_range */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.coverage_range ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.coverage_range)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, coverage_range: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>טווח סימנים / דפים</span>

                  </label>

                  <input

                    type="text"

                    disabled={!bulkEnabled.coverage_range}

                    value={bulkCoverage}

                    onChange={(e) => setBulkCoverage(e.target.value)}

                    placeholder="למשל: סימנים א׳–ל״ד"

                    className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                  />

                </div>



                {/* format_size, thickness_mm, pages_count */}

                <div className="grid grid-cols-3 gap-2">

                  <div className={`p-2 rounded-lg border ${bulkEnabled.format_size ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                    <label className="flex items-center gap-1 font-semibold mb-1 cursor-pointer">

                      <input

                        type="checkbox"

                        checked={Boolean(bulkEnabled.format_size)}

                        onChange={(e) => setBulkEnabled((p) => ({ ...p, format_size: e.target.checked }))}

                        className="rounded accent-[var(--otzar-accent)]"

                      />

                      <span>פורמט</span>

                    </label>

                    <input

                      list="otzar-bulk-format-sizes"

                      disabled={!bulkEnabled.format_size}

                      value={bulkFormatSize}

                      onChange={(e) => setBulkFormatSize(e.target.value)}

                      className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                    />

                    <datalist id="otzar-bulk-format-sizes">

                      {FORMAT_SIZE_OPTIONS.map((opt) => (

                        <option key={opt} value={opt} />

                      ))}

                    </datalist>

                  </div>

                  <div className={`p-2 rounded-lg border ${bulkEnabled.thickness_mm ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                    <label className="flex items-center gap-1 font-semibold mb-1 cursor-pointer">

                      <input

                        type="checkbox"

                        checked={Boolean(bulkEnabled.thickness_mm)}

                        onChange={(e) => setBulkEnabled((p) => ({ ...p, thickness_mm: e.target.checked }))}

                        className="rounded accent-[var(--otzar-accent)]"

                      />

                      <span>עובי מ״מ</span>

                    </label>

                    <input

                      type="number"

                      min={1}

                      max={300}

                      step="0.5"

                      disabled={!bulkEnabled.thickness_mm}

                      value={bulkThicknessMm}

                      onChange={(e) => setBulkThicknessMm(e.target.value)}

                      className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums disabled:opacity-50"

                    />

                  </div>

                  <div className={`p-2 rounded-lg border ${bulkEnabled.pages_count ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                    <label className="flex items-center gap-1 font-semibold mb-1 cursor-pointer">

                      <input

                        type="checkbox"

                        checked={Boolean(bulkEnabled.pages_count)}

                        onChange={(e) => setBulkEnabled((p) => ({ ...p, pages_count: e.target.checked }))}

                        className="rounded accent-[var(--otzar-accent)]"

                      />

                      <span>עמודים</span>

                    </label>

                    <input

                      type="number"

                      min={1}

                      max={10000}

                      disabled={!bulkEnabled.pages_count}

                      value={bulkPagesCount}

                      onChange={(e) => setBulkPagesCount(e.target.value)}

                      className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums disabled:opacity-50"

                    />

                  </div>

                </div>



                {/* location */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.location ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.location)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, location: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>ארון ומדף במפה</span>

                  </label>

                  <div className="grid grid-cols-2 gap-2">

                    <select

                      disabled={!bulkEnabled.location}

                      value={bulkCabinetId}

                      onChange={(e) => {

                        setBulkCabinetId(e.target.value);

                        setBulkShelfNumber(1);

                      }}

                      className="px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                    >

                      <option value="">לא שויך</option>

                      {cabinets.map((c) => (

                        <option key={c.id} value={String(c.id)}>

                          ארון {c.code}

                        </option>

                      ))}

                    </select>

                    <select

                      disabled={!bulkEnabled.location || !bulkCabinetId}

                      value={bulkShelfNumber}

                      onChange={(e) => setBulkShelfNumber(Number(e.target.value) || 1)}

                      className="px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums disabled:opacity-50"

                    >

                      {Array.from({ length: bulkShelfMax }, (_, i) => i + 1).map((n) => (

                        <option key={n} value={n}>

                          מדף {n}

                        </option>

                      ))}

                    </select>

                  </div>

                </div>



                {/* status */}

                <div className={`p-2.5 rounded-lg border ${bulkEnabled.status ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.status)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, status: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>סטטוס זמינות (ספרים מושאלים מוגנים מדריסה)</span>

                  </label>

                  <select

                    disabled={!bulkEnabled.status}

                    value={bulkStatus}

                    onChange={(e) => setBulkStatus(e.target.value as "available" | "reference_only" | "lost")}

                    className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                  >

                    <option value="available">זמין על המדף</option>

                    <option value="reference_only">לעיון בלבד</option>

                    <option value="lost">אבוד / חסר</option>

                  </select>

                </div>



                {/* tags */}

                <div className={`md:col-span-2 p-2.5 rounded-lg border ${bulkEnabled.tags ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">

                    <label className="flex items-center gap-2 font-semibold cursor-pointer">

                      <input

                        type="checkbox"

                        checked={Boolean(bulkEnabled.tags)}

                        onChange={(e) => setBulkEnabled((p) => ({ ...p, tags: e.target.checked }))}

                        className="rounded accent-[var(--otzar-accent)]"

                      />

                      <span>תגיות חיפוש (מופרדות בפסיקים)</span>

                    </label>

                    {bulkEnabled.tags && (

                      <div className="flex items-center gap-3">

                        <label className="inline-flex items-center gap-1 cursor-pointer">

                          <input

                            type="radio"

                            name="bulkTagsMode"

                            checked={bulkTagsMode === "merge"}

                            onChange={() => setBulkTagsMode("merge")}

                            className="accent-[var(--otzar-accent)]"

                          />

                          <span>מזג עם הקיימות</span>

                        </label>

                        <label className="inline-flex items-center gap-1 cursor-pointer">

                          <input

                            type="radio"

                            name="bulkTagsMode"

                            checked={bulkTagsMode === "replace"}

                            onChange={() => setBulkTagsMode("replace")}

                            className="accent-[var(--otzar-accent)]"

                          />

                          <span>החלף תגיות</span>

                        </label>

                      </div>

                    )}

                  </div>

                  <input

                    type="text"

                    disabled={!bulkEnabled.tags}

                    value={bulkTags}

                    onChange={(e) => setBulkTags(e.target.value)}

                    placeholder="למשל: ש״ס, מבואר, הלכה..."

                    className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                  />

                </div>



                {/* notes */}

                <div className={`md:col-span-2 p-2.5 rounded-lg border ${bulkEnabled.notes ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>

                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">

                    <input

                      type="checkbox"

                      checked={Boolean(bulkEnabled.notes)}

                      onChange={(e) => setBulkEnabled((p) => ({ ...p, notes: e.target.checked }))}

                      className="rounded accent-[var(--otzar-accent)]"

                    />

                    <span>הערות</span>

                  </label>

                  <input

                    type="text"

                    disabled={!bulkEnabled.notes}

                    value={bulkNotes}

                    onChange={(e) => setBulkNotes(e.target.value)}

                    placeholder="הערה לכל הנבחרים..."

                    className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"

                  />

                </div>

              
                {/* ai_csv_checked_at */}
                <div className={`md:col-span-2 p-2.5 rounded-lg border ${bulkEnabled.ai_csv_checked_at ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
                  <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(bulkEnabled.ai_csv_checked_at)}
                      onChange={(e) => setBulkEnabled((p) => ({ ...p, ai_csv_checked_at: e.target.checked }))}
                      className="rounded accent-[var(--otzar-accent)]"
                    />
                    <span>בדיקת AI CSV (עדכון או איפוס סטטוס בדיקה)</span>
                  </label>
                  <select
                    disabled={!bulkEnabled.ai_csv_checked_at}
                    value={bulkAiCsvAction}
                    onChange={(e) => setBulkAiCsvAction(e.target.value as "mark" | "pending" | "clear")}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
                  >
                    <option value="mark">סמן כנבדק עכשיו (חותמת זמן עדכנית)</option>
                    <option value="pending">העבר ל"נבדק ולא אושר" (ממתין)</option>
                    <option value="clear">אפס ל"טרם נבדק"</option>
                  </select>
                </div>
              </div>



              <div className="pt-3 border-t border-[var(--otzar-border-muted)] flex items-center justify-between">

                <span className="text-[var(--otzar-text-muted)] tabular-nums">

                  {enabledBulkFieldCount === 0

                    ? "סמן לפחות שדה אחד כדי להחיל שינוי"

                    : `נבחרו ${enabledBulkFieldCount} שדות לעדכון`}

                </span>

                <div className="flex items-center gap-2">

                  <button

                    type="button"

                    onClick={() => setShowBulkModal(false)}

                    className="px-4 py-2 rounded-lg border border-[var(--otzar-border-muted)] cursor-pointer"

                  >

                    ביטול

                  </button>

                  <button

                    type="submit"

                    disabled={applyingBulk || enabledBulkFieldCount === 0}

                    className="px-5 py-2 rounded-lg bg-[var(--otzar-accent)] text-white font-bold hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"

                  >

                    {applyingBulk

                      ? "מעדכן..."

                      : `החל ${enabledBulkFieldCount} שדות על ${selectedBarcodes.length} ספרים`}

                  </button>

                </div>

              </div>

            </form>

          </div>

        </div>

      )}



      {selectedBook && (

        <LocationModal

          book={selectedBook}

          cabinets={cabinets}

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

        <div

          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"

          dir="rtl"

          onClick={() => {

            if (!deletingBook) setConfirmDeleteBook(null);

          }}

        >

          <div

            className="w-full max-w-md rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-5 shadow-xl space-y-4"

            onClick={(e) => e.stopPropagation()}

          >

            <div className="flex items-start gap-3">

              <div className="p-2 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 shrink-0">

                <Trash2 className="w-5 h-5" />

              </div>

              <div className="min-w-0 flex-1 space-y-1">

                <h3 className="font-bold text-base text-[var(--otzar-text)]">מחיקת ספר לסל המחזור</h3>

                <p className="text-xs text-[var(--otzar-text-muted)] leading-relaxed">

                  האם להעביר את הספר <strong className="text-[var(--otzar-text)]">{confirmDeleteBook.title}</strong> (ברקוד{" "}

                  <span className="tabular-nums font-semibold">#{confirmDeleteBook.barcode}</span>) לסל המחזור? ניתן יהיה לשחזר אותו במשך 30 יום.

                </p>

              </div>

            </div>

            {deleteBookError && (

              <div className="p-2.5 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs">

                {deleteBookError}

              </div>

            )}

            <div className="flex items-center justify-end gap-2 pt-1">

              <button

                type="button"

                disabled={deletingBook}

                onClick={() => setConfirmDeleteBook(null)}

                className="px-3.5 py-2 rounded-lg border border-[var(--otzar-border-muted)] text-xs font-semibold text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"

              >

                ביטול

              </button>

              <button

                type="button"

                disabled={deletingBook}

                onClick={() => void handleConfirmDeleteBook()}

                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"

              >

                <Trash2 className="w-3.5 h-3.5" />

                {deletingBook ? "מוחק..." : "העבר לסל המחזור"}

              </button>

            </div>

          </div>

        </div>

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

