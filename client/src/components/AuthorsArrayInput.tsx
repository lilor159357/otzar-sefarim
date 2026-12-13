import React, { useRef, useState } from "react";
import { Plus, X, Check, RotateCcw, Trash2 } from "lucide-react";
import { AutocompleteInput } from "./AutocompleteInput.tsx";
import { hasAuthorHonorificOrGenericPrefix } from "../lib/torahUtils.ts";
import { useStrings } from "../lib/stringsContext.tsx";

const RAV_PREFIX_RE = /^הרב(?:\s+|$)/;
const REBBE_PREFIX_RE = /^רבי(?:\s+|$)/;

export function getAuthorActiveHonorific(trimmedVal: string): "הרב" | "רבי" | null {
  if (!trimmedVal) return null;
  if (RAV_PREFIX_RE.test(trimmedVal)) return "הרב";
  if (REBBE_PREFIX_RE.test(trimmedVal)) return "רבי";
  return null;
}

export function swapAuthorHonorific(
  trimmedVal: string,
  fromHonorific: "הרב" | "רבי",
  toHonorific: "הרב" | "רבי"
): string {
  const rest = trimmedVal.slice(fromHonorific.length).trimStart();
  return rest ? `${toHonorific} ${rest}` : toHonorific;
}

export function stripAuthorHonorific(
  trimmedVal: string,
  fromHonorific: "הרב" | "רבי"
): string {
  return trimmedVal.slice(fromHonorific.length).trimStart();
}

interface AuthorsArrayInputProps {
  label?: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  disabled?: boolean;
  labelAction?: React.ReactNode;
  badgeText?: string;
  onRestoreRaw?: () => void;
  rawRestorableValue?: string;
  onMoveSecondaryToTagsNotes?: (primaryAuthor: string, secondaryAuthors: string[]) => void;
}

export const AuthorsArrayInput: React.FC<AuthorsArrayInputProps> = ({
  label = "מחבר / מפרש",
  values,
  onChange,
  placeholder = "שם מחבר / מפרש...",
  className = "",
  inputClassName = "",
  disabled = false,
  labelAction,
  badgeText,
  onRestoreRaw,
  rawRestorableValue,
  onMoveSecondaryToTagsNotes,
}) => {
  const { t } = useStrings();
  const rows = values.length > 0 ? values : [""];
  const nonEmptyRows = rows.map((x) => x.trim()).filter(Boolean);
  const latestRowsRef = useRef<string[]>(rows);
  latestRowsRef.current = rows;

  const [autoUnifiedRows, setAutoUnifiedRows] = useState<
    Record<number, { original: string; matched: string }>
  >({});
  const restoredValuesRef = useRef<Set<string>>(new Set());

  const clearAutoUnifiedRow = (idx: number) => {
    setAutoUnifiedRows((prev) => {
      if (!(idx in prev)) return prev;
      const copy = { ...prev };
      delete copy[idx];
      return copy;
    });
  };

  const handleRowChange = (idx: number, val: string) => {
    clearAutoUnifiedRow(idx);
    const next = [...rows];
    next[idx] = val;
    latestRowsRef.current = next;
    onChange(next);
  };

  const handleRowBlur = async (idx: number) => {
    if (disabled) return;
    const trimmed = (latestRowsRef.current[idx] || "").trim();
    if (trimmed.length < 3) return;
    if (restoredValuesRef.current.has(trimmed)) return;
    const existingAuto = autoUnifiedRows[idx];
    if (existingAuto && existingAuto.matched === trimmed) return;

    try {
      const res = await fetch(`/api/catalog/author-match?q=${encodeURIComponent(trimmed)}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        match?: { match: string; confidence: "high" | "suggestion"; original: string; score: number } | null;
      };
      const matchObj = data?.match;
      if (!matchObj || matchObj.confidence !== "high" || !matchObj.match || matchObj.match === trimmed) {
        return;
      }
      if ((latestRowsRef.current[idx] || "").trim() !== trimmed) return;
      if (restoredValuesRef.current.has(trimmed)) return;

      const next = [...latestRowsRef.current];
      next[idx] = matchObj.match;
      latestRowsRef.current = next;
      onChange(next);
      setAutoUnifiedRows((prev) => ({
        ...prev,
        [idx]: { original: trimmed, matched: matchObj.match },
      }));
    } catch {
      // silent fail on network error
    }
  };

  const handleRestoreAutoRow = (idx: number) => {
    const info = autoUnifiedRows[idx];
    if (!info) return;
    restoredValuesRef.current.add(info.original.trim());
    const next = [...latestRowsRef.current];
    next[idx] = info.original;
    latestRowsRef.current = next;
    onChange(next);
    clearAutoUnifiedRow(idx);
  };

  const handleAddRow = () => {
    onChange([...rows, ""]);
  };

  const handleRemoveRow = (idx: number) => {
    const next = rows.filter((_, i) => i !== idx);
    setAutoUnifiedRows((prev) => {
      const reindexed: Record<number, { original: string; matched: string }> = {};
      for (const [kStr, v] of Object.entries(prev)) {
        const k = Number(kStr);
        if (k < idx) reindexed[k] = v;
        else if (k > idx) reindexed[k - 1] = v;
      }
      return reindexed;
    });
    onChange(next.length > 0 ? next : [""]);
  };

  return (
    <div className={className} dir="rtl">
      {(label || labelAction) && (
        <div className="flex items-center justify-between gap-2 mb-1">
          {label ? (
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              {label}
            </label>
          ) : (
            <span />
          )}
          {labelAction}
        </div>
      )}

      {!disabled && nonEmptyRows.length >= 2 && (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {onMoveSecondaryToTagsNotes && (
            <button
              type="button"
              onClick={() => {
                const primary = nonEmptyRows[0] || "";
                const secondary = nonEmptyRows.slice(1);
                setAutoUnifiedRows({});
                onChange([primary]);
                onMoveSecondaryToTagsNotes(primary, secondary);
              }}
              title="השאר את המחבר הראשון בלבד והעבר את כל השאר לתגיות חיפוש ולהערות"
              className="px-2 py-0.5 rounded-md border border-[var(--otzar-accent)]/40 bg-[var(--otzar-accent-soft)] text-[11px] font-semibold text-[var(--otzar-accent)] hover:bg-[var(--otzar-accent)] hover:text-white transition-colors cursor-pointer"
            >
              העבר משניים לתגיות והערות ({nonEmptyRows.length - 1})
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const primary = nonEmptyRows[0] || "";
              setAutoUnifiedRows({});
              onChange([primary]);
            }}
            title="מחק את כל המחברים הנוספים והשאר רק את הראשון"
            className="px-2 py-0.5 rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors cursor-pointer"
          >
            השאר רק ראשון
          </button>
        </div>
      )}

      <div className="space-y-1.5">
        {rows.map((val, idx) => {
          const trimmedVal = val.trim();
          const activeHonorific = !disabled && trimmedVal.length > 0 ? getAuthorActiveHonorific(trimmedVal) : null;
          const showAddHonorificButtons = !disabled && trimmedVal.length > 0 && !activeHonorific && !hasAuthorHonorificOrGenericPrefix(trimmedVal);
          const rowAutoInfo = autoUnifiedRows[idx];
          const showRowAutoBadge = Boolean(rowAutoInfo && trimmedVal === rowAutoInfo.matched);
          return (
            <div key={idx} className="space-y-1">
            <div className="flex items-center gap-1.5">
              {activeHonorific && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handleRowChange(
                        idx,
                        swapAuthorHonorific(trimmedVal, activeHonorific, activeHonorific === "הרב" ? "רבי" : "הרב")
                      )
                    }
                    title={activeHonorific === "הרב" ? t("catalog.swapToRebbeTooltip") : t("catalog.swapToRavTooltip")}
                    className="px-2 py-1.5 rounded-lg border border-[var(--otzar-accent)]/40 bg-[var(--otzar-accent-soft)] text-xs font-semibold text-[var(--otzar-accent)] hover:border-[var(--otzar-accent)] hover:bg-[var(--otzar-accent)] hover:text-white transition-colors cursor-pointer"
                  >
                    {activeHonorific === "הרב" ? t("catalog.swapToRebbe") : t("catalog.swapToRav")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRowChange(idx, stripAuthorHonorific(trimmedVal, activeHonorific))}
                    title={t("catalog.removeHonorificTooltip")}
                    aria-label={t("catalog.removeHonorificTooltip")}
                    className="p-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-slate-500 hover:text-red-600 hover:border-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {showAddHonorificButtons && (
                <div className="flex items-center gap-1 shrink-0" title="הוסף תואר בתחילת השם">
                  <button
                    type="button"
                    onClick={() => handleRowChange(idx, `הרב ${trimmedVal}`)}
                    className="px-2 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[var(--otzar-accent)] hover:text-[var(--otzar-accent)] transition-colors cursor-pointer"
                  >
                    הרב
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRowChange(idx, `רבי ${trimmedVal}`)}
                    className="px-2 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[var(--otzar-accent)] hover:text-[var(--otzar-accent)] transition-colors cursor-pointer"
                  >
                    רבי
                  </button>
                </div>
              )}
              <AutocompleteInput
                field="author"
                value={val}
                onChange={(nextVal) => handleRowChange(idx, nextVal)}
                onBlur={() => void handleRowBlur(idx)}
                onSelectSuggestion={() => clearAutoUnifiedRow(idx)}
                placeholder={rows.length > 1 ? `מחבר ${idx + 1}...` : placeholder}
                disabled={disabled}
                className="flex-1"
                inputClassName={inputClassName}
              />
              {rows.length > 1 && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleRemoveRow(idx)}
                  title="הסר מחבר"
                  aria-label="הסר מחבר"
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-40 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {showRowAutoBadge && rowAutoInfo && (
              <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/40 px-2 py-0.5 rounded-md">
                <Check className="w-3 h-3 text-amber-600 shrink-0" />
                <span className="truncate">
                  {t("catalog.authorAutoUnifiedBadge")} ({rowAutoInfo.matched})
                </span>
                <button
                  type="button"
                  onClick={() => handleRestoreAutoRow(idx)}
                  title={`שחזר לשם המקורי: "${rowAutoInfo.original}"`}
                  className="ms-auto shrink-0 flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline font-medium cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  {t("catalog.authorRestoreOriginalBtn")}
                </button>
              </div>
            )}
            </div>
          );
        })}
      </div>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={handleAddRow}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" />
          הוסף מחבר
        </button>
        {rows.filter((x) => x.trim()).length >= 2 && (
          <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
            מספר מחברים ({rows.filter((x) => x.trim()).length})
          </span>
        )}
      </div>

      {badgeText && (
        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/40 px-2 py-0.5 rounded-md">
          <Check className="w-3 h-3 text-amber-600 shrink-0" />
          <span className="truncate">{badgeText}</span>
          {onRestoreRaw && rawRestorableValue && (
            <button
              type="button"
              onClick={onRestoreRaw}
              title={`שחזר לשם המקורי: "${rawRestorableValue}"`}
              className="ms-auto shrink-0 flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline font-medium cursor-pointer"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              שחזר למקורי
            </button>
          )}
        </div>
      )}
    </div>
  );
};
