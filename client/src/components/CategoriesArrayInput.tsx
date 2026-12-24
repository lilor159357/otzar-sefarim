import React, { useState } from "react";
import { Plus, Tag, X } from "lucide-react";
import { AutocompleteInput } from "./AutocompleteInput.tsx";
import {
  normalizeCategoryQuotes,
  resolveSingleCategory,
} from "../../../shared/torah/categoryTaxonomy.ts";
import {
  addCanonicalCategoryQuick,
  useCategoryTaxonomy,
} from "../lib/useCategoryTaxonomy.ts";

interface CategoriesArrayInputProps {
  label?: string;
  values: string[];
  onChange: (next: string[]) => void;
  onAddTag?: (tag: string) => void;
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
  onAddTag,
  placeholder = "בחר מקטגוריות תקניות...",
  className = "",
  inputClassName = "",
  disabled = false,
  labelAction,
}) => {
  const { taxonomy } = useCategoryTaxonomy();
  const [creatingIdx, setCreatingIdx] = useState<number | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const rows = values.length > 0 ? values : [""];

  const handleRowChange = (idx: number, val: string) => {
    const next = [...rows];
    next[idx] = val;
    onChange(next);
    setActionMsg(null);
  };

  const handleRowBlur = (idx: number) => {
    const raw = rows[idx] || "";
    const normalized = normalizeCategoryQuotes(raw);
    if (normalized !== raw) {
      const next = [...rows];
      next[idx] = normalized;
      onChange(next);
    }
  };

  const handleApplyAlias = (idx: number, targets: string[], tags: string[]) => {
    const next = [...rows];
    next.splice(idx, 1, ...targets);
    const deduped = Array.from(new Set(next.map((c) => c.trim()).filter(Boolean)));
    onChange(deduped.length > 0 ? deduped : [""]);
    if (onAddTag && tags.length > 0) {
      for (const t of tags) onAddTag(t);
    }
  };

  const handleMoveToTag = (idx: number, rawVal: string) => {
    if (onAddTag) onAddTag(normalizeCategoryQuotes(rawVal));
    const next = rows.filter((_, i) => i !== idx);
    onChange(next.length > 0 ? next : [""]);
    setActionMsg(`"${normalizeCategoryQuotes(rawVal)}" הועבר לתגיות.`);
  };

  const handleCreateCanonical = async (idx: number, rawVal: string) => {
    setCreatingIdx(idx);
    setActionMsg(null);
    const res = await addCanonicalCategoryQuick(rawVal);
    setCreatingIdx(null);
    if (!res.ok) {
      setActionMsg(res.error || "שגיאה ביצירת קטגוריה חדשה");
      return;
    }
    const next = [...rows];
    next[idx] = res.name || normalizeCategoryQuotes(rawVal);
    onChange(next);
    setActionMsg(`הקטגוריה "${next[idx]}" נוספה לרשימה התקנית.`);
  };

  const handleQuickPickCanonical = (chosen: string) => {
    if (!chosen) return;
    const clean = rows.map((x) => x.trim()).filter(Boolean);
    if (clean.includes(chosen)) return;
    onChange([...clean, chosen]);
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
        {rows.map((val, idx) => {
          const trimmed = val.trim();
          const resolution = trimmed ? resolveSingleCategory(trimmed, taxonomy) : null;
          return (
            <div key={idx} className="space-y-1">
              <div className="flex items-center gap-1.5">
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

              {resolution && resolution.matchType === "alias" && (
                <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-[11px]">
                  <span>
                    כינוי מוכר ← <b>{resolution.targets.join(", ")}</b>
                    {resolution.tags.length > 0 ? ` (+תגית: ${resolution.tags.join(", ")})` : ""}
                  </span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleApplyAlias(idx, resolution.targets, resolution.tags)}
                    className="font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                  >
                    החל
                  </button>
                </div>
              )}

              {resolution && resolution.matchType === "unrecognized" && (
                <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 text-[11px]">
                  <span className="text-[var(--otzar-text-muted)]">
                    לא ברשימה התקנית:
                  </span>
                  <div className="flex items-center gap-2">
                    {onAddTag && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => handleMoveToTag(idx, trimmed)}
                        className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        <Tag className="w-3 h-3" />
                        הוסף כתגית
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={disabled || creatingIdx === idx}
                      onClick={() => handleCreateCanonical(idx, trimmed)}
                      className="font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer disabled:opacity-50"
                    >
                      {creatingIdx === idx ? "יוצר..." : "צור כקטגוריה חדשה"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {actionMsg && (
        <div className="mt-1 text-[11px] text-[var(--otzar-text-muted)]">{actionMsg}</div>
      )}

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={disabled}
            onClick={handleAddRow}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            הוסף קטגוריה
          </button>
          <select
            disabled={disabled}
            value=""
            onChange={(e) => handleQuickPickCanonical(e.target.value)}
            aria-label="בחירה מהירה מרשימת הקטגוריות"
            className="text-[11px] px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] max-w-[165px]"
          >
            <option value="">+ בחירה מהירה...</option>
            {taxonomy.categories.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        {nonEmptyCount >= 2 && (
          <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
            מספר קטגוריות ({nonEmptyCount})
          </span>
        )}
      </div>
    </div>
  );
};
