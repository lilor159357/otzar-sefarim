import React from "react";
import {
  buildOverflowWallColumns,
  computeOverflowShelfGeometry,
  formatOverflowShelfSummary,
  type OverflowShelfConfig,
} from "../../../../shared/torah/overflowShelfGeometry.ts";

interface OverflowShelfWallDiagramProps {
  primaryCode: string;
  primaryWidthCm?: number | null;
  primaryShelvesCount: number;
  neighborCode: string;
  neighborWidthCm?: number | null;
  neighborShelvesCount: number;
  shelfNumber: number;
  overflow: OverflowShelfConfig;
  compact?: boolean;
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
}) => {
  const geom = computeOverflowShelfGeometry({
    primaryWidthCm,
    neighborWidthCm,
    overflowSide: overflow.overflow_side,
    shelfWidthCm: overflow.overflow_width_cm,
    offsetFromPrimaryOuterCm: overflow.overflow_offset_cm,
  });

  const cols = buildOverflowWallColumns({
    primaryCode,
    primaryShelvesCount,
    neighborCode,
    neighborShelvesCount,
    overflowShelfNumber: shelfNumber,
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

  const shelfTitle = overflow.shelf_display_label
    ? `מדף ${shelfNumber} (${overflow.shelf_display_label})`
    : `מדף ${shelfNumber}`;

  // Shared fixed row sizing ensures row-for-row top alignment between both cabinets
  const rowHeightPx = compact ? 22 : 26;
  const rowGapPx = 4;
  const headerHeightPx = compact ? 18 : 22;
  const columnPaddingPx = compact ? 12 : 16; // top + bottom padding + borders
  const headerToListGapPx = 6;
  const bodyHeightPx =
    headerHeightPx +
    headerToListGapPx +
    cols.maxRows * rowHeightPx +
    Math.max(0, cols.maxRows - 1) * rowGapPx +
    columnPaddingPx;

  return (
    <div
      className={`rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] ${
        compact ? "p-2.5 space-y-2" : "p-3.5 space-y-3"
      }`}
    >
      {/* Top summary line with generous wrapping */}
      <div
        className={`${
          compact ? "text-[10px]" : "text-[11px]"
        } font-medium text-[var(--otzar-text-muted)] text-center leading-relaxed tabular-nums px-1`}
      >
        {formatOverflowShelfSummary(geom, primaryCode, neighborCode)}
      </div>

      {/* Physical left-to-right frontal wall coordinate frame */}
      <div dir="ltr" className="relative w-full space-y-1.5">
        {/* Clean unclipped label above the proportional overlapping shelf bar */}
        <div dir="rtl" className="flex items-center justify-center px-1">
          <span
            className={`inline-flex items-center gap-1 rounded-md bg-[var(--otzar-accent)] text-white font-bold shadow-xs whitespace-nowrap tabular-nums ${
              compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-[11px]"
            }`}
          >
            {shelfTitle} · {geom.shelfWidthCm} ס״מ
          </span>
        </div>

        {/* Proportional Top Overlapping Shelf Bar (rendered ONCE) */}
        <div className={`relative w-full ${compact ? "h-4" : "h-5"}`}>
          <div
            className="absolute inset-y-0 rounded-md border-2 border-[var(--otzar-accent-hover)] overflow-hidden bg-amber-100/70 dark:bg-amber-950/40"
            style={{
              left: `${geom.shelfRect.leftPct}%`,
              width: `${geom.shelfRect.widthPct}%`,
            }}
            title={`${shelfTitle} · ${geom.shelfWidthCm} ס״מ`}
          >
            {primarySegInShelf && (
              <div
                className="absolute inset-y-0 bg-[var(--otzar-accent)]"
                style={{
                  left: `${primarySegInShelf.leftPct}%`,
                  width: `${primarySegInShelf.widthPct}%`,
                }}
              />
            )}
            {neighborSegInShelf && (
              <div
                className="absolute inset-y-0 bg-orange-200/85 dark:bg-orange-400/35 border-l border-dashed border-orange-600"
                style={{
                  left: `${neighborSegInShelf.leftPct}%`,
                  width: `${neighborSegInShelf.widthPct}%`,
                }}
              />
            )}
          </div>
        </div>

        {/* Two Cabinets Below at Proportional Real Widths, Top-Aligned (items-start) */}
        <div className="relative w-full" style={{ height: `${bodyHeightPx}px` }}>
          {/* Primary Cabinet Column (overflow shelf excluded from body) */}
          <div
            dir="rtl"
            className="absolute top-0 bottom-0 rounded-lg border-2 border-[var(--otzar-accent)]/80 bg-[var(--otzar-bg)] p-1.5 flex flex-col justify-start"
            style={{
              left: `${geom.primaryRect.leftPct}%`,
              width: `${geom.primaryRect.widthPct}%`,
            }}
          >
            <div
              className={`${
                compact ? "text-[10px]" : "text-[11px]"
              } font-bold text-[var(--otzar-accent)] text-center truncate shrink-0`}
              style={{ height: `${headerHeightPx}px`, lineHeight: `${headerHeightPx}px` }}
            >
              {cols.primaryHeader}
            </div>
            <div
              className="flex-1 flex flex-col justify-start min-h-0"
              style={{ marginTop: `${headerToListGapPx}px`, gap: `${rowGapPx}px` }}
            >
              {cols.primaryShelfNumbers.map((n) => (
                <div
                  key={n}
                  className={`shrink-0 rounded border px-1.5 flex items-center justify-center ${
                    compact ? "text-[9px]" : "text-[10px]"
                  } bg-[var(--otzar-surface-alt)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] tabular-nums`}
                  style={{ height: `${rowHeightPx}px` }}
                >
                  מדף {n}
                </div>
              ))}
              {cols.primaryHasEmptySpace && (
                <div className="flex-1 min-h-[16px] rounded border border-dashed border-[var(--otzar-border-muted)]/70 bg-[var(--otzar-surface-alt)]/35 flex items-center justify-center text-[10px] text-[var(--otzar-text-muted)]/70 px-1 text-center">
                  {cols.primaryShelfNumbers.length === 0 ? "ללא מדפים נוספים" : "ללא מדפים"}
                </div>
              )}
            </div>
          </div>

          {/* Neighbor Cabinet Column (gently dimmed, top-aligned) */}
          <div
            dir="rtl"
            className="absolute top-0 bottom-0 rounded-lg border border-dashed border-[var(--otzar-text-muted)] bg-[var(--otzar-bg)]/75 opacity-80 p-1.5 flex flex-col justify-start"
            style={{
              left: `${geom.neighborRect.leftPct}%`,
              width: `${geom.neighborRect.widthPct}%`,
            }}
          >
            <div
              className={`${
                compact ? "text-[10px]" : "text-[11px]"
              } font-semibold text-[var(--otzar-text-muted)] text-center truncate shrink-0`}
              style={{ height: `${headerHeightPx}px`, lineHeight: `${headerHeightPx}px` }}
            >
              {cols.neighborHeader}
            </div>
            <div
              className="flex-1 flex flex-col justify-start min-h-0"
              style={{ marginTop: `${headerToListGapPx}px`, gap: `${rowGapPx}px` }}
            >
              {cols.neighborShelfNumbers.map((n) => (
                <div
                  key={n}
                  className={`shrink-0 rounded border px-1.5 flex items-center justify-center ${
                    compact ? "text-[9px]" : "text-[10px]"
                  } border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] tabular-nums`}
                  style={{ height: `${rowHeightPx}px` }}
                >
                  מדף {n}
                </div>
              ))}
              {cols.neighborHasEmptySpace && (
                <div className="flex-1 min-h-[16px] rounded border border-dashed border-[var(--otzar-border-muted)]/70 bg-[var(--otzar-surface-alt)]/35 flex items-center justify-center text-[10px] text-[var(--otzar-text-muted)]/70 px-1 text-center">
                  ללא מדפים
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
