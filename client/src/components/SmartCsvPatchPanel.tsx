import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Upload,
} from "lucide-react";
import { useStrings } from "../lib/stringsContext.tsx";

interface CsvColumnDef {
  key: string;
  label: string;
  group: "key" | "catalog" | "set" | "operational";
  defaultExport: boolean;
  lockedOperational: boolean;
  multiPipe?: boolean;
}

interface CellWarning {
  code: string;
  message: string;
}

interface DiffCellPreview {
  column: string;
  before: string;
  after: string;
  isClearingToEmpty: boolean;
  warnings: CellWarning[];
}

interface DiffBookPreview {
  barcode: string;
  bookTitle: string;
  cells: Record<string, DiffCellPreview>;
}

interface ColumnStatsPreview {
  key: string;
  label: string;
  locked: boolean;
  changedRowsCount: number;
  nonEmptyChangeCount: number;
  protectedEmptyCount: number;
  warningCount: number;
}

interface CsvPatchPreviewResult {
  summary: {
    totalCsvRows: number;
    matchedBooksCount: number;
    booksWithChangesCount: number;
    unchangedCount: number;
    notFoundCount: number;
    notFoundBarcodes: string[];
    duplicateSkippedRowsCount: number;
    duplicateBarcodes: string[];
    emptyBarcodeRowsCount: number;
    ignoredHeaders: string[];
    lockedColumnsPresent: string[];
    allowOperationalFields: boolean;
  };
  columns: ColumnStatsPreview[];
  rows: DiffBookPreview[];
}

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
  checkedCount: number;
  items: LastExportBatchItem[];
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
  "7. החזר לי קובץ CSV תקני להורדה (UTF-8 עם BOM) שמכיל אך ורק את השורות שבהן ביצעת תיקון או השלמה בפועל.",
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
  const [metaCabinets, setMetaCabinets] = useState<Array<{ id: number; code: string; main_subject: string }>>([]);
  const [metaSets, setMetaSets] = useState<Array<{ set_name: string; count: number }>>([]);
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
  const [selectedCols, setSelectedCols] = useState<Record<string, boolean>>({});
  const [protectEmptyByCol, setProtectEmptyByCol] = useState<Record<string, boolean>>({});
  const [selectedBarcodes, setSelectedBarcodes] = useState<Record<string, boolean>>({});
  const [diffFilterText, setDiffFilterText] = useState("");
  const [onlyWarningsFilter, setOnlyWarningsFilter] = useState(false);
  const [showMissingBarcodes, setShowMissingBarcodes] = useState(false);

  // Apply & Undo state
  const [applying, setApplying] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadMetaAndUndo = useCallback(async () => {
    try {
      const [metaRes, undoRes, batchRes] = await Promise.all([
        fetch("/api/export/smart-meta"),
        fetch("/api/maintenance/csv-patch/undo-status"),
        fetch("/api/maintenance/csv-patch/last-export-batch"),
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
    } catch {}
  }, []);

  useEffect(() => {
    void loadMetaAndUndo();
  }, [loadMetaAndUndo]);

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

        const p = data as CsvPatchPreviewResult;
        setPreview(p);

        const initCols: Record<string, boolean> = {};
        const initProtect: Record<string, boolean> = {};
        for (const c of p.columns) {
          initCols[c.key] = !c.locked && c.changedRowsCount > 0;
          initProtect[c.key] = true; // Safe default: ON
        }
        setSelectedCols(initCols);
        setProtectEmptyByCol(initProtect);

        const initRows: Record<string, boolean> = {};
        for (const r of p.rows) {
          // Auto-select rows that have at least one non-protected change
          const hasEffective = Object.entries(r.cells).some(
            ([col, cell]) => !initCols[col] ? false : !cell.isClearingToEmpty
          );
          initRows[r.barcode] = hasEffective;
        }
        setSelectedBarcodes(initRows);
      } catch (err: any) {
        setPreview(null);
        setNotice({ kind: "err", text: err?.message || t("errors.csvPatchEmpty") });
      } finally {
        setPreviewing(false);
      }
    },
    [t]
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

  // Compute effective cell updates given current toggles (selectedCols & protectEmptyByCol)
  const effectiveRowStates = useMemo(() => {
    if (!preview) return [];
    const q = diffFilterText.trim().toLowerCase();
    return preview.rows
      .map((row) => {
        const visibleCells: DiffCellPreview[] = [];
        let effectiveCellCount = 0;
        let warningCount = 0;
        let invalidCount = 0;
        for (const colStat of preview.columns) {
          const cell = row.cells[colStat.key];
          if (!cell) continue;
          const colActive = Boolean(selectedCols[colStat.key]) && !colStat.locked;
          const protect = protectEmptyByCol[colStat.key] !== false;
          const skippedByProtect = cell.isClearingToEmpty && protect;
          if (colActive) {
            visibleCells.push(cell);
            if (!skippedByProtect) {
              effectiveCellCount++;
              warningCount += cell.warnings.length;
              if (cell.warnings.some((w) => w.code === "invalid_value")) invalidCount++;
            }
          }
        }
        return {
          row,
          visibleCells,
          effectiveCellCount,
          warningCount,
          invalidCount,
        };
      })
      .filter((item) => item.visibleCells.length > 0)
      .filter((item) => {
        if (onlyWarningsFilter && item.warningCount === 0) return false;
        if (!q) return true;
        return (
          item.row.barcode.toLowerCase().includes(q) ||
          item.row.bookTitle.toLowerCase().includes(q)
        );
      });
  }, [preview, selectedCols, protectEmptyByCol, diffFilterText, onlyWarningsFilter]);

  const effectiveSelectedSummary = useMemo(() => {
    if (!preview) return { books: 0, cells: 0, warnings: 0, invalids: 0 };
    let books = 0;
    let cells = 0;
    let warnings = 0;
    let invalids = 0;
    for (const row of preview.rows) {
      if (!selectedBarcodes[row.barcode]) continue;
      let rowCells = 0;
      for (const colStat of preview.columns) {
        if (colStat.locked || !selectedCols[colStat.key]) continue;
        const cell = row.cells[colStat.key];
        if (!cell) continue;
        const protect = protectEmptyByCol[colStat.key] !== false;
        if (cell.isClearingToEmpty && protect) continue;
        rowCells++;
        warnings += cell.warnings.length;
        if (cell.warnings.some((w) => w.code === "invalid_value")) invalids++;
      }
      if (rowCells > 0) {
        books++;
        cells += rowCells;
      }
    }
    return { books, cells, warnings, invalids };
  }, [preview, selectedBarcodes, selectedCols, protectEmptyByCol]);

  const colLabelMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of metaCols) m.set(c.key, c.label);
    return m;
  }, [metaCols]);

  const handleApplyPatch = async () => {
    if (!preview || effectiveSelectedSummary.books === 0) return;
    setApplying(true);
    setNotice(null);
    try {
      const chosenBarcodes = Object.entries(selectedBarcodes)
        .filter(([, v]) => Boolean(v))
        .map(([k]) => k);
      const chosenCols = Object.entries(selectedCols)
        .filter(([, v]) => Boolean(v))
        .map(([k]) => k);

      const res = await fetch("/api/maintenance/csv-patch/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvText,
          selectedBarcodes: chosenBarcodes,
          selectedColumns: chosenCols,
          protectEmptyByColumn: protectEmptyByCol,
          allowOperationalFields,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בהחלת העדכונים");

      setNotice({
        kind: "ok",
        text: `עודכנו בהצלחה ${data.updatedBooksCount} ספרים וסומנו כנבדקים ב-AI CSV (גיבוי מקומי נשמר לפני ההחלה והשינויים בתור לסנכרון ענן)`,
      });
      setPreview(null);
      setCsvText("");
      setCsvFileName("");
      setCleanConfirm(null);
      setPostApplyPrompt(true);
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
              <select
                id="smart-csv-cabinet"
                value={exportCabinetId}
                onChange={(e) => setExportCabinetId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                <option value="">-- בחר ארון --</option>
                {metaCabinets.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    ארון {c.code}{c.main_subject ? ` · ${c.main_subject}` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          {exportScope === "set" && (
            <div className="space-y-1.5">
              <label htmlFor="smart-csv-set" className="block font-semibold text-[var(--otzar-text-muted)]">
                בחר סט לייצוא
              </label>
              <select
                id="smart-csv-set"
                value={exportSetName}
                onChange={(e) => setExportSetName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                <option value="">-- בחר סט --</option>
                {metaSets.map((s) => (
                  <option key={s.set_name} value={s.set_name}>
                    {s.set_name} ({s.count} ספרים)
                  </option>
                ))}
              </select>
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
                  <strong>{lastExportBatch.checkedCount}</strong> · טרם נבדקו:{" "}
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
                          #{idx + 1} · {item.barcode} · {item.title || "ללא כותר"}{item.isChecked ? " (נבדק)" : " (טרם נבדק)"}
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

          <button
            type="button"
            onClick={() => setShowPasteBox((v) => !v)}
            className="text-xs font-medium text-[var(--otzar-accent)] hover:underline cursor-pointer"
          >
            {showPasteBox ? "הסתר תיבת הדבקה" : "או הדבק טקסט CSV קצר ישירות"}
          </button>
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
                if (csvText.trim()) {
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
          <div className="space-y-4 pt-2 border-t border-[var(--otzar-border-muted)]">
            {/* Top Summary Counters */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs tabular-nums">
              <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                <div className="text-[var(--otzar-text-muted)]">שורות שנקראו</div>
                <div className="text-base font-bold">{preview.summary.totalCsvRows}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-[var(--otzar-accent)]/40 bg-[var(--otzar-bg)]">
                <div className="text-[var(--otzar-text-muted)]">ישתנו בפועל (מסומן)</div>
                <div className="text-base font-bold text-[var(--otzar-accent)]">
                  {effectiveSelectedSummary.books} ספרים · {effectiveSelectedSummary.cells} שדות
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                <div className="text-[var(--otzar-text-muted)]">ללא שינוי</div>
                <div className="text-base font-bold">{preview.summary.unchangedCount}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                <div className="text-[var(--otzar-text-muted)]">לא נמצאו במאגר</div>
                <div className="text-base font-bold">
                  {preview.summary.notFoundCount}
                  {preview.summary.notFoundCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowMissingBarcodes((v) => !v)}
                      className="mr-2 text-[11px] font-normal text-[var(--otzar-accent)] hover:underline cursor-pointer"
                    >
                      {showMissingBarcodes ? "הסתר" : "הצג"}
                    </button>
                  )}
                </div>
              </div>
              <div
                className={`p-2.5 rounded-lg border ${
                  preview.summary.duplicateSkippedRowsCount > 0
                    ? "border-amber-400 bg-amber-50/70 dark:bg-amber-950/20"
                    : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                }`}
              >
                <div className="text-[var(--otzar-text-muted)]">כפולים שדולגו</div>
                <div className="text-base font-bold">
                  {preview.summary.duplicateSkippedRowsCount} שורות
                </div>
              </div>
            </div>

            {preview.summary.duplicateBarcodes.length > 0 && (
              <div className="p-2.5 rounded-lg border border-amber-300 bg-amber-50/80 dark:bg-amber-950/20 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong>ברקודים כפולים בקובץ ה-CSV (דולגו לשמירה על שלמות הנתונים):</strong>{" "}
                  <span className="font-mono" dir="ltr">
                    {preview.summary.duplicateBarcodes.join(", ")}
                  </span>
                </div>
              </div>
            )}

            {showMissingBarcodes && preview.summary.notFoundBarcodes.length > 0 && (
              <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs">
                <strong>ברקודים מה-CSV שלא קיימים בקטלוג (דולגו):</strong>{" "}
                <span className="font-mono" dir="ltr">
                  {preview.summary.notFoundBarcodes.join(", ")}
                </span>
              </div>
            )}

            {preview.summary.lockedColumnsPresent.length > 0 && (
              <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs flex items-center gap-2 text-[var(--otzar-text-muted)]">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>
                  עמודות תפעוליות נעולות כברירת מחדל (לא ישונו):{" "}
                  <strong className="text-[var(--otzar-text)]">
                    {preview.summary.lockedColumnsPresent.map((k) => colLabelMap.get(k) || k).join(", ")}
                  </strong>
                </span>
              </div>
            )}

            {/* Per-Column Controls + Protect Empty Toggle */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--otzar-text-muted)]">
                שליטה לפי עמודות (כולל הגנת תאים ריקים לכל עמודה בנפרד)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {preview.columns
                  .filter((c) => c.changedRowsCount > 0 || c.locked)
                  .map((col) => {
                    const protectOn = protectEmptyByCol[col.key] !== false;
                    const active = Boolean(selectedCols[col.key]) && !col.locked;
                    return (
                      <div
                        key={col.key}
                        className={`p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
                          col.locked
                            ? "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/50 opacity-70"
                            : active
                            ? "border-[var(--otzar-border)] bg-[var(--otzar-bg)]"
                            : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/60 opacity-75"
                        }`}
                      >
                        <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={col.locked}
                            checked={active}
                            onChange={(e) =>
                              setSelectedCols((prev) => ({ ...prev, [col.key]: e.target.checked }))
                            }
                            className="accent-[var(--otzar-accent)]"
                          />
                          <span>{col.label}</span>
                          <span className="text-[11px] font-normal text-[var(--otzar-text-muted)] tabular-nums">
                            ({col.changedRowsCount} שינויים)
                          </span>
                          {col.warningCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300 tabular-nums">
                              <AlertTriangle className="w-3 h-3" />
                              {col.warningCount}
                            </span>
                          )}
                        </label>

                        {!col.locked && (
                          <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={protectOn}
                              onChange={(e) =>
                                setProtectEmptyByCol((prev) => ({
                                  ...prev,
                                  [col.key]: e.target.checked,
                                }))
                              }
                              className="accent-[var(--otzar-accent)]"
                            />
                            <ShieldCheck
                              className={`w-3.5 h-3.5 ${
                                protectOn ? "text-emerald-600" : "text-red-500"
                              }`}
                            />
                            <span>אל תמחק בערך ריק</span>
                            {col.protectedEmptyCount > 0 && (
                              <span
                                className={`tabular-nums font-medium ${
                                  protectOn
                                    ? "text-emerald-700 dark:text-emerald-300"
                                    : "text-red-600 dark:text-red-400"
                                }`}
                              >
                                · {protectOn ? `מוגנים ממחיקה: ${col.protectedEmptyCount}` : `יימחקו: ${col.protectedEmptyCount}`}
                              </span>
                            )}
                          </label>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Diff Table Filter & Bulk Select */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...selectedBarcodes };
                    for (const item of effectiveRowStates) next[item.row.barcode] = true;
                    setSelectedBarcodes(next);
                  }}
                  className="px-2.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                >
                  סמן הכל המוצגים
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...selectedBarcodes };
                    for (const item of effectiveRowStates) next[item.row.barcode] = false;
                    setSelectedBarcodes(next);
                  }}
                  className="px-2.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                >
                  נקה בחירה
                </button>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyWarningsFilter}
                    onChange={(e) => setOnlyWarningsFilter(e.target.checked)}
                    className="accent-[var(--otzar-accent)]"
                  />
                  <span>הצג אזהרות Sanity בלבד</span>
                </label>
              </div>

              <input
                type="text"
                value={diffFilterText}
                onChange={(e) => setDiffFilterText(e.target.value)}
                placeholder="סנן לפי ברקוד או שם ספר..."
                className="px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] w-56"
              />
            </div>

            {/* Before <- After Diff Table */}
            <div className="max-h-[420px] overflow-auto rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
              {effectiveRowStates.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--otzar-text-muted)]">
                  אין שינויים להצגה לפי הסינון והעמודות הנבחרות.
                </div>
              ) : (
                <table className="w-full text-xs text-right border-collapse">
                  <thead className="sticky top-0 bg-[var(--otzar-surface)] border-b border-[var(--otzar-border-muted)] z-10">
                    <tr>
                      <th className="py-2 px-3 w-8"></th>
                      <th className="py-2 px-3">ספר וברקוד</th>
                      <th className="py-2 px-3">שדה</th>
                      <th className="py-2 px-3">לפני</th>
                      <th className="py-2 px-3">אחרי</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--otzar-border-muted)]">
                    {effectiveRowStates.map(({ row, visibleCells }) => {
                      const rowChecked = Boolean(selectedBarcodes[row.barcode]);
                      return visibleCells.map((cell, idx) => {
                        const protectOn = protectEmptyByCol[cell.column] !== false;
                        const skippedByProtect = cell.isClearingToEmpty && protectOn;
                        const isActualClearing = cell.isClearingToEmpty && !protectOn;
                        return (
                          <tr
                            key={`${row.barcode}-${cell.column}`}
                            className={rowChecked ? "" : "opacity-50"}
                          >
                            {idx === 0 && (
                              <td
                                rowSpan={visibleCells.length}
                                className="py-2 px-3 align-top border-l border-[var(--otzar-border-muted)]"
                              >
                                <input
                                  type="checkbox"
                                  checked={rowChecked}
                                  onChange={(e) =>
                                    setSelectedBarcodes((prev) => ({
                                      ...prev,
                                      [row.barcode]: e.target.checked,
                                    }))
                                  }
                                  className="accent-[var(--otzar-accent)]"
                                />
                              </td>
                            )}
                            {idx === 0 && (
                              <td
                                rowSpan={visibleCells.length}
                                className="py-2 px-3 align-top border-l border-[var(--otzar-border-muted)] min-w-[150px]"
                              >
                                <div className="font-mono font-semibold text-[var(--otzar-accent)]" dir="ltr">
                                  {row.barcode}
                                </div>
                                <div className="font-medium text-[var(--otzar-text)] line-clamp-2">
                                  {row.bookTitle || "—"}
                                </div>
                              </td>
                            )}
                            <td className="py-2 px-3 align-top font-semibold whitespace-nowrap">
                              {colLabelMap.get(cell.column) || cell.column}
                            </td>
                            <td className="py-2 px-3 align-top text-[var(--otzar-text-muted)] max-w-[240px] break-words">
                              {cell.before || <span className="italic opacity-60">(ריק)</span>}
                            </td>
                            <td className="py-2 px-3 align-top max-w-[280px] break-words space-y-1">
                              {skippedByProtect ? (
                                <div className="text-[var(--otzar-text-muted)]">
                                  מוגן ממחיקה — יישמר הערך הקיים
                                </div>
                              ) : isActualClearing ? (
                                <div className="inline-block px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 font-bold">
                                  [יימחק / ריק]
                                </div>
                              ) : (
                                <div className="font-medium text-emerald-700 dark:text-emerald-300">
                                  {cell.after}
                                </div>
                              )}
                              {!skippedByProtect &&
                                cell.warnings.map((w, wi) => (
                                  <div
                                    key={wi}
                                    className={`flex items-start gap-1 text-[11px] ${
                                      w.code === "invalid_value"
                                        ? "text-red-600 dark:text-red-400 font-semibold"
                                        : "text-amber-700 dark:text-amber-300"
                                    }`}
                                  >
                                    <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                    <span>{w.message}</span>
                                  </div>
                                ))}
                            </td>
                          </tr>
                        );
                      });
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Apply Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="text-xs text-[var(--otzar-text-muted)]">
                לפני ההחלה ייווצר אוטומטית גיבוי SQLite מקומי (pre-csv-patch) וכל העדכונים יסונכרנו לענן.
                {effectiveSelectedSummary.warnings > 0 && (
                  <span className="mr-2 text-amber-700 dark:text-amber-300 font-medium tabular-nums">
                    · {effectiveSelectedSummary.warnings} אזהרות בדיקה בערכים הנבחרים
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={applying || effectiveSelectedSummary.books === 0}
                onClick={() => void handleApplyPatch()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {applying
                    ? "מחיל עדכונים..."
                    : t("settings.smartCsvApplyButton", { count: effectiveSelectedSummary.books })}
                </span>
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
