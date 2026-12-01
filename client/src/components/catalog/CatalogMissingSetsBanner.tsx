import React from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp } from "lucide-react";
import type { CoverageVolumeSuggestion } from "../../lib/torahUtils.ts";
import type { MissingSetSummaryItem } from "./catalogTypes.ts";

interface CatalogMissingSetsBannerProps {
  missingSetsSummary: MissingSetSummaryItem[];
  volumeSuggestions: CoverageVolumeSuggestion[];
  editedSuggestedVolumes: Record<string, string>;
  setEditedSuggestedVolumes: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  applyingVolumeSuggestions: boolean;
  missingSetsExpanded: boolean;
  setMissingSetsExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  onApplyVolumeSuggestions: () => Promise<void>;
  onIgnoreMissingSlot: (key: string) => Promise<void>;
  onIgnoreMultipleMissingSlots: (keys: string[]) => Promise<void>;
  onOpenBookByBarcode?: (barcode: string, editMode?: boolean) => void;
}

export const CatalogMissingSetsBanner: React.FC<CatalogMissingSetsBannerProps> = ({
  missingSetsSummary,
  volumeSuggestions,
  editedSuggestedVolumes,
  setEditedSuggestedVolumes,
  applyingVolumeSuggestions,
  missingSetsExpanded,
  setMissingSetsExpanded,
  onApplyVolumeSuggestions,
  onIgnoreMissingSlot,
  onIgnoreMultipleMissingSlots,
  onOpenBookByBarcode,
}) => {
  if (missingSetsSummary.length === 0 && volumeSuggestions.length === 0) return null;

  return (
    <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setMissingSetsExpanded((p) => !p)}
        className="w-full text-right flex items-center justify-between p-3 cursor-pointer hover:bg-amber-100/50 dark:hover:bg-amber-900/30 transition-colors select-none"
      >
        <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-bold">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            {missingSetsSummary.length > 0
              ? `זוהו ${missingSetsSummary.length} סטים עם כרכים חסרים או אזהרות (${missingSetsSummary.reduce((acc, s) => acc + s.missingCount, 0)} פריטים)`
              : ""}
            {missingSetsSummary.length > 0 && volumeSuggestions.length > 0 ? " · " : ""}
            {volumeSuggestions.length > 0
              ? `זוהו ${volumeSuggestions.length} ספרים להשלמת חלק לפי טווח`
              : ""}
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-semibold">
          <span>{missingSetsExpanded ? "כווץ רשימה" : "הצג פירוט ופעולות"}</span>
          {missingSetsExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </div>
      </button>
      {missingSetsExpanded && (
        <div className="p-3 pt-0 border-t border-amber-200 dark:border-amber-900 divide-y divide-amber-200 dark:divide-amber-900">
          {volumeSuggestions.length > 0 && (
            <div className="py-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-amber-950 dark:text-amber-100">
                    הצעות להשלמת מספרי חלקים לפי טווח דפים / פרקים ({volumeSuggestions.length})
                  </div>
                  <div className="text-[11px] text-[var(--otzar-text-muted)]">
                    ניתן לערוך כל מספר חלק מוצע לפני לחיצה על שמירה.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={applyingVolumeSuggestions}
                  onClick={() => void onApplyVolumeSuggestions()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] text-white font-bold text-xs cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {applyingVolumeSuggestions
                      ? "שומר חלקים..."
                      : `השלם ושמור מספרי חלקים (${volumeSuggestions.length})`}
                  </span>
                </button>
              </div>
              {Array.from(new Set(volumeSuggestions.map((s) => s.startWarning).filter(Boolean))).map((warnMsg) => (
                <div
                  key={warnMsg}
                  className="px-2.5 py-1.5 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50/90 dark:bg-orange-950/30 text-orange-900 dark:text-orange-200 text-[11px] font-medium flex items-center gap-1.5"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                  <span>{warnMsg}</span>
                </div>
              ))}
              <div className="space-y-1.5">
                {volumeSuggestions.map((s) => (
                  <div
                    key={s.barcode}
                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-black/30 border border-amber-300 dark:border-amber-800"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenBookByBarcode?.(s.barcode, true)}
                        className="font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                        title="פתח ספר זה לעריכה"
                      >
                        #{s.barcode}
                      </button>
                      <span className="font-semibold text-amber-950 dark:text-amber-100">
                        {s.title || s.subSeries || s.setName}
                      </span>
                      <span className="text-[11px] text-[var(--otzar-text-muted)]">
                        {s.setName}
                        {s.subSeries ? ` · ${s.subSeries}` : ""}
                        {s.coverageRange ? ` · טווח: ${s.coverageRange}` : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-[var(--otzar-text-muted)]">השלם חלק:</span>
                      <input
                        type="text"
                        value={editedSuggestedVolumes[s.barcode] ?? s.suggestedVolume}
                        onChange={(e) =>
                          setEditedSuggestedVolumes((prev) => ({
                            ...prev,
                            [s.barcode]: e.target.value,
                          }))
                        }
                        className="w-28 px-2 py-1 rounded border border-amber-300 dark:border-amber-700 bg-[var(--otzar-bg)] text-xs font-bold"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {missingSetsSummary.map((ms) => {
            const allSetKeys = (ms.slots || []).map((sl: any) => sl.key).filter(Boolean);
            const anomalySlots = (ms.slots || []).filter((sl: any) => sl.kind === "anomaly");
            const normalSlots = (ms.slots || []).filter((sl: any) => sl.kind !== "anomaly");
            const bySubMap = new Map<string, any[]>();
            for (const sl of normalSlots) {
              const subKey = String(sl.subSeries || "");
              const arr = bySubMap.get(subKey) || [];
              arr.push(sl);
              bySubMap.set(subKey, arr);
            }
            const provenanceBooks = Array.from(
              new Map(
                (ms.slots || [])
                  .filter((sl: any) => sl.sourceBookBarcode)
                  .map((sl: any) => [sl.sourceBookBarcode, { barcode: sl.sourceBookBarcode, title: sl.sourceBookTitle }])
              ).values()
            );

            return (
              <div key={ms.setName} className="py-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-amber-950 dark:text-amber-100">{ms.setName}</strong>
                    <span className="text-[var(--otzar-text-muted)] tabular-nums">({ms.count} כרכים קיימים)</span>
                    {provenanceBooks.length > 0 && (
                      <span className="text-[11px] text-[var(--otzar-text-muted)] inline-flex flex-wrap items-center gap-1.5">
                        <span>· נגזר מהספר:</span>
                        {provenanceBooks.slice(0, 3).map((pb: any, idx: number) => (
                          <button
                            key={pb.barcode}
                            type="button"
                            onClick={() => onOpenBookByBarcode?.(pb.barcode, true)}
                            className="text-[var(--otzar-accent)] hover:underline cursor-pointer font-semibold tabular-nums"
                            title="פתח ספר זה לעריכה"
                          >
                            {idx > 0 ? ", " : ""}{pb.title || "ספר"} (#{pb.barcode})
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void onIgnoreMultipleMissingSlots(allSetKeys)}
                    className="px-2.5 py-1 rounded border border-amber-400 dark:border-amber-700 bg-white dark:bg-black/30 text-[11px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 cursor-pointer"
                  >
                    התעלם מחוסרים בסדרה זו ({allSetKeys.length})
                  </button>
                </div>

                {anomalySlots.length > 0 && (
                  <div className="space-y-1.5">
                    {anomalySlots.map((slot: any) => (
                      <div
                        key={slot.key}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-950 dark:text-orange-200"
                      >
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0" />
                          <span className="font-semibold">
                            {slot.anomalyMessage || `טעות מספור אפשרית בספר #${slot.sourceBookBarcode || ""}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {slot.sourceBookBarcode && (
                            <button
                              type="button"
                              onClick={() => onOpenBookByBarcode?.(slot.sourceBookBarcode, true)}
                              className="px-2.5 py-1 rounded bg-orange-600 text-white font-bold hover:bg-orange-700 cursor-pointer text-[11px]"
                            >
                              פתח ספר #{slot.sourceBookBarcode} לתיקון
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void onIgnoreMissingSlot(slot.key)}
                            className="px-2 py-1 rounded border border-orange-300 dark:border-orange-700 bg-white dark:bg-black/30 text-[11px] font-semibold cursor-pointer"
                          >
                            התעלם
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {normalSlots.length > 0 && (
                  <div className="space-y-2">
                    {Array.from(bySubMap.entries()).map(([subKey, subSlots]) => {
                      const subKeys = subSlots.map((s: any) => s.key).filter(Boolean);
                      const subProv = Array.from(
                        new Map(
                          subSlots
                            .filter((s: any) => s.sourceBookBarcode)
                            .map((s: any) => [s.sourceBookBarcode, { barcode: s.sourceBookBarcode, title: s.sourceBookTitle }])
                        ).values()
                      );
                      return (
                        <div key={subKey || "__root"} className="space-y-1.5">
                          {(subKey || bySubMap.size > 1) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <div className="flex flex-wrap items-center gap-1.5 text-amber-950 dark:text-amber-100">
                                <span className="font-bold">{subKey || "רצף הסט הכללי"}</span>
                                {subProv[0] && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenBookByBarcode?.(subProv[0].barcode, true)}
                                    className="text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                                  >
                                    · מתוך #{subProv[0].barcode} ({subProv[0].title || "ערוך ספר"})
                                  </button>
                                )}
                              </div>
                              {bySubMap.size > 1 && (
                                <button
                                  type="button"
                                  onClick={() => void onIgnoreMultipleMissingSlots(subKeys)}
                                  className="text-[11px] font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                                >
                                  התעלם מתת-סדרה ({subKeys.length})
                                </button>
                              )}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            {subSlots.map((slot: any) => (
                              <span
                                key={slot.key}
                                className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-white dark:bg-black/30 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200"
                                title={slot.sourceBookBarcode ? `נגזר מספר #${slot.sourceBookBarcode} (${slot.sourceBookTitle || ""})` : undefined}
                              >
                                <span>
                                  חסר: {slot.subSeries ? `${slot.subSeries} · ` : ""}{slot.suggestedVolume || `כרך ${slot.index}`}
                                </span>
                                {slot.sourceBookBarcode && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenBookByBarcode?.(slot.sourceBookBarcode, true)}
                                    className="text-[10px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                                    title={`פתח ספר מקור: ${slot.sourceBookTitle || ""} (#${slot.sourceBookBarcode})`}
                                  >
                                    (#{slot.sourceBookBarcode})
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void onIgnoreMissingSlot(slot.key)}
                                  className="text-[10px] text-[var(--otzar-accent)] hover:underline cursor-pointer font-bold mr-1"
                                  title="התעלם מחוסר זה בסט"
                                >
                                  התעלם
                                </button>
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

