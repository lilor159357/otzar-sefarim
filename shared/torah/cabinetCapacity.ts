// =========================================================================
// Cabinet Structural Capacity Calculation (Wall, Shelf, Height & Dividers)
// =========================================================================

export interface CabinetCapacityDefaults {
  default_wall_thickness_cm?: number | null;
  default_shelf_thickness_cm?: number | null;
  default_cabinet_height_cm?: number | null;
}

export type SideWallMode = "full" | "shared" | "none";
export type WallCardinalEdge = "bottom" | "left" | "top" | "right";

export function parseSideWallMode(raw?: unknown): SideWallMode {
  if (raw === "shared") return "shared";
  if (raw === "none") return "none";
  return "full";
}

export function getSideWallFactor(mode?: unknown): number {
  const parsed = parseSideWallMode(mode);
  if (parsed === "none") return 0;
  return 1;
}

/**
 * Cabinet local orientation at rotation=0 deg:
 * front = bottom edge (y + height), back = top edge (y),
 * left wall = left edge (x), right wall = right edge (x + width) when facing front.
 */
export function getCabinetWallSidesGeometry(rotationDeg?: number | null): {
  front: WallCardinalEdge;
  back: WallCardinalEdge;
  left: WallCardinalEdge;
  right: WallCardinalEdge;
} {
  const normalized = ((Math.round((Number(rotationDeg) || 0) / 90) * 90) % 360 + 360) % 360;
  if (normalized === 90) {
    return { front: "left", back: "right", left: "top", right: "bottom" };
  }
  if (normalized === 180) {
    return { front: "top", back: "bottom", left: "right", right: "left" };
  }
  if (normalized === 270) {
    return { front: "right", back: "left", left: "bottom", right: "top" };
  }
  return { front: "bottom", back: "top", left: "left", right: "right" };
}

export function getCabinetWallModeOnCardinalEdge(
  cab: {
    rotation?: number | null;
    left_wall_mode?: SideWallMode | string | null;
    right_wall_mode?: SideWallMode | string | null;
  },
  edge: WallCardinalEdge
): SideWallMode | null {
  const geom = getCabinetWallSidesGeometry(cab.rotation);
  if (edge === geom.left) return parseSideWallMode(cab.left_wall_mode);
  if (edge === geom.right) return parseSideWallMode(cab.right_wall_mode);
  return null;
}

export function computeSharedWallOverlapBetweenEdgesCm(
  cabA: CabinetCapacityInput & { rotation?: number | null },
  edgeA: WallCardinalEdge,
  cabB: CabinetCapacityInput & { rotation?: number | null },
  edgeB: WallCardinalEdge,
  defaults?: CabinetCapacityDefaults
): number {
  const modeA = getCabinetWallModeOnCardinalEdge(cabA, edgeA);
  const modeB = getCabinetWallModeOnCardinalEdge(cabB, edgeB);
  if (!modeA || !modeB) return 0;
  if (modeA === "none" || modeB === "none") return 0;
  if (modeA !== "shared" && modeB !== "shared") return 0;
  const wallA = computeCabinetCapacityMetrics(cabA, defaults).effectiveWallCm;
  const wallB = computeCabinetCapacityMetrics(cabB, defaults).effectiveWallCm;
  return Math.max(0, Math.round(Math.min(wallA, wallB) * 100) / 100);
}

export interface SharedWallPairOverlapDirections {
  leftOfOtherCm: number;
  leftOfOtherPx: number;
  rightOfOtherCm: number;
  rightOfOtherPx: number;
  aboveOtherCm: number;
  aboveOtherPx: number;
  belowOtherCm: number;
  belowOtherPx: number;
}

export function getSharedWallPairOverlapDirections(
  cabA: CabinetCapacityInput & { rotation?: number | null },
  cabB: CabinetCapacityInput & { rotation?: number | null },
  pxPerCm = 1,
  defaults?: CabinetCapacityDefaults
): SharedWallPairOverlapDirections {
  const safePxPerCm = Number.isFinite(pxPerCm) && pxPerCm > 0 ? pxPerCm : 1;
  const toPx = (cm: number) => Math.round(cm * safePxPerCm * 1000) / 1000;
  const leftOfOtherCm = computeSharedWallOverlapBetweenEdgesCm(cabA, "right", cabB, "left", defaults);
  const rightOfOtherCm = computeSharedWallOverlapBetweenEdgesCm(cabA, "left", cabB, "right", defaults);
  const aboveOtherCm = computeSharedWallOverlapBetweenEdgesCm(cabA, "bottom", cabB, "top", defaults);
  const belowOtherCm = computeSharedWallOverlapBetweenEdgesCm(cabA, "top", cabB, "bottom", defaults);
  return {
    leftOfOtherCm,
    leftOfOtherPx: toPx(leftOfOtherCm),
    rightOfOtherCm,
    rightOfOtherPx: toPx(rightOfOtherCm),
    aboveOtherCm,
    aboveOtherPx: toPx(aboveOtherCm),
    belowOtherCm,
    belowOtherPx: toPx(belowOtherCm),
  };
}

export interface CabinetCapacityInput {
  width_cm?: number | null;
  height_cm?: number | null;
  shelves_count?: number | null;
  wall_thickness_cm?: number | null;
  shelf_thickness_cm?: number | null;
  internal_dividers?: number | null;
  left_wall_mode?: SideWallMode | string | null;
  right_wall_mode?: SideWallMode | string | null;
}

export interface CabinetCapacityMetrics {
  effectiveWallCm: number;
  effectiveShelfCm: number;
  effectiveHeightCm: number | null;
  dividersCount: number;
  leftWallMode: SideWallMode;
  rightWallMode: SideWallMode;
  sideWallTotalUnits: number;
  usableWidthCm: number;
  usableShelfHeightCm: number | null;
}

export function computeCabinetCapacityMetrics(
  cab: CabinetCapacityInput,
  defaults?: CabinetCapacityDefaults
): CabinetCapacityMetrics {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const defWall = Number(defaults?.default_wall_thickness_cm);
  const defShelf = Number(defaults?.default_shelf_thickness_cm);
  const defHeight = Number(defaults?.default_cabinet_height_cm);

  const cabWall = cab.wall_thickness_cm != null ? Number(cab.wall_thickness_cm) : Number.NaN;
  const cabShelf = cab.shelf_thickness_cm != null ? Number(cab.shelf_thickness_cm) : Number.NaN;
  const cabHeight = cab.height_cm != null ? Number(cab.height_cm) : Number.NaN;

  const effectiveWallCm =
    Number.isFinite(cabWall) && cabWall >= 0
      ? round2(cabWall)
      : Number.isFinite(defWall) && defWall >= 0
      ? round2(defWall)
      : 2;

  const effectiveShelfCm =
    Number.isFinite(cabShelf) && cabShelf >= 0
      ? round2(cabShelf)
      : Number.isFinite(defShelf) && defShelf >= 0
      ? round2(defShelf)
      : 2;

  const effectiveHeightCm =
    Number.isFinite(cabHeight) && cabHeight > 0
      ? round1(cabHeight)
      : Number.isFinite(defHeight) && defHeight > 0
      ? round1(defHeight)
      : null;

  const dividersCount = Math.max(0, Math.floor(Number(cab.internal_dividers) || 0));
  const shelvesCount = Math.max(1, Math.floor(Number(cab.shelves_count) || 5));
  const leftWallMode = parseSideWallMode(cab.left_wall_mode);
  const rightWallMode = parseSideWallMode(cab.right_wall_mode);
  const sideWallTotalUnits = getSideWallFactor(leftWallMode) + getSideWallFactor(rightWallMode);

  const cabWidth = cab.width_cm != null ? Number(cab.width_cm) : Number.NaN;
  const usableWidthCm =
    Number.isFinite(cabWidth) && cabWidth > 0
      ? Math.max(10, round2(cabWidth - (sideWallTotalUnits + dividersCount) * effectiveWallCm))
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
    leftWallMode,
    rightWallMode,
    sideWallTotalUnits,
    usableWidthCm,
    usableShelfHeightCm,
  };
}

export type ThicknessSource = "" | "manual" | "photo" | "bulk";
export type PlacementOrientation = "standing" | "lying_top";
export type ShelfWidthsMap = Record<string, number>;

export function parseShelfWidthsJson(
  raw?: string | Record<string, unknown> | null
): ShelfWidthsMap {
  if (!raw) return {};
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out: ShelfWidthsMap = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const shelfNum = Math.round(Number(k));
    const widthVal = Number(v);
    if (
      Number.isFinite(shelfNum) &&
      shelfNum >= 1 &&
      shelfNum <= 50 &&
      Number.isFinite(widthVal) &&
      widthVal >= 10 &&
      widthVal <= 1000
    ) {
      out[String(shelfNum)] = Math.round(widthVal * 10) / 10;
    }
  }
  return out;
}

export function serializeShelfWidthsJson(map: Record<string, unknown>): string {
  const clean = parseShelfWidthsJson(map);
  return JSON.stringify(clean);
}

export function getEffectiveShelfWidthCm(
  cab: CabinetCapacityInput & { shelf_widths_json?: string | Record<string, unknown> | null },
  shelfNumber: number,
  defaults?: CabinetCapacityDefaults
): { widthCm: number; isMeasured: boolean } {
  const widthsMap = parseShelfWidthsJson(cab.shelf_widths_json);
  const key = String(Math.max(1, Math.round(Number(shelfNumber) || 1)));
  const measured = widthsMap[key];
  if (typeof measured === "number" && Number.isFinite(measured) && measured >= 10) {
    return { widthCm: measured, isMeasured: true };
  }
  const metrics = computeCabinetCapacityMetrics(cab, defaults);
  return { widthCm: metrics.usableWidthCm, isMeasured: false };
}

export interface ShelfLoadBookInput {
  thickness_mm?: number | null;
  placement_orientation?: string | null;
}

export interface ShelfLoadMetrics {
  standingCount: number;
  lyingTopCount: number;
  totalCount: number;
  standingOccupiedMm: number;
  standingKnownCount: number;
  standingUnknownCount: number;
  lyingTopOccupiedMm: number;
  lyingTopKnownCount: number;
  lyingTopUnknownCount: number;
  totalLoadMm: number;
  knownThicknessCount: number;
  missingThicknessCount: number;
  estimatedStandingCm: number;
  estimatedTotalLoadCm: number;
  standingFillPercent: number;
  fillPercent: number;
  standingFreeCm: number;
  freeCm: number;
  isOverloaded: boolean;
}

export function computeShelfLoadMetrics(
  books: ShelfLoadBookInput[],
  shelfCapacityCm: number,
  defaultMissingThicknessMm = 28
): ShelfLoadMetrics {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const safeCapCm = Number.isFinite(shelfCapacityCm) && shelfCapacityCm > 0 ? shelfCapacityCm : 116;

  let standingCount = 0;
  let lyingTopCount = 0;
  let standingOccupiedMm = 0;
  let standingKnownCount = 0;
  let standingUnknownCount = 0;
  let lyingTopOccupiedMm = 0;
  let lyingTopKnownCount = 0;
  let lyingTopUnknownCount = 0;

  for (const b of books) {
    const thick = b.thickness_mm != null && Number(b.thickness_mm) > 0 ? Number(b.thickness_mm) : null;
    const isLying = b.placement_orientation === "lying_top";
    if (isLying) {
      lyingTopCount += 1;
      if (thick != null) {
        lyingTopOccupiedMm += thick;
        lyingTopKnownCount += 1;
      } else {
        lyingTopUnknownCount += 1;
      }
    } else {
      standingCount += 1;
      if (thick != null) {
        standingOccupiedMm += thick;
        standingKnownCount += 1;
      } else {
        standingUnknownCount += 1;
      }
    }
  }

  const totalCount = standingCount + lyingTopCount;
  const totalLoadMm = standingOccupiedMm + lyingTopOccupiedMm;
  const knownThicknessCount = standingKnownCount + lyingTopKnownCount;
  const missingThicknessCount = standingUnknownCount + lyingTopUnknownCount;

  const estimatedStandingCm =
    standingCount > 0
      ? round1((standingOccupiedMm + standingUnknownCount * defaultMissingThicknessMm) / 10)
      : 0;
  const estimatedTotalLoadCm =
    totalCount > 0
      ? round1((totalLoadMm + missingThicknessCount * defaultMissingThicknessMm) / 10)
      : 0;

  const standingFillPercent = Math.round((estimatedStandingCm / safeCapCm) * 100);
  const fillPercent = Math.round((estimatedTotalLoadCm / safeCapCm) * 100);
  const standingFreeCm = round1(safeCapCm - estimatedStandingCm);
  const freeCm = round1(safeCapCm - estimatedTotalLoadCm);
  const isOverloaded = fillPercent > 100 || estimatedTotalLoadCm > safeCapCm;

  return {
    standingCount,
    lyingTopCount,
    totalCount,
    standingOccupiedMm: round1(standingOccupiedMm),
    standingKnownCount,
    standingUnknownCount,
    lyingTopOccupiedMm: round1(lyingTopOccupiedMm),
    lyingTopKnownCount,
    lyingTopUnknownCount,
    totalLoadMm: round1(totalLoadMm),
    knownThicknessCount,
    missingThicknessCount,
    estimatedStandingCm,
    estimatedTotalLoadCm,
    standingFillPercent,
    fillPercent,
    standingFreeCm,
    freeCm,
    isOverloaded,
  };
}

export function normalizeCopyMatchPart(input?: string | null): string {
  return String(input || "")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["\u05F4\u201C\u201D'\u05F3\u2018\u2019\-\u05BE\u2013\u2014.,:;()\[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function buildIdenticalCopyKey(book: {
  title?: string | null;
  volume?: string | null;
  publisher?: string | null;
}): string {
  const titleNorm = normalizeCopyMatchPart(book.title);
  if (!titleNorm) return "";
  const volumeNorm = normalizeCopyMatchPart(book.volume);
  const pubNorm = normalizeCopyMatchPart(book.publisher);
  return `${titleNorm}::${volumeNorm}::${pubNorm}`;
}

export interface CalibrationBookInput {
  barcode: string;
  title?: string | null;
  volume?: string | null;
  publisher?: string | null;
  thickness_mm?: number | null;
  thickness_source?: string | null;
  placement_orientation?: string | null;
  unlinkIdentical?: boolean;
}

export interface CalibrationBookAllocation {
  barcode: string;
  copyKey: string;
  linkedCopyCount: number;
  linkedAnchorBarcode: string | null;
  thicknessMm: number | null;
  source: ThicknessSource;
  isManualLocked: boolean;
  isStanding: boolean;
}

export interface StandingRowCalibrationResult {
  targetTotalStandingMm: number;
  standingCount: number;
  lyingTopCount: number;
  manualCount: number;
  manualOccupiedMm: number;
  remainingStandingMm: number;
  unmeasuredCount: number;
  estimatedPerBookMm: number | null;
  allocations: CalibrationBookAllocation[];
}

export function computeStandingRowCalibration(
  books: CalibrationBookInput[],
  targetTotalStandingMm: number
): StandingRowCalibrationResult {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const safeTargetMm = Math.max(0, round1(Number(targetTotalStandingMm) || 0));

  const standing = books.filter((b) => b.placement_orientation !== "lying_top");
  const lyingTopCount = books.length - standing.length;

  const copyGroups = new Map<string, CalibrationBookInput[]>();
  for (const b of standing) {
    if (b.unlinkIdentical) continue;
    const key = buildIdenticalCopyKey(b);
    if (!key) continue;
    const arr = copyGroups.get(key) || [];
    arr.push(b);
    copyGroups.set(key, arr);
  }

  const manualAnchorByCopyKey = new Map<string, { barcode: string; thicknessMm: number }>();
  for (const b of standing) {
    if (b.unlinkIdentical) continue;
    const key = buildIdenticalCopyKey(b);
    if (!key) continue;
    const thick = b.thickness_mm != null && Number(b.thickness_mm) > 0 ? round1(Number(b.thickness_mm)) : null;
    if (b.thickness_source === "manual" && thick != null && !manualAnchorByCopyKey.has(key)) {
      manualAnchorByCopyKey.set(key, { barcode: b.barcode, thicknessMm: thick });
    }
  }

  let manualCount = 0;
  let manualOccupiedMm = 0;
  const preAllocations: CalibrationBookAllocation[] = [];

  for (const b of books) {
    const copyKey = !b.unlinkIdentical ? buildIdenticalCopyKey(b) : "";
    const linkedCopyCount = copyKey ? (copyGroups.get(copyKey)?.length || 1) : 1;
    const isStanding = b.placement_orientation !== "lying_top";
    if (!isStanding) {
      const existingThick = b.thickness_mm != null && Number(b.thickness_mm) > 0 ? round1(Number(b.thickness_mm)) : null;
      const existingSrc = (b.thickness_source === "manual" || b.thickness_source === "photo" || b.thickness_source === "bulk"
        ? b.thickness_source
        : "") as ThicknessSource;
      preAllocations.push({
        barcode: b.barcode,
        copyKey,
        linkedCopyCount,
        linkedAnchorBarcode: null,
        thicknessMm: existingThick,
        source: existingSrc,
        isManualLocked: existingSrc === "manual",
        isStanding: false,
      });
      continue;
    }

    const ownThick = b.thickness_mm != null && Number(b.thickness_mm) > 0 ? round1(Number(b.thickness_mm)) : null;
    if (b.thickness_source === "manual" && ownThick != null) {
      manualCount += 1;
      manualOccupiedMm += ownThick;
      preAllocations.push({
        barcode: b.barcode,
        copyKey,
        linkedCopyCount,
        linkedAnchorBarcode: null,
        thicknessMm: ownThick,
        source: "manual",
        isManualLocked: true,
        isStanding: true,
      });
      continue;
    }

    const anchor = copyKey ? manualAnchorByCopyKey.get(copyKey) : undefined;
    if (anchor) {
      manualCount += 1;
      manualOccupiedMm += anchor.thicknessMm;
      preAllocations.push({
        barcode: b.barcode,
        copyKey,
        linkedCopyCount,
        linkedAnchorBarcode: anchor.barcode,
        thicknessMm: anchor.thicknessMm,
        source: "manual",
        isManualLocked: true,
        isStanding: true,
      });
      continue;
    }

    preAllocations.push({
      barcode: b.barcode,
      copyKey,
      linkedCopyCount,
      linkedAnchorBarcode: null,
      thicknessMm: ownThick,
      source: (b.thickness_source === "photo" || b.thickness_source === "bulk" ? b.thickness_source : "") as ThicknessSource,
      isManualLocked: false,
      isStanding: true,
    });
  }

  manualOccupiedMm = round1(manualOccupiedMm);
  const remainingStandingMm = Math.max(0, round1(safeTargetMm - manualOccupiedMm));
  const unmeasuredCount = preAllocations.filter((a) => a.isStanding && !a.isManualLocked).length;
  const estimatedPerBookMm =
    unmeasuredCount > 0 && remainingStandingMm > 0
      ? Math.max(2, round1(remainingStandingMm / unmeasuredCount))
      : null;

  const allocations = preAllocations.map((a) => {
    if (!a.isStanding || a.isManualLocked || estimatedPerBookMm == null) return a;
    return {
      ...a,
      thicknessMm: estimatedPerBookMm,
      source: "photo" as ThicknessSource,
    };
  });

  return {
    targetTotalStandingMm: safeTargetMm,
    standingCount: standing.length,
    lyingTopCount,
    manualCount,
    manualOccupiedMm,
    remainingStandingMm,
    unmeasuredCount,
    estimatedPerBookMm,
    allocations,
  };
}
