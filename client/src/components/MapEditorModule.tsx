import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Save, CheckCircle2, BarChart3, Sparkles, Ruler, AlertTriangle } from "lucide-react";
import type { CabinetRow, MapEntrance, RoomDimensions, ShelvingReport, UnifiedShelfRow } from "../types.ts";
import { adaptCabinetsToCanvas, DEFAULT_ENTRANCE, getRoomCanvasSize, getSourceCanvasForCabinets } from "./LibraryMap2D.tsx";
const SmartShelfOrganizerModal = lazy(() =>
  import("./SmartShelfOrganizerModal.tsx").then((m) => ({ default: m.SmartShelfOrganizerModal }))
);
import { useStrings } from "../lib/stringsContext.tsx";
import type { CabinetCapacityDefaults } from "../lib/torahUtils.ts";
import { getSharedWallPairOverlapDirections } from "../../../shared/torah/cabinetCapacity.ts";
import {
  analyzeCabinetPairOverlap,
  applyMagneticSnap,
  clampRotatedCabinet,
  collectSharedOverlapSeams,
  collectSnapGuides,
  computeSelectedMeasurements,
  findFreeSpotInRoom,
  formatCmFromPx,
  getRoomBounds,
  isCabDimensionsLocked,
  isCabPositionLocked,
  pushOutOfOverlaps,
  resolveNonOverlappingMove,
  snapVal,
  totalOverlapWithOthers,
  type MapOverlapContext,
  type ResizeDir,
} from "./map/mapGeometryUtils.ts";
import { MapToolbarAndAddForm } from "./map/MapToolbarAndAddForm.tsx";
import { MapCanvasStage } from "./map/MapCanvasStage.tsx";
import { CabinetInspectorPanel, type CabFieldEditingKey, type DistInputsState } from "./map/CabinetInspectorPanel.tsx";
import { ShelvingReportModal } from "./map/ShelvingReportModal.tsx";

const ShelfCalibrationModal = lazy(() => import("./shelfAudit/ShelfCalibrationModal.tsx"));

interface MapEditorModuleProps {
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  entrance?: MapEntrance;
  roomDimensions?: RoomDimensions;
  thicknessDefaults?: CabinetCapacityDefaults;
  onReload: () => Promise<void>;
  onReloadMap?: (codeChanged: boolean) => Promise<void>;
}

export const MapEditorModule: React.FC<MapEditorModuleProps> = ({ cabinets, cabinetShelves, onRefreshCabinetShelves, entrance, roomDimensions, thicknessDefaults, onReload, onReloadMap }) => {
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
  const editingCabFieldRef = useRef<CabFieldEditingKey>(null);
  const [showRulers, setShowRulers] = useState<boolean>(true);
  const [distInputs, setDistInputs] = useState<DistInputsState>({ left: "", right: "", top: "", bottom: "", nLeft: "", nRight: "", nTop: "", nBottom: "" });
  const editingDistFieldRef = useRef<keyof DistInputsState | null>(null);
  const cabinetFrameRef = useRef<{ w: number; h: number }>({ w: initialTargetCanvas.canvasW, h: initialTargetCanvas.canvasH });
  const flushInspectorTextRef = useRef<(() => { id: number; patch: Partial<CabinetRow> } | null) | null>(null);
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
  const [calibrationOpen, setCalibrationOpen] = useState(false);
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
  const mapOverlapCtx: MapOverlapContext = { pxPerCm, thicknessDefaults };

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
      const startOverlap = totalOverlapWithOthers(startCab, others, mapOverlapCtx);
      const nextOverlap = totalOverlapWithOthers(nextCand, others, mapOverlapCtx);

      if (snapEnabled && startOverlap <= 0 && nextOverlap > 0) {
        setSnapGuides(collectSnapGuides(dragRef.current.lastValidCab, others, roomBounds, mapOverlapCtx));
        return;
      }

      dragRef.current.lastValidCab = nextCand;
      setSnapGuides(snapEnabled ? collectSnapGuides(nextCand, others, roomBounds, mapOverlapCtx) : { x: [], y: [] });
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
      const snapped = applyMagneticSnap(rawCandidate, others, roomBounds, mapOverlapCtx);
      finalPos = resolveNonOverlappingMove(
        { ...currentCab, x: snapped.x, y: snapped.y },
        lastValidCab,
        others,
        roomBounds,
        mapOverlapCtx
      );
      const finalCab = { ...currentCab, x: finalPos.x, y: finalPos.y };
      setSnapGuides(collectSnapGuides(finalCab, others, roomBounds, mapOverlapCtx));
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

  const updateCabinetFieldById = React.useCallback((cabId: number, patch: Partial<CabinetRow>) => {
    setDraftCabinets((prev) => {
      const others = prev.filter((c) => c.id !== cabId);
      return prev.map((c) => {
        if (c.id !== cabId) return c;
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
          delete safePatch.left_wall_mode;
          delete safePatch.right_wall_mode;
          delete safePatch.shelves_count;
        }
        const merged = { ...c, ...safePatch };
        if (isCabPositionLocked(merged)) {
          return { ...merged, x: c.x, y: c.y };
        }
        const clamped = clampRotatedCabinet(merged, merged.x, merged.y, roomBounds);
        if (
          snapEnabled &&
          ("rotation" in safePatch || "width" in safePatch || "height" in safePatch || "width_cm" in safePatch || "depth_cm" in safePatch || "left_wall_mode" in safePatch || "right_wall_mode" in safePatch || "wall_thickness_cm" in safePatch)
        ) {
          const resolved = resolveNonOverlappingMove({ ...merged, x: clamped.x, y: clamped.y }, c, others, roomBounds, mapOverlapCtx);
          return { ...merged, x: resolved.x, y: resolved.y };
        }
        return { ...merged, x: clamped.x, y: clamped.y };
      });
    });
  }, [roomBounds.minX, roomBounds.maxX, roomBounds.minY, roomBounds.maxY, snapEnabled, pxPerCm, thicknessDefaults?.default_wall_thickness_cm]);

  const updateSelectedField = React.useCallback((patch: Partial<CabinetRow>) => {
    if (!selectedId) return;
    updateCabinetFieldById(selectedId, patch);
  }, [selectedId, updateCabinetFieldById]);

  const flushPendingCabinetText = (): CabinetRow[] => {
    const pending = flushInspectorTextRef.current?.();
    if (!pending) return draftCabinets;
    const updated = draftCabinets.map((c) =>
      c.id === pending.id ? { ...c, ...pending.patch } : c
    );
    setDraftCabinets(updated);
    return updated;
  };

  const handleResolveAllOverlaps = () => {
    setDraftCabinets((prev) => {
      const placed: CabinetRow[] = prev.filter(isCabPositionLocked);
      return prev.map((c) => {
        if (isCabPositionLocked(c)) return c;
        const cl = clampRotatedCabinet(c, c.x, c.y, roomBounds);
        const cand = { ...c, x: cl.x, y: cl.y };
        if (totalOverlapWithOthers(cand, placed, mapOverlapCtx) <= 0.5) {
          placed.push(cand);
          return cand;
        }
        const pushed = pushOutOfOverlaps(cand, placed, roomBounds, mapOverlapCtx);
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
      const sourceCabinets = flushPendingCabinetText();
      const codeChanged =
        sourceCabinets.length !== cabinets.length ||
        sourceCabinets.some((sc) => {
          const orig = cabinets.find((oc) => oc.id === sc.id);
          return !orig || orig.code !== sc.code;
        });
      const roundedCabinets = sourceCabinets.map((c) => {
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
      await (onReloadMap ? onReloadMap(codeChanged) : onReload());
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
      await (onReloadMap ? onReloadMap(true) : onReload());
    } catch (err: any) {
      setError(err?.message || "שגיאה בהוספת ארון");
    }
  };

  const handleDeleteCabinet = async (id: number) => {
    setError(null);
    const res = await fetch("/api/cabinets/" + id, { method: "DELETE" });
    if (res.ok) {
      setNotice("הארון הוסר מהמפה.");
      await (onReloadMap ? onReloadMap(true) : onReload());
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
        if (snapEnabled && totalOverlapWithOthers(cand, placed, mapOverlapCtx) > 0.5) {
          const pushed = pushOutOfOverlaps(cand, placed, roomBounds, mapOverlapCtx);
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
    flushPendingCabinetText();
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
      await (onReloadMap ? onReloadMap(true) : onReload());
      await loadShelvingReport();
    } catch (err: any) {
      setError(err?.message || "שגיאה בשכפול ארון");
    } finally {
      setDuplicatingCab(false);
    }
  };

  const handleAddShelfToSelected = async () => {
    if (!selectedCab || isCabDimensionsLocked(selectedCab)) return;
    flushPendingCabinetText();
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
      await (onReloadMap ? onReloadMap(false) : onReload());
      await loadShelvingReport();
    } catch (err: any) {
      setError(err?.message || "שגיאה בהוספת מדף");
    } finally {
      setRunningShelfAction(false);
    }
  };

  const handleRunShelfAction = async () => {
    if (!selectedCab) return;
    flushPendingCabinetText();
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
    return computeSelectedMeasurements(selectedCab, draftCabinets.filter((c) => c.id !== selectedCab.id), roomBounds, mapOverlapCtx);
  }, [selectedCab, draftCabinets, roomBounds.minX, roomBounds.maxX, roomBounds.minY, roomBounds.maxY, pxPerCm, thicknessDefaults?.default_wall_thickness_cm]);

  useEffect(() => {
    if (!selectedMeasurements) {
      setDistInputs({ left: "", right: "", top: "", bottom: "", nLeft: "", nRight: "", nTop: "", nBottom: "" });
      return;
    }
    setDistInputs((prev) => ({
      left: editingDistFieldRef.current === "left" ? prev.left : formatCmFromPx(selectedMeasurements.wallLeftPx, pxPerCm),
      right: editingDistFieldRef.current === "right" ? prev.right : formatCmFromPx(selectedMeasurements.wallRightPx, pxPerCm),
      top: editingDistFieldRef.current === "top" ? prev.top : formatCmFromPx(selectedMeasurements.wallTopPx, pxPerCm),
      bottom: editingDistFieldRef.current === "bottom" ? prev.bottom : formatCmFromPx(selectedMeasurements.wallBottomPx, pxPerCm),
      nLeft: editingDistFieldRef.current === "nLeft" ? prev.nLeft : selectedMeasurements.neighborLeft ? formatCmFromPx(selectedMeasurements.neighborLeft.gapPx, pxPerCm) : "",
      nRight: editingDistFieldRef.current === "nRight" ? prev.nRight : selectedMeasurements.neighborRight ? formatCmFromPx(selectedMeasurements.neighborRight.gapPx, pxPerCm) : "",
      nTop: editingDistFieldRef.current === "nTop" ? prev.nTop : selectedMeasurements.neighborTop ? formatCmFromPx(selectedMeasurements.neighborTop.gapPx, pxPerCm) : "",
      nBottom: editingDistFieldRef.current === "nBottom" ? prev.nBottom : selectedMeasurements.neighborBottom ? formatCmFromPx(selectedMeasurements.neighborBottom.gapPx, pxPerCm) : "",
    }));
  }, [selectedMeasurements, pxPerCm]);

  const commitDistanceInput = (field: keyof DistInputsState) => {
    editingDistFieldRef.current = null;
    if (!selectedCab || !selectedMeasurements || isCabPositionLocked(selectedCab)) return;
    const raw = distInputs[field].trim();
    if (raw === "") {
      setDistInputs((p) => ({
        ...p,
        [field]:
          field === "left" ? formatCmFromPx(selectedMeasurements.wallLeftPx, pxPerCm) :
          field === "right" ? formatCmFromPx(selectedMeasurements.wallRightPx, pxPerCm) :
          field === "top" ? formatCmFromPx(selectedMeasurements.wallTopPx, pxPerCm) :
          field === "bottom" ? formatCmFromPx(selectedMeasurements.wallBottomPx, pxPerCm) :
          field === "nLeft" && selectedMeasurements.neighborLeft ? formatCmFromPx(selectedMeasurements.neighborLeft.gapPx, pxPerCm) :
          field === "nRight" && selectedMeasurements.neighborRight ? formatCmFromPx(selectedMeasurements.neighborRight.gapPx, pxPerCm) :
          field === "nTop" && selectedMeasurements.neighborTop ? formatCmFromPx(selectedMeasurements.neighborTop.gapPx, pxPerCm) :
          field === "nBottom" && selectedMeasurements.neighborBottom ? formatCmFromPx(selectedMeasurements.neighborBottom.gapPx, pxPerCm) : "",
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
    else if (field === "nLeft" && selectedMeasurements.neighborLeft) {
      const nCab = draftCabinets.find((c) => c.id === selectedMeasurements.neighborLeft?.cabinetId);
      const ov = snapEnabled && dPx === 0 && nCab ? getSharedWallPairOverlapDirections(selectedCab, nCab, pxPerCm, thicknessDefaults).rightOfOtherPx : 0;
      targetX = selectedMeasurements.neighborLeft.bounds.right - ov + dPx + bS.effW / 2 - selectedCab.width / 2;
    }
    else if (field === "nRight" && selectedMeasurements.neighborRight) {
      const nCab = draftCabinets.find((c) => c.id === selectedMeasurements.neighborRight?.cabinetId);
      const ov = snapEnabled && dPx === 0 && nCab ? getSharedWallPairOverlapDirections(selectedCab, nCab, pxPerCm, thicknessDefaults).leftOfOtherPx : 0;
      targetX = selectedMeasurements.neighborRight.bounds.left + ov - dPx - bS.effW / 2 - selectedCab.width / 2;
    }
    else if (field === "nTop" && selectedMeasurements.neighborTop) {
      const nCab = draftCabinets.find((c) => c.id === selectedMeasurements.neighborTop?.cabinetId);
      const ov = snapEnabled && dPx === 0 && nCab ? getSharedWallPairOverlapDirections(selectedCab, nCab, pxPerCm, thicknessDefaults).belowOtherPx : 0;
      targetY = selectedMeasurements.neighborTop.bounds.bottom - ov + dPx + bS.effH / 2 - selectedCab.height / 2;
    }
    else if (field === "nBottom" && selectedMeasurements.neighborBottom) {
      const nCab = draftCabinets.find((c) => c.id === selectedMeasurements.neighborBottom?.cabinetId);
      const ov = snapEnabled && dPx === 0 && nCab ? getSharedWallPairOverlapDirections(selectedCab, nCab, pxPerCm, thicknessDefaults).aboveOtherPx : 0;
      targetY = selectedMeasurements.neighborBottom.bounds.top + ov - dPx - bS.effH / 2 - selectedCab.height / 2;
    }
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
  const overlappingIds = React.useMemo(() => {
    const ids = new Set<number>();
    for (let i = 0; i < draftCabinets.length; i++) {
      for (let j = i + 1; j < draftCabinets.length; j++) {
        if (analyzeCabinetPairOverlap(draftCabinets[i], draftCabinets[j], mapOverlapCtx).excessArea > 0) {
          ids.add(draftCabinets[i].id);
          ids.add(draftCabinets[j].id);
        }
      }
    }
    return ids;
  }, [draftCabinets, pxPerCm, thicknessDefaults?.default_wall_thickness_cm]);
  const sharedOverlapSeams = React.useMemo(
    () => collectSharedOverlapSeams(draftCabinets, { pxPerCm, thicknessDefaults }),
    [draftCabinets, pxPerCm, thicknessDefaults?.default_wall_thickness_cm]
  );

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
            onClick={() => setCalibrationOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold border border-[var(--otzar-border)] bg-[var(--otzar-surface)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer whitespace-nowrap"
          >
            <Ruler className="w-4 h-4 text-[var(--otzar-accent)]" />
            {t("mobile.shelfCalibrationOpenBtn")}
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
        <div className="fixed bottom-4 left-4 z-40 max-w-lg shadow-lg flex items-center gap-2 p-3 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="fixed bottom-4 left-4 z-40 max-w-lg shadow-lg p-3 rounded-xl border border-red-300 bg-red-50 text-red-800 text-sm">{error}</div>
      )}

      <MapToolbarAndAddForm
        lengthInput={lengthInput}
        setLengthInput={setLengthInput}
        widthInput={widthInput}
        setWidthInput={setWidthInput}
        draftRoom={draftRoom}
        applyDraftRoomDimensions={applyDraftRoomDimensions}
        roomAreaSqm={roomAreaSqm}
        cabFootprintSqm={cabFootprintSqm}
        aisleFreePct={aisleFreePct}
        snapEnabled={snapEnabled}
        setSnapEnabled={setSnapEnabled}
        showRulers={showRulers}
        setShowRulers={setShowRulers}
        handleScaleMapFromCm={handleScaleMapFromCm}
        newCode={newCode}
        setNewCode={setNewCode}
        newSubject={newSubject}
        setNewSubject={setNewSubject}
        newShelves={newShelves}
        setNewShelves={setNewShelves}
        newWidthCm={newWidthCm}
        setNewWidthCm={setNewWidthCm}
        newDepthCm={newDepthCm}
        setNewDepthCm={setNewDepthCm}
        handleAddCabinet={handleAddCabinet}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <div className="lg:col-span-2 lg:sticky lg:top-3 lg:self-start min-w-0">
          <MapCanvasStage
          svgRef={svgRef}
          canvasW={canvasW}
          canvasH={canvasH}
          pxPerCm={pxPerCm}
          roomBounds={roomBounds}
          draftEntrance={draftEntrance}
          draftCabinets={draftCabinets}
          selectedId={selectedId}
          overlappingIds={overlappingIds}
          sharedOverlapSeams={sharedOverlapSeams}
          snapGuides={snapGuides}
          showRulers={showRulers}
          selectedMeasurements={selectedMeasurements}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onCabinetPointerDown={handlePointerDown}
          onResizePointerDown={handleResizePointerDown}
          onEntrancePointerDown={handleEntrancePointerDown}
          t={t}
        />

        </div>
        <div className="lg:sticky lg:top-3 lg:self-start lg:max-h-[calc(100vh-124px)] lg:overflow-y-auto lg:pl-1 lg:pb-2 min-w-0">
          <CabinetInspectorPanel
          selectedCab={selectedCab}
          selectedPosLocked={selectedPosLocked}
          selectedDimLocked={selectedDimLocked}
          draftCabinets={draftCabinets}
          canvasW={canvasW}
          canvasH={canvasH}
          pxPerCm={pxPerCm}
          thicknessDefaults={thicknessDefaults}
          editingCabFieldRef={editingCabFieldRef}
          cabShelvesInput={cabShelvesInput}
          setCabShelvesInput={setCabShelvesInput}
          cabWidthInput={cabWidthInput}
          setCabWidthInput={setCabWidthInput}
          cabDepthInput={cabDepthInput}
          setCabDepthInput={setCabDepthInput}
          cabWallThickInput={cabWallThickInput}
          setCabWallThickInput={setCabWallThickInput}
          cabShelfThickInput={cabShelfThickInput}
          setCabShelfThickInput={setCabShelfThickInput}
          cabHeightInput={cabHeightInput}
          setCabHeightInput={setCabHeightInput}
          cabDividersInput={cabDividersInput}
          setCabDividersInput={setCabDividersInput}
          selectedMeasurements={selectedMeasurements}
          overlappingIds={overlappingIds}
          distInputs={distInputs}
          setDistInputs={setDistInputs}
          editingDistFieldRef={editingDistFieldRef}
          commitDistanceInput={commitDistanceInput}
          updateSelectedField={updateSelectedField}
          updateCabinetFieldById={updateCabinetFieldById}
          flushInspectorTextRef={flushInspectorTextRef}
          dupCopyBooks={dupCopyBooks}
          setDupCopyBooks={setDupCopyBooks}
          duplicatingCab={duplicatingCab}
          handleDuplicateCabinet={handleDuplicateCabinet}
          runningShelfAction={runningShelfAction}
          handleAddShelfToSelected={handleAddShelfToSelected}
          shelvingReport={shelvingReport}
          shelfActionMode={shelfActionMode}
          setShelfActionMode={setShelfActionMode}
          sourceShelfNum={sourceShelfNum}
          setSourceShelfNum={setSourceShelfNum}
          targetCabId={targetCabId}
          setTargetCabId={setTargetCabId}
          targetShelfNum={targetShelfNum}
          setTargetShelfNum={setTargetShelfNum}
          handleRunShelfAction={handleRunShelfAction}
          cabinetShelves={cabinetShelves}
          onRefreshCabinetShelves={onRefreshCabinetShelves}
          handleDeleteCabinet={handleDeleteCabinet}
          t={t}
          />
        </div>
      </div>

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

      {reportOpen && (
        <ShelvingReportModal
          shelvingReport={shelvingReport}
          reportLoading={reportLoading}
          reportError={reportError}
          onRefresh={() => void loadShelvingReport()}
          onClose={() => setReportOpen(false)}
        />
      )}

      {smartOpen && (
        <Suspense fallback={null}>
          <SmartShelfOrganizerModal
            onClose={() => setSmartOpen(false)}
            onMovesApplied={async () => {
              await onReload();
              await loadShelvingReport();
            }}
          />
        </Suspense>
      )}
      {calibrationOpen && (
        <Suspense fallback={null}>
          <ShelfCalibrationModal
            cabinets={cabinets}
            onClose={() => setCalibrationOpen(false)}
            onApplied={async () => {
              await onReload();
              await loadShelvingReport();
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
