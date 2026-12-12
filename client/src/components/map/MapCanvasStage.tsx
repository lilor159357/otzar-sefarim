import React from "react";
import { Lock } from "lucide-react";
import type { StringsTranslateFn } from "../../../../shared/strings/engine.ts";
import { parseSideWallMode } from "../../../../shared/torah/cabinetCapacity.ts";
import type { CabinetRow, MapEntrance } from "../../types.ts";
import { EntranceMarker } from "../LibraryMap2D.tsx";
import {
  formatCmFromPx,
  getHandleCursor,
  isCabDimensionsLocked,
  isCabPositionLocked,
  type ResizeDir,
  type RoomBounds,
  type SelectedMeasurements,
  type SharedOverlapSeam,
} from "./mapGeometryUtils.ts";

interface MapCanvasStageProps {
  svgRef: React.RefObject<SVGSVGElement | null>;
  canvasW: number;
  canvasH: number;
  pxPerCm: number;
  roomBounds: RoomBounds;
  draftEntrance: MapEntrance;
  draftCabinets: CabinetRow[];
  selectedId: number | null;
  overlappingIds: Set<number>;
  sharedOverlapSeams?: SharedOverlapSeam[];
  snapGuides: { x: number[]; y: number[] };
  showRulers: boolean;
  selectedMeasurements: SelectedMeasurements | null;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: () => void;
  onCabinetPointerDown: (e: React.PointerEvent, cab: CabinetRow) => void;
  onResizePointerDown: (e: React.PointerEvent, cab: CabinetRow, dir: ResizeDir) => void;
  onEntrancePointerDown: (e: React.PointerEvent) => void;
  t: StringsTranslateFn;
}

export const MapCanvasStage: React.FC<MapCanvasStageProps> = React.memo(({
  svgRef,
  canvasW,
  canvasH,
  pxPerCm,
  roomBounds,
  draftEntrance,
  draftCabinets,
  selectedId,
  overlappingIds,
  sharedOverlapSeams = [],
  snapGuides,
  showRulers,
  selectedMeasurements,
  onPointerMove,
  onPointerUp,
  onCabinetPointerDown,
  onResizePointerDown,
  onEntrancePointerDown,
  t,
}) => {
  return (
    <div className="lg:col-span-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] overflow-hidden select-none">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${canvasW} ${canvasH}`}
        width={canvasW * 2}
        height={canvasH * 2}
        className="w-auto max-w-full h-auto max-h-[560px] mx-auto block touch-none"
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
      >
        <defs>
          <pattern id="editor-grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="currentColor" strokeOpacity="0.09" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width={canvasW} height={canvasH} fill="url(#editor-grid)" />
        <rect x="10" y="10" width={canvasW - 20} height={canvasH - 20} rx="8" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />

        <EntranceMarker entrance={draftEntrance} canvasW={canvasW} canvasH={canvasH} draggable onPointerDown={onEntrancePointerDown} />

        {draftCabinets.map((cab) => {
          const isSel = cab.id === selectedId;
          const isOverlapping = overlappingIds.has(cab.id);
          const hasSharedOverlap = sharedOverlapSeams.some((s) => s.cabAId === cab.id || s.cabBId === cab.id);
          const posLocked = isCabPositionLocked(cab);
          const dimLocked = isCabDimensionsLocked(cab);
          const anyLocked = posLocked || dimLocked;
          const lockTooltip =
            posLocked && dimLocked
              ? t("map.positionAndDimensionsLocked")
              : posLocked
                ? t("map.positionLocked")
                : dimLocked
                  ? t("map.dimensionsLocked")
                  : "";
          const leftWallMode = parseSideWallMode(cab.left_wall_mode);
          const rightWallMode = parseSideWallMode(cab.right_wall_mode);
          const cx = cab.x + cab.width / 2;
          const cy = cab.y + cab.height / 2;
          const transform = cab.rotation ? `rotate(${cab.rotation} ${cx} ${cy})` : undefined;
          const counterRotateAt = (px: number, py: number) =>
            cab.rotation ? `rotate(${-cab.rotation} ${px} ${py})` : undefined;
          const lockBoxSize = Math.max(12, Math.min(18, Math.min(cab.width, cab.height) * 0.45));
          const lockBoxX = cab.x + cab.width - lockBoxSize - 3;
          const lockBoxY = cab.y + 3;
          const lockIconSize = Math.max(8, lockBoxSize - 6);
          const lockIconCx = lockBoxX + lockBoxSize / 2;
          const lockIconCy = lockBoxY + lockBoxSize / 2;

          return (
            <g key={cab.id}>
              {/* Cabinet body */}
              <g onPointerDown={(e) => onCabinetPointerDown(e, cab)} className={posLocked ? "cursor-default" : "cursor-move"}>
                <rect
                  transform={transform}
                  x={cab.x}
                  y={cab.y}
                  width={cab.width}
                  height={cab.height}
                  rx="6"
                  fill={isSel ? "var(--otzar-accent)" : isOverlapping ? "#fef2f2" : "var(--otzar-bg)"}
                  fillOpacity={!isSel && !isOverlapping && hasSharedOverlap ? 0.9 : undefined}
                  stroke={isOverlapping ? "#dc2626" : isSel ? "var(--otzar-accent-hover)" : "var(--otzar-text-muted)"}
                  strokeWidth={isOverlapping || isSel ? "2.5" : "1.5"}
                />
                {/* Rotated Front & Shared/None Side-Wall Indicators (bottom = front at 0°) */}
                <g transform={transform} className="pointer-events-none">
                  {leftWallMode !== "full" && (
                    <line
                      x1={cab.x + 1}
                      y1={cab.y + 4}
                      x2={cab.x + 1}
                      y2={cab.y + cab.height - 4}
                      stroke={leftWallMode === "shared" ? "#06b6d4" : "#a855f7"}
                      strokeWidth="3.2"
                      strokeDasharray={leftWallMode === "shared" ? "5 3" : "2 3"}
                    />
                  )}
                  {rightWallMode !== "full" && (
                    <line
                      x1={cab.x + cab.width - 1}
                      y1={cab.y + 4}
                      x2={cab.x + cab.width - 1}
                      y2={cab.y + cab.height - 4}
                      stroke={rightWallMode === "shared" ? "#f59e0b" : "#a855f7"}
                      strokeWidth="3.2"
                      strokeDasharray={rightWallMode === "shared" ? "5 3" : "2 3"}
                    />
                  )}
                  {isSel && (
                    <>
                      {/* Front edge highlight (local bottom edge) */}
                      <line
                        x1={cab.x + 6}
                        y1={cab.y + cab.height - 1.5}
                        x2={cab.x + cab.width - 6}
                        y2={cab.y + cab.height - 1.5}
                        stroke="#fde68a"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                      />
                      {cab.height >= 36 && cab.width >= 48 && (
                        <text
                          x={cx}
                          y={cab.y + cab.height - 6}
                          transform={counterRotateAt(cx, cab.y + cab.height - 6)}
                          textAnchor="middle"
                          fontSize="8.5"
                          fontWeight="800"
                          fill="#fef3c7"
                        >
                          חזית
                        </text>
                      )}
                      {cab.width >= 54 && cab.height >= 28 && (
                        <>
                          <text
                            x={cab.x + 9}
                            y={cy + 3}
                            transform={counterRotateAt(cab.x + 9, cy + 3)}
                            textAnchor="middle"
                            fontSize="8.5"
                            fontWeight="800"
                            fill={leftWallMode === "full" ? "#e0f2fe" : "#67e8f9"}
                          >
                            ש׳
                          </text>
                          <text
                            x={cab.x + cab.width - 9}
                            y={cy + 3}
                            transform={counterRotateAt(cab.x + cab.width - 9, cy + 3)}
                            textAnchor="middle"
                            fontSize="8.5"
                            fontWeight="800"
                            fill={rightWallMode === "full" ? "#e0f2fe" : "#fcd34d"}
                          >
                            י׳
                          </text>
                        </>
                      )}
                    </>
                  )}
                </g>
                <text
                  x={cx}
                  y={cy - 4}
                  textAnchor="middle"
                  fontSize="14"
                  fontWeight="700"
                  fill={isSel ? "#ffffff" : "var(--otzar-text)"}
                  className="pointer-events-none"
                >
                  {cab.code}
                </text>
                <text
                  x={cx}
                  y={cy + 13}
                  textAnchor="middle"
                  fontSize="10"
                  fill={isSel ? "#ffedd5" : "var(--otzar-text-muted)"}
                  className="pointer-events-none"
                >
                  {cab.shelves_count} מדפים
                </text>
                {anyLocked && (
                  <g transform={transform}>
                    <title>{lockTooltip}</title>
                    <rect
                      x={lockBoxX}
                      y={lockBoxY}
                      width={lockBoxSize}
                      height={lockBoxSize}
                      rx="4"
                      fill={isSel ? "rgba(255,255,255,0.22)" : "var(--otzar-surface-alt)"}
                      stroke={isSel ? "rgba(255,255,255,0.45)" : "var(--otzar-border-muted)"}
                      strokeWidth="1"
                    />
                    <g transform={cab.rotation ? `rotate(${-cab.rotation} ${lockIconCx} ${lockIconCy})` : undefined}>
                      <Lock
                        x={lockIconCx - lockIconSize / 2}
                        y={lockIconCy - lockIconSize / 2}
                        width={lockIconSize}
                        height={lockIconSize}
                        strokeWidth={2.3}
                        color={isSel ? "#ffffff" : "var(--otzar-text-muted)"}
                      />
                    </g>
                  </g>
                )}
              </g>

              {/* Edge & Corner Resize Handles when selected & dimensions unlocked */}
              {isSel && !dimLocked && (
                <g transform={transform}>
                  {/* 4 Edge hit strips */}
                  <rect
                    x={cab.x + 8}
                    y={cab.y - 5}
                    width={Math.max(10, cab.width - 16)}
                    height={10}
                    fill="transparent"
                    style={{ cursor: getHandleCursor("n", cab.rotation) }}
                    onPointerDown={(e) => onResizePointerDown(e, cab, "n")}
                  />
                  <rect
                    x={cab.x + 8}
                    y={cab.y + cab.height - 5}
                    width={Math.max(10, cab.width - 16)}
                    height={10}
                    fill="transparent"
                    style={{ cursor: getHandleCursor("s", cab.rotation) }}
                    onPointerDown={(e) => onResizePointerDown(e, cab, "s")}
                  />
                  <rect
                    x={cab.x - 5}
                    y={cab.y + 8}
                    width={10}
                    height={Math.max(10, cab.height - 16)}
                    fill="transparent"
                    style={{ cursor: getHandleCursor("w", cab.rotation) }}
                    onPointerDown={(e) => onResizePointerDown(e, cab, "w")}
                  />
                  <rect
                    x={cab.x + cab.width - 5}
                    y={cab.y + 8}
                    width={10}
                    height={Math.max(10, cab.height - 16)}
                    fill="transparent"
                    style={{ cursor: getHandleCursor("e", cab.rotation) }}
                    onPointerDown={(e) => onResizePointerDown(e, cab, "e")}
                  />

                  {/* Subtle edge midpoint grips */}
                  <rect x={cx - 10} y={cab.y - 3} width={20} height={6} rx="3" fill="#ffffff" stroke="var(--otzar-accent-hover)" strokeWidth="1.5" style={{ cursor: getHandleCursor("n", cab.rotation) }} onPointerDown={(e) => onResizePointerDown(e, cab, "n")} />
                  <rect x={cx - 10} y={cab.y + cab.height - 3} width={20} height={6} rx="3" fill="#ffffff" stroke="var(--otzar-accent-hover)" strokeWidth="1.5" style={{ cursor: getHandleCursor("s", cab.rotation) }} onPointerDown={(e) => onResizePointerDown(e, cab, "s")} />
                  <rect x={cab.x - 3} y={cy - 10} width={6} height={20} rx="3" fill="#ffffff" stroke="var(--otzar-accent-hover)" strokeWidth="1.5" style={{ cursor: getHandleCursor("w", cab.rotation) }} onPointerDown={(e) => onResizePointerDown(e, cab, "w")} />
                  <rect x={cab.x + cab.width - 3} y={cy - 10} width={6} height={20} rx="3" fill="#ffffff" stroke="var(--otzar-accent-hover)" strokeWidth="1.5" style={{ cursor: getHandleCursor("e", cab.rotation) }} onPointerDown={(e) => onResizePointerDown(e, cab, "e")} />

                  {/* 4 Corner handles */}
                  {(
                    [
                      { dir: "nw" as ResizeDir, hx: cab.x, hy: cab.y },
                      { dir: "ne" as ResizeDir, hx: cab.x + cab.width, hy: cab.y },
                      { dir: "sw" as ResizeDir, hx: cab.x, hy: cab.y + cab.height },
                      { dir: "se" as ResizeDir, hx: cab.x + cab.width, hy: cab.y + cab.height },
                    ]
                  ).map((h) => (
                    <rect
                      key={h.dir}
                      x={h.hx - 4.5}
                      y={h.hy - 4.5}
                      width={9}
                      height={9}
                      rx="2"
                      fill="#ffffff"
                      stroke="var(--otzar-accent-hover)"
                      strokeWidth="1.8"
                      style={{ cursor: getHandleCursor(h.dir, cab.rotation) }}
                      onPointerDown={(e) => onResizePointerDown(e, cab, h.dir)}
                    />
                  ))}
                </g>
              )}
            </g>
          );
        })}

        {/* Visual Shared-Wall Overlap Seams */}
        {sharedOverlapSeams.map((seam) => (
          <g key={`shared-seam-${seam.cabAId}-${seam.cabBId}`} className="pointer-events-none">
            <title>{`חפיפת דופן משותפת (${seam.overlapCm} ס״מ)`}</title>
            <rect
              x={seam.x}
              y={seam.y}
              width={seam.width}
              height={seam.height}
              fill="rgba(6, 182, 212, 0.28)"
              stroke="#0891b2"
              strokeWidth="1.2"
              strokeDasharray="3 2"
            />
          </g>
        ))}

        {/* Magnetic SNAP alignment guide lines */}
        {snapGuides.x.map((gx) => (
          <line
            key={`gx-${gx}`}
            x1={gx}
            y1={roomBounds.minY}
            x2={gx}
            y2={roomBounds.maxY}
            stroke="var(--otzar-accent)"
            strokeWidth="1.2"
            strokeDasharray="4 3"
            strokeOpacity="0.85"
            className="pointer-events-none"
          />
        ))}
        {snapGuides.y.map((gy) => (
          <line
            key={`gy-${gy}`}
            x1={roomBounds.minX}
            y1={gy}
            x2={roomBounds.maxX}
            y2={gy}
            stroke="var(--otzar-accent)"
            strokeWidth="1.2"
            strokeDasharray="4 3"
            strokeOpacity="0.85"
            className="pointer-events-none"
          />
        ))}
        {/* Distance Rulers Overlay (Wall & Neighbor Clearances from Rotated Bounds) */}
        {showRulers && selectedMeasurements && (() => {
          const b = selectedMeasurements.bounds;
          const renderDimLine = (key: string, x1: number, y1: number, x2: number, y2: number, pxDist: number, color: string, prefix?: string) => {
            const cmStr = formatCmFromPx(pxDist, pxPerCm);
            const label = prefix ? `${prefix}: ${cmStr} ס״מ` : `${cmStr} ס״מ`;
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            const boxW = Math.max(36, label.length * 5.6 + 8);
            const boxH = 15;
            const clampedMx = Math.max(roomBounds.minX + boxW / 2 + 2, Math.min(roomBounds.maxX - boxW / 2 - 2, mx));
            const clampedMy = Math.max(roomBounds.minY + boxH / 2 + 2, Math.min(roomBounds.maxY - boxH / 2 - 2, my));
            return (
              <g key={key} className="pointer-events-none">
                {pxDist >= 0.5 && (
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth="1.2" strokeDasharray="3 3" strokeOpacity="0.9" />
                )}
                <rect x={clampedMx - boxW / 2} y={clampedMy - boxH / 2} width={boxW} height={boxH} rx="3" fill="var(--otzar-bg)" fillOpacity="0.92" stroke={color} strokeWidth="0.7" />
                <text x={clampedMx} y={clampedMy + 3.2} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={color} className="tabular-nums">{label}</text>
              </g>
            );
          };
          const linesToRender: React.ReactNode[] = [
            renderDimLine("wall-left", roomBounds.minX, b.cy, b.left, b.cy, selectedMeasurements.wallLeftPx, "#ea580c"),
            renderDimLine("wall-right", b.right, b.cy, roomBounds.maxX, b.cy, selectedMeasurements.wallRightPx, "#ea580c"),
            renderDimLine("wall-top", b.cx, roomBounds.minY, b.cx, b.top, selectedMeasurements.wallTopPx, "#ea580c"),
            renderDimLine("wall-bottom", b.cx, b.bottom, b.cx, roomBounds.maxY, selectedMeasurements.wallBottomPx, "#ea580c"),
          ];
          if (selectedMeasurements.neighborLeft) { const n = selectedMeasurements.neighborLeft; linesToRender.push(renderDimLine("n-left", n.lineX1, n.lineY1, n.lineX2, n.lineY2, n.gapPx, "#0284c7", n.cabinetCode)); }
          if (selectedMeasurements.neighborRight) { const n = selectedMeasurements.neighborRight; linesToRender.push(renderDimLine("n-right", n.lineX1, n.lineY1, n.lineX2, n.lineY2, n.gapPx, "#0284c7", n.cabinetCode)); }
          if (selectedMeasurements.neighborTop) { const n = selectedMeasurements.neighborTop; linesToRender.push(renderDimLine("n-top", n.lineX1, n.lineY1, n.lineX2, n.lineY2, n.gapPx, "#0284c7", n.cabinetCode)); }
          if (selectedMeasurements.neighborBottom) { const n = selectedMeasurements.neighborBottom; linesToRender.push(renderDimLine("n-bottom", n.lineX1, n.lineY1, n.lineX2, n.lineY2, n.gapPx, "#0284c7", n.cabinetCode)); }
          return <g>{linesToRender}</g>;
        })()}
      </svg>
    </div>
  );
});
