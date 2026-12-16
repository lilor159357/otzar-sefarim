import React, { useEffect, useMemo, useRef } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { AiCsvStatus } from "../../../shared/aiCsvStatus.ts";

export interface CsvColumnDef {
  key: string;
  label: string;
  group: "key" | "catalog" | "set" | "operational";
  defaultExport: boolean;
  lockedOperational: boolean;
  multiPipe?: boolean;
}

export interface CellWarning {
  code: string;
  message: string;
}

export interface DiffCellPreview {
  column: string;
  before: string;
  after: string;
  isClearingToEmpty: boolean;
  warnings: CellWarning[];
}

export interface DiffBookPreview {
  barcode: string;
  bookTitle: string;
  aiCsvStatus?: AiCsvStatus;
  cells: Record<string, DiffCellPreview>;
  zeroRemainingDiff?: boolean;
  lockedOnlyDiff?: boolean;
}

export interface ColumnStatsPreview {
  key: string;
  label: string;
  locked: boolean;
  changedRowsCount: number;
  nonEmptyChangeCount: number;
  protectedEmptyCount: number;
  warningCount: number;
}

export interface CsvPatchPreviewResult {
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

export type PreviewSource = "csv" | "pending" | "local_scan";

interface TriStateCheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  title?: string;
  onChange: () => void;
  className?: string;
}

const TriStateCheckbox: React.FC<TriStateCheckboxProps> = ({
  checked,
  indeterminate = false,
  disabled = false,
  title,
  onChange,
  className = "accent-[var(--otzar-accent)]",
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = Boolean(indeterminate && !checked);
    }
  }, [indeterminate, checked]);

  return (
    <input
      ref={inputRef}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      title={title}
      onChange={onChange}
      className={className}
    />
  );
};

export interface CsvPatchDiffTableProps {
  preview: CsvPatchPreviewResult;
  previewSource: PreviewSource;
  selectedCols: Record<string, boolean>;
  protectEmptyByCol: Record<string, boolean>;
  selectedCells: Record<string, Record<string, boolean>>;
  selectedZeroDiff?: Record<string, boolean>;
  pendingRejectOverride: Record<string, boolean>;
  diffFilterText: string;
  diffFieldFilter: string;
  onlyWarningsFilter: boolean;
  showMissingBarcodes: boolean;
  applying: boolean;
  colLabelMap: Map<string, string>;
  onToggleColumn: (colKey: string) => void;
  onHideColumn: (colKey: string) => void;
  onToggleProtectEmpty: (colKey: string, nextVal: boolean) => void;
  onToggleBook: (barcode: string, visibleAvailableCols: string[]) => void;
  onToggleZeroDiffBook?: (barcode: string) => void;
  onToggleCell: (barcode: string, colKey: string) => void;
  onToggleBookPendingReject: (barcode: string, nextVal: boolean) => void;
  onBulkSelectVisible: (selectAll: boolean, visibleRows: Array<{ barcode: string; availableCols: string[]; isNoDiffRow?: boolean }>) => void;
  onChangeDiffFilterText: (text: string) => void;
  onChangeDiffFieldFilter: (fieldKey: string) => void;
  onChangeOnlyWarningsFilter: (onlyWarnings: boolean) => void;
  onToggleShowMissingBarcodes: () => void;
  onDismissPendingBook?: (barcode: string) => void;
  onApply: () => void;
  applyButtonLabel: (booksCount: number, pendingCount: number, zeroDiffCount?: number) => string;
}

export const CsvPatchDiffTable: React.FC<CsvPatchDiffTableProps> = ({
  preview,
  previewSource,
  selectedCols,
  protectEmptyByCol,
  selectedCells,
  selectedZeroDiff = {},
  pendingRejectOverride,
  diffFilterText,
  diffFieldFilter,
  onlyWarningsFilter,
  showMissingBarcodes,
  applying,
  colLabelMap,
  onToggleColumn,
  onHideColumn,
  onToggleProtectEmpty,
  onToggleBook,
  onToggleZeroDiffBook,
  onToggleCell,
  onToggleBookPendingReject,
  onBulkSelectVisible,
  onChangeDiffFilterText,
  onChangeDiffFieldFilter,
  onChangeOnlyWarningsFilter,
  onToggleShowMissingBarcodes,
  onDismissPendingBook,
  onApply,
  applyButtonLabel,
}) => {
  const isCellProtectedOrInvalid = (col: string, cell: DiffCellPreview): boolean => {
    const protect = protectEmptyByCol[col] !== false;
    if (cell.isClearingToEmpty && protect) return true;
    if (cell.warnings.some((w) => w.code === "invalid_value")) return true;
    return false;
  };

  // Compute column selection states (Column <-> Cell sync)
  const columnCheckStates = useMemo(() => {
    const map = new Map<
      string,
      { active: boolean; checked: boolean; indeterminate: boolean; availableCount: number; checkedCount: number }
    >();
    for (const col of preview.columns) {
      if (col.locked) {
        map.set(col.key, { active: false, checked: false, indeterminate: false, availableCount: 0, checkedCount: 0 });
        continue;
      }
      const active = Boolean(selectedCols[col.key]);
      let availableCount = 0;
      let checkedCount = 0;
      for (const row of preview.rows) {
        const cell = row.cells[col.key];
        if (!cell) continue;
        if (isCellProtectedOrInvalid(col.key, cell)) continue;
        availableCount++;
        if (selectedCells[row.barcode]?.[col.key]) {
          checkedCount++;
        }
      }
      const checked = active && availableCount > 0 && checkedCount === availableCount;
      const indeterminate = active && checkedCount > 0 && checkedCount < availableCount;
      map.set(col.key, { active, checked, indeterminate, availableCount, checkedCount });
    }
    return map;
  }, [preview, selectedCols, protectEmptyByCol, selectedCells]);

  // Rows filtered by active columns, optional field dropdown, warnings toggle, and search query.
  // Note: Unchecking individual cells NEVER hides rows from this list.
  const effectiveRowStates = useMemo(() => {
    const q = diffFilterText.trim().toLowerCase();
    return preview.rows
      .map((row) => {
        const visibleCells: DiffCellPreview[] = [];
        const availableCols: string[] = [];
        let checkedAvailableCount = 0;
        let warningCount = 0;

        for (const colStat of preview.columns) {
          if (colStat.locked || !selectedCols[colStat.key]) continue;
          if (diffFieldFilter !== "all" && colStat.key !== diffFieldFilter) continue;
          const cell = row.cells[colStat.key];
          if (!cell) continue;
          visibleCells.push(cell);
          const blocked = isCellProtectedOrInvalid(colStat.key, cell);
          if (!blocked) {
            availableCols.push(colStat.key);
            if (selectedCells[row.barcode]?.[colStat.key]) {
              checkedAvailableCount++;
            }
          }
          if (!(cell.isClearingToEmpty && protectEmptyByCol[colStat.key] !== false)) {
            warningCount += cell.warnings.length;
          }
        }

        // Compute book-wide pending-reject eligibility across ALL active columns (not just fieldFilter)
        let allActiveAvailable = 0;
        let allActiveChecked = 0;
        for (const colStat of preview.columns) {
          if (colStat.locked || !selectedCols[colStat.key]) continue;
          const cell = row.cells[colStat.key];
          if (!cell || isCellProtectedOrInvalid(colStat.key, cell)) continue;
          allActiveAvailable++;
          if (selectedCells[row.barcode]?.[colStat.key]) allActiveChecked++;
        }
        const rejectedSelectableCount = allActiveAvailable - allActiveChecked;
        const defaultPending = previewSource !== "local_scan" && allActiveChecked === 0 && rejectedSelectableCount > 0;
        const willMarkPending =
          previewSource !== "local_scan" &&
          rejectedSelectableCount > 0 &&
          (row.barcode in pendingRejectOverride ? Boolean(pendingRejectOverride[row.barcode]) : defaultPending);
        const isNoDiffRow = Boolean(row.zeroRemainingDiff || row.lockedOnlyDiff);

        return {
          row,
          visibleCells,
          availableCols,
          checkedAvailableCount,
          warningCount,
          rejectedSelectableCount,
          willMarkPending,
          isNoDiffRow,
        };
      })
      .filter((item) => item.visibleCells.length > 0 || (item.isNoDiffRow && diffFieldFilter === "all"))
      .filter((item) => {
        if (onlyWarningsFilter && item.warningCount === 0) return false;
        if (!q) return true;
        return (
          item.row.barcode.toLowerCase().includes(q) ||
          item.row.bookTitle.toLowerCase().includes(q)
        );
      });
  }, [
    preview,
    selectedCols,
    protectEmptyByCol,
    selectedCells,
    pendingRejectOverride,
    diffFilterText,
    diffFieldFilter,
    onlyWarningsFilter,
    previewSource,
  ]);

  // Real-time live summary across ALL active columns in preview.rows
  const effectiveSelectedSummary = useMemo(() => {
    let books = 0;
    let zeroDiffApproved = 0;
    let cells = 0;
    let pendingBooks = 0;
    let warnings = 0;

    for (const row of preview.rows) {
      if (row.zeroRemainingDiff || row.lockedOnlyDiff) {
        if (selectedZeroDiff[row.barcode]) {
          zeroDiffApproved++;
        }
        continue;
      }
      let rowApprovedCells = 0;
      let rowAvailableCells = 0;
      for (const colStat of preview.columns) {
        if (colStat.locked || !selectedCols[colStat.key]) continue;
        const cell = row.cells[colStat.key];
        if (!cell) continue;
        const protect = protectEmptyByCol[colStat.key] !== false;
        if (cell.isClearingToEmpty && protect) continue;
        const isInvalid = cell.warnings.some((w) => w.code === "invalid_value");
        if (isInvalid) continue;
        rowAvailableCells++;
        if (selectedCells[row.barcode]?.[colStat.key]) {
          rowApprovedCells++;
          warnings += cell.warnings.length;
        }
      }
      if (rowApprovedCells > 0) {
        books++;
        cells += rowApprovedCells;
      }
      const rejectedSelectable = rowAvailableCells - rowApprovedCells;
      const defaultPending = previewSource !== "local_scan" && rowApprovedCells === 0 && rejectedSelectable > 0;
      const markPending =
        previewSource !== "local_scan" &&
        rejectedSelectable > 0 &&
        (row.barcode in pendingRejectOverride ? Boolean(pendingRejectOverride[row.barcode]) : defaultPending);
      if (markPending) {
        pendingBooks++;
      }
    }
    return { books, zeroDiffApproved, cells, pendingBooks, warnings };
  }, [preview, selectedCols, protectEmptyByCol, selectedCells, selectedZeroDiff, pendingRejectOverride, previewSource]);

  const filterableColumns = useMemo(
    () => preview.columns.filter((c) => !c.locked && c.changedRowsCount > 0),
    [preview.columns]
  );

  return (
    <div className="space-y-4 pt-2 border-t border-[var(--otzar-border-muted)]">
      {/* Top Summary Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs tabular-nums">
        <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
          <div className="text-[var(--otzar-text-muted)]">
            {previewSource === "pending"
              ? "ספרים ברשימת ההמתנה"
              : previewSource === "local_scan"
              ? "ספרים שנסרקו במאגר"
              : "שורות שנקראו"}
          </div>
          <div className="text-base font-bold">{preview.summary.totalCsvRows}</div>
        </div>
        <div className="p-2.5 rounded-lg border border-[var(--otzar-accent)]/40 bg-[var(--otzar-bg)]">
          <div className="text-[var(--otzar-text-muted)]">ישתנו בפועל (מסומן)</div>
          <div className="text-base font-bold text-[var(--otzar-accent)]">
            {effectiveSelectedSummary.books} ספרים · {effectiveSelectedSummary.cells} שדות
          </div>
          {effectiveSelectedSummary.zeroDiffApproved > 0 && (
            <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
              + {effectiveSelectedSummary.zeroDiffApproved} יאושרו כנבדק (0 הבדלים)
            </div>
          )}
          {effectiveSelectedSummary.pendingBooks > 0 && (
            <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
              + {effectiveSelectedSummary.pendingBooks} יועברו ל"נבדק ולא אושר"
            </div>
          )}
        </div>
        <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
          <div className="text-[var(--otzar-text-muted)]">
            {previewSource === "local_scan" ? "תקינים ללא שינוי" : "ללא שינוי"}
          </div>
          <div className="text-base font-bold">{preview.summary.unchangedCount}</div>
        </div>
        <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
          <div className="text-[var(--otzar-text-muted)]">לא נמצאו במאגר</div>
          <div className="text-base font-bold">
            {preview.summary.notFoundCount}
            {preview.summary.notFoundCount > 0 && (
              <button
                type="button"
                onClick={onToggleShowMissingBarcodes}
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
          <div className="text-base font-bold">{preview.summary.duplicateSkippedRowsCount} שורות</div>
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
          <strong>ברקודים שלא קיימים בקטלוג (דולגו):</strong>{" "}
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
          שליטה לפי עמודות (לחיצה במצב חלקי תסמן את כל התאים הזמינים בעמודה; לחיצה כשהכול מסומן תכבה ותסתיר את העמודה)
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
          {preview.columns
            .filter((c) => c.changedRowsCount > 0 || c.locked)
            .map((col) => {
              const protectOn = protectEmptyByCol[col.key] !== false;
              const st = columnCheckStates.get(col.key) || {
                active: false,
                checked: false,
                indeterminate: false,
                availableCount: 0,
                checkedCount: 0,
              };
              return (
                <div
                  key={col.key}
                  className={`p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
                    col.locked
                      ? "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/50 opacity-70"
                      : st.active
                      ? "border-[var(--otzar-border)] bg-[var(--otzar-bg)]"
                      : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/60 opacity-75"
                  }`}
                >
                  <div className="inline-flex items-center gap-2">
                    <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                      <TriStateCheckbox
                        disabled={col.locked}
                        checked={col.locked ? false : st.availableCount === 0 ? st.active : st.checked}
                        indeterminate={!col.locked && st.indeterminate}
                        onChange={() => onToggleColumn(col.key)}
                      />
                      <span>{col.label}</span>
                      <span className="text-[11px] font-normal text-[var(--otzar-text-muted)] tabular-nums">
                        ({st.checkedCount}/{col.changedRowsCount} מסומנים)
                      </span>
                      {col.warningCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300 tabular-nums">
                          <AlertTriangle className="w-3 h-3" />
                          {col.warningCount}
                        </span>
                      )}
                    </label>
                    {!col.locked && st.active && st.checkedCount === 0 && st.availableCount > 0 && (
                      <button
                        type="button"
                        onClick={() => onHideColumn(col.key)}
                        className="text-[11px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] underline cursor-pointer"
                      >
                        הסתר עמודה
                      </button>
                    )}
                  </div>

                  {!col.locked && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={protectOn}
                        onChange={(e) => onToggleProtectEmpty(col.key, e.target.checked)}
                        className="accent-[var(--otzar-accent)]"
                      />
                      <ShieldCheck className={`w-3.5 h-3.5 ${protectOn ? "text-emerald-600" : "text-red-500"}`} />
                      <span>אל תמחק בערך ריק</span>
                      {col.protectedEmptyCount > 0 && (
                        <span
                          className={`tabular-nums font-medium ${
                            protectOn ? "text-emerald-700 dark:text-emerald-300" : "text-red-600 dark:text-red-400"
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
            onClick={() =>
              onBulkSelectVisible(
                true,
                effectiveRowStates.map((item) => ({
                  barcode: item.row.barcode,
                  availableCols: item.availableCols,
                  isNoDiffRow: item.isNoDiffRow,
                }))
              )
            }
            className="px-2.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer hover:border-[var(--otzar-accent)]"
          >
            סמן הכל המוצגים
          </button>
          <button
            type="button"
            onClick={() =>
              onBulkSelectVisible(
                false,
                effectiveRowStates.map((item) => ({
                  barcode: item.row.barcode,
                  availableCols: item.availableCols,
                  isNoDiffRow: item.isNoDiffRow,
                }))
              )
            }
            className="px-2.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer hover:border-[var(--otzar-accent)]"
          >
            נקה בחירה
          </button>
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer">
            <input
              type="checkbox"
              checked={onlyWarningsFilter}
              onChange={(e) => onChangeOnlyWarningsFilter(e.target.checked)}
              className="accent-[var(--otzar-accent)]"
            />
            <span>הצג אזהרות Sanity בלבד</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={diffFieldFilter}
            onChange={(e) => onChangeDiffFieldFilter(e.target.value)}
            aria-label="סינון לפי שדה שהשתנה"
            className="px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          >
            <option value="all">כל השדות ({filterableColumns.length})</option>
            {filterableColumns.map((col) => (
              <option key={col.key} value={col.key}>
                {col.label} ({col.changedRowsCount})
              </option>
            ))}
          </select>

          <input
            type="text"
            value={diffFilterText}
            onChange={(e) => onChangeDiffFilterText(e.target.value)}
            placeholder="סנן לפי ברקוד או שם ספר..."
            className="px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] w-52"
          />
        </div>
      </div>

      {/* Before <- After Diff Table */}
      <div className="max-h-[460px] overflow-auto rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
        {effectiveRowStates.length === 0 ? (
          <div className="p-6 text-center text-xs text-[var(--otzar-text-muted)]">
            אין שינויים להצגה לפי הסינון והעמודות הנבחרות.
          </div>
        ) : (
          <table className="w-full text-xs text-right border-collapse">
            <thead className="sticky top-0 bg-[var(--otzar-surface)] border-b border-[var(--otzar-border-muted)] z-10">
              <tr>
                <th className="py-2 px-2.5 w-8 text-center" title="בחירת כל שדות הספר">
                  ספר
                </th>
                <th className="py-2 px-3">ספר וברקוד</th>
                <th className="py-2 px-2 w-8 text-center" title="אישור/דחייה של שדה בודד">
                  שדה
                </th>
                <th className="py-2 px-3">שם שדה</th>
                <th className="py-2 px-3">לפני</th>
                <th className="py-2 px-3">אחרי</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--otzar-border-muted)]">
              {effectiveRowStates.map(
                ({
                  row,
                  visibleCells,
                  availableCols,
                  checkedAvailableCount,
                  rejectedSelectableCount,
                  willMarkPending,
                  isNoDiffRow,
                }) => {
                  if (isNoDiffRow && visibleCells.length === 0) {
                    const zeroDiffChecked = Boolean(selectedZeroDiff[row.barcode]);
                    return (
                      <tr key={`${row.barcode}-zero-diff`}>
                        <td className="py-2 px-2.5 align-top border-l border-[var(--otzar-border-muted)] text-center">
                          <input
                            type="checkbox"
                            checked={zeroDiffChecked}
                            title={
                              zeroDiffChecked
                                ? "בטל אישור סיום עבור ספר זה"
                                : "אשר וסמן כנבדק (ללא שינוי שדות)"
                            }
                            onChange={() => onToggleZeroDiffBook?.(row.barcode)}
                            className="accent-[var(--otzar-accent)] cursor-pointer"
                          />
                        </td>
                        <td
                          className={`py-2 px-3 align-top border-l border-[var(--otzar-border-muted)] min-w-[185px] space-y-1.5 ${
                            !zeroDiffChecked ? "opacity-70" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold text-[var(--otzar-accent)]" dir="ltr">
                              {row.barcode}
                            </span>
                            {row.aiCsvStatus === "pending" && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 text-[10px] font-semibold">
                                <Clock className="w-2.5 h-2.5" />
                                ממתין
                              </span>
                            )}
                          </div>
                          <div className="font-medium text-[var(--otzar-text)] line-clamp-2">
                            {row.bookTitle || "—"}
                          </div>
                          {previewSource === "pending" && onDismissPendingBook && (
                            <button
                              type="button"
                              onClick={() => onDismissPendingBook(row.barcode)}
                              className="inline-flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>הסר מרשימת ההמתנה</span>
                            </button>
                          )}
                        </td>
                        <td colSpan={4} className={`py-2.5 px-3 align-middle ${!zeroDiffChecked ? "opacity-65" : ""}`}>
                          {row.lockedOnlyDiff ? (
                            <div className="flex items-start gap-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-2 text-amber-900 dark:text-amber-200">
                              <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                              <div>
                                <div className="font-semibold">
                                  נותרו הבדלים בשדות תפעוליים נעולים בלבד
                                </div>
                                <div className="text-[11px] opacity-85">
                                  שחרר נעילת שדות תפעוליים למעלה כדי להחילם, או סמן לאישור סיום וניקוי מההמתנה.
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start gap-2 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/25 px-3 py-2 text-emerald-900 dark:text-emerald-200">
                              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                              <div>
                                <div className="font-semibold">
                                  תואם כבר למאגר / תוקן ידנית — 0 הבדלים נותרו
                                </div>
                                <div className="text-[11px] opacity-85">
                                  סמן ולחץ אישור כדי להעביר מ&quot;נבדק ולא אושר&quot; אל &quot;נבדק&quot; ולנקות מרשימת ההמתנה.
                                </div>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  }

                  const bookAllChecked = availableCols.length > 0 && checkedAvailableCount === availableCols.length;
                  const bookIndeterminate = checkedAvailableCount > 0 && checkedAvailableCount < availableCols.length;
                  const bookNoneChecked = checkedAvailableCount === 0;

                  return visibleCells.map((cell, idx) => {
                    const protectOn = protectEmptyByCol[cell.column] !== false;
                    const skippedByProtect = cell.isClearingToEmpty && protectOn;
                    const isInvalid = cell.warnings.some((w) => w.code === "invalid_value");
                    const cellDisabled = skippedByProtect || isInvalid;
                    const cellChecked = !cellDisabled && Boolean(selectedCells[row.barcode]?.[cell.column]);
                    const isActualClearing = cell.isClearingToEmpty && !protectOn;
                    const dimCellClass = cellDisabled || !cellChecked ? "opacity-55" : "";

                    return (
                      <tr key={`${row.barcode}-${cell.column}`}>
                        {idx === 0 && (
                          <td
                            rowSpan={visibleCells.length}
                            className="py-2 px-2.5 align-top border-l border-[var(--otzar-border-muted)] text-center"
                          >
                            <TriStateCheckbox
                              disabled={availableCols.length === 0}
                              checked={bookAllChecked}
                              indeterminate={bookIndeterminate}
                              title={
                                availableCols.length === 0
                                  ? "אין שדות זמינים להחלה בספר זה"
                                  : bookAllChecked
                                  ? "בטל סימון כל השדות הזמינים בספר"
                                  : "סמן את כל השדות הזמינים בספר"
                              }
                              onChange={() => onToggleBook(row.barcode, availableCols)}
                            />
                          </td>
                        )}
                        {idx === 0 && (
                          <td
                            rowSpan={visibleCells.length}
                            className={`py-2 px-3 align-top border-l border-[var(--otzar-border-muted)] min-w-[185px] space-y-1.5 ${
                              bookNoneChecked && !willMarkPending ? "opacity-70" : ""
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-[var(--otzar-accent)]" dir="ltr">
                                {row.barcode}
                              </span>
                              {row.aiCsvStatus === "pending" && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 text-[10px] font-semibold">
                                  <Clock className="w-2.5 h-2.5" />
                                  ממתין
                                </span>
                              )}
                            </div>
                            <div className="font-medium text-[var(--otzar-text)] line-clamp-2">
                              {row.bookTitle || "—"}
                            </div>

                            {previewSource !== "local_scan" && rejectedSelectableCount > 0 && (
                              <label className="flex items-start gap-1.5 pt-1 text-[11px] text-amber-800 dark:text-amber-300 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={willMarkPending}
                                  onChange={(e) => onToggleBookPendingReject(row.barcode, e.target.checked)}
                                  className="mt-0.5 accent-amber-600"
                                />
                                <span>
                                  דחה ל'נבדק ולא אושר' ({rejectedSelectableCount}{" "}
                                  {rejectedSelectableCount === 1 ? "שדה" : "שדות"})
                                </span>
                              </label>
                            )}

                            {previewSource === "pending" && onDismissPendingBook && (
                              <button
                                type="button"
                                onClick={() => onDismissPendingBook(row.barcode)}
                                className="inline-flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>הסר מרשימת ההמתנה</span>
                              </button>
                            )}
                          </td>
                        )}
                        <td className={`py-2 px-2 align-top text-center ${dimCellClass}`}>
                          <input
                            type="checkbox"
                            disabled={cellDisabled}
                            checked={cellChecked}
                            title={
                              skippedByProtect
                                ? "שדה מוגן ממחיקה בערך ריק"
                                : isInvalid
                                ? "ערך לא תקין"
                                : cellChecked
                                ? "בטל אישור שדה זה"
                                : "אשר החלה לשדה זה"
                            }
                            onChange={() => onToggleCell(row.barcode, cell.column)}
                            className="accent-[var(--otzar-accent)] disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className={`py-2 px-3 align-top font-semibold whitespace-nowrap ${dimCellClass}`}>
                          {colLabelMap.get(cell.column) || cell.column}
                        </td>
                        <td className={`py-2 px-3 align-top text-[var(--otzar-text-muted)] max-w-[220px] break-words ${dimCellClass}`}>
                          {cell.before || <span className="italic opacity-60">(ריק)</span>}
                        </td>
                        <td className={`py-2 px-3 align-top max-w-[260px] break-words space-y-1 ${dimCellClass}`}>
                          {skippedByProtect ? (
                            <div className="inline-flex items-center gap-1 text-[var(--otzar-text-muted)]">
                              <Lock className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span>מוגן ממחיקה — יישמר הערך הקיים</span>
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
                }
              )}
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
          disabled={
            applying ||
            (effectiveSelectedSummary.books === 0 &&
              effectiveSelectedSummary.zeroDiffApproved === 0 &&
              effectiveSelectedSummary.pendingBooks === 0)
          }
          onClick={onApply}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>
            {applying
              ? "מחיל עדכונים..."
              : applyButtonLabel(
                  effectiveSelectedSummary.books,
                  effectiveSelectedSummary.pendingBooks,
                  effectiveSelectedSummary.zeroDiffApproved
                )}
          </span>
        </button>
      </div>
    </div>
  );
};
