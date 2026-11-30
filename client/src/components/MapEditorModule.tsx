import React, { useEffect, useRef, useState } from "react";
import { Plus, Save, RotateCw, Trash2, CheckCircle2, BarChart3, X, RefreshCw, Copy, Sparkles, ArrowLeftRight, Ruler, Magnet, AlertTriangle, Lock, Unlock } from "lucide-react";

const isCabPositionLocked = (cab: CabinetRow | null | undefined): boolean =>
  Boolean(cab && (cab.lock_position === true || Number(cab.lock_position) === 1));

const isCabDimensionsLocked = (cab: CabinetRow | null | undefined): boolean =>
  Boolean(cab && (cab.lock_dimensions === true || Number(cab.lock_dimensions) === 1));
import type { CabinetRow, MapEntrance, RoomDimensions, ShelvingReport } from "../types.ts";
import { adaptCabinetsToCanvas, DEFAULT_ENTRANCE, EntranceMarker, getRoomCanvasSize, getSourceCanvasForCabinets, MAP_HEIGHT, MAP_WIDTH } from "./LibraryMap2D.tsx";
import { SmartShelfOrganizerModal } from "./SmartShelfOrganizerModal.tsx";
import { useStrings } from "../lib/stringsContext.tsx";
import { computeCabinetCapacityMetrics, type CabinetCapacityDefaults } from "../lib/torahUtils.ts";

interface MapEditorModuleProps {
  cabinets: CabinetRow[];
  entrance?: MapEntrance;
  roomDimensions?: RoomDimensions;
  thicknessDefaults?: CabinetCapacityDefaults;
  onReload: () => Promise<void>;
}

type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const SNAP = 10;
const MAGNET_THRESHOLD = 10;
const OVERLAP_EPS = 0.6;

interface RoomBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function getRoomBounds(canvasW: number, canvasH: number): RoomBounds {
  return { minX: 15, maxX: canvasW - 15, minY: 15, maxY: canvasH - 20 };
}

const snapVal = (v: number) => Math.round(v / SNAP) * SNAP;

interface CabBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
  effW: number;
  effH: number;
}

function getCabBounds(c: { x: number; y: number; width: number; height: number; rotation?: number }): CabBounds {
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

function getOverlapArea(a: CabBounds, b: CabBounds): number {
  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (ox <= OVERLAP_EPS || oy <= OVERLAP_EPS) return 0;
  return ox * oy;
}

function totalOverlapWithOthers(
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

function clampRotatedCabinet(c: { width: number; height: number; rotation?: number }, targetX: number, targetY: number, bounds: RoomBounds) {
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

function applyMagneticSnap(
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

function pushOutOfOverlaps(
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

function findFreeSpotInRoom(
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

function resolveNonOverlappingMove(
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

function collectSnapGuides(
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

function getHandleCursor(dir: ResizeDir, rotation: number): string {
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

interface NeighborGapInfo {
  cabinetId: number;
  cabinetCode: string;
  gapPx: number;
  lineX1: number;
  lineY1: number;
  lineX2: number;
  lineY2: number;
  bounds: CabBounds;
}

interface SelectedMeasurements {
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

function computeSelectedMeasurements(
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

export const MapEditorModule: React.FC<MapEditorModuleProps> = ({ cabinets, entrance, roomDimensions, thicknessDefaults, onReload }) => {
  const { t } = useStrings();
  const initialRoom: RoomDimensions = {
    width_m: Number(roomDimensions?.width_m) > 0 ? Number(roomDimensions?.width_m) : 8,
    length_m: Number(roomDimensions?.length_m) > 0 ? Number(roomDimensions?.length_m) : 6,
  };
  const initialTargetCanvas = getRoomCanvasSize(initialRoom);
  const initialSrcCanvas = getSourceCanvasForCabinets(roomDimensions, cabinets);
  const [draftCabinets, setDraftCabinets] = useState<CabinetRow[]>(() =>
    adaptCabinetsToCanvas(cabinets, initialSrcCanvas.w, initialSrcCanvas.h, initialTargetCanvas.canvasW, initialTargetCanvas.canvasH, true, initialTargetCanvas.pxPerCm)
  );
  const [draftEntrance, setDraftEntrance] = useState<MapEntrance>(entrance || DEFAULT_ENTRANCE);
  const [draftRoom, setDraftRoom] = useState<RoomDimensions>(initialRoom);
  const [lengthInput, setLengthInput] = useState<string>(String(initialRoom.length_m));
  const [widthInput, setWidthInput] = useState<string>(String(initialRoom.width_m));
  const [cabShelvesInput, setCabShelvesInput] = useState<string>("");
  const [cabWidthInput, setCabWidthInput] = useState<string>("");
  const [cabDepthInput, setCabDepthInput] = useState<string>("");
  const [cabWallThickInput, setCabWallThickInput] = useState<string>("");
  const [cabShelfThickInput, setCabShelfThickInput] = useState<string>("");
  const [cabHeightInput, setCabHeightInput] = useState<string>("");
  const [cabDividersInput, setCabDividersInput] = useState<string>("");
  const editingCabFieldRef = useRef<"shelves" | "width" | "depth" | "wall_thick" | "shelf_thick" | "height" | "dividers" | null>(null);
  const [showRulers, setShowRulers] = useState<boolean>(true);
  const [distInputs, setDistInputs] = useState({ left: "", right: "", top: "", bottom: "", nLeft: "", nRight: "", nTop: "", nBottom: "" });
  const editingDistFieldRef = useRef<keyof typeof distInputs | null>(null);
  const cabinetFrameRef = useRef<{ w: number; h: number }>({ w: initialTargetCanvas.canvasW, h: initialTargetCanvas.canvasH });
  const [selectedId, setSelectedId] = useState<number | null>(cabinets[0]?.id ?? null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [newCode, setNewCode] = useState("");
  const [newSubject, setNewSubject] = useState("");
  const [newShelves, setNewShelves] = useState("5");
  const [newWidthCm, setNewWidthCm] = useState("120");
  const [newDepthCm, setNewDepthCm] = useState("40");

  const [dupCopyBooks, setDupCopyBooks] = useState(false);
  const [duplicatingCab, setDuplicatingCab] = useState(false);

  const [shelfActionMode, setShelfActionMode] = useState<"move_books" | "copy_books">("move_books");
  const [sourceShelfNum, setSourceShelfNum] = useState(1);
  const [targetCabId, setTargetCabId] = useState<number>(cabinets[0]?.id ?? 0);
  const [targetShelfNum, setTargetShelfNum] = useState(1);
  const [runningShelfAction, setRunningShelfAction] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [shelvingReport, setShelvingReport] = useState<ShelvingReport | null>(null);
  const [smartOpen, setSmartOpen] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapGuides, setSnapGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });

  const loadShelvingReport = async () => {
    setReportLoading(true);
    setReportError(null);
    try {
      const res = await fetch("/api/reports/shelving");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בטעינת דוח מידוף");
      setShelvingReport(data);
    } catch (err: any) {
      setReportError(err?.message || "שגיאה בטעינת דוח מידוף");
    } finally {
      setReportLoading(false);
    }
  };

  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<
    | { type: "cabinet"; id: number; offsetX: number; offsetY: number; lastValidCab: CabinetRow }
    | { type: "entrance"; startClientX: number; startClientY: number; moved: boolean }
    | { type: "resize"; id: number; dir: ResizeDir; startPt: { x: number; y: number }; startCab: CabinetRow; lastValidCab: CabinetRow }
    | null
  >(null);

  useEffect(() => {
    const nextRoom: RoomDimensions = {
      width_m: Number(roomDimensions?.width_m) > 0 ? Number(roomDimensions?.width_m) : 8,
      length_m: Number(roomDimensions?.length_m) > 0 ? Number(roomDimensions?.length_m) : 6,
    };
    const target = getRoomCanvasSize(nextRoom);
    const src = getSourceCanvasForCabinets(roomDimensions, cabinets);
    setDraftRoom(nextRoom);
    setLengthInput(String(nextRoom.length_m));
    setWidthInput(String(nextRoom.width_m));
    setDraftCabinets(adaptCabinetsToCanvas(cabinets, src.w, src.h, target.canvasW, target.canvasH, true, target.pxPerCm));
    cabinetFrameRef.current = { w: target.canvasW, h: target.canvasH };
    if (selectedId && !cabinets.some((c) => c.id === selectedId)) {
      setSelectedId(cabinets[0]?.id ?? null);
    } else if (!selectedId && cabinets[0]) {
      setSelectedId(cabinets[0].id);
    }
  }, [cabinets, roomDimensions?.width_m, roomDimensions?.length_m, roomDimensions?.canvas_w, roomDimensions?.canvas_h]);

  useEffect(() => {
    if (entrance) setDraftEntrance(entrance);
  }, [entrance?.wall, entrance?.offset]);

  useEffect(() => {
    fetch("/api/reports/shelving")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setShelvingReport(d); })
      .catch(() => {});
  }, [cabinets.length]);

  const selectedCab = draftCabinets.find((c) => c.id === selectedId) || null;
  const selectedPosLocked = isCabPositionLocked(selectedCab);
  const selectedDimLocked = isCabDimensionsLocked(selectedCab);
  const { canvasW, canvasH, pxPerCm } = getRoomCanvasSize(draftRoom);
  const roomBounds = getRoomBounds(canvasW, canvasH);

  useEffect(() => {
    if (!selectedCab) {
      setCabShelvesInput("");
      setCabWidthInput("");
      setCabDepthInput("");
      return;
    }
    if (editingCabFieldRef.current !== "shelves") {
      setCabShelvesInput(String(selectedCab.shelves_count ?? 5));
    }
    if (editingCabFieldRef.current !== "width") {
      const wVal = selectedCab.width_cm != null && Number(selectedCab.width_cm) > 0
        ? Number(selectedCab.width_cm)
        : Math.round((selectedCab.width / pxPerCm) * 10) / 10;
      setCabWidthInput(String(wVal));
    }
    if (editingCabFieldRef.current !== "depth") {
      const dVal = selectedCab.depth_cm != null && Number(selectedCab.depth_cm) > 0
        ? Number(selectedCab.depth_cm)
        : Math.round((selectedCab.height / pxPerCm) * 10) / 10;
      setCabDepthInput(String(dVal));
    }
    if (editingCabFieldRef.current !== "wall_thick") {
      setCabWallThickInput(selectedCab.wall_thickness_cm != null ? String(selectedCab.wall_thickness_cm) : "");
    }
    if (editingCabFieldRef.current !== "shelf_thick") {
      setCabShelfThickInput(selectedCab.shelf_thickness_cm != null ? String(selectedCab.shelf_thickness_cm) : "");
    }
    if (editingCabFieldRef.current !== "height") {
      setCabHeightInput(selectedCab.height_cm != null ? String(selectedCab.height_cm) : "");
    }
    if (editingCabFieldRef.current !== "dividers") {
      setCabDividersInput(String(selectedCab.internal_dividers ?? 0));
    }
  }, [selectedCab?.id, selectedCab?.shelves_count, selectedCab?.width_cm, selectedCab?.depth_cm, selectedCab?.wall_thickness_cm, selectedCab?.shelf_thickness_cm, selectedCab?.height_cm, selectedCab?.internal_dividers, selectedCab?.width, selectedCab?.height, pxPerCm]);

  const applyDraftRoomDimensions = (nextRoom: RoomDimensions) => {
    const nextCanvas = getRoomCanvasSize(nextRoom);
    const curFrame = cabinetFrameRef.current;
    setDraftRoom(nextRoom);
    if (Math.abs(curFrame.w - nextCanvas.canvasW) >= 1 || Math.abs(curFrame.h - nextCanvas.canvasH) >= 1) {
      setDraftCabinets((prev) => adaptCabinetsToCanvas(prev, curFrame.w, curFrame.h, nextCanvas.canvasW, nextCanvas.canvasH, false, nextCanvas.pxPerCm));
      cabinetFrameRef.current = { w: nextCanvas.canvasW, h: nextCanvas.canvasH };
    }
  };

  const getSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const transformed = pt.matrixTransform(ctm.inverse());
      return { x: transformed.x, y: transformed.y };
    }
    const rect = svg.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * canvasW,
      y: ((clientY - rect.top) / rect.height) * canvasH,
    };
  };

  const handlePointerDown = (e: React.PointerEvent, cab: CabinetRow) => {
    e.stopPropagation();
    setSelectedId(cab.id);
    if (isCabPositionLocked(cab)) {
      dragRef.current = null;
      return;
    }
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const pt = getSvgCoords(e.clientX, e.clientY);
    dragRef.current = {
      type: "cabinet",
      id: cab.id,
      offsetX: pt.x - cab.x,
      offsetY: pt.y - cab.y,
      lastValidCab: { ...cab },
    };
  };

  const handleResizePointerDown = (e: React.PointerEvent, cab: CabinetRow, dir: ResizeDir) => {
    e.stopPropagation();
    setSelectedId(cab.id);
    if (isCabDimensionsLocked(cab)) {
      dragRef.current = null;
      return;
    }
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const pt = getSvgCoords(e.clientX, e.clientY);
    dragRef.current = {
      type: "resize",
      id: cab.id,
      dir,
      startPt: pt,
      startCab: { ...cab },
      lastValidCab: { ...cab },
    };
  };

  const handleEntrancePointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    dragRef.current = {
      type: "entrance",
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const pt = getSvgCoords(e.clientX, e.clientY);

    if (dragRef.current.type === "entrance") {
      if (!dragRef.current.moved) {
        const distPx = Math.hypot(e.clientX - dragRef.current.startClientX, e.clientY - dragRef.current.startClientY);
        if (distPx < 4) return;
        dragRef.current.moved = true;
      }
      const distTop = Math.abs(pt.y - 10);
      const distBottom = Math.abs(canvasH - 10 - pt.y);
      const distLeft = Math.abs(pt.x - 10);
      const distRight = Math.abs(canvasW - 10 - pt.x);
      const minD = Math.min(distTop, distBottom, distLeft, distRight);

      let wall: MapEntrance["wall"] = "bottom";
      let offset = 50;
      if (minD === distTop) {
        wall = "top";
        offset = ((pt.x - 10) / (canvasW - 20)) * 100;
      } else if (minD === distBottom) {
        wall = "bottom";
        offset = ((pt.x - 10) / (canvasW - 20)) * 100;
      } else if (minD === distLeft) {
        wall = "left";
        offset = ((pt.y - 10) / (canvasH - 20)) * 100;
      } else {
        wall = "right";
        offset = ((pt.y - 10) / (canvasH - 20)) * 100;
      }
      setDraftEntrance({
        wall,
        offset: Math.round(Math.max(10, Math.min(90, offset))),
      });
      return;
    }

    if (dragRef.current.type === "resize") {
      const { id, dir, startPt, startCab } = dragRef.current;
      const dxWorld = pt.x - startPt.x;
      const dyWorld = pt.y - startPt.y;
      const rad = ((startCab.rotation || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);

      // Transform delta into cabinet local axis
      const dxLocal = dxWorld * cos + dyWorld * sin;
      const dyLocal = -dxWorld * sin + dyWorld * cos;

      let newWidth = startCab.width;
      let newHeight = startCab.height;
      let shiftLocalX = 0;
      let shiftLocalY = 0;

      const minPx = Math.max(8, Math.round(5 * pxPerCm));
      const maxRoomW = Math.max(100, canvasW - 20);
      const maxRoomH = Math.max(100, canvasH - 20);
      if (dir.includes("e")) {
        newWidth = Math.max(minPx, Math.min(maxRoomW, snapVal(startCab.width + dxLocal)));
        shiftLocalX = (newWidth - startCab.width) / 2;
      } else if (dir.includes("w")) {
        newWidth = Math.max(minPx, Math.min(maxRoomW, snapVal(startCab.width - dxLocal)));
        shiftLocalX = -(newWidth - startCab.width) / 2;
      }

      if (dir.includes("s")) {
        newHeight = Math.max(minPx, Math.min(maxRoomH, snapVal(startCab.height + dyLocal)));
        shiftLocalY = (newHeight - startCab.height) / 2;
      } else if (dir.includes("n")) {
        newHeight = Math.max(minPx, Math.min(maxRoomH, snapVal(startCab.height - dyLocal)));
        shiftLocalY = -(newHeight - startCab.height) / 2;
      }

      const startCx = startCab.x + startCab.width / 2;
      const startCy = startCab.y + startCab.height / 2;
      const newCx = startCx + (shiftLocalX * cos - shiftLocalY * sin);
      const newCy = startCy + (shiftLocalX * sin + shiftLocalY * cos);

      const candidate: CabinetRow = {
        ...startCab,
        width: newWidth,
        height: newHeight,
        width_cm: Math.max(5, Math.round((newWidth / pxPerCm) * 10) / 10),
        depth_cm: Math.max(5, Math.round((newHeight / pxPerCm) * 10) / 10),
        x: newCx - newWidth / 2,
        y: newCy - newHeight / 2,
      };
      const clamped = clampRotatedCabinet(candidate, candidate.x, candidate.y, roomBounds);
      const nextCand: CabinetRow = { ...candidate, x: clamped.x, y: clamped.y };
      const others = draftCabinets.filter((c) => c.id !== id);
      const startOverlap = totalOverlapWithOthers(startCab, others);
      const nextOverlap = totalOverlapWithOthers(nextCand, others);

      if (snapEnabled && startOverlap <= 0 && nextOverlap > 0) {
        setSnapGuides(collectSnapGuides(dragRef.current.lastValidCab, others, roomBounds));
        return;
      }

      dragRef.current.lastValidCab = nextCand;
      setSnapGuides(snapEnabled ? collectSnapGuides(nextCand, others, roomBounds) : { x: [], y: [] });
      setDraftCabinets((prev) =>
        prev.map((c) => (c.id === id ? nextCand : c))
      );
      return;
    }

    const dragInfo = dragRef.current;
    const { id, offsetX, offsetY, lastValidCab } = dragInfo;
    const others = draftCabinets.filter((c) => c.id !== id);
    const currentCab = draftCabinets.find((c) => c.id === id);
    if (!currentCab) return;

    const rawCandidate: CabinetRow = {
      ...currentCab,
      x: pt.x - offsetX,
      y: pt.y - offsetY,
    };

    let finalPos: { x: number; y: number };
    if (snapEnabled) {
      const snapped = applyMagneticSnap(rawCandidate, others, roomBounds);
      finalPos = resolveNonOverlappingMove(
        { ...currentCab, x: snapped.x, y: snapped.y },
        lastValidCab,
        others,
        roomBounds
      );
      const finalCab = { ...currentCab, x: finalPos.x, y: finalPos.y };
      setSnapGuides(collectSnapGuides(finalCab, others, roomBounds));
      dragInfo.lastValidCab = finalCab;
    } else {
      finalPos = clampRotatedCabinet(currentCab, snapVal(rawCandidate.x), snapVal(rawCandidate.y), roomBounds);
      setSnapGuides({ x: [], y: [] });
      dragInfo.lastValidCab = { ...currentCab, x: finalPos.x, y: finalPos.y };
    }

    setDraftCabinets((prev) =>
      prev.map((c) => (c.id === id ? { ...c, x: finalPos.x, y: finalPos.y } : c))
    );
  };

  const handlePointerUp = () => {
    dragRef.current = null;
    setSnapGuides({ x: [], y: [] });
  };

  const updateSelectedField = (patch: Partial<CabinetRow>) => {
    if (!selectedCab) return;
    setDraftCabinets((prev) => {
      const others = prev.filter((c) => c.id !== selectedCab.id);
      return prev.map((c) => {
        if (c.id !== selectedCab.id) return c;
        const posLocked = isCabPositionLocked(c);
        const dimLocked = isCabDimensionsLocked(c);
        const safePatch: Partial<CabinetRow> = { ...patch };
        if (posLocked && !("lock_position" in patch)) {
          delete safePatch.x;
          delete safePatch.y;
        }
        if (dimLocked && !("lock_dimensions" in patch)) {
          delete safePatch.width;
          delete safePatch.height;
          delete safePatch.width_cm;
          delete safePatch.depth_cm;
          delete safePatch.height_cm;
          delete safePatch.wall_thickness_cm;
          delete safePatch.shelf_thickness_cm;
          delete safePatch.internal_dividers;
          delete safePatch.shelves_count;
        }
        const merged = { ...c, ...safePatch };
        if (isCabPositionLocked(merged)) {
          return { ...merged, x: c.x, y: c.y };
        }
        const clamped = clampRotatedCabinet(merged, merged.x, merged.y, roomBounds);
        if (
          snapEnabled &&
          ("rotation" in safePatch || "width" in safePatch || "height" in safePatch || "width_cm" in safePatch || "depth_cm" in safePatch)
        ) {
          const resolved = resolveNonOverlappingMove({ ...merged, x: clamped.x, y: clamped.y }, c, others, roomBounds);
          return { ...merged, x: resolved.x, y: resolved.y };
        }
        return { ...merged, x: clamped.x, y: clamped.y };
      });
    });
  };

  const handleResolveAllOverlaps = () => {
    setDraftCabinets((prev) => {
      const placed: CabinetRow[] = prev.filter(isCabPositionLocked);
      return prev.map((c) => {
        if (isCabPositionLocked(c)) return c;
        const cl = clampRotatedCabinet(c, c.x, c.y, roomBounds);
        const cand = { ...c, x: cl.x, y: cl.y };
        if (totalOverlapWithOthers(cand, placed) <= 0.5) {
          placed.push(cand);
          return cand;
        }
        const pushed = pushOutOfOverlaps(cand, placed, roomBounds);
        const resolved = !pushed.hasOverlap
          ? { ...cand, x: pushed.x, y: pushed.y }
          : (() => {
              const free = findFreeSpotInRoom(cand, placed, roomBounds, cand.x, cand.y);
              return { ...cand, x: free.x, y: free.y };
            })();
        placed.push(resolved);
        return resolved;
      });
    });
    setNotice("הארונות סודרו מחדש ללא חפיפה — לחץ 'שמור סידור מפה' לשמירה.");
  };

  const handleSaveLayout = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const roundedCabinets = draftCabinets.map((c) => {
        const cl = isCabPositionLocked(c) ? { x: c.x, y: c.y } : clampRotatedCabinet(c, c.x, c.y, roomBounds);
        return {
          ...c,
          x: cl.x,
          y: cl.y,
          width: Math.max(8, Math.round(c.width * 10) / 10),
          height: Math.max(8, Math.round(c.height * 10) / 10),
          lock_position: isCabPositionLocked(c) ? 1 : 0,
          lock_dimensions: isCabDimensionsLocked(c) ? 1 : 0,
        };
      });
      const payloadRoom: RoomDimensions = {
        ...draftRoom,
        canvas_w: canvasW,
        canvas_h: canvasH,
      };
      const [cabRes, setRes] = await Promise.all([
        fetch("/api/cabinets/layout/batch", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cabinets: roundedCabinets }),
        }),
        fetch("/api/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ map_entrance: draftEntrance, room_dimensions: payloadRoom }),
        }),
      ]);
      if (!cabRes.ok || !setRes.ok) {
        throw new Error("שגיאה בשמירת המפה (" + cabRes.status + ")");
      }
      setNotice(t("map.saveMapSuccess"));
      await onReload();
    } catch (err: any) {
      setError(err?.message || "שגיאה בשמירה");
    } finally {
      setSaving(false);
    }
  };

  const handleAddCabinet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCode.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/cabinets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: newCode.trim(),
          main_subject: newSubject.trim(),
          shelves_count: Number(newShelves) || 5,
          ...(() => {
            const parsedW = Number(newWidthCm);
            const parsedD = Number(newDepthCm);
            const wCm = Number.isFinite(parsedW) && parsedW > 0 ? parsedW : 120;
            const dCm = Number.isFinite(parsedD) && parsedD > 0 ? parsedD : 40;
            const rawW = Math.max(8, Math.min(canvasW - 20, Math.round(wCm * pxPerCm * 10) / 10));
            const rawH = Math.max(8, Math.min(canvasH - 20, Math.round(dCm * pxPerCm * 10) / 10));
            const freeSpot = findFreeSpotInRoom(
              { width: rawW, height: rawH, rotation: 0 },
              draftCabinets,
              roomBounds,
              60 + ((draftCabinets.length * 30) % Math.max(120, canvasW - 140)),
              Math.round(canvasH / 2)
            );
            return { x: freeSpot.x, y: freeSpot.y, width: rawW, height: rawH, width_cm: wCm, depth_cm: dCm };
          })(),
          rotation: 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בהוספת ארון");
      setNewCode("");
      setNewSubject("");
      setNewShelves("5");
      setSelectedId(data.id);
      setNotice("הארון נוסף למפה — גרור אותו למיקום הרצוי ולחץ שמירה.");
      await onReload();
    } catch (err: any) {
      setError(err?.message || "שגיאה בהוספת ארון");
    }
  };

  const handleDeleteCabinet = async (id: number) => {
    setError(null);
    const res = await fetch("/api/cabinets/" + id, { method: "DELETE" });
    if (res.ok) {
      setNotice("הארון הוסר מהמפה.");
      await onReload();
    }
  };

  const handleScaleMapFromCm = () => {
    setDraftCabinets((prev) => {
      const prepared = prev.map((c) => {
        if (isCabDimensionsLocked(c)) return c;
        const wCm = Number(c.width_cm) > 0 ? Number(c.width_cm) : Math.round((c.width / pxPerCm) * 10) / 10;
        const dCm = Number(c.depth_cm) > 0 ? Number(c.depth_cm) : Math.round((c.height / pxPerCm) * 10) / 10;
        const wPx = Math.max(8, Math.min(canvasW - 20, Math.round(wCm * pxPerCm * 10) / 10));
        const hPx = Math.max(8, Math.min(canvasH - 20, Math.round(dCm * pxPerCm * 10) / 10));
        return { ...c, width_cm: wCm, depth_cm: dCm, width: wPx, height: hPx };
      });
      const placed: CabinetRow[] = prepared.filter(isCabPositionLocked);
      return prepared.map((merged) => {
        if (isCabPositionLocked(merged)) return merged;
        const clamped = clampRotatedCabinet(merged, merged.x, merged.y, roomBounds);
        const cand = { ...merged, x: clamped.x, y: clamped.y };
        if (snapEnabled && totalOverlapWithOthers(cand, placed) > 0.5) {
          const pushed = pushOutOfOverlaps(cand, placed, roomBounds);
          const resolved = !pushed.hasOverlap
            ? { ...cand, x: pushed.x, y: pushed.y }
            : (() => {
                const free = findFreeSpotInRoom(cand, placed, roomBounds, cand.x, cand.y);
                return { ...cand, x: free.x, y: free.y };
              })();
          placed.push(resolved);
          return resolved;
        }
        placed.push(cand);
        return cand;
      });
    });
    setNotice("מידות הארונות במפה הותאמו לקנה המידה האחיד של החדר.");
  };

  const handleDuplicateCabinet = async () => {
    if (!selectedCab) return;
    setDuplicatingCab(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/cabinets/${selectedCab.id}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ copyBooks: dupCopyBooks }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בשכפול ארון");
      setSelectedId(data.cabinet?.id ?? null);
      setNotice(
        dupCopyBooks
          ? `הארון שוכפל בהצלחה (${data.cabinet?.code}) יחד עם ${data.copiedBooksCount || 0} ספרים.`
          : `הארון שוכפל בהצלחה (${data.cabinet?.code}).`
      );
      await onReload();
      await loadShelvingReport();
    } catch (err: any) {
      setError(err?.message || "שגיאה בשכפול ארון");
    } finally {
      setDuplicatingCab(false);
    }
  };

  const handleAddShelfToSelected = async () => {
    if (!selectedCab || isCabDimensionsLocked(selectedCab)) return;
    setRunningShelfAction(true);
    setError(null);
    try {
      const res = await fetch(`/api/cabinets/${selectedCab.id}/shelves/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_shelf" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בהוספת מדף");
      setNotice(`נוסף מדף לארון ${selectedCab.code} (סה״כ ${data.shelves_count} מדפים).`);
      await onReload();
      await loadShelvingReport();
    } catch (err: any) {
      setError(err?.message || "שגיאה בהוספת מדף");
    } finally {
      setRunningShelfAction(false);
    }
  };

  const handleRunShelfAction = async () => {
    if (!selectedCab) return;
    setRunningShelfAction(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/cabinets/${selectedCab.id}/shelves/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: shelfActionMode,
          sourceShelf: sourceShelfNum,
          targetCabinetId: targetCabId || selectedCab.id,
          targetShelf: targetShelfNum,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בפעולת המדף");
      setNotice(
        shelfActionMode === "copy_books"
          ? `שוכפלו ${data.copiedCount || 0} ספרים למדף היעד עם ברקודים חדשים.`
          : `הועברו ${data.movedCount || 0} ספרים למדף היעד.`
      );
      await onReload();
      await loadShelvingReport();
    } catch (err: any) {
      setError(err?.message || "שגיאה בפעולת מדף");
    } finally {
      setRunningShelfAction(false);
    }
  };

  const selectedMeasurements = React.useMemo(() => {
    if (!selectedCab) return null;
    return computeSelectedMeasurements(selectedCab, draftCabinets.filter((c) => c.id !== selectedCab.id), roomBounds);
  }, [selectedCab, draftCabinets, roomBounds.minX, roomBounds.maxX, roomBounds.minY, roomBounds.maxY]);

  const formatCmFromPx = (px: number) => {
    const cm = Math.round((Math.max(0, px) / pxPerCm) * 10) / 10;
    return cm < 0.05 ? "0" : String(cm);
  };

  useEffect(() => {
    if (!selectedMeasurements) {
      setDistInputs({ left: "", right: "", top: "", bottom: "", nLeft: "", nRight: "", nTop: "", nBottom: "" });
      return;
    }
    setDistInputs((prev) => ({
      left: editingDistFieldRef.current === "left" ? prev.left : formatCmFromPx(selectedMeasurements.wallLeftPx),
      right: editingDistFieldRef.current === "right" ? prev.right : formatCmFromPx(selectedMeasurements.wallRightPx),
      top: editingDistFieldRef.current === "top" ? prev.top : formatCmFromPx(selectedMeasurements.wallTopPx),
      bottom: editingDistFieldRef.current === "bottom" ? prev.bottom : formatCmFromPx(selectedMeasurements.wallBottomPx),
      nLeft: editingDistFieldRef.current === "nLeft" ? prev.nLeft : selectedMeasurements.neighborLeft ? formatCmFromPx(selectedMeasurements.neighborLeft.gapPx) : "",
      nRight: editingDistFieldRef.current === "nRight" ? prev.nRight : selectedMeasurements.neighborRight ? formatCmFromPx(selectedMeasurements.neighborRight.gapPx) : "",
      nTop: editingDistFieldRef.current === "nTop" ? prev.nTop : selectedMeasurements.neighborTop ? formatCmFromPx(selectedMeasurements.neighborTop.gapPx) : "",
      nBottom: editingDistFieldRef.current === "nBottom" ? prev.nBottom : selectedMeasurements.neighborBottom ? formatCmFromPx(selectedMeasurements.neighborBottom.gapPx) : "",
    }));
  }, [selectedMeasurements, pxPerCm]);

  const commitDistanceInput = (field: keyof typeof distInputs) => {
    editingDistFieldRef.current = null;
    if (!selectedCab || !selectedMeasurements || isCabPositionLocked(selectedCab)) return;
    const raw = distInputs[field].trim();
    if (raw === "") {
      setDistInputs((p) => ({
        ...p,
        [field]:
          field === "left" ? formatCmFromPx(selectedMeasurements.wallLeftPx) :
          field === "right" ? formatCmFromPx(selectedMeasurements.wallRightPx) :
          field === "top" ? formatCmFromPx(selectedMeasurements.wallTopPx) :
          field === "bottom" ? formatCmFromPx(selectedMeasurements.wallBottomPx) :
          field === "nLeft" && selectedMeasurements.neighborLeft ? formatCmFromPx(selectedMeasurements.neighborLeft.gapPx) :
          field === "nRight" && selectedMeasurements.neighborRight ? formatCmFromPx(selectedMeasurements.neighborRight.gapPx) :
          field === "nTop" && selectedMeasurements.neighborTop ? formatCmFromPx(selectedMeasurements.neighborTop.gapPx) :
          field === "nBottom" && selectedMeasurements.neighborBottom ? formatCmFromPx(selectedMeasurements.neighborBottom.gapPx) : "",
      }));
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    const dPx = parsed * pxPerCm;
    const bS = selectedMeasurements.bounds;
    let targetX = selectedCab.x;
    let targetY = selectedCab.y;
    if (field === "left") targetX = roomBounds.minX + dPx + bS.effW / 2 - selectedCab.width / 2;
    else if (field === "right") targetX = roomBounds.maxX - dPx - bS.effW / 2 - selectedCab.width / 2;
    else if (field === "top") targetY = roomBounds.minY + dPx + bS.effH / 2 - selectedCab.height / 2;
    else if (field === "bottom") targetY = roomBounds.maxY - dPx - bS.effH / 2 - selectedCab.height / 2;
    else if (field === "nLeft" && selectedMeasurements.neighborLeft) targetX = selectedMeasurements.neighborLeft.bounds.right + dPx + bS.effW / 2 - selectedCab.width / 2;
    else if (field === "nRight" && selectedMeasurements.neighborRight) targetX = selectedMeasurements.neighborRight.bounds.left - dPx - bS.effW / 2 - selectedCab.width / 2;
    else if (field === "nTop" && selectedMeasurements.neighborTop) targetY = selectedMeasurements.neighborTop.bounds.bottom + dPx + bS.effH / 2 - selectedCab.height / 2;
    else if (field === "nBottom" && selectedMeasurements.neighborBottom) targetY = selectedMeasurements.neighborBottom.bounds.top - dPx - bS.effH / 2 - selectedCab.height / 2;
    updateSelectedField({ x: targetX, y: targetY });
  };
  const roomWidthM = Math.max(1, Number(draftRoom.width_m) || 8);
  const roomLengthM = Math.max(1, Number(draftRoom.length_m) || 6);
  const roomAreaSqm = Math.round(roomWidthM * roomLengthM * 100) / 100;
  const cabFootprintSqm = Math.round(
    draftCabinets.reduce((sum, c) => {
      const wCm = Number(c.width_cm) > 0 ? Number(c.width_cm) : Math.round(c.width / pxPerCm);
      const dCm = Number(c.depth_cm) > 0 ? Number(c.depth_cm) : Math.round(c.height / pxPerCm);
      return sum + (wCm / 100) * (dCm / 100);
    }, 0) * 100
  ) / 100;
  const aisleFreePct = roomAreaSqm > 0 ? Math.max(0, Math.round(((roomAreaSqm - cabFootprintSqm) / roomAreaSqm) * 100)) : 0;
  const overlappingIds = new Set<number>();
  for (let i = 0; i < draftCabinets.length; i++) {
    for (let j = i + 1; j < draftCabinets.length; j++) {
      if (getOverlapArea(getCabBounds(draftCabinets[i]), getCabBounds(draftCabinets[j])) > 0) {
        overlappingIds.add(draftCabinets[i].id);
        overlappingIds.add(draftCabinets[j].id);
      }
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold">{t("map.editMapTitle")}</h2>
          <p className="text-sm text-[var(--otzar-text-muted)]">
            {t("map.pageSubtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setSmartOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold border border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-soft)] cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            {t("map.smartOrganizerButton")}
          </button>
          <button
            type="button"
            onClick={() => {
              setReportOpen(true);
              void loadShelvingReport();
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold border border-[var(--otzar-border)] bg-[var(--otzar-surface)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer whitespace-nowrap"
          >
            <BarChart3 className="w-4 h-4 text-[var(--otzar-accent)]" />
            דוח מידוף ותפוסה
          </button>
          <button
            type="button"
            onClick={handleSaveLayout}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="w-4 h-4" />
            {saving ? t("common.saving") : "שמור סידור מפה"}
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm">{error}</div>
      )}

      {/* Room Dimensions & m² Scale Bar */}
      <div className="p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] flex flex-wrap items-end justify-between gap-4 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="map-room-length" className="block text-xs font-medium mb-1">אורך חדר (מ׳)</label>
            <input
              id="map-room-length"
              type="number"
              min={1}
              max={60}
              step="any"
              value={lengthInput}
              onChange={(e) => {
                const raw = e.target.value;
                setLengthInput(raw);
                const parsed = Number(raw);
                if (raw.trim() !== "" && Number.isFinite(parsed) && parsed >= 1 && parsed <= 60) {
                  applyDraftRoomDimensions({ ...draftRoom, length_m: parsed });
                }
              }}
              onBlur={() => {
                const parsed = Number(lengthInput);
                const safe = Number.isFinite(parsed) && parsed >= 1 ? Math.min(60, parsed) : draftRoom.length_m;
                setLengthInput(String(safe));
                if (safe !== draftRoom.length_m) applyDraftRoomDimensions({ ...draftRoom, length_m: safe });
              }}
              className="w-24 px-2.5 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="map-room-width" className="block text-xs font-medium mb-1">רוחב חדר (מ׳)</label>
            <input
              id="map-room-width"
              type="number"
              min={1}
              max={60}
              step="any"
              value={widthInput}
              onChange={(e) => {
                const raw = e.target.value;
                setWidthInput(raw);
                const parsed = Number(raw);
                if (raw.trim() !== "" && Number.isFinite(parsed) && parsed >= 1 && parsed <= 60) {
                  applyDraftRoomDimensions({ ...draftRoom, width_m: parsed });
                }
              }}
              onBlur={() => {
                const parsed = Number(widthInput);
                const safe = Number.isFinite(parsed) && parsed >= 1 ? Math.min(60, parsed) : draftRoom.width_m;
                setWidthInput(String(safe));
                if (safe !== draftRoom.width_m) applyDraftRoomDimensions({ ...draftRoom, width_m: safe });
              }}
              className="w-24 px-2.5 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
            />
          </div>
          <div className="text-xs text-[var(--otzar-text-muted)] tabular-nums pb-1.5 flex flex-wrap items-center gap-2">
            <span>שטח אולם: <strong className="text-[var(--otzar-text)]">{roomAreaSqm} מ״ר</strong></span>
            <span aria-hidden="true">·</span>
            <span>שטח ארונות: <strong className="text-[var(--otzar-text)]">{cabFootprintSqm} מ״ר</strong></span>
            <span aria-hidden="true">·</span>
            <span>מעברים פנויים: <strong className="text-[var(--otzar-accent)]">{aisleFreePct}%</strong></span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer select-none ${
              snapEnabled
                ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)]/10 text-[var(--otzar-accent)]"
                : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)]"
            }`}
          >
            <input
              type="checkbox"
              checked={snapEnabled}
              onChange={(e) => setSnapEnabled(e.target.checked)}
              className="rounded accent-[var(--otzar-accent)]"
            />
            <Magnet className="w-3.5 h-3.5" />
            <span>מגנט והפרדת ארונות (SNAP)</span>
          </label>
          <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer select-none ${showRulers ? "border-sky-600 bg-sky-500/10 text-sky-700 dark:text-sky-300" : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)]"}`}>
            <input type="checkbox" checked={showRulers} onChange={(e) => setShowRulers(e.target.checked)} className="rounded accent-sky-600" />
            <Ruler className="w-3.5 h-3.5" />
            <span>מידות ומרחקים</span>
          </label>
          <button
            type="button"
            onClick={handleScaleMapFromCm}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface)] cursor-pointer"
          >
            <Ruler className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
            סנכרן מידות ארונות (ס״מ) לקנה מידה
          </button>
        </div>
      </div>

      {/* Add new cabinet bar */}
      <form
        onSubmit={handleAddCabinet}
        className="p-4 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] grid grid-cols-1 md:grid-cols-7 gap-3 items-end"
      >
        <div>
          <label htmlFor="map-new-cab-code" className="block text-xs font-medium mb-1">קוד ארון חדש</label>
          <input
            id="map-new-cab-code"
            type="text"
            required
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            placeholder="למשל: ה-1"
            className="w-full px-3 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="map-new-cab-subject" className="block text-xs font-medium mb-1">נושא עיקרי</label>
          <input
            id="map-new-cab-subject"
            type="text"
            value={newSubject}
            onChange={(e) => setNewSubject(e.target.value)}
            placeholder="למשל: שו״ת ומפרשי הש״ס"
            className="w-full px-3 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>
        <div>
          <label htmlFor="map-new-cab-shelves" className="block text-xs font-medium mb-1">מדפים</label>
          <input
            id="map-new-cab-shelves"
            type="number"
            min={1}
            max={20}
            value={newShelves}
            onChange={(e) => setNewShelves(e.target.value)}
            className="w-full px-3 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </div>
        <div>
          <label htmlFor="map-new-cab-width" className="block text-xs font-medium mb-1">רוחב (ס״מ)</label>
          <input
            id="map-new-cab-width"
            type="number"
            min={5}
            max={1000}
            step="any"
            value={newWidthCm}
            onChange={(e) => setNewWidthCm(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </div>
        <div>
          <label htmlFor="map-new-cab-depth" className="block text-xs font-medium mb-1">עומק (ס״מ)</label>
          <input
            id="map-new-cab-depth"
            type="number"
            min={5}
            max={1000}
            step="any"
            value={newDepthCm}
            onChange={(e) => setNewDepthCm(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </div>
        <div>
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            הוסף ארון
          </button>
        </div>
      </form>

      {overlappingIds.size > 0 && (
        <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>זוהתה חפיפה בין {overlappingIds.size} ארונות במפה הקיימת. גרור ארון להפרדה או לחץ לסידור אוטומטי:</span>
          </div>
          <button
            type="button"
            onClick={handleResolveAllOverlaps}
            className="px-3 py-1 rounded-md text-xs font-bold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
          >
            הפרד חפיפות אוטומטית
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* Interactive Drag & Resize Canvas */}
        <div className="lg:col-span-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] overflow-hidden select-none">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${canvasW} ${canvasH}`}
            width={canvasW * 2}
            height={canvasH * 2}
            className="w-auto max-w-full h-auto max-h-[560px] mx-auto block touch-none"
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
          >
            <defs>
              <pattern id="editor-grid" width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M 20 0 L 0 0 0 20" fill="none" stroke="currentColor" strokeOpacity="0.09" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width={canvasW} height={canvasH} fill="url(#editor-grid)" />
            <rect x="10" y="10" width={canvasW - 20} height={canvasH - 20} rx="8" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />

            <EntranceMarker entrance={draftEntrance} canvasW={canvasW} canvasH={canvasH} draggable onPointerDown={handleEntrancePointerDown} />

            {draftCabinets.map((cab) => {
              const isSel = cab.id === selectedId;
              const isOverlapping = overlappingIds.has(cab.id);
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
              const cx = cab.x + cab.width / 2;
              const cy = cab.y + cab.height / 2;
              const transform = cab.rotation ? `rotate(${cab.rotation} ${cx} ${cy})` : undefined;
              const lockBoxSize = Math.max(12, Math.min(18, Math.min(cab.width, cab.height) * 0.45));
              const lockBoxX = cab.x + cab.width - lockBoxSize - 3;
              const lockBoxY = cab.y + 3;
              const lockIconSize = Math.max(8, lockBoxSize - 6);
              const lockIconCx = lockBoxX + lockBoxSize / 2;
              const lockIconCy = lockBoxY + lockBoxSize / 2;

              return (
                <g key={cab.id}>
                  {/* Cabinet body */}
                  <g onPointerDown={(e) => handlePointerDown(e, cab)} className={posLocked ? "cursor-default" : "cursor-move"}>
                    <rect
                      transform={transform}
                      x={cab.x}
                      y={cab.y}
                      width={cab.width}
                      height={cab.height}
                      rx="6"
                      fill={isSel ? "var(--otzar-accent)" : isOverlapping ? "#fef2f2" : "var(--otzar-bg)"}
                      stroke={isOverlapping ? "#dc2626" : isSel ? "var(--otzar-accent-hover)" : "var(--otzar-text-muted)"}
                      strokeWidth={isOverlapping || isSel ? "2.5" : "1.5"}
                    />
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
                        onPointerDown={(e) => handleResizePointerDown(e, cab, "n")}
                      />
                      <rect
                        x={cab.x + 8}
                        y={cab.y + cab.height - 5}
                        width={Math.max(10, cab.width - 16)}
                        height={10}
                        fill="transparent"
                        style={{ cursor: getHandleCursor("s", cab.rotation) }}
                        onPointerDown={(e) => handleResizePointerDown(e, cab, "s")}
                      />
                      <rect
                        x={cab.x - 5}
                        y={cab.y + 8}
                        width={10}
                        height={Math.max(10, cab.height - 16)}
                        fill="transparent"
                        style={{ cursor: getHandleCursor("w", cab.rotation) }}
                        onPointerDown={(e) => handleResizePointerDown(e, cab, "w")}
                      />
                      <rect
                        x={cab.x + cab.width - 5}
                        y={cab.y + 8}
                        width={10}
                        height={Math.max(10, cab.height - 16)}
                        fill="transparent"
                        style={{ cursor: getHandleCursor("e", cab.rotation) }}
                        onPointerDown={(e) => handleResizePointerDown(e, cab, "e")}
                      />

                      {/* Subtle edge midpoint grips */}
                      <rect x={cx - 10} y={cab.y - 3} width={20} height={6} rx="3" fill="#ffffff" stroke="var(--otzar-accent-hover)" strokeWidth="1.5" style={{ cursor: getHandleCursor("n", cab.rotation) }} onPointerDown={(e) => handleResizePointerDown(e, cab, "n")} />
                      <rect x={cx - 10} y={cab.y + cab.height - 3} width={20} height={6} rx="3" fill="#ffffff" stroke="var(--otzar-accent-hover)" strokeWidth="1.5" style={{ cursor: getHandleCursor("s", cab.rotation) }} onPointerDown={(e) => handleResizePointerDown(e, cab, "s")} />
                      <rect x={cab.x - 3} y={cy - 10} width={6} height={20} rx="3" fill="#ffffff" stroke="var(--otzar-accent-hover)" strokeWidth="1.5" style={{ cursor: getHandleCursor("w", cab.rotation) }} onPointerDown={(e) => handleResizePointerDown(e, cab, "w")} />
                      <rect x={cab.x + cab.width - 3} y={cy - 10} width={6} height={20} rx="3" fill="#ffffff" stroke="var(--otzar-accent-hover)" strokeWidth="1.5" style={{ cursor: getHandleCursor("e", cab.rotation) }} onPointerDown={(e) => handleResizePointerDown(e, cab, "e")} />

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
                          onPointerDown={(e) => handleResizePointerDown(e, cab, h.dir)}
                        />
                      ))}
                    </g>
                  )}
                </g>
              );
            })}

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
                const cmStr = formatCmFromPx(pxDist);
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

        {/* Right Side Inspector: Selected Cabinet */}
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] space-y-4">
            <h3 className="font-bold text-base border-b border-[var(--otzar-border-muted)] pb-2">
              מאפייני הארון הנבחר
            </h3>

            {!selectedCab ? (
              <p className="text-sm text-[var(--otzar-text-muted)]">לחץ על ארון במפה כדי לערוך אותו.</p>
            ) : (
              <div className="space-y-3 text-sm">
                <div>
                  <label htmlFor="map-sel-cab-code" className="block text-xs font-medium mb-1">קוד ארון</label>
                  <input
                    id="map-sel-cab-code"
                    type="text"
                    value={selectedCab.code}
                    onChange={(e) => updateSelectedField({ code: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                <div>
                  <label htmlFor="map-sel-cab-subject" className="block text-xs font-medium mb-1">נושא / תיאור</label>
                  <input
                    id="map-sel-cab-subject"
                    type="text"
                    value={selectedCab.main_subject}
                    onChange={(e) => updateSelectedField({ main_subject: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                {/* Lock Toggles: Position & Dimensions */}
                <div className="pt-2 border-t border-[var(--otzar-border-muted)] space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--otzar-text)]">
                    <span>{t("map.locksSectionTitle")}</span>
                    {(selectedPosLocked || selectedDimLocked) && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--otzar-accent)]">
                        <Lock className="w-3 h-3" />
                        {selectedPosLocked && selectedDimLocked
                          ? t("map.positionAndDimensionsLocked")
                          : selectedPosLocked
                            ? t("map.positionLocked")
                            : t("map.dimensionsLocked")}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={selectedPosLocked}
                      onClick={() => updateSelectedField({ lock_position: selectedPosLocked ? 0 : 1 })}
                      title={selectedPosLocked ? t("map.positionLocked") : t("map.lockPosition")}
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        selectedPosLocked
                          ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)]"
                          : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface-alt)]"
                      }`}
                    >
                      {selectedPosLocked ? <Lock className="w-3.5 h-3.5 shrink-0" /> : <Unlock className="w-3.5 h-3.5 shrink-0 opacity-60" />}
                      <span>{t("map.lockPosition")}</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={selectedDimLocked}
                      onClick={() => updateSelectedField({ lock_dimensions: selectedDimLocked ? 0 : 1 })}
                      title={selectedDimLocked ? t("map.dimensionsLocked") : t("map.lockDimensions")}
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        selectedDimLocked
                          ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)]"
                          : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface-alt)]"
                      }`}
                    >
                      {selectedDimLocked ? <Lock className="w-3.5 h-3.5 shrink-0" /> : <Unlock className="w-3.5 h-3.5 shrink-0 opacity-60" />}
                      <span>{t("map.lockDimensions")}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="map-sel-cab-shelves" className="flex items-center gap-1 text-xs font-medium mb-1">
                      <span>מדפים</span>
                      {selectedDimLocked && <Lock className="w-3 h-3 text-[var(--otzar-text-muted)]" />}
                    </label>
                    <input
                      id="map-sel-cab-shelves"
                      type="number"
                      min={1}
                      max={30}
                      disabled={selectedDimLocked}
                      readOnly={selectedDimLocked}
                      value={cabShelvesInput}
                      onFocus={() => { editingCabFieldRef.current = "shelves"; }}
                      onChange={(e) => {
                        if (selectedDimLocked) return;
                        const raw = e.target.value;
                        setCabShelvesInput(raw);
                        const parsed = Math.round(Number(raw));
                        if (raw.trim() !== "" && Number.isFinite(parsed) && parsed >= 1 && parsed <= 30) {
                          updateSelectedField({ shelves_count: parsed });
                        }
                      }}
                      onBlur={() => {
                        editingCabFieldRef.current = null;
                        if (selectedDimLocked) return;
                        const parsed = Math.round(Number(cabShelvesInput));
                        const safe = Number.isFinite(parsed) && parsed >= 1 ? Math.min(30, parsed) : (selectedCab.shelves_count || 5);
                        setCabShelvesInput(String(safe));
                        if (safe !== selectedCab.shelves_count) updateSelectedField({ shelves_count: safe });
                      }}
                      className={`w-full px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] tabular-nums ${selectedDimLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`}
                    />
                  </div>
                  <div>
                    <span className="flex items-center gap-1 text-xs font-medium mb-1">
                      <span>סיבוב (מעלות)</span>
                      {(selectedPosLocked || selectedDimLocked) && <Lock className="w-3 h-3 text-[var(--otzar-text-muted)]" />}
                    </span>
                    <button
                      type="button"
                      disabled={selectedPosLocked || selectedDimLocked}
                      onClick={() => updateSelectedField({ rotation: (selectedCab.rotation + 90) % 360 })}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer tabular-nums disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      {selectedCab.rotation}°
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="map-sel-cab-width" className="flex items-center gap-1 text-xs font-medium mb-1">
                      <span>רוחב ארון (ס״מ)</span>
                      {selectedDimLocked && <Lock className="w-3 h-3 text-[var(--otzar-text-muted)]" />}
                    </label>
                    <input
                      id="map-sel-cab-width"
                      type="number"
                      min={5}
                      max={1000}
                      step="any"
                      disabled={selectedDimLocked}
                      readOnly={selectedDimLocked}
                      value={cabWidthInput}
                      onFocus={() => { editingCabFieldRef.current = "width"; }}
                      onChange={(e) => {
                        if (selectedDimLocked) return;
                        const raw = e.target.value;
                        setCabWidthInput(raw);
                        const parsed = Number(raw);
                        if (raw.trim() !== "" && !raw.endsWith(".") && Number.isFinite(parsed) && parsed >= 5 && parsed <= 1000) {
                          updateSelectedField({
                            width_cm: parsed,
                            width: Math.max(8, Math.min(canvasW - 20, Math.round(parsed * pxPerCm * 10) / 10)),
                          });
                        }
                      }}
                      onBlur={() => {
                        editingCabFieldRef.current = null;
                        if (selectedDimLocked) return;
                        const parsed = Number(cabWidthInput);
                        const fallback = Number(selectedCab.width_cm) > 0 ? Number(selectedCab.width_cm) : Math.round((selectedCab.width / pxPerCm) * 10) / 10;
                        const safe = Number.isFinite(parsed) && parsed >= 5 ? Math.min(1000, parsed) : fallback;
                        setCabWidthInput(String(safe));
                        updateSelectedField({
                          width_cm: safe,
                          width: Math.max(8, Math.min(canvasW - 20, Math.round(safe * pxPerCm * 10) / 10)),
                        });
                      }}
                      className={`w-full px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] tabular-nums ${selectedDimLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="map-sel-cab-depth" className="flex items-center gap-1 text-xs font-medium mb-1">
                      <span>עומק ארון (ס״מ)</span>
                      {selectedDimLocked && <Lock className="w-3 h-3 text-[var(--otzar-text-muted)]" />}
                    </label>
                    <input
                      id="map-sel-cab-depth"
                      type="number"
                      min={5}
                      max={1000}
                      step="any"
                      disabled={selectedDimLocked}
                      readOnly={selectedDimLocked}
                      value={cabDepthInput}
                      onFocus={() => { editingCabFieldRef.current = "depth"; }}
                      onChange={(e) => {
                        if (selectedDimLocked) return;
                        const raw = e.target.value;
                        setCabDepthInput(raw);
                        const parsed = Number(raw);
                        if (raw.trim() !== "" && !raw.endsWith(".") && Number.isFinite(parsed) && parsed >= 5 && parsed <= 1000) {
                          updateSelectedField({
                            depth_cm: parsed,
                            height: Math.max(8, Math.min(canvasH - 20, Math.round(parsed * pxPerCm * 10) / 10)),
                          });
                        }
                      }}
                      onBlur={() => {
                        editingCabFieldRef.current = null;
                        if (selectedDimLocked) return;
                        const parsed = Number(cabDepthInput);
                        const fallback = Number(selectedCab.depth_cm) > 0 ? Number(selectedCab.depth_cm) : Math.round((selectedCab.height / pxPerCm) * 10) / 10;
                        const safe = Number.isFinite(parsed) && parsed >= 5 ? Math.min(1000, parsed) : fallback;
                        setCabDepthInput(String(safe));
                        updateSelectedField({
                          depth_cm: safe,
                          height: Math.max(8, Math.min(canvasH - 20, Math.round(safe * pxPerCm * 10) / 10)),
                        });
                      }}
                      className={`w-full px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] tabular-nums ${selectedDimLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`}
                    />
                  </div>
                </div>

                {/* Structural Wall/Shelf Thickness, Optional Height & Dividers */}
                {(() => {
                  const effWidthCm = Number(selectedCab.width_cm) > 0 ? Number(selectedCab.width_cm) : Math.round((selectedCab.width / pxPerCm) * 10) / 10;
                  const liveMetrics = computeCabinetCapacityMetrics({
                    width_cm: effWidthCm,
                    height_cm: selectedCab.height_cm,
                    shelves_count: selectedCab.shelves_count,
                    wall_thickness_cm: selectedCab.wall_thickness_cm,
                    shelf_thickness_cm: selectedCab.shelf_thickness_cm,
                    internal_dividers: selectedCab.internal_dividers,
                  }, thicknessDefaults);
                  const defWallLabel = thicknessDefaults?.default_wall_thickness_cm ?? 2;
                  const defShelfLabel = thicknessDefaults?.default_shelf_thickness_cm ?? 2;
                  const defHeightLabel = thicknessDefaults?.default_cabinet_height_cm != null && Number(thicknessDefaults.default_cabinet_height_cm) > 0 ? `ברירת מחדל (${thicknessDefaults.default_cabinet_height_cm})` : "לא הוגדר";
                  return (
                    <div className="pt-2.5 border-t border-[var(--otzar-border-muted)] space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-[var(--otzar-text)]">
                        <span>עובי דפנות, מדפים וגובה</span>
                        {selectedDimLocked && <Lock className="w-3 h-3 text-[var(--otzar-text-muted)]" />}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="map-sel-wall-thick" className="block text-[11px] font-medium mb-1">עובי דופן (ס״מ)</label>
                          <input id="map-sel-wall-thick" type="number" min={0} max={30} step="0.5" disabled={selectedDimLocked} readOnly={selectedDimLocked} placeholder={`ברירת מחדל (${defWallLabel})`} value={cabWallThickInput} onFocus={() => { editingCabFieldRef.current = "wall_thick"; }} onChange={(e) => setCabWallThickInput(e.target.value)} onBlur={() => { editingCabFieldRef.current = null; if (selectedDimLocked) return; const raw = cabWallThickInput.trim(); if (raw === "") { updateSelectedField({ wall_thickness_cm: null }); return; } const p = Number(raw); const safe = Number.isFinite(p) && p >= 0 ? Math.min(30, p) : null; setCabWallThickInput(safe != null ? String(safe) : ""); updateSelectedField({ wall_thickness_cm: safe }); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-[var(--otzar-border-muted)] tabular-nums ${selectedDimLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                        </div>
                        <div>
                          <label htmlFor="map-sel-shelf-thick" className="block text-[11px] font-medium mb-1">עובי מדף (ס״מ)</label>
                          <input id="map-sel-shelf-thick" type="number" min={0} max={30} step="0.5" disabled={selectedDimLocked} readOnly={selectedDimLocked} placeholder={`ברירת מחדל (${defShelfLabel})`} value={cabShelfThickInput} onFocus={() => { editingCabFieldRef.current = "shelf_thick"; }} onChange={(e) => setCabShelfThickInput(e.target.value)} onBlur={() => { editingCabFieldRef.current = null; if (selectedDimLocked) return; const raw = cabShelfThickInput.trim(); if (raw === "") { updateSelectedField({ shelf_thickness_cm: null }); return; } const p = Number(raw); const safe = Number.isFinite(p) && p >= 0 ? Math.min(30, p) : null; setCabShelfThickInput(safe != null ? String(safe) : ""); updateSelectedField({ shelf_thickness_cm: safe }); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-[var(--otzar-border-muted)] tabular-nums ${selectedDimLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                        </div>
                        <div>
                          <label htmlFor="map-sel-height" className="block text-[11px] font-medium mb-1">גובה ארון (ס״מ)</label>
                          <input id="map-sel-height" type="number" min={30} max={500} step="any" disabled={selectedDimLocked} readOnly={selectedDimLocked} placeholder={defHeightLabel} value={cabHeightInput} onFocus={() => { editingCabFieldRef.current = "height"; }} onChange={(e) => setCabHeightInput(e.target.value)} onBlur={() => { editingCabFieldRef.current = null; if (selectedDimLocked) return; const raw = cabHeightInput.trim(); if (raw === "") { updateSelectedField({ height_cm: null }); return; } const p = Number(raw); const safe = Number.isFinite(p) && p >= 20 ? Math.min(500, p) : null; setCabHeightInput(safe != null ? String(safe) : ""); updateSelectedField({ height_cm: safe }); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-[var(--otzar-border-muted)] tabular-nums ${selectedDimLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                        </div>
                        <div>
                          <label htmlFor="map-sel-dividers" className="block text-[11px] font-medium mb-1">מחיצות פנימיות</label>
                          <input id="map-sel-dividers" type="number" min={0} max={20} disabled={selectedDimLocked} readOnly={selectedDimLocked} value={cabDividersInput} onFocus={() => { editingCabFieldRef.current = "dividers"; }} onChange={(e) => setCabDividersInput(e.target.value)} onBlur={() => { editingCabFieldRef.current = null; if (selectedDimLocked) return; const p = Math.round(Number(cabDividersInput)); const safe = Number.isFinite(p) && p >= 0 ? Math.min(20, p) : 0; setCabDividersInput(String(safe)); updateSelectedField({ internal_dividers: safe }); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-[var(--otzar-border-muted)] tabular-nums ${selectedDimLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                        </div>
                      </div>
                      <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>רוחב מדף נטו: <strong className="text-[var(--otzar-text)]">{liveMetrics.usableWidthCm} ס״מ</strong></span>
                        <span aria-hidden="true">·</span>
                        <span>גובה פנוי למדף: <strong className="text-[var(--otzar-text)]">{liveMetrics.usableShelfHeightCm != null ? `${liveMetrics.usableShelfHeightCm} ס״מ` : "גובה לא הוגדר"}</strong></span>
                      </div>
                    </div>
                  );
                })()}

                {/* Exact Distances in cm (Buffered Enter/onBlur Commit) */}
                {selectedMeasurements && (
                  <div className="pt-2.5 border-t border-[var(--otzar-border-muted)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 text-xs font-semibold text-[var(--otzar-text)]">
                        <span>מרחקים מדויקים בס״מ</span>
                        {selectedPosLocked && <Lock className="w-3 h-3 text-[var(--otzar-text-muted)]" />}
                      </span>
                      <span className="text-[10px] text-[var(--otzar-text-muted)]">
                        {selectedPosLocked ? t("map.positionLocked") : "Enter / יציאה מהשדה"}
                      </span>
                    </div>
                    {overlappingIds.has(selectedCab.id) && (
                      <div className="p-2 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-800 text-red-800 dark:text-red-300 text-[11px] flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>חפיפה זמנית עם ארון אחר — הזז מרחק או הפרד כשתסיים.</span>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        { key: "left", label: "מקיר שמאל (ס״מ)" },
                        { key: "right", label: "מקיר ימין (ס״מ)" },
                        { key: "top", label: "מקיר עליון (ס״מ)" },
                        { key: "bottom", label: "מקיר תחתון (ס״מ)" },
                      ] as const).map((f) => (
                        <div key={f.key}>
                          <label className="block text-[11px] font-medium mb-1">{f.label}</label>
                          <input type="number" min={0} step="any" disabled={selectedPosLocked} readOnly={selectedPosLocked} value={distInputs[f.key]} onFocus={() => { editingDistFieldRef.current = f.key; }} onChange={(e) => setDistInputs((p) => ({ ...p, [f.key]: e.target.value }))} onBlur={() => commitDistanceInput(f.key)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitDistanceInput(f.key); (e.target as HTMLInputElement).blur(); } }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-[var(--otzar-border-muted)] tabular-nums ${selectedPosLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                        </div>
                      ))}
                    </div>
                    {(selectedMeasurements.neighborLeft || selectedMeasurements.neighborRight || selectedMeasurements.neighborTop || selectedMeasurements.neighborBottom) && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        {selectedMeasurements.neighborLeft && (
                          <div>
                            <label className="block text-[11px] text-sky-700 dark:text-sky-300 font-medium mb-1">רווח משמאל (ארון {selectedMeasurements.neighborLeft.cabinetCode})</label>
                            <input type="number" min={0} step="any" disabled={selectedPosLocked} readOnly={selectedPosLocked} value={distInputs.nLeft} onFocus={() => { editingDistFieldRef.current = "nLeft"; }} onChange={(e) => setDistInputs((p) => ({ ...p, nLeft: e.target.value }))} onBlur={() => commitDistanceInput("nLeft")} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitDistanceInput("nLeft"); (e.target as HTMLInputElement).blur(); } }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-sky-300 dark:border-sky-800 tabular-nums ${selectedPosLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                          </div>
                        )}
                        {selectedMeasurements.neighborRight && (
                          <div>
                            <label className="block text-[11px] text-sky-700 dark:text-sky-300 font-medium mb-1">רווח מימין (ארון {selectedMeasurements.neighborRight.cabinetCode})</label>
                            <input type="number" min={0} step="any" disabled={selectedPosLocked} readOnly={selectedPosLocked} value={distInputs.nRight} onFocus={() => { editingDistFieldRef.current = "nRight"; }} onChange={(e) => setDistInputs((p) => ({ ...p, nRight: e.target.value }))} onBlur={() => commitDistanceInput("nRight")} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitDistanceInput("nRight"); (e.target as HTMLInputElement).blur(); } }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-sky-300 dark:border-sky-800 tabular-nums ${selectedPosLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                          </div>
                        )}
                        {selectedMeasurements.neighborTop && (
                          <div>
                            <label className="block text-[11px] text-sky-700 dark:text-sky-300 font-medium mb-1">רווח מלמעלה (ארון {selectedMeasurements.neighborTop.cabinetCode})</label>
                            <input type="number" min={0} step="any" disabled={selectedPosLocked} readOnly={selectedPosLocked} value={distInputs.nTop} onFocus={() => { editingDistFieldRef.current = "nTop"; }} onChange={(e) => setDistInputs((p) => ({ ...p, nTop: e.target.value }))} onBlur={() => commitDistanceInput("nTop")} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitDistanceInput("nTop"); (e.target as HTMLInputElement).blur(); } }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-sky-300 dark:border-sky-800 tabular-nums ${selectedPosLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                          </div>
                        )}
                        {selectedMeasurements.neighborBottom && (
                          <div>
                            <label className="block text-[11px] text-sky-700 dark:text-sky-300 font-medium mb-1">רווח מלמטה (ארון {selectedMeasurements.neighborBottom.cabinetCode})</label>
                            <input type="number" min={0} step="any" disabled={selectedPosLocked} readOnly={selectedPosLocked} value={distInputs.nBottom} onFocus={() => { editingDistFieldRef.current = "nBottom"; }} onChange={(e) => setDistInputs((p) => ({ ...p, nBottom: e.target.value }))} onBlur={() => commitDistanceInput("nBottom")} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitDistanceInput("nBottom"); (e.target as HTMLInputElement).blur(); } }} className={`w-full px-2.5 py-1 text-xs rounded-lg border border-sky-300 dark:border-sky-800 tabular-nums ${selectedPosLocked ? "bg-[var(--otzar-surface-alt)] opacity-60 cursor-not-allowed" : "bg-[var(--otzar-bg)]"}`} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Duplicate Cabinet */}
                <div className="pt-2.5 border-t border-[var(--otzar-border-muted)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={dupCopyBooks}
                        onChange={(e) => setDupCopyBooks(e.target.checked)}
                        className="rounded accent-[var(--otzar-accent)]"
                      />
                      <span>שכפל גם ספרים וברקודים</span>
                    </label>
                    <button
                      type="button"
                      disabled={duplicatingCab}
                      onClick={handleDuplicateCabinet}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-soft)] cursor-pointer disabled:opacity-50"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {duplicatingCab ? "משכפל..." : t("map.duplicateCabinet")}
                    </button>
                  </div>
                </div>

                {/* Shelf Actions & Capacity */}
                <div className="pt-2.5 border-t border-[var(--otzar-border-muted)] space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">מדפים וקיבולת</span>
                    <button
                      type="button"
                      disabled={runningShelfAction || selectedDimLocked}
                      onClick={handleAddShelfToSelected}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Plus className="w-3 h-3" />
                      הוסף מדף
                    </button>
                  </div>
                  {(() => {
                    const cabRep = shelvingReport?.cabinets.find((c) => c.id === selectedCab.id);
                    if (!cabRep) return null;
                    return (
                      <div className="space-y-1 max-h-28 overflow-y-auto pl-1">
                        {cabRep.shelves.filter((s) => s.shelfNumber > 0).map((sh) => {
                          const pct = Math.min(130, Number(sh.fillPercent) || 0);
                          return (
                            <div key={sh.shelfNumber} className="flex items-center gap-2 tabular-nums">
                              <span className="w-12 shrink-0 text-[var(--otzar-text-muted)]">מדף {sh.shelfNumber}</span>
                              <div className="flex-1 h-1.5 rounded-full bg-[var(--otzar-surface-alt)] overflow-hidden">
                                <div
                                  className={`h-full ${sh.isOverloaded ? "bg-red-500" : pct > 85 ? "bg-amber-500" : "bg-[var(--otzar-accent)]"}`}
                                  style={{ width: `${Math.min(100, pct)}%` }}
                                />
                              </div>
                              <span className={`w-10 text-left ${sh.isOverloaded ? "text-red-600 font-bold" : "text-[var(--otzar-text-muted)]"}`}>
                                {pct}%
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                  <div className="p-2.5 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] space-y-2">
                    <div className="font-semibold flex items-center gap-1">
                      <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                      <span>{t("map.duplicateShelf")}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={shelfActionMode}
                        onChange={(e) => setShelfActionMode(e.target.value as "move_books" | "copy_books")}
                        className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      >
                        <option value="move_books">העבר ספרים</option>
                        <option value="copy_books">שכפל עם ברקוד חדש</option>
                      </select>
                      <select
                        value={sourceShelfNum}
                        onChange={(e) => setSourceShelfNum(Number(e.target.value) || 1)}
                        className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                      >
                        {Array.from({ length: selectedCab.shelves_count || 5 }, (_, i) => i + 1).map((s) => (
                          <option key={s} value={s}>ממדף {s}</option>
                        ))}
                      </select>
                      <select
                        value={targetCabId || selectedCab.id}
                        onChange={(e) => setTargetCabId(Number(e.target.value))}
                        className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      >
                        {draftCabinets.map((c) => (
                          <option key={c.id} value={c.id}>לארון {c.code}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={25}
                        value={targetShelfNum}
                        onChange={(e) => setTargetShelfNum(Math.max(1, Number(e.target.value) || 1))}
                        placeholder="למדף"
                        className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={runningShelfAction}
                      onClick={handleRunShelfAction}
                      className="w-full py-1.5 rounded bg-[var(--otzar-accent)] text-white font-semibold hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
                    >
                      {runningShelfAction ? "מבצע..." : shelfActionMode === "copy_books" ? "שכפל מדף כעת" : "העבר מדף כעת"}
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--otzar-border-muted)] flex items-center justify-between">
                  <span className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
                    X: {Math.round(selectedCab.x)} · Y: {Math.round(selectedCab.y)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteCabinet(selectedCab.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    מחק ארון
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {reportOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            aria-label="סגור"
            tabIndex={-1}
            onClick={() => setReportOpen(false)}
            className="fixed inset-0 cursor-default bg-transparent"
          />
          <div className="relative z-10 w-full max-w-5xl rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-[var(--otzar-border-muted)] flex items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-[var(--otzar-accent)]" />
                  דוח מידוף ותפוסת ארונות
                </h3>
                <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
                  סיכום כמות ספרים, רוחב מדף מצטבר (לפי עובי שדרה במ״מ) והתפלגות גדלים בכל ארון ומדף.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={loadShelvingReport}
                  disabled={reportLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${reportLoading ? "animate-spin" : ""}`} />
                  רענן
                </button>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  className="p-2 rounded-lg hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] cursor-pointer"
                  aria-label="סגור דוח"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-sm">
              {reportError && (
                <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-xs">{reportError}</div>
              )}

              {reportLoading && !shelvingReport ? (
                <div className="py-12 text-center text-[var(--otzar-text-muted)]">מחשב נתוני מידוף...</div>
              ) : shelvingReport ? (
                <>
                  {shelvingReport.room && (
                    <div className="p-3.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
                      <span>מידות חדר: <strong className="text-[var(--otzar-text)]">{shelvingReport.room.length_m}מ׳ × {shelvingReport.room.width_m}מ׳ ({shelvingReport.room.areaSqm} מ״ר)</strong></span>
                      <span>שטח ארונות: <strong className="text-[var(--otzar-text)]">{shelvingReport.room.cabinetsFootprintSqm} מ״ר</strong></span>
                      <span>מעברים פנויים: <strong className="text-[var(--otzar-accent)]">{shelvingReport.room.aisleFreeSqm} מ״ר ({shelvingReport.room.aisleFreePercent}%)</strong></span>
                    </div>
                  )}

                  {/* Totals strip */}
                  <div className="grid grid-cols-2 md:grid-cols-5 divide-x divide-x-reverse divide-[var(--otzar-border-muted)] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)]">
                    <div className="p-3.5">
                      <div className="text-xs text-[var(--otzar-text-muted)]">סה״כ ספרים</div>
                      <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.totalBooks}</div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-xs text-[var(--otzar-text-muted)]">משויכים לארונות</div>
                      <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.assignedBooks}</div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-xs text-[var(--otzar-text-muted)]">ללא שיוך לארון</div>
                      <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.unassignedBooks}</div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-xs text-[var(--otzar-text-muted)]">רוחב מדף מתועד</div>
                      <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.totalThicknessCm} ס״מ</div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-xs text-[var(--otzar-text-muted)]">ללא מידת עובי</div>
                      <div className="text-xl font-bold tabular-nums mt-0.5">{shelvingReport.totals.missingThicknessCount}</div>
                    </div>
                  </div>

                  {/* Format breakdown */}
                  <div className="text-xs text-[var(--otzar-text-muted)] flex flex-wrap items-center gap-2 border-b border-[var(--otzar-border-muted)] pb-3">
                    <span className="font-semibold text-[var(--otzar-text)]">התפלגות גדלים:</span>
                    {Object.entries(shelvingReport.totals.formatBreakdown).map(([fmt, cnt], idx) => (
                      <React.Fragment key={fmt}>
                        {idx > 0 && <span aria-hidden="true">·</span>}
                        <span className="tabular-nums">
                          {fmt}: <strong className="text-[var(--otzar-text)]">{cnt}</strong>
                        </span>
                      </React.Fragment>
                    ))}
                  </div>

                  {/* Per-Cabinet Tables */}
                  {shelvingReport.cabinets.length === 0 ? (
                    <div className="py-8 text-center text-[var(--otzar-text-muted)]">אין ארונות מוגדרים במפה עדיין.</div>
                  ) : (
                    <div className="space-y-4">
                      {shelvingReport.cabinets.map((cab) => (
                        <div key={cab.id} className="rounded-xl border border-[var(--otzar-border-muted)] overflow-hidden">
                          <div className="px-4 py-2.5 bg-[var(--otzar-surface)] border-b border-[var(--otzar-border-muted)] flex flex-wrap items-center justify-between gap-2">
                            <div className="font-semibold flex flex-wrap items-center gap-2">
                              <span>ארון {cab.code}</span>
                              {cab.main_subject && (
                                <>
                                  <span aria-hidden="true" className="text-[var(--otzar-text-muted)]">·</span>
                                  <span className="text-[var(--otzar-text-muted)] font-normal">{cab.main_subject}</span>
                                </>
                              )}
                            </div>
                            <div className="text-xs text-[var(--otzar-text-muted)] tabular-nums flex flex-wrap items-center gap-2">
                              {cab.usableWidthCm != null && (
                                <>
                                  <span>מדף נטו: {cab.usableWidthCm} ס״מ</span>
                                  <span aria-hidden="true">·</span>
                                </>
                              )}
                              <span>{cab.usableShelfHeightCm != null ? `גובה מדף: ${cab.usableShelfHeightCm} ס״מ` : "גובה לא הוגדר"}</span>
                              <span aria-hidden="true">·</span>
                              <span>{cab.booksCount} ספרים</span>
                              <span aria-hidden="true">·</span>
                              <span>{cab.totalThicknessCm} ס״מ מתועדים</span>
                              <span aria-hidden="true">·</span>
                              <span>חסר עובי: {cab.missingThicknessCount}</span>
                            </div>
                          </div>

                          <table className="w-full text-xs text-right border-collapse">
                            <thead className="bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] border-b border-[var(--otzar-border-muted)]">
                              <tr>
                                <th className="py-2 px-3 font-medium">מדף</th>
                                <th className="py-2 px-3 font-medium">ספרים</th>
                                <th className="py-2 px-3 font-medium">רוחב מצטבר / תפוסה</th>
                                <th className="py-2 px-3 font-medium">עובי ממוצע</th>
                                <th className="py-2 px-3 font-medium">חסר עובי</th>
                                <th className="py-2 px-3 font-medium">גדלים</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--otzar-border-muted)]">
                              {cab.shelves.map((sh) => {
                                const fmtSummary = Object.entries(sh.formatCounts)
                                  .map(([f, c]) => `${f} (${c})`)
                                  .join(" · ");
                                return (
                                  <tr key={sh.shelfNumber} className="hover:bg-[var(--otzar-surface-alt)]/50">
                                    <td className="py-2 px-3 font-semibold tabular-nums">
                                      {sh.shelfNumber > 0 ? `מדף ${sh.shelfNumber}` : "ללא מדף"}
                                    </td>
                                    <td className="py-2 px-3 tabular-nums">{sh.booksCount}</td>
                                    <td className="py-2 px-3 tabular-nums">
                                      <span>{sh.totalThicknessCm} ס״מ</span>
                                      {sh.estimatedCapacityCm ? (
                                        <span className={`mr-1.5 ${sh.isOverloaded ? "text-red-600 font-bold" : "text-[var(--otzar-text-muted)]"}`}>
                                          / {sh.estimatedCapacityCm} ({sh.fillPercent ?? 0}%)
                                        </span>
                                      ) : null}
                                    </td>
                                    <td className="py-2 px-3 tabular-nums">
                                      {sh.avgThicknessMm != null ? `${sh.avgThicknessMm} מ״מ` : "—"}
                                    </td>
                                    <td className="py-2 px-3 tabular-nums">{sh.missingThicknessCount}</td>
                                    <td className="py-2 px-3 text-[var(--otzar-text-muted)] tabular-nums">{fmtSummary || "—"}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {smartOpen && (
        <SmartShelfOrganizerModal
          onClose={() => setSmartOpen(false)}
          onMovesApplied={async () => {
            await onReload();
            await loadShelvingReport();
          }}
        />
      )}
    </div>
  );
};
