import React from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  LayoutList,
  Library,
  MapPin,
  Pencil,
  RefreshCw,
  Wand2,
} from "lucide-react";
import type {
  BookRow,
  CabinetRow,
  MissingVolumeSlotDto,
  VolumeNotationRule,
} from "../../types.ts";
import { STATUS_LABELS } from "../../types.ts";
import {
  findSetDisplayOverride,
  groupSetBySubSeries,
  shouldSuppressSingleVolumeLabel,
  type BookDisplayLayoutConfig,
  type SetSubSeriesSection,
  type SetVolumeGroup,
} from "../../lib/torahUtils.ts";
import type { PatternTargetField } from "../SetPatternBuilderModal.tsx";

interface LocationSetSectionProps {
  book: BookRow;
  cabinets: CabinetRow[];
  cabinet: CabinetRow | null;
  setName: string;
  setBooks: BookRow[];
  missingSlots: MissingVolumeSlotDto[];
  loadingSet: boolean;
  expandedVol: string | null;
  onToggleExpandedVol: (volLabel: string) => void;
  showIgnoredMissing: boolean;
  onToggleShowIgnoredMissing: () => void;
  isAdmin: boolean;
  assigningSetLoc: boolean;
  normalizingCoverage: boolean;
  cleaningSingleVols: boolean;
  volumeNotationRules?: VolumeNotationRule[];
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  onAssignUnassignedSetLocation: (cabinetId: number, shelfNumber: number) => void;
  onOpenPatternBuilder: (field: PatternTargetField) => void;
  onOpenDisplayLayoutModal: () => void;
  onNormalizeSetCoverage: () => void;
  onCleanSingleVolumes: () => void;
  onToggleIgnoreMissing: (slot: MissingVolumeSlotDto, ignore: boolean) => void;
  onSelectBarcode?: (barcode: string, editMode?: boolean) => void;
}

export const LocationSetSection: React.FC<LocationSetSectionProps> = ({
  book,
  cabinets,
  cabinet,
  setName,
  setBooks,
  missingSlots,
  loadingSet,
  expandedVol,
  onToggleExpandedVol,
  showIgnoredMissing,
  onToggleShowIgnoredMissing,
  isAdmin,
  assigningSetLoc,
  normalizingCoverage,
  cleaningSingleVols,
  volumeNotationRules,
  bookDisplayLayout,
  onAssignUnassignedSetLocation,
  onOpenPatternBuilder,
  onOpenDisplayLayoutModal,
  onNormalizeSetCoverage,
  onCleanSingleVolumes,
  onToggleIgnoreMissing,
  onSelectBarcode,
}) => {
  if (!book.set_name) return null;

  const unassignedCount = setBooks.filter((x) => !x.cabinet_id).length;
  let quickCabId = book.cabinet_id || null;
  let quickShelf = book.shelf_number ?? 1;
  let quickCabCode = cabinet?.code || book.cabinet_code || "";
  if (!quickCabId) {
    const assignedCopy = setBooks.find((x) => x.cabinet_id);
    if (assignedCopy?.cabinet_id) {
      quickCabId = assignedCopy.cabinet_id;
      quickShelf = assignedCopy.shelf_number ?? 1;
      quickCabCode =
        assignedCopy.cabinet_code ||
        cabinets.find((c) => c.id === assignedCopy.cabinet_id)?.code ||
        "";
    }
  }

  const sections = groupSetBySubSeries(setBooks, volumeNotationRules);

  return (
    <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <Library className="w-4 h-4 text-[var(--otzar-accent)]" />
          כרכים נוספים בסט &quot;{book.set_name}&quot;
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && !loadingSet && unassignedCount > 0 && quickCabId && (
            <button
              type="button"
              disabled={assigningSetLoc}
              onClick={() => onAssignUnassignedSetLocation(quickCabId!, quickShelf)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
            >
              <MapPin className="w-3 h-3" />
              {assigningSetLoc
                ? "משייך..."
                : `שייך מיקום (ארון ${quickCabCode} מדף ${quickShelf}) ל-${unassignedCount} לא משויכים`}
            </button>
          )}
          {isAdmin && !loadingSet && setBooks.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => onOpenPatternBuilder("sub_series")}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border border-[var(--otzar-accent)]/40 bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
              >
                <Wand2 className="w-3 h-3" />
                אחד שמות/מסכתות בסט
              </button>
              {(setName.trim() || book.set_name) && (
                <button
                  type="button"
                  onClick={onOpenDisplayLayoutModal}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border border-[var(--otzar-accent)]/40 bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                >
                  <LayoutList className="w-3 h-3" />
                  תבנית תצוגה לסט
                  {findSetDisplayOverride(bookDisplayLayout, setName.trim() || book.set_name) ? " (מותאם)" : ""}
                </button>
              )}
              {setBooks.some((sb) => Boolean((sb.coverage_range || "").trim())) && (
                <button
                  type="button"
                  disabled={normalizingCoverage}
                  onClick={onNormalizeSetCoverage}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={normalizingCoverage ? "w-3 h-3 animate-spin" : "w-3 h-3 text-[var(--otzar-accent)]"} />
                  אחד פורמט סימנים/דפים
                </button>
              )}
              {setBooks.some((sb) => shouldSuppressSingleVolumeLabel(sb, setBooks)) && (
                <button
                  type="button"
                  disabled={cleaningSingleVols}
                  onClick={onCleanSingleVolumes}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
                >
                  נקה תווית כרך מיחידות בודדות
                </button>
              )}
            </>
          )}
          {missingSlots.some((m) => m.ignored) && (
            <button
              type="button"
              onClick={onToggleShowIgnoredMissing}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
            >
              {showIgnoredMissing ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              {showIgnoredMissing
                ? "הסתר חוסרים שהושתקו"
                : `הושתקו (${missingSlots.filter((m) => m.ignored).length})`}
            </button>
          )}
          <span className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
            {loadingSet ? "טוען..." : `${setBooks.length} עותקים בסך הכל`}
          </span>
        </div>
      </div>
      {!loadingSet && setBooks.length > 0 && (
        <div className="rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] overflow-hidden divide-y divide-[var(--otzar-border-muted)]">
          {sections.map((section: SetSubSeriesSection) => (
            <div key={section.subSeriesLabel || "__default"} className="divide-y divide-[var(--otzar-border-muted)]">
              {section.subSeriesLabel ? (
                <div className="px-3.5 py-2 bg-[var(--otzar-surface)] text-xs font-bold text-[var(--otzar-accent)] flex items-center justify-between">
                  <span>תת-סדרה: {section.subSeriesLabel}</span>
                  <span className="text-[var(--otzar-text-muted)] font-normal tabular-nums">
                    {section.totalBooks} עותקים
                  </span>
                </div>
              ) : null}

              {section.volumes.map((grp: SetVolumeGroup) => {
                const isExpanded = expandedVol === grp.volumeLabel;
                const isCurrentVol = grp.books.some((x) => x.barcode === book.barcode);
                return (
                  <div key={grp.volumeLabel} className="text-xs">
                    <button
                      type="button"
                      onClick={() => onToggleExpandedVol(grp.volumeLabel)}
                      className={`w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-right hover:bg-[var(--otzar-surface)] cursor-pointer ${
                        isCurrentVol ? "bg-[var(--otzar-surface)]/70" : ""
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-sm text-[var(--otzar-text)]">
                          {grp.volumeLabel}
                          {grp.minGlobalNumber != null ? (
                            <span className="text-xs font-normal text-[var(--otzar-text-muted)] mr-1">
                              (#{grp.minGlobalNumber})
                            </span>
                          ) : null}
                        </span>
                        {grp.coverageSummary && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[var(--otzar-accent)] font-medium">
                              {grp.coverageSummary}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-medium tabular-nums">
                          {grp.totalCopies} {grp.totalCopies === 1 ? "עותק" : "עותקים"} (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            {grp.availableCount} זמינים
                          </span>
                          {grp.borrowedCount > 0 ? (
                            <>
                              {", "}
                              <span className="text-red-700 dark:text-red-400">
                                {grp.borrowedCount} מושאל
                              </span>
                            </>
                          ) : null}
                          )
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--otzar-text-muted)]">{grp.locationSummary}</span>
                      </div>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-[var(--otzar-text-muted)]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[var(--otzar-text-muted)]" />
                      )}
                    </button>
                    {isExpanded && (
                      <div className="px-3.5 pb-2.5 pt-1 bg-[var(--otzar-surface-alt)]/50 space-y-1 border-t border-[var(--otzar-border-muted)]">
                        {grp.books.map((copy) => {
                          const isThis = copy.barcode === book.barcode;
                          return (
                            <div
                              key={copy.barcode}
                              className="flex flex-wrap items-center justify-between gap-2 py-1"
                            >
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-semibold text-[var(--otzar-accent)] tabular-nums">
                                  #{copy.barcode}
                                </span>
                                <span
                                  className={
                                    copy.status === "available"
                                      ? "text-emerald-700 dark:text-emerald-400 font-medium"
                                      : copy.status === "reference_only"
                                      ? "text-amber-700 dark:text-amber-400 font-medium"
                                      : "text-red-700 dark:text-red-400 font-medium"
                                  }
                                >
                                  {STATUS_LABELS[copy.status] || copy.status}
                                </span>
                                <span className="text-[var(--otzar-text-muted)]">
                                  {copy.cabinet_code
                                    ? `ארון ${copy.cabinet_code} מדף ${copy.shelf_number ?? "-"}`
                                    : "לא שויך"}
                                </span>
                                {copy.coverage_range && (
                                  <span className="text-[var(--otzar-accent)] font-medium">
                                    ({copy.coverage_range})
                                  </span>
                                )}
                                {isThis && (
                                  <span className="text-[11px] font-semibold text-[var(--otzar-accent)]">
                                    (עותק מוצג)
                                  </span>
                                )}
                              </div>
                              {!isThis && onSelectBarcode && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => onSelectBarcode(copy.barcode)}
                                    className="px-2 py-0.5 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                                  >
                                    הצג עותק
                                  </button>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => onSelectBarcode(copy.barcode, true)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      ערוך
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {missingSlots
                .filter(
                  (slot) =>
                    slot.subSeries.trim().toLowerCase() === section.subSeriesLabel.trim().toLowerCase() &&
                    (!slot.ignored || showIgnoredMissing)
                )
                .map((slot) => (
                  <div
                    key={slot.key}
                    className={`px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs border-t border-dashed border-amber-300/70 dark:border-amber-800/70 ${
                      slot.ignored
                        ? "bg-[var(--otzar-surface-alt)]/40 opacity-65"
                        : "bg-amber-50/60 dark:bg-amber-950/20"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span className="font-semibold text-amber-900 dark:text-amber-200">
                        {slot.kind === "anomaly"
                          ? (slot.anomalyMessage || `טעות מספור אפשרית בספר #${slot.sourceBookBarcode || ""}`)
                          : `חסר בסדרה: ${slot.suggestedVolume || `כרך #${slot.index}`}`}
                      </span>
                      {slot.suggestedGlobalNumber != null && slot.kind !== "anomaly" && (
                        <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                          (#{slot.suggestedGlobalNumber})
                        </span>
                      )}
                      {slot.sourceBookBarcode && (
                        <button
                          type="button"
                          onClick={() => onSelectBarcode?.(slot.sourceBookBarcode!, true)}
                          className="text-[11px] text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                        >
                          · נגזר מספר #{slot.sourceBookBarcode}
                        </button>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="text-[11px] text-[var(--otzar-text-muted)]">
                        {slot.ignored ? "הושתק (לא יסומן כחסר)" : slot.kind === "anomaly" ? "חריגת מספור" : "וירטואלי · יושלם אוטומטית בסריקה הבאה"}
                      </span>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => onToggleIgnoreMissing(slot, !slot.ignored)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[11px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                      >
                        {slot.ignored ? "בטל התעלמות" : "התעלם מחוסר זה"}
                      </button>
                    )}
                  </div>
                ))}
            </div>
          ))}
          {missingSlots
            .filter((slot) => {
              const hasMatchingSection = sections.some(
                (sec) => sec.subSeriesLabel.trim().toLowerCase() === slot.subSeries.trim().toLowerCase()
              );
              return !hasMatchingSection && (!slot.ignored || showIgnoredMissing);
            })
            .map((slot) => (
              <div
                key={slot.key}
                className={`px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs border-t border-dashed border-amber-300/70 dark:border-amber-800/70 ${
                  slot.ignored
                    ? "bg-[var(--otzar-surface-alt)]/40 opacity-65"
                    : "bg-amber-50/60 dark:bg-amber-950/20"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="font-semibold text-amber-900 dark:text-amber-200">
                    {slot.kind === "anomaly"
                      ? (slot.anomalyMessage || `טעות מספור אפשרית בספר #${slot.sourceBookBarcode || ""}`)
                      : `חסר ברצף הסט: ${slot.suggestedVolume || `פריט #${slot.index}`}`}
                  </span>
                  {slot.suggestedGlobalNumber != null && slot.kind !== "anomaly" && (
                    <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                      (#{slot.suggestedGlobalNumber})
                    </span>
                  )}
                  {slot.sourceBookBarcode && (
                    <button
                      type="button"
                      onClick={() => onSelectBarcode?.(slot.sourceBookBarcode!, true)}
                      className="text-[11px] text-[var(--otzar-accent)] hover:underline cursor-pointer tabular-nums"
                    >
                      · נגזר מספר #{slot.sourceBookBarcode}
                    </button>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="text-[11px] text-[var(--otzar-text-muted)]">
                    {slot.ignored ? "הושתק (לא יסומן כחסר)" : slot.kind === "anomaly" ? "חריגת מספור" : "וירטואלי · יושלם אוטומטית בסריקה הבאה"}
                  </span>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onToggleIgnoreMissing(slot, !slot.ignored)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[11px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                  >
                    {slot.ignored ? "בטל התעלמות" : "התעלם מחוסר זה"}
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
};
