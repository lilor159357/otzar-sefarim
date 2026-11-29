import React from "react";
import { Plus, X } from "lucide-react";

interface TitlesArrayInputProps {
  label?: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  disabled?: boolean;
  required?: boolean;
  labelAction?: React.ReactNode;
  firstInputRef?: React.RefObject<HTMLInputElement | null>;
}

export const TitlesArrayInput: React.FC<TitlesArrayInputProps> = ({
  label = "שם הספר",
  values,
  onChange,
  placeholder = "למשל: קצות החושן",
  className = "",
  inputClassName = "",
  disabled = false,
  required = false,
  labelAction,
  firstInputRef,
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
            <input
              ref={idx === 0 ? firstInputRef : undefined}
              type="text"
              required={required && idx === 0}
              disabled={disabled}
              value={val}
              onChange={(e) => handleRowChange(idx, e.target.value)}
              placeholder={idx === 0 ? placeholder : `שם משני / נוסף ${idx + 1}...`}
              className={`w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] flex-1 ${inputClassName}`}
            />
            {rows.length > 1 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleRemoveRow(idx)}
                title="הסר שם ספר"
                aria-label="הסר שם ספר"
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
          הוסף שם ספר
        </button>
        {nonEmptyCount >= 2 && (
          <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
            מספר שמות ({nonEmptyCount})
          </span>
        )}
      </div>
    </div>
  );
};
