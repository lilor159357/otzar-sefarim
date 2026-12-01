import React, { useEffect, useRef, useState } from "react";
import {
  Barcode,
  Camera,
  CheckCircle2,
  FolderOpen,
  ImagePlus,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
  AlertTriangle,
  Plus,
  Sparkles,
  BookCopy,
  ArrowLeftRight,
  Wand2,
  AlertCircle,
  ChevronUp,
  ChevronDown,
  Maximize2,
} from "lucide-react";
import { FORMAT_SIZE_OPTIONS, type AiQueueItem, type CabinetRow, type VolumeNotationRule } from "../types.ts";
import { RecycleBinModal } from "./RecycleBinModal.tsx";
import { filterSharedSetTags, joinTagsDisplay, parseTagsSafe } from "../../../shared/torah/tags.ts";
import { getAdminToken } from "../lib/adminSession.ts";
import { AutocompleteInput } from "./AutocompleteInput.tsx";
import { AuthorsArrayInput } from "./AuthorsArrayInput.tsx";
import { TitlesArrayInput } from "./TitlesArrayInput.tsx";
import { CategoriesArrayInput } from "./CategoriesArrayInput.tsx";
import { SetPatternBuilderModal, type PatternTargetField } from "./SetPatternBuilderModal.tsx";
import {
  suggestNextVolume,
  compareSetBooks,
  deriveTitleFromSetTemplate,
  resolveBookAuthors,
  normalizeAuthorsList,
  joinAuthorsDisplay,
  normalizeAuthorFilterKey,
  normalizeTitlesList,
  joinTitlesDisplay,
  resolveBookTitles,
  normalizeCategoriesList,
  joinCategoriesDisplay,
  resolveBookCategories,
  type CoverageVolumeSuggestion,
} from "../lib/torahUtils.ts";
import { useStrings } from "../lib/stringsContext.tsx";

interface CatalogModuleProps {
  isActive?: boolean;
  refreshTick?: number;
  cabinets: CabinetRow[];
  nextBarcode: string;
  barcodePrefix: string;
  aiModel: string;
  hasApiKey: boolean;
  volumeNotationRules?: VolumeNotationRule[];
  recycleBinCount?: number;
  onOpenBookByBarcode?: (barcode: string, editMode?: boolean) => void;
  onReload: () => Promise<void>;
}

type CatalogSubTab = "manual" | "ai-scan" | "ai-review";

const CATEGORY_SUGGESTIONS = [
  "ש״ס בבלי",
  "הלכה",
  "רמב״ם",
  "תנ״ך",
  "שו״ת",
  "מוסר ומחשבה",
  "חסידות",
  "ראשונים",
  "אחרונים",
  "מדרש ואגדה",
];

async function compressImageToJpeg(
  source: File | HTMLVideoElement,
  maxDim = 1400,
  quality = 0.82
): Promise<{ base64: string; origKb: number; compKb: number }> {
  let width = 0;
  let height = 0;
  let origBytes = 0;
  let drawTarget: CanvasImageSource;

  if (source instanceof File) {
    origBytes = source.size;
    const url = URL.createObjectURL(source);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      drawTarget = img;

      const scale = Math.min(1, maxDim / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(drawTarget, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      const base64 = dataUrl.split(",")[1] || "";
      const compBytes = Math.round((base64.length * 3) / 4);
      return {
        base64,
        origKb: Math.max(1, Math.round(origBytes / 1024)),
        compKb: Math.max(1, Math.round(compBytes / 1024)),
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    width = source.videoWidth || 1280;
    height = source.videoHeight || 720;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.drawImage(source, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const base64 = dataUrl.split(",")[1] || "";
    const compBytes = Math.round((base64.length * 3) / 4);
    return {
      base64,
      origKb: Math.max(1, Math.round((width * height) / 1024)),
      compKb: Math.max(1, Math.round(compBytes / 1024)),
    };
  }
}

export const CatalogModule: React.FC<CatalogModuleProps> = ({
  isActive = true,
  refreshTick = 0,
  cabinets,
  nextBarcode,
  barcodePrefix,
  aiModel,
  hasApiKey,
  volumeNotationRules,
  recycleBinCount = 0,
  onOpenBookByBarcode,
  onReload,
}) => {
  const { t } = useStrings();
  const [subTab, setSubTab] = useState<CatalogSubTab>("manual");

  // Manual quick catalog form state
  const [showRecycleBin, setShowRecycleBin] = useState(false);
  const [subSeries, setSubSeries] = useState("");
  const [setGlobalNumber, setSetGlobalNumber] = useState("");
  const [coverageRange, setCoverageRange] = useState("");
  const [shelfScanSortMode, setShelfScanSortMode] = useState<"scan" | "torah">("scan");
  const [now, setNow] = useState(Date.now());
  const [titles, setTitles] = useState<string[]>([""]);
  const [title, setTitle] = useState("");
  const [setName, setSetName] = useState("");
  const [authors, setAuthors] = useState<string[]>([""]);
  const [volume, setVolume] = useState("");
  const [nextVolSuggestion, setNextVolSuggestion] = useState("");
  const [publisher, setPublisher] = useState("");
  const [pubYear, setPubYear] = useState("");
  const [edition, setEdition] = useState("");
  const [categories, setCategories] = useState<string[]>(["הלכה"]);
  const [category, setCategory] = useState("הלכה");
  const [tagsText, setTagsText] = useState("");
  const [formatSize, setFormatSize] = useState("");
  const [thicknessMm, setThicknessMm] = useState("");
  const [pagesCount, setPagesCount] = useState("");
  const [cabinetId, setCabinetId] = useState<string>(() => (cabinets[0] ? String(cabinets[0].id) : ""));
  const [shelfNumber, setShelfNumber] = useState<number>(1);
  const [status, setStatus] = useState<"available" | "reference_only">("available");
  const [notes, setNotes] = useState("");
  const [copiesCount, setCopiesCount] = useState<number>(1);
  const [savingManual, setSavingManual] = useState(false);
  const [manualNotice, setManualNotice] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);

  const titleRef = useRef<HTMLInputElement>(null);
  const volumeRef = useRef<HTMLInputElement>(null);

  // AI Queue state
  const [queueItems, setQueueItems] = useState<AiQueueItem[]>([]);
  const [workerRunning, setWorkerRunning] = useState(false);
  const [uploadingAi, setUploadingAi] = useState(false);
  const [uploadMode, setUploadMode] = useState<"single_book" | "batch_books">("single_book");
  const [refreshingQueue, setRefreshingQueue] = useState(false);
  const [compressionStats, setCompressionStats] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    const hasProcessing = queueItems.some((i) => i.processing_status === "processing");
    if (!hasProcessing) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [queueItems]);

  const handleRefreshAiItem = async (id: number) => {
    try {
      const res = await fetch(`/api/ai-queue/${id}/refresh`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה ברענון");
      await loadQueue();
    } catch (err: any) {
      setAiError(err?.message || "שגיאה ברענון");
    }
  };

  // Sticky Set & Shelf-Set Capture modes (Sticky Set persisted across sessions)
  const [scanMode, setScanMode] = useState<"standard" | "shelf-set">("standard");
  const [stickySetEnabled, setStickySetEnabled] = useState<boolean>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("otzar_desktop_sticky_set_v1") || "null");
      return Boolean(saved?.enabled);
    } catch {
      return false;
    }
  });
  const [stickyBatchId, setStickyBatchId] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("otzar_desktop_sticky_set_v1") || "null");
      return saved?.batchId ? String(saved.batchId) : `batch_${Date.now()}`;
    } catch {
      return `batch_${Date.now()}`;
    }
  });
  const [stickyPresetSetName, setStickyPresetSetName] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("otzar_desktop_sticky_set_v1") || "null");
      return saved?.presetSetName ? String(saved.presetSetName) : "";
    } catch {
      return "";
    }
  });
  const [shelfTitleImages, setShelfTitleImages] = useState<Array<{ dataUrl: string; base64: string; compKb: number }>>([]);
  const [shelfSpineImages, setShelfSpineImages] = useState<Array<{ dataUrl: string; base64: string; compKb: number }>>([]);
  const [shelfCabId, setShelfCabId] = useState<string>(() => (cabinets[0] ? String(cabinets[0].id) : ""));
  const [shelfNum, setShelfNum] = useState<number>(1);
  const [shelfPresetSetName, setShelfPresetSetName] = useState("");
  const [shelfExistingSet, setShelfExistingSet] = useState<{
    set_name: string;
    count: number;
    author: string;
    publisher: string;
    cabinet_id: number | null;
    cabinet_code: string;
    shelf_number: number | null;
  } | null>(null);
  const [revExistingSet, setRevExistingSet] = useState<{
    set_name: string;
    count: number;
    author: string;
    authors?: string[];
    publisher: string;
    pub_year: string;
    edition: string;
    category: string;
    categories?: string[];
    format_size: string;
    status?: string;
    cabinet_id: number | null;
    cabinet_code: string;
    shelf_number: number | null;
    sampleBooks?: any[];
  } | null>(null);
  const [includeLocationInManualPull, setIncludeLocationInManualPull] = useState(false);
  const [manualExistingSet, setManualExistingSet] = useState<any | null>(null);
  const [revIncludeLocation, setRevIncludeLocation] = useState(false);
  const [missingSetsSummary, setMissingSetsSummary] = useState<Array<{
    setName: string;
    count: number;
    missingCount: number;
    slots: any[];
  }>>([]);
  const [volumeSuggestions, setVolumeSuggestions] = useState<CoverageVolumeSuggestion[]>([]);
  const [editedSuggestedVolumes, setEditedSuggestedVolumes] = useState<Record<string, string>>({});
  const [applyingVolumeSuggestions, setApplyingVolumeSuggestions] = useState(false);
  const [volumeSuggestionsNotice, setVolumeSuggestionsNotice] = useState<string | null>(null);
  const [missingSetsExpanded, setMissingSetsExpanded] = useState(false);
  const shelfTitleInputRef = useRef<HTMLInputElement>(null);
  const shelfSpineInputRef = useRef<HTMLInputElement>(null);

  // Webcam state (multi-page capture with preview + confirm / add another)
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraErr, setCameraErr] = useState<string | null>(null);
  const [stagedFrames, setStagedFrames] = useState<Array<{ dataUrl: string; base64: string; compKb: number }>>([]);
  const [reviewingShot, setReviewingShot] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Split Review state
  const [selectedQueueId, setSelectedQueueId] = useState<number | null>(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [imgZoom, setImgZoom] = useState(1);
  const [imgRotate, setImgRotate] = useState(0);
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
  const [revVolumes, setRevVolumes] = useState<Array<{
    volume: string;
    sub_series?: string;
    set_global_number?: number | null;
    coverage_range?: string;
    format_size?: string;
    pub_year?: string;
    copiesCount: number;
    notes?: string;
  }>>([]);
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
  const handleRotateImageOnDisk = async () => {
    if (!activeReviewItem) return;
    setRotatingOnDisk(true);
    try {
      const res = await fetch(`/api/ai-queue/${activeReviewItem.id}/rotate-image`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageIndex: activeImageIndex, degrees: 90 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בסיבוב התמונה");
      setImgRotate(0);
      setReviewNotice("התמונה סובבה ב-90° ונשמרה בדיסק (מוכנה לפענוח חוזר)");
      await loadQueue();
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בסיבוב התמונה");
    } finally {
      setRotatingOnDisk(false);
    }
  };
  const REV_SYNC_STORAGE_KEY = "otzar_review_set_sync_fields_v1";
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

  useEffect(() => {
    try {
      localStorage.setItem(REV_SYNC_STORAGE_KEY, JSON.stringify(revSyncFields));
    } catch {}
  }, [revSyncFields]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!cabinetId && cabinets[0]) setCabinetId(String(cabinets[0].id));
    if (!revCabinetId && cabinets[0]) setRevCabinetId(String(cabinets[0].id));
    if (!shelfCabId && cabinets[0]) setShelfCabId(String(cabinets[0].id));
  }, [cabinets]);

  useEffect(() => {
    try {
      localStorage.setItem(
        "otzar_desktop_sticky_set_v1",
        JSON.stringify({
          enabled: stickySetEnabled,
          batchId: stickyBatchId,
          presetSetName: stickyPresetSetName,
        })
      );
    } catch {}
  }, [stickySetEnabled, stickyBatchId, stickyPresetSetName]);

  useEffect(() => {
    const q = shelfPresetSetName.trim();
    if (!q) {
      setShelfExistingSet(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/books/set/${encodeURIComponent(q)}`);
        if (!res.ok) return;
        const data = await res.json();
        const books = Array.isArray(data.books) ? data.books : [];
        if (books.length > 0) {
          const sample = books[books.length - 1];
          const foundCabId = sample.cabinet_id ? Number(sample.cabinet_id) : null;
          const foundShelf = sample.shelf_number ? Number(sample.shelf_number) : null;
          // Auto-apply shelfExistingSet location
          if (foundCabId) setShelfCabId(String(foundCabId));
          if (foundShelf) setShelfNum(foundShelf);
          setShelfExistingSet({
            set_name: q,
            count: books.length,
            author: String(sample.author || ""),
            publisher: String(sample.publisher || ""),
            cabinet_id: foundCabId,
            cabinet_code: String(sample.cabinet_code || ""),
            shelf_number: foundShelf,
          });
        } else {
          setShelfExistingSet(null);
        }
      } catch {
        setShelfExistingSet(null);
      }
    }, 260);
    return () => clearTimeout(t);
  }, [shelfPresetSetName]);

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
          { const exSetAuth = Array.isArray(d.authors) && d.authors.length > 0 ? normalizeAuthorsList(d.authors) : (d.author ? [String(d.author)] : []); if (exSetAuth.length > 0) setRevAuthors((prev) => (normalizeAuthorsList(prev).length > 0 ? prev : exSetAuth)); }
          if (d.publisher) setRevPublisher((prev) => prev.trim() || d.publisher);
          if (d.pub_year) setRevPubYear((prev) => prev.trim() || d.pub_year);
          if (d.edition) setRevEdition((prev) => prev.trim() || d.edition);
          if (d.category) setRevCategory((prev) => (!prev.trim() || prev === "ספרים") ? d.category : prev);
          if (d.format_size) setRevFormatSize((prev) => prev.trim() || d.format_size);
          // Never silently overwrite revCabinetId or revShelf!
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

  // Check if manual setName exists in library
  useEffect(() => {
    const q = setName.trim();
    if (!q) {
      setManualExistingSet(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/books/set-details?setName=" + encodeURIComponent(q));
        if (!res.ok) return;
        const data = await res.json();
        if (data.found && data.details) {
          setManualExistingSet(data.details);
        } else {
          setManualExistingSet(null);
        }
      } catch {
        setManualExistingSet(null);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [setName]);

  const handlePullSetDetailsInManual = (d: any) => {
    if (!d) return;
    { const pulled = Array.isArray(d.authors) && d.authors.length > 0 ? normalizeAuthorsList(d.authors) : (d.author ? [String(d.author)] : []); if (pulled.length > 0) setAuthors(pulled); }
    if (d.publisher) setPublisher(d.publisher);
    if (d.pub_year) setPubYear(d.pub_year);
    if (d.edition) setEdition(d.edition);
    if (d.category || d.categories) {
      const pulledCats = Array.isArray(d.categories) && d.categories.length > 0 ? normalizeCategoriesList(d.categories) : (d.category ? [String(d.category)] : []);
      if (pulledCats.length > 0) { setCategories(pulledCats); setCategory(pulledCats[0]); }
      else if (d.category) setCategory(d.category);
    }
    if (d.format_size) setFormatSize(d.format_size);
    if (d.status) setStatus(d.status === "reference_only" ? "reference_only" : "available");
    if (includeLocationInManualPull) {
      if (d.cabinet_id) setCabinetId(String(d.cabinet_id));
      if (d.shelf_number) setShelfNumber(Number(d.shelf_number));
    }
    if (Array.isArray(d.tags) && d.tags.length > 0) {
      const sharedPulled = filterSharedSetTags(d.tags, { setName: d.set_name || setName, targetSubSeries: subSeries });
      if (sharedPulled.length > 0) {
        setTagsText((prev) => joinTagsDisplay([...sharedPulled, ...parseTagsSafe(prev)]));
      }
    }
    const derived = deriveTitleFromSetTemplate({
      setName: d.set_name,
      subSeries,
      volume,
      coverageRange,
      sampleBooks: d.sampleBooks,
    });
    if (derived) setTitle(derived);
    setManualNotice(`פרטי הסט "${d.set_name}" הוחלו בהצלחה${includeLocationInManualPull ? " (כולל מיקום)" : " (מיקום לא שונה)"}`);
  };

  const selectedManualCab = cabinets.find((c) => String(c.id) === cabinetId) || cabinets[0];
  const selectedRevCab = cabinets.find((c) => String(c.id) === revCabinetId) || cabinets[0];

  const loadMissingSetsSummary = async () => {
    try {
      const res = await fetch("/api/books/missing-sets-summary");
      if (res.ok) {
        const data = await res.json();
        setMissingSetsSummary(Array.isArray(data.missingSets) ? data.missingSets : []);
        const nextVols: CoverageVolumeSuggestion[] = Array.isArray(data.volumeSuggestions) ? data.volumeSuggestions : [];
        setVolumeSuggestions(nextVols);
        setEditedSuggestedVolumes((prev) => {
          const updated: Record<string, string> = {};
          for (const s of nextVols) {
            updated[s.barcode] = prev[s.barcode] !== undefined ? prev[s.barcode] : s.suggestedVolume;
          }
          return updated;
        });
      }
    } catch {}
  };

  const handleApplyVolumeSuggestions = async () => {
    const items = volumeSuggestions
      .map((s) => ({
        barcode: s.barcode,
        volume: String(editedSuggestedVolumes[s.barcode] ?? s.suggestedVolume).trim(),
      }))
      .filter((it) => it.barcode && it.volume);
    if (items.length === 0) return;

    setApplyingVolumeSuggestions(true);
    setVolumeSuggestionsNotice(null);
    try {
      const res = await fetch("/api/books/apply-volume-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (res.ok) {
        const data = await res.json();
        setVolumeSuggestionsNotice(`הושלמו ונשמרו ${Number(data.updatedCount || items.length)} מספרי חלקים בהצלחה`);
        await loadMissingSetsSummary();
        await onReload();
      }
    } catch {} finally {
      setApplyingVolumeSuggestions(false);
    }
  };

  const handleIgnoreMissingSlotInSummary = async (key: string) => {
    try {
      await fetch("/api/books/ignore-missing-volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, ignore: true }),
      });
      await loadMissingSetsSummary();
    } catch {}
  };

  const handleIgnoreMultipleMissingSlots = async (keys: string[]) => {
    if (!Array.isArray(keys) || keys.length === 0) return;
    try {
      await fetch("/api/books/ignore-missing-volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys, ignore: true }),
      });
      await loadMissingSetsSummary();
    } catch {}
  };

  const loadQueue = async () => {
    try {
      const res = await fetch("/api/ai-queue?approval=pending");
      if (res.ok) {
        const data = await res.json();
        setQueueItems(data.items || []);
        setWorkerRunning(Boolean(data.workerRunning));
      }
    } catch {}
    void loadMissingSetsSummary();
  };

  useEffect(() => {
    void loadQueue();
  }, []);

  useEffect(() => {
    if (isActive) {
      void loadMissingSetsSummary();
    }
  }, [isActive, refreshTick]);

  // Poll while worker or pending items active
  useEffect(() => {
    const hasPendingOrProcessing = queueItems.some(
      (i) => i.processing_status === "pending" || i.processing_status === "processing"
    );
    if (!workerRunning && !hasPendingOrProcessing) return;
    const timer = setInterval(() => {
      void loadQueue();
    }, 1800);
    return () => clearInterval(timer);
  }, [workerRunning, queueItems]);

  // Keep Split Review form synced when selectedQueueId changes
  const activeReviewItem =
    queueItems.find((i) => i.id === selectedQueueId) ||
    queueItems.find((i) => i.processing_status === "done") ||
    queueItems[0] ||
    null;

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
    { const exAuth = Array.isArray(ex?.authors) && ex.authors.length > 0 ? normalizeAuthorsList(ex.authors) : (ex?.author ? [String(ex.author)] : []); setRevAuthors(exAuth.length > 0 ? exAuth : [""]); }
    setRevVolume(ex?.volume || "");
    setRevSubSeries(ex?.sub_series || "");
    setRevSetGlobalNumber(ex?.set_global_number != null ? String(ex.set_global_number) : "");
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
          ? rawVols.map((v) => ({
              volume: String(v.volume || ""),
              sub_series: v.sub_series ? String(v.sub_series) : "",
              set_global_number: v.set_global_number ?? null,
              coverage_range: v.coverage_range ? String(v.coverage_range) : "",
              format_size: (v as any).format_size ? String((v as any).format_size) : "",
              pub_year: (v as any).pub_year ? String((v as any).pub_year) : "",
              copiesCount: Math.max(1, Number(v.copiesCount) || 1),
              notes: v.notes ? String(v.notes) : "",
            }))
          : [{ volume: ex?.volume || "חלק א׳", copiesCount: 1, notes: "" }]
        : []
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
    setRevCopies(1);
    setRevStatus((ex as any)?.status === "reference_only" ? "reference_only" : "available");
    setShowRevPatternBuilder(false);
    setReanalyzeItemId(null);
    setReanalyzeHint("");
    setReanalyzeStrongModel(false);
    if (activeReviewItem.default_cabinet_id) {
      setRevCabinetId(String(activeReviewItem.default_cabinet_id));
    } else if ((ex as any)?._cabinet_id) {
      setRevCabinetId(String((ex as any)._cabinet_id));
    }
    if (activeReviewItem.default_shelf_number) {
      setRevShelf(activeReviewItem.default_shelf_number);
    } else if ((ex as any)?._shelf_number) {
      setRevShelf(Number((ex as any)._shelf_number));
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

  const renderRevSyncCheckbox = (fieldKey: string) => {
    if (!revSetName.trim()) return null;
    return (
      <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--otzar-accent)] cursor-pointer select-none">
        <input
          type="checkbox"
          checked={Boolean(revSyncFields[fieldKey])}
          onChange={(e) => {
            const checked = e.target.checked;
            setRevSyncFields((p) => {
              const next = { ...p, [fieldKey]: checked };
              try {
                localStorage.setItem(REV_SYNC_STORAGE_KEY, JSON.stringify(next));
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

  // Cleanup webcam when leaving tab or closing
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const nextNum = Number.parseInt(nextBarcode || "100001", 10) || 100001;
  const previewStart = barcodePrefix + String(nextNum);
  const previewEnd = barcodePrefix + String(nextNum + Math.max(1, copiesCount) - 1);

  const handleSaveManual = async (keepForNextVolume: boolean) => {
    const effManualTitle = titles.length > 0 && titles[0].trim() ? titles[0].trim() : title.trim();
    if (!effManualTitle) {
      setManualError(t("errors.bookTitleRequired"));
      return;
    }
    setSavingManual(true);
    setManualError(null);
    setManualNotice(null);

    try {
      const res = await fetch("/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: effManualTitle,
          titles: normalizeTitlesList(titles.length > 0 && titles[0].trim() ? titles : [effManualTitle]),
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
          category: categories.length > 0 && categories[0].trim() ? categories[0].trim() : category.trim(),
          categories: normalizeCategoriesList(categories.length > 0 && categories[0].trim() ? categories : [category.trim()]),
          tags: parseTagsSafe(tagsText),
          format_size: formatSize.trim(),
          thickness_mm: thicknessMm.trim() ? Number(thicknessMm) : null,
          pages_count: pagesCount.trim() ? Number(pagesCount) : null,
          cabinet_id: cabinetId ? Number(cabinetId) : null,
          shelf_number: shelfNumber,
          notes: notes.trim(),
          status,
          copiesCount: Math.max(1, copiesCount),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בשמירת הספר");

      setManualNotice(
        `נשמר בהצלחה! נוצרו ברקודים: ${data.barcodes.join(", ")} (התווספו לתור המדבקות)`
      );
      setCopiesCount(1);
      if (keepForNextVolume) {
        const nextSuggested = suggestNextVolume(volume);
        setTagsText((prev) => joinTagsDisplay(filterSharedSetTags(prev, { setName: setName.trim(), allSubSeriesInSet: subSeries.trim() ? [subSeries.trim()] : [] })));
        setVolume("");
        setNextVolSuggestion(nextSuggested);
        setTimeout(() => volumeRef.current?.focus(), 40);
      } else {
        setTitle("");
        setSetName("");
        setSubSeries("");
        setSetGlobalNumber("");
        setCoverageRange("");
        setAuthors([""]);
        setVolume("");
        setNextVolSuggestion("");
        setPublisher("");
        setPubYear("");
        setEdition("");
        setTagsText("");
        setFormatSize("");
        setThicknessMm("");
        setPagesCount("");
        setNotes("");
        setTimeout(() => titleRef.current?.focus(), 40);
      }
      await onReload();
    } catch (err: any) {
      setManualError(err?.message || "שגיאה בשמירה");
    } finally {
      setSavingManual(false);
    }
  };

  // Upload batch images with client-side compression
  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) {
      setAiError("לא נבחרו קבצי תמונה תקינים");
      return;
    }
    setUploadingAi(true);
    setAiError(null);
    setCompressionStats(null);

    try {
      let totalOrig = 0;
      let totalComp = 0;
      const compressedItems: Array<{ filename: string; imageBase64: string; mimeType: string }> = [];

      for (const file of files) {
        const res = await compressImageToJpeg(file, 1400, 0.82);
        totalOrig += res.origKb;
        totalComp += res.compKb;
        compressedItems.push({
          filename: file.name,
          imageBase64: res.base64,
          mimeType: "image/jpeg",
        });
      }

      const payloadItems =
        uploadMode === "single_book" && compressedItems.length > 1
          ? [
              {
                images: compressedItems.map((c) => ({
                  imageBase64: c.imageBase64,
                  mimeType: c.mimeType,
                })),
              },
            ]
          : compressedItems;
      const resp = await fetch("/api/ai-queue/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: payloadItems,
          autoProcess: hasApiKey,
          set_batch_id: stickySetEnabled ? stickyBatchId : null,
          preset_set_name: stickySetEnabled ? stickyPresetSetName.trim() : "",
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "שגיאה בהעלאה");

      setCompressionStats(
        `נקלטו ${data.count} תמונות ונדחסו מ-${totalOrig} KB ל-${totalComp} KB (חיסכון של ${Math.max(
          0,
          Math.round((1 - totalComp / Math.max(1, totalOrig)) * 100)
        )}%)`
      );
      await Promise.all([loadQueue(), onReload()]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בדחיסה או בהעלאה");
    } finally {
      setUploadingAi(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (folderInputRef.current) folderInputRef.current.value = "";
    }
  };

  const startWebcam = async () => {
    setCameraErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setCameraErr(
        "לא ניתן לגשת למצלמה. אם דחית בטעות הרשאת מצלמה: לחץ על תפריט ⋯ בפינת החלון ← הגדרות/הרשאות אתר ← מצלמה ← אפשר (או פתח http://127.0.0.1:4747 בדפדפן רגיל ואשר ליד שורת הכתובת)."
      );
    }
  };

  const stopWebcam = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setStagedFrames([]);
    setReviewingShot(false);
    setCameraOpen(false);
  };

  const captureFrameToStage = async () => {
    if (!videoRef.current) return;
    setAiError(null);
    try {
      const { base64, compKb } = await compressImageToJpeg(videoRef.current, 1400, 0.84);
      const dataUrl = `data:image/jpeg;base64,${base64}`;
      setStagedFrames((prev) => [...prev, { dataUrl, base64, compKb }]);
      setReviewingShot(true);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בצילום מהמצלמה");
    }
  };

  const retakeLastStagedFrame = () => {
    setStagedFrames((prev) => prev.slice(0, -1));
    setReviewingShot(false);
  };

  const confirmStagedBookToQueue = async () => {
    if (stagedFrames.length === 0) return;
    setUploadingAi(true);
    setAiError(null);
    try {
      const totalKb = stagedFrames.reduce((sum, f) => sum + f.compKb, 0);
      const count = stagedFrames.length;
      const res = await fetch("/api/ai-queue/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [
            {
              images: stagedFrames.map((f) => ({
                imageBase64: f.base64,
                mimeType: "image/jpeg",
              })),
            },
          ],
          autoProcess: hasApiKey,
          set_batch_id: stickySetEnabled ? stickyBatchId : null,
          preset_set_name: stickySetEnabled ? stickyPresetSetName.trim() : "",
        }),
      });
      if (!res.ok) throw new Error("שגיאה בשליחת הצילומים לתור");
      setCompressionStats(
        count > 1
          ? `נקלט ספר עם ${count} דפים (${totalKb} KB) ונשלח לתור הפענוח`
          : `תמונת השער צולמה, נדחסה ל-${totalKb} KB ונשלחה לתור הפענוח`
      );
      setStagedFrames([]);
      setReviewingShot(false);
      await Promise.all([loadQueue(), onReload()]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בשליחה לתור הפענוח");
    } finally {
      setUploadingAi(false);
    }
  };

  const handlePickShelfTitleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = Math.max(0, 4 - shelfTitleImages.length);
    if (remaining === 0) {
      setAiError("ניתן לצרף עד 4 תמונות שער ופרטים לכל היותר");
      return;
    }
    const files = Array.from(fileList)
      .filter((f) => f.type.startsWith("image/"))
      .slice(0, remaining);
    if (files.length === 0) return;
    setUploadingAi(true);
    setAiError(null);
    try {
      const next: Array<{ dataUrl: string; base64: string; compKb: number }> = [];
      for (const f of files) {
        const res = await compressImageToJpeg(f, 1400, 0.82);
        next.push({ dataUrl: `data:image/jpeg;base64,${res.base64}`, base64: res.base64, compKb: res.compKb });
      }
      setShelfTitleImages((prev) => [...prev, ...next].slice(0, 4));
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בטעינת תמונות השער");
    } finally {
      setUploadingAi(false);
      if (shelfTitleInputRef.current) shelfTitleInputRef.current.value = "";
    }
  };

  const handlePickShelfSpineFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    setUploadingAi(true);
    setAiError(null);
    try {
      const next: Array<{ dataUrl: string; base64: string; compKb: number }> = [];
      for (const f of files) {
        const res = await compressImageToJpeg(f, 1400, 0.82);
        next.push({ dataUrl: `data:image/jpeg;base64,${res.base64}`, base64: res.base64, compKb: res.compKb });
      }
      setShelfSpineImages((prev) => [...prev, ...next]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בטעינת תמונות השדרות");
    } finally {
      setUploadingAi(false);
      if (shelfSpineInputRef.current) shelfSpineInputRef.current.value = "";
    }
  };

  const handleSubmitShelfSet = async () => {
    const hasPreset = shelfPresetSetName.trim().length > 0;
    if (shelfTitleImages.length === 0 && !hasPreset) {
      setAiError("יש לצרף לפחות תמונת שער אחת, או לבחור שם סט קיים להמשך");
      return;
    }
    if (shelfTitleImages.length === 0 && shelfSpineImages.length === 0) {
      setAiError("בהמשך סט קיים ללא שער יש לצרף לפחות תמונת שדרות אחת");
      return;
    }
    setUploadingAi(true);
    setAiError(null);
    setCompressionStats(null);
    try {
      const res = await fetch("/api/ai-queue/upload-shelf-set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titleImages: shelfTitleImages.map((t) => ({ imageBase64: t.base64, mimeType: "image/jpeg" })),
          spineImages: shelfSpineImages.map((sp) => ({ imageBase64: sp.base64, mimeType: "image/jpeg" })),
          default_cabinet_id: shelfCabId ? Number(shelfCabId) : null,
          default_shelf_number: shelfNum,
          set_batch_id: stickySetEnabled ? stickyBatchId : null,
          preset_set_name: shelfPresetSetName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בשליחת הסט לתור");
      setCompressionStats(
        `סט מהמדף נשלח לפענוח (${shelfTitleImages.length} שער/פרטים + ${shelfSpineImages.length} תמונות שדרות)`
      );
      setShelfTitleImages([]);
      setShelfSpineImages([]);
      setShelfPresetSetName("");
      await Promise.all([loadQueue(), onReload()]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בשליחת הסט מהמדף");
    } finally {
      setUploadingAi(false);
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
    const cleanedVolumes = revVolumes.filter((v) => v.volume.trim() || (v.sub_series || "").trim());
    const effectiveTitle = (revTitles.length > 0 && revTitles[0].trim()) ? revTitles[0].trim() : (revTitle.trim() || revSetName.trim());
    if (!isBatchShelfSet && !effectiveTitle) return;
    if (isBatchShelfSet && cleanedVolumes.length === 0) {
      setAiError("יש להגדיר לפחות כרך או תת-סדרה אחת בטבלת הסט לפני אישור");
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
          set_global_number: revSetGlobalNumber.trim() ? Number(revSetGlobalNumber) : null,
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
        if (revSyncFields.author) { syncPayloadFields.authors = normalizeAuthorsList(revAuthors); syncPayloadFields.author = joinAuthorsDisplay(revAuthors); }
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

  const doneCount = queueItems.filter((i) => i.processing_status === "done").length;
  const pendingCount = queueItems.filter(
    (i) => i.processing_status === "pending" || i.processing_status === "processing"
  ).length;
  const errorCount = queueItems.filter((i) => i.processing_status === "error").length;

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("catalog.pageTitle")}</h1>
          <p className="text-sm text-[var(--otzar-text-muted)]">
            {t("catalog.pageSubtitle")}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowRecycleBin(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)] text-xs font-semibold cursor-pointer"
          >
            <Trash2 className="w-4 h-4 text-[var(--otzar-accent)]" />
            <span>סל מחזור</span>
            {recycleBinCount > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full bg-[var(--otzar-accent)] text-white text-[10px] font-bold tabular-nums">
                {recycleBinCount}
              </span>
            ) : null}
          </button>
          <div className="px-3.5 py-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs flex items-center gap-3">
            <span className="text-[var(--otzar-text-muted)]">{t("catalog.nextBarcodeLabel")}</span>
            <strong className="font-mono text-sm tabular-nums text-[var(--otzar-accent)]">{previewStart}</strong>
          </div>
        </div>
      </div>

      {volumeSuggestionsNotice && (
        <div className="p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{volumeSuggestionsNotice}</span>
          </div>
          <button type="button" onClick={() => setVolumeSuggestionsNotice(null)} className="cursor-pointer hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Collapsible missing volumes + coverage-inferred volume suggestions banner */}
      {(missingSetsSummary.length > 0 || volumeSuggestions.length > 0) && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 overflow-hidden text-xs">
          <button
            type="button"
            onClick={() => setMissingSetsExpanded((p) => !p)}
            className="w-full text-right flex items-center justify-between p-3 cursor-pointer hover:bg-amber-100/50 dark:hover:bg-amber-900/30 transition-colors select-none"
          >
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-bold">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {missingSetsSummary.length > 0
                  ? `זוהו ${missingSetsSummary.length} סטים עם כרכים חסרים או אזהרות (${missingSetsSummary.reduce((acc, s) => acc + s.missingCount, 0)} פריטים)`
                  : ""}
                {missingSetsSummary.length > 0 && volumeSuggestions.length > 0 ? " · " : ""}
                {volumeSuggestions.length > 0
                  ? `זוהו ${volumeSuggestions.length} ספרים להשלמת חלק לפי טווח`
                  : ""}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-semibold">
              <span>{missingSetsExpanded ? "כווץ רשימה" : "הצג פירוט ופעולות"}</span>
              {missingSetsExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </div>
          </button>
          {missingSetsExpanded && (
            <div className="p-3 pt-0 border-t border-amber-200 dark:border-amber-900 divide-y divide-amber-200 dark:divide-amber-900">
              {volumeSuggestions.length > 0 && (
                <div className="py-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-amber-950 dark:text-amber-100">
                        הצעות להשלמת מספרי חלקים לפי טווח דפים / פרקים ({volumeSuggestions.length})
                      </div>
                      <div className="text-[11px] text-[var(--otzar-text-muted)]">
                        ניתן לערוך כל מספר חלק מוצע לפני לחיצה על שמירה.
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={applyingVolumeSuggestions}
                      onClick={() => void handleApplyVolumeSuggestions()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] text-white font-bold text-xs cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {applyingVolumeSuggestions
                          ? "שומר חלקים..."
                          : `השלם ושמור מספרי חלקים (${volumeSuggestions.length})`}
                      </span>
                    </button>
                  </div>
                  {Array.from(new Set(volumeSuggestions.map((s) => s.startWarning).filter(Boolean))).map((warnMsg) => (
                    <div
                      key={warnMsg}
                      className="px-2.5 py-1.5 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50/90 dark:bg-orange-950/30 text-orange-900 dark:text-orange-200 text-[11px] font-medium flex items-center gap-1.5"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                      <span>{warnMsg}</span>
                    </div>
                  ))}
                  <div className="space-y-1.5">
                    {volumeSuggestions.map((s) => (
                      <div
                        key={s.barcode}
                        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-black/30 border border-amber-300 dark:border-amber-800"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <button
                            type="button"
                            onClick={() => onOpenBookByBarcode?.(s.barcode, true)}
                            className="font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                            title="פתח ספר זה לעריכה"
                          >
                            #{s.barcode}
                          </button>
                          <span className="font-semibold text-amber-950 dark:text-amber-100">
                            {s.title || s.subSeries || s.setName}
                          </span>
                          <span className="text-[11px] text-[var(--otzar-text-muted)]">
                            {s.setName}
                            {s.subSeries ? ` · ${s.subSeries}` : ""}
                            {s.coverageRange ? ` · טווח: ${s.coverageRange}` : ""}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] text-[var(--otzar-text-muted)]">השלם חלק:</span>
                          <input
                            type="text"
                            value={editedSuggestedVolumes[s.barcode] ?? s.suggestedVolume}
                            onChange={(e) =>
                              setEditedSuggestedVolumes((prev) => ({
                                ...prev,
                                [s.barcode]: e.target.value,
                              }))
                            }
                            className="w-28 px-2 py-1 rounded border border-amber-300 dark:border-amber-700 bg-[var(--otzar-bg)] text-xs font-bold"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {missingSetsSummary.map((ms) => {
                const allSetKeys = (ms.slots || []).map((sl: any) => sl.key).filter(Boolean);
                const anomalySlots = (ms.slots || []).filter((sl: any) => sl.kind === "anomaly");
                const normalSlots = (ms.slots || []).filter((sl: any) => sl.kind !== "anomaly");
                const bySubMap = new Map<string, any[]>();
                for (const sl of normalSlots) {
                  const subKey = String(sl.subSeries || "");
                  const arr = bySubMap.get(subKey) || [];
                  arr.push(sl);
                  bySubMap.set(subKey, arr);
                }
                const provenanceBooks = Array.from(
                  new Map(
                    (ms.slots || [])
                      .filter((sl: any) => sl.sourceBookBarcode)
                      .map((sl: any) => [sl.sourceBookBarcode, { barcode: sl.sourceBookBarcode, title: sl.sourceBookTitle }])
                  ).values()
                );

                return (
                  <div key={ms.setName} className="py-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-amber-950 dark:text-amber-100">{ms.setName}</strong>
                        <span className="text-[var(--otzar-text-muted)] tabular-nums">({ms.count} כרכים קיימים)</span>
                        {provenanceBooks.length > 0 && (
                          <span className="text-[11px] text-[var(--otzar-text-muted)] inline-flex flex-wrap items-center gap-1.5">
                            <span>· נגזר מהספר:</span>
                            {provenanceBooks.slice(0, 3).map((pb: any, idx: number) => (
                              <button
                                key={pb.barcode}
                                type="button"
                                onClick={() => onOpenBookByBarcode?.(pb.barcode, true)}
                                className="text-[var(--otzar-accent)] hover:underline cursor-pointer font-semibold tabular-nums"
                                title="פתח ספר זה לעריכה"
                              >
                                {idx > 0 ? ", " : ""}{pb.title || "ספר"} (#{pb.barcode})
                              </button>
                            ))}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleIgnoreMultipleMissingSlots(allSetKeys)}
                        className="px-2.5 py-1 rounded border border-amber-400 dark:border-amber-700 bg-white dark:bg-black/30 text-[11px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 cursor-pointer"
                      >
                        התעלם מחוסרים בסדרה זו ({allSetKeys.length})
                      </button>
                    </div>

                    {anomalySlots.length > 0 && (
                      <div className="space-y-1.5">
                        {anomalySlots.map((slot: any) => (
                          <div
                            key={slot.key}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-950 dark:text-orange-200"
                          >
                            <div className="flex items-center gap-2">
                              <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0" />
                              <span className="font-semibold">
                                {slot.anomalyMessage || `טעות מספור אפשרית בספר #${slot.sourceBookBarcode || ""}`}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              {slot.sourceBookBarcode && (
                                <button
                                  type="button"
                                  onClick={() => onOpenBookByBarcode?.(slot.sourceBookBarcode, true)}
                                  className="px-2.5 py-1 rounded bg-orange-600 text-white font-bold hover:bg-orange-700 cursor-pointer text-[11px]"
                                >
                                  פתח ספר #{slot.sourceBookBarcode} לתיקון
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleIgnoreMissingSlotInSummary(slot.key)}
                                className="px-2 py-1 rounded border border-orange-300 dark:border-orange-700 bg-white dark:bg-black/30 text-[11px] font-semibold cursor-pointer"
                              >
                                התעלם
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {normalSlots.length > 0 && (
                      <div className="space-y-2">
                        {Array.from(bySubMap.entries()).map(([subKey, subSlots]) => {
                          const subKeys = subSlots.map((s: any) => s.key).filter(Boolean);
                          const subProv = Array.from(
                            new Map(
                              subSlots
                                .filter((s: any) => s.sourceBookBarcode)
                                .map((s: any) => [s.sourceBookBarcode, { barcode: s.sourceBookBarcode, title: s.sourceBookTitle }])
                            ).values()
                          );
                          return (
                            <div key={subKey || "__root"} className="space-y-1.5">
                              {(subKey || bySubMap.size > 1) && (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <div className="flex flex-wrap items-center gap-1.5 text-amber-950 dark:text-amber-100">
                                    <span className="font-bold">{subKey || "רצף הסט הכללי"}</span>
                                    {subProv[0] && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenBookByBarcode?.(subProv[0].barcode, true)}
                                        className="text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                                      >
                                        · מתוך #{subProv[0].barcode} ({subProv[0].title || "ערוך ספר"})
                                      </button>
                                    )}
                                  </div>
                                  {bySubMap.size > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleIgnoreMultipleMissingSlots(subKeys)}
                                      className="text-[11px] font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                                    >
                                      התעלם מתת-סדרה ({subKeys.length})
                                    </button>
                                  )}
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-2">
                                {subSlots.map((slot: any) => (
                                  <span
                                    key={slot.key}
                                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-white dark:bg-black/30 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200"
                                    title={slot.sourceBookBarcode ? `נגזר מספר #${slot.sourceBookBarcode} (${slot.sourceBookTitle || ""})` : undefined}
                                  >
                                    <span>
                                      חסר: {slot.subSeries ? `${slot.subSeries} · ` : ""}{slot.suggestedVolume || `כרך ${slot.index}`}
                                    </span>
                                    {slot.sourceBookBarcode && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenBookByBarcode?.(slot.sourceBookBarcode, true)}
                                        className="text-[10px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                                        title={`פתח ספר מקור: ${slot.sourceBookTitle || ""} (#${slot.sourceBookBarcode})`}
                                      >
                                        (#{slot.sourceBookBarcode})
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleIgnoreMissingSlotInSummary(slot.key)}
                                      className="text-[10px] text-[var(--otzar-accent)] hover:underline cursor-pointer font-bold mr-1"
                                      title="התעלם מחוסר זה בסט"
                                    >
                                      התעלם
                                    </button>
                                  </span>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] w-fit">
        {[
          { id: "manual", label: t("catalog.quickCatalogTab"), icon: Layers },
          { id: "ai-scan", label: t("catalog.aiScanTabCount", { count: queueItems.length }), icon: Camera },
          { id: "ai-review", label: t("catalog.aiReviewTabCount", { count: doneCount }), icon: CheckCircle2 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as CatalogSubTab)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium cursor-pointer transition-colors ${
                active
                  ? "bg-[var(--otzar-accent)] text-white"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: MANUAL FAST CATALOG */}
      {subTab === "manual" && (
        <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-5 space-y-4">
          {manualNotice && (
            <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{manualNotice}</span>
            </div>
          )}
          {manualError && (
            <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm">{manualError}</div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 text-sm">
            <div className="md:col-span-4">
              <TitlesArrayInput
                label="שם הספר *"
                values={titles}
                onChange={(next) => {
                  setTitles(next);
                  setTitle(next[0] || "");
                }}
                volumeValue={volume}
                subSeriesValue={subSeries}
                setNameValue={setName}
                placeholder="למשל: קצות החושן"
                required
              />
            </div>

            <div className="md:col-span-3 space-y-1.5">
              <AutocompleteInput
                label="שם הסט / סדרה (אופציונלי)"
                field="set_name"
                value={setName}
                onChange={setSetName}
                placeholder="למשל: ש״ס וילנא / משנה ברורה"
              />
              {setName.trim() && manualExistingSet && (
                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    נמצא סט קיים ({manualExistingSet.count} כרכים)
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeLocationInManualPull}
                        onChange={(e) => setIncludeLocationInManualPull(e.target.checked)}
                        className="rounded accent-emerald-600"
                      />
                      <span>כלול מיקום</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => handlePullSetDetailsInManual(manualExistingSet)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer text-xs transition-colors shadow-sm"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>משוך פרטי סט</span>
                    </button>
                  </div>
                </div>
              )}
              {setName.trim() && !manualExistingSet && (
                <div className="text-[11px] text-[var(--otzar-text-muted)] italic">
                  סט חדש (טרם נוספו כרכים בשם זה)
                </div>
              )}
            </div>

            <div className="md:col-span-3">
              <AuthorsArrayInput
                label="מחבר / מפרש"
                values={authors}
                onChange={setAuthors}
                placeholder="למשל: רבי אריה לייב הלר"
              />
            </div>

            <div className="md:col-span-3">
              <AutocompleteInput
                label="תת-סדרה / מסכת / חלק ראשי בסט"
                field="sub_series"
                value={subSeries}
                onChange={setSubSeries}
                placeholder="למשל: אורח חיים / מסכת שבת"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="cat-manual-volume" className="block text-xs font-medium mb-1">כרך / פורמט סימון</label>
              <input
                id="cat-manual-volume"
                ref={volumeRef}
                type="text"
                value={volume}
                onChange={(e) => {
                  setVolume(e.target.value);
                  if (nextVolSuggestion) setNextVolSuggestion("");
                }}
                placeholder="למשל: חלק א׳ / ** / •"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="cat-manual-set-global-number" className="block text-xs font-medium mb-1">מספר כרך כללי בסט</label>
              <input
                id="cat-manual-set-global-number"
                type="number"
                min={1}
                value={setGlobalNumber}
                onChange={(e) => setSetGlobalNumber(e.target.value)}
                placeholder="למשל: 3 מתוך 50"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </div>

            <div className="md:col-span-5">
              <label htmlFor="cat-manual-coverage" className="block text-xs font-medium mb-1">טווח סימנים / דפים / פרקים</label>
              <input
                id="cat-manual-coverage"
                type="text"
                value={coverageRange}
                onChange={(e) => setCoverageRange(e.target.value)}
                placeholder="למשל: סימנים א-קכז / דפים ב-מה"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
              {nextVolSuggestion && (
                <button
                  type="button"
                  onClick={() => {
                    setVolume(nextVolSuggestion);
                    setNextVolSuggestion("");
                    setTimeout(() => volumeRef.current?.focus(), 20);
                  }}
                  className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-300/70 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  הצעה לכרך הבא: {nextVolSuggestion}
                </button>
              )}
            </div>

            <div className="md:col-span-3">
              <CategoriesArrayInput
                label="קטגוריה"
                values={categories}
                onChange={(next) => {
                  setCategories(next);
                  setCategory(next[0] || "");
                }}
                placeholder="הלכה / ש״ס בבלי..."
              />
            </div>

            <div className="md:col-span-3">
              <AutocompleteInput
                label="הוצאה / מכון"
                field="publisher"
                value={publisher}
                onChange={setPublisher}
                placeholder="מכון ירושלים / פלדהיים..."
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="cat-manual-edition" className="block text-xs font-medium mb-1">מהדורה (אופציונלי)</label>
              <input
                id="cat-manual-edition"
                type="text"
                value={edition}
                onChange={(e) => setEdition(e.target.value)}
                placeholder="למשל: מהדורה מתוקנת / מורחבת"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="cat-manual-pub-year" className="block text-xs font-medium mb-1">שנת הוצאה (אופציונלי)</label>
              <input
                id="cat-manual-pub-year"
                type="text"
                value={pubYear}
                onChange={(e) => setPubYear(e.target.value)}
                placeholder="למשל: תשפ״ד / 2024"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
            </div>

            <div className="md:col-span-6">
              <label htmlFor="cat-manual-tags" className="block text-xs font-medium mb-1">תגיות חיפוש וכינויים (מופרדות בפסיק)</label>
              <input
                id="cat-manual-tags"
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="למשל: חושן משפט, קצוה״ח, ממון, פוסקים"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
            </div>

            <div className="md:col-span-4">
              <label htmlFor="cat-manual-format-size" className="block text-xs font-medium mb-1">גודל / פורמט (אופציונלי — למידוף)</label>
              <input
                id="cat-manual-format-size"
                list="otzar-format-sizes-cat"
                value={formatSize}
                onChange={(e) => setFormatSize(e.target.value)}
                placeholder="רגיל / גדול (פוליו) / כיס"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
              <datalist id="otzar-format-sizes-cat">
                {FORMAT_SIZE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
            </div>

            <div className="md:col-span-4">
              <label htmlFor="cat-manual-thickness-mm" className="block text-xs font-medium mb-1">עובי שדרה במ״מ (אופציונלי)</label>
              <input
                id="cat-manual-thickness-mm"
                type="number"
                min={1}
                max={300}
                step="0.5"
                value={thicknessMm}
                onChange={(e) => setThicknessMm(e.target.value)}
                placeholder="למשל: 35"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </div>

            <div className="md:col-span-4">
              <label htmlFor="cat-manual-pages-count" className="block text-xs font-medium mb-1">מספר עמודים (אופציונלי)</label>
              <input
                id="cat-manual-pages-count"
                type="number"
                min={1}
                max={10000}
                value={pagesCount}
                onChange={(e) => setPagesCount(e.target.value)}
                placeholder="למשל: 420"
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="cat-manual-cabinet-id" className="block text-xs font-medium mb-1">ארון במפה</label>
              <select
                id="cat-manual-cabinet-id"
                value={cabinetId}
                onChange={(e) => {
                  setCabinetId(e.target.value);
                  setShelfNumber(1);
                }}
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                {cabinets.map((c) => (
                  <option key={c.id} value={c.id}>
                    ארון {c.code} ({c.main_subject})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">
                מדף (1–{selectedManualCab?.shelves_count || 6})
              </label>
              <input
                type="number"
                min={1}
                max={selectedManualCab?.shelves_count || 20}
                value={shelfNumber}
                onChange={(e) => setShelfNumber(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="cat-manual-status" className="block text-xs font-medium mb-1">סטטוס השאלה</label>
              <select
                id="cat-manual-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as "available" | "reference_only")}
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                <option value="available">זמין להשאלה</option>
                <option value="reference_only">לעיון בלבד</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label htmlFor="cat-manual-copies" className="block text-xs font-medium mb-1">כמות עותקים זהים</label>
              <div className="flex items-center gap-2">
                <input
                  id="cat-manual-copies"
                  type="number"
                  min={1}
                  max={100}
                  value={copiesCount}
                  onChange={(e) => setCopiesCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                  className="w-24 px-3 py-2 rounded-lg border-2 border-[var(--otzar-border)] bg-[var(--otzar-surface)] font-bold tabular-nums text-center"
                />
                <span className="text-xs text-[var(--otzar-text-muted)] font-mono tabular-nums">
                  {copiesCount > 1 ? `${previewStart}–${previewEnd}` : previewStart}
                </span>
              </div>
            </div>

            <div className="md:col-span-2">
              <label htmlFor="cat-manual-notes" className="block text-xs font-medium mb-1">הערות</label>
              <input
                id="cat-manual-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--otzar-border-muted)] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[var(--otzar-text-muted)] flex items-center gap-1.5">
              <Barcode className="w-4 h-4 text-[var(--otzar-accent)]" />
              <span>כל העותקים יקבלו ברקוד עוקב ויתווספו אוטומטית לתור הדפסת המדבקות.</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={savingManual || !title.trim()}
                onClick={() => handleSaveManual(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-40"
              >
                <Layers className="w-4 h-4" />
                שמור והמשך לכרך/עותק הבא
              </button>
              <button
                type="button"
                disabled={savingManual || !title.trim()}
                onClick={() => handleSaveManual(false)}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-40"
              >
                <Save className="w-4 h-4" />
                {savingManual ? "שומר..." : "שמור והוסף לתור מדבקות"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: AI SCAN & UPLOAD + WEBCAM */}
      {subTab === "ai-scan" && (
        <div className="space-y-4">
          {!hasApiKey && (
            <div className="flex items-center gap-2 p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                שירות פענוח השערים האוטומטי עדיין לא הוגדר (במסך הגדרות ומפה). ניתן עדיין לצלם או להעלות תמונות ולבצע פענוח לאחר ההגדרה.
              </span>
            </div>
          )}

          {aiError && (
            <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm">{aiError}</div>
          )}
          {compressionStats && (
            <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{compressionStats}</span>
            </div>
          )}

          {/* Scan Mode Switcher & Sticky Set Bar */}
          <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)]">
                <button
                  type="button"
                  onClick={() => setScanMode("standard")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    scanMode === "standard"
                      ? "bg-[var(--otzar-accent)] text-white"
                      : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  סריקה רגילה / מקבץ רציף
                </button>
                <button
                  type="button"
                  onClick={() => setScanMode("shelf-set")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    scanMode === "shelf-set"
                      ? "bg-[var(--otzar-accent)] text-white"
                      : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                  }`}
                >
                  <BookCopy className="w-3.5 h-3.5" />
                  צילום סט מהמדף (שער + שדרות)
                </button>
              </div>

              {scanMode === "standard" && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stickySetEnabled}
                      onChange={(e) => {
                        const on = e.target.checked;
                        setStickySetEnabled(on);
                        if (on && !stickyBatchId) setStickyBatchId(`batch_${Date.now()}`);
                      }}
                      className="accent-[var(--otzar-accent)]"
                    />
                    <span>קיבוץ צילומים לסט (Sticky Set)</span>
                  </label>
                  {stickySetEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setStickyBatchId(`batch_${Date.now()}`);
                        setStickyPresetSetName("");
                      }}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                    >
                      התחל מקבץ סט חדש
                    </button>
                  )}
                </div>
              )}
            </div>

            {scanMode === "standard" && stickySetEnabled && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-[var(--otzar-border-muted)] items-end">
                <div className="md:col-span-5">
                  <AutocompleteInput
                    label="שם סט מקדים לכל הצילומים במקבץ (אופציונלי)"
                    field="set_name"
                    value={stickyPresetSetName}
                    onChange={setStickyPresetSetName}
                    placeholder="למשל: אגרות משה / שו״ת יביע אומר"
                  />
                </div>
                <div className="md:col-span-7 text-xs text-[var(--otzar-text-muted)] pb-2">
                  מקבץ פעיל: <span className="font-mono font-semibold text-[var(--otzar-accent)]">{stickyBatchId}</span> · כל תמונה שתועלה או תצולם תשויך למקבץ זה ותוכל להחיל את פרטי הסט על כולן בלחיצה אחת במסך האישור.
                </div>
              </div>
            )}
          </div>

          {scanMode === "shelf-set" ? (
            <div className="rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-base flex items-center gap-2">
                    <BookCopy className="w-5 h-5 text-[var(--otzar-accent)]" />
                    מצב סט מהמדף — זיהוי סדרה שלמה משערים ושדרות
                  </h3>
                  <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
                    העלה 1) תמונת שער אחת או יותר (למשל שער ראשי + גב השער לשנה/מהדורה), ו-2) צילומי שדרות מהמדף. בהמשך לסט קיים מהמאגר ניתן לצלם שדרות בלבד!
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold">
                      1. תמונות שער ופרטים ({shelfTitleImages.length}/4)
                      {shelfExistingSet ? " · אופציונלי" : " *"}
                    </span>
                    <input
                      ref={shelfTitleInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(e) => handlePickShelfTitleFiles(e.target.files)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingAi || shelfTitleImages.length >= 4}
                      onClick={() => shelfTitleInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--otzar-accent)] text-white cursor-pointer disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      הוסף שער / גב שער
                    </button>
                  </div>
                  {shelfTitleImages.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2 max-h-44 overflow-y-auto p-1">
                      {shelfTitleImages.map((tp, idx) => (
                        <div key={idx} className="relative h-28 rounded-lg border border-[var(--otzar-border-muted)] bg-black/5 overflow-hidden flex items-center justify-center">
                          <img src={tp.dataUrl} alt={`שער ${idx + 1}`} className="max-h-full max-w-full object-contain" />
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px]">
                            {idx === 0 ? "שער ראשי" : `פרטים ${idx + 1}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShelfTitleImages((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute top-1 left-1 p-0.5 rounded-full bg-red-600 text-white cursor-pointer"
                            title="הסר"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="h-44 rounded-lg border-2 border-dashed border-[var(--otzar-border-muted)] flex flex-col items-center justify-center text-xs text-[var(--otzar-text-muted)] text-center px-3">
                      <ImagePlus className="w-7 h-7 mb-1.5 opacity-60" />
                      {shelfExistingSet
                        ? `נבחר סט קיים ("${shelfExistingSet.set_name}") — ניתן להוסיף תמונות שער או להמשיך עם שדרות בלבד`
                        : 'לחץ על "הוסף שער / גב שער" (ניתן לבחור עד 4 תמונות להשלמת שנה, מהדורה והוצאה)'}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold">2. צילומי שדרות הסט על המדף ({shelfSpineImages.length})</span>
                    <input
                      ref={shelfSpineInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(e) => handlePickShelfSpineFiles(e.target.files)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingAi}
                      onClick={() => shelfSpineInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] bg-[var(--otzar-bg)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      הוסף צילומי שדרות
                    </button>
                  </div>
                  {shelfSpineImages.length > 0 ? (
                    <div className="grid grid-cols-3 gap-2 max-h-44 overflow-y-auto p-1">
                      {shelfSpineImages.map((sp, idx) => (
                        <div key={idx} className="relative h-24 rounded-lg border border-[var(--otzar-border-muted)] bg-black/5 overflow-hidden">
                          <img src={sp.dataUrl} alt={`שדרות ${idx + 1}`} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => setShelfSpineImages((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute top-1 left-1 p-0.5 rounded-full bg-red-600 text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="h-44 rounded-lg border-2 border-dashed border-[var(--otzar-border-muted)] flex flex-col items-center justify-center text-xs text-[var(--otzar-text-muted)] text-center px-3">
                      <Layers className="w-7 h-7 mb-1.5 opacity-60" />
                      העלה תמונה אחת או יותר של שדרות הכרכים על המדף כדי שה-AI ימנה את כל הכרכים והעותקים
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-[var(--otzar-border-muted)] items-end text-sm">
                <div className="md:col-span-4">
                  <AutocompleteInput
                    label="שם הסט / המשך סט קיים מהמאגר"
                    field="set_name"
                    value={shelfPresetSetName}
                    onChange={setShelfPresetSetName}
                    placeholder="חפש סט קיים להמשך, או השאר ריק לזיהוי מהשער"
                  />
                </div>
                <div className="md:col-span-3">
                  <label htmlFor="cat-shelf-cab-id" className="block text-xs font-medium mb-1">ארון יעד</label>
                  <select
                    id="cat-shelf-cab-id"
                    value={shelfCabId}
                    onChange={(e) => {
                      setShelfCabId(e.target.value);
                      setShelfNum(1);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  >
                    {cabinets.map((c) => (
                      <option key={c.id} value={c.id}>
                        ארון {c.code} ({c.main_subject})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="cat-shelf-num" className="block text-xs font-medium mb-1">מדף</label>
                  <input
                    id="cat-shelf-num"
                    type="number"
                    min={1}
                    max={cabinets.find((c) => String(c.id) === shelfCabId)?.shelves_count || 20}
                    value={shelfNum}
                    onChange={(e) => setShelfNum(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                  />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <button
                    type="button"
                    disabled={
                      uploadingAi ||
                      (shelfTitleImages.length === 0 && (!shelfPresetSetName.trim() || shelfSpineImages.length === 0))
                    }
                    onClick={handleSubmitShelfSet}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {uploadingAi ? "שולח..." : shelfTitleImages.length === 0 && shelfPresetSetName.trim() ? "שלח המשך סט לפענוח AI" : "שלח סט שלם לפענוח AI"}
                  </button>
                </div>
              </div>

              {shelfExistingSet && (
                <div className="rounded-lg border border-emerald-400/50 bg-emerald-500/10 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-emerald-700 dark:text-emerald-300">
                      סט קיים במאגר ({shelfExistingSet.count} כרכים)
                    </span>
                    {shelfExistingSet.author && <span className="mr-2">· {shelfExistingSet.author}</span>}
                    {shelfExistingSet.cabinet_code && (
                      <span className="mr-2">
                        · ארון {shelfExistingSet.cabinet_code} מדף {shelfExistingSet.shelf_number || 1}
                      </span>
                    )}
                    <span className="mr-2 text-[var(--otzar-text-muted)]">
                      — תמונות השער אופציונליות (ניתן לשלוח שדרות בלבד)
                    </span>
                  </div>
                  {shelfExistingSet.cabinet_id && (
                    <button
                      type="button"
                      onClick={() => {
                        if (shelfExistingSet.cabinet_id) setShelfCabId(String(shelfExistingSet.cabinet_id));
                        if (shelfExistingSet.shelf_number) setShelfNum(shelfExistingSet.shelf_number);
                      }}
                      className="px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      השתמש במיקום המדף מהמאגר
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* Upload Dropzone & Webcam */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleUploadFiles(e.dataTransfer.files);
              }}
              className="lg:col-span-7 rounded-xl border-2 border-dashed border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-6 flex flex-col items-center justify-center text-center space-y-3"
            >
              <ImagePlus className="w-9 h-9 text-[var(--otzar-accent)]" />
              <div>
                <div className="font-bold text-base">גרור לכאן צילומי שערי ספרים (או בחר קבצים/תיקייה)</div>
                <p className="text-xs text-[var(--otzar-text-muted)] mt-1">
                  כל תמונה מותאמת ונדחסת אוטומטית לפני השמירה לחיסכון בנפח האחסון.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2 pt-1">

              <div className="w-full flex flex-wrap items-center justify-center gap-1.5 pb-1">
                <span className="text-[11px] font-bold text-[var(--otzar-text-muted)]">מצב בחירת קבצים:</span>
                <button
                  type="button"
                  onClick={() => setUploadMode("single_book")}
                  className={"px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer " + (uploadMode === "single_book" ? "bg-[var(--otzar-accent)] text-white" : "bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]")}
                >
                  ספר יחיד (ריבוי דפים/שערים)
                </button>
                <button
                  type="button"
                  onClick={() => setUploadMode("batch_books")}
                  className={"px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer " + (uploadMode === "batch_books" ? "bg-[var(--otzar-accent)] text-white" : "text-[var(--otzar-text-muted)] bg-[var(--otzar-surface-alt)] hover:text-[var(--otzar-text)]")}
                >
                  מקבץ ספרים (תמונה לכל ספר)
                </button>
              </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => handleUploadFiles(e.target.files)}
                  className="hidden"
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  {...({ webkitdirectory: "" } as Record<string, string>)}
                  onChange={(e) => handleUploadFiles(e.target.files)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingAi}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  {uploadingAi ? "דוחס ומעלה..." : "בחר תמונות"}
                </button>
                <button
                  type="button"
                  disabled={uploadingAi}
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4" />
                  בחר תיקייה שלמה
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-[var(--otzar-accent)]" />
                  צילום שער ספר ממצלמת רשת
                </h3>
                {cameraOpen && (
                  <button type="button" onClick={stopWebcam} className="text-xs text-red-600 cursor-pointer flex items-center gap-1">
                    <X className="w-3.5 h-3.5" />
                    סגור מצלמה
                  </button>
                )}
              </div>

              {cameraErr && <div className="text-xs text-red-600">{cameraErr}</div>}

              {!cameraOpen ? (
                <div className="h-40 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] flex flex-col items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={startWebcam}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-[var(--otzar-accent)] text-white hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    הפעל מצלמה
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {/* Keep video mounted so switching between shot preview & viewfinder is instant */}
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    className={`w-full h-44 object-cover rounded-lg bg-black ${reviewingShot ? "hidden" : "block"}`}
                  />

                  {reviewingShot && stagedFrames.length > 0 && (
                    <div className="relative h-44 rounded-lg bg-black/5 border border-[var(--otzar-border-muted)] overflow-hidden flex items-center justify-center">
                      <img
                        src={stagedFrames[stagedFrames.length - 1].dataUrl}
                        alt="תצוגה מקדימה של הדף שצולם"
                        className="max-h-full max-w-full object-contain"
                      />
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/70 text-white text-[11px] font-medium tabular-nums">
                        דף {stagedFrames.length} ({stagedFrames[stagedFrames.length - 1].compKb} KB)
                      </span>
                    </div>
                  )}

                  {stagedFrames.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto py-1">
                      {stagedFrames.map((f, idx) => (
                        <div key={idx} className="relative shrink-0">
                          <img
                            src={f.dataUrl}
                            alt={`דף ${idx + 1}`}
                            className="w-10 h-12 object-cover rounded border border-[var(--otzar-border)]"
                          />
                          <span className="absolute bottom-0 right-0 px-1 bg-black/70 text-white text-[9px] rounded-tl tabular-nums">
                            {idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setStagedFrames((prev) => {
                                const next = prev.filter((_, i) => i !== idx);
                                if (next.length === 0) setReviewingShot(false);
                                return next;
                              });
                            }}
                            className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-red-600 text-white flex items-center justify-center text-[10px] cursor-pointer"
                            title="הסר דף"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {!reviewingShot ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={uploadingAi}
                        onClick={captureFrameToStage}
                        className="flex-1 py-2 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer inline-flex items-center justify-center gap-1.5"
                      >
                        <Camera className="w-4 h-4" />
                        {stagedFrames.length > 0 ? `צלם דף ${stagedFrames.length + 1}` : "צלם תמונה"}
                      </button>
                      {stagedFrames.length > 0 && (
                        <button
                          type="button"
                          disabled={uploadingAi}
                          onClick={confirmStagedBookToQueue}
                          className="px-3.5 py-2 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          אישור ({stagedFrames.length})
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={uploadingAi}
                          onClick={confirmStagedBookToQueue}
                          className="py-2 px-3 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer inline-flex items-center justify-center gap-1.5"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {uploadingAi ? "שולח..." : `אישור (${stagedFrames.length} ${stagedFrames.length === 1 ? "דף" : "דפים"})`}
                        </button>
                        <button
                          type="button"
                          disabled={uploadingAi}
                          onClick={() => setReviewingShot(false)}
                          className="py-2 px-3 rounded-lg text-xs font-bold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] bg-[var(--otzar-surface)] hover:bg-[var(--otzar-accent-soft)] cursor-pointer inline-flex items-center justify-center gap-1.5"
                        >
                          <Camera className="w-4 h-4" />
                          צילום תמונה נוספת
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={uploadingAi}
                        onClick={retakeLastStagedFrame}
                        className="w-full py-1 text-[11px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                      >
                        צלם שוב (החלף תמונה אחרונה)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          )}

          {/* Queue Monitor Bar */}
          <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4 text-sm tabular-nums">
                <span>ממתינים/בעיבוד: <strong>{pendingCount}</strong></span>
                <span>מוכנים לאישור: <strong className="text-emerald-700">{doneCount}</strong></span>
                <span>שגיאות: <strong className="text-red-600">{errorCount}</strong></span>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={refreshingQueue}
                  onClick={async () => {
                    setRefreshingQueue(true);
                    try {
                      await loadQueue();
                    } finally {
                      setRefreshingQueue(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={"w-3.5 h-3.5 " + (refreshingQueue ? "animate-spin" : "")} />
                  רענן תור AI
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch("/api/ai-queue/process", { method: "POST" });
                    await loadQueue();
                  }}
                  disabled={pendingCount === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-40"
                >
                  {workerRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  הפעל עיבוד תור
                </button>
                {errorCount > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch("/api/ai-queue/retry-errors", { method: "POST" });
                      await loadQueue();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/30 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    נסה שנית שגיאות ({errorCount})
                  </button>
                )}
                {doneCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSubTab("ai-review")}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    עבור לאישור ({doneCount})
                  </button>
                )}
              </div>
            </div>

            {queueItems.length > 0 && (
              <div className="divide-y divide-[var(--otzar-border-muted)] max-h-64 overflow-y-auto">
                {queueItems.map((item) => (
                  <div key={item.id} className="py-2.5 space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {item.has_image && (
                        <img
                          src={`/api/ai-queue/image/${item.id}?adminToken=${encodeURIComponent(getAdminToken())}`}
                          alt=""
                          className="w-10 h-12 object-cover rounded border border-[var(--otzar-border-muted)]"
                        />
                      )}
                      <div>
                        <div className="font-semibold">
                          {item.extracted?.title || `פריט #${item.id}`}
                          {(item.image_count ?? 1) > 1 && (
                            <span className="mr-2 text-xs font-normal text-[var(--otzar-accent)]">
                              ({item.image_count} דפים)
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--otzar-text-muted)]">
                          {item.processing_status === "pending" && "ממתין בתור..."}
                          {item.processing_status === "processing" && (
                            <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-medium">
                              <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                              <span>מפענח פרטי ספר... ({Math.max(0, Math.floor((now - new Date(item.processing_started_at || item.created_at).getTime()) / 1000))} שניות)</span>
                            </span>
                          )}
                          {item.processing_status === "done" && (() => { const da = resolveBookAuthors({ authors: item.extracted?.authors, author: item.extracted?.author }); const aLabel = da.length >= 2 ? `${da.join(", ")} (מספר מחברים: ${da.length})` : (da[0] || ""); return `פוענח: ${aLabel} (${item.extracted?.tags?.length || 0} תגיות)`; })()}
                          {item.processing_status === "error" && (
                            <span className="text-red-600">{item.error_message}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {item.processing_status === "processing" && (
                        <button
                          type="button"
                          onClick={() => handleRefreshAiItem(item.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-300 cursor-pointer font-medium"
                          title="רענן מפתח Gemini שנתקע"
                        >
                          <RefreshCw className="w-3 h-3 text-amber-700" />
                          רענן / החלף מפתח
                        </button>
                      )}
                      {item.processing_status === "error" && (
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/ai-queue/${item.id}/retry`, { method: "POST" });
                            await loadQueue();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs border border-[var(--otzar-border-muted)] cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          נסה שנית
                        </button>
                      )}
                      {(item.processing_status === "done" || item.processing_status === "error") && (
                        <button
                          type="button"
                          onClick={() => {
                            if (reanalyzeItemId === item.id) {
                              setReanalyzeItemId(null);
                            } else {
                              setReanalyzeItemId(item.id);
                              setReanalyzeHint("");
                              setReanalyzeStrongModel(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                          title="פענוח מחדש בלי למחוק מהתור (משמר את כל התמונות)"
                        >
                          <Sparkles className="w-3 h-3 text-[var(--otzar-accent)]" />
                          פענוח מחדש
                        </button>
                      )}
                      {item.processing_status === "done" && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedQueueId(item.id);
                            setSubTab("ai-review");
                          }}
                          className="px-3 py-1 rounded text-xs font-semibold bg-[var(--otzar-surface)] text-[var(--otzar-accent)] cursor-pointer"
                        >
                          בדוק ואשר
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/ai-queue/${item.id}`, { method: "DELETE" });
                          await loadQueue();
                          void onReload();
                        }}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {reanalyzeItemId === item.id && (
                    <div className="p-2.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface-alt)] space-y-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={reanalyzeHint}
                          onChange={(e) => setReanalyzeHint(e.target.value)}
                          placeholder="הנחיית תיקון אופציונלית ל-Gemini (למשל: מהדורת דרשו, בדוק מסכת ושנה...)"
                          className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                        />
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={reanalyzeStrongModel}
                            onChange={(e) => setReanalyzeStrongModel(e.target.checked)}
                            className="rounded accent-[var(--otzar-accent)]"
                          />
                          <span>מודל מדויק (מדף/גיבוי)</span>
                        </label>
                        <button
                          type="button"
                          disabled={reanalyzingQueue}
                          onClick={() => handleReanalyzeQueueItem(item.id, reanalyzeHint, reanalyzeStrongModel)}
                          className="px-3 py-1.5 rounded bg-[var(--otzar-accent)] text-white font-bold hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
                        >
                          {reanalyzingQueue ? "מפעיל..." : "הפעל פענוח מחדש"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReanalyzeItemId(null)}
                          className="px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] cursor-pointer"
                        >
                          ביטול
                        </button>
                      </div>
                    </div>
                  )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: SPLIT-VIEW AI REVIEW QUEUE */}
      {subTab === "ai-review" && (
        <div className="space-y-4">
          {reviewNotice && (
            <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{reviewNotice}</span>
            </div>
          )}

          {!activeReviewItem ? (
            <div className="p-8 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-center space-y-2">
              <p className="font-semibold">אין כרגע ספרים שממתינים לאישור.</p>
              <button
                type="button"
                onClick={() => setSubTab("ai-scan")}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] cursor-pointer"
              >
                העלה או צלם שערי ספרים
              </button>
            </div>
          ) : (
            <>
              {/* Queue Strip */}
              <div className="flex gap-2 overflow-x-auto pb-1">
                {queueItems.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setSelectedQueueId(q.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer ${
                      activeReviewItem.id === q.id
                        ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                        : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                    }`}
                  >
                    #{q.id} · {q.is_shelf_set ? "[סט מהמדף] " : ""}{q.extracted?.title || q.extracted?.set_name || (q.processing_status === "error" ? "שגיאה" : "ממתין")}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Image Viewer with Zoom & Rotate */}
                <div className="lg:col-span-5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">
                      צילום שער הספר (#{activeReviewItem.id})
                      {(activeReviewItem.image_count ?? 1) > 1 ? ` · דף ${activeImageIndex + 1} מתוך ${activeReviewItem.image_count}` : ""}
                      {activeReviewItem.source_relay_id ? " · נשלח מהנייד" : ""}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setImgZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                        className="p-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                        title="הקטן"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setImgZoom(1)}
                        className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[11px] font-medium tabular-nums cursor-pointer"
                        title="איפוס זום ל-100%"
                      >
                        {Math.round(imgZoom * 100)}%
                      </button>
                      <button
                        type="button"
                        onClick={() => setImgZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                        className="p-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                        title="הגדל"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setImgRotate((r) => (r + 90) % 360)}
                        className="p-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                        title="סובב 90° בתצוגה"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      {activeReviewItem.has_image && (
                        <button
                          type="button"
                          disabled={rotatingOnDisk}
                          onClick={handleRotateImageOnDisk}
                          className="px-2 py-1 rounded border border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 cursor-pointer text-[11px] font-bold"
                          title="סובב 90° לצמיתות ושמור בדיסק לקריאת AI ישרה"
                        >
                          {rotatingOnDisk ? "שומר..." : "סובב 90° ושמור"}
                        </button>
                      )}
                      {activeReviewItem.has_image && (
                        <button
                          type="button"
                          onClick={() => setImgFullscreen(true)}
                          className="p-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                          title="הגדל למסך מלא"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  {(activeReviewItem.image_count ?? 1) > 1 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {Array.from({ length: activeReviewItem.image_count || 1 }, (_, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setActiveImageIndex(i)}
                          className={`px-2.5 py-1 rounded text-xs font-medium border cursor-pointer ${
                            activeImageIndex === i
                              ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent)] text-white"
                              : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
                          }`}
                        >
                          דף {i + 1}
                        </button>
                      ))}
                    </div>
                  )}
                  <div
                    ref={imgViewerRef}
                    role="application"
                    aria-label="תצוגת תמונת שער"
                    tabIndex={0}
                    dir="ltr"
                    onKeyDown={(e) => {
                      if (!imgViewerRef.current) return;
                      if (e.key === "ArrowLeft") imgViewerRef.current.scrollLeft -= 40;
                      else if (e.key === "ArrowRight") imgViewerRef.current.scrollLeft += 40;
                      else if (e.key === "ArrowUp") imgViewerRef.current.scrollTop -= 40;
                      else if (e.key === "ArrowDown") imgViewerRef.current.scrollTop += 40;
                    }}
                    onMouseDown={(e) => {
                      if (!imgViewerRef.current || imgZoom <= 1) return;
                      setIsDraggingImg(true);
                      imgDragRef.current = {
                        startX: e.clientX,
                        startY: e.clientY,
                        scrollLeft: imgViewerRef.current.scrollLeft,
                        scrollTop: imgViewerRef.current.scrollTop,
                      };
                    }}
                    onMouseMove={(e) => {
                      if (!isDraggingImg || !imgDragRef.current || !imgViewerRef.current) return;
                      e.preventDefault();
                      const dx = e.clientX - imgDragRef.current.startX;
                      const dy = e.clientY - imgDragRef.current.startY;
                      imgViewerRef.current.scrollLeft = imgDragRef.current.scrollLeft - dx;
                      imgViewerRef.current.scrollTop = imgDragRef.current.scrollTop - dy;
                    }}
                    onMouseUp={() => {
                      setIsDraggingImg(false);
                      imgDragRef.current = null;
                    }}
                    onMouseLeave={() => {
                      setIsDraggingImg(false);
                      imgDragRef.current = null;
                    }}
                    className={`h-[430px] overflow-auto rounded-lg border border-[var(--otzar-border-muted)] bg-black/5 select-none ${
                      imgZoom > 1 ? (isDraggingImg ? "cursor-grabbing" : "cursor-grab") : ""
                    }`}
                  >
                    {activeReviewItem.has_image ? (
                      (() => {
                        const natW = imgNaturalSize?.w || 800;
                        const natH = imgNaturalSize?.h || 1000;
                        const rotated = imgRotate % 180 !== 0;
                        const availW = Math.max(200, imgBoxSize.w - 20);
                        const availH = Math.max(200, imgBoxSize.h - 20);
                        const fitScale = Math.min(
                          availW / (rotated ? natH : natW),
                          availH / (rotated ? natW : natH)
                        );
                        const drawW = Math.max(40, Math.round(natW * fitScale * imgZoom));
                        const drawH = Math.max(40, Math.round(natH * fitScale * imgZoom));
                        const stageW = rotated ? drawH : drawW;
                        const stageH = rotated ? drawW : drawH;
                        return (
                          <div className="w-fit h-fit min-w-full min-h-full flex items-center justify-center p-2">
                            <div
                              style={{ width: `${stageW}px`, height: `${stageH}px` }}
                              className="relative shrink-0 flex items-center justify-center"
                            >
                              <img
                                src={`/api/ai-queue/image/${activeReviewItem.id}?index=${activeImageIndex}&adminToken=${encodeURIComponent(getAdminToken())}`}
                                alt="שער הספר"
                                draggable={false}
                                onLoad={(e) => {
                                  const w = e.currentTarget.naturalWidth;
                                  const h = e.currentTarget.naturalHeight;
                                  if (w > 0 && h > 0) setImgNaturalSize({ w, h });
                                }}
                                style={{
                                  width: `${drawW}px`,
                                  height: `${drawH}px`,
                                  maxWidth: "none",
                                  maxHeight: "none",
                                  transform: `rotate(${imgRotate}deg)`,
                                  transition: "width 120ms ease, height 120ms ease, transform 150ms ease",
                                }}
                                className="shrink-0 object-contain select-none"
                              />
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <span className="text-xs text-[var(--otzar-text-muted)]">תמונה לא זמינה</span>
                      </div>
                    )}
                  </div>
                  {imgFullscreen && activeReviewItem.has_image && (
                    <div
                      className="fixed inset-0 z-50 bg-black/85 flex flex-col p-4"
                      role="dialog"
                      aria-modal="true"
                    >
                      <button
                        type="button"
                        aria-label="סגור"
                        tabIndex={-1}
                        onClick={() => setImgFullscreen(false)}
                        className="fixed inset-0 cursor-default bg-transparent"
                      />
                      <div className="relative z-10 flex items-center justify-between gap-3 pb-3 text-white text-xs">
                        <span className="font-bold">
                          צילום שער הספר (#{activeReviewItem.id})
                          {(activeReviewItem.image_count ?? 1) > 1 ? ` · דף ${activeImageIndex + 1} מתוך ${activeReviewItem.image_count}` : ""}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setImgZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                            className="p-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                            title="הקטן"
                          >
                            <ZoomOut className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setImgZoom(1)}
                            className="px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/20 tabular-nums cursor-pointer"
                          >
                            {Math.round(imgZoom * 100)}%
                          </button>
                          <button
                            type="button"
                            onClick={() => setImgZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                            className="p-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                            title="הגדל"
                          >
                            <ZoomIn className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setImgRotate((r) => (r + 90) % 360)}
                            className="p-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                            title="סובב 90°"
                          >
                            <RotateCw className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setImgFullscreen(false)}
                            className="p-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                            title="סגור מסך מלא"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div
                        dir="ltr"
                        className="relative z-10 flex-1 overflow-auto rounded-xl bg-black/40"
                      >
                        <div className="w-fit h-fit min-w-full min-h-full flex items-center justify-center p-6">
                          <img
                            src={`/api/ai-queue/image/${activeReviewItem.id}?index=${activeImageIndex}&adminToken=${encodeURIComponent(getAdminToken())}`}
                            alt="שער הספר בהגדלה"
                            style={{
                              width: imgNaturalSize
                                ? `${Math.round(imgNaturalSize.w * Math.min(900 / imgNaturalSize.w, 680 / imgNaturalSize.h) * imgZoom)}px`
                                : undefined,
                              maxWidth: imgNaturalSize ? "none" : "90vw",
                              maxHeight: imgNaturalSize ? "none" : "80vh",
                              transform: `rotate(${imgRotate}deg)`,
                            }}
                            className="object-contain select-none"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Editable Form */}
                <form
                  onSubmit={handleApproveReview}
                  className="lg:col-span-7 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-5 space-y-3.5 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--otzar-border-muted)]">
                    <div className="text-xs text-[var(--otzar-text-muted)]">
                      פריט תור #{activeReviewItem.id} · {(activeReviewItem.image_count ?? 1)} תמונות שמורות
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (reanalyzeItemId === activeReviewItem.id) {
                          setReanalyzeItemId(null);
                        } else {
                          setReanalyzeItemId(activeReviewItem.id);
                          setReanalyzeHint("");
                          setReanalyzeStrongModel(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs font-semibold text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      פענוח מחדש (עם כל התמונות)
                    </button>
                  </div>

                  {reanalyzeItemId === activeReviewItem.id && (
                    <div className="p-3 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface-alt)] space-y-2 text-xs">
                      <div className="font-semibold text-[var(--otzar-text)]">
                        פענוח מחדש ע״י Gemini (ישתמש מחדש בכל {activeReviewItem.image_count ?? 1} התמונות המצורפות)
                      </div>
                      <input
                        type="text"
                        value={reanalyzeHint}
                        onChange={(e) => setReanalyzeHint(e.target.value)}
                        placeholder="הנחיית תיקון אופציונלית (למשל: בדוק הוצאה, שנה, או שמות מסכתות...)"
                        className="w-full px-3 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={reanalyzeStrongModel}
                            onChange={(e) => setReanalyzeStrongModel(e.target.checked)}
                            className="rounded accent-[var(--otzar-accent)]"
                          />
                          <span>שדרג למודל מדף מדויק לפענוח זה</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setReanalyzeItemId(null)}
                            className="px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] cursor-pointer"
                          >
                            ביטול
                          </button>
                          <button
                            type="button"
                            disabled={reanalyzingQueue}
                            onClick={() =>
                              handleReanalyzeQueueItem(activeReviewItem.id, reanalyzeHint, reanalyzeStrongModel)
                            }
                            className="px-3.5 py-1.5 rounded bg-[var(--otzar-accent)] text-white font-bold hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
                          >
                            {reanalyzingQueue ? "מחזיר לתור..." : "בצע פענוח מחדש עכשיו"}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {activeReviewItem.source_book_barcode && (
                    <div className="p-2.5 rounded-lg border border-sky-300 bg-sky-50 dark:bg-sky-950/30 dark:border-sky-800 text-sky-900 dark:text-sky-200 text-xs flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong>עדכון ספר קיים #{activeReviewItem.source_book_barcode}:</strong>{" "}
                        הברקוד הקיים, היסטוריית ההשאלות ומצב המדבקה יישמרו באישור.
                      </div>
                      <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={revReprintLabel}
                          onChange={(e) => setRevReprintLabel(e.target.checked)}
                          className="rounded accent-[var(--otzar-accent)]"
                        />
                        <span>סמן להדפסת מדבקה חוזרת</span>
                      </label>
                    </div>
                  )}

                  {activeReviewItem.processing_status === "error" && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs flex items-center justify-between">
                      <span>{activeReviewItem.error_message}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/ai-queue/${activeReviewItem.id}/retry`, { method: "POST" });
                          await loadQueue();
                        }}
                        className="px-2.5 py-1 rounded bg-white border border-red-300 font-semibold cursor-pointer"
                      >
                        נסה שוב
                      </button>
                    </div>
                  )}

                  {/* Sticky Set Batch Banner */}
                  {(() => {
                    const batchId = activeReviewItem.set_batch_id;
                    const cleanSet = revSetName.trim();
                    const otherCount = (batchId || cleanSet)
                      ? queueItems.filter(
                          (q) =>
                            q.id !== activeReviewItem.id &&
                            q.approval_status === "pending" &&
                            ((batchId && q.set_batch_id === batchId) ||
                              (cleanSet && String(q.extracted?.set_name || "").trim() === cleanSet))
                        ).length
                      : 0;
                    if (otherCount === 0) return null;
                    return (
                      <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          זוהו עוד {otherCount} צילומים במקבץ סט זה ({batchId}) — החל עליהם את פרטי הסט (שם סט, מחבר, הוצאה, מיקום)?
                        </span>
                        <button
                          type="button"
                          disabled={applyingBatch}
                          onClick={handleApplyBatchDetails}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                        >
                          {applyingBatch ? "מחיל..." : "החל על כל המקבץ"}
                        </button>
                      </div>
                    );
                  })()}

                  {/* Authority Suggestion Banner (85-93% similarity) */}
                  {(() => {
                    const suggObj = activeReviewItem.extracted?.authority_suggestion;
                    const suggText = typeof suggObj === "string" ? suggObj : suggObj?.suggestion;
                    const suggConf = typeof suggObj === "object" && suggObj ? suggObj.confidence : null;
                    const cleanRev = normalizeAuthorsList(revAuthors);
                    if (!suggText || cleanRev.some((a) => a === suggText)) return null;
                    return (
                      <div className="p-2.5 rounded-lg border border-sky-300 bg-sky-50 dark:bg-sky-950/30 dark:border-sky-800 text-sky-900 dark:text-sky-200 text-xs flex flex-wrap items-center justify-between gap-2">
                        <span>
                          שם מחבר דומה קיים במאגר{suggConf ? ` (${suggConf}%)` : ""}: <strong>{suggText}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setRevAuthors((prev) => {
                            const arr = prev.length > 0 ? [...prev] : [""];
                            const suggKey = normalizeAuthorFilterKey(suggText);
                            const matchIdx = arr.findIndex((x) => normalizeAuthorFilterKey(x) === suggKey);
                            const targetIdx = matchIdx >= 0 ? matchIdx : 0;
                            arr[targetIdx] = suggText;
                            return arr;
                          })}
                          className="px-2.5 py-1 rounded bg-sky-600 text-white font-semibold hover:bg-sky-700 cursor-pointer"
                        >
                          לחץ להחלה
                        </button>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <TitlesArrayInput
                        label={activeReviewItem.is_shelf_set ? "שם הספר הכללי (אופציונלי אם הוזן שם סט)" : "שם הספר *"}
                        labelAction={
                          revSetName.trim() ? (
                            <button
                              type="button"
                              onClick={() => { setRevPatternBuilderField("title"); setShowRevPatternBuilder(true); }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                            >
                              <Wand2 className="w-3 h-3" />
                              קבע תבנית לסט
                            </button>
                          ) : undefined
                        }
                        values={revTitles}
                        onChange={(next) => {
                          setRevTitles(next);
                          setRevTitle(next[0] || "");
                        }}
                        volumeValue={revVolume}
                        subSeriesValue={revSubSeries}
                        setNameValue={revSetName}
                        placeholder="למשל: קצות החושן"
                        required={!activeReviewItem.is_shelf_set}
                      />
                    </div>
                    <div>
                      <AutocompleteInput
                        label="שם הסט / סדרה"
                        field="set_name"
                        value={revSetName}
                        onChange={setRevSetName}
                        placeholder="למשל: משנה ברורה / שו״ת יביע אומר"
                      />
                      {revExistingSet && (
                        <div className="mt-1 p-2 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 rounded-lg">
                          <span className="font-semibold">נמצא במאגר ({revExistingSet.count} כרכים)</span>
                          <div className="flex items-center gap-2">
                            <label className="inline-flex items-center gap-1 cursor-pointer select-none text-[11px]">
                              <input
                                type="checkbox"
                                checked={revIncludeLocation}
                                onChange={(e) => setRevIncludeLocation(e.target.checked)}
                                className="rounded accent-emerald-600"
                              />
                              <span>כלול מיקום</span>
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                const derived = deriveTitleFromSetTemplate({
                                  setName: revSetName.trim(),
                                  subSeries: revSubSeries.trim(),
                                  volume: revVolume.trim(),
                                  coverageRange: revCoverageRange.trim(),
                                  sampleBooks: revExistingSet.sampleBooks,
                                });
                                if (derived) setRevTitle(derived);
                                else if (!revTitle.trim()) setRevTitle(revExistingSet.set_name);
                                { const pulled = Array.isArray(revExistingSet.authors) && revExistingSet.authors.length > 0 ? normalizeAuthorsList(revExistingSet.authors) : (revExistingSet.author ? [String(revExistingSet.author)] : []); if (pulled.length > 0) setRevAuthors(pulled); }
                                if (revExistingSet.publisher) setRevPublisher(revExistingSet.publisher);
                                if (revExistingSet.pub_year) setRevPubYear(revExistingSet.pub_year);
                                if (revExistingSet.edition) setRevEdition(revExistingSet.edition);
                                if (revExistingSet.category || revExistingSet.categories) {
                                  const pulledCats = Array.isArray(revExistingSet.categories) && revExistingSet.categories.length > 0 ? normalizeCategoriesList(revExistingSet.categories) : (revExistingSet.category ? [String(revExistingSet.category)] : []);
                                  if (pulledCats.length > 0) { setRevCategories(pulledCats); setRevCategory(pulledCats[0]); }
                                  else if (revExistingSet.category) setRevCategory(revExistingSet.category);
                                }
                                if (revExistingSet.format_size) setRevFormatSize(revExistingSet.format_size);
                                if (revExistingSet.status) setRevStatus(revExistingSet.status === "reference_only" ? "reference_only" : "available");
                                if (revIncludeLocation) {
                                  if (revExistingSet.cabinet_id) setRevCabinetId(String(revExistingSet.cabinet_id));
                                  if (revExistingSet.shelf_number) setRevShelf(revExistingSet.shelf_number);
                                }
                                setReviewNotice(`הושלמו פרטי הסט "${revExistingSet.set_name}"${revIncludeLocation ? " ומיקום המדף" : " (מיקום לא שונה)"}`);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer text-xs transition-colors shadow-sm"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>משוך פרטי סט</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    <div>
                      {(() => {
                        const uni = activeReviewItem.extracted?.authority_unified;
                        const uniObj = typeof uni === "object" && uni ? uni : null;
                        return (
                          <AuthorsArrayInput
                            label="מחבר / מפרש"
                            labelAction={renderRevSyncCheckbox("author")}
                            values={revAuthors}
                            onChange={setRevAuthors}
                            badgeText={uniObj ? `אוחד עם השם הקיים במאגר (${uniObj.matched})` : uni ? "אוחד עם השם הקיים במאגר" : undefined}
                            rawRestorableValue={uniObj?.original}
                            onRestoreRaw={uniObj?.original ? () => setRevAuthors((prev) => { const arr = prev.length > 0 ? [...prev] : [""]; const idx = arr.findIndex((x) => x.trim() === (uniObj.matched || "")); arr[idx >= 0 ? idx : 0] = uniObj.original; return arr; }) : undefined}
                          />
                        );
                      })()}
                    </div>
                    <div>
                      <AutocompleteInput
                        label="תת-סדרה / מסכת / חלק ראשי בסט"
                        labelAction={
                          revSetName.trim() ? (
                            <div className="flex items-center gap-2">
                              {renderRevSyncCheckbox("sub_series")}
                              <button
                                type="button"
                                onClick={() => {
                                  setRevPatternBuilderField("sub_series");
                                  setShowRevPatternBuilder(true);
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
                        value={revSubSeries}
                        onChange={setRevSubSeries}
                        placeholder="למשל: אורח חיים"
                      />
                    </div>
                    <div>
                      <label htmlFor="cat-rev-set-global-number" className="block text-xs font-medium mb-1">מספר כרך כללי בסט (אופציונלי)</label>
                      <input
                        id="cat-rev-set-global-number"
                        type="number"
                        min={1}
                        value={revSetGlobalNumber}
                        onChange={(e) => setRevSetGlobalNumber(e.target.value)}
                        placeholder="למשל: 3 מתוך 50"
                        className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="cat-rev-coverage" className="block text-xs font-medium">טווח סימנים / דפים / פרקים</label>
                        {renderRevSyncCheckbox("coverage_range")}
                      </div>
                      <input
                        id="cat-rev-coverage"
                        type="text"
                        value={revCoverageRange}
                        onChange={(e) => setRevCoverageRange(e.target.value)}
                        placeholder="למשל: סימנים א-קכז"
                        className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      />
                    </div>
                    {!activeReviewItem.is_shelf_set && (
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label htmlFor="cat-rev-volume" className="block text-xs font-medium">כרך / סימון כרך (*, III, חלק א׳)</label>
                          {revSetName.trim() && (
                            <button
                              type="button"
                              onClick={() => {
                                setRevPatternBuilderField("volume");
                                setShowRevPatternBuilder(true);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                            >
                              <Wand2 className="w-3 h-3" />
                              קבע תבנית לסט
                            </button>
                          )}
                        </div>
                        <input
                          id="cat-rev-volume"
                          type="text"
                          value={revVolume}
                          onChange={(e) => setRevVolume(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                        />
                      </div>
                    )}
                    <div>
                      <CategoriesArrayInput
                        label="קטגוריה"
                        labelAction={renderRevSyncCheckbox("category")}
                        values={revCategories}
                        onChange={(next) => {
                          setRevCategories(next);
                          setRevCategory(next[0] || "");
                        }}
                      />
                    </div>
                    <div>
                      <AutocompleteInput
                        label="הוצאה לאור"
                        labelAction={renderRevSyncCheckbox("publisher")}
                        field="publisher"
                        value={revPublisher}
                        onChange={setRevPublisher}
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="cat-rev-edition" className="block text-xs font-medium">מהדורה (אופציונלי)</label>
                        {renderRevSyncCheckbox("edition")}
                      </div>
                      <input
                        id="cat-rev-edition"
                        type="text"
                        value={revEdition}
                        onChange={(e) => setRevEdition(e.target.value)}
                        placeholder="למשל: מהדורה מתוקנת"
                        className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="cat-rev-pub-year" className="block text-xs font-medium">שנת הוצאה (אופציונלי)</label>
                        {renderRevSyncCheckbox("pub_year")}
                      </div>
                      <input
                        id="cat-rev-pub-year"
                        type="text"
                        value={revPubYear}
                        onChange={(e) => setRevPubYear(e.target.value)}
                        placeholder="למשל: תשפ״ד / 2024"
                        className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      />
                    </div>
                    <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label htmlFor="cat-rev-format-size" className="block text-xs font-medium">גודל / פורמט</label>
                          {renderRevSyncCheckbox("format_size")}
                        </div>
                        <input
                          id="cat-rev-format-size"
                          list="otzar-format-sizes-rev"
                          value={revFormatSize}
                          onChange={(e) => setRevFormatSize(e.target.value)}
                          placeholder="רגיל / גדול / כיס"
                          className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                        />
                        <datalist id="otzar-format-sizes-rev">
                          {FORMAT_SIZE_OPTIONS.map((opt) => (
                            <option key={opt} value={opt} />
                          ))}
                        </datalist>
                      </div>
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label htmlFor="cat-rev-thickness-mm" className="block text-xs font-medium">עובי (מ״מ)</label>
                          {renderRevSyncCheckbox("thickness_mm")}
                        </div>
                        <input
                          id="cat-rev-thickness-mm"
                          type="number"
                          min={1}
                          max={300}
                          step="0.5"
                          value={revThicknessMm}
                          onChange={(e) => setRevThicknessMm(e.target.value)}
                          placeholder="35"
                          className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label htmlFor="cat-rev-pages-count" className="block text-xs font-medium">עמודים</label>
                          {renderRevSyncCheckbox("pages_count")}
                        </div>
                        <input
                          id="cat-rev-pages-count"
                          type="number"
                          min={1}
                          max={10000}
                          value={revPagesCount}
                          onChange={(e) => setRevPagesCount(e.target.value)}
                          placeholder="420"
                          className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                        />
                      </div>
                    </div>
                    {activeReviewItem.is_shelf_set && (
                      <div className="md:col-span-2 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface-alt)] p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[var(--otzar-border-muted)]">
                          <span className="text-xs font-bold flex items-center gap-1.5">
                            <BookCopy className="w-4 h-4 text-[var(--otzar-accent)]" />
                            כרכים ועותקים שזוהו על המדף ({revVolumes.length} שורות)
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)] text-[11px]">
                              <button
                                type="button"
                                onClick={() => setShelfScanSortMode("scan")}
                                className={`px-2 py-1 rounded cursor-pointer font-semibold ${
                                  shelfScanSortMode === "scan"
                                    ? "bg-[var(--otzar-accent)] text-white"
                                    : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                                }`}
                              >
                                סדר מדף
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShelfScanSortMode("torah");
                                  setRevVolumes((prev) =>
                                    [...prev].sort((a, b) =>
                                      compareSetBooks(
                                        {
                                          volume: a.volume,
                                          sub_series: a.sub_series || revSubSeries,
                                          set_global_number: a.set_global_number,
                                          title: a.volume,
                                        },
                                        {
                                          volume: b.volume,
                                          sub_series: b.sub_series || revSubSeries,
                                          set_global_number: b.set_global_number,
                                          title: b.volume,
                                        },
                                        volumeNotationRules
                                      )
                                    )
                                  );
                                }}
                                className={`px-2 py-1 rounded cursor-pointer font-semibold ${
                                  shelfScanSortMode === "torah"
                                    ? "bg-[var(--otzar-accent)] text-white"
                                    : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                                }`}
                              >
                                סדר כרכים תורני
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => setRevVolumes((prev) => [...prev].reverse())}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface)] text-xs font-medium cursor-pointer"
                              title="הפוך סדר שורות (ימין-שמאל)"
                            >
                              <ArrowLeftRight className="w-3 h-3 text-[var(--otzar-accent)]" />
                              הפוך ימין ↔ שמאל
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const lastVol = revVolumes[revVolumes.length - 1]?.volume || "";
                                const nextVol = suggestNextVolume(lastVol) || `חלק ${revVolumes.length + 1}`;
                                setRevVolumes((prev) => [
                                  ...prev,
                                  {
                                    volume: nextVol,
                                    sub_series: revSubSeries,
                                    copiesCount: 1,
                                    notes: "",
                                  },
                                ]);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--otzar-accent)] text-white cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              הוסף כרך
                            </button>
                          </div>
                        </div>
                        <div className="space-y-1.5 max-h-64 overflow-y-auto">
                          {revVolumes.map((row, idx) => (
                            <div key={idx} className="p-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] space-y-1.5">
                              <div className="grid grid-cols-12 gap-2 items-center">
                                <input
                                  type="text"
                                  value={row.volume}
                                  onChange={(e) =>
                                    setRevVolumes((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, volume: e.target.value } : r))
                                    )
                                  }
                                  placeholder="כרך / חלק / סימון"
                                  className="col-span-3 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs font-bold"
                                />
                                <input
                                  type="text"
                                  value={row.sub_series || ""}
                                  onChange={(e) =>
                                    setRevVolumes((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, sub_series: e.target.value } : r))
                                    )
                                  }
                                  placeholder="תת-סדרה / מסכת"
                                  className="col-span-3 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"
                                />
                                <input
                                  type="text"
                                  value={row.coverage_range || ""}
                                  onChange={(e) =>
                                    setRevVolumes((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, coverage_range: e.target.value } : r))
                                    )
                                  }
                                  placeholder="טווח סימנים / דפים"
                                  className="col-span-3 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={50}
                                  value={row.copiesCount}
                                  onChange={(e) =>
                                    setRevVolumes((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, copiesCount: Math.max(1, Number(e.target.value) || 1) } : r
                                      )
                                    )
                                  }
                                  title="כמות עותקים"
                                  className="col-span-2 px-1 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs text-center tabular-nums font-bold"
                                />
                                <div className="col-span-1 flex justify-center">
                                  <button
                                    type="button"
                                    onClick={() => setRevVolumes((prev) => prev.filter((_, i) => i !== idx))}
                                    className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                    title="הסר שורה"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="md:col-span-2">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="cat-rev-tags" className="block text-xs font-medium">תגיות חיפוש ונושאים (ניתנות לעריכה · מסונכרנות במיזוג בלבד)</label>
                        {renderRevSyncCheckbox("tags")}
                      </div>
                      <input
                        id="cat-rev-tags"
                        type="text"
                        value={revTags}
                        onChange={(e) => setRevTags(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="cat-rev-cabinet-id" className="block text-xs font-medium">ארון במפה</label>
                        {renderRevSyncCheckbox("location")}
                      </div>
                      <select
                        id="cat-rev-cabinet-id"
                        value={revCabinetId}
                        onChange={(e) => {
                          setRevCabinetId(e.target.value);
                          setRevShelf(1);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      >
                        {cabinets.map((c) => (
                          <option key={c.id} value={c.id}>
                            ארון {c.code}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-medium mb-1">
                          מדף (1–{selectedRevCab?.shelves_count || 6})
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={selectedRevCab?.shelves_count || 20}
                          value={revShelf}
                          onChange={(e) => setRevShelf(Math.max(1, Number(e.target.value) || 1))}
                          className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="cat-rev-copies" className="block text-xs font-medium mb-1">עותקים זהים</label>
                        <input
                          id="cat-rev-copies"
                          type="number"
                          min={1}
                          max={50}
                          value={revCopies}
                          onChange={(e) => setRevCopies(Math.max(1, Number(e.target.value) || 1))}
                          className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="cat-rev-status" className="block text-xs font-medium">סטטוס</label>
                        {renderRevSyncCheckbox("status")}
                      </div>
                      <select
                        id="cat-rev-status"
                        value={revStatus}
                        onChange={(e) => setRevStatus(e.target.value as "available" | "reference_only")}
                        className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      >
                        <option value="available">זמין להשאלה</option>
                        <option value="reference_only">לעיון בלבד</option>
                      </select>
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="cat-rev-notes" className="block text-xs font-medium">הערות</label>
                        {renderRevSyncCheckbox("notes")}
                      </div>
                      <input
                        id="cat-rev-notes"
                        type="text"
                        value={revNotes}
                        onChange={(e) => setRevNotes(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      />
                    </div>
                  </div>

                  {revSetName.trim() && (
                    <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--otzar-text-muted)]">
                        סימוני &quot;לכל הסט&quot; נשמרים גם בין אישורי ספרים.
                        {Object.values(revSyncFields).some(Boolean) && revSetSyncCount ? (
                          <span className="text-amber-800 dark:text-amber-300 font-semibold mr-1.5">
                            יעדכן יחד {revSetSyncCount.booksCount} ספרים במאגר ו-{revSetSyncCount.queueCount} בתור ה-AI
                          </span>
                        ) : null}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setRevSyncFields({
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
                        {Object.values(revSyncFields).some(Boolean) && (
                          <button
                            type="button"
                            onClick={() => setRevSyncFields({})}
                            className="text-[11px] text-[var(--otzar-text-muted)] hover:underline cursor-pointer"
                          >
                            נקה סימונים
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="pt-3 border-t border-[var(--otzar-border-muted)] flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => handleRejectReview(activeReviewItem.id)}
                      className="px-3 py-2 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                      title="העבר לסל המחזור ל-30 יום"
                    >
                      דחה והעבר לסל מחזור
                    </button>
                    <button
                      type="submit"
                      disabled={
                        approving ||
                        (activeReviewItem.is_shelf_set
                          ? revVolumes.filter((v) => v.volume.trim()).length === 0
                          : !revTitle.trim())
                      }
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-40"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {approving
                        ? "מאשר..."
                        : activeReviewItem.is_shelf_set
                        ? `אשר את כל הסט (${revVolumes.reduce((s, v) => s + (v.volume.trim() ? Math.max(1, v.copiesCount || 1) : 0), 0)} עותקים)`
                        : "אשר והוסף לאוצר (Enter)"}
                    </button>
                  </div>
                </form>
              </div>
            </>
          )}
        </div>
      )}

      {showRevPatternBuilder && activeReviewItem && revSetName.trim() && (
        <SetPatternBuilderModal
          setName={revSetName.trim()}
          sampleTitle={revTitle.trim() || revSetName.trim()}
          initialField={revPatternBuilderField}
          currentKind="queue"
          currentId={activeReviewItem.id}
          currentVolume={revVolume}
          currentSubSeries={revSubSeries}
          onApplied={async (updated) => {
            if (updated?.title) setRevTitle(updated.title);
            if (typeof updated?.sub_series === "string") setRevSubSeries(updated.sub_series);
            if (typeof updated?.volume === "string") setRevVolume(updated.volume);
            await Promise.all([loadQueue(), onReload()]);
          }}
          onClose={() => setShowRevPatternBuilder(false)}
        />
      )}

      {showRecycleBin && (
        <RecycleBinModal
          onClose={() => setShowRecycleBin(false)}
          onRestoredBook={async () => {
            await Promise.all([loadQueue(), onReload()]);
          }}
          onRestoredAi={async () => {
            await Promise.all([loadQueue(), onReload()]);
          }}
        />
      )}
    </div>
  );
};
