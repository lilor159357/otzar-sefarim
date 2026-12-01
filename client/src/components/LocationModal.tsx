import React, { useEffect, useMemo, useState, useRef } from "react";
import {
  X,
  MapPin,
  Layers,
  BookOpen,
  Pencil,
  Trash2,
  Save,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Library,
  Sparkles,
  Camera,
  RefreshCw,
  Image as ImageIcon,
  Check,
  Upload,
  Wand2,
  Send,
  EyeOff,
  Eye,
  AlertCircle,
  AlertTriangle,
  LayoutList,
  Copy,
} from "lucide-react";
import { SetPatternBuilderModal, type PatternTargetField } from "./SetPatternBuilderModal.tsx";
import { filterSharedSetTags, joinTagsDisplay, parseTagsSafe } from "../../../shared/torah/tags.ts";
import { SetDisplayLayoutModal } from "./BookDisplayLayoutEditor.tsx";
import type {
  BookRow,
  CabinetRow,
  MapEntrance,
  BookImageMeta,
  RoomDimensions,
  VolumeNotationRule,
  MissingVolumeSlotDto,
} from "../types.ts";
import { FORMAT_SIZE_OPTIONS, STATUS_LABELS } from "../types.ts";
import { LibraryMap2D } from "./LibraryMap2D.tsx";
import { AutocompleteInput } from "./AutocompleteInput.tsx";
import { AuthorsArrayInput } from "./AuthorsArrayInput.tsx";
import { TitlesArrayInput } from "./TitlesArrayInput.tsx";
import { BookAiCsvStatusBadge } from "./BookAiCsvStatusBadge.tsx";
import { CategoriesArrayInput } from "./CategoriesArrayInput.tsx";
import {
  groupSetBySubSeries,
  shouldSuppressSingleVolumeLabel,
  formatBookDisplayParts,
  findSetDisplayOverride,
  deriveTitleFromSetTemplate,
  detectBookCoverageTypoWarnings,
  resolveBookAuthors,
  normalizeAuthorsList,
  joinAuthorsDisplay,
  resolveBookTitles,
  normalizeTitlesList,
  joinTitlesDisplay,
  resolveBookCategories,
  normalizeCategoriesList,
  joinCategoriesDisplay,
  type BookDisplayLayoutConfig,
  type CoverageAnomalyWarning,
  type SetSubSeriesSection,
  type SetVolumeGroup,
} from "../lib/torahUtils.ts";
import { getAdminToken } from "../lib/adminSession.ts";

interface LocationModalProps {
  book: BookRow;
  cabinets: CabinetRow[];
  entrance?: MapEntrance;
  roomDimensions?: RoomDimensions;
  volumeNotationRules?: VolumeNotationRule[];
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  isAdmin?: boolean;
  initialEditMode?: boolean;
  initialCloneMode?: boolean;
  onBookUpdated?: () => Promise<void>;
  onSelectBarcode?: (barcode: string, editMode?: boolean) => void;
  onClose: () => void;
}

export const LocationModal: React.FC<LocationModalProps> = ({
  book,
  cabinets,
  entrance,
  roomDimensions,
  volumeNotationRules,
  bookDisplayLayout,
  isAdmin = false,
  initialEditMode = false,
  initialCloneMode = false,
  onBookUpdated,
  onSelectBarcode,
  onClose,
}) => {
  const [editing, setEditing] = useState(isAdmin && (initialEditMode || initialCloneMode));
  const [isCloneMode, setIsCloneMode] = useState(Boolean(isAdmin && initialCloneMode));
  const [clonePreviewBarcode, setClonePreviewBarcode] = useState<string | null>(null);
  const [loadingClonePreview, setLoadingClonePreview] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [titles, setTitles] = useState<string[]>(() => { const list = resolveBookTitles(book); return list.length > 0 ? list : [""]; });
  const primaryTitle = useMemo(() => normalizeTitlesList(titles)[0] || titles[0]?.trim() || "", [titles]);
  const setPrimaryTitleVal = (val: string) => setTitles((prev) => { const next = prev.length > 0 ? [...prev] : [""]; next[0] = val; return next; });
  const [setName, setSetName] = useState(book.set_name || "");
  const [subSeries, setSubSeries] = useState(book.sub_series || "");
  const [setGlobalNumber, setSetGlobalNumber] = useState(
    book.set_global_number != null ? String(book.set_global_number) : ""
  );
  const [coverageRange, setCoverageRange] = useState(book.coverage_range || "");
  const [authors, setAuthors] = useState<string[]>(() => { const list = resolveBookAuthors(book); return list.length > 0 ? list : [""]; });
  const [volume, setVolume] = useState(book.volume || "");
  const [publisher, setPublisher] = useState(book.publisher || "");
  const [pubYear, setPubYear] = useState(book.pub_year || "");
  const [edition, setEdition] = useState(book.edition || "");
  const [categories, setCategories] = useState<string[]>(() => { const list = resolveBookCategories(book); return list.length > 0 ? list : [""]; });
  const [tagsText, setTagsText] = useState((book.tagsList || []).join(", "));
  const [formatSize, setFormatSize] = useState(book.format_size || "");
  const [thicknessMm, setThicknessMm] = useState(book.thickness_mm != null ? String(book.thickness_mm) : "");
  const [pagesCount, setPagesCount] = useState(book.pages_count != null ? String(book.pages_count) : "");
  const [cabinetId, setCabinetId] = useState(book.cabinet_id ? String(book.cabinet_id) : "");
  const [shelfNumber, setShelfNumber] = useState(book.shelf_number ?? 1);
  const [status, setStatus] = useState<BookRow["status"]>(book.status);
  const [notes, setNotes] = useState(book.notes || "");
  const [setBooks, setSetBooks] = useState<BookRow[]>([]);
  const [missingSlots, setMissingSlots] = useState<MissingVolumeSlotDto[]>([]);
  const [ignoredAnomalyKeys, setIgnoredAnomalyKeys] = useState<Set<string>>(new Set());
  const [showIgnoredMissing, setShowIgnoredMissing] = useState(false);
  const [loadingSet, setLoadingSet] = useState(false);
  const [expandedVol, setExpandedVol] = useState<string | null>(null);
  const [sendingToQueue, setSendingToQueue] = useState(false);
  const [normalizingCoverage, setNormalizingCoverage] = useState(false);
  const [cleaningSingleVols, setCleaningSingleVols] = useState(false);
  const [includeLocationInSetPull, setIncludeLocationInSetPull] = useState(false);

  // 30-day saved images and AI Re-analysis
  const [savedImages, setSavedImages] = useState<BookImageMeta[]>([]);
  const [loadingImages, setLoadingImages] = useState(false);
  const [showAiReanalyze, setShowAiReanalyze] = useState(false);
  const [aiReanalyzing, setAiReanalyzing] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [saveExtraImages, setSaveExtraImages] = useState(true);
  const [extraFiles, setExtraFiles] = useState<Array<{ base64: string; mimeType: string; previewUrl: string }>>([]);
  const [proposedDiff, setProposedDiff] = useState<Array<{
    field: string;
    label: string;
    currentVal: string;
    proposedVal: string;
    proposedTitles?: string[];
    proposedAuthors?: string[];
    proposedCategories?: string[];
    selected: boolean;
  }> | null>(null);
  const [reanalyzeNotice, setReanalyzeNotice] = useState<string | null>(null);
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null);
  const extraFileInputRef = useRef<HTMLInputElement>(null);

  // Per-field set sync checkboxes & pattern builder (persisted across edits)
  const SYNC_STORAGE_KEY = "otzar_edit_set_sync_fields_v1";
  const ALLOWED_SYNC_KEYS = [
    "sub_series", "coverage_range", "author", "category", "publisher",
    "edition", "pub_year", "format_size", "thickness_mm", "pages_count",
    "tags", "location", "status", "notes",
  ] as const;
  const sanitizeSyncFields = (input: unknown): Record<string, boolean> => {
    const out: Record<string, boolean> = {};
    if (!input || typeof input !== "object") return out;
    const src = input as Record<string, unknown>;
    for (const key of ALLOWED_SYNC_KEYS) {
      if (src[key] === true) out[key] = true;
      else if (src[key] === false) out[key] = false;
    }
    return out;
  };
  const [syncFields, setSyncFields] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(SYNC_STORAGE_KEY);
      if (raw) {
        return sanitizeSyncFields(JSON.parse(raw));
      }
    } catch {}
    return {};
  });
  const [setSyncCount, setSetSyncCount] = useState<{ booksCount: number; queueCount: number } | null>(null);
  const [showPatternBuilder, setShowPatternBuilder] = useState(false);
  const [showDisplayLayoutModal, setShowDisplayLayoutModal] = useState(false);
  const [patternBuilderField, setPatternBuilderField] = useState<PatternTargetField>("title");
  const [assigningSetLoc, setAssigningSetLoc] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(sanitizeSyncFields(syncFields)));
    } catch {}
  }, [syncFields]);

  const loadSavedImages = async (barcode: string) => {
    try {
      setLoadingImages(true);
      const res = await fetch(`/api/books/${encodeURIComponent(barcode)}/images`);
      if (res.ok) {
        const data = await res.json();
        setSavedImages(Array.isArray(data.images) ? data.images : []);
      } else {
        setSavedImages([]);
      }
    } catch {
      setSavedImages([]);
    } finally {
      setLoadingImages(false);
    }
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SYNC_STORAGE_KEY);
      if (raw) {
        setSyncFields(sanitizeSyncFields(JSON.parse(raw)));
      }
    } catch {}
    const initTitles = resolveBookTitles(book); setTitles(initTitles.length > 0 ? initTitles : [""]);
    setSetName(book.set_name || "");
    setSubSeries(book.sub_series || "");
    setSetGlobalNumber(book.set_global_number != null ? String(book.set_global_number) : "");
    setCoverageRange(book.coverage_range || "");
    const initAuthors = resolveBookAuthors(book); setAuthors(initAuthors.length > 0 ? initAuthors : [""]);
    setVolume(book.volume || "");
    setPublisher(book.publisher || "");
    setPubYear(book.pub_year || "");
    setEdition(book.edition || "");
    const initCats = resolveBookCategories(book); setCategories(initCats.length > 0 ? initCats : [""]);
    setTagsText((book.tagsList || []).join(", "));
    setFormatSize(book.format_size || "");
    setThicknessMm(book.thickness_mm != null ? String(book.thickness_mm) : "");
    setPagesCount(book.pages_count != null ? String(book.pages_count) : "");
    setCabinetId(book.cabinet_id ? String(book.cabinet_id) : "");
    setShelfNumber(book.shelf_number ?? 1);
    setStatus(initialCloneMode && book.status === "borrowed" ? "available" : book.status);
    setNotes(book.notes || "");
    setIsCloneMode(Boolean(isAdmin && initialCloneMode));
    setEditing(isAdmin && (initialEditMode || initialCloneMode));
    setConfirmDelete(false);
    setErrMsg(null);
    setSavedNotice(null);
    if (isAdmin && initialCloneMode) {
      void fetchClonePreviewBarcode();
    } else {
      setClonePreviewBarcode(null);
    }
    setExpandedVol((book.volume || "").trim() || null);
    setShowAiReanalyze(false);
    setProposedDiff(null);
    setReanalyzeNotice(null);
    setReanalyzeError(null);
    setExtraFiles([]);
    setAiPrompt("");
    setShowPatternBuilder(false);
    void loadSavedImages(book.barcode);
  }, [book.barcode, initialEditMode]);

  useEffect(() => {
    const sName = (editing ? setName : book.set_name || "").trim();
    if (!sName) {
      setSetBooks([]);
      setMissingSlots([]);
      setIgnoredAnomalyKeys(new Set());
      return;
    }
    let cancelled = false;
    const delay = editing && sName !== (book.set_name || "").trim() ? 260 : 0;
    const timer = setTimeout(() => {
      setLoadingSet(true);
      fetch("/api/books/set-query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setName: sName }),
      })
        .then((r) => (r.ok ? r.json() : { books: [], missingSlots: [], ignoredKeys: [] }))
        .then((d) => {
          if (!cancelled) {
            setSetBooks(Array.isArray(d?.books) ? d.books : []);
            setMissingSlots(Array.isArray(d?.missingSlots) ? d.missingSlots : []);
            setIgnoredAnomalyKeys(
              new Set(Array.isArray(d?.ignoredKeys) ? d.ignoredKeys.map((k: unknown) => String(k || "")) : [])
            );
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSetBooks([]);
            setMissingSlots([]);
            setIgnoredAnomalyKeys(new Set());
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingSet(false);
        });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [book.set_name, book.barcode, editing, setName]);

  // Block Escape closing while editing; keep Escape active in view-only mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editing || showPatternBuilder) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editing, showPatternBuilder, onClose]);

  const coverageTypoWarnings: CoverageAnomalyWarning[] = useMemo(() => {
    if (!editing) return [];
    const parsedGn = setGlobalNumber.trim() ? Number(setGlobalNumber) : null;
    return detectBookCoverageTypoWarnings(
      {
        barcode: book.barcode,
        title: primaryTitle || book.title,
        set_name: setName.trim(),
        sub_series: subSeries.trim(),
        volume: volume.trim(),
        coverage_range: coverageRange.trim(),
        set_global_number: parsedGn != null && Number.isFinite(parsedGn) ? parsedGn : null,
      },
      setBooks,
      ignoredAnomalyKeys
    );
  }, [editing, book.barcode, book.title, primaryTitle, setName, subSeries, volume, coverageRange, setGlobalNumber, setBooks, ignoredAnomalyKeys]);

  const handleIgnoreCoverageAnomaly = async (key: string) => {
    if (!key) return;
    try {
      const res = await fetch("/api/books/ignore-missing-volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, ignore: true }),
      });
      if (res.ok) {
        setIgnoredAnomalyKeys((prev) => {
          const next = new Set(prev);
          next.add(key);
          return next;
        });
        if (onBookUpdated) await onBookUpdated();
      }
    } catch {}
  };

  const fetchClonePreviewBarcode = async () => {
    setLoadingClonePreview(true);
    try {
      const res = await fetch("/api/settings/preview-next-barcode");
      if (res.ok) {
        const data = await res.json();
        setClonePreviewBarcode(data.nextBarcode || null);
      }
    } catch {
      setClonePreviewBarcode(null);
    } finally {
      setLoadingClonePreview(false);
    }
  };

  const enterCloneMode = () => {
    const initTitles = resolveBookTitles(book); setTitles(initTitles.length > 0 ? initTitles : [""]);
    setSetName(book.set_name || "");
    setSubSeries(book.sub_series || "");
    setSetGlobalNumber(book.set_global_number != null ? String(book.set_global_number) : "");
    setCoverageRange(book.coverage_range || "");
    const initAuthors = resolveBookAuthors(book); setAuthors(initAuthors.length > 0 ? initAuthors : [""]);
    setVolume(book.volume || "");
    setPublisher(book.publisher || "");
    setPubYear(book.pub_year || "");
    setEdition(book.edition || "");
    const initCats = resolveBookCategories(book); setCategories(initCats.length > 0 ? initCats : [""]);
    setTagsText((book.tagsList || []).join(", "));
    setFormatSize(book.format_size || "");
    setThicknessMm(book.thickness_mm != null ? String(book.thickness_mm) : "");
    setPagesCount(book.pages_count != null ? String(book.pages_count) : "");
    setCabinetId(book.cabinet_id ? String(book.cabinet_id) : "");
    setShelfNumber(book.shelf_number ?? 1);
    setStatus(book.status === "borrowed" ? "available" : book.status);
    setNotes(book.notes || "");
    setIsCloneMode(true);
    setEditing(true);
    setConfirmDelete(false);
    setErrMsg(null);
    setSavedNotice(null);
    setShowAiReanalyze(false);
    void fetchClonePreviewBarcode();
  };

  // Auto-pull set details in LocationModal edit mode
  const handlePullSetDetailsInEdit = async (targetSetName: string, overwrite = false) => {
    const q = targetSetName.trim();
    if (!q) return;
    try {
      const res = await fetch("/api/books/set-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setName: q }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.found && data.details) {
        const d = data.details;
        { const pulledAuthors = Array.isArray(d.authors) && d.authors.length > 0 ? normalizeAuthorsList(d.authors) : (d.author ? [String(d.author)] : []); if (pulledAuthors.length > 0) setAuthors((p) => (overwrite || normalizeAuthorsList(p).length === 0 ? pulledAuthors : p)); }
        if (d.publisher) setPublisher((p) => (overwrite || !p.trim() ? d.publisher : p));
        if (d.pub_year) setPubYear((p) => (overwrite || !p.trim() ? d.pub_year : p));
        if (d.edition) setEdition((p) => (overwrite || !p.trim() ? d.edition : p));
        { const pulledCats = Array.isArray(d.categories) && d.categories.length > 0 ? normalizeCategoriesList(d.categories) : (d.category ? [String(d.category)] : []); if (pulledCats.length > 0) setCategories((p) => { const cur = normalizeCategoriesList(p); return overwrite || cur.length === 0 || (cur.length === 1 && cur[0] === "ספרים") ? pulledCats : p; }); }
        if (d.format_size) setFormatSize((p) => (overwrite || !p.trim() ? d.format_size : p));
        if (d.status && status !== "borrowed") {
          setStatus(d.status === "reference_only" ? "reference_only" : "available");
        }
        if (includeLocationInSetPull) {
          if (d.cabinet_id) setCabinetId(String(d.cabinet_id));
          if (d.shelf_number) setShelfNumber(Number(d.shelf_number));
        }
        if (Array.isArray(d.tags) && d.tags.length > 0) {
          const sharedPulled = filterSharedSetTags(d.tags, { setName: d.set_name || q, targetSubSeries: subSeries });
          if (sharedPulled.length > 0) {
            setTagsText((prev) => joinTagsDisplay([...sharedPulled, ...parseTagsSafe(prev)]));
          }
        }
        const derived = deriveTitleFromSetTemplate({
          setName: q,
          subSeries,
          volume,
          coverageRange,
          sampleBooks: d.sampleBooks,
        });
        if (derived) setPrimaryTitleVal(derived);
        setSavedNotice(
          `פרטי הסט "${q}" והכותרת עודכנו בהצלחה${includeLocationInSetPull ? " (כולל מיקום)" : " (מיקום לא שונה)"}`
        );
      }
    } catch {}
  };

  useEffect(() => {
    if (!editing || !setName.trim()) {
      setSetSyncCount(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch("/api/books/set-sync-count", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setName: setName.trim(), excludeBarcode: book.barcode }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!cancelled && d) setSetSyncCount({ booksCount: Number(d.booksCount || 0), queueCount: Number(d.queueCount || 0) });
        })
        .catch(() => {});
    }, 240);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [editing, setName, book.barcode]);

  const renderSetSyncCheckbox = (fieldKey: string) => {
    if (!setName.trim()) return null;
    return (
      <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--otzar-accent)] cursor-pointer select-none">
        <input
          type="checkbox"
          checked={Boolean(syncFields[fieldKey])}
          onChange={(e) => {
            const checked = e.target.checked;
            setSyncFields((p) => {
              const next = { ...p, [fieldKey]: checked };
              try {
                localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(sanitizeSyncFields(next)));
              } catch {}
              return next;
            });
          }}
          className="rounded accent-[var(--otzar-accent)]"
        />
        <span>לכל הסט</span>
      </label>
    );
  };

  useEffect(() => {
    if (!editing) return;
    const q = setName.trim();
    if (!q || q === (book.set_name || "").trim()) return;
    const t = setTimeout(() => {
      void handlePullSetDetailsInEdit(q, false);
    }, 350);
    return () => clearTimeout(t);
  }, [setName, editing]);

  const reloadSetBooks = async () => {
    const sName = (book.set_name || "").trim();
    if (!sName) return;
    try {
      const r = await fetch("/api/books/set-query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setName: sName }),
      });
      if (r.ok) {
        const d = await r.json();
        setSetBooks(Array.isArray(d?.books) ? d.books : []);
        setMissingSlots(Array.isArray(d?.missingSlots) ? d.missingSlots : []);
      }
    } catch {}
  };

  const handleToggleIgnoreMissing = async (slot: MissingVolumeSlotDto, ignore: boolean) => {
    try {
      const res = await fetch("/api/books/ignore-missing-volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: slot.key, ignore }),
      });
      if (res.ok) {
        await reloadSetBooks();
      }
    } catch {}
  };

  const handleNormalizeSetCoverage = async () => {
    const sName = (book.set_name || "").trim();
    if (!sName) return;
    setNormalizingCoverage(true);
    setErrMsg(null);
    try {
      const res = await fetch("/api/books/normalize-set-coverage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setName: sName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה באחדות טווחי הסימנים/דפים");
      setSavedNotice(
        data.updatedCount > 0
          ? `פורמט הסימנים/דפים אוחד בהצלחה ב-${data.updatedCount} ספרים בסט`
          : "כל הטווחים בסט כבר בפורמט אחיד"
      );
      await reloadSetBooks();
      if (onBookUpdated) await onBookUpdated();
    } catch (err: any) {
      setErrMsg(err?.message || "שגיאה באחדות פורמט");
    } finally {
      setNormalizingCoverage(false);
    }
  };

  const handleCleanSingleVolumes = async () => {
    const sName = (book.set_name || "").trim();
    if (!sName) return;
    setCleaningSingleVols(true);
    setErrMsg(null);
    try {
      const res = await fetch("/api/books/clean-set-single-volumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setName: sName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בניקוי תוויות כרך");
      setSavedNotice(
        data.updatedCount > 0
          ? `נוקו ${data.updatedCount} תוויות כרך מיותרות מיחידות בודדות ללא טווח דפים`
          : "אין תוויות כרך מיותרות לניקוי בסט זה"
      );
      await reloadSetBooks();
      if (onBookUpdated) await onBookUpdated();
    } catch (err: any) {
      setErrMsg(err?.message || "שגיאה בניקוי תוויות כרך");
    } finally {
      setCleaningSingleVols(false);
    }
  };

  const handleAssignUnassignedSetLocation = async (targetCabId: number, targetShelf: number) => {
    const sName = (book.set_name || "").trim();
    if (!sName || !targetCabId) return;
    setAssigningSetLoc(true);
    setErrMsg(null);
    try {
      const res = await fetch("/api/books/assign-set-unassigned-location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setName: sName,
          cabinet_id: targetCabId,
          shelf_number: targetShelf,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בשיוך המיקום לשאר כרכי הסט");
      setSavedNotice(`המיקום שויך בהצלחה ל-${data.updatedBooks || 0} כרכים לא משויכים בסט`);
      await reloadSetBooks();
      if (onBookUpdated) await onBookUpdated();
    } catch (err: any) {
      setErrMsg(err?.message || "שגיאה בשיוך המיקום");
    } finally {
      setAssigningSetLoc(false);
    }
  };

  const activeCabId = editing ? (cabinetId ? Number(cabinetId) : null) : book.cabinet_id;
  const cabinet = cabinets.find((c) => c.id === activeCabId) || null;
  const totalShelves = cabinet?.shelves_count || book.cabinet_shelves_count || 5;
  const shelves = Array.from({ length: totalShelves }, (_, i) => i + 1);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitles = normalizeTitlesList(titles);
    if (cleanTitles.length === 0) {
      setErrMsg("יש להזין שם ספר");
      return;
    }
    const cleanCategories = normalizeCategoriesList(categories);
    setSaving(true);
    setErrMsg(null);
    setSavedNotice(null);
    try {
      const payload = {
        title: cleanTitles[0],
        titles: cleanTitles,
        set_name: setName.trim(),
        sub_series: subSeries.trim() || null,
        set_global_number: setGlobalNumber.trim() ? Number(setGlobalNumber) : null,
        coverage_range: coverageRange.trim() || null,
        authors: normalizeAuthorsList(authors),
        author: joinAuthorsDisplay(authors),
        volume: volume.trim(),
        publisher: publisher.trim(),
        pub_year: pubYear.trim(),
        edition: edition.trim(),
        category: cleanCategories[0] || "",
        categories: cleanCategories,
        tags: parseTagsSafe(tagsText),
        format_size: formatSize.trim(),
        thickness_mm: thicknessMm.trim() ? Number(thicknessMm) : null,
        pages_count: pagesCount.trim() ? Number(pagesCount) : null,
        cabinet_id: cabinetId ? Number(cabinetId) : null,
        shelf_number: shelfNumber,
        status: isCloneMode && status === "borrowed" ? "available" : status,
        notes: notes.trim(),
      };

      const res = isCloneMode
        ? await fetch("/api/books", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...payload, copiesCount: 1 }),
          })
        : await fetch("/api/books/" + encodeURIComponent(book.barcode), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (isCloneMode ? "שגיאה בשמירת הספר המשוכפל" : "שגיאה בעדכון הספר"));

      const targetExcludeBarcode = isCloneMode
        ? (Array.isArray(data.barcodes) ? String(data.barcodes[0] || "") : "")
        : book.barcode;

      let syncSummaryNote = "";
      const checkedKeys = Object.entries(syncFields).filter(([, v]) => Boolean(v)).map(([k]) => k);
      if (setName.trim() && checkedKeys.length > 0) {
        const syncPayloadFields: Record<string, any> = {};
        if (syncFields.sub_series) syncPayloadFields.sub_series = subSeries.trim();
        if (syncFields.coverage_range) syncPayloadFields.coverage_range = coverageRange.trim();
        if (syncFields.author) { syncPayloadFields.authors = normalizeAuthorsList(authors); syncPayloadFields.author = joinAuthorsDisplay(authors); }
        if (syncFields.category) { syncPayloadFields.categories = cleanCategories; syncPayloadFields.category = cleanCategories[0] || ""; }
        if (syncFields.publisher) syncPayloadFields.publisher = publisher.trim();
        if (syncFields.edition) syncPayloadFields.edition = edition.trim();
        if (syncFields.pub_year) syncPayloadFields.pub_year = pubYear.trim();
        if (syncFields.format_size) syncPayloadFields.format_size = formatSize.trim();
        if (syncFields.thickness_mm) syncPayloadFields.thickness_mm = thicknessMm.trim() ? Number(thicknessMm) : null;
        if (syncFields.pages_count) syncPayloadFields.pages_count = pagesCount.trim() ? Number(pagesCount) : null;
        if (syncFields.notes) syncPayloadFields.notes = notes.trim();
        if (syncFields.status) syncPayloadFields.status = isCloneMode && status === "borrowed" ? "available" : status;
        if (syncFields.tags) {
          syncPayloadFields.tags = filterSharedSetTags(tagsText, { setName: setName.trim(), allSubSeriesInSet: subSeries.trim() ? [subSeries.trim()] : [] });
        }
        if (syncFields.location) {
          syncPayloadFields.cabinet_id = cabinetId ? Number(cabinetId) : null;
          syncPayloadFields.shelf_number = shelfNumber;
        }
        const sRes = await fetch("/api/books/sync-set-fields", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            setName: setName.trim(),
            excludeBarcode: targetExcludeBarcode,
            fields: syncPayloadFields,
          }),
        });
        if (sRes.ok) {
          const sData = await sRes.json();
          if (sData.updatedBooks || sData.updatedQueue) {
            syncSummaryNote = ` · סונכרן ל-${sData.updatedBooks} ספרים במאגר ו-${sData.updatedQueue} פריטים בתור`;
          }
        }
      }

      const wasClone = isCloneMode;
      const createdBarcode = Array.isArray(data.barcodes) ? String(data.barcodes[0] || "") : "";
      setIsCloneMode(false);
      setClonePreviewBarcode(null);
      setEditing(false);
      if (onBookUpdated) await onBookUpdated();
      if (wasClone && createdBarcode && onSelectBarcode) {
        onSelectBarcode(createdBarcode, false);
        setSavedNotice(`הספר שוכפל בהצלחה כספר חדש #${createdBarcode} ונשלח לתור המדבקות${syncSummaryNote}`);
      } else if (wasClone) {
        setSavedNotice(`הספר שוכפל בהצלחה ${createdBarcode ? `(#${createdBarcode})` : ""}${syncSummaryNote}`);
      } else {
        setSavedNotice(`פרטי הספר עודכנו בהצלחה${syncSummaryNote}`);
      }
    } catch (err: any) {
      setErrMsg(err?.message || "שגיאה בשמירה");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    setErrMsg(null);
    try {
      const res = await fetch("/api/books/" + encodeURIComponent(book.barcode), {
        method: "DELETE",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "לא ניתן למחוק ספר זה");
      }
      if (onBookUpdated) await onBookUpdated();
      onClose();
    } catch (err: any) {
      setErrMsg(err?.message || "שגיאה במחיקה");
      setSaving(false);
    }
  };

  const handleExtraFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    for (const f of files) {
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result || "");
        const base64 = url.split(",")[1] || "";
        setExtraFiles((prev) => [
          ...prev,
          { base64, mimeType: f.type || "image/jpeg", previewUrl: url },
        ]);
      };
      reader.readAsDataURL(f);
    }
  };

  const handleSendToQueue = async () => {
    try {
      setSendingToQueue(true);
      setReanalyzeError(null);
      setReanalyzeNotice(null);
      const res = await fetch(`/api/books/${encodeURIComponent(book.barcode)}/send-to-queue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customPrompt: aiPrompt.trim(),
          extraImages: extraFiles.map((f) => ({
            imageBase64: f.base64,
            mimeType: f.mimeType,
          })),
          autoProcess: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בשליחה לתור ה-AI");
      setReanalyzeNotice("הספר נשלח לתור קטלוג ה-AI לעיבוד ואישור מחדש (הברקוד, היסטוריית ההשאלות ומצב המדבקה נשמרים).");
      if (onBookUpdated) await onBookUpdated();
    } catch (err: any) {
      setReanalyzeError(err?.message || "שגיאה בשליחה לתור ה-AI");
    } finally {
      setSendingToQueue(false);
    }
  };

  const handleAiReanalyze = async () => {
    try {
      setAiReanalyzing(true);
      setReanalyzeError(null);
      setReanalyzeNotice(null);
      setProposedDiff(null);

      const payload = {
        customPrompt: aiPrompt.trim(),
        extraImages: extraFiles.map((f) => ({
          imageBase64: f.base64,
          mimeType: f.mimeType,
        })),
        saveExtraImages,
      };

      const res = await fetch(`/api/books/${encodeURIComponent(book.barcode)}/ai-reanalyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בפענוח חוזר ע״י בינה");

      const prop = data.proposed || {};
      const propTitlesList = Array.isArray(prop.titles) && prop.titles.length > 0 ? normalizeTitlesList(prop.titles) : (prop.title ? [String(prop.title)] : []);
      const propAuthorsList = Array.isArray(prop.authors) && prop.authors.length > 0 ? normalizeAuthorsList(prop.authors) : (prop.author ? [String(prop.author)] : []);
      const propCategoriesList = Array.isArray(prop.categories) && prop.categories.length > 0 ? normalizeCategoriesList(prop.categories) : (prop.category ? [String(prop.category)] : []);
      const fieldsToCheck: Array<{ field: string; label: string; cur: any; propVal: any; propTitles?: string[]; propAuthors?: string[]; propCategories?: string[] }> = [
        { field: "title", label: "שם הספר", cur: joinTitlesDisplay(titles), propVal: joinTitlesDisplay(propTitlesList, prop.title), propTitles: propTitlesList },
        { field: "set_name", label: "שם הסט / סדרה", cur: setName, propVal: prop.set_name },
        { field: "sub_series", label: "תת-סדרה / מסכת", cur: subSeries, propVal: prop.sub_series },
        { field: "volume", label: "כרך / חלק", cur: volume, propVal: prop.volume },
        {
          field: "set_global_number",
          label: "מספר כרך כללי בסט",
          cur: setGlobalNumber,
          propVal: prop.set_global_number != null ? String(prop.set_global_number) : "",
        },
        { field: "coverage_range", label: "טווח סימנים / דפים", cur: coverageRange, propVal: prop.coverage_range },
        { field: "author", label: "מחבר", cur: joinAuthorsDisplay(authors), propVal: joinAuthorsDisplay(propAuthorsList, prop.author), propAuthors: propAuthorsList },
        { field: "publisher", label: "הוצאה לאור", cur: publisher, propVal: prop.publisher },
        { field: "pub_year", label: "שנת הוצאה", cur: pubYear, propVal: prop.pub_year },
        { field: "edition", label: "מהדורה", cur: edition, propVal: prop.edition },
        { field: "category", label: "קטגוריה", cur: joinCategoriesDisplay(categories), propVal: joinCategoriesDisplay(propCategoriesList, prop.category), propCategories: propCategoriesList },
        { field: "format_size", label: "פורמט", cur: formatSize, propVal: prop.format_size },
        {
          field: "tags",
          label: "תגיות",
          cur: tagsText,
          propVal: Array.isArray(prop.tags) ? prop.tags.join(", ") : prop.tags,
        },
        { field: "notes", label: "הערות", cur: notes, propVal: prop.notes },
      ];

      const diffs = fieldsToCheck
        .filter((f) => {
          const c = String(f.cur || "").trim();
          const p = String(f.propVal || "").trim();
          return p && p !== c;
        })
        .map((f) => ({
          field: f.field,
          label: f.label,
          currentVal: String(f.cur || "").trim(),
          proposedVal: String(f.propVal || "").trim(),
          proposedTitles: f.propTitles,
          proposedAuthors: f.propAuthors,
          proposedCategories: f.propCategories,
          selected: true,
        }));

      if (diffs.length === 0) {
        setReanalyzeNotice("הבינה פענחה מחדש את התמונות — לא נמצאו שדות שונים מהערכים הנוכחיים.");
      } else {
        setProposedDiff(diffs);
        setReanalyzeNotice(`הבינה זיהתה ${diffs.length} הצעות עדכון. סמן את השינויים הרצויים ולחץ על 'החל שינויים'.`);
      }

      if (extraFiles.length > 0 && saveExtraImages) {
        await loadSavedImages(book.barcode);
      }
    } catch (err: any) {
      setReanalyzeError(err?.message || "שגיאה בפענוח חוזר");
    } finally {
      setAiReanalyzing(false);
    }
  };

  const applyProposedDiff = () => {
    if (!proposedDiff) return;
    for (const d of proposedDiff) {
      if (!d.selected) continue;
      switch (d.field) {
        case "title":
          setTitles(d.proposedTitles && d.proposedTitles.length > 0 ? d.proposedTitles : (d.proposedVal ? [d.proposedVal] : [""]));
          break;
        case "set_name":
          setSetName(d.proposedVal);
          break;
        case "sub_series":
          setSubSeries(d.proposedVal);
          break;
        case "volume":
          setVolume(d.proposedVal);
          break;
        case "set_global_number":
          setSetGlobalNumber(d.proposedVal);
          break;
        case "coverage_range":
          setCoverageRange(d.proposedVal);
          break;
        case "author":
          setAuthors(d.proposedAuthors && d.proposedAuthors.length > 0 ? d.proposedAuthors : (d.proposedVal ? [d.proposedVal] : [""]));
          break;
        case "publisher":
          setPublisher(d.proposedVal);
          break;
        case "pub_year":
          setPubYear(d.proposedVal);
          break;
        case "edition":
          setEdition(d.proposedVal);
          break;
        case "category":
          setCategories(d.proposedCategories && d.proposedCategories.length > 0 ? d.proposedCategories : (d.proposedVal ? [d.proposedVal] : [""]));
          break;
        case "format_size":
          setFormatSize(d.proposedVal);
          break;
        case "tags":
          setTagsText(d.proposedVal);
          break;
        case "notes":
          setNotes(d.proposedVal);
          break;
      }
    }
    setEditing(true);
    setShowAiReanalyze(false);
    setProposedDiff(null);
    setSavedNotice("הצעות הבינה הוחלו על טופס העריכה. לחץ 'שמור שינויים' כדי לשמור במאגר.");
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        aria-label="סגור"
        tabIndex={-1}
        onClick={() => {
          if (!editing) onClose();
        }}
        className="fixed inset-0 cursor-default bg-transparent"
      />
      <div className="relative z-10 w-full max-w-4xl rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] overflow-hidden max-h-[92vh] flex flex-col">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[var(--otzar-border-muted)] flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--otzar-text-muted)]">
              <span className="font-mono tabular-nums font-semibold text-[var(--otzar-accent)]">
                {isCloneMode ? `שכפול מ-#${book.barcode}` : `#${book.barcode}`}
              </span>
              <span aria-hidden="true">·</span>
              <span>{joinCategoriesDisplay(resolveBookCategories(book), book.category) || "כללי"}</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  book.status === "available"
                    ? "text-emerald-700 dark:text-emerald-400 font-semibold"
                    : book.status === "reference_only"
                    ? "text-amber-700 dark:text-amber-400 font-semibold"
                    : "text-red-700 dark:text-red-400 font-semibold"
                }
              >
                {STATUS_LABELS[book.status] || book.status}
              </span>
              {book.format_size ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>פורמט: {book.format_size}</span>
                </>
              ) : null}
              {book.thickness_mm != null && book.thickness_mm > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">עובי: {book.thickness_mm} מ״מ</span>
                </>
              ) : null}
              {book.pages_count != null && book.pages_count > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{book.pages_count} עמ׳</span>
                </>
              ) : null}
              {!isCloneMode && (
                <BookAiCsvStatusBadge
                  book={book}
                  isAdmin={isAdmin}
                  onStatusUpdated={onBookUpdated}
                />
              )}
            </div>
            {(() => {
              const headerDisplay = formatBookDisplayParts(book, setBooks, bookDisplayLayout, { mode: "desktop" });
              return (
                <>
                  <h2 className="text-xl font-bold flex flex-wrap items-baseline gap-x-1.5">
                    <span>{book.title}</span>
                    {resolveBookTitles(book).length > 1 && (
                      <span className="text-base font-medium text-[var(--otzar-text-muted)]">
                        · {resolveBookTitles(book).slice(1).join(" · ")}
                      </span>
                    )}
                    {headerDisplay.headerParts.length > 0 ? (
                      <span className="text-[var(--otzar-text-muted)] font-normal">
                        {headerDisplay.isCustomRule ? `· ${headerDisplay.headerParts.join(" · ")}` : `— ${headerDisplay.headerParts.join(" · ")}`}
                      </span>
                    ) : null}
                  </h2>
                  {headerDisplay.isCustomRule ? (
                    <p className="text-sm text-[var(--otzar-text-muted)]">
                      {[
                        ...headerDisplay.subtitleParts,
                        (() => { const va = resolveBookAuthors(book); return va.length >= 2 ? `מחברים (${va.length}): ${va.join(", ")}` : va.length === 1 ? `מאת: ${va[0]}` : "מחבר לא צוין"; })(),
                        book.publisher ? `הוצאה: ${book.publisher}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : (
                    <p className="text-sm text-[var(--otzar-text-muted)]">
                      {book.set_name ? `סט: ${book.set_name} · ` : ""}
                      {book.sub_series ? `תת-סדרה: ${book.sub_series} · ` : ""}
                      {book.coverage_range ? `כיסוי: ${book.coverage_range} · ` : ""}
                      {book.set_global_number != null ? `כרך כללי: #${book.set_global_number} · ` : ""}
                      {(() => { const va = resolveBookAuthors(book); return va.length >= 2 ? `מחברים (${va.length}): ${va.join(", ")}` : va.length === 1 ? `מאת: ${va[0]}` : "מחבר לא צוין"; })()}
                      {book.publisher ? ` · הוצאה: ${book.publisher}` : ""}
                      {book.edition ? ` · מהדורה: ${book.edition}` : ""}
                      {book.pub_year ? ` · שנת הוצאה: ${book.pub_year}` : ""}
                    </p>
                  )}
                </>
              );
            })()}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && (
              <>
                {!isCloneMode && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowAiReanalyze((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                        showAiReanalyze
                          ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                          : "border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)]"
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                      <span>ערוך מחדש ע״י בינה</span>
                    </button>
                    <button
                      type="button"
                      onClick={enterCloneMode}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                      title="שכפל ספר זה לטיוטת ספר חדש עם הקצאת ברקוד בטוחה בשמירה"
                    >
                      <Copy className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                      <span>שכפל ספר</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (isCloneMode) {
                      setIsCloneMode(false);
                      setClonePreviewBarcode(null);
                      setEditing(false);
                    } else {
                      setEditing((v) => !v);
                    }
                    setConfirmDelete(false);
                    setErrMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    editing
                      ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                      : "border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)]"
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {isCloneMode ? "בטל שכפול" : editing ? "חזור לתצוגה" : "ערוך ספר"}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] cursor-pointer"
              aria-label="סגור חלון"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {savedNotice && (
            <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}
          {errMsg && (
            <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm">{errMsg}</div>
          )}

          {/* AI RE-ANALYZE PANEL */}
          {showAiReanalyze && (
            <div className="p-4 rounded-xl border-2 border-[var(--otzar-accent)]/30 bg-[var(--otzar-surface)] space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <Sparkles className="w-4 h-4 text-[var(--otzar-accent)]" />
                  <span>עריכה מחדש ע״י בינה (AI Re-analyze)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAiReanalyze(false)}
                  className="text-xs text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                >
                  סגור פאנל
                </button>
              </div>

              {/* 30-day Saved Images Strip */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold flex items-center justify-between text-[var(--otzar-text-muted)]">
                  <span>תמונות שמורות במחשב (נשמרות אוטומטית ל-30 יום לצורך פענוח חוזר):</span>
                  <span className="tabular-nums">
                    {loadingImages ? "טוען..." : `${savedImages.length} תמונות זמינות`}
                  </span>
                </div>
                {savedImages.length > 0 ? (
                  <div className="flex items-center gap-2 overflow-x-auto py-1">
                    {savedImages.map((img) => (
                      <div
                        key={img.id}
                        className="relative group rounded-lg border border-[var(--otzar-border)] overflow-hidden bg-black/5 shrink-0"
                      >
                        <img
                          src={`/api/books/${encodeURIComponent(book.barcode)}/images/${img.id}?adminToken=${encodeURIComponent(getAdminToken())}`}
                          alt="צילום ספר שמור"
                          className="w-16 h-20 object-cover"
                        />
                        <div className="absolute inset-x-0 bottom-0 bg-black/70 text-white text-[9px] p-0.5 text-center tabular-nums">
                          נשארו {img.days_remaining} יום
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-[var(--otzar-text-muted)] italic">
                    לא נשמרו צילומים עבור ספר זה (הספר נוסף ידנית או שחלפו 30 יום מיום הפענוח). ניתן להעלות צילומים חדשים להלן.
                  </div>
                )}
              </div>

              {/* Upload Extra / Alternative Images */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[var(--otzar-text-muted)]">
                  העלאת צילומים נוספים (דפי שער, שדרה, דף תוכן או כריכה חלופית):
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    ref={extraFileInputRef}
                    multiple
                    accept="image/*"
                    onChange={(e) => handleExtraFilesSelected(e.target.files)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => extraFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] text-xs font-medium cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                    בחר קבצי תמונה נוספים
                  </button>
                  {extraFiles.length > 0 && (
                    <span className="text-xs text-[var(--otzar-accent)] font-semibold tabular-nums">
                      {extraFiles.length} תמונות חדשות צורפו
                    </span>
                  )}
                  {extraFiles.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setExtraFiles([])}
                      className="text-xs text-red-600 hover:underline cursor-pointer"
                    >
                      נקה תמונות חדשות
                    </button>
                  )}
                </div>
                {extraFiles.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto py-1">
                    {extraFiles.map((f, i) => (
                      <img
                        key={i}
                        src={f.previewUrl}
                        alt="תמונה חדשה"
                        className="w-14 h-18 object-cover rounded border border-[var(--otzar-border)]"
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Custom Prompt & Options */}
              <div className="space-y-2">
                <label htmlFor="loc-ai-custom-hint" className="block text-xs font-semibold">
                  הוראות מותאמות אישית לבינה (למשל: &quot;שים לב שזה כרך ב ולא א&quot;, &quot;זהה את טווח הסימנים המדויק&quot;, &quot;שם המחבר הנכון הוא...&quot;):
                </label>
                <input
                  id="loc-ai-custom-hint"
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="הוראות מיוחדות ל-Gemini (אופציונלי)..."
                  className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"
                />
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveExtraImages}
                      onChange={(e) => setSaveExtraImages(e.target.checked)}
                      className="accent-[var(--otzar-accent)]"
                    />
                    <span>שמור תמונות חדשות אלו מקומית ל-30 יום לצורך עריכות עתידיות</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={sendingToQueue || aiReanalyzing}
                      onClick={handleSendToQueue}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold border border-[var(--otzar-accent)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-50"
                      title="שולח את הספר לעיבוד ואישור חוזר בלשונית קטלוג AI תוך שמירת הברקוד ומצב המדבקה"
                    >
                      {sendingToQueue ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>שולח לתור...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-3.5 h-3.5" />
                          <span>שלח לתור ה-AI מחדש</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={aiReanalyzing || sendingToQueue || (savedImages.length === 0 && extraFiles.length === 0 && !aiPrompt.trim())}
                      onClick={handleAiReanalyze}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
                    >
                      {aiReanalyzing ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>מפענח מחדש ע״י Gemini...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>בצע פענוח חוזר עכשיו</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {reanalyzeNotice && (
                <div className="p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs">
                  {reanalyzeNotice}
                </div>
              )}
              {reanalyzeError && (
                <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-xs">
                  {reanalyzeError}
                </div>
              )}

              {/* Proposed Diff Table */}
              {proposedDiff && proposedDiff.length > 0 && (
                <div className="rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>השוואת נתונים: קודם מול הצעת הבינה</span>
                    <button
                      type="button"
                      onClick={() =>
                        setProposedDiff((prev) =>
                          prev ? prev.map((d) => ({ ...d, selected: !prev.every((x) => x.selected) })) : null
                        )
                      }
                      className="text-[var(--otzar-accent)] hover:underline cursor-pointer"
                    >
                      בחר / בטל הכל
                    </button>
                  </div>
                  <div className="divide-y divide-[var(--otzar-border-muted)] text-xs">
                    {proposedDiff.map((d, idx) => (
                      <div key={d.field} className="py-2 flex items-center justify-between gap-3">
                        <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={d.selected}
                            onChange={(e) =>
                              setProposedDiff((prev) =>
                                prev ? prev.map((x, i) => (i === idx ? { ...x, selected: e.target.checked } : x)) : null
                              )
                            }
                            className="accent-[var(--otzar-accent)]"
                          />
                          <span className="font-semibold text-[var(--otzar-text)] w-28 shrink-0">{d.label}:</span>
                          <span className="text-[var(--otzar-text-muted)] line-through truncate max-w-[140px]">
                            {d.currentVal || "(ריק)"}
                          </span>
                          <span className="text-[var(--otzar-accent)] font-bold truncate max-w-[200px]">
                            ← {d.proposedVal}
                          </span>
                        </label>
                      </div>
                    ))}
                  </div>
                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={applyProposedDiff}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      החל שינויים מסומנים על טופס העריכה
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {editing ? (
            <form onSubmit={handleSave} className="space-y-4 text-sm">
              {isCloneMode && (
                <div className="p-3 rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-950 dark:text-sky-100 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="font-bold flex items-center gap-1.5">
                      <Copy className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span>שכפול ספר #{book.barcode} — טיוטת ספר חדש</span>
                    </div>
                    <div className="text-[11px] text-sky-800 dark:text-sky-300">
                      הברקוד החדש יוקצה בפועל רק בלחיצה על &quot;שמור שכפול&quot; (ביטול אינו מבזבז ברקוד · השאלות אינן מועתקות).
                    </div>
                  </div>
                  <div className="px-2.5 py-1 rounded-lg border border-sky-300 dark:border-sky-700 bg-white/80 dark:bg-black/30 font-mono font-bold tabular-nums text-sky-800 dark:text-sky-200">
                    {loadingClonePreview
                      ? "מחשב ברקוד..."
                      : clonePreviewBarcode
                      ? `ברקוד צפוי: #${clonePreviewBarcode}`
                      : "ברקוד יוקצה בשמירה"}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <TitlesArrayInput
                  required
                  label="שם הספר *"
                  labelAction={
                    !isCloneMode && setName.trim() ? (
                      <button
                        type="button"
                        onClick={() => { setPatternBuilderField("title"); setShowPatternBuilder(true); }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                      >
                        <Wand2 className="w-3 h-3" />
                        קבע תבנית לסט
                      </button>
                    ) : undefined
                  }
                  values={titles}
                  onChange={setTitles}
                  volumeValue={volume}
                  subSeriesValue={subSeries}
                  setNameValue={setName}
                  inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)] font-semibold"
                />
                <div className="space-y-1.5">
                  <AutocompleteInput
                    label="שם הסט / סדרה (אופציונלי)"
                    field="set_name"
                    value={setName}
                    onChange={setSetName}
                    placeholder="למשל: משנה ברורה / שולחן ערוך"
                    inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
                  />
                  {setName.trim() && (
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium">
                        <input
                          type="checkbox"
                          checked={includeLocationInSetPull}
                          onChange={(e) => setIncludeLocationInSetPull(e.target.checked)}
                          className="rounded accent-emerald-600"
                        />
                        <span>כלול גם מיקום (ארון ומדף)</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => void handlePullSetDetailsInEdit(setName.trim(), true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer text-xs transition-colors shadow-sm"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>משוך פרטי סט מהמאגר</span>
                      </button>
                    </div>
                  )}
                </div>
                <AutocompleteInput
                  label="תת-סדרה / מסכת / חלק ראשי בסט (אופציונלי)"
                  labelAction={
                    setName.trim() ? (
                      <div className="flex items-center gap-2">
                        {renderSetSyncCheckbox("sub_series")}
                        <button
                          type="button"
                          onClick={() => {
                            setPatternBuilderField("sub_series");
                            setShowPatternBuilder(true);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                        >
                          <Wand2 className="w-3 h-3" />
                          קבע תבנית לסט
                        </button>
                      </div>
                    ) : undefined
                  }
                  field="sub_series"
                  value={subSeries}
                  onChange={setSubSeries}
                  placeholder="למשל: אורח חיים / מסכת שבת"
                  inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
                />
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="loc-volume" className="block text-xs font-medium">כרך / חלק / פורמט סימון</label>
                    {setName.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setPatternBuilderField("volume");
                          setShowPatternBuilder(true);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                      >
                        <Wand2 className="w-3 h-3" />
                        קבע תבנית לסט
                      </button>
                    )}
                  </div>
                  <input
                    id="loc-volume"
                    type="text"
                    value={volume}
                    onChange={(e) => setVolume(e.target.value)}
                    placeholder="למשל: חלק א׳ / ** / III / •"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                <div>
                  <label htmlFor="loc-set-global-number" className="block text-xs font-medium mb-1">מספר כרך כללי בסדרה (אופציונלי)</label>
                  <input
                    id="loc-set-global-number"
                    type="number"
                    min={1}
                    value={setGlobalNumber}
                    onChange={(e) => setSetGlobalNumber(e.target.value)}
                    placeholder="למשל: 3 מתוך 50"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="loc-coverage-range" className="block text-xs font-medium">טווח סימנים / דפים / פרקים (אופציונלי)</label>
                    {renderSetSyncCheckbox("coverage_range")}
                  </div>
                  <input
                    id="loc-coverage-range"
                    type="text"
                    value={coverageRange}
                    onChange={(e) => setCoverageRange(e.target.value)}
                    placeholder="למשל: סימנים א-קכז / דפים ב-מה / פרקים א-י"
                    className={`w-full px-3 py-2 rounded-lg border bg-[var(--otzar-bg)] ${
                      coverageTypoWarnings.length > 0
                        ? "border-orange-400 dark:border-orange-600"
                        : "border-[var(--otzar-border-muted)]"
                    }`}
                  />
                  {coverageTypoWarnings.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {coverageTypoWarnings.map((w) => (
                        <div
                          key={w.key}
                          className="p-2.5 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-950 dark:text-orange-200 text-xs space-y-1.5"
                        >
                          <div className="flex items-start gap-1.5 font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5 text-orange-600 shrink-0 mt-0.5" />
                            <span>{w.message}</span>
                          </div>
                          {w.siblingHint && (
                            <div className="text-[11px] text-orange-800 dark:text-orange-300">
                              להשוואה: {w.siblingHint}
                            </div>
                          )}
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => void handleIgnoreCoverageAnomaly(w.key)}
                              className="px-2 py-0.5 rounded border border-orange-300 dark:border-orange-700 bg-white dark:bg-black/30 text-[11px] font-semibold hover:bg-orange-100/70 cursor-pointer"
                            >
                              התעלם קבוע מאזהרה זו
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <AuthorsArrayInput
                  label="מחבר / מפרש"
                  labelAction={renderSetSyncCheckbox("author")}
                  values={authors}
                  onChange={setAuthors}
                  inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
                />
                <CategoriesArrayInput
                  label="קטגוריה"
                  labelAction={renderSetSyncCheckbox("category")}
                  values={categories}
                  onChange={setCategories}
                  inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
                />
                <AutocompleteInput
                  label="הוצאה / מכון"
                  labelAction={renderSetSyncCheckbox("publisher")}
                  field="publisher"
                  value={publisher}
                  onChange={setPublisher}
                  inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
                />
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="loc-edition" className="block text-xs font-medium">מהדורה (אופציונלי)</label>
                    {renderSetSyncCheckbox("edition")}
                  </div>
                  <input
                    id="loc-edition"
                    type="text"
                    value={edition}
                    onChange={(e) => setEdition(e.target.value)}
                    placeholder="למשל: מהדורה מתוקנת"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="loc-pub-year" className="block text-xs font-medium">שנת הוצאה (אופציונלי)</label>
                    {renderSetSyncCheckbox("pub_year")}
                  </div>
                  <input
                    id="loc-pub-year"
                    type="text"
                    value={pubYear}
                    onChange={(e) => setPubYear(e.target.value)}
                    placeholder="למשל: תשפ״ד / 2024"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>

                {/* Shelving dimensions */}
                <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="loc-format-size" className="block text-xs font-medium">גודל / פורמט (למידוף)</label>
                      {renderSetSyncCheckbox("format_size")}
                    </div>
                    <input
                      id="loc-format-size"
                      list="otzar-format-sizes-modal"
                      value={formatSize}
                      onChange={(e) => setFormatSize(e.target.value)}
                      placeholder="רגיל / גדול / כיס"
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                    />
                    <datalist id="otzar-format-sizes-modal">
                      {FORMAT_SIZE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="loc-thickness-mm" className="block text-xs font-medium">עובי שדרה (מ״מ)</label>
                      {renderSetSyncCheckbox("thickness_mm")}
                    </div>
                    <input
                      id="loc-thickness-mm"
                      type="number"
                      min={1}
                      max={300}
                      step="0.5"
                      value={thicknessMm}
                      onChange={(e) => setThicknessMm(e.target.value)}
                      placeholder="למשל: 32"
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="loc-pages-count" className="block text-xs font-medium">מספר עמודים (אופציונלי)</label>
                      {renderSetSyncCheckbox("pages_count")}
                    </div>
                    <input
                      id="loc-pages-count"
                      type="number"
                      min={1}
                      max={10000}
                      value={pagesCount}
                      onChange={(e) => setPagesCount(e.target.value)}
                      placeholder="למשל: 420"
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                    />
                  </div>
                </div>

                <div className="md:col-span-2">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="loc-tags" className="block text-xs font-medium">תגיות חיפוש וכינויים (מופרדות בפסיקים · מסונכרנות במיזוג בלבד)</label>
                    {renderSetSyncCheckbox("tags")}
                  </div>
                  <input
                    id="loc-tags"
                    type="text"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="loc-cabinet-id" className="block text-xs font-medium">ארון במפה ומיקום מדף</label>
                    {renderSetSyncCheckbox("location")}
                  </div>
                  <select
                    id="loc-cabinet-id"
                    value={cabinetId}
                    onChange={(e) => {
                      setCabinetId(e.target.value);
                      setShelfNumber(1);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  >
                    <option value="">לא שויך לארון</option>
                    {cabinets.map((c) => (
                      <option key={c.id} value={c.id}>
                        ארון {c.code} ({c.main_subject})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">מדף (1–{totalShelves})</label>
                    <input
                      type="number"
                      min={1}
                      max={totalShelves}
                      value={shelfNumber}
                      onChange={(e) => setShelfNumber(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="loc-status" className="block text-xs font-medium">סטטוס</label>
                      {renderSetSyncCheckbox("status")}
                    </div>
                    <select
                      id="loc-status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as BookRow["status"])}
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                    >
                      <option value="available">זמין על המדף</option>
                      <option value="borrowed">מושאל</option>
                      <option value="reference_only">לעיון בלבד</option>
                      <option value="lost">אבוד / חסר</option>
                    </select>
                  </div>
                </div>
                <div className="md:col-span-2">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="loc-notes" className="block text-xs font-medium">הערות</label>
                    {renderSetSyncCheckbox("notes")}
                  </div>
                  <input
                    id="loc-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
              </div>

              {setName.trim() && (
                <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--otzar-text-muted)]">
                    סימוני &quot;לכל הסט&quot; נשמרים אוטומטית בין עריכות.
                    {Object.values(syncFields).some(Boolean) && setSyncCount ? (
                      <span className="text-amber-800 dark:text-amber-300 font-semibold mr-1.5">
                        פעיל לעדכון {setSyncCount.booksCount} ספרים + {setSyncCount.queueCount} בתור
                      </span>
                    ) : null}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSyncFields({
                          author: true,
                          category: true,
                          publisher: true,
                          edition: true,
                          pub_year: true,
                          format_size: true,
                          location: true,
                        })
                      }
                      className="text-[11px] font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                    >
                      סמן פרטי מהדורה ומיקום
                    </button>
                    {Object.values(syncFields).some(Boolean) && (
                      <button
                        type="button"
                        onClick={() => setSyncFields({})}
                        className="text-[11px] text-[var(--otzar-text-muted)] hover:underline cursor-pointer"
                      >
                        נקה סימונים
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-[var(--otzar-border-muted)] flex flex-wrap items-center justify-between gap-3">
                {isCloneMode ? (
                  <span className="text-xs text-[var(--otzar-text-muted)]">שמירת השכפול תוסיף ספר חדש לתור הדפסת המדבקות.</span>
                ) : confirmDelete ? (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-red-700 font-semibold">
                      הספר יועבר לסל המחזור ל-30 יום (וניתן לשחזרו בכל עת). להמשיך?
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleDelete}
                      className="px-3 py-1.5 rounded-md bg-red-600 text-white font-semibold cursor-pointer"
                    >
                      כן, העבר לסל מחזור
                    </button>
                    <button type="button" onClick={() => setConfirmDelete(false)} className="px-2.5 py-1.5 cursor-pointer">
                      ביטול
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    מחק ספר מהמאגר (סל מחזור)
                  </button>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (isCloneMode) {
                        setIsCloneMode(false);
                        setClonePreviewBarcode(null);
                      }
                      setEditing(false);
                    }}
                    className="px-4 py-2 rounded-lg text-sm border border-[var(--otzar-border-muted)] cursor-pointer"
                  >
                    ביטול
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    {saving ? "שומר..." : isCloneMode ? "שמור שכפול כספר חדש" : "שמור שינויים"}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <>
              {/* Primary Location Banner */}
              <div className="p-4 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <MapPin className="w-6 h-6 text-[var(--otzar-accent)] shrink-0" />
                  <div>
                    <div className="text-xs text-[var(--otzar-text-muted)]">מיקום הספר באוצר הספרים</div>
                    <div className="text-lg font-bold tabular-nums">
                      {cabinet
                        ? `אזור: ${cabinet.main_subject || "ראשי"}  |  ארון ${cabinet.code}  |  מדף ${book.shelf_number ?? "לא הוגדר"}`
                        : "הספר עדיין לא שויך לארון במפה"}
                    </div>
                  </div>
                </div>
                {book.notes && (
                  <div className="text-xs text-[var(--otzar-text-muted)] max-w-sm">
                    הערה: {book.notes}
                  </div>
                )}
              </div>

              {/* 2D Map + Vertical Shelf Diagram */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
                <div className="lg:col-span-2 space-y-2">
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span className="flex items-center gap-1.5">
                      <BookOpen className="w-4 h-4 text-[var(--otzar-accent)]" />
                      מיקום הארון במפת הספרייה
                    </span>
                    {cabinet && (
                      <span className="text-xs text-[var(--otzar-accent)] font-semibold">
                        מודגש בכתום: ארון {cabinet.code}
                      </span>
                    )}
                  </div>
                  <LibraryMap2D
                    cabinets={cabinets}
                    highlightedCabinetId={cabinet?.id ?? null}
                    entrance={entrance}
                    roomDimensions={roomDimensions}
                  />
                </div>

                {/* Vertical Shelf Diagram (Top to Bottom) */}
                <div className="space-y-2 flex flex-col">
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    <Layers className="w-4 h-4 text-[var(--otzar-accent)]" />
                    תרשים מדפים בארון {cabinet?.code || "—"} (מלמעלה למטה)
                  </div>
                  <div className="flex-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3 flex flex-col justify-center gap-2">
                    {!cabinet ? (
                      <div className="text-center text-sm text-[var(--otzar-text-muted)] py-8">
                        לא הוגדר ארון לספר זה
                      </div>
                    ) : (
                      shelves.map((shelfNum) => {
                        const isTarget = book.shelf_number === shelfNum;
                        return (
                          <div
                            key={shelfNum}
                            className={`px-3.5 py-2.5 rounded-lg border flex items-center justify-between text-sm tabular-nums transition-colors ${
                              isTarget
                                ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent-hover)] text-white font-bold"
                                : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
                            }`}
                          >
                            <span>מדף {shelfNum}</span>
                            {isTarget && <span className="text-xs">הספר נמצא כאן</span>}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Set / Multi-Volume Section with Flexible Nested Sub-Series & Torah Sort */}
              {book.set_name && (() => {
                const unassignedCount = setBooks.filter((x) => !x.cabinet_id).length;
                let quickCabId = book.cabinet_id || null;
                let quickShelf = book.shelf_number ?? 1;
                let quickCabCode = cabinet?.code || book.cabinet_code || "";
                if (!quickCabId) {
                  const assignedCopy = setBooks.find((x) => x.cabinet_id);
                  if (assignedCopy?.cabinet_id) {
                    quickCabId = assignedCopy.cabinet_id;
                    quickShelf = assignedCopy.shelf_number ?? 1;
                    quickCabCode =
                      assignedCopy.cabinet_code ||
                      cabinets.find((c) => c.id === assignedCopy.cabinet_id)?.code ||
                      "";
                  }
                }
                return (
                <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-semibold">
                      <Library className="w-4 h-4 text-[var(--otzar-accent)]" />
                      כרכים נוספים בסט &quot;{book.set_name}&quot;
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {isAdmin && !loadingSet && unassignedCount > 0 && quickCabId && (
                        <button
                          type="button"
                          disabled={assigningSetLoc}
                          onClick={() => handleAssignUnassignedSetLocation(quickCabId!, quickShelf)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                        >
                          <MapPin className="w-3 h-3" />
                          {assigningSetLoc
                            ? "משייך..."
                            : `שייך מיקום (ארון ${quickCabCode} מדף ${quickShelf}) ל-${unassignedCount} לא משויכים`}
                        </button>
                      )}
                      {isAdmin && !loadingSet && setBooks.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setPatternBuilderField("sub_series");
                              setShowPatternBuilder(true);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border border-[var(--otzar-accent)]/40 bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                          >
                            <Wand2 className="w-3 h-3" />
                            אחד שמות/מסכתות בסט
                          </button>
                          {(setName.trim() || book.set_name) && (
                            <button
                              type="button"
                              onClick={() => setShowDisplayLayoutModal(true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border border-[var(--otzar-accent)]/40 bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                            >
                              <LayoutList className="w-3 h-3" />
                              תבנית תצוגה לסט
                              {findSetDisplayOverride(bookDisplayLayout, setName.trim() || book.set_name) ? " (מותאם)" : ""}
                            </button>
                          )}
                          {setBooks.some((sb) => Boolean((sb.coverage_range || "").trim())) && (
                            <button
                              type="button"
                              disabled={normalizingCoverage}
                              onClick={handleNormalizeSetCoverage}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw className={normalizingCoverage ? "w-3 h-3 animate-spin" : "w-3 h-3 text-[var(--otzar-accent)]"} />
                              אחד פורמט סימנים/דפים
                            </button>
                          )}
                          {setBooks.some((sb) => shouldSuppressSingleVolumeLabel(sb, setBooks)) && (
                            <button
                              type="button"
                              disabled={cleaningSingleVols}
                              onClick={handleCleanSingleVolumes}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
                            >
                              נקה תווית כרך מיחידות בודדות
                            </button>
                          )}
                        </>
                      )}
                      {missingSlots.some((m) => m.ignored) && (
                        <button
                          type="button"
                          onClick={() => setShowIgnoredMissing((v) => !v)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                        >
                          {showIgnoredMissing ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                          {showIgnoredMissing
                            ? "הסתר חוסרים שהושתקו"
                            : `הושתקו (${missingSlots.filter((m) => m.ignored).length})`}
                        </button>
                      )}
                      <span className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
                        {loadingSet ? "טוען..." : `${setBooks.length} עותקים בסך הכל`}
                      </span>
                    </div>
                  </div>
                  {!loadingSet && setBooks.length > 0 && (
                    <div className="rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] overflow-hidden divide-y divide-[var(--otzar-border-muted)]">
                      {groupSetBySubSeries(setBooks, volumeNotationRules).map((section: SetSubSeriesSection) => (
                        <div key={section.subSeriesLabel || "__default"} className="divide-y divide-[var(--otzar-border-muted)]">
                          {section.subSeriesLabel ? (
                            <div className="px-3.5 py-2 bg-[var(--otzar-surface)] text-xs font-bold text-[var(--otzar-accent)] flex items-center justify-between">
                              <span>תת-סדרה: {section.subSeriesLabel}</span>
                              <span className="text-[var(--otzar-text-muted)] font-normal tabular-nums">
                                {section.totalBooks} עותקים
                              </span>
                            </div>
                          ) : null}

                          {section.volumes.map((grp: SetVolumeGroup) => {
                            const isExpanded = expandedVol === grp.volumeLabel;
                            const isCurrentVol = grp.books.some((x) => x.barcode === book.barcode);
                            return (
                              <div key={grp.volumeLabel} className="text-xs">
                                <button
                                  type="button"
                                  onClick={() => setExpandedVol(isExpanded ? null : grp.volumeLabel)}
                                  className={`w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-right hover:bg-[var(--otzar-surface)] cursor-pointer ${
                                    isCurrentVol ? "bg-[var(--otzar-surface)]/70" : ""
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-bold text-sm text-[var(--otzar-text)]">
                                      {grp.volumeLabel}
                                      {grp.minGlobalNumber != null ? (
                                        <span className="text-xs font-normal text-[var(--otzar-text-muted)] mr-1">
                                          (#{grp.minGlobalNumber})
                                        </span>
                                      ) : null}
                                    </span>
                                    {grp.coverageSummary && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="text-[var(--otzar-accent)] font-medium">
                                          {grp.coverageSummary}
                                        </span>
                                      </>
                                    )}
                                    <span aria-hidden="true">·</span>
                                    <span className="font-medium tabular-nums">
                                      {grp.totalCopies} {grp.totalCopies === 1 ? "עותק" : "עותקים"} (
                                      <span className="text-emerald-700 dark:text-emerald-400">
                                        {grp.availableCount} זמינים
                                      </span>
                                      {grp.borrowedCount > 0 ? (
                                        <>
                                          {", "}
                                          <span className="text-red-700 dark:text-red-400">
                                            {grp.borrowedCount} מושאל
                                          </span>
                                        </>
                                      ) : null}
                                      )
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[var(--otzar-text-muted)]">{grp.locationSummary}</span>
                                  </div>
                                  {isExpanded ? (
                                    <ChevronUp className="w-4 h-4 text-[var(--otzar-text-muted)]" />
                                  ) : (
                                    <ChevronDown className="w-4 h-4 text-[var(--otzar-text-muted)]" />
                                  )}
                                </button>
                                {isExpanded && (
                                  <div className="px-3.5 pb-2.5 pt-1 bg-[var(--otzar-surface-alt)]/50 space-y-1 border-t border-[var(--otzar-border-muted)]">
                                    {grp.books.map((copy) => {
                                      const isThis = copy.barcode === book.barcode;
                                      return (
                                        <div
                                          key={copy.barcode}
                                          className="flex flex-wrap items-center justify-between gap-2 py-1"
                                        >
                                          <div className="flex items-center gap-2">
                                            <span className="font-mono font-semibold text-[var(--otzar-accent)] tabular-nums">
                                              #{copy.barcode}
                                            </span>
                                            <span
                                              className={
                                                copy.status === "available"
                                                  ? "text-emerald-700 dark:text-emerald-400 font-medium"
                                                  : copy.status === "reference_only"
                                                  ? "text-amber-700 dark:text-amber-400 font-medium"
                                                  : "text-red-700 dark:text-red-400 font-medium"
                                              }
                                            >
                                              {STATUS_LABELS[copy.status] || copy.status}
                                            </span>
                                            <span className="text-[var(--otzar-text-muted)]">
                                              {copy.cabinet_code
                                                ? `ארון ${copy.cabinet_code} מדף ${copy.shelf_number ?? "-"}`
                                                : "לא שויך"}
                                            </span>
                                            {copy.coverage_range && (
                                              <span className="text-[var(--otzar-accent)] font-medium">
                                                ({copy.coverage_range})
                                              </span>
                                            )}
                                            {isThis && (
                                              <span className="text-[11px] font-semibold text-[var(--otzar-accent)]">
                                                (עותק מוצג)
                                              </span>
                                            )}
                                          </div>
                                          {!isThis && onSelectBarcode && (
                                            <div className="flex items-center gap-1.5">
                                              <button
                                                type="button"
                                                onClick={() => onSelectBarcode(copy.barcode)}
                                                className="px-2 py-0.5 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                                              >
                                                הצג עותק
                                              </button>
                                              {isAdmin && (
                                                <button
                                                  type="button"
                                                  onClick={() => onSelectBarcode(copy.barcode, true)}
                                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                                                >
                                                  <Pencil className="w-3 h-3" />
                                                  ערוך
                                                </button>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {missingSlots
                            .filter(
                              (slot) =>
                                slot.subSeries.trim().toLowerCase() === section.subSeriesLabel.trim().toLowerCase() &&
                                (!slot.ignored || showIgnoredMissing)
                            )
                            .map((slot) => (
                              <div
                                key={slot.key}
                                className={`px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs border-t border-dashed border-amber-300/70 dark:border-amber-800/70 ${
                                  slot.ignored
                                    ? "bg-[var(--otzar-surface-alt)]/40 opacity-65"
                                    : "bg-amber-50/60 dark:bg-amber-950/20"
                                }`}
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                  <span className="font-semibold text-amber-900 dark:text-amber-200">
                                    {slot.kind === "anomaly"
                                      ? (slot.anomalyMessage || `טעות מספור אפשרית בספר #${slot.sourceBookBarcode || ""}`)
                                      : `חסר בסדרה: ${slot.suggestedVolume || `כרך #${slot.index}`}`}
                                  </span>
                                  {slot.suggestedGlobalNumber != null && slot.kind !== "anomaly" && (
                                    <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                                      (#{slot.suggestedGlobalNumber})
                                    </span>
                                  )}
                                  {slot.sourceBookBarcode && (
                                    <button
                                      type="button"
                                      onClick={() => onSelectBarcode?.(slot.sourceBookBarcode!, true)}
                                      className="text-[11px] text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                                    >
                                      · נגזר מספר #{slot.sourceBookBarcode}
                                    </button>
                                  )}
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[11px] text-[var(--otzar-text-muted)]">
                                    {slot.ignored ? "הושתק (לא יסומן כחסר)" : slot.kind === "anomaly" ? "חריגת מספור" : "וירטואלי · יושלם אוטומטית בסריקה הבאה"}
                                  </span>
                                </div>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleIgnoreMissing(slot, !slot.ignored)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[11px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                                  >
                                    {slot.ignored ? "בטל התעלמות" : "התעלם מחוסר זה"}
                                  </button>
                                )}
                              </div>
                            ))}
                        </div>
                      ))}
                      {missingSlots
                        .filter((slot) => {
                          const sections = groupSetBySubSeries(setBooks, volumeNotationRules);
                          const hasMatchingSection = sections.some(
                            (sec) => sec.subSeriesLabel.trim().toLowerCase() === slot.subSeries.trim().toLowerCase()
                          );
                          return !hasMatchingSection && (!slot.ignored || showIgnoredMissing);
                        })
                        .map((slot) => (
                          <div
                            key={slot.key}
                            className={`px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs border-t border-dashed border-amber-300/70 dark:border-amber-800/70 ${
                              slot.ignored
                                ? "bg-[var(--otzar-surface-alt)]/40 opacity-65"
                                : "bg-amber-50/60 dark:bg-amber-950/20"
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span className="font-semibold text-amber-900 dark:text-amber-200">
                                {slot.kind === "anomaly"
                                  ? (slot.anomalyMessage || `טעות מספור אפשרית בספר #${slot.sourceBookBarcode || ""}`)
                                  : `חסר ברצף הסט: ${slot.suggestedVolume || `פריט #${slot.index}`}`}
                              </span>
                              {slot.suggestedGlobalNumber != null && slot.kind !== "anomaly" && (
                                <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                                  (#{slot.suggestedGlobalNumber})
                                </span>
                              )}
                              {slot.sourceBookBarcode && (
                                <button
                                  type="button"
                                  onClick={() => onSelectBarcode?.(slot.sourceBookBarcode!, true)}
                                  className="text-[11px] text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                                >
                                  · נגזר מספר #{slot.sourceBookBarcode}
                                </button>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="text-[11px] text-[var(--otzar-text-muted)]">
                                {slot.ignored ? "הושתק (לא יסומן כחסר)" : slot.kind === "anomaly" ? "חריגת מספור" : "וירטואלי · יושלם אוטומטית בסריקה הבאה"}
                              </span>
                            </div>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleToggleIgnoreMissing(slot, !slot.ignored)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[11px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                              >
                                {slot.ignored ? "בטל התעלמות" : "התעלם מחוסר זה"}
                              </button>
                            )}
                          </div>
                        ))}
                    </div>
                  )}
                </div>
                );
              })()}

              {book.tagsList?.length > 0 && (
                <div className="text-xs text-[var(--otzar-text-muted)] border-t border-[var(--otzar-border-muted)] pt-3">
                  <span className="font-semibold text-[var(--otzar-text)]">נושאים ותגיות חיפוש: </span>
                  {book.tagsList.join(" · ")}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {showPatternBuilder && setName.trim() && (
        <SetPatternBuilderModal
          setName={setName.trim()}
          sampleTitle={primaryTitle}
          initialField={patternBuilderField}
          currentKind="book"
          currentId={book.barcode}
          currentVolume={volume}
          currentSubSeries={subSeries}
          onApplied={async (updated) => {
            if (updated?.title) setPrimaryTitleVal(updated.title);
            if (typeof updated?.sub_series === "string") setSubSeries(updated.sub_series);
            if (typeof updated?.volume === "string") setVolume(updated.volume);
            setSavedNotice("התבנית הוחלה בהצלחה על כרכי הסט");
            await reloadSetBooks();
            if (onBookUpdated) await onBookUpdated();
          }}
          onClose={() => setShowPatternBuilder(false)}
        />
      )}
      {showDisplayLayoutModal && (setName.trim() || book.set_name) && (
        <SetDisplayLayoutModal
          setName={(setName.trim() || book.set_name || "").trim()}
          sampleBook={book}
          sameSetBooks={setBooks}
          layoutConfig={bookDisplayLayout}
          onSaved={async () => {
            if (onBookUpdated) await onBookUpdated();
          }}
          onClose={() => setShowDisplayLayoutModal(false)}
        />
      )}
    </div>
  );
};
