import type { CabinetRow } from "../../types.ts";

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

export function getRoomBounds(canvasW: number, canvasH: number): RoomBounds {
  return { minX: 15, maxX: canvasW - 15, minY: 15, maxY: canvasH - 20 };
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

export function getOverlapArea(a: CabBounds, b: CabBounds): number {
  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (ox <= OVERLAP_EPS || oy <= OVERLAP_EPS) return 0;
  return ox * oy;
}

export function totalOverlapWithOthers(
  cab: { x: number; y: number; width: number; height: number; rotation?: number },
  others: CabinetRow[]
): number {
  const bA = getCabBounds(cab);
  let sum = 0;
  for (const o of others) {
    sum += getOverlapArea(bA, getCabBounds(o));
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
  cab: { x: number; y: number; width: number; height: number; rotation?: number },
  others: CabinetRow[],
  bounds: RoomBounds
): { x: number; y: number } {
  const bA = getCabBounds(cab);
  let bestDx: { delta: number; abs: number } | null = null;
  let bestDy: { delta: number; abs: number } | null = null;

  const tryX = (delta: number) => {
    const abs = Math.abs(delta);
    if (abs <= MAGNET_THRESHOLD && (!bestDx || abs < bestDx.abs)) {
      bestDx = { delta, abs };
    }
  };
  const tryY = (delta: number) => {
    const abs = Math.abs(delta);
    if (abs <= MAGNET_THRESHOLD && (!bestDy || abs < bestDy.abs)) {
      bestDy = { delta, abs };
    }
  };

  // Snap to room walls
  tryX(bounds.minX - bA.left);
  tryX(bounds.maxX - bA.right);
  tryY(bounds.minY - bA.top);
  tryY(bounds.maxY - bA.bottom);

  // Snap to other cabinets (flush edge-to-edge & aligned edges/centers)
  for (const o of others) {
    const bO = getCabBounds(o);
    tryX(bO.right - bA.left);
    tryX(bO.left - bA.right);
    tryX(bO.left - bA.left);
    tryX(bO.right - bA.right);
    tryX(bO.cx - bA.cx);

    tryY(bO.bottom - bA.top);
    tryY(bO.top - bA.bottom);
    tryY(bO.top - bA.top);
    tryY(bO.bottom - bA.bottom);
    tryY(bO.cy - bA.cy);
  }

  return {
    x: bestDx ? Math.round(cab.x + (bestDx as { delta: number }).delta) : snapVal(cab.x),
    y: bestDy ? Math.round(cab.y + (bestDy as { delta: number }).delta) : snapVal(cab.y),
  };
}

export function pushOutOfOverlaps(
  cab: CabinetRow,
  others: CabinetRow[],
  bounds: RoomBounds
): { x: number; y: number; hasOverlap: boolean } {
  let cur = { ...cab };
  const c0 = clampRotatedCabinet(cur, cur.x, cur.y, bounds);
  cur.x = c0.x;
  cur.y = c0.y;

  for (let iter = 0; iter < 8; iter++) {
    const bA = getCabBounds(cur);
    let worstOther: CabBounds | null = null;
    let worstArea = 0;
    for (const o of others) {
      const bO = getCabBounds(o);
      const area = getOverlapArea(bA, bO);
      if (area > worstArea) {
        worstArea = area;
        worstOther = bO;
      }
    }
    if (!worstOther) {
      return { x: cur.x, y: cur.y, hasOverlap: false };
    }

    const pushes = [
      { dx: worstOther.left - bA.right, dy: 0 },
      { dx: worstOther.right - bA.left, dy: 0 },
      { dx: 0, dy: worstOther.top - bA.bottom },
      { dx: 0, dy: worstOther.bottom - bA.top },
    ].map((m) => {
      const nextX = Math.round(cur.x + m.dx);
      const nextY = Math.round(cur.y + m.dy);
      const cl = clampRotatedCabinet(cur, nextX, nextY, bounds);
      const wallBlocked = Math.abs(cl.x - nextX) > 1 || Math.abs(cl.y - nextY) > 1;
      const dist = Math.hypot(m.dx, m.dy);
      const overlapAfter = totalOverlapWithOthers({ ...cur, x: cl.x, y: cl.y }, others);
      return { x: cl.x, y: cl.y, score: dist + (wallBlocked ? 10000 : 0) + overlapAfter * 0.1 };
    });
    pushes.sort((a, b) => a.score - b.score);
    if (pushes[0].x === cur.x && pushes[0].y === cur.y) break;
    cur = { ...cur, x: pushes[0].x, y: pushes[0].y };
  }

  return {
    x: cur.x,
    y: cur.y,
    hasOverlap: totalOverlapWithOthers(cur, others) > 0,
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
  bounds: RoomBounds
): { x: number; y: number } {
  const clamped = clampRotatedCabinet(candidate, candidate.x, candidate.y, bounds);
  const candClamped = { ...candidate, x: clamped.x, y: clamped.y };
  if (totalOverlapWithOthers(candClamped, others) <= 0) {
    return clamped;
  }

  const prevOverlap = totalOverlapWithOthers(prevCab, others);
  const pushed = pushOutOfOverlaps(candClamped, others, bounds);
  if (!pushed.hasOverlap) {
    return { x: pushed.x, y: pushed.y };
  }

  if (prevOverlap <= 0) {
    const slideX = pushOutOfOverlaps({ ...candClamped, y: prevCab.y }, others, bounds);
    if (!slideX.hasOverlap) return { x: slideX.x, y: slideX.y };
    const slideY = pushOutOfOverlaps({ ...candClamped, x: prevCab.x }, others, bounds);
    if (!slideY.hasOverlap) return { x: slideY.x, y: slideY.y };
    return { x: prevCab.x, y: prevCab.y };
  }

  // If prevCab already overlapped from an older layout, allow freeing or reducing overlap
  const rawArea = totalOverlapWithOthers(candClamped, others);
  const pushedArea = totalOverlapWithOthers({ ...candClamped, x: pushed.x, y: pushed.y }, others);
  if (pushedArea < rawArea && pushedArea <= prevOverlap) {
    return { x: pushed.x, y: pushed.y };
  }
  return clamped;
}

export function collectSnapGuides(
  cab: { x: number; y: number; width: number; height: number; rotation?: number },
  others: CabinetRow[],
  bounds: RoomBounds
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
    if (Math.abs(bA.left - bO.right) <= TOL || Math.abs(bA.right - bO.right) <= TOL) xSet.add(bO.right);
    if (Math.abs(bA.right - bO.left) <= TOL || Math.abs(bA.left - bO.left) <= TOL) xSet.add(bO.left);
    if (Math.abs(bA.cx - bO.cx) <= TOL) xSet.add(bO.cx);

    if (Math.abs(bA.top - bO.bottom) <= TOL || Math.abs(bA.bottom - bO.bottom) <= TOL) ySet.add(bO.bottom);
    if (Math.abs(bA.bottom - bO.top) <= TOL || Math.abs(bA.top - bO.top) <= TOL) ySet.add(bO.top);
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
  roomBounds: RoomBounds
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
    const overlapY = Math.min(bS.bottom, bO.bottom) - Math.max(bS.top, bO.top) > 1;
    if (overlapY) {
      const midY = (Math.max(bS.top, bO.top) + Math.min(bS.bottom, bO.bottom)) / 2;
      if (bO.right <= bS.left + 0.5) {
        const gapPx = cleanZero(bS.left - bO.right);
        if (!neighborLeft || gapPx < neighborLeft.gapPx) {
          neighborLeft = { cabinetId: o.id, cabinetCode: o.code, gapPx, lineX1: bO.right, lineY1: midY, lineX2: bS.left, lineY2: midY, bounds: bO };
        }
      }
      if (bO.left >= bS.right - 0.5) {
        const gapPx = cleanZero(bO.left - bS.right);
        if (!neighborRight || gapPx < neighborRight.gapPx) {
          neighborRight = { cabinetId: o.id, cabinetCode: o.code, gapPx, lineX1: bS.right, lineY1: midY, lineX2: bO.left, lineY2: midY, bounds: bO };
        }
      }
    }
    const overlapX = Math.min(bS.right, bO.right) - Math.max(bS.left, bO.left) > 1;
    if (overlapX) {
      const midX = (Math.max(bS.left, bO.left) + Math.min(bS.right, bO.right)) / 2;
      if (bO.bottom <= bS.top + 0.5) {
        const gapPx = cleanZero(bS.top - bO.bottom);
        if (!neighborTop || gapPx < neighborTop.gapPx) {
          neighborTop = { cabinetId: o.id, cabinetCode: o.code, gapPx, lineX1: midX, lineY1: bO.bottom, lineX2: midX, lineY2: bS.top, bounds: bO };
        }
      }
      if (bO.top >= bS.bottom - 0.5) {
        const gapPx = cleanZero(bO.top - bS.bottom);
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
