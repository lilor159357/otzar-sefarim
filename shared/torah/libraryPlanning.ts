// =========================================================================
// New Library Shelving Truth Hierarchy & Order Planning Calculator
// =========================================================================

import { parseShelfType, type ShelfType } from "./shelfModel.ts";

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface PlanningShelfRowInput {
  shelfNumber: number;
  shelfType?: ShelfType | string | null;
  widthCm: number;
  standingCm: number;
  lyingCm: number;
  measuredAt: string | null;
  catalogEstimatedStandingCm: number;
  catalogEstimatedLyingCm: number;
  staleAdditionsCount?: number;
}

export interface ResolvedShelfTruth {
  isMeasured: boolean;
  shelfType: ShelfType;
  effectiveStandingCm: number;
  effectiveLyingCm: number;
  effectiveOccupiedCm: number;
  freeCm: number;
}

export function resolveShelfEffectiveTruth(input: PlanningShelfRowInput): ResolvedShelfTruth {
  const shelfType = parseShelfType(input.shelfType);
  const widthCm = Math.max(0, round1(Number(input.widthCm) || 0));
  const isMeasured = Boolean(input.measuredAt && String(input.measuredAt).trim() !== "");

  const effectiveStandingCm = isMeasured
    ? Math.max(0, round1(Number(input.standingCm) || 0))
    : Math.max(0, round1(Number(input.catalogEstimatedStandingCm) || 0));
  const effectiveLyingCm = isMeasured
    ? Math.max(0, round1(Number(input.lyingCm) || 0))
    : Math.max(0, round1(Number(input.catalogEstimatedLyingCm) || 0));
  const effectiveOccupiedCm = round1(effectiveStandingCm + effectiveLyingCm);
  const freeCm =
    shelfType === "standard" ? Math.max(0, round1(widthCm - effectiveStandingCm)) : 0;

  return {
    isMeasured,
    shelfType,
    effectiveStandingCm,
    effectiveLyingCm,
    effectiveOccupiedCm,
    freeCm,
  };
}

export interface LibraryPlanningSummary {
  totalOccupiedCm: number;
  totalOccupiedMeters: number;
  measuredOccupiedCm: number;
  measuredOccupiedMeters: number;
  estimatedUnmeasuredOccupiedCm: number;
  estimatedUnmeasuredOccupiedMeters: number;
  standardOccupiedCm: number;
  overflowOccupiedCm: number;
  standardFreeCm: number;
  standardFreeMeters: number;
  measuredStandardFreeCm: number;
  measuredShelvesCount: number;
  unmeasuredShelvesCount: number;
  overflowShelvesCount: number;
  staleShelvesCount: number;
  staleAddedBooksCount: number;
}

export function computeLibraryPlanningSummary(
  shelves: PlanningShelfRowInput[],
  options?: { unassignedBooksCm?: number }
): LibraryPlanningSummary {
  let measuredOccupiedCm = 0;
  let estimatedUnmeasuredOccupiedCm = Math.max(0, round1(Number(options?.unassignedBooksCm) || 0));
  let standardOccupiedCm = 0;
  let overflowOccupiedCm = 0;
  let standardFreeCm = 0;
  let measuredStandardFreeCm = 0;
  let measuredShelvesCount = 0;
  let unmeasuredShelvesCount = 0;
  let overflowShelvesCount = 0;
  let staleShelvesCount = 0;
  let staleAddedBooksCount = 0;

  for (const row of shelves) {
    if (Number(row.shelfNumber) <= 0) {
      // Unplaced books on cabinet 0 without real shelf
      estimatedUnmeasuredOccupiedCm += Math.max(
        0,
        round1((Number(row.catalogEstimatedStandingCm) || 0) + (Number(row.catalogEstimatedLyingCm) || 0))
      );
      continue;
    }

    const truth = resolveShelfEffectiveTruth(row);
    if (truth.isMeasured) {
      measuredOccupiedCm += truth.effectiveOccupiedCm;
      measuredShelvesCount += 1;
      const staleAdditions = Math.max(0, Math.round(Number(row.staleAdditionsCount) || 0));
      if (staleAdditions > 0) {
        staleShelvesCount += 1;
        staleAddedBooksCount += staleAdditions;
      }
    } else {
      estimatedUnmeasuredOccupiedCm += truth.effectiveOccupiedCm;
      if (truth.shelfType === "standard") {
        unmeasuredShelvesCount += 1;
      }
    }

    if (truth.shelfType === "overflow") {
      overflowOccupiedCm += truth.effectiveOccupiedCm;
      overflowShelvesCount += 1;
    } else {
      standardOccupiedCm += truth.effectiveOccupiedCm;
      standardFreeCm += truth.freeCm;
      if (truth.isMeasured) {
        measuredStandardFreeCm += truth.freeCm;
      }
    }
  }

  measuredOccupiedCm = round1(measuredOccupiedCm);
  estimatedUnmeasuredOccupiedCm = round1(estimatedUnmeasuredOccupiedCm);
  const totalOccupiedCm = round1(measuredOccupiedCm + estimatedUnmeasuredOccupiedCm);
  standardOccupiedCm = round1(standardOccupiedCm);
  overflowOccupiedCm = round1(overflowOccupiedCm);
  standardFreeCm = round1(standardFreeCm);
  measuredStandardFreeCm = round1(measuredStandardFreeCm);

  return {
    totalOccupiedCm,
    totalOccupiedMeters: round2(totalOccupiedCm / 100),
    measuredOccupiedCm,
    measuredOccupiedMeters: round2(measuredOccupiedCm / 100),
    estimatedUnmeasuredOccupiedCm,
    estimatedUnmeasuredOccupiedMeters: round2(estimatedUnmeasuredOccupiedCm / 100),
    standardOccupiedCm,
    overflowOccupiedCm,
    standardFreeCm,
    standardFreeMeters: round2(standardFreeCm / 100),
    measuredStandardFreeCm,
    measuredShelvesCount,
    unmeasuredShelvesCount,
    overflowShelvesCount,
    staleShelvesCount,
    staleAddedBooksCount,
  };
}

export interface NewLibraryOrderEstimate {
  totalOccupiedMeters: number;
  reservePercent: number;
  requiredMetersWithReserve: number;
  targetShelfWidthCm: number;
  shelvesToOrder: number;
}

export function computeNewLibraryOrderEstimate(params: {
  totalOccupiedCm: number;
  reservePercent: number;
  targetShelfWidthCm: number;
}): NewLibraryOrderEstimate {
  const safeOccupiedCm = Math.max(0, Number(params.totalOccupiedCm) || 0);
  const safeReserve = Math.max(0, Math.min(200, Number(params.reservePercent) || 0));
  const safeWidthCm = Math.max(10, Number(params.targetShelfWidthCm) || 80);

  const totalOccupiedMeters = round2(safeOccupiedCm / 100);
  const requiredMetersWithReserve = round2(totalOccupiedMeters * (1 + safeReserve / 100));
  const shelvesToOrder =
    requiredMetersWithReserve > 0
      ? Math.ceil((requiredMetersWithReserve * 100) / safeWidthCm)
      : 0;

  return {
    totalOccupiedMeters,
    reservePercent: safeReserve,
    requiredMetersWithReserve,
    targetShelfWidthCm: round1(safeWidthCm),
    shelvesToOrder,
  };
}
