import React from "react";
import {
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

  const pCount = Math.max(1, Math.min(20, primaryShelvesCount || 5));
  const nCount = Math.max(1, Math.min(20, neighborShelvesCount || 5));
  const primaryShelves = Array.from({ length: pCount }, (_, i) => pCount - i);
  const neighborShelves = Array.from({ length: nCount }, (_, i) => nCount - i);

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

  return (
    <div className={`rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] ${compact ? "p-2.5 space-y-2" : "p-3 space-y-2.5"}`}>
      <div className="text-[11px] font-medium text-[var(--otzar-text-muted)] text-center tabular-nums">
        {formatOverflowShelfSummary(geom, primaryCode, neighborCode)}
      </div>

      {/* Physical left-to-right frontal wall coordinate frame */}
      <div dir="ltr" className="relative w-full space-y-1.5">
        {/* Top Overlapping Shelf Bar */}
        <div className={`relative w-full ${compact ? "h-9" : "h-10"}`}>
          <div
            className="absolute inset-y-0 rounded-lg border-2 border-[var(--otzar-accent-hover)] overflow-hidden bg-amber-100/70 dark:bg-amber-950/40"
            style={{
              left: `${geom.shelfRect.leftPct}%`,
              width: `${geom.shelfRect.widthPct}%`,
            }}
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
                className="absolute inset-y-0 bg-orange-200/80 dark:bg-orange-400/30 border-l border-dashed border-orange-600"
                style={{
                  left: `${neighborSegInShelf.leftPct}%`,
                  width: `${neighborSegInShelf.widthPct}%`,
                }}
              />
            )}
            <div
              dir="rtl"
              className="relative z-10 h-full w-full px-1.5 flex items-center justify-center text-[11px] font-bold text-white drop-shadow-sm whitespace-nowrap overflow-hidden"
            >
              <span className="truncate bg-black/25 px-1.5 py-0.5 rounded">
                {shelfTitle} · {geom.shelfWidthCm} ס״מ
              </span>
            </div>
          </div>
        </div>

        {/* Two Cabinets Below at Proportional Real Widths */}
        <div className="relative w-full flex items-stretch" style={{ minHeight: compact ? "118px" : "150px" }}>
          <div className="relative w-full">
            {/* Primary Cabinet Column */}
            <div
              dir="rtl"
              className="absolute top-0 bottom-0 rounded-lg border-2 border-[var(--otzar-accent)]/80 bg-[var(--otzar-bg)] p-1.5 flex flex-col gap-1"
              style={{
                left: `${geom.primaryRect.leftPct}%`,
                width: `${geom.primaryRect.widthPct}%`,
              }}
            >
              <div className="text-[11px] font-bold text-[var(--otzar-accent)] text-center truncate">
                ארון {primaryCode}
              </div>
              <div className="flex-1 flex flex-col justify-between gap-0.5">
                {primaryShelves.map((n) => (
                  <div
                    key={n}
                    className={`rounded border px-1.5 py-0.5 text-[10px] text-center tabular-nums ${
                      n === shelfNumber
                        ? "bg-[var(--otzar-accent)]/15 border-[var(--otzar-accent)] text-[var(--otzar-accent)] font-bold"
                        : "bg-[var(--otzar-surface-alt)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
                    }`}
                  >
                    מדף {n}
                  </div>
                ))}
              </div>
            </div>

            {/* Neighbor Cabinet Column (gently dimmed) */}
            <div
              dir="rtl"
              className="absolute top-0 bottom-0 rounded-lg border border-dashed border-[var(--otzar-text-muted)] bg-[var(--otzar-bg)]/70 opacity-75 p-1.5 flex flex-col gap-1"
              style={{
                left: `${geom.neighborRect.leftPct}%`,
                width: `${geom.neighborRect.widthPct}%`,
              }}
            >
              <div className="text-[11px] font-semibold text-[var(--otzar-text-muted)] text-center truncate">
                ארון {neighborCode}
              </div>
              <div className="flex-1 flex flex-col justify-between gap-0.5">
                {neighborShelves.map((n) => (
                  <div
                    key={n}
                    className="rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-1.5 py-0.5 text-[10px] text-center text-[var(--otzar-text-muted)] tabular-nums"
                  >
                    מדף {n}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
