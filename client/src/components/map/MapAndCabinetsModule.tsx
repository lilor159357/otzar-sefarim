import React, { Suspense, lazy, useState } from "react";
import { Ruler } from "lucide-react";
import type { CabinetRow, MapEntrance, RoomDimensions, UnifiedShelfRow } from "../../types.ts";

const MapEditorModule = lazy(() =>
  import("../MapEditorModule.tsx").then((m) => ({ default: m.MapEditorModule }))
);
const ShelfCalibrationModal = lazy(() => import("../shelfAudit/ShelfCalibrationModal.tsx"));

interface MapAndCabinetsModuleProps {
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  entrance?: MapEntrance;
  roomDimensions?: RoomDimensions;
  thicknessDefaults: {
    default_wall_thickness_cm: number;
    default_shelf_thickness_cm: number;
    default_cabinet_height_cm: number | null;
  };
  onReload: () => Promise<void>;
  onReloadMap: () => Promise<void>;
}

export const MapAndCabinetsModule: React.FC<MapAndCabinetsModuleProps> = ({
  cabinets,
  cabinetShelves,
  onRefreshCabinetShelves,
  entrance,
  roomDimensions,
  thicknessDefaults,
  onReload,
  onReloadMap,
}) => {
  const [calibrationOpen, setCalibrationOpen] = useState(false);

  return (
    <div className="space-y-5">
      <div className="max-w-5xl p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-semibold text-sm flex items-center gap-2">
            <Ruler className="w-4 h-4 text-[var(--otzar-accent)]" />
            <span>תחנת כיול מדפים ותפוסה מתמונה</span>
          </div>
          <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
            קליטת צילומי בדיקת מדף מהמובייל, אישור מידת רוחב בפועל וכיול עובי מדויק לספרים.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCalibrationOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
        >
          <Ruler className="w-4 h-4" />
          <span>פתח תחנת כיול מדפים</span>
        </button>
      </div>

      <Suspense fallback={<div className="py-6 text-sm text-[var(--otzar-text-muted)]">טוען עורך מפה...</div>}>
        <MapEditorModule
          cabinets={cabinets}
          cabinetShelves={cabinetShelves}
          onRefreshCabinetShelves={onRefreshCabinetShelves}
          entrance={entrance}
          roomDimensions={roomDimensions}
          thicknessDefaults={thicknessDefaults}
          onReload={onReload}
          onReloadMap={onReloadMap}
        />
      </Suspense>

      {calibrationOpen && (
        <Suspense fallback={null}>
          <ShelfCalibrationModal
            onClose={() => setCalibrationOpen(false)}
            onApplied={onReload}
          />
        </Suspense>
      )}
    </div>
  );
};
