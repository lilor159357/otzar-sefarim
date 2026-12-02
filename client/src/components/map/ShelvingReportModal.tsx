import React from "react";
import { BarChart3, RefreshCw, X } from "lucide-react";
import type { ShelvingReport } from "../../types.ts";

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
                          <span>{cab.usableShelfHeightCm != null ? `גובה מדף: ${cab.usableShelfHeightCm} ס״מ` : "גובה לא הוגדר"}</span>
                          <span aria-hidden="true">·</span>
                          <span>{cab.booksCount} ספרים</span>
                          <span aria-hidden="true">·</span>
                          <span>{cab.totalThicknessCm} ס״מ מתועדים</span>
                          <span aria-hidden="true">·</span>
                          <span>חסר עובי: {cab.missingThicknessCount}</span>
                        </div>
                      </div>

                      <table className="w-full text-xs text-right border-collapse">
                        <thead className="bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] border-b border-[var(--otzar-border-muted)]">
                          <tr>
                            <th className="py-2 px-3 font-medium">מדף</th>
                            <th className="py-2 px-3 font-medium">ספרים</th>
                            <th className="py-2 px-3 font-medium">רוחב מצטבר / תפוסה</th>
                            <th className="py-2 px-3 font-medium">עובי ממוצע</th>
                            <th className="py-2 px-3 font-medium">חסר עובי</th>
                            <th className="py-2 px-3 font-medium">גדלים</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--otzar-border-muted)]">
                          {cab.shelves.map((sh) => {
                            const fmtSummary = Object.entries(sh.formatCounts)
                              .map(([f, c]) => `${f} (${c})`)
                              .join(" · ");
                            return (
                              <tr key={sh.shelfNumber} className="hover:bg-[var(--otzar-surface-alt)]/50">
                                <td className="py-2 px-3 font-semibold tabular-nums">
                                  {sh.shelfNumber > 0 ? `מדף ${sh.shelfNumber}` : "ללא מדף"}
                                </td>
                                <td className="py-2 px-3 tabular-nums">
                                  <span>{sh.booksCount}</span>
                                  {(sh.lyingTopCount ?? 0) > 0 && (
                                    <span className="mr-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                      שוכבים מעל: {sh.lyingTopCount}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-3 tabular-nums">
                                  <span>{sh.totalThicknessCm} ס״מ</span>
                                  {sh.estimatedCapacityCm ? (
                                    <span className={`mr-1.5 ${sh.isOverloaded ? "text-red-600 font-bold" : "text-[var(--otzar-text-muted)]"}`}>
                                      / {sh.estimatedCapacityCm} ({sh.fillPercent ?? 0}%)
                                    </span>
                                  ) : null}
                                  {sh.isWidthMeasured && (
                                    <span className="mr-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                      מדוד
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-3 tabular-nums">
                                  {sh.avgThicknessMm != null ? `${sh.avgThicknessMm} מ״מ` : "—"}
                                </td>
                                <td className="py-2 px-3 tabular-nums">{sh.missingThicknessCount}</td>
                                <td className="py-2 px-3 text-[var(--otzar-text-muted)] tabular-nums">{fmtSummary || "—"}</td>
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
