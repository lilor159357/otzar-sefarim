import React from "react";
import { Check, Crop, RotateCcw } from "lucide-react";

interface PerspectiveWarpBarProps {
  perspectiveApplied: boolean;
  applyingWarp: boolean;
  heightCmText: string;
  onHeightCmChange: (v: string) => void;
  onApplyWarp: () => void;
  onRevertToOriginal: () => void;
  onResetCorners: () => void;
}

export const PerspectiveWarpBar: React.FC<PerspectiveWarpBarProps> = ({
  perspectiveApplied,
  applyingWarp,
  heightCmText,
  onHeightCmChange,
  onApplyWarp,
  onRevertToOriginal,
  onResetCorners,
}) => {
  return (
    <div className="rounded-xl border border-indigo-400/50 bg-indigo-50/70 dark:bg-indigo-950/30 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Crop className="w-4 h-4 text-indigo-600 dark:text-indigo-300 shrink-0" />
        <span className="font-bold text-indigo-950 dark:text-indigo-100">
          {perspectiveApplied
            ? "התמונה יושרה לפי 4 פינות המדף והדפנות הוצמדו לקצוות (0%–100%). תמונת המקור שמורה."
            : "גרור את 4 הפינות לפינות הפנימיות של חלל המדף, ולחץ אישור ליישור פרספקטיבה."}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!perspectiveApplied && (
          <>
            <label className="text-[11px] font-semibold text-[var(--otzar-text-muted)]">
              גובה מדף בס״מ (אופציונלי):
            </label>
            <input
              type="number"
              step="0.5"
              dir="ltr"
              value={heightCmText}
              onChange={(e) => onHeightCmChange(e.target.value)}
              placeholder="אוטו׳"
              className="w-20 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] tabular-nums font-bold"
            />
            <button
              type="button"
              onClick={onResetCorners}
              className="px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] font-semibold cursor-pointer"
            >
              אפס פינות
            </button>
            <button
              type="button"
              disabled={applyingWarp}
              onClick={onApplyWarp}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{applyingWarp ? "מיישר..." : "אשר יישור פרספקטיבה"}</span>
            </button>
          </>
        )}

        {perspectiveApplied && (
          <button
            type="button"
            onClick={onRevertToOriginal}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-indigo-400 bg-[var(--otzar-surface)] text-indigo-800 dark:text-indigo-200 font-bold cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>חזור למקור / ערוך פינות</span>
          </button>
        )}
      </div>
    </div>
  );
};
