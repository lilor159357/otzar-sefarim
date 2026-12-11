import React, { useMemo, useState } from "react";
import { AlertTriangle, Calculator } from "lucide-react";
import {
  computeNewLibraryOrderEstimate,
  type LibraryPlanningSummary,
} from "../../../../shared/torah/libraryPlanning.ts";

interface LibraryPlanningSummaryCardProps {
  planning?: LibraryPlanningSummary;
}

export const LibraryPlanningSummaryCard: React.FC<LibraryPlanningSummaryCardProps> = ({ planning }) => {
  const [reservePercentText, setReservePercentText] = useState("25");
  const [targetWidthCmText, setTargetWidthCmText] = useState("80");

  const orderEstimate = useMemo(() => {
    const reservePercent = Number(reservePercentText);
    const targetShelfWidthCm = Number(targetWidthCmText);
    return computeNewLibraryOrderEstimate({
      totalOccupiedCm: planning?.totalOccupiedCm ?? 0,
      reservePercent: Number.isFinite(reservePercent) ? reservePercent : 25,
      targetShelfWidthCm: Number.isFinite(targetShelfWidthCm) && targetShelfWidthCm > 0 ? targetShelfWidthCm : 80,
    });
  }, [planning?.totalOccupiedCm, reservePercentText, targetWidthCmText]);

  if (!planning) return null;

  return (
    <div className="rounded-xl border border-[var(--otzar-accent)]/35 bg-[var(--otzar-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-sm text-[var(--otzar-text)]">
          <Calculator className="w-4 h-4 text-[var(--otzar-accent)]" />
          <span>סיכום מידוף לתכנון ספרייה חדשה</span>
        </div>
        <div className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
          <span>{planning.measuredShelvesCount} מדפים מדודים בפועל</span>
          <span aria-hidden="true" className="mx-1.5">·</span>
          <span>{planning.unmeasuredShelvesCount} מדפים תקניים טרם נמדדו</span>
          {planning.overflowShelvesCount > 0 && (
            <>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>{planning.overflowShelvesCount} מדפי גג / מאולתר לפינוי ({planning.overflowOccupiedCm} ס״מ)</span>
            </>
          )}
          {(planning.staleShelvesCount ?? 0) > 0 && (
            <>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span className="font-bold text-amber-700 dark:text-amber-300">
                {planning.staleShelvesCount} מדפים לבדיקה חוזרת (+{planning.staleAddedBooksCount ?? 0})
              </span>
            </>
          )}
        </div>
      </div>

      {(planning.staleShelvesCount ?? 0) > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/35 px-3 py-2 text-xs text-amber-950 dark:text-amber-100 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>מדפים לבדיקה חוזרת:</strong> ל-{planning.staleShelvesCount} מדפים מדודים נוספו{" "}
            <strong className="tabular-nums">{planning.staleAddedBooksCount ?? 0}</strong> ספרים לאחר המדידה.
            ניתן לסמן מדף כמלא (0 פנוי) בקליק אחד או למדוד מחדש בטבלה למטה.
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="p-2.5 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">
          <div className="text-[var(--otzar-text-muted)]">סה״כ תפוסה אמיתית + אומדן</div>
          <div className="text-base font-bold tabular-nums mt-0.5 text-[var(--otzar-text)]">
            {planning.totalOccupiedMeters} מ׳
          </div>
          <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
            ({planning.totalOccupiedCm} ס״מ)
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">
          <div className="text-[var(--otzar-text-muted)]">מדוד בפועל (עומד + שוכב)</div>
          <div className="text-base font-bold tabular-nums mt-0.5 text-emerald-700 dark:text-emerald-300">
            {planning.measuredOccupiedMeters} מ׳
          </div>
          <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
            מתוכו גג לפינוי: {planning.overflowOccupiedCm} ס״מ
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">
          <div className="text-[var(--otzar-text-muted)]">שטח פנוי במדפים תקניים</div>
          <div className="text-base font-bold tabular-nums mt-0.5 text-sky-700 dark:text-sky-300">
            {planning.standardFreeMeters} מ׳
          </div>
          <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
            במדפים מדודים: {planning.measuredStandardFreeCm} ס״מ
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">
          <div className="text-[var(--otzar-text-muted)]">אומדן מדפים שטרם נמדדו</div>
          <div className="text-base font-bold tabular-nums mt-0.5 text-amber-700 dark:text-amber-300">
            {planning.estimatedUnmeasuredOccupiedMeters} מ׳
          </div>
          <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
            לפי עובי קטלוגי / ברירת 28 מ״מ
          </div>
        </div>
      </div>

      <div className="pt-2 border-t border-[var(--otzar-border-muted)] flex flex-wrap items-center gap-3 text-xs">
        <label className="inline-flex items-center gap-1.5">
          <span className="text-[var(--otzar-text-muted)] font-medium">רזרבת גדילה (%):</span>
          <input
            type="number"
            min={0}
            max={200}
            step={5}
            value={reservePercentText}
            onChange={(e) => setReservePercentText(e.target.value)}
            className="w-16 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </label>
        <label className="inline-flex items-center gap-1.5">
          <span className="text-[var(--otzar-text-muted)] font-medium">רוחב מדף מתוכנן (ס״מ):</span>
          <input
            type="number"
            min={10}
            max={300}
            step={1}
            value={targetWidthCmText}
            onChange={(e) => setTargetWidthCmText(e.target.value)}
            className="w-16 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </label>
        <div className="mr-auto px-3 py-1.5 rounded-lg bg-[var(--otzar-accent-soft)] border border-[var(--otzar-accent)]/30 text-[var(--otzar-text)] tabular-nums">
          <span>נדרש להזמנה (+{orderEstimate.reservePercent}%): </span>
          <strong className="text-[var(--otzar-accent)]">{orderEstimate.requiredMetersWithReserve} מטרים</strong>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <strong className="text-[var(--otzar-accent)]">{orderEstimate.shelvesToOrder} מדפים</strong>
          <span className="text-[11px] text-[var(--otzar-text-muted)] mr-1">
            (ברוחב {orderEstimate.targetShelfWidthCm} ס״מ)
          </span>
        </div>
      </div>
    </div>
  );
};
