import {
  sortCalibrationRowsBySeenOrder,
  type AuditStatusChoice,
} from "./shelfAuditOrder.ts";

export const MIN_SPINE_DIVIDER_GAP_PCT = 0.002;

export type ShelfRowDirection = "rtl" | "ltr";

export interface StandingSpineBookRef {
  rowKey: string;
  barcode: string;
  title: string;
  volume?: string;
  placementOrientation: "standing" | "lying_top";
  auditStatusChoice?: AuditStatusChoice | null;
  seenOrder?: number | null;
  thicknessSource?: string;
  forceOverwriteManual?: boolean;
}

export interface ActiveDividerZone {
  valid: boolean;
  anchorPct: number;
  minPct: number;
  maxPct: number;
}

export interface ClosedSpineMeasurement {
  index: number;
  rowKey: string;
  startPct: number;
  endPct: number;
  widthPct: number;
  widthMm: number;
}

export function getOrderedStandingBooksForSpines<T extends StandingSpineBookRef>(
  rows: ReadonlyArray<T>,
  sortMode: "seen_order" | "catalog"
): T[] {
  const standing = rows.filter(
    (r) => r.placementOrientation === "standing" && r.auditStatusChoice !== "missing"
  );
  if (sortMode === "seen_order") {
    return sortCalibrationRowsBySeenOrder(standing);
  }
  return standing;
}

export function getActiveDividerPlacementZone(params: {
  rowStartPct: number;
  rowEndPct: number;
  direction: ShelfRowDirection;
  dividersPct: ReadonlyArray<number>;
  minGapPct?: number;
}): ActiveDividerZone {
  const minGap = params.minGapPct ?? MIN_SPINE_DIVIDER_GAP_PCT;
  const anchorPct =
    params.dividersPct.length > 0
      ? params.dividersPct[params.dividersPct.length - 1]
      : params.rowStartPct;

  if (params.direction === "rtl") {
    const minPct = params.rowEndPct + minGap;
    const maxPct = anchorPct - minGap;
    return {
      valid: maxPct > minPct,
      anchorPct,
      minPct,
      maxPct,
    };
  }
  const minPct = anchorPct + minGap;
  const maxPct = params.rowEndPct - minGap;
  return {
    valid: maxPct > minPct,
    anchorPct,
    minPct,
    maxPct,
  };
}

export function tryAppendSpineDividerClick(params: {
  clickXPct: number;
  rowStartPct: number;
  rowEndPct: number;
  direction: ShelfRowDirection;
  dividersPct: ReadonlyArray<number>;
  maxDividers: number;
  minGapPct?: number;
}): { ok: true; nextDividersPct: number[] } | { ok: false; reason: "complete" | "out_of_zone" } {
  if (params.dividersPct.length >= Math.max(0, params.maxDividers)) {
    return { ok: false, reason: "complete" };
  }
  const zone = getActiveDividerPlacementZone(params);
  if (!zone.valid) {
    return { ok: false, reason: "out_of_zone" };
  }
  const x = params.clickXPct;
  if (x < zone.minPct || x > zone.maxPct) {
    return { ok: false, reason: "out_of_zone" };
  }
  const rounded = Math.round(x * 100000) / 100000;
  return {
    ok: true,
    nextDividersPct: [...params.dividersPct, rounded],
  };
}

export function clampDraggedSpineDivider(params: {
  dividerIndex: number;
  targetXPct: number;
  rowStartPct: number;
  rowEndPct: number;
  direction: ShelfRowDirection;
  dividersPct: ReadonlyArray<number>;
  minGapPct?: number;
}): number[] {
  const idx = params.dividerIndex;
  if (idx < 0 || idx >= params.dividersPct.length) {
    return [...params.dividersPct];
  }
  const minGap = params.minGapPct ?? MIN_SPINE_DIVIDER_GAP_PCT;
  const prevBound = idx === 0 ? params.rowStartPct : params.dividersPct[idx - 1];
  const nextBound =
    idx === params.dividersPct.length - 1 ? params.rowEndPct : params.dividersPct[idx + 1];

  let clamped: number;
  if (params.direction === "rtl") {
    const low = Math.min(prevBound - minGap, nextBound + minGap);
    const high = Math.max(low, prevBound - minGap);
    clamped = Math.max(low, Math.min(high, params.targetXPct));
  } else {
    const low = prevBound + minGap;
    const high = Math.max(low, nextBound - minGap);
    clamped = Math.max(low, Math.min(high, params.targetXPct));
  }
  const rounded = Math.round(clamped * 100000) / 100000;
  return params.dividersPct.map((val, i) => (i === idx ? rounded : val));
}

export function clampRowBoundaryAgainstDividers(params: {
  which: "rowStart" | "rowEnd";
  targetXPct: number;
  rowStartPct: number;
  rowEndPct: number;
  direction: ShelfRowDirection;
  dividersPct: ReadonlyArray<number>;
  minGapPct?: number;
}): number {
  const minGap = params.minGapPct ?? MIN_SPINE_DIVIDER_GAP_PCT;
  const x = Math.max(0.002, Math.min(0.998, params.targetXPct));
  const divs = params.dividersPct;

  if (divs.length === 0) {
    if (params.direction === "rtl") {
      return params.which === "rowStart"
        ? Math.max(x, params.rowEndPct + 0.01)
        : Math.min(x, params.rowStartPct - 0.01);
    }
    return params.which === "rowStart"
      ? Math.min(x, params.rowEndPct - 0.01)
      : Math.max(x, params.rowStartPct + 0.01);
  }

  if (params.direction === "rtl") {
    if (params.which === "rowStart") {
      return Math.max(x, divs[0] + minGap);
    }
    return Math.min(x, divs[divs.length - 1] - minGap);
  }
  if (params.which === "rowStart") {
    return Math.min(x, divs[0] - minGap);
  }
  return Math.max(x, divs[divs.length - 1] + minGap);
}

/**
 * Normalizes a vector of AI-predicted or persisted divider coordinates into strict monotonic order
 * inside [rowStartPct, rowEndPct], capped at maxDividers (N - 1).
 */
export function normalizeSpineDividersForBounds(params: {
  rawDividersPct: ReadonlyArray<number>;
  rowStartPct: number;
  rowEndPct: number;
  direction: ShelfRowDirection;
  maxDividers: number;
  minGapPct?: number;
}): number[] {
  const minGap = params.minGapPct ?? MIN_SPINE_DIVIDER_GAP_PCT;
  const maxCount = Math.max(0, params.maxDividers);
  if (maxCount === 0) return [];

  const valid = params.rawDividersPct
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v));

  const sorted =
    params.direction === "rtl"
      ? [...valid].sort((a, b) => b - a)
      : [...valid].sort((a, b) => a - b);

  const out: number[] = [];
  for (const val of sorted) {
    if (out.length >= maxCount) break;
    const prev = out.length > 0 ? out[out.length - 1] : params.rowStartPct;
    if (params.direction === "rtl") {
      if (val <= prev - minGap && val >= params.rowEndPct + minGap) {
        out.push(Math.round(val * 100000) / 100000);
      }
    } else {
      if (val >= prev + minGap && val <= params.rowEndPct - minGap) {
        out.push(Math.round(val * 100000) / 100000);
      }
    }
  }
  return out;
}

/**
 * Calculates closed spine widths ONLY for books that have BOTH boundaries closed:
 * - If N === 1: book 0 spans [rowStartPct, rowEndPct].
 * - If k < N - 1: ONLY books 0 .. k-1 (i.e. 1..k) are closed!
 *   Book k (the (k+1)-th book) NEVER receives the remaining open span up to rowEndPct.
 * - If k === N - 1: ALL N books (0 .. N-1) are closed, with book N-1 spanning [dividers[N-2], rowEndPct].
 */
export function computeClosedSpineMeasurements(params: {
  standingRowKeys: ReadonlyArray<string>;
  dividersPct: ReadonlyArray<number>;
  rowStartPct: number;
  rowEndPct: number;
  totalStandingMm: number;
}): ClosedSpineMeasurement[] {
  const n = params.standingRowKeys.length;
  const rowSpanPct = Math.abs(params.rowEndPct - params.rowStartPct);
  if (n === 0 || rowSpanPct <= 0.001 || params.totalStandingMm <= 0) {
    return [];
  }

  const toMm = (a: number, b: number) =>
    Math.round((Math.abs(b - a) / rowSpanPct) * params.totalStandingMm * 10) / 10;

  if (n === 1) {
    return [
      {
        index: 0,
        rowKey: params.standingRowKeys[0],
        startPct: params.rowStartPct,
        endPct: params.rowEndPct,
        widthPct: rowSpanPct,
        widthMm: Math.round(params.totalStandingMm * 10) / 10,
      },
    ];
  }

  const maxDividers = n - 1;
  const k = Math.min(params.dividersPct.length, maxDividers);
  const closed: ClosedSpineMeasurement[] = [];

  for (let i = 0; i < k; i++) {
    const startPct = i === 0 ? params.rowStartPct : params.dividersPct[i - 1];
    const endPct = params.dividersPct[i];
    closed.push({
      index: i,
      rowKey: params.standingRowKeys[i],
      startPct,
      endPct,
      widthPct: Math.abs(endPct - startPct),
      widthMm: toMm(startPct, endPct),
    });
  }

  if (k === maxDividers) {
    const startPct = params.dividersPct[maxDividers - 1];
    const endPct = params.rowEndPct;
    closed.push({
      index: n - 1,
      rowKey: params.standingRowKeys[n - 1],
      startPct,
      endPct,
      widthPct: Math.abs(endPct - startPct),
      widthMm: toMm(startPct, endPct),
    });
  }

  return closed;
}

export function isManualThicknessProtected(row: {
  thicknessSource?: string;
  existingWasManual?: boolean;
  forceOverwriteManual?: boolean;
}): boolean {
  return (
    (row.thicknessSource === "manual" || Boolean(row.existingWasManual)) &&
    !row.forceOverwriteManual
  );
}
