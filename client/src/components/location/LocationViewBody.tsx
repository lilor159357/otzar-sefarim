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
  buildShiftedShelfVisualRows,
  computeProportionalNeighborRowSegments,
  detectTopRowNeighborOnlyShift,
  findIncomingShelfOverlaps,
  formatOverflowLocationHeader,
  normalizeOverflowConfig,
  resolveCompactShelfTargetLayout,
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
  const neighborTopShift =
    hasOverflowView && neighborCabinet
      ? detectTopRowNeighborOnlyShift({
          targetCabinet: neighborCabinet,
          cabinets,
          cabinetShelves,
          shelvesCountOverride: neighborCabinet.shelves_count || 5,
        })
      : null;
  const neighborTopRowIncomingExclPrimary =
    neighborTopShift?.shouldShiftDown && cabinet
      ? neighborTopShift.topRowIncoming.filter(
          (inc) => inc.sourceCabinetSyncId !== cabinet.sync_id
        )
      : [];
  const visualShelfRows = cabinet
    ? buildShiftedShelfVisualRows({
        targetCabinet: cabinet,
        cabinets,
        cabinetShelves,
        shelvesCountOverride: shelves.length || cabinet.shelves_count || 5,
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
              neighborShiftDown={Boolean(neighborTopShift?.shouldShiftDown)}
              neighborTopRowIncoming={neighborTopRowIncomingExclPrimary}
            />
          ) : (
            <div className="flex-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3 flex flex-col justify-center gap-2">
              {!cabinet ? (
                <div className="text-center text-sm text-[var(--otzar-text-muted)] py-8">
                  לא הוגדר ארון לספר זה
                </div>
              ) : (
                visualShelfRows.map((vRow) => {
                  const shelfNum = vRow.shelfNumber;
                  const coverage = vRow.coverage;
                  const renderNeighborSeg = (
                    seg: typeof coverage.segments[number],
                    style: React.CSSProperties,
                    useFlex = false
                  ) => {
                    const widthPct = seg.rect.widthPct;
                    const showFull = widthPct >= 30;
                    const showShort = widthPct >= 10;
                    return (
                      <div
                        key={`edge-${seg.incoming.sourceCabinetSyncId}-vr${vRow.visualRow}`}
                        dir="rtl"
                        style={style}
                        title={`מדף ${seg.incoming.sourceShelfNumber} מארון ${seg.incoming.sourceCabinetCode}`}
                        className={`${
                          useFlex ? "min-w-0 h-full" : "absolute inset-y-0 px-[1px]"
                        }`}
                      >
                        <div className="h-full w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-200/85 dark:bg-slate-700/70 text-slate-600 dark:text-slate-200 flex items-center justify-center px-1 text-[11px] font-medium overflow-hidden">
                          {showFull ? (
                            <span className="whitespace-nowrap truncate">ארון {seg.incoming.sourceCabinetCode}</span>
                          ) : showShort ? (
                            <span className="whitespace-nowrap">{seg.incoming.sourceCabinetCode}</span>
                          ) : null}
                        </div>
                      </div>
                    );
                  };

                  // Neighbor-only top row (reader view): NO own "מדף 1" — stretch neighbor strips
                  // proportionally across 100% width with clean gap-2 (no wood-divider empty gap).
                  if (vRow.isNeighborOnlyTopRow || shelfNum == null) {
                    const propSegs = computeProportionalNeighborRowSegments(vRow.incomingOverlaps);
                    return (
                      <div key={`vr-${vRow.visualRow}`} dir="ltr" className="flex items-stretch gap-2 h-[42px] w-full">
                        {propSegs.map((seg) =>
                          renderNeighborSeg(
                            seg,
                            { flexGrow: seg.incoming.intrusionCm, flexBasis: 0 },
                            true
                          )
                        )}
                      </div>
                    );
                  }

                  const isTarget = book.shelf_number === shelfNum;
                  if (vRow.incomingOverlaps.length === 0) {
                    return (
                      <div
                        key={`vr-${vRow.visualRow}`}
                        className={`h-[42px] px-3.5 rounded-lg border flex items-center justify-between gap-2 text-sm tabular-nums transition-colors ${
                          isTarget
                            ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent-hover)] text-white font-bold"
                            : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
                        }`}
                      >
                        <span className="shrink-0 whitespace-nowrap">מדף {shelfNum}</span>
                        {isTarget && <span className="text-xs whitespace-nowrap">הספר נמצא כאן</span>}
                      </div>
                    );
                  }

                  // Fully covered by neighbors with NO book assigned to this shelf:
                  // show neighbor strips ONLY (visual, no verbose text).
                  if (coverage.isFullyCovered && !isTarget) {
                    return (
                      <div key={`vr-${vRow.visualRow}`} dir="ltr" className="relative h-[42px] w-full">
                        {coverage.segments.map((seg) =>
                          renderNeighborSeg(seg, {
                            left: `${seg.rect.leftPct}%`,
                            width: `${seg.rect.widthPct}%`,
                          })
                        )}
                      </div>
                    );
                  }

                  // Fully covered by neighbors BUT the target book is assigned here:
                  // keep target book clearly visible with full-width orange bar.
                  if (coverage.isFullyCovered && isTarget) {
                    return (
                      <div
                        key={`vr-${vRow.visualRow}`}
                        className="h-[42px] px-3.5 rounded-lg border bg-[var(--otzar-accent)] border-[var(--otzar-accent-hover)] text-white font-bold flex items-center justify-between gap-2 text-sm tabular-nums"
                      >
                        <span className="shrink-0 whitespace-nowrap">מדף {shelfNum}</span>
                        <span className="text-xs whitespace-nowrap">הספר נמצא כאן</span>
                      </div>
                    );
                  }

                  const freeGap = coverage.freeGapRect ?? { leftPct: 0, widthPct: 100 };
                  const targetLayout = resolveCompactShelfTargetLayout(freeGap.widthPct, false);
                  const isStacked = isTarget && targetLayout.mode !== "inline";
                  const useFlexFallback = isTarget && freeGap.widthPct < 26;

                  const ownShelfInner = (
                    <div
                      dir="rtl"
                      className={`h-full w-full rounded-lg border tabular-nums transition-colors ${
                        isTarget
                          ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent-hover)] text-white font-bold"
                          : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
                      } ${
                        isStacked
                          ? "flex flex-col items-center justify-center leading-tight px-1.5 py-0.5"
                          : `flex items-center ${isTarget ? "justify-between gap-2 px-3" : "justify-between px-2.5"}`
                      }`}
                    >
                      <span
                        className={`shrink-0 whitespace-nowrap ${
                          isStacked ? "text-[11px]" : freeGap.widthPct < 28 ? "text-xs" : "text-sm"
                        }`}
                      >
                        {!isTarget && freeGap.widthPct < 16 ? shelfNum : `מדף ${shelfNum}`}
                      </span>
                      {isTarget && (
                        <span
                          className={`whitespace-nowrap font-medium opacity-95 ${
                            targetLayout.mode === "stacked-tight"
                              ? "text-[9px]"
                              : targetLayout.mode === "stacked-medium"
                              ? "text-[10px]"
                              : "text-xs"
                          }`}
                        >
                          {targetLayout.targetLabel}
                        </span>
                      )}
                    </div>
                  );

                  if (useFlexFallback) {
                    const leftSegs = coverage.segments.filter((s) => s.rect.leftPct < freeGap.leftPct);
                    const rightSegs = coverage.segments.filter((s) => s.rect.leftPct >= freeGap.leftPct);
                    return (
                      <div key={`vr-${vRow.visualRow}`} dir="ltr" className="h-[42px] w-full flex items-stretch gap-1">
                        {leftSegs.map((seg) =>
                          renderNeighborSeg(seg, { flexGrow: seg.rect.widthPct, flexBasis: 0 }, true)
                        )}
                        <div className="shrink-0 min-w-[58px] h-full">{ownShelfInner}</div>
                        {rightSegs.map((seg) =>
                          renderNeighborSeg(seg, { flexGrow: seg.rect.widthPct, flexBasis: 0 }, true)
                        )}
                      </div>
                    );
                  }

                  return (
                    <div key={`vr-${vRow.visualRow}`} dir="ltr" className="relative h-[42px] w-full">
                      {coverage.segments.map((seg) =>
                        renderNeighborSeg(seg, {
                          left: `${seg.rect.leftPct}%`,
                          width: `${seg.rect.widthPct}%`,
                        })
                      )}
                      <div
                        className="absolute inset-y-0 px-[1px] z-[5]"
                        style={{
                          left: `${freeGap.leftPct}%`,
                          width: `${freeGap.widthPct}%`,
                        }}
                      >
                        {ownShelfInner}
                      </div>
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
