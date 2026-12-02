// =========================================================================
// Cabinet Structural Capacity Calculation (Wall, Shelf, Height & Dividers)
// =========================================================================

export interface CabinetCapacityDefaults {
  default_wall_thickness_cm?: number | null;
  default_shelf_thickness_cm?: number | null;
  default_cabinet_height_cm?: number | null;
}

export interface CabinetCapacityInput {
  width_cm?: number | null;
  height_cm?: number | null;
  shelves_count?: number | null;
  wall_thickness_cm?: number | null;
  shelf_thickness_cm?: number | null;
  internal_dividers?: number | null;
}

export interface CabinetCapacityMetrics {
  effectiveWallCm: number;
  effectiveShelfCm: number;
  effectiveHeightCm: number | null;
  dividersCount: number;
  usableWidthCm: number;
  usableShelfHeightCm: number | null;
}

export function computeCabinetCapacityMetrics(
  cab: CabinetCapacityInput,
  defaults?: CabinetCapacityDefaults
): CabinetCapacityMetrics {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const defWall = Number(defaults?.default_wall_thickness_cm);
  const defShelf = Number(defaults?.default_shelf_thickness_cm);
  const defHeight = Number(defaults?.default_cabinet_height_cm);

  const cabWall = cab.wall_thickness_cm != null ? Number(cab.wall_thickness_cm) : Number.NaN;
  const cabShelf = cab.shelf_thickness_cm != null ? Number(cab.shelf_thickness_cm) : Number.NaN;
  const cabHeight = cab.height_cm != null ? Number(cab.height_cm) : Number.NaN;

  const effectiveWallCm =
    Number.isFinite(cabWall) && cabWall >= 0
      ? round1(cabWall)
      : Number.isFinite(defWall) && defWall >= 0
      ? round1(defWall)
      : 2;

  const effectiveShelfCm =
    Number.isFinite(cabShelf) && cabShelf >= 0
      ? round1(cabShelf)
      : Number.isFinite(defShelf) && defShelf >= 0
      ? round1(defShelf)
      : 2;

  const effectiveHeightCm =
    Number.isFinite(cabHeight) && cabHeight > 0
      ? round1(cabHeight)
      : Number.isFinite(defHeight) && defHeight > 0
      ? round1(defHeight)
      : null;

  const dividersCount = Math.max(0, Math.floor(Number(cab.internal_dividers) || 0));
  const shelvesCount = Math.max(1, Math.floor(Number(cab.shelves_count) || 5));

  const cabWidth = cab.width_cm != null ? Number(cab.width_cm) : Number.NaN;
  const usableWidthCm =
    Number.isFinite(cabWidth) && cabWidth > 0
      ? Math.max(10, round1(cabWidth - (2 + dividersCount) * effectiveWallCm))
      : 116;

  const usableShelfHeightCm =
    effectiveHeightCm != null && effectiveHeightCm > 0
      ? Math.max(5, round1((effectiveHeightCm - (shelvesCount + 1) * effectiveShelfCm) / shelvesCount))
      : null;

  return {
    effectiveWallCm,
    effectiveShelfCm,
    effectiveHeightCm,
    dividersCount,
    usableWidthCm,
    usableShelfHeightCm,
  };
}
