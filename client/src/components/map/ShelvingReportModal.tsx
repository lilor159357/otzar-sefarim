import React, { useState } from "react";
import { AlertTriangle, BarChart3, Plus, RefreshCw, X } from "lucide-react";
import type { ShelvingReport } from "../../types.ts";
import { LibraryPlanningSummaryCard } from "./LibraryPlanningSummaryCard.tsx";
import { ShelfReportInlineActions } from "./ShelfReportInlineActions.tsx";

interface ShelvingReportModalProps {
  shelvingReport: ShelvingReport | null;
  reportLoading: boolean;
  reportError: string | null;
  onRefresh: () => void;
  onClose: () => void;
}

export const ShelvingReportModal: React.FC<ShelvingReportModalProps> = ({
  shelvingReport,
  reportLoading,
  reportError,
  onRefresh,
  onClose,
}) => {
  const [addingRoofCabId, setAddingRoofCabId] = useState<number | null>(null);

  const handleAddRoofShelf = async (cabId: number, nextShelfNum: number, defaultWidthCm: number) => {
    setAddingRoofCabId(cabId);
    try {
      const res = await fetch(`/api/cabinets/${cabId}/shelves/${nextShelfNum}/measure`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shelfType: "overflow",
          widthCm: defaultWidthCm > 0 ? defaultWidthCm : 116,
          standingCm: 0,
          lyingCm: 0,
        }),
      });
      if (res.ok) {
        onRefresh();
      }
    } finally {
      setAddingRoofCabId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        aria-label="סגור"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-transparent"
      />
      <div className="relative z-10 w-full max-w-5xl rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-[var(--otzar-border-muted)] flex items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[var(--otzar-accent)]" />
              דוח מידוף ותפוסת ארונות
            </h3>
            <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
              סיכום כמות ספרים, רוחב מדף מצטבר (לפי עובי שדרה במ״מ) והתפלגות גדלים בכל ארון ומדף.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={reportLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reportLoading ? "animate-spin" : ""}`} />
              רענן
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] cursor-pointer"
              aria-label="סגור דוח"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-sm">
          {reportError && (
            <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-xs">{reportError}</div>
          )}

          {reportLoading && !shelvingReport ? (
            <div className="py-12 text-center text-[var(--otzar-text-muted)]">מחשב נתוני מידוף...</div>
          ) : shelvingReport ? (
            <>
              <LibraryPlanningSummaryCard planning={shelvingReport.planning} />

              {shelvingReport.room && (
                <div className="p-3.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
                  <span>מידות חדר: <strong className="text-[var(--otzar-text)]">{shelvingReport.room.length_m}מ׳ × {shelvingReport.room.width_m}מ׳ ({shelvingReport.room.areaSqm} מ״ר)</strong></span>
                  <span>שטח ארונות: <strong className="text-[var(--otzar-text)]">{shelvingReport.room.cabinetsFootprintSqm} מ״ר</strong></span>
                  <span>מעברים פנויים: <strong className="text-[var(--otzar-accent)]">{shelvingReport.room.aisleFreeSqm} מ״ר ({shelvingReport.room.aisleFreePercent}%)</strong></span>
                </div>
              )}

              {/* Totals strip */}
              <div className="grid grid-cols-2 md:grid-cols-5 divide-x divide-x-reverse divide-[var(--otzar-border-muted)] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)]">
                <div className="p-3.5">
                  <div className="text-xs text-[var(--otzar-text-muted)]">סה״כ ספרים</div>
                  <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.totalBooks}</div>
                </div>
                <div className="p-3.5">
                  <div className="text-xs text-[var(--otzar-text-muted)]">משויכים לארונות</div>
                  <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.assignedBooks}</div>
                </div>
                <div className="p-3.5">
                  <div className="text-xs text-[var(--otzar-text-muted)]">ללא שיוך לארון</div>
                  <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.unassignedBooks}</div>
                </div>
                <div className="p-3.5">
                  <div className="text-xs text-[var(--otzar-text-muted)]">רוחב מדף מתועד</div>
                  <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.totalThicknessCm} ס״מ</div>
                </div>
                <div className="p-3.5">
                  <div className="text-xs text-[var(--otzar-text-muted)]">ללא מידת עובי</div>
                  <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.missingThicknessCount}</div>
                </div>
              </div>

              {/* Format breakdown */}
              <div className="text-xs text-[var(--otzar-text-muted)] flex flex-wrap items-center gap-2 border-b border-[var(--otzar-border-muted)] pb-3">
                <span className="font-semibold text-[var(--otzar-text)]">התפלגות גדלים:</span>
                {Object.entries(shelvingReport.totals.formatBreakdown).map(([fmt, cnt], idx) => (
                  <React.Fragment key={fmt}>
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span className="tabular-nums">
                      {fmt}: <strong className="text-[var(--otzar-text)]">{cnt}</strong>
                    </span>
                  </React.Fragment>
                ))}
              </div>

              {/* Per-Cabinet Tables */}
              {shelvingReport.cabinets.length === 0 ? (
                <div className="py-8 text-center text-[var(--otzar-text-muted)]">אין ארונות מוגדרים במפה עדיין.</div>
              ) : (
                <div className="space-y-4">
                  {shelvingReport.cabinets.map((cab) => (
                    <div key={cab.id} className="rounded-xl border border-[var(--otzar-border-muted)] overflow-hidden">
                      <div className="px-4 py-2.5 bg-[var(--otzar-surface)] border-b border-[var(--otzar-border-muted)] flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold flex flex-wrap items-center gap-2">
                          <span>ארון {cab.code}</span>
                          {cab.main_subject && (
                            <>
                              <span aria-hidden="true" className="text-[var(--otzar-text-muted)]">·</span>
                              <span className="text-[var(--otzar-text-muted)] font-normal">{cab.main_subject}</span>
                            </>
                          )}
                        </div>
                        <div className="text-xs text-[var(--otzar-text-muted)] tabular-nums flex flex-wrap items-center gap-2">
                          {cab.usableWidthCm != null && (
                            <>
                              <span>מדף נטו: {cab.usableWidthCm} ס״מ</span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          {(cab.left_wall_mode && cab.left_wall_mode !== "full") || (cab.right_wall_mode && cab.right_wall_mode !== "full") ? (
                            <>
                              <span>
                                דפנות: {cab.left_wall_mode === "shared" ? "שמ׳ משותפת" : cab.left_wall_mode === "none" ? "שמ׳ ללא" : "שמ׳ מלאה"} / {cab.right_wall_mode === "shared" ? "ימ׳ משותפת" : cab.right_wall_mode === "none" ? "ימ׳ ללא" : "ימ׳ מלאה"}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          ) : null}
                          <span>{cab.usableShelfHeightCm != null ? `גובה מדף: ${cab.usableShelfHeightCm} ס״מ` : "גובה לא הוגדר"}</span>
                          <span aria-hidden="true">·</span>
                          <span>{cab.booksCount} ספרים</span>
                          <span aria-hidden="true">·</span>
                          <span>{cab.totalThicknessCm} ס״מ מתועדים</span>
                          <span aria-hidden="true">·</span>
                          <span>חסר עובי: {cab.missingThicknessCount}</span>
                          <button
                            type="button"
                            disabled={addingRoofCabId === cab.id}
                            onClick={() => {
                              const nextNum = Math.max(cab.shelves_count || 5, ...cab.shelves.map((s) => s.shelfNumber)) + 1;
                              void handleAddRoofShelf(cab.id, nextNum, cab.usableWidthCm || 116);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-400/70 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <Plus className="w-3 h-3" />
                            <span>{addingRoofCabId === cab.id ? "מוסיף..." : "גג הארון / מאולתר"}</span>
                          </button>
                        </div>
                      </div>

                      <table className="w-full text-xs text-right border-collapse">
                        <thead className="bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] border-b border-[var(--otzar-border-muted)]">
                          <tr>
                            <th className="py-2 px-3 font-medium">מדף</th>
                            <th className="py-2 px-3 font-medium">ספרים</th>
                            <th className="py-2 px-3 font-medium">מדידה / תפוסה</th>
                            <th className="py-2 px-3 font-medium">סטטוס מדידה</th>
                            <th className="py-2 px-3 font-medium">גדלים</th>
                            <th className="py-2 px-3 font-medium">עריכה / איפוס</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--otzar-border-muted)]">
                          {cab.shelves.map((sh) => {
                            const fmtSummary = Object.entries(sh.formatCounts)
                              .map(([f, c]) => `${f} (${c})`)
                              .join(" · ");
                            const isOverflow = sh.shelfType === "overflow";
                            const effStanding = sh.standingCm ?? sh.totalThicknessCm;
                            const effLying = sh.lyingCm ?? 0;
                            const effOccupied = sh.occupiedCm ?? Math.round((effStanding + effLying) * 10) / 10;
                            const effWidth = sh.widthCm ?? sh.estimatedCapacityCm ?? cab.usableWidthCm ?? 116;
                            return (
                              <tr key={sh.shelfNumber} className="hover:bg-[var(--otzar-surface-alt)]/50">
                                <td className="py-2 px-3 font-semibold tabular-nums">
                                  <div>
                                    {sh.shelfNumber > 0 ? `מדף ${sh.shelfNumber}` : "ללא מדף"}
                                    {isOverflow && (
                                      <span className="mr-1.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                        · גג / מאולתר
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2 px-3 tabular-nums">
                                  <span>{sh.booksCount}</span>
                                  {(sh.lyingTopCount ?? 0) > 0 && (
                                    <span className="mr-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                      · שוכבים מעל: {sh.lyingTopCount}
                                    </span>
                                  )}
                                  {sh.missingThicknessCount > 0 && !sh.isMeasured && (
                                    <div className="text-[10px] text-[var(--otzar-text-muted)]">
                                      חסר עובי: {sh.missingThicknessCount}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-3 tabular-nums">
                                  {sh.isMeasured ? (
                                    <div>
                                      <span className="font-semibold text-[var(--otzar-text)]">{effOccupied} ס״מ</span>
                                      <span className="text-[11px] text-[var(--otzar-text-muted)] mr-1">
                                        (עומד {effStanding} + שוכב {effLying})
                                      </span>
                                      {!isOverflow && effWidth > 0 && (
                                        <span className={`mr-1.5 ${sh.isOverloaded ? "text-red-600 font-bold" : "text-sky-700 dark:text-sky-300"}`}>
                                          · פנוי: {sh.freeCm ?? 0} / {effWidth} ס״מ ({sh.fillPercent ?? 0}%)
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <div>
                                      <span>{effOccupied} ס״מ</span>
                                      {effWidth > 0 && !isOverflow ? (
                                        <span className={`mr-1.5 ${sh.isOverloaded ? "text-red-600 font-bold" : "text-[var(--otzar-text-muted)]"}`}>
                                          / {effWidth} ({sh.fillPercent ?? 0}%)
                                        </span>
                                      ) : null}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-3 tabular-nums">
                                  {sh.isMeasured ? (
                                    sh.needsRemeasure ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-[11px] font-bold">
                                        <AlertTriangle className="w-3 h-3 shrink-0" />
                                        <span>לבדיקה חוזרת (+{sh.staleAdditionsCount ?? 0})</span>
                                      </span>
                                    ) : (
                                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                                        מדוד
                                      </span>
                                    )
                                  ) : (
                                    <span className="text-[var(--otzar-text-muted)]">טרם נמדד</span>
                                  )}
                                </td>
                                <td className="py-2 px-3 text-[var(--otzar-text-muted)] tabular-nums">{fmtSummary || "—"}</td>
                                <td className="py-2 px-3">
                                  <ShelfReportInlineActions
                                    cabinetId={cab.id}
                                    shelfNumber={sh.shelfNumber}
                                    shelfType={isOverflow ? "overflow" : "standard"}
                                    widthCm={effWidth}
                                    standingCm={effStanding}
                                    lyingCm={effLying}
                                    isMeasured={Boolean(sh.isMeasured)}
                                    needsRemeasure={Boolean(sh.needsRemeasure)}
                                    staleAdditionsCount={sh.staleAdditionsCount ?? 0}
                                    onChanged={onRefresh}
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
