import React from "react";
import { BookOpen, Layers, MapPin } from "lucide-react";
import type {
  BookRow,
  CabinetRow,
  MapEntrance,
  MissingVolumeSlotDto,
  RoomDimensions,
  UnifiedShelfRow,
  VolumeNotationRule,
} from "../../types.ts";
import {
  findIncomingShelfOverlaps,
  formatOverflowLocationHeader,
  normalizeOverflowConfig,
} from "../../../../shared/torah/overflowShelfGeometry.ts";
import { OverflowShelfWallDiagram } from "./OverflowShelfWallDiagram.tsx";
import type { BookDisplayLayoutConfig } from "../../lib/torahUtils.ts";
import { LibraryMap2D } from "../LibraryMap2D.tsx";
import type { PatternTargetField } from "../SetPatternBuilderModal.tsx";
import { LocationSetSection } from "./LocationSetSection.tsx";

interface LocationViewBodyProps {
  book: BookRow;
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  cabinet: CabinetRow | null;
  shelves: number[];
  entrance?: MapEntrance;
  roomDimensions?: RoomDimensions;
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

export const LocationViewBody: React.FC<LocationViewBodyProps> = ({
  book,
  cabinets,
  cabinetShelves = [],
  cabinet,
  shelves,
  entrance,
  roomDimensions,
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
  const targetShelfRow =
    cabinet && book.shelf_number != null
      ? cabinetShelves.find(
          (s) =>
            (s.cabinet_id === cabinet.id || (cabinet.sync_id && s.cabinet_sync_id === cabinet.sync_id)) &&
            s.shelf_number === book.shelf_number
        ) ?? null
      : null;
  const overflowCfg = normalizeOverflowConfig(targetShelfRow);
  const neighborCabinet = overflowCfg
    ? cabinets.find((c) => c.sync_id === overflowCfg.overflow_cabinet_sync_id) ?? null
    : null;
  const hasOverflowView = Boolean(cabinet && overflowCfg && neighborCabinet && book.shelf_number != null);
  const incomingForTargetShelf =
    cabinet && book.shelf_number != null
      ? findIncomingShelfOverlaps({
          targetCabinet: cabinet,
          shelfNumber: book.shelf_number,
          cabinets,
          cabinetShelves,
        })
      : [];

  return (
    <>
      {/* Primary Location Banner */}
      <div className="p-4 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <MapPin className="w-6 h-6 text-[var(--otzar-accent)] shrink-0" />
          <div>
            <div className="text-xs text-[var(--otzar-text-muted)]">מיקום הספר באוצר הספרים</div>
            <div className="text-lg font-bold tabular-nums">
              {!cabinet
                ? "הספר עדיין לא שויך לארון במפה"
                : hasOverflowView && overflowCfg && neighborCabinet
                ? formatOverflowLocationHeader({
                    zone: cabinet.main_subject || "ראשי",
                    primaryCode: cabinet.code,
                    neighborCode: neighborCabinet.code,
                    shelfNumber: book.shelf_number,
                    shelfDisplayLabel: overflowCfg.shelf_display_label,
                  })
                : `אזור: ${cabinet.main_subject || "ראשי"}  |  ארון ${cabinet.code}  |  מדף ${book.shelf_number ?? "לא הוגדר"}`}
            </div>
          </div>
        </div>
        {book.notes && (
          <div className="text-xs text-[var(--otzar-text-muted)] max-w-sm">
            הערה: {book.notes}
          </div>
        )}
      </div>

      {/* 2D Map + Vertical Shelf Diagram (or Frontal Overlapping Wall Diagram) */}
      <div className={hasOverflowView && neighborCabinet ? "grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch" : "grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch"}>
        <div className={hasOverflowView && neighborCabinet ? "lg:col-span-6 space-y-2" : "lg:col-span-2 space-y-2"}>
          <div className="flex items-center justify-between gap-2 flex-wrap text-sm font-semibold">
            <span className="flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-[var(--otzar-accent)]" />
              מיקום הארון במפת הספרייה
            </span>
            {cabinet && (
              <span className="text-xs text-[var(--otzar-accent)] font-semibold">
                {hasOverflowView && neighborCabinet
                  ? `ראשי: ארון ${cabinet.code} · גולש מעל: ארון ${neighborCabinet.code}`
                  : `מודגש בכתום: ארון ${cabinet.code}`}
              </span>
            )}
          </div>
          <LibraryMap2D
            cabinets={cabinets}
            highlightedCabinetId={cabinet?.id ?? null}
            secondaryHighlightedCabinetId={neighborCabinet?.id ?? null}
            entrance={entrance}
            roomDimensions={roomDimensions}
          />
        </div>

        {/* Vertical Shelf Diagram (Top to Bottom) or Overflow Wall Diagram */}
        <div className={hasOverflowView && neighborCabinet ? "lg:col-span-6 space-y-2 flex flex-col" : "space-y-2 flex flex-col"}>
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <Layers className="w-4 h-4 text-[var(--otzar-accent)]" />
            {hasOverflowView && cabinet && neighborCabinet
              ? `תרשים מדפים בארון ${cabinet.code} (גולש מעל ${neighborCabinet.code})`
              : `תרשים מדפים בארון ${cabinet?.code || "—"} (מלמעלה למטה)`}
          </div>
          {hasOverflowView && cabinet && neighborCabinet && overflowCfg && book.shelf_number != null ? (
            <OverflowShelfWallDiagram
              primaryCode={cabinet.code}
              primaryWidthCm={cabinet.width_cm}
              primaryShelvesCount={cabinet.shelves_count || 5}
              neighborCode={neighborCabinet.code}
              neighborWidthCm={neighborCabinet.width_cm}
              neighborShelvesCount={neighborCabinet.shelves_count || 5}
              shelfNumber={book.shelf_number}
              overflow={overflowCfg}
              incomingOverlaps={incomingForTargetShelf}
            />
          ) : (
            <div className="flex-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3 flex flex-col justify-center gap-2">
              {!cabinet ? (
                <div className="text-center text-sm text-[var(--otzar-text-muted)] py-8">
                  לא הוגדר ארון לספר זה
                </div>
              ) : (
                shelves.map((shelfNum) => {
                  const isTarget = book.shelf_number === shelfNum;
                  const rowIncoming = findIncomingShelfOverlaps({
                    targetCabinet: cabinet,
                    shelfNumber: shelfNum,
                    cabinets,
                    cabinetShelves,
                  }).filter((inc) => inc.intrusionCm > 0);
                  if (rowIncoming.length === 0) {
                    return (
                      <div
                        key={shelfNum}
                        className={`px-3.5 py-2.5 rounded-lg border flex items-center justify-between text-sm tabular-nums transition-colors ${
                          isTarget
                            ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent-hover)] text-white font-bold"
                            : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
                        }`}
                      >
                        <span>מדף {shelfNum}</span>
                        {isTarget && <span className="text-xs">הספר נמצא כאן</span>}
                      </div>
                    );
                  }
                  const cabW = cabinet.width_cm && cabinet.width_cm > 0 ? cabinet.width_cm : 120;
                  const leftInc = rowIncoming.filter((inc) => inc.occupiedSideOnPrimary === "left");
                  const rightInc = rowIncoming.filter((inc) => inc.occupiedSideOnPrimary === "right");
                  const renderEdge = (inc: typeof rowIncoming[number]) => {
                    const pct = Math.min(45, Math.max(8, (inc.intrusionCm / cabW) * 100));
                    return (
                      <div
                        key={`edge-${inc.sourceCabinetSyncId}-${shelfNum}`}
                        dir="rtl"
                        style={{ width: `${pct}%` }}
                        title={`מדף ${inc.sourceShelfNumber} מארון ${inc.sourceCabinetCode}`}
                        className="rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-200/85 dark:bg-slate-700/70 text-slate-600 dark:text-slate-200 flex items-center justify-center px-1 text-[10px] font-medium shrink-0 overflow-hidden"
                      >
                        {pct >= 12 ? <span className="truncate">{inc.sourceCabinetCode}</span> : null}
                      </div>
                    );
                  };
                  return (
                    <div key={shelfNum} dir="ltr" className="flex items-stretch gap-1">
                      {leftInc.map(renderEdge)}
                      <div
                        dir="rtl"
                        className={`flex-1 min-w-0 px-3.5 py-2.5 rounded-lg border flex items-center justify-between gap-2 text-sm tabular-nums transition-colors ${
                          isTarget
                            ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent-hover)] text-white font-bold"
                            : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
                        }`}
                      >
                        <span className="truncate">מדף {shelfNum}</span>
                        {isTarget && <span className="text-xs shrink-0">הספר נמצא כאן</span>}
                      </div>
                      {rightInc.map(renderEdge)}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Set / Multi-Volume Section */}
      <LocationSetSection
        book={book}
        cabinets={cabinets}
        cabinet={cabinet}
        setName={setName}
        setBooks={setBooks}
        missingSlots={missingSlots}
        loadingSet={loadingSet}
        expandedVol={expandedVol}
        onToggleExpandedVol={onToggleExpandedVol}
        showIgnoredMissing={showIgnoredMissing}
        onToggleShowIgnoredMissing={onToggleShowIgnoredMissing}
        isAdmin={isAdmin}
        assigningSetLoc={assigningSetLoc}
        normalizingCoverage={normalizingCoverage}
        cleaningSingleVols={cleaningSingleVols}
        volumeNotationRules={volumeNotationRules}
        bookDisplayLayout={bookDisplayLayout}
        onAssignUnassignedSetLocation={onAssignUnassignedSetLocation}
        onOpenPatternBuilder={onOpenPatternBuilder}
        onOpenDisplayLayoutModal={onOpenDisplayLayoutModal}
        onNormalizeSetCoverage={onNormalizeSetCoverage}
        onCleanSingleVolumes={onCleanSingleVolumes}
        onToggleIgnoreMissing={onToggleIgnoreMissing}
        onSelectBarcode={onSelectBarcode}
      />

      {book.tagsList?.length > 0 && (
        <div className="text-xs text-[var(--otzar-text-muted)] border-t border-[var(--otzar-border-muted)] pt-3">
          <span className="font-semibold text-[var(--otzar-text)]">נושאים ותגיות חיפוש: </span>
          {book.tagsList.join(" · ")}
        </div>
      )}
    </>
  );
};
