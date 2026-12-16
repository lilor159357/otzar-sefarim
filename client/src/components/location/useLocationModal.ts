import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { filterSharedSetTags, joinTagsDisplay, parseTagsSafe } from "../../../../shared/torah/tags.ts";
import type {
  BookImageMeta,
  BookRow,
  CabinetRow,
  MissingVolumeSlotDto,
} from "../../types.ts";
import type { PatternTargetField } from "../SetPatternBuilderModal.tsx";
import {
  deriveTitleFromSetTemplate,
  detectBookCoverageTypoWarnings,
  formatHebrewGlobalRange,
  groupSetVolumes,
  joinAuthorsDisplay,
  parseGlobalNumberRangeInput,
  joinCategoriesDisplay,
  joinTitlesDisplay,
  normalizeAuthorsList,
  normalizeCategoriesList,
  normalizeTitlesList,
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
  type CoverageAnomalyWarning,
} from "../../lib/torahUtils.ts";
import {
  SYNC_STORAGE_KEY,
  sanitizeSyncFields,
  type ProposedDiffItem,
} from "./locationTypes.ts";

interface UseLocationModalArgs {
  book: BookRow;
  cabinets: CabinetRow[];
  isAdmin: boolean;
  initialEditMode: boolean;
  initialCloneMode: boolean;
  onBookUpdated?: () => Promise<void>;
  onSelectBarcode?: (barcode: string, editMode?: boolean) => void;
  onClose: () => void;
}

export function useLocationModal({
  book,
  cabinets,
  isAdmin,
  initialEditMode,
  initialCloneMode,
  onBookUpdated,
  onSelectBarcode,
  onClose,
}: UseLocationModalArgs) {
  const [editing, setEditing] = useState(isAdmin && (initialEditMode || initialCloneMode));
  const [isCloneMode, setIsCloneMode] = useState(Boolean(isAdmin && initialCloneMode));
  const [clonePreviewBarcode, setClonePreviewBarcode] = useState<string | null>(null);
  const [loadingClonePreview, setLoadingClonePreview] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [titles, setTitles] = useState<string[]>(() => {
    const list = resolveBookTitles(book);
    return list.length > 0 ? list : [""];
  });
  const primaryTitle = useMemo(() => normalizeTitlesList(titles)[0] || titles[0]?.trim() || "", [titles]);
  const setPrimaryTitleVal = (val: string) =>
    setTitles((prev) => {
      const next = prev.length > 0 ? [...prev] : [""];
      next[0] = val;
      return next;
    });

  const [setName, setSetName] = useState(book.set_name || "");
  const [subSeries, setSubSeries] = useState(book.sub_series || "");
  const [setGlobalNumber, setSetGlobalNumber] = useState(
    formatHebrewGlobalRange(book.set_global_number, book.set_global_end)
  );
  const [coverageRange, setCoverageRange] = useState(book.coverage_range || "");
  const [authors, setAuthors] = useState<string[]>(() => {
    const list = resolveBookAuthors(book);
    return list.length > 0 ? list : [""];
  });
  const [volume, setVolume] = useState(book.volume || "");
  const [publisher, setPublisher] = useState(book.publisher || "");
  const [pubYear, setPubYear] = useState(book.pub_year || "");
  const [edition, setEdition] = useState(book.edition || "");
  const [categories, setCategories] = useState<string[]>(() => {
    const list = resolveBookCategories(book);
    return list.length > 0 ? list : [""];
  });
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

  const [savedImages, setSavedImages] = useState<BookImageMeta[]>([]);
  const [loadingImages, setLoadingImages] = useState(false);
  const [showAiReanalyze, setShowAiReanalyze] = useState(false);
  const [aiReanalyzing, setAiReanalyzing] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [saveExtraImages, setSaveExtraImages] = useState(true);
  const [extraFiles, setExtraFiles] = useState<Array<{ base64: string; mimeType: string; previewUrl: string }>>([]);
  const [proposedDiff, setProposedDiff] = useState<ProposedDiffItem[] | null>(null);
  const [reanalyzeNotice, setReanalyzeNotice] = useState<string | null>(null);
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null);
  const extraFileInputRef = useRef<HTMLInputElement>(null);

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
    if (!isAdmin) {
      setSavedImages([]);
      return;
    }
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

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SYNC_STORAGE_KEY);
      if (raw) {
        setSyncFields(sanitizeSyncFields(JSON.parse(raw)));
      }
    } catch {}
    const initTitles = resolveBookTitles(book);
    setTitles(initTitles.length > 0 ? initTitles : [""]);
    setSetName(book.set_name || "");
    setSubSeries(book.sub_series || "");
    setSetGlobalNumber(formatHebrewGlobalRange(book.set_global_number, book.set_global_end));
    setCoverageRange(book.coverage_range || "");
    const initAuthors = resolveBookAuthors(book);
    setAuthors(initAuthors.length > 0 ? initAuthors : [""]);
    setVolume(book.volume || "");
    setPublisher(book.publisher || "");
    setPubYear(book.pub_year || "");
    setEdition(book.edition || "");
    const initCats = resolveBookCategories(book);
    setCategories(initCats.length > 0 ? initCats : [""]);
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
    setExpandedVol(null);
    setShowAiReanalyze(false);
    setProposedDiff(null);
    setReanalyzeNotice(null);
    setReanalyzeError(null);
    setExtraFiles([]);
    setAiPrompt("");
    setShowPatternBuilder(false);
    if (isAdmin) {
      void loadSavedImages(book.barcode);
    } else {
      setSavedImages([]);
    }
  }, [book.barcode, initialEditMode, isAdmin]);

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
            const loadedBooks: BookRow[] = Array.isArray(d?.books) ? d.books : [];
            setSetBooks(loadedBooks);
            if (!editing) {
              const matchedGroup = groupSetVolumes(loadedBooks).find((g) =>
                g.books.some((x) => x.barcode === book.barcode)
              );
              setExpandedVol(matchedGroup ? matchedGroup.groupKey : null);
            }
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
    const parsedGnRange = setGlobalNumber.trim() ? parseGlobalNumberRangeInput(setGlobalNumber) : null;
    return detectBookCoverageTypoWarnings(
      {
        barcode: book.barcode,
        title: primaryTitle || book.title,
        set_name: setName.trim(),
        sub_series: subSeries.trim(),
        volume: volume.trim(),
        coverage_range: coverageRange.trim(),
        set_global_number: parsedGnRange ? parsedGnRange.start : null,
        set_global_end: parsedGnRange ? parsedGnRange.end : null,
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

  const enterCloneMode = () => {
    const initTitles = resolveBookTitles(book);
    setTitles(initTitles.length > 0 ? initTitles : [""]);
    setSetName(book.set_name || "");
    setSubSeries(book.sub_series || "");
    setSetGlobalNumber(formatHebrewGlobalRange(book.set_global_number, book.set_global_end));
    setCoverageRange(book.coverage_range || "");
    const initAuthors = resolveBookAuthors(book);
    setAuthors(initAuthors.length > 0 ? initAuthors : [""]);
    setVolume(book.volume || "");
    setPublisher(book.publisher || "");
    setPubYear(book.pub_year || "");
    setEdition(book.edition || "");
    const initCats = resolveBookCategories(book);
    setCategories(initCats.length > 0 ? initCats : [""]);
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
        {
          const pulledAuthors = Array.isArray(d.authors) && d.authors.length > 0 ? normalizeAuthorsList(d.authors) : (d.author ? [String(d.author)] : []);
          if (pulledAuthors.length > 0) setAuthors((p) => (overwrite || normalizeAuthorsList(p).length === 0 ? pulledAuthors : p));
        }
        if (d.publisher) setPublisher((p) => (overwrite || !p.trim() ? d.publisher : p));
        if (d.pub_year) setPubYear((p) => (overwrite || !p.trim() ? d.pub_year : p));
        if (d.edition) setEdition((p) => (overwrite || !p.trim() ? d.edition : p));
        {
          const pulledCats = Array.isArray(d.categories) && d.categories.length > 0 ? normalizeCategoriesList(d.categories) : (d.category ? [String(d.category)] : []);
          if (pulledCats.length > 0) setCategories((p) => { const cur = normalizeCategoriesList(p); return overwrite || cur.length === 0 || (cur.length === 1 && cur[0] === "ספרים") ? pulledCats : p; });
        }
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

  const toggleSyncField = (fieldKey: string, checked: boolean) => {
    setSyncFields((p) => {
      const next = { ...p, [fieldKey]: checked };
      try {
        localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(sanitizeSyncFields(next)));
      } catch {}
      return next;
    });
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
    const parsedGnRange = setGlobalNumber.trim() ? parseGlobalNumberRangeInput(setGlobalNumber) : null;
    if (setGlobalNumber.trim() && !parsedGnRange) {
      setErrMsg("טווח מספר כללי בסט אינו תקין (למשל: ג׳ או ד׳–ה׳)");
      return;
    }
    setSaving(true);
    setErrMsg(null);
    setSavedNotice(null);
    try {
      const payload = {
        title: cleanTitles[0],
        titles: cleanTitles,
        set_name: setName.trim(),
        sub_series: subSeries.trim() || null,
        set_global_number: parsedGnRange ? parsedGnRange.start : null,
        set_global_end: parsedGnRange ? parsedGnRange.end : null,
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
          cur: (() => {
            const p = setGlobalNumber.trim() ? parseGlobalNumberRangeInput(setGlobalNumber) : null;
            return p ? formatHebrewGlobalRange(p.start, p.end) : setGlobalNumber.trim();
          })(),
          propVal: formatHebrewGlobalRange(prop.set_global_number, prop.set_global_end),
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
        setReanalyzeNotice("הבינה פענחה מחדש את התמונות — לא נמצאו שדות שונים מהערכים הנוכיים.");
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

  return {
    editing, setEditing,
    isCloneMode, setIsCloneMode,
    clonePreviewBarcode, setClonePreviewBarcode,
    loadingClonePreview,
    confirmDelete, setConfirmDelete,
    saving,
    errMsg, setErrMsg,
    savedNotice, setSavedNotice,
    titles, setTitles, primaryTitle, setPrimaryTitleVal,
    setName, setSetName,
    subSeries, setSubSeries,
    setGlobalNumber, setSetGlobalNumber,
    coverageRange, setCoverageRange,
    authors, setAuthors,
    volume, setVolume,
    publisher, setPublisher,
    pubYear, setPubYear,
    edition, setEdition,
    categories, setCategories,
    tagsText, setTagsText,
    formatSize, setFormatSize,
    thicknessMm, setThicknessMm,
    pagesCount, setPagesCount,
    cabinetId, setCabinetId,
    shelfNumber, setShelfNumber,
    status, setStatus,
    notes, setNotes,
    setBooks, missingSlots,
    showIgnoredMissing, setShowIgnoredMissing,
    loadingSet,
    expandedVol, setExpandedVol,
    sendingToQueue, normalizingCoverage, cleaningSingleVols,
    includeLocationInSetPull, setIncludeLocationInSetPull,
    savedImages, loadingImages,
    showAiReanalyze, setShowAiReanalyze,
    aiReanalyzing, aiPrompt, setAiPrompt,
    saveExtraImages, setSaveExtraImages,
    extraFiles, setExtraFiles,
    proposedDiff, setProposedDiff,
    reanalyzeNotice, reanalyzeError,
    extraFileInputRef,
    syncFields, setSyncFields, toggleSyncField,
    setSyncCount,
    showPatternBuilder, setShowPatternBuilder,
    showDisplayLayoutModal, setShowDisplayLayoutModal,
    patternBuilderField, setPatternBuilderField,
    assigningSetLoc,
    coverageTypoWarnings,
    handleIgnoreCoverageAnomaly,
    enterCloneMode,
    handlePullSetDetailsInEdit,
    reloadSetBooks,
    handleToggleIgnoreMissing,
    handleNormalizeSetCoverage,
    handleCleanSingleVolumes,
    handleAssignUnassignedSetLocation,
    cabinet, shelves, totalShelves,
    handleSave, handleDelete,
    handleExtraFilesSelected, handleSendToQueue,
    handleAiReanalyze, applyProposedDiff,
  };
}
