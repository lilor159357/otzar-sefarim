import React from "react";
import { Plus, X, Check, RotateCcw } from "lucide-react";
import { AutocompleteInput } from "./AutocompleteInput.tsx";
import { hasAuthorHonorificOrGenericPrefix } from "../lib/torahUtils.ts";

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
}) => {
  const rows = values.length > 0 ? values : [""];

  const handleRowChange = (idx: number, val: string) => {
    const next = [...rows];
    next[idx] = val;
    onChange(next);
  };

  const handleAddRow = () => {
    onChange([...rows, ""]);
  };

  const handleRemoveRow = (idx: number) => {
    const next = rows.filter((_, i) => i !== idx);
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

      <div className="space-y-1.5">
        {rows.map((val, idx) => {
          const trimmedVal = val.trim();
          const showHonorificButtons = !disabled && trimmedVal.length > 0 && !hasAuthorHonorificOrGenericPrefix(trimmedVal);
          return (
            <div key={idx} className="flex items-center gap-1.5">
              <AutocompleteInput
                field="author"
                value={val}
                onChange={(nextVal) => handleRowChange(idx, nextVal)}
                placeholder={rows.length > 1 ? `מחבר ${idx + 1}...` : placeholder}
                disabled={disabled}
                className="flex-1"
                inputClassName={inputClassName}
              />
              {showHonorificButtons && (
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
