import type { CabinetRow } from "../../types.ts";
import {
  getSharedWallPairOverlapDirections,
  type CabinetCapacityDefaults,
} from "../../../../shared/torah/cabinetCapacity.ts";

export const isCabPositionLocked = (cab: CabinetRow | null | undefined): boolean =>
  Boolean(cab && (cab.lock_position === true || Number(cab.lock_position) === 1));

export const isCabDimensionsLocked = (cab: CabinetRow | null | undefined): boolean =>
  Boolean(cab && (cab.lock_dimensions === true || Number(cab.lock_dimensions) === 1));

export type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const SNAP = 10;
export const MAGNET_THRESHOLD = 10;
export const OVERLAP_EPS = 0.6;

export interface RoomBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export const ROOM_WALL_PADDING = 10;

export function getRoomBounds(canvasW: number, canvasH: number): RoomBounds {
  return {
    minX: ROOM_WALL_PADDING,
    maxX: canvasW - ROOM_WALL_PADDING,
    minY: ROOM_WALL_PADDING,
    maxY: canvasH - ROOM_WALL_PADDING,
  };
}

export const snapVal = (v: number) => Math.round(v / SNAP) * SNAP;

export interface CabBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
  effW: number;
  effH: number;
}

export function getCabBounds(c: { x: number; y: number; width: number; height: number; rotation?: number }): CabBounds {
  const rad = ((c.rotation || 0) * Math.PI) / 180;
  const effW = Math.abs(c.width * Math.cos(rad)) + Math.abs(c.height * Math.sin(rad));
  const effH = Math.abs(c.width * Math.sin(rad)) + Math.abs(c.height * Math.cos(rad));
  const cx = c.x + c.width / 2;
  const cy = c.y + c.height / 2;
  return {
    left: cx - effW / 2,
    right: cx + effW / 2,
    top: cy - effH / 2,
    bottom: cy + effH / 2,
    cx,
    cy,
    effW,
    effH,
  };
}

export interface MapOverlapContext {
  pxPerCm?: number;
  thicknessDefaults?: CabinetCapacityDefaults;
}

export interface SharedOverlapSeam {
  cabAId: number;
  cabBId: number;
  axis: "x" | "y";
  overlapPx: number;
  overlapCm: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PairOverlapAnalysis {
  rawArea: number;
  excessArea: number;
  isAllowedSharedOverlap: boolean;
  sharedAxis: "x" | "y" | null;
  overlapPx: number;
  allowedX: number;
  allowedY: number;
}

export function getOverlapArea(a: CabBounds, b: CabBounds): number {
  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (ox <= OVERLAP_EPS || oy <= OVERLAP_EPS) return 0;
  return ox * oy;
}

export function analyzeCabinetPairOverlap(
  cabA: Partial<CabinetRow> & { x: number; y: number; width: number; height: number; rotation?: number },
  cabB: Partial<CabinetRow> & { x: number; y: number; width: number; height: number; rotation?: number },
  ctx?: MapOverlapContext
): PairOverlapAnalysis {
  const bA = getCabBounds(cabA);
  const bB = getCabBounds(cabB);
  const ox = Math.min(bA.right, bB.right) - Math.max(bA.left, bB.left);
  const oy = Math.min(bA.bottom, bB.bottom) - Math.max(bA.top, bB.top);
  if (ox <= OVERLAP_EPS || oy <= OVERLAP_EPS) {
    return { rawArea: 0, excessArea: 0, isAllowedSharedOverlap: false, sharedAxis: null, overlapPx: 0, allowedX: 0, allowedY: 0 };
  }
  const rawArea = ox * oy;
  const dirs = getSharedWallPairOverlapDirections(cabA, cabB, ctx?.pxPerCm ?? 1, ctx?.thicknessDefaults);
  const allowedX = bA.cx <= bB.cx ? dirs.leftOfOtherPx : dirs.rightOfOtherPx;
  const allowedY = bA.cy <= bB.cy ? dirs.aboveOtherPx : dirs.belowOtherPx;

  const canShareX = allowedX > 0 && oy > Math.max(OVERLAP_EPS, allowedX * 0.5);
  const canShareY = allowedY > 0 && ox > Math.max(OVERLAP_EPS, allowedY * 0.5);

  if (canShareX && (!canShareY || ox <= oy)) {
    if (ox <= allowedX + OVERLAP_EPS) {
      return { rawArea, excessArea: 0, isAllowedSharedOverlap: true, sharedAxis: "x", overlapPx: ox, allowedX, allowedY };
    }
    return { rawArea, excessArea: (ox - allowedX) * oy, isAllowedSharedOverlap: false, sharedAxis: "x", overlapPx: ox, allowedX, allowedY };
  }
  if (canShareY) {
    if (oy <= allowedY + OVERLAP_EPS) {
      return { rawArea, excessArea: 0, isAllowedSharedOverlap: true, sharedAxis: "y", overlapPx: oy, allowedX, allowedY };
    }
    return { rawArea, excessArea: ox * (oy - allowedY), isAllowedSharedOverlap: false, sharedAxis: "y", overlapPx: oy, allowedX, allowedY };
  }
  return { rawArea, excessArea: rawArea, isAllowedSharedOverlap: false, sharedAxis: null, overlapPx: 0, allowedX, allowedY };
}

export function collectSharedOverlapSeams(
  cabinets: CabinetRow[],
  ctx?: MapOverlapContext
): SharedOverlapSeam[] {
  const seams: SharedOverlapSeam[] = [];
  const pxPerCm = ctx?.pxPerCm && ctx.pxPerCm > 0 ? ctx.pxPerCm : 1;
  for (let i = 0; i < cabinets.length; i++) {
    for (let j = i + 1; j < cabinets.length; j++) {
      const a = cabinets[i];
      const b = cabinets[j];
      const info = analyzeCabinetPairOverlap(a, b, ctx);
      if (!info.isAllowedSharedOverlap || !info.sharedAxis) continue;
      const bA = getCabBounds(a);
      const bB = getCabBounds(b);
      const x1 = Math.max(bA.left, bB.left);
      const x2 = Math.min(bA.right, bB.right);
      const y1 = Math.max(bA.top, bB.top);
      const y2 = Math.min(bA.bottom, bB.bottom);
      seams.push({
        cabAId: a.id,
        cabBId: b.id,
        axis: info.sharedAxis,
        overlapPx: info.overlapPx,
        overlapCm: Math.round((info.overlapPx / pxPerCm) * 100) / 100,
        x: x1,
        y: y1,
        width: Math.max(1, x2 - x1),
        height: Math.max(1, y2 - y1),
      });
    }
  }
  return seams;
}

export function totalOverlapWithOthers(
  cab: Partial<CabinetRow> & { x: number; y: number; width: number; height: number; rotation?: number },
  others: CabinetRow[],
  ctx?: MapOverlapContext
): number {
  let sum = 0;
  for (const o of others) {
    sum += analyzeCabinetPairOverlap(cab, o, ctx).excessArea;
  }
  return sum;
}

export function clampRotatedCabinet(c: { width: number; height: number; rotation?: number }, targetX: number, targetY: number, bounds: RoomBounds) {
  const rad = ((c.rotation || 0) * Math.PI) / 180;
  const halfW = (Math.abs(c.width * Math.cos(rad)) + Math.abs(c.height * Math.sin(rad))) / 2;
  const halfH = (Math.abs(c.width * Math.sin(rad)) + Math.abs(c.height * Math.cos(rad))) / 2;
  const minCx = bounds.minX + halfW;
  const maxCx = Math.max(minCx, bounds.maxX - halfW);
  const minCy = bounds.minY + halfH;
  const maxCy = Math.max(minCy, bounds.maxY - halfH);
  const targetCx = targetX + c.width / 2;
  const targetCy = targetY + c.height / 2;
  const clampedCx = Math.max(minCx, Math.min(maxCx, targetCx));
  const clampedCy = Math.max(minCy, Math.min(maxCy, targetCy));
  return {
    x: Math.round((clampedCx - c.width / 2) * 10) / 10,
    y: Math.round((clampedCy - c.height / 2) * 10) / 10,
  };
}

export function applyMagneticSnap(
  cab: Partial<CabinetRow> & { x: number; y: number; width: number; height: number; rotation?: number },
  others: CabinetRow[],
  bounds: RoomBounds,
  ctx?: MapOverlapContext
): { x: number; y: number } {
  const bA = getCabBounds(cab);
  let bestDx: { delta: number; abs: number; exact: boolean } | null = null;
  let bestDy: { delta: number; abs: number; exact: boolean } | null = null;

  const tryX = (delta: number, exact = false) => {
    const abs = Math.abs(delta);
    if (abs <= MAGNET_THRESHOLD && (!bestDx || abs < bestDx.abs)) {
      bestDx = { delta, abs, exact };
    }
  };
  const tryY = (delta: number, exact = false) => {
    const abs = Math.abs(delta);
    if (abs <= MAGNET_THRESHOLD && (!bestDy || abs < bestDy.abs)) {
      bestDy = { delta, abs, exact };
    }
  };

  // Snap to room walls
  tryX(bounds.minX - bA.left);
  tryX(bounds.maxX - bA.right);
  tryY(bounds.minY - bA.top);
  tryY(bounds.maxY - bA.bottom);

  // Snap to other cabinets (shared-wall overlap when touching side walls, flush edge-to-edge otherwise)
  for (const o of others) {
    const bO = getCabBounds(o);
    const dirs = getSharedWallPairOverlapDirections(cab, o, ctx?.pxPerCm ?? 1, ctx?.thicknessDefaults);
    const verticalSpanOverlap = Math.min(bA.bottom, bO.bottom) - Math.max(bA.top, bO.top);
    const horizontalSpanOverlap = Math.min(bA.right, bO.right) - Math.max(bA.left, bO.left);
    const alignedYForSideTouch = verticalSpanOverlap > -MAGNET_THRESHOLD;
    const alignedXForTopBottomTouch = horizontalSpanOverlap > -MAGNET_THRESHOLD;

    const rightOfOtherOverlap = alignedYForSideTouch ? dirs.rightOfOtherPx : 0;
    const leftOfOtherOverlap = alignedYForSideTouch ? dirs.leftOfOtherPx : 0;
    const belowOtherOverlap = alignedXForTopBottomTouch ? dirs.belowOtherPx : 0;
    const aboveOtherOverlap = alignedXForTopBottomTouch ? dirs.aboveOtherPx : 0;

    tryX(bO.right - rightOfOtherOverlap - bA.left, rightOfOtherOverlap > 0);
    tryX(bO.left + leftOfOtherOverlap - bA.right, leftOfOtherOverlap > 0);
    tryX(bO.left - bA.left);
    tryX(bO.right - bA.right);
    tryX(bO.cx - bA.cx);

    tryY(bO.bottom - belowOtherOverlap - bA.top, belowOtherOverlap > 0);
    tryY(bO.top + aboveOtherOverlap - bA.bottom, aboveOtherOverlap > 0);
    tryY(bO.top - bA.top);
    tryY(bO.bottom - bA.bottom);
    tryY(bO.cy - bA.cy);
  }

  const chosenDx = bestDx as { delta: number; abs: number; exact: boolean } | null;
  const chosenDy = bestDy as { delta: number; abs: number; exact: boolean } | null;
  const roundSub = (v: number) => Math.round(v * 10) / 10;
  return {
    x: chosenDx ? (chosenDx.exact ? roundSub(cab.x + chosenDx.delta) : Math.round(cab.x + chosenDx.delta)) : snapVal(cab.x),
    y: chosenDy ? (chosenDy.exact ? roundSub(cab.y + chosenDy.delta) : Math.round(cab.y + chosenDy.delta)) : snapVal(cab.y),
  };
}

export function pushOutOfOverlaps(
  cab: CabinetRow,
  others: CabinetRow[],
  bounds: RoomBounds,
  ctx?: MapOverlapContext
): { x: number; y: number; hasOverlap: boolean } {
  let cur = { ...cab };
  const c0 = clampRotatedCabinet(cur, cur.x, cur.y, bounds);
  cur.x = c0.x;
  cur.y = c0.y;

  for (let iter = 0; iter < 8; iter++) {
    const bA = getCabBounds(cur);
    let worstCab: CabinetRow | null = null;
    let worstBounds: CabBounds | null = null;
    let worstArea = 0;
    for (const o of others) {
      const area = analyzeCabinetPairOverlap(cur, o, ctx).excessArea;
      if (area > worstArea) {
        worstArea = area;
        worstCab = o;
        worstBounds = getCabBounds(o);
      }
    }
    if (!worstBounds || !worstCab) {
      return { x: cur.x, y: cur.y, hasOverlap: false };
    }

    const dirs = getSharedWallPairOverlapDirections(cur, worstCab, ctx?.pxPerCm ?? 1, ctx?.thicknessDefaults);
    const pushes = [
      { dx: worstBounds.left + dirs.leftOfOtherPx - bA.right, dy: 0 },
      { dx: worstBounds.right - dirs.rightOfOtherPx - bA.left, dy: 0 },
      { dx: 0, dy: worstBounds.top + dirs.aboveOtherPx - bA.bottom },
      { dx: 0, dy: worstBounds.bottom - dirs.belowOtherPx - bA.top },
    ].map((m) => {
      const nextX = Math.round((cur.x + m.dx) * 10) / 10;
      const nextY = Math.round((cur.y + m.dy) * 10) / 10;
      const cl = clampRotatedCabinet(cur, nextX, nextY, bounds);
      const wallBlocked = Math.abs(cl.x - nextX) > 1 || Math.abs(cl.y - nextY) > 1;
      const dist = Math.hypot(m.dx, m.dy);
      const overlapAfter = totalOverlapWithOthers({ ...cur, x: cl.x, y: cl.y }, others, ctx);
      return { x: cl.x, y: cl.y, score: dist + (wallBlocked ? 10000 : 0) + overlapAfter * 0.1 };
    });
    pushes.sort((a, b) => a.score - b.score);
    if (pushes[0].x === cur.x && pushes[0].y === cur.y) break;
    cur = { ...cur, x: pushes[0].x, y: pushes[0].y };
  }

  return {
    x: cur.x,
    y: cur.y,
    hasOverlap: totalOverlapWithOthers(cur, others, ctx) > 0,
  };
}

export function findFreeSpotInRoom(
  cab: { width: number; height: number; rotation?: number },
  others: CabinetRow[],
  bounds: RoomBounds,
  startX = 40,
  startY = 40
): { x: number; y: number } {
  const b = getCabBounds({ ...cab, x: 0, y: 0 });
  const step = 20;
  for (let y = bounds.minY + 5; y + b.effH <= bounds.maxY; y += step) {
    for (let x = bounds.minX + 5; x + b.effW <= bounds.maxX; x += step) {
      const candX = Math.round(x + b.effW / 2 - cab.width / 2);
      const candY = Math.round(y + b.effH / 2 - cab.height / 2);
      const cl = clampRotatedCabinet(cab, candX, candY, bounds);
      if (totalOverlapWithOthers({ ...cab, x: cl.x, y: cl.y }, others) <= 0.5) {
        return cl;
      }
    }
  }
  return clampRotatedCabinet(cab, startX, startY, bounds);
}

export function resolveNonOverlappingMove(
  candidate: CabinetRow,
  prevCab: CabinetRow,
  others: CabinetRow[],
  bounds: RoomBounds,
  ctx?: MapOverlapContext
): { x: number; y: number } {
  const clamped = clampRotatedCabinet(candidate, candidate.x, candidate.y, bounds);
  const candClamped = { ...candidate, x: clamped.x, y: clamped.y };
  if (totalOverlapWithOthers(candClamped, others, ctx) <= 0) {
    return clamped;
  }

  const prevOverlap = totalOverlapWithOthers(prevCab, others, ctx);
  const pushed = pushOutOfOverlaps(candClamped, others, bounds, ctx);
  if (!pushed.hasOverlap) {
    return { x: pushed.x, y: pushed.y };
  }

  if (prevOverlap <= 0) {
    const slideX = pushOutOfOverlaps({ ...candClamped, y: prevCab.y }, others, bounds, ctx);
    if (!slideX.hasOverlap) return { x: slideX.x, y: slideX.y };
    const slideY = pushOutOfOverlaps({ ...candClamped, x: prevCab.x }, others, bounds, ctx);
    if (!slideY.hasOverlap) return { x: slideY.x, y: slideY.y };
    return { x: prevCab.x, y: prevCab.y };
  }

  // If prevCab already overlapped from an older layout, allow freeing or reducing overlap
  const rawArea = totalOverlapWithOthers(candClamped, others, ctx);
  const pushedArea = totalOverlapWithOthers({ ...candClamped, x: pushed.x, y: pushed.y }, others, ctx);
  if (pushedArea < rawArea && pushedArea <= prevOverlap) {
    return { x: pushed.x, y: pushed.y };
  }
  return clamped;
}

export function collectSnapGuides(
  cab: Partial<CabinetRow> & { x: number; y: number; width: number; height: number; rotation?: number },
  others: CabinetRow[],
  bounds: RoomBounds,
  ctx?: MapOverlapContext
): { x: number[]; y: number[] } {
  const bA = getCabBounds(cab);
  const xSet = new Set<number>();
  const ySet = new Set<number>();
  const TOL = 0.8;

  if (Math.abs(bA.left - bounds.minX) <= TOL) xSet.add(bounds.minX);
  if (Math.abs(bA.right - bounds.maxX) <= TOL) xSet.add(bounds.maxX);
  if (Math.abs(bA.top - bounds.minY) <= TOL) ySet.add(bounds.minY);
  if (Math.abs(bA.bottom - bounds.maxY) <= TOL) ySet.add(bounds.maxY);

  for (const o of others) {
    const bO = getCabBounds(o);
    const dirs = getSharedWallPairOverlapDirections(cab, o, ctx?.pxPerCm ?? 1, ctx?.thicknessDefaults);
    if (Math.abs(bA.left - bO.right) <= TOL || Math.abs(bA.right - bO.right) <= TOL) xSet.add(bO.right);
    if (Math.abs(bA.right - bO.left) <= TOL || Math.abs(bA.left - bO.left) <= TOL) xSet.add(bO.left);
    if (dirs.rightOfOtherPx > 0 && Math.abs(bA.left - (bO.right - dirs.rightOfOtherPx)) <= TOL) xSet.add(bO.right - dirs.rightOfOtherPx / 2);
    if (dirs.leftOfOtherPx > 0 && Math.abs(bA.right - (bO.left + dirs.leftOfOtherPx)) <= TOL) xSet.add(bO.left + dirs.leftOfOtherPx / 2);
    if (Math.abs(bA.cx - bO.cx) <= TOL) xSet.add(bO.cx);

    if (Math.abs(bA.top - bO.bottom) <= TOL || Math.abs(bA.bottom - bO.bottom) <= TOL) ySet.add(bO.bottom);
    if (Math.abs(bA.bottom - bO.top) <= TOL || Math.abs(bA.top - bO.top) <= TOL) ySet.add(bO.top);
    if (dirs.belowOtherPx > 0 && Math.abs(bA.top - (bO.bottom - dirs.belowOtherPx)) <= TOL) ySet.add(bO.bottom - dirs.belowOtherPx / 2);
    if (dirs.aboveOtherPx > 0 && Math.abs(bA.bottom - (bO.top + dirs.aboveOtherPx)) <= TOL) ySet.add(bO.top + dirs.aboveOtherPx / 2);
    if (Math.abs(bA.cy - bO.cy) <= TOL) ySet.add(bO.cy);
  }
  return { x: Array.from(xSet), y: Array.from(ySet) };
}

export function getHandleCursor(dir: ResizeDir, rotation: number): string {
  const baseAngles: Record<ResizeDir, number> = {
    e: 0,
    w: 0,
    n: 90,
    s: 90,
    nw: 135,
    se: 135,
    ne: 45,
    sw: 45,
  };
  const deg = (((baseAngles[dir] + rotation) % 180) + 180) % 180;
  if (deg < 22.5 || deg >= 157.5) return "ew-resize";
  if (deg < 67.5) return "nesw-resize";
  if (deg < 112.5) return "ns-resize";
  return "nwse-resize";
}

export interface NeighborGapInfo {
  cabinetId: number;
  cabinetCode: string;
  gapPx: number;
  lineX1: number;
  lineY1: number;
  lineX2: number;
  lineY2: number;
  bounds: CabBounds;
}

export interface SelectedMeasurements {
  wallLeftPx: number;
  wallRightPx: number;
  wallTopPx: number;
  wallBottomPx: number;
  bounds: CabBounds;
  neighborLeft: NeighborGapInfo | null;
  neighborRight: NeighborGapInfo | null;
  neighborTop: NeighborGapInfo | null;
  neighborBottom: NeighborGapInfo | null;
}

export function computeSelectedMeasurements(
  sel: CabinetRow,
  others: CabinetRow[],
  roomBounds: RoomBounds,
  ctx?: MapOverlapContext
): SelectedMeasurements {
  const bS = getCabBounds(sel);
  const cleanZero = (v: number) => (Math.abs(v) < 0.15 ? 0 : Math.max(0, v));
  const wallLeftPx = cleanZero(bS.left - roomBounds.minX);
  const wallRightPx = cleanZero(roomBounds.maxX - bS.right);
  const wallTopPx = cleanZero(bS.top - roomBounds.minY);
  const wallBottomPx = cleanZero(roomBounds.maxY - bS.bottom);
  let neighborLeft: NeighborGapInfo | null = null;
  let neighborRight: NeighborGapInfo | null = null;
  let neighborTop: NeighborGapInfo | null = null;
  let neighborBottom: NeighborGapInfo | null = null;
  for (const o of others) {
    const bO = getCabBounds(o);
    const dirs = getSharedWallPairOverlapDirections(sel, o, ctx?.pxPerCm ?? 1, ctx?.thicknessDefaults);
    const overlapY = Math.min(bS.bottom, bO.bottom) - Math.max(bS.top, bO.top) > 1;
    if (overlapY) {
      const midY = (Math.max(bS.top, bO.top) + Math.min(bS.bottom, bO.bottom)) / 2;
      if (bO.cx < bS.cx && bO.right <= bS.left + dirs.rightOfOtherPx + OVERLAP_EPS) {
        const rawGap = bS.left - bO.right;
        const gapPx = rawGap <= 0 ? 0 : cleanZero(rawGap);
        if (!neighborLeft || gapPx < neighborLeft.gapPx) {
          neighborLeft = { cabinetId: o.id, cabinetCode: o.code, gapPx, lineX1: bO.right, lineY1: midY, lineX2: bS.left, lineY2: midY, bounds: bO };
        }
      }
      if (bO.cx > bS.cx && bO.left >= bS.right - dirs.leftOfOtherPx - OVERLAP_EPS) {
        const rawGap = bO.left - bS.right;
        const gapPx = rawGap <= 0 ? 0 : cleanZero(rawGap);
        if (!neighborRight || gapPx < neighborRight.gapPx) {
          neighborRight = { cabinetId: o.id, cabinetCode: o.code, gapPx, lineX1: bS.right, lineY1: midY, lineX2: bO.left, lineY2: midY, bounds: bO };
        }
      }
    }
    const overlapX = Math.min(bS.right, bO.right) - Math.max(bS.left, bO.left) > 1;
    if (overlapX) {
      const midX = (Math.max(bS.left, bO.left) + Math.min(bS.right, bO.right)) / 2;
      if (bO.cy < bS.cy && bO.bottom <= bS.top + dirs.belowOtherPx + OVERLAP_EPS) {
        const rawGap = bS.top - bO.bottom;
        const gapPx = rawGap <= 0 ? 0 : cleanZero(rawGap);
        if (!neighborTop || gapPx < neighborTop.gapPx) {
          neighborTop = { cabinetId: o.id, cabinetCode: o.code, gapPx, lineX1: midX, lineY1: bO.bottom, lineX2: midX, lineY2: bS.top, bounds: bO };
        }
      }
      if (bO.cy > bS.cy && bO.top >= bS.bottom - dirs.aboveOtherPx - OVERLAP_EPS) {
        const rawGap = bO.top - bS.bottom;
        const gapPx = rawGap <= 0 ? 0 : cleanZero(rawGap);
        if (!neighborBottom || gapPx < neighborBottom.gapPx) {
          neighborBottom = { cabinetId: o.id, cabinetCode: o.code, gapPx, lineX1: midX, lineY1: bS.bottom, lineX2: midX, lineY2: bO.top, bounds: bO };
        }
      }
    }
  }
  return { wallLeftPx, wallRightPx, wallTopPx, wallBottomPx, bounds: bS, neighborLeft, neighborRight, neighborTop, neighborBottom };
}

export function formatCmFromPx(px: number, pxPerCm: number): string {
  const cm = Math.round((Math.max(0, px) / pxPerCm) * 10) / 10;
  return cm < 0.05 ? "0" : String(cm);
}
