import { useEffect, useRef, useState } from "react";
import type { AiQueueItem, CabinetRow } from "../../types.ts";
import type { PatternTargetField } from "../SetPatternBuilderModal.tsx";
import { filterSharedSetTags, joinTagsDisplay, parseTagsSafe } from "../../../../shared/torah/tags.ts";
import { normalizeShelfSetVolumeRow, selectApprovableShelfSetRows } from "../../../../shared/torah/shelfSetRows.ts";
import { useStrings } from "../../lib/stringsContext.tsx";
import { resolveQueueItemLocationWithSetContext } from "../../../../shared/torah/continueSetLocation.ts";
import {
  resolveReviewCopiesCount,
  resolveShelfVolumeCopiesCount,
} from "../../../../shared/torah/relayCopies.ts";
import {
  formatHebrewGlobalRange,
  joinAuthorsDisplay,
  normalizeAuthorsList,
  normalizeCategoriesList,
  normalizeTitlesList,
  parseGlobalNumberRangeInput,
} from "../../lib/torahUtils.ts";
import type { CatalogSubTab, RevExistingSetInfo, RevVolumeRow } from "./catalogTypes.ts";
import { getAdminToken } from "../../lib/adminSession.ts";

const REV_SYNC_STORAGE_KEY = "otzar_review_set_sync_fields_v1";

interface UseAiReviewQueueParams {
  subTab: CatalogSubTab;
  queueItems: AiQueueItem[];
  selectedQueueId: number | null;
  setSelectedQueueId: React.Dispatch<React.SetStateAction<number | null>>;
  cabinets: CabinetRow[];
  loadQueue: () => Promise<void>;
  onReload: () => Promise<void>;
  setAiError: React.Dispatch<React.SetStateAction<string | null>>;
}

export function useAiReviewQueue({
  subTab,
  queueItems,
  selectedQueueId,
  setSelectedQueueId,
  cabinets,
  loadQueue,
  onReload,
  setAiError,
}: UseAiReviewQueueParams) {
  const { t } = useStrings();
  const [shelfScanSortMode, setShelfScanSortMode] = useState<"scan" | "torah">("scan");
  const [uncertainShelfOrder, setUncertainShelfOrder] = useState<boolean>(false);
  const [revExistingSet, setRevExistingSet] = useState<RevExistingSetInfo | null>(null);
  const [revIncludeLocation, setRevIncludeLocation] = useState(false);

  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [imgZoom, setImgZoom] = useState(1);
  const [imgRotate, setImgRotate] = useState(0);
  const [imgCacheBuster, setImgCacheBuster] = useState<number>(() => Date.now());
  const [imgNaturalSize, setImgNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [imgBoxSize, setImgBoxSize] = useState<{ w: number; h: number }>({ w: 420, h: 410 });
  const [imgFullscreen, setImgFullscreen] = useState(false);
  const [isDraggingImg, setIsDraggingImg] = useState(false);
  const imgViewerRef = useRef<HTMLDivElement>(null);
  const imgDragRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);

  const [revTitles, setRevTitles] = useState<string[]>([""]);
  const [revTitle, setRevTitle] = useState("");
  const [revSetName, setRevSetName] = useState("");
  const [revAuthors, setRevAuthors] = useState<string[]>([""]);
  const [revVolume, setRevVolume] = useState("");
  const [revSubSeries, setRevSubSeries] = useState("");
  const [revSetGlobalNumber, setRevSetGlobalNumber] = useState("");
  const [revCoverageRange, setRevCoverageRange] = useState("");
  const [revVolumes, setRevVolumes] = useState<RevVolumeRow[]>([]);
  const [applyingBatch, setApplyingBatch] = useState(false);
  const [revPublisher, setRevPublisher] = useState("");
  const [revPubYear, setRevPubYear] = useState("");
  const [revEdition, setRevEdition] = useState("");
  const [revCategories, setRevCategories] = useState<string[]>(["הלכה"]);
  const [revCategory, setRevCategory] = useState("הלכה");
  const [revTags, setRevTags] = useState("");
  const [revFormatSize, setRevFormatSize] = useState("");
  const [revThicknessMm, setRevThicknessMm] = useState("");
  const [revPagesCount, setRevPagesCount] = useState("");
  const [revCabinetId, setRevCabinetId] = useState<string>(() => (cabinets[0] ? String(cabinets[0].id) : ""));
  const [revShelf, setRevShelf] = useState<number>(1);
  const [revStatus, setRevStatus] = useState<"available" | "reference_only">("available");
  const [revCopies, setRevCopies] = useState<number>(1);
  const [revNotes, setRevNotes] = useState("");
  const [approving, setApproving] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const [reanalyzeItemId, setReanalyzeItemId] = useState<number | null>(null);
  const [reanalyzeHint, setReanalyzeHint] = useState("");
  const [reanalyzeStrongModel, setReanalyzeStrongModel] = useState(false);
  const [reanalyzingQueue, setReanalyzingQueue] = useState(false);
  const [rotatingOnDisk, setRotatingOnDisk] = useState(false);
  const [revSyncFields, setRevSyncFields] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem("otzar_review_set_sync_fields_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch {}
    return {};
  });
  const [revSetSyncCount, setRevSetSyncCount] = useState<{ booksCount: number; queueCount: number } | null>(null);
  const [showRevPatternBuilder, setShowRevPatternBuilder] = useState(false);
  const [revPatternBuilderField, setRevPatternBuilderField] = useState<PatternTargetField>("title");
  const [revReprintLabel, setRevReprintLabel] = useState(false);

  const activeReviewItem =
    queueItems.find((i) => i.id === selectedQueueId) ||
    queueItems.find((i) => i.processing_status === "done") ||
    queueItems[0] ||
    null;

  const selectedRevCab = cabinets.find((c) => String(c.id) === revCabinetId) || cabinets[0];

  useEffect(() => {
    if (!revCabinetId && cabinets[0]) setRevCabinetId(String(cabinets[0].id));
  }, [cabinets]);

  useEffect(() => {
    try {
      localStorage.setItem(REV_SYNC_STORAGE_KEY, JSON.stringify(revSyncFields));
    } catch {}
  }, [revSyncFields]);

  useEffect(() => {
    const q = revSetName.trim();
    if (!q) {
      setRevExistingSet(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/books/set-details?setName=${encodeURIComponent(q)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.found && data.details) {
          const d = data.details;
          setRevExistingSet(d);
          {
            const exSetAuth = Array.isArray(d.authors) && d.authors.length > 0 ? normalizeAuthorsList(d.authors) : (d.author ? [String(d.author)] : []);
            if (exSetAuth.length > 0) setRevAuthors((prev) => (normalizeAuthorsList(prev).length > 0 ? prev : exSetAuth));
          }
          if (d.publisher) setRevPublisher((prev) => prev.trim() || d.publisher);
          if (d.pub_year) setRevPubYear((prev) => prev.trim() || d.pub_year);
          if (d.edition) setRevEdition((prev) => prev.trim() || d.edition);
          if (d.category) setRevCategory((prev) => (!prev.trim() || prev === "ספרים") ? d.category : prev);
          if (d.format_size) setRevFormatSize((prev) => prev.trim() || d.format_size);
          if (Array.isArray(d.tags) && d.tags.length > 0) {
            const sharedPulled = filterSharedSetTags(d.tags, { setName: d.set_name || revSetName, targetSubSeries: revSubSeries });
            if (sharedPulled.length > 0) {
              setRevTags((prev) => joinTagsDisplay([...sharedPulled, ...parseTagsSafe(prev)]));
            }
          }
        } else {
          setRevExistingSet(null);
        }
      } catch {
        setRevExistingSet(null);
      }
    }, 280);
    return () => clearTimeout(t);
  }, [revSetName]);

  useEffect(() => {
    const el = imgViewerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const ent of entries) {
        const { width, height } = ent.contentRect;
        if (width > 80 && height > 80) {
          setImgBoxSize({ w: Math.round(width), h: Math.round(height) });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeReviewItem?.id]);

  useEffect(() => {
    setImgNaturalSize(null);
  }, [activeReviewItem?.id, activeImageIndex]);

  useEffect(() => {
    if (!activeReviewItem) return;
    setSelectedQueueId(activeReviewItem.id);
    setRevReprintLabel(false);
    setActiveImageIndex(0);
    setImgZoom(1);
    setImgRotate(0);
    const ex = activeReviewItem.extracted;
    const exTitles = Array.isArray(ex?.titles) && ex.titles.length > 0 ? normalizeTitlesList(ex.titles) : (ex?.title ? [String(ex.title)] : (ex?.set_name ? [String(ex.set_name)] : [""]));
    setRevTitles(exTitles.length > 0 ? exTitles : [""]);
    setRevTitle(exTitles[0] || ex?.title || ex?.set_name || "");
    setRevSetName(ex?.set_name || "");
    {
      const exAuth = Array.isArray(ex?.authors) && ex.authors.length > 0 ? normalizeAuthorsList(ex.authors) : (ex?.author ? [String(ex.author)] : []);
      setRevAuthors(exAuth.length > 0 ? exAuth : [""]);
    }
    setRevVolume(ex?.volume || "");
    setRevSubSeries(ex?.sub_series || "");
    setRevSetGlobalNumber(formatHebrewGlobalRange(ex?.set_global_number, ex?.set_global_end));
    setRevCoverageRange(ex?.coverage_range || "");
    setShelfScanSortMode("scan");
    const rawVols =
      Array.isArray(ex?.volumes) && ex.volumes.length > 0
        ? ex.volumes
        : Array.isArray(activeReviewItem.spine_extracted) && activeReviewItem.spine_extracted.length > 0
        ? activeReviewItem.spine_extracted
        : [];
    setRevVolumes(
      activeReviewItem.is_shelf_set
        ? rawVols.length > 0
          ? rawVols.map((v, idx) => {
              const cleaned = normalizeShelfSetVolumeRow(
                {
                  title: (v as any).title ? String((v as any).title) : "",
                  volume: String(v.volume || ""),
                  sub_series: v.sub_series ? String(v.sub_series) : "",
                  set_global_number: v.set_global_number ?? null,
                  set_global_end: v.set_global_end ?? null,
                  notes: v.notes ? String(v.notes) : "",
                },
                { setName: ex?.set_name, baseTitle: exTitles[0] || ex?.title || "" }
              );
              return {
                title: cleaned.title || "",
                volume: cleaned.volume || "",
                sub_series: cleaned.sub_series || "",
                set_global_number: cleaned.set_global_number ?? null,
                set_global_end: cleaned.set_global_end ?? null,
                coverage_range: v.coverage_range ? String(v.coverage_range) : "",
                format_size: (v as any).format_size ? String((v as any).format_size) : "",
                pub_year: (v as any).pub_year ? String((v as any).pub_year) : "",
                copiesCount: resolveShelfVolumeCopiesCount(v.copiesCount, ex as any),
                notes: cleaned.notes ? String(cleaned.notes) : "",
                scanOrder: idx,
              };
            })
          : [{ title: "", volume: ex?.volume || "", copiesCount: resolveReviewCopiesCount(ex as any), notes: "", scanOrder: 0 }]
        : []
    );
    setUncertainShelfOrder(
      Boolean(
        activeReviewItem.is_shelf_set &&
          rawVols.length > 0 &&
          rawVols.every(
            (v: any) =>
              !String(v?.volume || "").trim() &&
              !String(v?.sub_series || "").trim() &&
              !(Number(v?.set_global_number) > 0)
          )
      )
    );
    setRevPublisher(ex?.publisher || "");
    setRevPubYear(ex?.pub_year || (rawVols.find((v: any) => v?.pub_year) as any)?.pub_year || "");
    setRevEdition(ex?.edition || "");
    const exCats = Array.isArray(ex?.categories) && ex.categories.length > 0 ? normalizeCategoriesList(ex.categories) : (ex?.category ? [String(ex.category)] : ["הלכה"]);
    setRevCategories(exCats.length > 0 ? exCats : ["הלכה"]);
    setRevCategory(exCats[0] || ex?.category || "הלכה");
    setRevTags(joinTagsDisplay(ex?.tags));
    setRevFormatSize((ex as any)?.format_size || (rawVols.find((v: any) => v?.format_size) as any)?.format_size || "");
    setRevThicknessMm("");
    setRevPagesCount("");
    setRevNotes(ex?.notes || "");
    setRevCopies(resolveReviewCopiesCount(ex as any));
    setRevStatus((ex as any)?.status === "reference_only" ? "reference_only" : "available");
    setShowRevPatternBuilder(false);
    setReanalyzeItemId(null);
    setReanalyzeHint("");
    setReanalyzeStrongModel(false);
    const resolvedLoc = resolveQueueItemLocationWithSetContext({
      defaultCabinetId: activeReviewItem.default_cabinet_id,
      defaultShelfNumber: activeReviewItem.default_shelf_number,
      extractedCabinetId: (ex as any)?._cabinet_id ?? null,
      extractedShelfNumber: (ex as any)?._shelf_number ?? null,
    });
    if (resolvedLoc.cabinetId) {
      setRevCabinetId(String(resolvedLoc.cabinetId));
    }
    if (resolvedLoc.shelfNumber) {
      setRevShelf(resolvedLoc.shelfNumber);
    }
  }, [activeReviewItem?.id, activeReviewItem?.processing_status]);

  useEffect(() => {
    if (subTab !== "ai-review" || !activeReviewItem || !revSetName.trim()) {
      setRevSetSyncCount(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch(
        `/api/books/set-sync-count?setName=${encodeURIComponent(revSetName.trim())}&excludeQueueId=${activeReviewItem.id}`
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!cancelled && d) {
            setRevSetSyncCount({
              booksCount: Number(d.booksCount || 0),
              queueCount: Number(d.queueCount || 0),
            });
          }
        })
        .catch(() => {});
    }, 240);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [subTab, activeReviewItem?.id, revSetName]);

  const handleToggleRevSyncField = (fieldKey: string, checked: boolean) => {
    setRevSyncFields((p) => {
      const next = { ...p, [fieldKey]: checked };
      try {
        localStorage.setItem(REV_SYNC_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleRotateImageOnDisk = async () => {
    if (!activeReviewItem) return;
    setRotatingOnDisk(true);
    setAiError(null);
    try {
      const imgUrl = `/api/ai-queue/image/${activeReviewItem.id}?index=${activeImageIndex}&adminToken=${encodeURIComponent(getAdminToken())}&t=${imgCacheBuster}`;
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("לא ניתן לטעון את התמונה לסיבוב"));
        el.src = imgUrl;
      });
      const srcW = img.naturalWidth || img.width || 1;
      const srcH = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, 2000 / Math.max(srcW, srcH));
      const drawW = Math.max(1, Math.round(srcW * scale));
      const drawH = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement("canvas");
      canvas.width = drawH;
      canvas.height = drawW;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(canvas.width, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, 0, 0, drawW, drawH);
      const rotatedDataUrl = canvas.toDataURL("image/jpeg", 0.9);

      const res = await fetch(`/api/ai-queue/${activeReviewItem.id}/rotate-image`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageIndex: activeImageIndex, imageBase64: rotatedDataUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בסיבוב התמונה");
      setImgRotate(0);
      setImgNaturalSize(null);
      setImgCacheBuster(Date.now());
      setReviewNotice("התמונה סובבה ב-90° ונשמרה בדיסק (מוכנה לפענוח חוזר)");
      await loadQueue();
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בסיבוב התמונה");
    } finally {
      setRotatingOnDisk(false);
    }
  };

  const handleSaveCroppedImageOnDisk = async (croppedDataUrl: string, reanalyzeAfter = false) => {
    if (!activeReviewItem) return;
    setRotatingOnDisk(true);
    setAiError(null);
    setReviewNotice(null);
    try {
      const res = await fetch(`/api/ai-queue/${activeReviewItem.id}/rotate-image`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageIndex: activeImageIndex, imageBase64: croppedDataUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בשמירת החיתוך");
      setImgRotate(0);
      setImgZoom(1);
      setImgNaturalSize(null);
      setImgCacheBuster(Date.now());
      if (reanalyzeAfter) {
        const retryRes = await fetch(`/api/ai-queue/${activeReviewItem.id}/retry`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ customPrompt: "", useStrongModel: false }),
        });
        const retryData = await retryRes.json().catch(() => ({}));
        if (!retryRes.ok) throw new Error(retryData.error || "החיתוך נשמר אך אירעה שגיאה בשליחה לפענוח מחדש");
        setReviewNotice("התמונה נחתכה, נשמרה בדיסק ונשלחה לפענוח מחדש עם AI");
      } else {
        setReviewNotice("התמונה נחתכה ונשמרה בדיסק בהצלחה");
      }
      await loadQueue();
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בשמירת חיתוך התמונה");
    } finally {
      setRotatingOnDisk(false);
    }
  };

  const handleReanalyzeQueueItem = async (
    itemId: number,
    customPrompt?: string,
    useStrongModel?: boolean
  ) => {
    setReanalyzingQueue(true);
    setAiError(null);
    setReviewNotice(null);
    try {
      const res = await fetch(`/api/ai-queue/${itemId}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customPrompt: (customPrompt || "").trim(),
          useStrongModel: Boolean(useStrongModel),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בהפעלת פענוח מחדש");
      setReanalyzeItemId(null);
      setReanalyzeHint("");
      setReanalyzeStrongModel(false);
      setReviewNotice("הפריט הוחזר לתור לפענוח מחדש תוך שמירת כל התמונות המקוריות");
      await loadQueue();
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בהפעלת פענוח מחדש");
    } finally {
      setReanalyzingQueue(false);
    }
  };

  const handleApplyBatchDetails = async () => {
    if (!activeReviewItem?.set_batch_id && !revSetName.trim()) return;
    setApplyingBatch(true);
    setReviewNotice(null);
    try {
      const res = await fetch("/api/ai-queue/batch-apply-set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId: activeReviewItem.set_batch_id,
          set_name: revSetName.trim() || revTitle.trim(),
          authors: normalizeAuthorsList(revAuthors),
          author: joinAuthorsDisplay(revAuthors),
          publisher: revPublisher.trim(),
          category: revCategories.length > 0 && revCategories[0].trim() ? revCategories[0].trim() : revCategory.trim(),
          categories: normalizeCategoriesList(revCategories.length > 0 && revCategories[0].trim() ? revCategories : [revCategory.trim()]),
          default_cabinet_id: revCabinetId ? Number(revCabinetId) : null,
          default_shelf_number: revShelf,
          format_size: revFormatSize.trim(),
          edition: revEdition.trim(),
          pub_year: revPubYear.trim(),
          tags: filterSharedSetTags(revTags, { setName: revSetName.trim(), targetSubSeries: revSubSeries.trim() }),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בהחלת פרטי הסט");
      setReviewNotice(`פרטי הסט הוחלו בהצלחה על ${data.updatedCount} פריטים במקבץ!`);
      await loadQueue();
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בהחלת פרטי הסט");
    } finally {
      setApplyingBatch(false);
    }
  };

  const handleApproveReview = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeReviewItem) return;
    const isBatchShelfSet = Boolean(activeReviewItem.is_shelf_set);
    const effectiveTitle = (revTitles.length > 0 && revTitles[0].trim()) ? revTitles[0].trim() : (revTitle.trim() || revSetName.trim());
    const normalizedVolumes = isBatchShelfSet
      ? revVolumes.map(({ scanOrder: _scanOrder, ...row }) =>
          normalizeShelfSetVolumeRow(row, {
            setName: revSetName.trim(),
            baseTitle: effectiveTitle,
          })
        )
      : [];
    const cleanedVolumes = isBatchShelfSet
      ? selectApprovableShelfSetRows(normalizedVolumes, effectiveTitle || revSetName.trim())
      : [];
    if (!isBatchShelfSet && !effectiveTitle) return;
    if (isBatchShelfSet && cleanedVolumes.length === 0) {
      setAiError(t("catalog.shelfSetMissingRowContent"));
      return;
    }
    const parsedGlobalRange = !isBatchShelfSet && revSetGlobalNumber.trim()
      ? parseGlobalNumberRangeInput(revSetGlobalNumber)
      : null;
    if (!isBatchShelfSet && revSetGlobalNumber.trim() && !parsedGlobalRange) {
      setAiError("טווח מספר כללי בסט אינו תקין (למשל: ג׳ או ד׳–ה׳)");
      return;
    }
    setApproving(true);
    setReviewNotice(null);
    setAiError(null);
    try {
      const res = await fetch(`/api/ai-queue/${activeReviewItem.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: effectiveTitle,
          titles: normalizeTitlesList(revTitles.length > 0 && revTitles[0].trim() ? revTitles : [effectiveTitle]),
          set_name: revSetName.trim(),
          sub_series: revSubSeries.trim() || null,
          set_global_number: isBatchShelfSet ? null : (parsedGlobalRange ? parsedGlobalRange.start : null),
          set_global_end: isBatchShelfSet ? null : (parsedGlobalRange ? parsedGlobalRange.end : null),
          coverage_range: revCoverageRange.trim() || null,
          authors: normalizeAuthorsList(revAuthors),
          author: joinAuthorsDisplay(revAuthors),
          volume: revVolume.trim(),
          volumes: isBatchShelfSet ? cleanedVolumes : undefined,
          publisher: revPublisher.trim(),
          pub_year: revPubYear.trim(),
          edition: revEdition.trim(),
          category: revCategories.length > 0 && revCategories[0].trim() ? revCategories[0].trim() : revCategory.trim(),
          categories: normalizeCategoriesList(revCategories.length > 0 && revCategories[0].trim() ? revCategories : [revCategory.trim()]),
          tags: parseTagsSafe(revTags),
          format_size: revFormatSize.trim(),
          thickness_mm: revThicknessMm.trim() ? Number(revThicknessMm) : null,
          pages_count: revPagesCount.trim() ? Number(revPagesCount) : null,
          cabinet_id: revCabinetId ? Number(revCabinetId) : null,
          shelf_number: revShelf,
          status: revStatus,
          copiesCount: Math.max(1, revCopies),
          reprintLabel: Boolean(activeReviewItem.source_book_barcode && revReprintLabel),
          notes: revNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה באישור");
      let syncMsg = "";
      const checkedSyncKeys = Object.entries(revSyncFields)
        .filter(([, v]) => Boolean(v))
        .map(([k]) => k);
      if (revSetName.trim() && checkedSyncKeys.length > 0) {
        const syncPayloadFields: Record<string, any> = {};
        if (revSyncFields.sub_series) syncPayloadFields.sub_series = revSubSeries.trim();
        if (revSyncFields.coverage_range) syncPayloadFields.coverage_range = revCoverageRange.trim();
        if (revSyncFields.author) {
          syncPayloadFields.authors = normalizeAuthorsList(revAuthors);
          syncPayloadFields.author = joinAuthorsDisplay(revAuthors);
        }
        if (revSyncFields.category) {
          syncPayloadFields.categories = normalizeCategoriesList(revCategories);
          syncPayloadFields.category = revCategories[0] || revCategory.trim();
        }
        if (revSyncFields.publisher) syncPayloadFields.publisher = revPublisher.trim();
        if (revSyncFields.edition) syncPayloadFields.edition = revEdition.trim();
        if (revSyncFields.pub_year) syncPayloadFields.pub_year = revPubYear.trim();
        if (revSyncFields.format_size) syncPayloadFields.format_size = revFormatSize.trim();
        if (revSyncFields.thickness_mm) syncPayloadFields.thickness_mm = revThicknessMm.trim() ? Number(revThicknessMm) : null;
        if (revSyncFields.pages_count) syncPayloadFields.pages_count = revPagesCount.trim() ? Number(revPagesCount) : null;
        if (revSyncFields.notes) syncPayloadFields.notes = revNotes.trim();
        if (revSyncFields.status) syncPayloadFields.status = revStatus;
        if (revSyncFields.tags) {
          syncPayloadFields.tags = filterSharedSetTags(revTags, { setName: revSetName.trim(), allSubSeriesInSet: revSubSeries.trim() ? [revSubSeries.trim()] : [] });
        }
        if (revSyncFields.location) {
          syncPayloadFields.cabinet_id = revCabinetId ? Number(revCabinetId) : null;
          syncPayloadFields.shelf_number = revShelf;
        }
        try {
          const sRes = await fetch("/api/books/sync-set-fields", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              setName: revSetName.trim(),
              excludeQueueId: activeReviewItem.id,
              fields: syncPayloadFields,
            }),
          });
          if (sRes.ok) {
            const sData = await sRes.json();
            syncMsg = ` · עודכנו עוד ${sData.updatedBooks || 0} ספרים במאגר ו-${sData.updatedQueue || 0} בתור`;
          }
        } catch {}
      }
      setReviewNotice(
        activeReviewItem.source_book_barcode
          ? `הספר הקיים #${data.barcodes.join(", ")} עודכן בהצלחה!${syncMsg}`
          : `הספר אושר! ברקודים: ${data.barcodes.join(", ")}${syncMsg}`
      );
      await Promise.all([loadQueue(), onReload()]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה באישור");
    } finally {
      setApproving(false);
    }
  };

  const handleRejectReview = async (id: number) => {
    await fetch(`/api/ai-queue/${id}/reject`, { method: "POST" });
    await Promise.all([loadQueue(), onReload()]);
  };

  return {
    activeReviewItem,
    selectedRevCab,
    shelfScanSortMode,
    setShelfScanSortMode,
    uncertainShelfOrder,
    setUncertainShelfOrder,
    revExistingSet,
    revIncludeLocation,
    setRevIncludeLocation,
    activeImageIndex,
    setActiveImageIndex,
    imgZoom,
    setImgZoom,
    imgRotate,
    setImgRotate,
    imgCacheBuster,
    imgNaturalSize,
    setImgNaturalSize,
    imgBoxSize,
    imgFullscreen,
    setImgFullscreen,
    isDraggingImg,
    setIsDraggingImg,
    imgViewerRef,
    imgDragRef,
    revTitles,
    setRevTitles,
    revTitle,
    setRevTitle,
    revSetName,
    setRevSetName,
    revAuthors,
    setRevAuthors,
    revVolume,
    setRevVolume,
    revSubSeries,
    setRevSubSeries,
    revSetGlobalNumber,
    setRevSetGlobalNumber,
    revCoverageRange,
    setRevCoverageRange,
    revVolumes,
    setRevVolumes,
    applyingBatch,
    revPublisher,
    setRevPublisher,
    revPubYear,
    setRevPubYear,
    revEdition,
    setRevEdition,
    revCategories,
    setRevCategories,
    setRevCategory,
    revTags,
    setRevTags,
    revFormatSize,
    setRevFormatSize,
    revThicknessMm,
    setRevThicknessMm,
    revPagesCount,
    setRevPagesCount,
    revCabinetId,
    setRevCabinetId,
    revShelf,
    setRevShelf,
    revStatus,
    setRevStatus,
    revCopies,
    setRevCopies,
    revNotes,
    setRevNotes,
    approving,
    reviewNotice,
    setReviewNotice,
    reanalyzeItemId,
    setReanalyzeItemId,
    reanalyzeHint,
    setReanalyzeHint,
    reanalyzeStrongModel,
    setReanalyzeStrongModel,
    reanalyzingQueue,
    rotatingOnDisk,
    revSyncFields,
    setRevSyncFields,
    revSetSyncCount,
    showRevPatternBuilder,
    setShowRevPatternBuilder,
    revPatternBuilderField,
    setRevPatternBuilderField,
    revReprintLabel,
    setRevReprintLabel,
    handleToggleRevSyncField,
    handleRotateImageOnDisk,
    handleSaveCroppedImageOnDisk,
    handleReanalyzeQueueItem,
    handleApplyBatchDetails,
    handleApproveReview,
    handleRejectReview,
  };
}

