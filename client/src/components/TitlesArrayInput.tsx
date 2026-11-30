import React, { useMemo, useState } from "react";
import { Plus, Sparkles, X } from "lucide-react";
import { detectRedundantTitleOverlap, stripOverlappingVolumeFromTitle } from "../lib/torahUtils.ts";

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
  volumeValue?: string;
  subSeriesValue?: string;
  setNameValue?: string;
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
  volumeValue,
  subSeriesValue,
  setNameValue,
}) => {
  const rows = values.length > 0 ? values : [""];
  const [dismissedSig, setDismissedSig] = useState<string | null>(null);

  const volOverlap = useMemo(() => {
    const cleanVol = String(volumeValue || "").trim();
    if (!cleanVol || !rows[0]?.trim()) return null;
    const res = stripOverlappingVolumeFromTitle(rows[0], cleanVol);
    if (!res.matchedSuffix || res.cleanedTitle === rows[0].trim()) return null;
    return { cleanVol, cleanedTitle: res.cleanedTitle, matchedSuffix: res.matchedSuffix };
  }, [rows, volumeValue]);

  const listOverlap = useMemo(() => {
    const nonEmpty = rows.filter((x) => x.trim());
    if (nonEmpty.length < 2) return null;
    const res = detectRedundantTitleOverlap(nonEmpty, {
      volume: volumeValue,
      sub_series: subSeriesValue,
      set_name: setNameValue,
    });
    if (!res.hasSuggestion) return null;
    return res;
  }, [rows, volumeValue, subSeriesValue, setNameValue]);

  const suggestionSig = useMemo(() => {
    if (!volOverlap && !listOverlap) return null;
    return JSON.stringify({
      rows: rows.map((r) => r.trim()),
      vol: String(volumeValue || "").trim(),
    });
  }, [volOverlap, listOverlap, rows, volumeValue]);

  const showSuggestion = Boolean(!disabled && suggestionSig && dismissedSig !== suggestionSig);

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
      {showSuggestion && (volOverlap || listOverlap) && (
        <div className="mt-2 p-2 rounded-lg border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200 text-xs space-y-1.5">
          {volOverlap && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  שדה הכרך (<strong className="font-semibold">{volOverlap.cleanVol}</strong>) כבר כולל את הסיומת &quot;{volOverlap.matchedSuffix}&quot; — לנקות משם הספר?
                </span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const next = [...rows];
                    next[0] = volOverlap.cleanedTitle;
                    onChange(next);
                  }}
                  className="px-2.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  נקה
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedSig(suggestionSig)}
                  className="px-2 py-0.5 rounded border border-amber-300 dark:border-amber-700 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 font-medium cursor-pointer"
                >
                  התעלם
                </button>
              </div>
            </div>
          )}
          {!volOverlap && listOverlap && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>זוהו שמות ספרים חופפים מאותו חיבור ברשימה — להשאיר גרסה נקייה?</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onChange(listOverlap.cleanedTitles)}
                  className="px-2.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  נקה
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedSig(suggestionSig)}
                  className="px-2 py-0.5 rounded border border-amber-300 dark:border-amber-700 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 font-medium cursor-pointer"
                >
                  התעלם
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
