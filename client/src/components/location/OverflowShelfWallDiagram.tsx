import React from "react";
import {
  buildOverflowWallRows,
  computeOverflowShelfGeometry,
  formatOverflowShelfCaption,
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
  });

  const primarySegInShelf =
    geom.shelfPrimarySegRect && geom.shelfRect.widthPct > 0
      ? {
          leftPct:
            ((geom.shelfPrimarySegRect.leftPct - geom.shelfRect.leftPct) / geom.shelfRect.widthPct) * 100,
          widthPct: (geom.shelfPrimarySegRect.widthPct / geom.shelfRect.widthPct) * 100,
        }
      : null;

  const neighborSegInShelf =
    geom.shelfNeighborSegRect && geom.shelfRect.widthPct > 0
      ? {
          leftPct:
            ((geom.shelfNeighborSegRect.leftPct - geom.shelfRect.leftPct) / geom.shelfRect.widthPct) * 100,
          widthPct: (geom.shelfNeighborSegRect.widthPct / geom.shelfRect.widthPct) * 100,
        }
      : null;

  const isRightSide = overflow.overflow_side === "right";
  const boundaryLeftPct = isRightSide ? geom.neighborRect.leftPct : geom.primaryRect.leftPct;

  const rowHeightPx = compact ? 34 : 40;
  const rowGapPx = compact ? 6 : 8;
  const rowStepPx = rowHeightPx + rowGapPx;
  const rowsContainerHeightPx =
    layout.maxRows * rowHeightPx + Math.max(0, layout.maxRows - 1) * rowGapPx;

  const primaryLabelOnSolid =
    primarySegInShelf != null && primarySegInShelf.widthPct >= 55;
  const neighborLabelOnSoft =
    !primaryLabelOnSolid && neighborSegInShelf != null && neighborSegInShelf.widthPct >= 55;

  const targetText = compact ? "כאן" : "הספר נמצא כאן";
  const primarySegTotalWidthPct = geom.shelfPrimarySegRect?.widthPct ?? 0;
  const isNarrowPrimarySeg = !compact && primarySegTotalWidthPct > 0 && primarySegTotalWidthPct < 38;

  const shelfTooltip = [
    overflow.shelf_display_label
      ? `מדף ${shelfNumber} (${overflow.shelf_display_label})`
      : `מדף ${shelfNumber}`,
    formatOverflowShelfCaption(geom, primaryCode, neighborCode),
  ].join(" · ");

  const captionLine = [
    overflow.shelf_display_label || null,
    formatOverflowShelfCaption(geom, primaryCode, neighborCode),
  ]
    .filter(Boolean)
    .join(" · ");

  const renderShelfInnerText = (toneClass: string) => (
    <div
      dir="rtl"
      className={`h-full w-full flex items-center justify-between gap-1.5 tabular-nums ${
        compact ? "px-2" : isNarrowPrimarySeg ? "px-2.5" : "px-3.5"
      } ${toneClass}`}
    >
      <span
        className={`${
          compact ? "text-[11px]" : isNarrowPrimarySeg ? "text-xs" : "text-sm"
        } font-bold shrink-0 whitespace-nowrap`}
      >
        מדף {shelfNumber}
      </span>
      {showTargetBadge && (
        <span
          className={`${
            compact ? "text-[10px]" : isNarrowPrimarySeg ? "text-[11px]" : "text-xs"
          } font-medium opacity-95 truncate`}
        >
          {targetText}
        </span>
      )}
    </div>
  );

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
              return (
                <React.Fragment key={`row-${row.shelfNumber}`}>
                  {/* Overlapping shelf card rendered ONCE at true shelfRect width & position */}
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
                      className="h-full w-full relative rounded-xl border border-[var(--otzar-accent-hover)] overflow-hidden bg-orange-100/80 dark:bg-orange-400/25 shadow-xs"
                      title={shelfTooltip}
                    >
                      {primarySegInShelf && (
                        <div
                          className="absolute inset-y-0 bg-[var(--otzar-accent)]"
                          style={{
                            left: `${primarySegInShelf.leftPct}%`,
                            width: `${primarySegInShelf.widthPct}%`,
                          }}
                        >
                          {primaryLabelOnSolid && renderShelfInnerText("text-white")}
                        </div>
                      )}
                      {neighborSegInShelf && (
                        <div
                          className={`absolute inset-y-0 bg-orange-200/80 dark:bg-orange-400/35 ${
                            isRightSide
                              ? "border-l border-[var(--otzar-accent-hover)]/35"
                              : "border-r border-[var(--otzar-accent-hover)]/35"
                          }`}
                          style={{
                            left: `${neighborSegInShelf.leftPct}%`,
                            width: `${neighborSegInShelf.widthPct}%`,
                          }}
                        >
                          {neighborLabelOnSoft &&
                            renderShelfInnerText("text-orange-950 dark:text-orange-50")}
                        </div>
                      )}
                      {!primaryLabelOnSolid && !neighborLabelOnSoft && (
                        <div className="absolute inset-0">
                          {renderShelfInnerText("text-orange-950 dark:text-orange-50")}
                        </div>
                      )}
                    </div>
                  </div>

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
                          title={`מדף ${row.shelfNumber} בארון ${neighborCode} (${row.neighborRemainderCm} ס״מ פנויים)`}
                        >
                          <span className="truncate">מדף {row.shelfNumber}</span>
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
                      <span className="truncate">מדף {row.shelfNumber}</span>
                    </div>
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Calm subtle technical measurement caption below the diagram */}
      <div
        className={`${
          compact ? "text-[10px]" : "text-[11px]"
        } text-[var(--otzar-text-muted)] text-center leading-relaxed tabular-nums px-1`}
      >
        {captionLine}
      </div>
    </div>
  );
};
