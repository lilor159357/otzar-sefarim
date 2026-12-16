import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  Unlock,
  Upload,
} from "lucide-react";
import { useStrings } from "../lib/stringsContext.tsx";
import {
  CsvPatchDiffTable,
  type CsvColumnDef,
  type CsvPatchPreviewResult,
  type PreviewSource,
} from "./CsvPatchDiffTable.tsx";
import type { AiCsvStatus } from "../../../shared/aiCsvStatus.ts";
import { SearchableSelect } from "./SearchableSelect.tsx";
import { LocalScanSuspiciousCharsCard } from "./LocalScanSuspiciousCharsCard.tsx";
import type { BookSuspiciousCharWarning } from "../lib/torahUtils.ts";

interface CsvPatchUndoStatus {
  available: boolean;
  appliedAt: string | null;
  updatedCount: number;
  updatedColumns: string[];
  backupPath: string | null;
  backupExists: boolean;
  undoneAt: string | null;
}

interface SmartExportPlanSummary {
  totalMatchingBooks: number;
  totalMatchingUnits: number;
  exportCount: number;
  exportedUnitsCount: number;
  exportedSetsCount: number;
  remainingBooksCount: number;
  batchSize: number | null;
  overflowTolerance: number;
  overflowUsed: number;
  overflowSetName: string | null;
  giantSetExceeded: boolean;
  giantSetName: string | null;
  firstBarcode: string | null;
  lastBarcode: string | null;
}

interface LastExportBatchItem {
  barcode: string;
  title: string;
  setName: string;
  isChecked: boolean;
  aiCsvStatus?: AiCsvStatus;
}

interface LastExportBatchStatus {
  available: boolean;
  exportedAt: string | null;
  scope: string | null;
  checkedFilter: string | null;
  batchSize: number | null;
  overflowTolerance: number;
  totalBarcodes: number;
  uncheckedCount: number;
  pendingCount?: number;
  checkedCount: number;
  items: LastExportBatchItem[];
}

interface PendingProposalsSummary {
  count: number;
  books: Array<{ barcode: string; title: string; setName: string; savedAt: string; fields: string[] }>;
}

export interface SmartCsvPatchPanelProps {
  initialFilteredBarcodes?: string[] | null;
  focusNonce?: number;
  onCatalogUpdated?: () => Promise<void> | void;
}

const AI_CLEANUP_PROMPT_TEMPLATE = [
  "אתה ספרן תורני מומחה ועורך נתוני קטלוג מדויק.",
  "מצורף קובץ CSV של ספריית אוצר ספרים.",
  "הנחיות חובה שאסור להפר:",
  "1. אל תשנה בשום אופן את עמודת barcode — היא המזהה היחיד לעדכון בספרייה.",
  "2. שמור על כותרות העמודות בדיוק כפי שהן בקובץ.",
  '3. בשדות מרובי ערכים (title, author, category): הפרד בין ערכים מרובים באמצעות " | " (קו אנכי עם רווחים). אם יש ערך יחיד — אל תוסיף " | ".',
  "4. בעמודת tags: הפרד תגיות בפסיק (,) ושמור על גרשיים תורניים תקינים (כגון ש\"ס, רמב\"ם, שו\"ת) בלי לחתוך מילים.",
  "5. בעמודת format_size השתמש רק באחד מהערכים: רגיל, גדול (פוליו), בינוני, קטן (כיס).",
  '6. אל תנחש מידע לא ודאי ואל תכתוב "לא צוין" או "לא ידוע" — אם ערך לא ידוע בוודאות, השאר את התא ריק או השאר את הערך המקורי.',
  "7. עץ היררכיה של 4 רמות והפרדה נקייה בין title, set_name, sub_series ו-volume:",
  '   - רמה 1 (שורש — title ו-set_name): אל תדרוס את title בשם החטיבה/תת-הסדרה! אם set_name מכיל את שם החיבור המלא (למשל "אבי עזרי") ו-title זהה ל-sub_series ("נשים, קדושה") — תקן את title ל-"אבי עזרי" והשאר את "נשים, קדושה" רק ב-sub_series.',
  '   - אל תכפיל את sub_series או את volume בסוף עמודת title כשהם מופיעים בעמודות הייעודיות שלהם (למשל title="תורה שלמה - לך לך" עם sub_series="לך לך" ← תקן את title ל-"תורה שלמה").',
  "   - רמה 2 (כרך כללי בסט — set_global_number): מספר רציף בסדרה בלבד (כגון ג׳ או טווח ד׳–ה׳), בלי לערבב עם כרך פנימי.",
  '   - רמה 3 (חטיבה/ענף — sub_series): שם חטיבה או מסכת נקייה ללא אות כרך. אם השתרבבה סיומת כרך לתוך sub_series (למשל sub_series="זרעים חלק ג" ו-volume="ג׳") ← הפרד ל-sub_series="זרעים" ו-volume="חלק ג׳".',
  '   - רמה 4 (כרך/חלק פנימי — volume): מלא "חלק א׳"/"חלק ב׳" רק כשאותה חטיבה (sub_series) עצמה מפוצלת לכמה כרכים, או כשאין sub_series.',
  '8. אחידות שמות מחברים (כולל סוגריים): אם מחבר מופיע בעקביות בסט או בקובץ עם כינויו המוכר בסוגריים (למשל "הרב שלמה זלמן אוירבך (הגרש״ז)") — אחד מחברים חסרי סוגריים לאותו נוסח אחיד, אך אל תאחד כאשר מדובר בשני אישים שונים החולקים שם בסיס.',
  "9. החזר לי קובץ CSV תקני להורדה (UTF-8 עם BOM) שמכיל אך ורק את השורות שבהן ביצעת תיקון או השלמה בפועל.",
].join("\n");

export const SmartCsvPatchPanel: React.FC<SmartCsvPatchPanelProps> = ({
  initialFilteredBarcodes,
  focusNonce = 0,
  onCatalogUpdated,
}) => {
  const { t } = useStrings();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [metaCols, setMetaCols] = useState<CsvColumnDef[]>([]);
  const [metaCabinets, setMetaCabinets] = useState<Array<{ id: number; code: string; main_subject: string; count?: number }>>([]);
  const [metaSets, setMetaSets] = useState<Array<{ set_name: string; count: number; cabinetIds?: number[]; countsByCabinet?: Record<string, number> }>>([]);
  const [exportSetCabinetFilter, setExportSetCabinetFilter] = useState<string>("all");
  const [exportFilterNotice, setExportFilterNotice] = useState<string | null>(null);
  const [undoStatus, setUndoStatus] = useState<CsvPatchUndoStatus | null>(null);

  // Smart Export state
  const [exportScope, setExportScope] = useState<"all" | "filtered" | "cabinet" | "set">(
    initialFilteredBarcodes && initialFilteredBarcodes.length > 0 ? "filtered" : "all"
  );
  const [exportCabinetId, setExportCabinetId] = useState<string>("");
  const [exportSetName, setExportSetName] = useState<string>("");
  const [exportCheckedFilter, setExportCheckedFilter] = useState<"unchecked_only" | "all">("unchecked_only");
  const [exportBatchSize, setExportBatchSize] = useState<number | null>(null);
  const [exportOverflowTolerance, setExportOverflowTolerance] = useState<number>(30);
  const [exportPreview, setExportPreview] = useState<SmartExportPlanSummary | null>(null);
  const [exportPreviewLoading, setExportPreviewLoading] = useState(false);
  const [exportCols, setExportCols] = useState<Record<string, boolean>>({});
  const [exporting, setExporting] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);

  // Clean batch marking state
  const [lastExportBatch, setLastExportBatch] = useState<LastExportBatchStatus | null>(null);
  const [cleanBatchMode, setCleanBatchMode] = useState<"all" | "up_to_barcode">("all");
  const [cleanUpToBarcode, setCleanUpToBarcode] = useState<string>("");
  const [cleanConfirm, setCleanConfirm] = useState<{
    sliceCount: number;
    toMarkCount: number;
    alreadyCheckedCount: number;
    mode: "all" | "up_to_barcode";
    upToBarcode?: string;
  } | null>(null);
  const [markingClean, setMarkingClean] = useState(false);
  const [postApplyPrompt, setPostApplyPrompt] = useState(false);

  // Import & Preview state
  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState<string>("");
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [allowOperationalFields, setAllowOperationalFields] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<CsvPatchPreviewResult | null>(null);
  const [previewSource, setPreviewSource] = useState<PreviewSource>("csv");
  const [suspiciousCharWarnings, setSuspiciousCharWarnings] = useState<BookSuspiciousCharWarning[]>([]);
  const [includeAuthorUnification, setIncludeAuthorUnification] = useState(false);
  const [lastScanIncludeAuthors, setLastScanIncludeAuthors] = useState(false);
  const [pendingSummary, setPendingSummary] = useState<PendingProposalsSummary>({ count: 0, books: [] });
  const [selectedCols, setSelectedCols] = useState<Record<string, boolean>>({});
  const [protectEmptyByCol, setProtectEmptyByCol] = useState<Record<string, boolean>>({});
  const [selectedCells, setSelectedCells] = useState<Record<string, Record<string, boolean>>>({});
  const [selectedZeroDiff, setSelectedZeroDiff] = useState<Record<string, boolean>>({});
  const [pendingRejectOverride, setPendingRejectOverride] = useState<Record<string, boolean>>({});
  const [diffFilterText, setDiffFilterText] = useState("");
  const [diffFieldFilter, setDiffFieldFilter] = useState<string>("all");
  const [onlyWarningsFilter, setOnlyWarningsFilter] = useState(false);
  const [showMissingBarcodes, setShowMissingBarcodes] = useState(false);

  // Apply & Undo state
  const [applying, setApplying] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadMetaAndUndo = useCallback(async () => {
    try {
      const [metaRes, undoRes, batchRes, pendingRes] = await Promise.all([
        fetch("/api/export/smart-meta"),
        fetch("/api/maintenance/csv-patch/undo-status"),
        fetch("/api/maintenance/csv-patch/last-export-batch"),
        fetch("/api/maintenance/csv-patch/pending"),
      ]);
      if (metaRes.ok) {
        const m = await metaRes.json();
        const cols: CsvColumnDef[] = Array.isArray(m.columns) ? m.columns : [];
        setMetaCols(cols);
        setMetaCabinets(Array.isArray(m.cabinets) ? m.cabinets : []);
        setMetaSets(Array.isArray(m.sets) ? m.sets : []);
        setExportCols((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          const init: Record<string, boolean> = {};
          for (const c of cols) init[c.key] = Boolean(c.defaultExport);
          return init;
        });
      }
      if (undoRes.ok) {
        const u = await undoRes.json();
        setUndoStatus(u);
      }
      if (batchRes.ok) {
        const b = (await batchRes.json()) as LastExportBatchStatus;
        setLastExportBatch(b);
        setCleanUpToBarcode((prev) => {
          if (prev && b.items?.some((it) => it.barcode === prev)) return prev;
          return b.items?.[0]?.barcode || "";
        });
      }
      if (pendingRes.ok) {
        const ps = (await pendingRes.json()) as PendingProposalsSummary;
        setPendingSummary({
          count: Number(ps?.count || 0),
          books: Array.isArray(ps?.books) ? ps.books : [],
        });
      }
    } catch {}
  }, []);

  const refreshPendingSummary = useCallback(async () => {
    try {
      const pendingRes = await fetch("/api/maintenance/csv-patch/pending");
      if (!pendingRes.ok) return;
      const ps = (await pendingRes.json()) as PendingProposalsSummary;
      const next: PendingProposalsSummary = {
        count: Number(ps?.count || 0),
        books: Array.isArray(ps?.books) ? ps.books : [],
      };
      setPendingSummary((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    } catch {}
  }, []);

  useEffect(() => {
    void loadMetaAndUndo();
  }, [loadMetaAndUndo]);

  useEffect(() => {
    const onFocus = () => {
      void refreshPendingSummary();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("otzar-pending-proposals-changed", onFocus);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshPendingSummary();
      }
    }, 5000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("otzar-pending-proposals-changed", onFocus);
      window.clearInterval(timer);
    };
  }, [refreshPendingSummary]);

  const fetchExportPreview = useCallback(async () => {
    if (
      (exportScope === "cabinet" && !exportCabinetId) ||
      (exportScope === "set" && !exportSetName) ||
      (exportScope === "filtered" && (!initialFilteredBarcodes || initialFilteredBarcodes.length === 0))
    ) {
      setExportPreview(null);
      return;
    }
    setExportPreviewLoading(true);
    try {
      const res = await fetch("/api/export/books-smart-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: exportScope,
          barcodes: exportScope === "filtered" ? initialFilteredBarcodes || [] : undefined,
          cabinetId: exportScope === "cabinet" && exportCabinetId ? Number(exportCabinetId) : undefined,
          setName: exportScope === "set" ? exportSetName : undefined,
          checkedFilter: exportCheckedFilter,
          batchSize: exportBatchSize,
          overflowTolerance: exportOverflowTolerance,
        }),
      });
      if (res.ok) {
        const p = (await res.json()) as SmartExportPlanSummary;
        setExportPreview(p);
      }
    } catch {
    } finally {
      setExportPreviewLoading(false);
    }
  }, [exportScope, exportCabinetId, exportSetName, initialFilteredBarcodes, exportCheckedFilter, exportBatchSize, exportOverflowTolerance]);

  useEffect(() => {
    void fetchExportPreview();
  }, [fetchExportPreview]);

  useEffect(() => {
    if (focusNonce > 0) {
      if (initialFilteredBarcodes && initialFilteredBarcodes.length > 0) {
        setExportScope("filtered");
      }
      setTimeout(() => {
        panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 80);
    }
  }, [focusNonce, initialFilteredBarcodes]);

  const applyPresetColumns = (preset: "catalog_default" | "set_only" | "all") => {
    const next: Record<string, boolean> = {};
    for (const c of metaCols) {
      if (c.key === "barcode") next[c.key] = true;
      else if (preset === "all") next[c.key] = true;
      else if (preset === "set_only") next[c.key] = c.group === "set" || c.key === "title";
      else next[c.key] = Boolean(c.defaultExport);
    }
    setExportCols(next);
  };

  const handleSmartExport = async () => {
    setExporting(true);
    setNotice(null);
    try {
      const chosenCols = metaCols
        .filter((c) => c.key === "barcode" || Boolean(exportCols[c.key]))
        .map((c) => c.key);

      const res = await fetch("/api/export/books-smart.csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: exportScope,
          barcodes: exportScope === "filtered" ? initialFilteredBarcodes || [] : undefined,
          cabinetId: exportScope === "cabinet" && exportCabinetId ? Number(exportCabinetId) : undefined,
          setName: exportScope === "set" ? exportSetName : undefined,
          columns: chosenCols,
          checkedFilter: exportCheckedFilter,
          batchSize: exportBatchSize,
          overflowTolerance: exportOverflowTolerance,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "שגיאה בייצוא קובץ ה-CSV");
      }
      const rowCount = Number(res.headers.get("X-Export-Row-Count") || "0");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "otzar-ai-export.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice({ kind: "ok", text: `יוצאו בהצלחה ${rowCount} ספרים עם ${chosenCols.length} עמודות לקובץ otzar-ai-export.csv` });
      setCleanConfirm(null);
      setPostApplyPrompt(false);
      await Promise.all([loadMetaAndUndo(), fetchExportPreview()]);
    } catch (err: any) {
      setNotice({ kind: "err", text: err?.message || "שגיאה בייצוא ה-CSV" });
    } finally {
      setExporting(false);
    }
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(AI_CLEANUP_PROMPT_TEMPLATE);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2800);
    } catch {
      setNotice({ kind: "err", text: "לא ניתן להעתיק אוטומטית ללוח בדפדפן זה" });
    }
  };

  const initPreviewSelectionState = useCallback((p: CsvPatchPreviewResult, source: PreviewSource) => {
    const initCols: Record<string, boolean> = {};
    const initProtect: Record<string, boolean> = {};
    for (const c of p.columns) {
      initCols[c.key] = !c.locked && c.changedRowsCount > 0;
      // Local scanner proposes deterministic redundant-field clearing for volume/sub_series only.
      initProtect[c.key] =
        source === "local_scan" && (c.key === "volume" || c.key === "sub_series") ? false : true;
    }
    const initCells: Record<string, Record<string, boolean>> = {};
    const initZeroDiff: Record<string, boolean> = {};
    for (const r of p.rows) {
      if (r.zeroRemainingDiff) {
        initZeroDiff[r.barcode] = true;
      } else if (r.lockedOnlyDiff) {
        initZeroDiff[r.barcode] = false;
      }
      const bookCells: Record<string, boolean> = {};
      for (const [col, cell] of Object.entries(r.cells)) {
        const colOk = Boolean(initCols[col]);
        const isInvalid = cell.warnings.some((w) => w.code === "invalid_value");
        const isProtectedClear = cell.isClearingToEmpty && initProtect[col] !== false;
        bookCells[col] = colOk && !isProtectedClear && !isInvalid;
      }
      initCells[r.barcode] = bookCells;
    }
    setPreview(p);
    setPreviewSource(source);
    if (source !== "local_scan") {
      setSuspiciousCharWarnings([]);
    }
    setSelectedCols(initCols);
    setProtectEmptyByCol(initProtect);
    setSelectedCells(initCells);
    setSelectedZeroDiff(initZeroDiff);
    setPendingRejectOverride({});
    setDiffFieldFilter("all");
    setDiffFilterText("");
    setOnlyWarningsFilter(false);
  }, []);

  const runPreview = useCallback(
    async (textToPreview: string, unlockOperational: boolean) => {
      if (!textToPreview.trim()) {
        setNotice({ kind: "err", text: t("errors.csvPatchEmpty") });
        return;
      }
      setPreviewing(true);
      setNotice(null);
      try {
        const res = await fetch("/api/maintenance/csv-patch/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            csvText: textToPreview,
            allowOperationalFields: unlockOperational,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || t("errors.csvPatchEmpty"));
        initPreviewSelectionState(data as CsvPatchPreviewResult, "csv");
      } catch (err: any) {
        setPreview(null);
        setNotice({ kind: "err", text: err?.message || t("errors.csvPatchEmpty") });
      } finally {
        setPreviewing(false);
      }
    },
    [t, initPreviewSelectionState]
  );

  const handleLoadPendingPreview = useCallback(
    async (unlockOperational: boolean = allowOperationalFields) => {
      setPreviewing(true);
      setNotice(null);
      try {
        const res = await fetch("/api/maintenance/csv-patch/pending/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            allowOperationalFields: unlockOperational,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "שגיאה בטעינת הספרים הממתינים לאישור");
        const p = data as CsvPatchPreviewResult & { pendingBarcodesCount?: number };
        initPreviewSelectionState(p, "pending");
      } catch (err: any) {
        setPreview(null);
        setNotice({ kind: "err", text: err?.message || "שגיאה בטעינת הספרים הממתינים לאישור" });
      } finally {
        setPreviewing(false);
      }
    },
    [allowOperationalFields, initPreviewSelectionState]
  );

  const handleRunLocalScanPreview = useCallback(
    async (includeAuthors: boolean = includeAuthorUnification) => {
      setPreviewing(true);
      setNotice(null);
      try {
        const res = await fetch("/api/maintenance/csv-patch/local-scan/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ includeAuthorUnification: includeAuthors }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "שגיאה בסריקת ליקויי היררכיה במאגר");
        const scanResult = data as CsvPatchPreviewResult & {
          scannedBooksCount?: number;
          suspiciousCharWarnings?: BookSuspiciousCharWarning[];
        };
        const warnings = Array.isArray(scanResult.suspiciousCharWarnings)
          ? scanResult.suspiciousCharWarnings
          : [];
        setLastScanIncludeAuthors(includeAuthors);
        setSuspiciousCharWarnings(warnings);
        initPreviewSelectionState(scanResult, "local_scan");
        if (scanResult.rows.length === 0) {
          const warnSuffix =
            warnings.length > 0
              ? ` (נמצאו ${warnings.length} ${warnings.length === 1 ? "ספר" : "ספרים"} עם תווים חשודים לבדיקה ידנית מטה)`
              : "";
          setNotice({
            kind: "ok",
            text: `נסרקו ${Number(scanResult.scannedBooksCount ?? scanResult.summary.totalCsvRows ?? 0)} ספרים במאגר — לא נמצאו ליקויי היררכיה או כפילויות הדורשים תיקון${warnSuffix}.`,
          });
        }
      } catch (err: any) {
        setPreview(null);
        setSuspiciousCharWarnings([]);
        setNotice({ kind: "err", text: err?.message || "שגיאה בסריקת ליקויי היררכיה במאגר" });
      } finally {
        setPreviewing(false);
      }
    },
    [includeAuthorUnification, initPreviewSelectionState]
  );

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    const text = await file.text();
    setCsvText(text);
    await runPreview(text, allowOperationalFields);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const colLabelMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of metaCols) m.set(c.key, c.label);
    return m;
  }, [metaCols]);

  const handleToggleColumn = useCallback(
    (colKey: string) => {
      if (!preview) return;
      const isCurrentlyActive = Boolean(selectedCols[colKey]);
      const protect = protectEmptyByCol[colKey] !== false;

      if (!isCurrentlyActive) {
        setSelectedCols((prev) => ({ ...prev, [colKey]: true }));
        setSelectedCells((prev) => {
          const next = { ...prev };
          for (const row of preview.rows) {
            const cell = row.cells[colKey];
            if (!cell) continue;
            if (cell.isClearingToEmpty && protect) continue;
            if (cell.warnings.some((w) => w.code === "invalid_value")) continue;
            next[row.barcode] = { ...(next[row.barcode] || {}), [colKey]: true };
          }
          return next;
        });
        return;
      }

      let available = 0;
      let checked = 0;
      for (const row of preview.rows) {
        const cell = row.cells[colKey];
        if (!cell) continue;
        if (cell.isClearingToEmpty && protect) continue;
        if (cell.warnings.some((w) => w.code === "invalid_value")) continue;
        available++;
        if (selectedCells[row.barcode]?.[colKey]) checked++;
      }

      if (available === 0 || checked === available) {
        setSelectedCols((prev) => ({ ...prev, [colKey]: false }));
        setSelectedCells((prev) => {
          const next = { ...prev };
          for (const row of preview.rows) {
            if (next[row.barcode]?.[colKey]) {
              next[row.barcode] = { ...next[row.barcode], [colKey]: false };
            }
          }
          return next;
        });
      } else {
        setSelectedCells((prev) => {
          const next = { ...prev };
          for (const row of preview.rows) {
            const cell = row.cells[colKey];
            if (!cell) continue;
            if (cell.isClearingToEmpty && protect) continue;
            if (cell.warnings.some((w) => w.code === "invalid_value")) continue;
            next[row.barcode] = { ...(next[row.barcode] || {}), [colKey]: true };
          }
          return next;
        });
      }
    },
    [preview, selectedCols, protectEmptyByCol, selectedCells]
  );

  const handleHideColumn = useCallback(
    (colKey: string) => {
      setSelectedCols((prev) => ({ ...prev, [colKey]: false }));
      if (!preview) return;
      setSelectedCells((prev) => {
        const next = { ...prev };
        for (const row of preview.rows) {
          if (next[row.barcode]?.[colKey]) {
            next[row.barcode] = { ...next[row.barcode], [colKey]: false };
          }
        }
        return next;
      });
    },
    [preview]
  );

  const handleToggleProtectEmpty = useCallback(
    (colKey: string, nextVal: boolean) => {
      setProtectEmptyByCol((prev) => ({ ...prev, [colKey]: nextVal }));
      if (nextVal && preview) {
        setSelectedCells((prev) => {
          const next = { ...prev };
          for (const row of preview.rows) {
            const cell = row.cells[colKey];
            if (cell?.isClearingToEmpty && next[row.barcode]?.[colKey]) {
              next[row.barcode] = { ...next[row.barcode], [colKey]: false };
            }
          }
          return next;
        });
      }
    },
    [preview]
  );

  const handleToggleBook = useCallback(
    (barcode: string, visibleAvailableCols: string[]) => {
      if (visibleAvailableCols.length === 0) return;
      setSelectedCells((prev) => {
        const curBook = prev[barcode] || {};
        const checkedCount = visibleAvailableCols.filter((c) => Boolean(curBook[c])).length;
        const nextState = checkedCount < visibleAvailableCols.length;
        const updatedBook = { ...curBook };
        for (const c of visibleAvailableCols) {
          updatedBook[c] = nextState;
        }
        return { ...prev, [barcode]: updatedBook };
      });
    },
    []
  );

  const handleToggleCell = useCallback((barcode: string, colKey: string) => {
    setSelectedCells((prev) => {
      const curBook = prev[barcode] || {};
      return {
        ...prev,
        [barcode]: { ...curBook, [colKey]: !curBook[colKey] },
      };
    });
  }, []);

  const handleToggleZeroDiffBook = useCallback((barcode: string) => {
    setSelectedZeroDiff((prev) => ({ ...prev, [barcode]: !prev[barcode] }));
  }, []);

  const handleBulkSelectVisible = useCallback(
    (selectAll: boolean, visibleRows: Array<{ barcode: string; availableCols: string[]; isNoDiffRow?: boolean }>) => {
      setSelectedCells((prev) => {
        const next = { ...prev };
        for (const item of visibleRows) {
          if (item.isNoDiffRow) continue;
          const updatedBook = { ...(next[item.barcode] || {}) };
          for (const c of item.availableCols) {
            updatedBook[c] = selectAll;
          }
          next[item.barcode] = updatedBook;
        }
        return next;
      });
      setSelectedZeroDiff((prev) => {
        const next = { ...prev };
        for (const item of visibleRows) {
          if (item.isNoDiffRow) {
            next[item.barcode] = selectAll;
          }
        }
        return next;
      });
    },
    []
  );

  const handleDismissPendingBook = async (barcode: string) => {
    try {
      const res = await fetch("/api/maintenance/csv-patch/pending/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcodes: [barcode], nextStatus: "unchecked" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בהסרה מרשימת ההמתנה");
      await Promise.all([loadMetaAndUndo(), onCatalogUpdated?.()]);
      await handleLoadPendingPreview(allowOperationalFields);
    } catch (err: any) {
      setNotice({ kind: "err", text: err?.message || "שגיאה בהסרה מרשימת ההמתנה" });
    }
  };

  const handleApplyPatch = async () => {
    if (!preview) return;
    const selectedCellsByBarcode: Record<string, string[]> = {};
    const approvedZeroDiffBarcodes: string[] = [];
    const pendingReviewByBarcode: Record<string, boolean> = {};
    let hasAnyAction = false;

    for (const row of preview.rows) {
      if (row.zeroRemainingDiff || row.lockedOnlyDiff) {
        if (selectedZeroDiff[row.barcode]) {
          approvedZeroDiffBarcodes.push(row.barcode);
          hasAnyAction = true;
        }
        continue;
      }
      const approvedCols: string[] = [];
      let availableCount = 0;
      for (const colStat of preview.columns) {
        if (colStat.locked || !selectedCols[colStat.key]) continue;
        const cell = row.cells[colStat.key];
        if (!cell) continue;
        const protect = protectEmptyByCol[colStat.key] !== false;
        if (cell.isClearingToEmpty && protect) continue;
        if (cell.warnings.some((w) => w.code === "invalid_value")) continue;
        availableCount++;
        if (selectedCells[row.barcode]?.[colStat.key]) {
          approvedCols.push(colStat.key);
        }
      }
      const rejectedCount = availableCount - approvedCols.length;
      const defaultPending = previewSource !== "local_scan" && approvedCols.length === 0 && rejectedCount > 0;
      const markPending =
        previewSource !== "local_scan" &&
        rejectedCount > 0 &&
        (row.barcode in pendingRejectOverride ? Boolean(pendingRejectOverride[row.barcode]) : defaultPending);

      selectedCellsByBarcode[row.barcode] = approvedCols;
      if (previewSource !== "local_scan") {
        pendingReviewByBarcode[row.barcode] = markPending;
      }
      if (approvedCols.length > 0 || markPending) {
        hasAnyAction = true;
      }
    }

    if (!hasAnyAction) return;

    setApplying(true);
    setNotice(null);
    try {
      const endpoint =
        previewSource === "pending"
          ? "/api/maintenance/csv-patch/pending/apply"
          : previewSource === "local_scan"
          ? "/api/maintenance/csv-patch/local-scan/apply"
          : "/api/maintenance/csv-patch/apply";
      const payload =
        previewSource === "local_scan"
          ? {
              includeAuthorUnification: lastScanIncludeAuthors,
              selectedCellsByBarcode,
              protectEmptyByColumn: protectEmptyByCol,
            }
          : {
              ...(previewSource === "csv" ? { csvText } : {}),
              selectedCellsByBarcode,
              approvedZeroDiffBarcodes,
              pendingReviewByBarcode,
              protectEmptyByColumn: protectEmptyByCol,
              allowOperationalFields,
            };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בהחלת העדכונים");

      const updatedCount = Number(data.updatedBooksCount || 0);
      const approvedZeroCount = Number(data.approvedZeroDiffCount || 0);
      const pendingCount = Number(data.pendingMarkedCount || 0);
      const parts: string[] = [];
      if (updatedCount > 0) parts.push(`עודכנו בהצלחה ${updatedCount} ספרים`);
      if (approvedZeroCount > 0) parts.push(`אושרו וסומנו כנבדק ${approvedZeroCount} ספרים (0 הבדלים נותרו)`);
      if (pendingCount > 0) parts.push(`${pendingCount} ספרים נשמרו במצב "נבדק ולא אושר" לחזרה בהמשך`);
      setNotice({
        kind: "ok",
        text: `${parts.join(" · ")} (גיבוי מקומי נשמר לפני ההחלה והשינויים בתור לסנכרון ענן)`,
      });
      setPreview(null);
      setSuspiciousCharWarnings([]);
      setCsvText("");
      setCsvFileName("");
      setCleanConfirm(null);
      if (previewSource === "csv" && updatedCount > 0) {
        setPostApplyPrompt(true);
      }
      await Promise.all([loadMetaAndUndo(), fetchExportPreview(), onCatalogUpdated?.()]);
    } catch (err: any) {
      setNotice({ kind: "err", text: err?.message || "שגיאה בהחלת עדכוני ה-CSV" });
    } finally {
      setApplying(false);
    }
  };

  const handleUndoLastPatch = async () => {
    setUndoing(true);
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/csv-patch/undo", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("errors.csvPatchNoBackupFound"));
      setConfirmUndo(false);
      setNotice({
        kind: "ok",
        text: `שוחזרו ${data.restoredCount} ספרים מהגיבוי שלפני ייבוא ה-CSV האחרון (עם חותמת זמן עדכנית לסנכרון ענן)`,
      });
      await Promise.all([loadMetaAndUndo(), fetchExportPreview(), onCatalogUpdated?.()]);
    } catch (err: any) {
      setNotice({ kind: "err", text: err?.message || t("errors.csvPatchNoBackupFound") });
    } finally {
      setUndoing(false);
    }
  };

  const handlePrepareMarkClean = async () => {
    if (!lastExportBatch?.available) return;
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/csv-patch/mark-clean-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: cleanBatchMode,
          upToBarcode: cleanBatchMode === "up_to_barcode" ? cleanUpToBarcode : undefined,
          dryRun: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בחישוב הספרים לסימון");
      setCleanConfirm({
        sliceCount: Number(data.sliceCount || 0),
        toMarkCount: Number(data.toMarkCount || 0),
        alreadyCheckedCount: Number(data.alreadyCheckedCount || 0),
        mode: cleanBatchMode,
        upToBarcode: cleanBatchMode === "up_to_barcode" ? cleanUpToBarcode : undefined,
      });
    } catch (err: any) {
      setNotice({ kind: "err", text: err?.message || "שגיאה בחישוב הספרים לסימון" });
    }
  };

  const handleConfirmMarkClean = async () => {
    if (!cleanConfirm) return;
    setMarkingClean(true);
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/csv-patch/mark-clean-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: cleanConfirm.mode,
          upToBarcode: cleanConfirm.upToBarcode,
          dryRun: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בסימון ספרים נקיים");
      setCleanConfirm(null);
      setPostApplyPrompt(false);
      setNotice({
        kind: "ok",
        text: `סומנו כנבדקים ${data.markedCount} ספרים נקיים מתוך חבילת הייצוא האחרונה (ועודכנו לסנכרון ענן)`,
      });
      await Promise.all([loadMetaAndUndo(), fetchExportPreview(), onCatalogUpdated?.()]);
    } catch (err: any) {
      setNotice({ kind: "err", text: err?.message || "שגיאה בסימון ספרים נקיים" });
    } finally {
      setMarkingClean(false);
    }
  };

  return (
    <div
      ref={panelRef}
      className="p-5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] space-y-5"
    >
      {/* Header + Undo Action */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--otzar-border-muted)] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 font-bold text-base">
            <FileSpreadsheet className="w-5 h-5 text-[var(--otzar-accent)] shrink-0" />
            <span>{t("settings.smartCsvTitle")}</span>
          </div>
          <p className="text-xs text-[var(--otzar-text-muted)]">
            {t("settings.smartCsvSubtitle")}
          </p>
        </div>

        {undoStatus?.available && (
          <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 text-xs">
            <span className="text-[var(--otzar-text)] tabular-nums">
              ייבוא CSV אחרון: <strong>{undoStatus.updatedCount}</strong> ספרים (
              {undoStatus.appliedAt ? new Date(undoStatus.appliedAt).toLocaleString("he-IL") : ""})
            </span>
            {!confirmUndo ? (
              <button
                type="button"
                onClick={() => setConfirmUndo(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-400 dark:border-amber-700 bg-[var(--otzar-bg)] hover:bg-amber-100/70 dark:hover:bg-amber-900/30 font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300" />
                <span>{t("settings.smartCsvUndoButton")}</span>
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={undoing}
                  onClick={() => void handleUndoLastPatch()}
                  className="px-2.5 py-1 rounded-md bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                >
                  {undoing ? "משחזר..." : "אשר שחזור"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmUndo(false)}
                  className="px-2 py-1 rounded-md border border-[var(--otzar-border-muted)] cursor-pointer"
                >
                  ביטול
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 p-3 rounded-lg border text-xs font-medium ${
            notice.kind === "ok"
              ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
              : "border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-800 text-red-800 dark:text-red-200"
          }`}
        >
          {notice.kind === "ok" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span dir="auto">{notice.text}</span>
        </div>
      )}

      {/* 1. SMART EXPORT FOR AI */}
      <section className="p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-sm">1. ייצוא ממוקד לטיוב בצ'אט AI</h3>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => applyPresetColumns("catalog_default")}
              className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:border-[var(--otzar-accent)] cursor-pointer"
            >
              ברירת מחדל לקיטלוג (מומלץ)
            </button>
            <button
              type="button"
              onClick={() => applyPresetColumns("set_only")}
              className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:border-[var(--otzar-accent)] cursor-pointer"
            >
              שדות סט וסדרה בלבד
            </button>
            <button
              type="button"
              onClick={() => applyPresetColumns("all")}
              className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:border-[var(--otzar-accent)] cursor-pointer"
            >
              כל העמודות
            </button>
          </div>
        </div>

        {/* Scope */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <span className="block font-semibold text-[var(--otzar-text-muted)]">טווח ספרים לייצוא</span>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: "כל הספרים" },
                  {
                    id: "filtered",
                    label: `סינון חיפוש נוכחי (${initialFilteredBarcodes?.length || 0})`,
                    disabled: !initialFilteredBarcodes || initialFilteredBarcodes.length === 0,
                  },
                  { id: "cabinet", label: "לפי ארון" },
                  { id: "set", label: "לפי סט" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={"disabled" in opt ? opt.disabled : false}
                  onClick={() => setExportScope(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium tabular-nums cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    exportScope === opt.id
                      ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent)] text-white"
                      : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] hover:border-[var(--otzar-accent)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {exportScope === "cabinet" && (
            <div className="space-y-1.5">
              <label htmlFor="smart-csv-cabinet" className="block font-semibold text-[var(--otzar-text-muted)]">
                בחר ארון לייצוא
              </label>
              <SearchableSelect
                id="smart-csv-cabinet"
                ariaLabel="בחר ארון לייצוא"
                value={exportCabinetId}
                onChange={setExportCabinetId}
                allLabel="-- בחר ארון --"
                allValue=""
                options={(() => {
                  const mapped = metaCabinets.map((c) => ({
                    value: String(c.id),
                    label: `ארון ${c.code}${c.main_subject ? ` · ${c.main_subject}` : ""}`,
                    count: Number(c.count ?? 0),
                    keywords: `${c.code} ${c.main_subject || ""}`,
                  }));
                  return [...mapped.filter((o) => o.count > 0), ...mapped.filter((o) => o.count === 0)];
                })()}
              />
            </div>
          )}

          {exportScope === "set" && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label htmlFor="smart-csv-set-cab" className="block font-semibold text-[var(--otzar-text-muted)]">
                    סנן סטים לפי ארון (אופציונלי)
                  </label>
                  <SearchableSelect
                    id="smart-csv-set-cab"
                    ariaLabel="סנן סטים לפי ארון"
                    value={exportSetCabinetFilter}
                    onChange={(nextCabId) => {
                      setExportSetCabinetFilter(nextCabId);
                      setExportFilterNotice(null);
                      if (nextCabId !== "all" && exportSetName) {
                        const chosenSet = metaSets.find((s) => s.set_name === exportSetName);
                        const cabNum = Number(nextCabId);
                        const inCab = chosenSet?.cabinetIds
                          ? chosenSet.cabinetIds.includes(cabNum)
                          : Boolean(chosenSet?.countsByCabinet?.[nextCabId]);
                        if (!inCab) {
                          setExportSetName("");
                          setExportFilterNotice(`הבחירה בסט "${exportSetName}" נוקתה כי אינו נמצא בארון שנבחר.`);
                        }
                      }
                    }}
                    allLabel={t("search.allCabinets")}
                    allValue="all"
                    allCount={metaSets.length}
                    options={(() => {
                      const mapped = metaCabinets.map((c) => ({
                        value: String(c.id),
                        label: `ארון ${c.code}${c.main_subject ? ` · ${c.main_subject}` : ""}`,
                        count: metaSets.filter((s) => s.cabinetIds?.includes(c.id)).length,
                        keywords: `${c.code} ${c.main_subject || ""}`,
                      }));
                      return [...mapped.filter((o) => o.count > 0), ...mapped.filter((o) => o.count === 0)];
                    })()}
                    compact
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="smart-csv-set" className="block font-semibold text-[var(--otzar-text-muted)]">
                    בחר סט לייצוא
                  </label>
                  <SearchableSelect
                    id="smart-csv-set"
                    ariaLabel="בחר סט לייצוא"
                    value={exportSetName}
                    onChange={(val) => {
                      setExportSetName(val);
                      setExportFilterNotice(null);
                    }}
                    allLabel="-- בחר סט --"
                    allValue=""
                    options={metaSets
                      .filter((s) => {
                        if (exportSetCabinetFilter === "all") return true;
                        const cabNum = Number(exportSetCabinetFilter);
                        return s.cabinetIds?.includes(cabNum) || Boolean(s.countsByCabinet?.[exportSetCabinetFilter]);
                      })
                      .map((s) => ({
                        value: s.set_name,
                        label: s.set_name,
                        count:
                          exportSetCabinetFilter !== "all" && s.countsByCabinet?.[exportSetCabinetFilter] != null
                            ? s.countsByCabinet[exportSetCabinetFilter]
                            : s.count,
                      }))}
                    compact
                  />
                </div>
              </div>
              {exportFilterNotice && (
                <p className="text-[11px] text-[var(--otzar-text-muted)]">{exportFilterNotice}</p>
              )}
            </div>
          )}
        </div>

        {/* Checked Filter + Batch Size & Set Overflow Tolerance */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1">
          <div className="space-y-1.5">
            <span className="block font-semibold text-[var(--otzar-text-muted)]">סינון לפי בדיקת AI CSV</span>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "unchecked_only", label: "רק ספרים שטרם נבדקו ב-AI CSV" },
                  { id: "all", label: "הכול (כולל שכבר נבדקו)" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setExportCheckedFilter(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                    exportCheckedFilter === opt.id
                      ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent)] text-white"
                      : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] hover:border-[var(--otzar-accent)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block font-semibold text-[var(--otzar-text-muted)]">גודל מנה וחריגה מאושרת להשלמת סט</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { value: null, label: "הכול" },
                  { value: 100, label: "100" },
                  { value: 150, label: "150" },
                  { value: 200, label: "200" },
                ] as const
              ).map((opt) => (
                <button
                  key={String(opt.value)}
                  type="button"
                  onClick={() => setExportBatchSize(opt.value)}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium tabular-nums cursor-pointer ${
                    exportBatchSize === opt.value
                      ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent)] text-white"
                      : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] hover:border-[var(--otzar-accent)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}

              <label className="inline-flex items-center gap-1.5 mr-1 text-[11px] text-[var(--otzar-text-muted)]">
                <span>חריגה לסט: +</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  disabled={exportBatchSize === null}
                  value={exportOverflowTolerance}
                  onChange={(e) => setExportOverflowTolerance(Math.max(0, Number(e.target.value) || 0))}
                  className="w-16 px-2 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] text-center tabular-nums disabled:opacity-40"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Columns checklist */}
        <div className="space-y-2 text-xs">
          <div className="font-semibold text-[var(--otzar-text-muted)]">
            עמודות לייצוא (עמודת barcode נעולה כחובה לזיהוי חוזר)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
            {metaCols.map((col) => {
              const isKey = col.key === "barcode";
              const checked = isKey || Boolean(exportCols[col.key]);
              return (
                <label
                  key={col.key}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs ${
                    isKey
                      ? "border-[var(--otzar-accent)]/40 bg-[var(--otzar-surface)] opacity-90"
                      : col.lockedOperational
                      ? "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/60 text-[var(--otzar-text-muted)] cursor-pointer"
                      : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={isKey}
                    onChange={(e) =>
                      setExportCols((prev) => ({ ...prev, [col.key]: e.target.checked }))
                    }
                    className="accent-[var(--otzar-accent)]"
                  />
                  <span className="truncate" title={col.label}>
                    {col.label}
                  </span>
                  {isKey && <Lock className="w-3 h-3 text-[var(--otzar-accent)] shrink-0 mr-auto" />}
                </label>
              );
            })}
          </div>
        </div>

        {/* Live Pre-Download Preview */}
        {exportPreview && (
          <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs space-y-1 tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                {exportPreviewLoading ? (
                  <span className="text-[var(--otzar-text-muted)]">מחשב כמות לייצוא...</span>
                ) : exportPreview.exportCount === 0 ? (
                  <span className="text-[var(--otzar-text-muted)] font-medium">לא נמצאו ספרים לייצוא לפי הסינון הנבחר.</span>
                ) : (
                  <span>
                    ייוצאו כעת <strong className="text-[var(--otzar-accent)]">{exportPreview.exportCount}</strong> ספרים
                    {exportPreview.batchSize != null && exportPreview.totalMatchingBooks > exportPreview.exportCount && (
                      <> מתוך {exportPreview.totalMatchingBooks} תואמים ({exportPreview.remainingBooksCount} יישארו למנות הבאות)</>
                    )}
                    {exportPreview.exportedSetsCount > 0 && (
                      <> · כולל {exportPreview.exportedSetsCount} סטים שלמים</>
                    )}
                  </span>
                )}
              </div>
              {exportPreview.firstBarcode && exportPreview.lastBarcode && (
                <span className="text-[11px] font-mono text-[var(--otzar-text-muted)]" dir="ltr">
                  {exportPreview.firstBarcode} … {exportPreview.lastBarcode}
                </span>
              )}
            </div>
            {exportPreview.overflowUsed > 0 && !exportPreview.giantSetExceeded && (
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                חריגה מאושרת של +{exportPreview.overflowUsed} ספרים להשלמת הסט האחרון{exportPreview.overflowSetName ? ` ("${exportPreview.overflowSetName}")` : ""} בשלמותו.
              </div>
            )}
            {exportPreview.giantSetExceeded && (
              <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  שים לב: הסט הראשון{exportPreview.giantSetName ? ` ("${exportPreview.giantSetName}")` : ""} כולל {exportPreview.exportCount} ספרים — גדול מתקרת המנה והחריגה, ולכן ייוצא בשלמותו במנה זו.
                </span>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={
              exporting ||
              (exportScope === "cabinet" && !exportCabinetId) ||
              (exportScope === "set" && !exportSetName) ||
              (exportPreview !== null && exportPreview.exportCount === 0)
            }
            onClick={() => void handleSmartExport()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>{exporting ? "מייצא..." : t("settings.smartCsvExportButton")}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyPrompt()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:border-[var(--otzar-accent)] cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
            <span>{promptCopied ? "הפרומפט הועתק ללוח!" : t("settings.smartCsvCopyPromptButton")}</span>
          </button>

          {promptCopied && (
            <span className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">
              {t("settings.smartCsvPromptCopied")}
            </span>
          )}
        </div>
      </section>

      {/* 2. SAFE CSV PATCH IMPORT & DIFF PREVIEW */}
      <section className="p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] space-y-4">
        {/* Helper: Mark clean books from last export batch (all or up to specific barcode) */}
        {lastExportBatch?.available && (
          <div
            className={`p-3 rounded-lg border text-xs space-y-2.5 ${
              postApplyPrompt && lastExportBatch.uncheckedCount > 0
                ? "border-emerald-400 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/20"
                : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="font-semibold text-[var(--otzar-text)]">
                  סמן כנבדקים גם ספרים נקיים מחבילת הייצוא האחרונה
                </div>
                <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                  חבילה אחרונה ({lastExportBatch.exportedAt ? new Date(lastExportBatch.exportedAt).toLocaleString("he-IL") : ""}):{" "}
                  <strong>{lastExportBatch.totalBarcodes}</strong> ספרים · נבדקו:{" "}
                  <strong>{lastExportBatch.checkedCount}</strong>
                  {(lastExportBatch.pendingCount || 0) > 0 && (
                    <>
                      {" "}· ממתינים לאישור:{" "}
                      <strong className="text-amber-700 dark:text-amber-300">{lastExportBatch.pendingCount}</strong>
                    </>
                  )}
                  {" "}· טרם נבדקו:{" "}
                  <strong className="text-[var(--otzar-accent)]">{lastExportBatch.uncheckedCount}</strong>
                </div>
              </div>
            </div>

            {lastExportBatch.uncheckedCount > 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="cleanBatchMode"
                      checked={cleanBatchMode === "all"}
                      onChange={() => {
                        setCleanBatchMode("all");
                        setCleanConfirm(null);
                      }}
                      className="accent-[var(--otzar-accent)]"
                    />
                    <span>כל החבילה</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="cleanBatchMode"
                      checked={cleanBatchMode === "up_to_barcode"}
                      onChange={() => {
                        setCleanBatchMode("up_to_barcode");
                        setCleanConfirm(null);
                      }}
                      className="accent-[var(--otzar-accent)]"
                    />
                    <span>עד ברקוד מסוים (לפי סדר החבילה)</span>
                  </label>

                  {cleanBatchMode === "up_to_barcode" && (
                    <select
                      value={cleanUpToBarcode}
                      onChange={(e) => {
                        setCleanUpToBarcode(e.target.value);
                        setCleanConfirm(null);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] max-w-xs tabular-nums"
                    >
                      {lastExportBatch.items.map((item, idx) => (
                        <option key={item.barcode} value={item.barcode}>
                          #{idx + 1} · {item.barcode} · {item.title || "ללא כותר"}
                          {item.aiCsvStatus === "pending"
                            ? " (נבדק ולא אושר)"
                            : item.isChecked
                            ? " (נבדק)"
                            : " (טרם נבדק)"}
                        </option>
                      ))}
                    </select>
                  )}

                  {!cleanConfirm && (
                    <button
                      type="button"
                      onClick={() => void handlePrepareMarkClean()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>סמן כנבדקים מחבילת הייצוא</span>
                    </button>
                  )}
                </div>

                {cleanConfirm && (
                  <div className="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-[var(--otzar-accent)]/40 bg-[var(--otzar-surface-alt)] tabular-nums">
                    <span>
                      {cleanConfirm.toMarkCount > 0
                        ? `יסומנו כנבדקים ${cleanConfirm.toMarkCount} ספרים שטרם נבדקו (מתוך ${cleanConfirm.sliceCount} בחיתוך).`
                        : `כל ${cleanConfirm.sliceCount} הספרים בחיתוך כבר מסומנים כנבדקים.`}
                    </span>
                    {cleanConfirm.toMarkCount > 0 && (
                      <button
                        type="button"
                        disabled={markingClean}
                        onClick={() => void handleConfirmMarkClean()}
                        className="px-3 py-1 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                      >
                        {markingClean ? "מסמן..." : "אשר סימון"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCleanConfirm(null)}
                      className="px-2.5 py-1 rounded-md border border-[var(--otzar-border-muted)] cursor-pointer"
                    >
                      ביטול
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                כל הספרים בחבילת הייצוא האחרונה כבר מסומנים כנבדקים.
              </div>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-semibold text-sm">2. ייבוא עדכוני CSV (Patch לפי ברקוד בלבד)</h3>
            <p className="text-[11px] text-[var(--otzar-text-muted)]">
              מעדכן ספרים קיימים בלבד — אינו יוצר ספרים חדשים ואינו מוחק ספרים שלא מופיעים בקובץ.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={previewing}
              onClick={() => void handleRunLocalScanPreview(includeAuthorUnification)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-accent)]/50 bg-[var(--otzar-surface-alt)] hover:bg-[var(--otzar-surface)] text-xs font-semibold text-[var(--otzar-accent)] cursor-pointer disabled:opacity-45"
            >
              <Search className="w-3.5 h-3.5" />
              <span>סרוק ליקויי היררכיה וכפילויות במאגר</span>
            </button>

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeAuthorUnification}
                onChange={(e) => {
                  const next = e.target.checked;
                  setIncludeAuthorUnification(next);
                  if (previewSource === "local_scan" && preview) {
                    void handleRunLocalScanPreview(next);
                  }
                }}
                className="accent-[var(--otzar-accent)]"
              />
              <span>כלול איחוד מחברים בסוגריים</span>
            </label>

            <button
              type="button"
              disabled={previewing || pendingSummary.count === 0}
              onClick={() => void handleLoadPendingPreview(allowOperationalFields)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                pendingSummary.count > 0
                  ? "border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 hover:bg-amber-100/70"
                  : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)]"
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>ממתינים לאישור ({pendingSummary.count})</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPasteBox((v) => !v)}
              className="text-xs font-medium text-[var(--otzar-accent)] hover:underline cursor-pointer"
            >
              {showPasteBox ? "הסתר תיבת הדבקה" : "או הדבק טקסט CSV קצר ישירות"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void handleFileSelected(e)}
            className="hidden"
            id="smart-csv-patch-upload"
          />
          <label
            htmlFor="smart-csv-patch-upload"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:border-[var(--otzar-accent)] font-semibold cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[var(--otzar-accent)]" />
            <span>{csvFileName ? `נבחר: ${csvFileName}` : "בחר קובץ CSV להשוואה"}</span>
          </label>

          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer">
            <input
              type="checkbox"
              checked={allowOperationalFields}
              onChange={(e) => {
                const next = e.target.checked;
                setAllowOperationalFields(next);
                if (previewSource === "pending" && preview) {
                  void handleLoadPendingPreview(next);
                } else if (csvText.trim()) {
                  void runPreview(csvText, next);
                }
              }}
              className="accent-[var(--otzar-accent)]"
            />
            {allowOperationalFields ? (
              <Unlock className="w-3.5 h-3.5 text-amber-600" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-[var(--otzar-text-muted)]" />
            )}
            <span>שחרר נעילת שדות תפעוליים (ארון, מדף, סטטוס, עובי, עמודים)</span>
          </label>

          {csvText.trim() && (
            <button
              type="button"
              disabled={previewing}
              onClick={() => void runPreview(csvText, allowOperationalFields)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] font-semibold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${previewing ? "animate-spin" : ""}`} />
              <span>{previewing ? "מחשב השוואה..." : t("settings.smartCsvPreviewButton")}</span>
            </button>
          )}
        </div>

        {showPasteBox && (
          <div className="space-y-2">
            <textarea
              dir="ltr"
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={"barcode,title,set_name\n100101,ברכות,תלמוד בבלי"}
              className="w-full p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono text-xs"
            />
            <button
              type="button"
              disabled={previewing || !csvText.trim()}
              onClick={() => void runPreview(csvText, allowOperationalFields)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
            >
              {previewing ? "בודק..." : t("settings.smartCsvPreviewButton")}
            </button>
          </div>
        )}

        {/* DIFF PREVIEW WORKSPACE */}
        {preview && (
          <div className="space-y-3">
            {previewSource === "local_scan" && (
              <div className="p-2.5 rounded-lg border border-[var(--otzar-accent)]/35 bg-[var(--otzar-surface-alt)] text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[var(--otzar-text)]">
                  <Search className="w-4 h-4 text-[var(--otzar-accent)] shrink-0" />
                  <span>
                    מציג תיקוני היררכיה וכפילויות שזוהו בסריקה מקומית במאגר — ללא שינוי סטטוס בדיקת ה-AI (
                    <code dir="ltr" className="text-[11px]">ai_csv_status</code>
                    ), עם גיבוי אוטומטי, אפשרות שחזור וסנכרון לענן.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setSuspiciousCharWarnings([]);
                  }}
                  className="text-[11px] underline text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                >
                  סגור תוצאות סריקה
                </button>
              </div>
            )}

            {previewSource === "local_scan" && suspiciousCharWarnings.length > 0 && (
              <LocalScanSuspiciousCharsCard warnings={suspiciousCharWarnings} />
            )}

            {previewSource === "pending" && (
              <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/25 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>
                    מציג הצעות שמורות במצב <strong>"נבדק ולא אושר"</strong> מול הנתונים העדכניים בקטלוג — ללא הרצת בדיקת AI חדשה.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="text-[11px] underline text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                >
                  סגור רשימת ממתינים
                </button>
              </div>
            )}

            <CsvPatchDiffTable
              preview={preview}
              previewSource={previewSource}
              selectedCols={selectedCols}
              protectEmptyByCol={protectEmptyByCol}
              selectedCells={selectedCells}
              selectedZeroDiff={selectedZeroDiff}
              pendingRejectOverride={pendingRejectOverride}
              diffFilterText={diffFilterText}
              diffFieldFilter={diffFieldFilter}
              onlyWarningsFilter={onlyWarningsFilter}
              showMissingBarcodes={showMissingBarcodes}
              applying={applying}
              colLabelMap={colLabelMap}
              onToggleColumn={handleToggleColumn}
              onHideColumn={handleHideColumn}
              onToggleProtectEmpty={handleToggleProtectEmpty}
              onToggleBook={handleToggleBook}
              onToggleZeroDiffBook={handleToggleZeroDiffBook}
              onToggleCell={handleToggleCell}
              onToggleBookPendingReject={(barcode, nextVal) =>
                setPendingRejectOverride((prev) => ({ ...prev, [barcode]: nextVal }))
              }
              onBulkSelectVisible={handleBulkSelectVisible}
              onChangeDiffFilterText={setDiffFilterText}
              onChangeDiffFieldFilter={setDiffFieldFilter}
              onChangeOnlyWarningsFilter={setOnlyWarningsFilter}
              onToggleShowMissingBarcodes={() => setShowMissingBarcodes((v) => !v)}
              onDismissPendingBook={
                previewSource === "pending" ? (bc) => void handleDismissPendingBook(bc) : undefined
              }
              onApply={() => void handleApplyPatch()}
              applyButtonLabel={(booksCount, pendingCount, zeroDiffCount = 0) => {
                if (previewSource === "local_scan") {
                  return `החל תיקוני היררכיה נבחרים (${booksCount} ספרים)`;
                }
                if (booksCount === 0 && zeroDiffCount > 0 && pendingCount === 0) {
                  return `אשר וסמן כנבדק (${zeroDiffCount} ספרים עם 0 הבדלים)`;
                }
                if (booksCount > 0 && zeroDiffCount > 0 && pendingCount === 0) {
                  return `החל עדכונים (${booksCount}) ואשר ${zeroDiffCount} ללא הבדלים`;
                }
                if ((booksCount > 0 || zeroDiffCount > 0) && pendingCount > 0) {
                  return `החל ואשר (${booksCount + zeroDiffCount} ספרים) ושמור ${pendingCount} להמתנה`;
                }
                if (booksCount === 0 && pendingCount > 0) {
                  return `שמור ${pendingCount} ספרים במצב "נבדק ולא אושר"`;
                }
                return t("settings.smartCsvApplyButton", { count: booksCount });
              }}
            />
          </div>
        )}
      </section>
    </div>
  );
};
