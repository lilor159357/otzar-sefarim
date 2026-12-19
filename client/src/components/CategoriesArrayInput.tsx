import React from "react";
import { Plus, X } from "lucide-react";
import { AutocompleteInput } from "./AutocompleteInput.tsx";
import { normalizeCategoryPunctuation } from "../../../shared/torah/multiFieldNormalizers.ts";

interface CategoriesArrayInputProps {
  label?: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  disabled?: boolean;
  labelAction?: React.ReactNode;
}

export const CategoriesArrayInput: React.FC<CategoriesArrayInputProps> = ({
  label = "קטגוריה",
  values,
  onChange,
  placeholder = "הלכה / ש״ס בבלי...",
  className = "",
  inputClassName = "",
  disabled = false,
  labelAction,
}) => {
  const rows = values.length > 0 ? values : [""];

  const handleRowChange = (idx: number, val: string) => {
    const next = [...rows];
    next[idx] = val;
    onChange(next);
  };

  const handleRowBlur = (idx: number) => {
    const raw = rows[idx] || "";
    const normalized = normalizeCategoryPunctuation(raw);
    if (normalized !== raw) {
      const next = [...rows];
      next[idx] = normalized;
      onChange(next);
    }
  };

  const handleAddRow = () => {
    onChange([...rows, ""]);
  };

  const handleRemoveRow = (idx: number) => {
    const next = rows.filter((_, i) => i !== idx);
    onChange(next.length > 0 ? next : [""]);
  };

  const nonEmptyCount = rows.filter((x) => x.trim()).length;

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
        {rows.map((val, idx) => (
          <div key={idx} className="flex items-center gap-1.5">
            <AutocompleteInput
              field="category"
              value={val}
              onChange={(nextVal) => handleRowChange(idx, nextVal)}
              onBlur={() => handleRowBlur(idx)}
              placeholder={rows.length > 1 ? `קטגוריה ${idx + 1}...` : placeholder}
              disabled={disabled}
              className="flex-1"
              inputClassName={inputClassName}
            />
            {rows.length > 1 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleRemoveRow(idx)}
                title="הסר קטגוריה"
                aria-label="הסר קטגוריה"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-40 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={handleAddRow}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" />
          הוסף קטגוריה
        </button>
        {nonEmptyCount >= 2 && (
          <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
            מספר קטגוריות ({nonEmptyCount})
          </span>
        )}
      </div>
    </div>
  );
};
