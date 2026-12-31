import React from "react";
import { AlertTriangle, ArrowLeftRight, Copy, Lock, Plus, RotateCw, Trash2, Unlock } from "lucide-react";
import type { StringsTranslateFn } from "../../../../shared/strings/engine.ts";
import type { CabinetRow, ShelvingReport, UnifiedShelfRow } from "../../types.ts";
import { ShelfOverflowConfigSection } from "./ShelfOverflowConfigSection.tsx";
import { computeCabinetCapacityMetrics, parseSideWallMode, type CabinetCapacityDefaults } from "../../lib/torahUtils.ts";
import { SideWallModeSelector } from "./SideWallModeSelector.tsx";
import type { SelectedMeasurements } from "./mapGeometryUtils.ts";

export interface DistInputsState {
  left: string;
  right: string;
  top: string;
  bottom: string;
  nLeft: string;
  nRight: string;
  nTop: string;
  nBottom: string;
}

export type CabFieldEditingKey = "shelves" | "width" | "depth" | "wall_thick" | "shelf_thick" | "height" | "dividers" | null;

interface CabinetInspectorPanelProps {
  selectedCab: CabinetRow | null;
  selectedPosLocked: boolean;
  selectedDimLocked: boolean;
  draftCabinets: CabinetRow[];
  canvasW: number;
  canvasH: number;
  pxPerCm: number;
  thicknessDefaults?: CabinetCapacityDefaults;
  editingCabFieldRef: React.MutableRefObject<CabFieldEditingKey>;
  cabShelvesInput: string;
  setCabShelvesInput: (v: string) => void;
  cabWidthInput: string;
  setCabWidthInput: (v: string) => void;
  cabDepthInput: string;
  setCabDepthInput: (v: string) => void;
  cabWallThickInput: string;
  setCabWallThickInput: (v: string) => void;
  cabShelfThickInput: string;
  setCabShelfThickInput: (v: string) => void;
  cabHeightInput: string;
  setCabHeightInput: (v: string) => void;
  cabDividersInput: string;
  setCabDividersInput: (v: string) => void;
  selectedMeasurements: SelectedMeasurements | null;
  overlappingIds: Set<number>;
  distInputs: DistInputsState;
  setDistInputs: React.Dispatch<React.SetStateAction<DistInputsState>>;
  editingDistFieldRef: React.MutableRefObject<keyof DistInputsState | null>;
  commitDistanceInput: (field: keyof DistInputsState) => void;
  updateSelectedField: (patch: Partial<CabinetRow>) => void;
  updateCabinetFieldById: (id: number, patch: Partial<CabinetRow>) => void;
  flushInspectorTextRef?: React.MutableRefObject<(() => { id: number; patch: Partial<CabinetRow> } | null) | null>;
  dupCopyBooks: boolean;
  setDupCopyBooks: (v: boolean) => void;
  duplicatingCab: boolean;
  handleDuplicateCabinet: () => void;
  runningShelfAction: boolean;
  handleAddShelfToSelected: () => void;
  shelvingReport: ShelvingReport | null;
  shelfActionMode: "move_books" | "copy_books";
  setShelfActionMode: (v: "move_books" | "copy_books") => void;
  sourceShelfNum: number;
  setSourceShelfNum: (v: number) => void;
  targetCabId: number;
  setTargetCabId: (v: number) => void;
  targetShelfNum: number;
  setTargetShelfNum: (v: number) => void;
  handleRunShelfAction: () => void;
  cabinetShelves?: UnifiedShelfRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  handleDeleteCabinet: (id: number) => void;
  t: StringsTranslateFn;
}

export const CabinetInspectorPanel: React.FC<CabinetInspectorPanelProps> = React.memo(({
  selectedCab,
  selectedPosLocked,
  selectedDimLocked,
  draftCabinets,
  canvasW,
  canvasH,
  pxPerCm,
  thicknessDefaults,
  editingCabFieldRef,
  cabShelvesInput,
  setCabShelvesInput,
  cabWidthInput,
  setCabWidthInput,
  cabDepthInput,
  setCabDepthInput,
  cabWallThickInput,
  setCabWallThickInput,
  cabShelfThickInput,
  setCabShelfThickInput,
  cabHeightInput,
  setCabHeightInput,
  cabDividersInput,
  setCabDividersInput,
  selectedMeasurements,
  overlappingIds,
  distInputs,
  setDistInputs,
  editingDistFieldRef,
  commitDistanceInput,
  updateSelectedField,
  updateCabinetFieldById,
  flushInspectorTextRef,
  dupCopyBooks,
  setDupCopyBooks,
  duplicatingCab,
  handleDuplicateCabinet,
  runningShelfAction,
  handleAddShelfToSelected,
  shelvingReport,
  shelfActionMode,
  setShelfActionMode,
  sourceShelfNum,
  setSourceShelfNum,
  targetCabId,
  setTargetCabId,
  targetShelfNum,
  setTargetShelfNum,
  handleRunShelfAction,
  cabinetShelves,
  onRefreshCabinetShelves,
  handleDeleteCabinet,
  t,
}) => {
  const [cabCodeInput, setCabCodeInput] = React.useState(selectedCab?.code ?? "");
  const [cabSubjectInput, setCabSubjectInput] = React.useState(selectedCab?.main_subject ?? "");
  const editingCodeRef = React.useRef(false);
  const editingSubjectRef = React.useRef(false);
  const pendingTextRef = React.useRef<{
    id: number;
    code: string;
    origCode: string;
    subject: string;
    origSubject: string;
  } | null>(
    selectedCab
      ? {
          id: selectedCab.id,
          code: selectedCab.code,
          origCode: selectedCab.code,
          subject: selectedCab.main_subject,
          origSubject: selectedCab.main_subject,
        }
      : null
  );
  const prevCabIdRef = React.useRef<number | null>(selectedCab?.id ?? null);

  React.useEffect(() => {
    const prevId = prevCabIdRef.current;
    const nextId = selectedCab?.id ?? null;
    if (prevId !== null && prevId !== nextId && pendingTextRef.current && pendingTextRef.current.id === prevId) {
      const p = pendingTextRef.current;
      const diff: Partial<CabinetRow> = {};
      if (p.code !== p.origCode) diff.code = p.code;
      if (p.subject !== p.origSubject) diff.main_subject = p.subject;
      if (Object.keys(diff).length > 0) {
        updateCabinetFieldById(prevId, diff);
      }
      editingCodeRef.current = false;
      editingSubjectRef.current = false;
    }
    prevCabIdRef.current = nextId;

    if (!selectedCab) {
      pendingTextRef.current = null;
      setCabCodeInput("");
      setCabSubjectInput("");
      return;
    }

    if (prevId !== selectedCab.id) {
      pendingTextRef.current = {
        id: selectedCab.id,
        code: selectedCab.code,
        origCode: selectedCab.code,
        subject: selectedCab.main_subject,
        origSubject: selectedCab.main_subject,
      };
      setCabCodeInput(selectedCab.code);
      setCabSubjectInput(selectedCab.main_subject);
    } else {
      if (!editingCodeRef.current) {
        setCabCodeInput(selectedCab.code);
        if (pendingTextRef.current) {
          pendingTextRef.current.code = selectedCab.code;
          pendingTextRef.current.origCode = selectedCab.code;
        }
      } else if (pendingTextRef.current) {
        pendingTextRef.current.origCode = selectedCab.code;
      }
      if (!editingSubjectRef.current) {
        setCabSubjectInput(selectedCab.main_subject);
        if (pendingTextRef.current) {
          pendingTextRef.current.subject = selectedCab.main_subject;
          pendingTextRef.current.origSubject = selectedCab.main_subject;
        }
      } else if (pendingTextRef.current) {
        pendingTextRef.current.origSubject = selectedCab.main_subject;
      }
    }
  }, [selectedCab?.id, selectedCab?.code, selectedCab?.main_subject, updateCabinetFieldById]);

  React.useEffect(() => {
    if (!flushInspectorTextRef) return;
    flushInspectorTextRef.current = () => {
      const p = pendingTextRef.current;
      if (!p) return null;
      const diff: Partial<CabinetRow> = {};
      if (p.code !== p.origCode) diff.code = p.code;
      if (p.subject !== p.origSubject) diff.main_subject = p.subject;
      editingCodeRef.current = false;
      editingSubjectRef.current = false;
      if (Object.keys(diff).length === 0) return null;
      p.origCode = p.code;
      p.origSubject = p.subject;
      return { id: p.id, patch: diff };
    };
    return () => {
      flushInspectorTextRef.current = null;
    };
  }, [flushInspectorTextRef]);

  return (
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
                value={cabCodeInput}
                onFocus={() => {
                  editingCodeRef.current = true;
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setCabCodeInput(val);
                  if (pendingTextRef.current && selectedCab && pendingTextRef.current.id === selectedCab.id) {
                    pendingTextRef.current.code = val;
                  }
                }}
                onBlur={() => {
                  editingCodeRef.current = false;
                  if (selectedCab && cabCodeInput !== selectedCab.code) {
                    if (pendingTextRef.current && pendingTextRef.current.id === selectedCab.id) {
                      pendingTextRef.current.origCode = cabCodeInput;
                    }
                    updateCabinetFieldById(selectedCab.id, { code: cabCodeInput });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && selectedCab) {
                    e.preventDefault();
                    editingCodeRef.current = false;
                    if (cabCodeInput !== selectedCab.code) {
                      if (pendingTextRef.current && pendingTextRef.current.id === selectedCab.id) {
                        pendingTextRef.current.origCode = cabCodeInput;
                      }
                      updateCabinetFieldById(selectedCab.id, { code: cabCodeInput });
                    }
                    e.currentTarget.blur();
                  }
                }}
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
            </div>
            <div>
              <label htmlFor="map-sel-cab-subject" className="block text-xs font-medium mb-1">נושא / תיאור</label>
              <input
                id="map-sel-cab-subject"
                type="text"
                value={cabSubjectInput}
                onFocus={() => {
                  editingSubjectRef.current = true;
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setCabSubjectInput(val);
                  if (pendingTextRef.current && selectedCab && pendingTextRef.current.id === selectedCab.id) {
                    pendingTextRef.current.subject = val;
                  }
                }}
                onBlur={() => {
                  editingSubjectRef.current = false;
                  if (selectedCab && cabSubjectInput !== selectedCab.main_subject) {
                    if (pendingTextRef.current && pendingTextRef.current.id === selectedCab.id) {
                      pendingTextRef.current.origSubject = cabSubjectInput;
                    }
                    updateCabinetFieldById(selectedCab.id, { main_subject: cabSubjectInput });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && selectedCab) {
                    e.preventDefault();
                    editingSubjectRef.current = false;
                    if (cabSubjectInput !== selectedCab.main_subject) {
                      if (pendingTextRef.current && pendingTextRef.current.id === selectedCab.id) {
                        pendingTextRef.current.origSubject = cabSubjectInput;
                      }
                      updateCabinetFieldById(selectedCab.id, { main_subject: cabSubjectInput });
                    }
                    e.currentTarget.blur();
                  }
                }}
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
              const leftWallMode = parseSideWallMode(selectedCab.left_wall_mode);
              const rightWallMode = parseSideWallMode(selectedCab.right_wall_mode);
              const liveMetrics = computeCabinetCapacityMetrics({
                width_cm: effWidthCm,
                height_cm: selectedCab.height_cm,
                shelves_count: selectedCab.shelves_count,
                wall_thickness_cm: selectedCab.wall_thickness_cm,
                shelf_thickness_cm: selectedCab.shelf_thickness_cm,
                internal_dividers: selectedCab.internal_dividers,
                left_wall_mode: leftWallMode,
                right_wall_mode: rightWallMode,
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
                  <SideWallModeSelector
                    leftWallMode={selectedCab.left_wall_mode}
                    rightWallMode={selectedCab.right_wall_mode}
                    netInternalWidthCm={liveMetrics.usableWidthCm}
                    disabled={selectedDimLocked}
                    onChangeLeft={(mode) => updateSelectedField({ left_wall_mode: mode })}
                    onChangeRight={(mode) => updateSelectedField({ right_wall_mode: mode })}
                    t={t}
                  />
                  <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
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
                              className={`h-full ${sh.isOverloaded ? "bg-red-500" : sh.needsRemeasure || pct > 85 ? "bg-amber-500" : "bg-[var(--otzar-accent)]"}`}
                              style={{ width: `${Math.min(100, pct)}%` }}
                            />
                          </div>
                          {sh.needsRemeasure && (
                            <span
                              title={`נוספו ${sh.staleAdditionsCount ?? 0} ספרים מאז המדידה — מדף לבדיקה חוזרת`}
                              className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 shrink-0"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              <span>+{sh.staleAdditionsCount ?? 0}</span>
                            </span>
                          )}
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

            <ShelfOverflowConfigSection
              selectedCab={selectedCab}
              draftCabinets={draftCabinets}
              cabinetShelves={cabinetShelves}
              cabinetReport={shelvingReport?.cabinets.find((c) => c.id === selectedCab.id) ?? null}
              onRefreshCabinetShelves={onRefreshCabinetShelves}
            />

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
  );
});
