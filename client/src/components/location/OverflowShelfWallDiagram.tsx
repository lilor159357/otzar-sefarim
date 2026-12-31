import React from "react";
import {
  buildOverflowWallRows,
  computeOverflowShelfGeometry,
  formatOverflowShelfCaption,
  mapIncomingOverlapRectToWallPct,
  mapNeighborIncomingOverlapRectToWallPct,
  resolveCompactShelfTargetLayout,
  type IncomingShelfOverlap,
  type OverflowShelfConfig,
} from "../../../../shared/torah/overflowShelfGeometry.ts";

interface OverflowShelfWallDiagramProps {
  primaryCode: string;
  primaryWidthCm?: number | null;
  primaryShelvesCount?: number | null;
  neighborCode: string;
  neighborWidthCm?: number | null;
  neighborShelvesCount?: number | null;
  shelfNumber: number;
  overflow: OverflowShelfConfig;
  compact?: boolean;
  /** Shows "הספר נמצא כאן" inside the orange shelf card (true in location modals, false in editor preview). */
  showTargetBadge?: boolean;
  /** Shows technical cm breakdown below the diagram (enabled in admin map editor preview only). */
  showDimensionsCaption?: boolean;
  /** Optional incoming overlaps from other cabinets intruding into the primary cabinet on this shelf. */
  incomingOverlaps?: readonly IncomingShelfOverlap[];
  /** Source cabinet sync_ids whose incoming shelf collides with this outgoing shelf (editor preview). */
  collidingSourceSyncIds?: readonly string[];
  /** When true, the neighbor cabinet lacks an independent top shelf and shifts its shelves 1..N down onto rows 2..N+1. */
  neighborShiftDown?: boolean;
  /** Other neighbor incoming overlaps (excluding primary) rendered on row 1 inside the neighbor column when neighborShiftDown is true. */
  neighborTopRowIncoming?: readonly IncomingShelfOverlap[];
}

export const OverflowShelfWallDiagram: React.FC<OverflowShelfWallDiagramProps> = ({
  primaryCode,
  primaryWidthCm,
  primaryShelvesCount,
  neighborCode,
  neighborWidthCm,
  neighborShelvesCount,
  shelfNumber,
  overflow,
  compact = false,
  showTargetBadge = true,
  showDimensionsCaption = false,
  incomingOverlaps = [],
  collidingSourceSyncIds = [],
  neighborShiftDown = false,
  neighborTopRowIncoming = [],
}) => {
  const geom = computeOverflowShelfGeometry({
    primaryWidthCm,
    neighborWidthCm,
    overflowSide: overflow.overflow_side,
    shelfWidthCm: overflow.overflow_width_cm,
    offsetFromPrimaryOuterCm: overflow.overflow_offset_cm,
  });

  const layout = buildOverflowWallRows({
    primaryCode,
    primaryShelvesCount,
    neighborCode,
    neighborShelvesCount,
    overflowShelfNumber: shelfNumber,
    geometry: geom,
    neighborShiftDown,
  });

  const isRightSide = overflow.overflow_side === "right";
  const boundaryLeftPct = isRightSide ? geom.neighborRect.leftPct : geom.primaryRect.leftPct;

  const rowHeightPx = compact ? 38 : 42;
  const rowGapPx = compact ? 6 : 8;
  const rowStepPx = rowHeightPx + rowGapPx;
  const rowsContainerHeightPx =
    layout.maxRows * rowHeightPx + Math.max(0, layout.maxRows - 1) * rowGapPx;

  const targetLayout = resolveCompactShelfTargetLayout(geom.shelfRect.widthPct, compact);
  const isStackedTarget = showTargetBadge && targetLayout.mode !== "inline";
  const isNarrowShelf = !compact && geom.shelfRect.widthPct < 38;

  const baseShelfLabel = overflow.shelf_display_label
    ? `מדף ${shelfNumber} (${overflow.shelf_display_label})`
    : `מדף ${shelfNumber}`;

  const shelfTooltip = showDimensionsCaption
    ? `${baseShelfLabel} · ${formatOverflowShelfCaption(geom, primaryCode, neighborCode)}`
    : baseShelfLabel;

  const captionLine = showDimensionsCaption
    ? [
        overflow.shelf_display_label || null,
        formatOverflowShelfCaption(geom, primaryCode, neighborCode),
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <div
      className={`rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] flex flex-col justify-center ${
        compact ? "p-2.5 gap-2" : "flex-1 p-3.5 gap-3"
      }`}
    >
      {/* Physical left-to-right frontal wall coordinate frame */}
      <div dir="ltr" className={`relative w-full ${compact ? "space-y-1.5" : "space-y-2"}`}>
        {/* Subtle Cabinet Headers Row (no enclosing column borders) */}
        <div className={`relative w-full ${compact ? "h-4" : "h-5"}`}>
          <div
            dir="rtl"
            className="absolute inset-y-0 flex items-center justify-center"
            style={{
              left: `${geom.primaryRect.leftPct}%`,
              width: `${geom.primaryRect.widthPct}%`,
              paddingLeft: isRightSide ? "0px" : "4px",
              paddingRight: isRightSide ? "4px" : "0px",
            }}
          >
            <span
              className={`${
                compact ? "text-[11px]" : "text-xs"
              } font-bold text-[var(--otzar-text)] truncate`}
            >
              {layout.primaryHeader}
            </span>
          </div>
          <div
            dir="rtl"
            className="absolute inset-y-0 flex items-center justify-center"
            style={{
              left: `${geom.neighborRect.leftPct}%`,
              width: `${geom.neighborRect.widthPct}%`,
              paddingLeft: isRightSide ? "4px" : "0px",
              paddingRight: isRightSide ? "0px" : "4px",
            }}
          >
            <span
              className={`${
                compact ? "text-[11px]" : "text-xs"
              } font-medium text-[var(--otzar-text-muted)] truncate`}
            >
              {layout.neighborHeader}
            </span>
          </div>
        </div>

        {/* Row-by-row aligned shelves (Shelf 1 aligned with Shelf 1, ..., N with N) */}
        <div className="relative w-full" style={{ height: `${rowsContainerHeightPx}px` }}>
          {/* Quiet hairline marking the cabinet boundary behind the shelves */}
          <div
            aria-hidden="true"
            className="absolute top-0 bottom-0 w-px bg-[var(--otzar-border-muted)]/75 pointer-events-none"
            style={{ left: `${boundaryLeftPct}%` }}
          />

          {/* Quiet empty space below the shorter cabinet (no heavy dashed borders) */}
          {layout.primaryEmptyFromRow != null && (
            <div
              aria-hidden="true"
              className="absolute pointer-events-none"
              style={{
                left: `${geom.primaryRect.leftPct}%`,
                width: `${geom.primaryRect.widthPct}%`,
                top: `${(layout.primaryEmptyFromRow - 1) * rowStepPx}px`,
                bottom: 0,
                paddingLeft: isRightSide ? "0px" : "4px",
                paddingRight: isRightSide ? "4px" : "0px",
              }}
            >
              <div
                dir="rtl"
                className="h-full w-full rounded-xl bg-[var(--otzar-border-muted)]/20 dark:bg-slate-800/35 flex items-center justify-center text-[10px] text-[var(--otzar-text-muted)]/55 px-1 text-center"
              >
                ללא מדפים
              </div>
            </div>
          )}

          {layout.neighborEmptyFromRow != null && (
            <div
              aria-hidden="true"
              className="absolute pointer-events-none"
              style={{
                left: `${geom.neighborRect.leftPct}%`,
                width: `${geom.neighborRect.widthPct}%`,
                top: `${(layout.neighborEmptyFromRow - 1) * rowStepPx}px`,
                bottom: 0,
                paddingLeft: isRightSide ? "4px" : "0px",
                paddingRight: isRightSide ? "0px" : "4px",
              }}
            >
              <div
                dir="rtl"
                className="h-full w-full rounded-xl bg-[var(--otzar-border-muted)]/20 dark:bg-slate-800/35 flex items-center justify-center text-[10px] text-[var(--otzar-text-muted)]/55 px-1 text-center"
              >
                ללא מדפים
              </div>
            </div>
          )}

          {/* Individual aligned rows */}
          {layout.rows.map((row, idx) => {
            const topPx = idx * rowStepPx;

            if (row.isOverflowRow) {
              const visibleIncoming = incomingOverlaps.filter((inc) => inc.intrusionCm > 0);
              return (
                <React.Fragment key={`row-${row.shelfNumber}`}>
                  {/* Incoming neighbor shelf edge(s) occupying the opposite side of the primary cabinet */}
                  {visibleIncoming.map((inc) => {
                    const incRect = mapIncomingOverlapRectToWallPct(inc, geom);
                    if (incRect.widthPct <= 0) return null;
                    const isColliding = collidingSourceSyncIds.includes(inc.sourceCabinetSyncId);
                    const incTitle = showDimensionsCaption
                      ? `מדף ${inc.sourceShelfNumber} מארון ${inc.sourceCabinetCode} (${inc.intrusionCm} ס״מ חדירה)`
                      : `מדף ${inc.sourceShelfNumber} מארון ${inc.sourceCabinetCode}`;
                    const showShortCode = incRect.widthPct >= 10;
                    const showFullLabel = incRect.widthPct >= 20;
                    return (
                      <div
                        key={`inc-${inc.sourceCabinetSyncId}-${inc.sourceShelfNumber}`}
                        className={isColliding ? "absolute z-20 pointer-events-auto" : "absolute z-[5]"}
                        style={{
                          left: `${incRect.leftPct}%`,
                          width: `${incRect.widthPct}%`,
                          top: `${topPx}px`,
                          height: `${rowHeightPx}px`,
                          paddingLeft: !isColliding && inc.occupiedSideOnPrimary === "right" ? "3px" : "0px",
                          paddingRight: !isColliding && inc.occupiedSideOnPrimary === "left" ? "3px" : "0px",
                        }}
                      >
                        <div
                          dir="rtl"
                          className={
                            isColliding
                              ? "h-full w-full rounded-xl border border-dashed border-red-500 bg-red-500/20 text-red-800 dark:text-red-200 flex items-center justify-center px-1 text-[10px] font-semibold"
                              : `h-full w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-200/85 dark:bg-slate-700/70 text-slate-600 dark:text-slate-200 flex items-center justify-center ${
                                  compact ? "px-1 text-[10px]" : "px-1.5 text-[11px]"
                                } font-medium`
                          }
                          title={incTitle}
                        >
                          {showFullLabel ? (
                            <span className="truncate">ארון {inc.sourceCabinetCode}</span>
                          ) : showShortCode ? (
                            <span className="truncate">{inc.sourceCabinetCode}</span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}

                  {/* Solid unified orange shelf card spanning exact shelfRect (including neighbor overhang) */}
                  <div
                    className="absolute z-10"
                    style={{
                      left: `${geom.shelfRect.leftPct}%`,
                      width: `${geom.shelfRect.widthPct}%`,
                      top: `${topPx}px`,
                      height: `${rowHeightPx}px`,
                    }}
                  >
                    <div
                      dir="rtl"
                      className={`h-full w-full rounded-xl border border-[var(--otzar-accent-hover)] bg-[var(--otzar-accent)] text-white tabular-nums shadow-xs ${
                        isStackedTarget
                          ? "flex flex-col items-center justify-center leading-tight px-1.5 py-0.5"
                          : `flex items-center justify-between gap-1.5 ${
                              compact ? "px-2" : isNarrowShelf ? "px-2.5" : "px-3.5"
                            }`
                      }`}
                      title={shelfTooltip}
                    >
                      <span
                        className={`${
                          isStackedTarget
                            ? compact
                              ? "text-[10.5px]"
                              : "text-xs"
                            : compact
                            ? "text-[11px]"
                            : isNarrowShelf
                            ? "text-xs"
                            : "text-sm"
                        } font-bold shrink-0 whitespace-nowrap`}
                      >
                        מדף {shelfNumber}
                      </span>
                      {showTargetBadge && (
                        <span
                          className={`${
                            isStackedTarget
                              ? compact
                                ? "text-[9px]"
                                : "text-[10px]"
                              : compact
                              ? "text-[10px]"
                              : isNarrowShelf
                              ? "text-[11px]"
                              : "text-xs"
                          } font-medium opacity-95 whitespace-nowrap`}
                        >
                          {targetLayout.targetLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* When neighbor lacks its own top shelf, show other neighbor(s) intruding on row 1.
                      In reader view (!showDimensionsCaption), stretch cleanly to the edge of the orange shelf card
                      so wood-divider gaps do not appear. Admin editor preview keeps exact cm geometry. */}
                  {neighborShiftDown && (() => {
                    const visNeighborTop = neighborTopRowIncoming.filter((inc) => inc.intrusionCm > 0);
                    if (visNeighborTop.length === 0) return null;
                    if (!showDimensionsCaption) {
                      const shelfRightPct = geom.shelfRect.leftPct + geom.shelfRect.widthPct;
                      const nLeft = geom.neighborRect.leftPct;
                      const nRight = geom.neighborRect.leftPct + geom.neighborRect.widthPct;
                      const spanLeftPct = isRightSide ? shelfRightPct : nLeft;
                      const spanRightPct = isRightSide ? nRight : geom.shelfRect.leftPct;
                      const spanWidthPct = Math.max(0, spanRightPct - spanLeftPct);
                      if (spanWidthPct > 0.5) {
                        return (
                          <div
                            dir="ltr"
                            className="absolute z-[5] flex items-stretch gap-2"
                            style={{
                              left: `${spanLeftPct}%`,
                              width: `${spanWidthPct}%`,
                              top: `${topPx}px`,
                              height: `${rowHeightPx}px`,
                              paddingLeft: isRightSide ? "8px" : "0px",
                              paddingRight: isRightSide ? "0px" : "8px",
                            }}
                          >
                            {visNeighborTop.map((inc) => {
                              const showFull = spanWidthPct >= 20;
                              const showShort = spanWidthPct >= 10;
                              return (
                                <div
                                  key={`n-inc-${inc.sourceCabinetSyncId}-${inc.sourceShelfNumber}`}
                                  dir="rtl"
                                  style={{ flexGrow: inc.intrusionCm, flexBasis: 0 }}
                                  className={`min-w-0 h-full rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-200/85 dark:bg-slate-700/70 text-slate-600 dark:text-slate-200 flex items-center justify-center ${
                                    compact ? "px-1 text-[10px]" : "px-1.5 text-[11px]"
                                  } font-medium`}
                                  title={`מדף ${inc.sourceShelfNumber} מארון ${inc.sourceCabinetCode}`}
                                >
                                  {showFull ? (
                                    <span className="whitespace-nowrap truncate">ארון {inc.sourceCabinetCode}</span>
                                  ) : showShort ? (
                                    <span className="whitespace-nowrap truncate">{inc.sourceCabinetCode}</span>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        );
                      }
                    }
                    return visNeighborTop.map((inc) => {
                      const nIncRect = mapNeighborIncomingOverlapRectToWallPct(inc, geom);
                      if (nIncRect.widthPct <= 0) return null;
                      const incTitle = showDimensionsCaption
                        ? `מדף ${inc.sourceShelfNumber} מארון ${inc.sourceCabinetCode} (${inc.intrusionCm} ס״מ חדירה)`
                        : `מדף ${inc.sourceShelfNumber} מארון ${inc.sourceCabinetCode}`;
                      const showFull = nIncRect.widthPct >= 20;
                      const showShort = nIncRect.widthPct >= 10;
                      return (
                        <div
                          key={`n-inc-${inc.sourceCabinetSyncId}-${inc.sourceShelfNumber}`}
                          className="absolute z-[5]"
                          style={{
                            left: `${nIncRect.leftPct}%`,
                            width: `${nIncRect.widthPct}%`,
                            top: `${topPx}px`,
                            height: `${rowHeightPx}px`,
                            paddingLeft: inc.occupiedSideOnPrimary === "right" ? "3px" : "0px",
                            paddingRight: inc.occupiedSideOnPrimary === "left" ? "3px" : "0px",
                          }}
                        >
                          <div
                            dir="rtl"
                            className={`h-full w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-200/85 dark:bg-slate-700/70 text-slate-600 dark:text-slate-200 flex items-center justify-center ${
                              compact ? "px-1 text-[10px]" : "px-1.5 text-[11px]"
                            } font-medium`}
                            title={incTitle}
                          >
                            {showFull ? (
                              <span className="truncate">ארון {inc.sourceCabinetCode}</span>
                            ) : showShort ? (
                              <span className="truncate">{inc.sourceCabinetCode}</span>
                            ) : null}
                          </div>
                        </div>
                      );
                    });
                  })()}

                  {/* Remaining uncovered segment of neighbor's shelf on the SAME row */}
                  {row.neighborHasShelf &&
                    row.neighborRemainderRect &&
                    row.neighborRemainderCm > 0 && (
                      <div
                        className="absolute"
                        style={{
                          left: `${row.neighborRemainderRect.leftPct}%`,
                          width: `${row.neighborRemainderRect.widthPct}%`,
                          top: `${topPx}px`,
                          height: `${rowHeightPx}px`,
                          paddingLeft: row.neighborRemainderSide === "right" ? "6px" : "0px",
                          paddingRight: row.neighborRemainderSide === "left" ? "6px" : "0px",
                        }}
                      >
                        <div
                          dir="rtl"
                          className={`h-full w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/80 text-[var(--otzar-text-muted)]/85 flex items-center justify-center tabular-nums ${
                            compact ? "px-1.5 text-[11px]" : "px-3 text-sm"
                          }`}
                          title={
                            showDimensionsCaption
                              ? `מדף ${row.shelfNumber} בארון ${neighborCode} (${row.neighborRemainderCm} ס״מ פנויים)`
                              : `מדף ${row.shelfNumber} בארון ${neighborCode}`
                          }
                        >
                          <span className="shrink-0 whitespace-nowrap">
                            {row.neighborRemainderRect.widthPct < 14
                              ? row.shelfNumber
                              : `מדף ${row.shelfNumber}`}
                          </span>
                        </div>
                      </div>
                    )}
                </React.Fragment>
              );
            }

            return (
              <React.Fragment key={`row-${row.shelfNumber}`}>
                {row.primaryHasShelf && (
                  <div
                    className="absolute"
                    style={{
                      left: `${geom.primaryRect.leftPct}%`,
                      width: `${geom.primaryRect.widthPct}%`,
                      top: `${topPx}px`,
                      height: `${rowHeightPx}px`,
                      paddingLeft: isRightSide ? "0px" : "4px",
                      paddingRight: isRightSide ? "4px" : "0px",
                    }}
                  >
                    <div
                      dir="rtl"
                      className={`h-full w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] flex items-center justify-between tabular-nums ${
                        compact ? "px-2 text-[11px]" : "px-3.5 text-sm"
                      }`}
                    >
                      <span className="truncate">מדף {row.shelfNumber}</span>
                    </div>
                  </div>
                )}

                {row.neighborHasShelf && (
                  <div
                    className="absolute"
                    style={{
                      left: `${geom.neighborRect.leftPct}%`,
                      width: `${geom.neighborRect.widthPct}%`,
                      top: `${topPx}px`,
                      height: `${rowHeightPx}px`,
                      paddingLeft: isRightSide ? "4px" : "0px",
                      paddingRight: isRightSide ? "0px" : "4px",
                    }}
                  >
                    <div
                      dir="rtl"
                      className={`h-full w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/75 text-[var(--otzar-text-muted)]/80 flex items-center justify-between tabular-nums ${
                        compact ? "px-2 text-[11px]" : "px-3.5 text-sm"
                      }`}
                    >
                      <span className="whitespace-nowrap truncate">
                        מדף {row.neighborShelfLabelNumber ?? row.shelfNumber}
                      </span>
                    </div>
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Technical measurement caption shown in admin map editor preview only */}
      {showDimensionsCaption && captionLine && (
        <div
          className={`${
            compact ? "text-[10px]" : "text-[11px]"
          } text-[var(--otzar-text-muted)] text-center leading-relaxed tabular-nums px-1`}
        >
          {captionLine}
        </div>
      )}
    </div>
  );
};
