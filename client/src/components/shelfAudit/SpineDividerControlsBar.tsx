import React from "react";
import { AlertCircle, CheckCircle2, Scissors, Trash2, Undo2 } from "lucide-react";
import type { StandingSpineBookRef } from "../../../../shared/torah/shelfSpineDividers.ts";

interface SpineDividerControlsBarProps {
  active: boolean;
  orderedStandingBooks: ReadonlyArray<StandingSpineBookRef>;
  dividersPct: ReadonlyArray<number>;
  closedCount: number;
  outOfZoneNotice: string | null;
  onActivateTool: () => void;
  onUndoLastDivider: () => void;
  onClearDividers: () => void;
}

export const SpineDividerControlsBar: React.FC<SpineDividerControlsBarProps> = ({
  active,
  orderedStandingBooks,
  dividersPct,
  closedCount,
  outOfZoneNotice,
  onActivateTool,
  onUndoLastDivider,
  onClearDividers,
}) => {
  const n = orderedStandingBooks.length;
  const needed = Math.max(0, n - 1);
  const k = dividersPct.length;
  const nextLeftBook = k < n ? orderedStandingBooks[k] : null;
  const nextRightBook = k + 1 < n ? orderedStandingBooks[k + 1] : null;

  const formatBookTag = (b: StandingSpineBookRef) =>
    `${b.title}${b.volume ? ` ${b.volume}` : ""}`;

  return (
    <div
      className={`rounded-xl border px-3 py-2 text-xs transition-all space-y-1.5 ${
        active
          ? "border-cyan-500/60 bg-cyan-50/70 dark:bg-cyan-950/25"
          : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Scissors className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
          {n === 0 ? (
            <span className="text-[var(--otzar-text-muted)] font-medium">
              אין ספרים במצב &quot;עומד&quot; למדידת שדרות (ספרים שסומנו כ&quot;לא כאן&quot; מוחרגים מהרצף).
            </span>
          ) : n === 1 ? (
            <span className="font-semibold text-emerald-700 dark:text-emerald-300">
              ספר עומד יחיד בשורה ({formatBookTag(orderedStandingBooks[0])}) — עוביו שווה לכל השורה הירוקה.
            </span>
          ) : k < needed && nextLeftBook && nextRightBook ? (
            <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--otzar-text)]">
              <span className="text-cyan-800 dark:text-cyan-200 font-bold">
                לחץ על הגבול שבין [{formatBookTag(nextLeftBook)}] ← ל-[{formatBookTag(nextRightBook)}]
              </span>
              <span dir="ltr" className="px-1.5 py-0.5 rounded bg-cyan-600 text-white text-[11px] font-bold tabular-nums">
                {k + 1} / {needed}
              </span>
              <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                (נסגרו {closedCount} מתוך {n} שדרות)
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                הושלמו כל {needed} קווי ההפרדה ({n} ספרים מדודים). ניתן לגרור כל קו על התמונה לדיוק.
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!active && n >= 2 && (
            <button
              type="button"
              onClick={onActivateTool}
              className="px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white font-bold cursor-pointer"
            >
              עבור לסימון שדרות
            </button>
          )}
          <button
            type="button"
            disabled={k === 0}
            onClick={onUndoLastDivider}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] font-semibold hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>בטל קו אחרון</span>
          </button>
          <button
            type="button"
            disabled={k === 0}
            onClick={onClearDividers}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 dark:border-rose-800 dark:text-rose-300 bg-[var(--otzar-surface)] font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>נקה קווים</span>
          </button>
        </div>
      </div>

      {outOfZoneNotice && (
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
          <span>{outOfZoneNotice}</span>
        </div>
      )}
    </div>
  );
};
