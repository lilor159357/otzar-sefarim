import React, { useMemo } from "react";
import { ArrowUpDown, Link2, Link2Off, Lock, Save, Unlock } from "lucide-react";
import {
  sortCalibrationRowsBySeenOrder,
  type AuditStatusChoice,
} from "../../../../shared/torah/shelfAuditOrder.ts";
import { useStrings } from "../../lib/stringsContext.tsx";

export interface DraftBookCalibrationRow {
  rowKey: string;
  barcode: string;
  tempId?: string;
  title: string;
  volume: string;
  publisher: string;
  set_name: string;
  copyKey: string;
  linked: boolean;
  placementOrientation: "standing" | "lying_top";
  thicknessMmText: string;
  thicknessSource: "" | "manual" | "photo" | "bulk";
  existingWasManual: boolean;
  forceOverwriteManual: boolean;
  selectedForGroup: boolean;
  seenOrder: number | null;
  auditStatusChoice: AuditStatusChoice | null;
  addedFromMobile?: boolean;
  pendingCatalogCreation?: boolean;
  pendingLocationMove?: boolean;
  previousCabinetCode?: string | null;
  previousShelfNumber?: number | null;
}

interface CalibrationBooksTableProps {
  draftRows: DraftBookCalibrationRow[];
  setDraftRows: React.Dispatch<React.SetStateAction<DraftBookCalibrationRow[]>>;
  copyCountByKey: Map<string, number>;
  groupSpanMmText: string;
  setGroupSpanMmText: (value: string) => void;
  onApplyGroupDivision: () => void;
  onManualThicknessChange: (rowKey: string, value: string) => void;
  onSaveCalibration: () => void;
  savingCalibration: boolean;
  sortMode: "seen_order" | "catalog";
  onToggleSortMode: () => void;
  hasSeenOrderFeature: boolean;
}

export const CalibrationBooksTable: React.FC<CalibrationBooksTableProps> = ({
  draftRows,
  setDraftRows,
  copyCountByKey,
  groupSpanMmText,
  setGroupSpanMmText,
  onApplyGroupDivision,
  onManualThicknessChange,
  onSaveCalibration,
  savingCalibration,
  sortMode,
  onToggleSortMode,
  hasSeenOrderFeature,
}) => {
  const { t } = useStrings();

  const displayedRows = useMemo(() => {
    if (sortMode === "seen_order" && hasSeenOrderFeature) {
      return sortCalibrationRowsBySeenOrder(draftRows);
    }
    return draftRows;
  }, [draftRows, sortMode, hasSeenOrderFeature]);

  return (
    <section className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[var(--otzar-border-muted)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-sm">
            טבלת ספרים במדף וקישור עותקים זהים
          </span>
          {hasSeenOrderFeature && (
            <button
              type="button"
              onClick={onToggleSortMode}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-bg)] font-semibold text-[11px] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
              title="החלף סדר תצוגה בין סדר הלחיצות במובייל לסדר הקטלוג"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
              <span>
                {sortMode === "seen_order"
                  ? t("mobile.shelfCalibrationSortBySeenBtn")
                  : t("mobile.shelfCalibrationSortByCatalogBtn")}
              </span>
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[var(--otzar-text-muted)]">חלוקה לקבוצה מסומנת:</span>
          <input
            type="number"
            step="0.1"
            dir="ltr"
            value={groupSpanMmText}
            onChange={(e) => setGroupSpanMmText(e.target.value)}
            placeholder="סה״כ מ״מ"
            className="w-24 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
          <button
            type="button"
            onClick={onApplyGroupDivision}
            className="px-2.5 py-1 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] font-semibold hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
          >
            חלק למסומנים
          </button>
        </div>
      </div>

      {displayedRows.length === 0 ? (
        <div className="p-6 text-center text-xs text-[var(--otzar-text-muted)]">
          אין ספרים משויכים עדיין למדף זה. אשר את השינויים מהמובייל או שייך ספרים למדף.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] border-b border-[var(--otzar-border-muted)]">
              <tr>
                <th className="py-2 px-3 w-8">בחר</th>
                <th className="py-2 px-3">ספר / כרך</th>
                <th className="py-2 px-3">הנחה</th>
                <th className="py-2 px-3">קישור עותק זהה</th>
                <th className="py-2 px-3">עובי (מ״מ)</th>
                <th className="py-2 px-3">מקור והגנה</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--otzar-border-muted)]">
              {displayedRows.map((row) => {
                const siblingCount = row.copyKey ? copyCountByKey.get(row.copyKey) || 1 : 1;
                const isManualProtected = row.thicknessSource === "manual" && !row.forceOverwriteManual;
                const isMissingInAudit = row.auditStatusChoice === "missing";
                return (
                  <tr
                    key={row.rowKey}
                    className={`hover:bg-[var(--otzar-surface-alt)]/40 ${isMissingInAudit ? "opacity-65 bg-slate-50/40 dark:bg-slate-900/20" : ""}`}
                  >
                    <td className="py-2 px-3">
                      <input
                        type="checkbox"
                        checked={row.selectedForGroup}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setDraftRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, selectedForGroup: checked } : r
                            )
                          );
                        }}
                      />
                    </td>
                    <td className="py-2 px-3">
                      <div className="flex flex-wrap items-center gap-1.5 font-bold text-[var(--otzar-text)]">
                        {row.seenOrder != null && !isMissingInAudit && (
                          <span
                            dir="ltr"
                            className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)] font-extrabold text-[11px] tabular-nums"
                          >
                            {t("mobile.shelfCalibrationSeenOrderBadge", { order: row.seenOrder })}
                          </span>
                        )}
                        {row.addedFromMobile && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 dark:bg-violet-950/50 dark:text-violet-200 font-bold text-[10px]">
                            נוסף מהמובייל
                          </span>
                        )}
                        {row.pendingCatalogCreation && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200 font-bold text-[10px]">
                            {t("mobile.shelfAuditUncatalogedTag")} (ייווצר בשמירה)
                          </span>
                        )}
                        {row.pendingLocationMove && !row.pendingCatalogCreation && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200 font-bold text-[10px]">
                            {row.previousCabinetCode
                              ? `יועבר מארון ${row.previousCabinetCode} מדף ${row.previousShelfNumber ?? 1}`
                              : "ישויך למדף זה"}
                          </span>
                        )}
                        {isMissingInAudit && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300 font-bold text-[10px]">
                            {t("mobile.shelfAuditStatusMissing")}
                          </span>
                        )}
                        <span>
                          {row.title}
                          {row.volume ? ` · ${row.volume}` : ""}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--otzar-text-muted)]">
                        {row.barcode ? row.barcode : "ברקוד יוקצה אוטומטית בשמירה"}
                        {row.publisher ? ` · ${row.publisher}` : ""}
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={() =>
                          setDraftRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey
                                ? {
                                    ...r,
                                    placementOrientation:
                                      r.placementOrientation === "standing" ? "lying_top" : "standing",
                                  }
                                : r
                            )
                          )
                        }
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          row.placementOrientation === "standing"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {row.placementOrientation === "standing" ? "עומד" : "שוכב מעל"}
                      </button>
                    </td>
                    <td className="py-2 px-3">
                      {row.copyKey && (siblingCount > 1 || !row.linked) ? (
                        <button
                          type="button"
                          onClick={() =>
                            setDraftRows((prev) =>
                              prev.map((r) =>
                                r.rowKey === row.rowKey ? { ...r, linked: !r.linked } : r
                              )
                            )
                          }
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold cursor-pointer ${
                            row.linked
                              ? "bg-sky-100 text-sky-800"
                              : "bg-slate-100 text-slate-600"
                          }`}
                          title={row.linked ? "לחץ לניתוק מקישור עותקים זהים" : "לחץ לחיבור מחדש לעותקים זהים"}
                        >
                          {row.linked ? <Link2 className="w-3 h-3" /> : <Link2Off className="w-3 h-3" />}
                          <span>{row.linked ? "🔗 עותק זהה" : "מנותק"}</span>
                        </button>
                      ) : (
                        <span className="text-[var(--otzar-text-muted)]">—</span>
                      )}
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="number"
                        step="0.1"
                        dir="ltr"
                        value={row.thicknessMmText}
                        onChange={(e) => onManualThicknessChange(row.rowKey, e.target.value)}
                        className="w-20 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-bold tabular-nums"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold">
                          {row.thicknessSource === "manual"
                            ? "ידני"
                            : row.thicknessSource === "photo"
                            ? "כיול מתמונה"
                            : row.thicknessSource === "bulk"
                            ? "עדכון גורף"
                            : "לא נמדד"}
                        </span>
                        {row.existingWasManual && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftRows((prev) =>
                                prev.map((r) =>
                                  r.rowKey === row.rowKey
                                    ? { ...r, forceOverwriteManual: !r.forceOverwriteManual }
                                    : r
                                )
                              )
                            }
                            title={isManualProtected ? "נעול מדריסה אוטומטית — לחץ לשחרור" : "שוחרר לדריסה"}
                            className="p-0.5 rounded hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                          >
                            {isManualProtected ? (
                              <Lock className="w-3.5 h-3.5 text-amber-600" />
                            ) : (
                              <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                            )}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="px-4 py-3 border-t border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] flex items-center justify-between gap-3">
        <span className="text-xs text-[var(--otzar-text-muted)]">
          שמירת הכיול מעדכנת את עובי הספרים ב-SQLite ומסנכרנת לענן ולדוחות התפוסה.
        </span>
        <button
          type="button"
          disabled={savingCalibration}
          onClick={onSaveCalibration}
          className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] text-white text-sm font-bold cursor-pointer disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          <span>{savingCalibration ? "שומר..." : "שמור כיול ועוביים למאגר"}</span>
        </button>
      </div>
    </section>
  );
};
