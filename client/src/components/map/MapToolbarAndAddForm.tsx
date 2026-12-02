import React from "react";
import { AlertTriangle, Magnet, Plus, Ruler } from "lucide-react";
import type { RoomDimensions } from "../../types.ts";

interface MapToolbarAndAddFormProps {
  lengthInput: string;
  setLengthInput: (v: string) => void;
  widthInput: string;
  setWidthInput: (v: string) => void;
  draftRoom: RoomDimensions;
  applyDraftRoomDimensions: (nextRoom: RoomDimensions) => void;
  roomAreaSqm: number;
  cabFootprintSqm: number;
  aisleFreePct: number;
  snapEnabled: boolean;
  setSnapEnabled: (v: boolean) => void;
  showRulers: boolean;
  setShowRulers: (v: boolean) => void;
  handleScaleMapFromCm: () => void;
  newCode: string;
  setNewCode: (v: string) => void;
  newSubject: string;
  setNewSubject: (v: string) => void;
  newShelves: string;
  setNewShelves: (v: string) => void;
  newWidthCm: string;
  setNewWidthCm: (v: string) => void;
  newDepthCm: string;
  setNewDepthCm: (v: string) => void;
  handleAddCabinet: (e: React.FormEvent) => void;
  overlappingCount: number;
  handleResolveAllOverlaps: () => void;
}

export const MapToolbarAndAddForm: React.FC<MapToolbarAndAddFormProps> = ({
  lengthInput,
  setLengthInput,
  widthInput,
  setWidthInput,
  draftRoom,
  applyDraftRoomDimensions,
  roomAreaSqm,
  cabFootprintSqm,
  aisleFreePct,
  snapEnabled,
  setSnapEnabled,
  showRulers,
  setShowRulers,
  handleScaleMapFromCm,
  newCode,
  setNewCode,
  newSubject,
  setNewSubject,
  newShelves,
  setNewShelves,
  newWidthCm,
  setNewWidthCm,
  newDepthCm,
  setNewDepthCm,
  handleAddCabinet,
  overlappingCount,
  handleResolveAllOverlaps,
}) => {
  return (
    <>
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

      {overlappingCount > 0 && (
        <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>זוהתה חפיפה בין {overlappingCount} ארונות במפה הקיימת. גרור ארון להפרדה או לחץ לסידור אוטומטי:</span>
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
    </>
  );
};
