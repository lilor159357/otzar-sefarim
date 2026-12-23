// =========================================================================
// Shared Pure Geometry Helper for Overlapping / Top-Addition Shelves
// =========================================================================

export type OverflowSide = "right" | "left";

export interface OverflowShelfFields {
  overflow_cabinet_sync_id?: string | null;
  overflow_side?: OverflowSide | string | null;
  overflow_width_cm?: number | null;
  overflow_offset_cm?: number | null;
  shelf_display_label?: string | null;
}

export interface OverflowShelfConfig {
  overflow_cabinet_sync_id: string;
  overflow_side: OverflowSide;
  overflow_width_cm: number;
  overflow_offset_cm: number;
  shelf_display_label: string | null;
}

export interface NormalizedRectPct {
  leftPct: number;
  widthPct: number;
}

export interface OverflowShelfGeometryInput {
  primaryWidthCm?: number | null;
  neighborWidthCm?: number | null;
  overflowSide: OverflowSide;
  shelfWidthCm: number;
  offsetFromPrimaryOuterCm: number;
}

export interface OverflowShelfGeometry {
  primaryWidthCm: number;
  neighborWidthCm: number;
  shelfWidthCm: number;
  offsetCm: number;
  overflowSide: OverflowSide;
  minXCm: number;
  maxXCm: number;
  totalSpanCm: number;
  primaryRect: NormalizedRectPct;
  neighborRect: NormalizedRectPct;
  shelfRect: NormalizedRectPct;
  shelfPrimarySegRect: NormalizedRectPct | null;
  shelfNeighborSegRect: NormalizedRectPct | null;
  primaryOverlapCm: number;
  neighborOverlapCm: number;
  leftOverhangCm: number;
  rightOverhangCm: number;
}

export interface OverflowWallColumns {
  primaryShelfNumbers: number[];
  neighborShelfNumbers: number[];
  maxRows: number;
  primaryHasEmptySpace: boolean;
  neighborHasEmptySpace: boolean;
  primaryHeader: string;
  neighborHeader: string;
  topAlignment: "start";
}

export const DEFAULT_OVERFLOW_CABINET_WIDTH_CM = 120;

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export function parseOverflowSide(raw: unknown): OverflowSide | null {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "right" || s === "left") return s;
  return null;
}

export function normalizeOverflowConfig(
  shelf?: OverflowShelfFields | null
): OverflowShelfConfig | null {
  if (!shelf) return null;
  const cabSid = String(shelf.overflow_cabinet_sync_id || "").trim();
  if (!cabSid) return null;
  const side = parseOverflowSide(shelf.overflow_side);
  if (!side) return null;
  const rawW = Number(shelf.overflow_width_cm);
  if (!Number.isFinite(rawW) || rawW <= 0) return null;
  const rawOff = shelf.overflow_offset_cm;
  const offset =
    rawOff != null && Number.isFinite(Number(rawOff)) ? round1(Number(rawOff)) : 0;
  const rawLabel = shelf.shelf_display_label != null ? String(shelf.shelf_display_label).trim() : "";
  return {
    overflow_cabinet_sync_id: cabSid,
    overflow_side: side,
    overflow_width_cm: round1(rawW),
    overflow_offset_cm: offset,
    shelf_display_label: rawLabel || null,
  };
}

function safeCabinetWidthCm(raw: number | null | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? round1(n) : DEFAULT_OVERFLOW_CABINET_WIDTH_CM;
}

function toRectPct(x0: number, x1: number, minX: number, totalSpan: number): NormalizedRectPct {
  const clampedStart = Math.max(0, Math.min(totalSpan, x0 - minX));
  const clampedEnd = Math.max(clampedStart, Math.min(totalSpan, x1 - minX));
  return {
    leftPct: round3((clampedStart / totalSpan) * 100),
    widthPct: round3(((clampedEnd - clampedStart) / totalSpan) * 100),
  };
}

function computeSegment(
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  minX: number,
  totalSpan: number
): { cm: number; rect: NormalizedRectPct | null } {
  const s0 = Math.max(a0, b0);
  const s1 = Math.min(a1, b1);
  if (s1 <= s0) {
    return { cm: 0, rect: null };
  }
  return {
    cm: round1(s1 - s0),
    rect: toRectPct(s0, s1, minX, totalSpan),
  };
}

/**
 * Computes frontal wall geometry in a left-to-right coordinate system (facing the wall).
 * - overflowSide === "right": primary is [0, P], neighbor is [P, P+N];
 *   shelf starts `offset` cm right from primary's outer-left edge (0).
 * - overflowSide === "left": neighbor is [0, N], primary is [N, N+P];
 *   shelf starts `offset` cm left from primary's outer-right edge (N+P).
 * Supports offset === 0, offset > 0, and negative overhang (offset < 0 or shelf extending beyond neighbor).
 */
export function computeOverflowShelfGeometry(
  input: OverflowShelfGeometryInput
): OverflowShelfGeometry {
  const P = safeCabinetWidthCm(input.primaryWidthCm);
  const N = safeCabinetWidthCm(input.neighborWidthCm);
  const W = Math.max(1, Number.isFinite(input.shelfWidthCm) ? round1(input.shelfWidthCm) : 1);
  const offset = Number.isFinite(input.offsetFromPrimaryOuterCm)
    ? round1(input.offsetFromPrimaryOuterCm)
    : 0;
  const side: OverflowSide = input.overflowSide === "left" ? "left" : "right";

  const combinedCabWidth = P + N;
  let pX0: number;
  let pX1: number;
  let nX0: number;
  let nX1: number;
  let sX0: number;
  let sX1: number;

  if (side === "right") {
    pX0 = 0;
    pX1 = P;
    nX0 = P;
    nX1 = P + N;
    sX0 = offset;
    sX1 = offset + W;
  } else {
    nX0 = 0;
    nX1 = N;
    pX0 = N;
    pX1 = N + P;
    sX1 = combinedCabWidth - offset;
    sX0 = sX1 - W;
  }

  const minXCm = round1(Math.min(0, sX0));
  const maxXCm = round1(Math.max(combinedCabWidth, sX1));
  const totalSpanCm = Math.max(1, round1(maxXCm - minXCm));

  const primarySeg = computeSegment(sX0, sX1, pX0, pX1, minXCm, totalSpanCm);
  const neighborSeg = computeSegment(sX0, sX1, nX0, nX1, minXCm, totalSpanCm);

  return {
    primaryWidthCm: P,
    neighborWidthCm: N,
    shelfWidthCm: W,
    offsetCm: offset,
    overflowSide: side,
    minXCm,
    maxXCm,
    totalSpanCm,
    primaryRect: toRectPct(pX0, pX1, minXCm, totalSpanCm),
    neighborRect: toRectPct(nX0, nX1, minXCm, totalSpanCm),
    shelfRect: toRectPct(sX0, sX1, minXCm, totalSpanCm),
    shelfPrimarySegRect: primarySeg.rect,
    shelfNeighborSegRect: neighborSeg.rect,
    primaryOverlapCm: primarySeg.cm,
    neighborOverlapCm: neighborSeg.cm,
    leftOverhangCm: Math.max(0, round1(0 - sX0)),
    rightOverhangCm: Math.max(0, round1(sX1 - combinedCabWidth)),
  };
}

/**
 * Builds top-to-bottom ascending shelf columns (1 = top, N = bottom) for the
 * dual-cabinet overflow wall diagram:
 * - The overflowing shelf (`overflowShelfNumber`) is EXCLUDED from the primary cabinet
 *   body so it is rendered exactly once (in the top overlapping bar only).
 * - Both columns are top-aligned (`topAlignment: "start"`).
 * - The shorter column flags empty remainder space down to the taller column's bottom.
 */
export function buildOverflowWallColumns(params: {
  primaryCode: string;
  primaryShelvesCount?: number | null;
  neighborCode: string;
  neighborShelvesCount?: number | null;
  overflowShelfNumber: number;
}): OverflowWallColumns {
  const pCount = Math.max(1, Math.min(20, Math.round(Number(params.primaryShelvesCount) || 5)));
  const nCount = Math.max(1, Math.min(20, Math.round(Number(params.neighborShelvesCount) || 5)));

  const primaryShelfNumbers = Array.from({ length: pCount }, (_, i) => i + 1).filter(
    (n) => n !== params.overflowShelfNumber
  );
  const neighborShelfNumbers = Array.from({ length: nCount }, (_, i) => i + 1);
  const maxRows = Math.max(1, primaryShelfNumbers.length, neighborShelfNumbers.length);

  return {
    primaryShelfNumbers,
    neighborShelfNumbers,
    maxRows,
    primaryHasEmptySpace: primaryShelfNumbers.length < maxRows,
    neighborHasEmptySpace: neighborShelfNumbers.length < maxRows,
    primaryHeader: `ארון ${params.primaryCode}`,
    neighborHeader: `ארון ${params.neighborCode}`,
    topAlignment: "start",
  };
}

export function formatOverflowShelfSummary(
  geom: OverflowShelfGeometry,
  primaryCode: string,
  neighborCode: string
): string {
  const parts: string[] = [];
  if (geom.primaryOverlapCm > 0) {
    parts.push(`${geom.primaryOverlapCm} ס״מ מעל ארון ${primaryCode}`);
  }
  if (geom.neighborOverlapCm > 0) {
    parts.push(`${geom.neighborOverlapCm} ס״מ מעל ארון ${neighborCode}`);
  }
  const overhang = round1(geom.leftOverhangCm + geom.rightOverhangCm);
  if (overhang > 0) {
    parts.push(`בליטה חיצונית ${overhang} ס״מ`);
  }
  if (parts.length === 0) {
    parts.push(`רוחב ${geom.shelfWidthCm} ס״מ`);
  }
  return parts.join(" · ");
}

export function formatOverflowLocationHeader(params: {
  primaryCode: string;
  neighborCode: string;
  shelfNumber?: number | null;
  shelfDisplayLabel?: string | null;
  zone?: string | null;
}): string {
  const cabPart = `ארון ${params.primaryCode} (גולש מעל ${params.neighborCode})`;
  const label = params.shelfDisplayLabel ? ` (${params.shelfDisplayLabel})` : "";
  const shelfPart =
    params.shelfNumber != null
      ? `מדף ${params.shelfNumber}${label}`
      : `מדף לא הוגדר${label}`;
  if (params.zone) {
    return `אזור: ${params.zone}  |  ${cabPart}  |  ${shelfPart}`;
  }
  return `${cabPart}  |  ${shelfPart}`;
}
