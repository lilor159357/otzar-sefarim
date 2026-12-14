import React, { useCallback, useEffect, useRef, useState } from "react";
import { Hand, MousePointer, ZoomIn, ZoomOut } from "lucide-react";
import { useCtrlWheelZoom } from "../../lib/ctrlWheelZoom.ts";
import type { FourCornersNormalized } from "../../../../shared/torah/perspectiveWarp.ts";
import {
  getActiveDividerPlacementZone,
  type ClosedSpineMeasurement,
  type ShelfRowDirection,
  type StandingSpineBookRef,
} from "../../../../shared/torah/shelfSpineDividers.ts";

export type CalibrationMarkerTool =
  | "spine_dividers"
  | "walls"
  | "standing"
  | "caliper"
  | "lying_stack"
  | "perspective";

type DragTarget =
  | { kind: "wallLeft" }
  | { kind: "wallRight" }
  | { kind: "rowStart" }
  | { kind: "rowEnd" }
  | { kind: "anchorLeft" }
  | { kind: "anchorRight" }
  | { kind: "lyingY1" }
  | { kind: "lyingY2" }
  | { kind: "divider"; index: number }
  | { kind: "corner"; index: 0 | 1 | 2 | 3 }
  | null;

interface CalibrationCanvasViewportProps {
  imageUrl: string;
  activeTool: CalibrationMarkerTool;
  direction: ShelfRowDirection;
  wallLeftPct: number;
  wallRightPct: number;
  rowStartPct: number;
  rowEndPct: number;
  anchorLeftPct: number;
  anchorRightPct: number;
  caliperAnchorMm: number;
  lyingTopY1Pct: number;
  lyingTopY2Pct: number;
  showLyingOverlay: boolean;
  dividersPct: ReadonlyArray<number>;
  orderedStandingBooks: ReadonlyArray<StandingSpineBookRef>;
  closedMeasurements: ReadonlyArray<ClosedSpineMeasurement>;
  perspectiveCorners: FourCornersNormalized;
  perspectiveApplied: boolean;
  onImageDisplayError: () => void;
  onCanvasToolClick: (xPct: number, yPct: number) => void;
  onDragWall: (which: "wallLeft" | "wallRight", xPct: number) => void;
  onDragRowBound: (which: "rowStart" | "rowEnd", xPct: number) => void;
  onDragAnchor: (which: "anchorLeft" | "anchorRight", xPct: number) => void;
  onDragLyingY: (which: "lyingY1" | "lyingY2", yPct: number) => void;
  onDragDivider: (index: number, xPct: number) => void;
  onDragPerspectiveCorner: (index: 0 | 1 | 2 | 3, xPct: number, yPct: number) => void;
}

const ZOOM_PRESETS = [100, 150, 250, 400] as const;
const CORNER_LABELS = ["שמאל-עליון", "ימין-עליון", "ימין-תחתון", "שמאל-תחתון"] as const;

export const CalibrationCanvasViewport: React.FC<CalibrationCanvasViewportProps> = ({
  imageUrl,
  activeTool,
  direction,
  wallLeftPct,
  wallRightPct,
  rowStartPct,
  rowEndPct,
  anchorLeftPct,
  anchorRightPct,
  caliperAnchorMm,
  lyingTopY1Pct,
  lyingTopY2Pct,
  showLyingOverlay,
  dividersPct,
  orderedStandingBooks,
  closedMeasurements,
  perspectiveCorners,
  perspectiveApplied,
  onImageDisplayError,
  onCanvasToolClick,
  onDragWall,
  onDragRowBound,
  onDragAnchor,
  onDragLyingY,
  onDragDivider,
  onDragPerspectiveCorner,
}) => {
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [panMode, setPanMode] = useState<boolean>(false);
  const [hoveredDividerIdx, setHoveredDividerIdx] = useState<number | null>(null);
  const [draggingDividerIdx, setDraggingDividerIdx] = useState<number | null>(null);

  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const innerCanvasRef = useRef<HTMLDivElement | null>(null);
  const dragTargetRef = useRef<DragTarget>(null);
  const panDragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, startScrollLeft: 0, startScrollTop: 0, moved: false });
  const suppressNextClickRef = useRef(false);

  const measurementByIndex = React.useMemo(() => {
    const map = new Map<number, ClosedSpineMeasurement>();
    for (const m of closedMeasurements) map.set(m.index, m);
    return map;
  }, [closedMeasurements]);

  const activeZone = React.useMemo(() => {
    if (activeTool !== "spine_dividers" || orderedStandingBooks.length < 2) return null;
    if (dividersPct.length >= orderedStandingBooks.length - 1) return null;
    return getActiveDividerPlacementZone({
      rowStartPct,
      rowEndPct,
      direction,
      dividersPct,
    });
  }, [activeTool, orderedStandingBooks.length, dividersPct, rowStartPct, rowEndPct, direction]);

  const getNormalizedCoords = useCallback((clientX: number, clientY: number) => {
    const el = innerCanvasRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return null;
    const xPct = Math.max(0.002, Math.min(0.998, (clientX - rect.left) / rect.width));
    const yPct = Math.max(0.002, Math.min(0.998, (clientY - rect.top) / rect.height));
    return { xPct, yPct };
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (panDragRef.current.active && scrollBoxRef.current) {
        const dx = e.clientX - panDragRef.current.startX;
        const dy = e.clientY - panDragRef.current.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          panDragRef.current.moved = true;
        }
        scrollBoxRef.current.scrollLeft = panDragRef.current.startScrollLeft - dx;
        scrollBoxRef.current.scrollTop = panDragRef.current.startScrollTop - dy;
        return;
      }

      const target = dragTargetRef.current;
      if (!target) return;
      const coords = getNormalizedCoords(e.clientX, e.clientY);
      if (!coords) return;

      if (target.kind === "wallLeft" || target.kind === "wallRight") {
        onDragWall(target.kind, coords.xPct);
      } else if (target.kind === "rowStart" || target.kind === "rowEnd") {
        onDragRowBound(target.kind, coords.xPct);
      } else if (target.kind === "anchorLeft" || target.kind === "anchorRight") {
        onDragAnchor(target.kind, coords.xPct);
      } else if (target.kind === "lyingY1" || target.kind === "lyingY2") {
        onDragLyingY(target.kind, coords.yPct);
      } else if (target.kind === "divider") {
        onDragDivider(target.index, coords.xPct);
      } else if (target.kind === "corner") {
        onDragPerspectiveCorner(target.index, coords.xPct, coords.yPct);
      }
    };

    const onUp = () => {
      if (panDragRef.current.active) {
        if (panDragRef.current.moved) {
          suppressNextClickRef.current = true;
        }
        panDragRef.current.active = false;
      }
      if (dragTargetRef.current) {
        suppressNextClickRef.current = true;
        dragTargetRef.current = null;
        setDraggingDividerIdx(null);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [
    getNormalizedCoords,
    onDragAnchor,
    onDragDivider,
    onDragLyingY,
    onDragPerspectiveCorner,
    onDragRowBound,
    onDragWall,
  ]);

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || panMode) {
      e.preventDefault();
      const box = scrollBoxRef.current;
      if (!box) return;
      panDragRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        startScrollLeft: box.scrollLeft,
        startScrollTop: box.scrollTop,
        moved: false,
      };
    }
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (panMode || dragTargetRef.current) return;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    if (!coords) return;
    onCanvasToolClick(coords.xPct, coords.yPct);
  };

  useCtrlWheelZoom({
    containerRef: scrollBoxRef,
    contentRef: innerCanvasRef,
    zoom: zoomPct,
    setZoom: setZoomPct,
    min: 100,
    max: 400,
    step: 25,
    minTrackpadStep: 10,
    precision: 0,
    enabled: true,
  });

  const stepZoom = (delta: number) => {
    setZoomPct((prev) => Math.max(100, Math.min(400, prev + delta)));
  };

  const activeTooltipIdx = draggingDividerIdx ?? hoveredDividerIdx;
  const formatTitle = (b: StandingSpineBookRef | undefined) =>
    b ? `${b.title}${b.volume ? ` ${b.volume}` : ""}` : "";

  return (
    <div className="space-y-2">
      {/* Zoom & Pan Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1">
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-semibold text-[var(--otzar-text-muted)] ml-1">זום תצוגה:</span>
          <button
            type="button"
            onClick={() => stepZoom(-50)}
            disabled={zoomPct <= 100}
            className="p-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer disabled:opacity-40"
            title="הקטן תצוגה (או Ctrl + גלגלת)"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          {ZOOM_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setZoomPct(preset);
                if (preset === 100) setPanMode(false);
              }}
              className={`px-2 py-0.5 rounded border font-bold tabular-nums cursor-pointer ${
                zoomPct === preset
                  ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)] text-white"
                  : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)]"
              }`}
            >
              {preset}%
            </button>
          ))}
          <button
            type="button"
            onClick={() => stepZoom(50)}
            disabled={zoomPct >= 400}
            className="p-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer disabled:opacity-40"
            title="הגדל תצוגה (או Ctrl + גלגלת)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPanMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
              panMode
                ? "border-amber-500 bg-amber-500 text-white shadow-xs"
                : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)]"
            }`}
            title="מעבר בין הזזת התמונה לבין סימון/קווי הפרדה"
          >
            {panMode ? <Hand className="w-3.5 h-3.5" /> : <MousePointer className="w-3.5 h-3.5" />}
            <span>{panMode ? "מצב הזזת תמונה (Pan פעיל)" : "✋ הזז תמונה (Pan)"}</span>
          </button>
        </div>
      </div>

      {/* Overflow Scroll Container (never CSS transform scale) */}
      <div
        ref={scrollBoxRef}
        dir="ltr"
        onPointerDown={handleViewportPointerDown}
        className={`w-full min-h-[280px] max-h-[540px] overflow-x-auto overflow-y-auto rounded-xl border border-[var(--otzar-border)] bg-slate-950 select-none ${
          panMode ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"
        }`}
      >
        <div
          ref={innerCanvasRef}
          onClick={handleCanvasClick}
          className="relative mx-auto"
          style={{ width: `${zoomPct}%`, minWidth: "100%" }}
        >
          <img
            src={imageUrl}
            alt="צילום מדף לכיול"
            draggable={false}
            onError={onImageDisplayError}
            className="block w-full h-auto pointer-events-none select-none"
          />

          {/* 4-Corner Perspective Warp Overlay */}
          {activeTool === "perspective" && !perspectiveApplied && (
            <>
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                <polygon
                  points={perspectiveCorners
                    .map((p) => `${p.x * 100},${p.y * 100}`)
                    .join(" ")}
                  fill="rgba(99, 102, 241, 0.14)"
                  stroke="#818cf8"
                  strokeWidth="0.45"
                  strokeDasharray="1.2 0.8"
                />
              </svg>
              {perspectiveCorners.map((pt, idx) => (
                <div
                  key={`corner-${idx}`}
                  onPointerDown={(e) => {
                    if (panMode) return;
                    e.stopPropagation();
                    dragTargetRef.current = { kind: "corner", index: idx as 0 | 1 | 2 | 3 };
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-indigo-600 border-2 border-white shadow-md cursor-move flex items-center justify-center text-[10px] font-extrabold text-white z-20"
                  style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                  title={CORNER_LABELS[idx]}
                >
                  {idx + 1}
                </div>
              ))}
            </>
          )}

          {/* Cabinet Inner Walls Overlay (hidden during raw perspective corner picking) */}
          {(activeTool !== "perspective" || perspectiveApplied) && (
            <>
              <div
                className="absolute top-0 bottom-0 bg-sky-500/5 border-x-2 border-dashed border-sky-400 pointer-events-none"
                style={{
                  left: `${wallLeftPct * 100}%`,
                  width: `${Math.max(0.5, (wallRightPct - wallLeftPct) * 100)}%`,
                }}
              />
              {[
                { key: "wallLeft" as const, x: wallLeftPct, label: "דופן שמאל" },
                { key: "wallRight" as const, x: wallRightPct, label: "דופן ימין" },
              ].map((h) => (
                <div
                  key={h.key}
                  onPointerDown={(e) => {
                    if (panMode) return;
                    e.stopPropagation();
                    dragTargetRef.current = { kind: h.key };
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-0 bottom-0 w-3 -ml-1.5 cursor-ew-resize z-10"
                  style={{ left: `${h.x * 100}%` }}
                >
                  <div className="mx-auto h-full w-0.5 bg-sky-400" />
                  <span className="absolute top-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-sky-600 px-1 py-0.5 text-[10px] font-bold text-white shadow">
                    {h.label}
                  </span>
                </div>
              ))}

              {/* Standing Row Overlay */}
              <div
                className="absolute top-6 bottom-6 bg-emerald-500/10 border-x-2 border-emerald-400 pointer-events-none"
                style={{
                  left: `${Math.min(rowStartPct, rowEndPct) * 100}%`,
                  width: `${Math.max(0.5, Math.abs(rowStartPct - rowEndPct) * 100)}%`,
                }}
              />

              {/* Highlight Active Remaining Placement Zone */}
              {activeZone && activeZone.valid && (
                <div
                  className="absolute top-6 bottom-6 bg-cyan-400/15 border-x border-cyan-300/70 pointer-events-none"
                  style={{
                    left: `${activeZone.minPct * 100}%`,
                    width: `${Math.max(0.3, (activeZone.maxPct - activeZone.minPct) * 100)}%`,
                  }}
                />
              )}

              {/* Placed Spine Dividers */}
              {dividersPct.map((xPct, idx) => {
                const isActive = activeTooltipIdx === idx;
                const bookA = orderedStandingBooks[idx];
                const bookB = orderedStandingBooks[idx + 1];
                const measA = measurementByIndex.get(idx);
                const measB = measurementByIndex.get(idx + 1);
                return (
                  <div
                    key={`div-${idx}`}
                    onPointerDown={(e) => {
                      if (panMode) return;
                      e.stopPropagation();
                      dragTargetRef.current = { kind: "divider", index: idx };
                      setDraggingDividerIdx(idx);
                    }}
                    onPointerEnter={() => setHoveredDividerIdx(idx)}
                    onPointerLeave={() =>
                      setHoveredDividerIdx((prev) => (prev === idx ? null : prev))
                    }
                    onClick={(e) => e.stopPropagation()}
                    className="absolute top-6 bottom-6 w-3.5 -ml-[7px] cursor-ew-resize z-20 group"
                    style={{ left: `${xPct * 100}%` }}
                  >
                    <div
                      className={`mx-auto h-full transition-colors ${
                        isActive ? "w-[3px] bg-yellow-300 shadow-[0_0_8px_rgba(253,224,71,0.9)]" : "w-[2px] bg-cyan-400"
                      }`}
                    />
                    <span
                      className={`absolute -top-4 left-1/2 -translate-x-1/2 px-1 py-0 rounded text-[9px] font-extrabold tabular-nums shadow ${
                        isActive ? "bg-yellow-400 text-slate-950" : "bg-cyan-600 text-white"
                      }`}
                    >
                      {idx + 1}
                    </span>

                    {isActive && (bookA || bookB) && (
                      <div
                        dir="rtl"
                        className="absolute top-4 left-1/2 -translate-x-1/2 z-30 min-w-[200px] max-w-[280px] rounded-lg border border-slate-700 bg-slate-950/95 px-2.5 py-1.5 text-[11px] text-white shadow-xl pointer-events-none space-y-0.5"
                      >
                        {bookA && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold">{formatTitle(bookA)}</span>
                            <span className="shrink-0 font-extrabold text-cyan-300 tabular-nums">
                              {measA ? `${measA.widthMm} מ״מ` : "—"}
                            </span>
                          </div>
                        )}
                        {bookB && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold">{formatTitle(bookB)}</span>
                            <span className="shrink-0 font-extrabold text-emerald-300 tabular-nums">
                              {measB ? `${measB.widthMm} מ״מ` : "ממתין לקו הבא"}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Standing Row Outer Handles */}
              {[
                { key: "rowStart" as const, x: rowStartPct, label: "התחלת שורה" },
                { key: "rowEnd" as const, x: rowEndPct, label: "סוף שורה" },
              ].map((h) => (
                <div
                  key={h.key}
                  onPointerDown={(e) => {
                    if (panMode) return;
                    e.stopPropagation();
                    dragTargetRef.current = { kind: h.key };
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-6 bottom-6 w-3 -ml-1.5 cursor-ew-resize z-20"
                  style={{ left: `${h.x * 100}%` }}
                >
                  <div className="mx-auto h-full w-1 bg-emerald-400" />
                  <span className="absolute bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow">
                    {h.label}
                  </span>
                </div>
              ))}

              {/* Caliper Anchor Overlay */}
              {(activeTool === "caliper" || caliperAnchorMm > 0) && (
                <>
                  <div
                    className="absolute top-12 bottom-12 bg-purple-500/15 border-x-2 border-purple-400 pointer-events-none"
                    style={{
                      left: `${anchorLeftPct * 100}%`,
                      width: `${Math.max(0.2, (anchorRightPct - anchorLeftPct) * 100)}%`,
                    }}
                  />
                  {[
                    { key: "anchorLeft" as const, x: anchorLeftPct },
                    { key: "anchorRight" as const, x: anchorRightPct },
                  ].map((h) => (
                    <div
                      key={h.key}
                      onPointerDown={(e) => {
                        if (panMode) return;
                        e.stopPropagation();
                        dragTargetRef.current = { kind: h.key };
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute top-12 bottom-12 w-3 -ml-1.5 cursor-ew-resize z-10"
                      style={{ left: `${h.x * 100}%` }}
                    >
                      <div className="mx-auto h-full w-0.5 bg-purple-400" />
                    </div>
                  ))}
                </>
              )}

              {/* Lying-Top Vertical Stack Lines */}
              {(activeTool === "lying_stack" || showLyingOverlay) && (
                <>
                  {[
                    { key: "lyingY1" as const, y: lyingTopY1Pct, label: "ראש ערימת שוכבים" },
                    { key: "lyingY2" as const, y: lyingTopY2Pct, label: "בסיס שוכבים" },
                  ].map((h) => (
                    <div
                      key={h.key}
                      onPointerDown={(e) => {
                        if (panMode) return;
                        e.stopPropagation();
                        dragTargetRef.current = { kind: h.key };
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute left-0 right-0 h-3 -mt-1.5 cursor-ns-resize z-10"
                      style={{ top: `${h.y * 100}%` }}
                    >
                      <div className="my-auto w-full h-0.5 bg-amber-400" />
                      <span className="absolute right-2 -top-4 whitespace-nowrap rounded bg-amber-600 px-1 py-0.5 text-[10px] font-bold text-white">
                        {h.label}
                      </span>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
