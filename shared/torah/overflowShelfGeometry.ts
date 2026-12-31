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

export interface OverflowWallRow {
  shelfNumber: number;
  isOverflowRow: boolean;
  primaryHasShelf: boolean;
  neighborHasShelf: boolean;
  /** Real shelf number displayed in the neighbor column on this row (shifted by -1 when neighbor lacks its own top shelf). */
  neighborShelfLabelNumber?: number | null;
  /** Uncovered portion of the neighbor's shelf on the overflow row (in normalized % coords). */
  neighborRemainderRect: NormalizedRectPct | null;
  neighborRemainderCm: number;
  /** Which side of the overlapping shelf the neighbor remainder sits on. */
  neighborRemainderSide: OverflowSide | null;
}

export interface OverflowWallRowLayout {
  rows: OverflowWallRow[];
  maxRows: number;
  primaryHeader: string;
  neighborHeader: string;
  primaryEmptyFromRow: number | null;
  neighborEmptyFromRow: number | null;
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

/**
 * Builds row-by-row aligned shelf data (Shelf 1 aligned with Shelf 1, ..., N with N).
 * On the overflow row, computes the remaining uncovered portion of the neighbor's shelf
 * directly beside the overlapping shelf so both share the exact same vertical row.
 * Below the shorter cabinet's last shelf, reports `*EmptyFromRow` so callers can render
 * quiet empty space without heavy dashed boxes.
 */
export function buildOverflowWallRows(params: {
  primaryCode: string;
  primaryShelvesCount?: number | null;
  neighborCode: string;
  neighborShelvesCount?: number | null;
  overflowShelfNumber: number;
  geometry: OverflowShelfGeometry;
  /** When true, the neighbor cabinet has no independent top shelf (row 1 is occupied by neighbor overflows), so its shelves 1..N shift down 1 row (rows 2..N+1). */
  neighborShiftDown?: boolean;
}): OverflowWallRowLayout {
  const pCount = Math.max(1, Math.min(20, Math.round(Number(params.primaryShelvesCount) || 5)));
  const nCount = Math.max(1, Math.min(20, Math.round(Number(params.neighborShelvesCount) || 5)));
  const ovNum = Math.max(1, Math.round(Number(params.overflowShelfNumber) || 1));
  const nShift = params.neighborShiftDown ? 1 : 0;
  const maxRows = Math.max(1, pCount, nCount + nShift, ovNum);

  const g = params.geometry;
  const P = g.primaryWidthCm;
  const N = g.neighborWidthCm;
  const W = g.shelfWidthCm;
  const offset = g.offsetCm;
  const side = g.overflowSide;

  let nX0: number;
  let nX1: number;
  let sX0: number;
  let sX1: number;

  if (side === "right") {
    nX0 = P;
    nX1 = P + N;
    sX0 = offset;
    sX1 = offset + W;
  } else {
    nX0 = 0;
    nX1 = N;
    sX1 = P + N - offset;
    sX0 = sX1 - W;
  }

  const leftRemStart = nX0;
  const leftRemEnd = Math.min(nX1, sX0);
  const leftRemLen = Math.max(0, leftRemEnd - leftRemStart);

  const rightRemStart = Math.max(nX0, sX1);
  const rightRemEnd = nX1;
  const rightRemLen = Math.max(0, rightRemEnd - rightRemStart);

  let remainderRect: NormalizedRectPct | null = null;
  let remainderCm = 0;
  let remainderSide: OverflowSide | null = null;

  if (rightRemLen >= leftRemLen && rightRemLen >= 0.5) {
    remainderCm = round1(rightRemLen);
    remainderRect = toRectPct(rightRemStart, rightRemEnd, g.minXCm, g.totalSpanCm);
    remainderSide = "right";
  } else if (leftRemLen >= 0.5) {
    remainderCm = round1(leftRemLen);
    remainderRect = toRectPct(leftRemStart, leftRemEnd, g.minXCm, g.totalSpanCm);
    remainderSide = "left";
  }

  const rows: OverflowWallRow[] = [];
  for (let shelfNum = 1; shelfNum <= maxRows; shelfNum++) {
    const isOverflowRow = shelfNum === ovNum;
    const primaryHasShelf = shelfNum <= pCount || isOverflowRow;
    const neighborHasShelf = nShift ? shelfNum >= 2 && shelfNum <= nCount + 1 : shelfNum <= nCount;
    const neighborShelfLabelNumber = neighborHasShelf ? shelfNum - nShift : null;
    rows.push({
      shelfNumber: shelfNum,
      isOverflowRow,
      primaryHasShelf,
      neighborHasShelf,
      neighborShelfLabelNumber,
      neighborRemainderRect: isOverflowRow && neighborHasShelf ? remainderRect : null,
      neighborRemainderCm: isOverflowRow && neighborHasShelf ? remainderCm : 0,
      neighborRemainderSide: isOverflowRow && neighborHasShelf && remainderRect ? remainderSide : null,
    });
  }

  let primaryEmptyFromRow: number | null = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!rows[i].primaryHasShelf) {
      primaryEmptyFromRow = rows[i].shelfNumber;
    } else {
      break;
    }
  }

  let neighborEmptyFromRow: number | null = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!rows[i].neighborHasShelf) {
      neighborEmptyFromRow = rows[i].shelfNumber;
    } else {
      break;
    }
  }

  return {
    rows,
    maxRows,
    primaryHeader: `ארון ${params.primaryCode}`,
    neighborHeader: `ארון ${params.neighborCode}`,
    primaryEmptyFromRow,
    neighborEmptyFromRow,
  };
}

/**
 * Concise technical measurement caption displayed quietly below the diagram,
 * e.g. `58 ס״מ · 51.3 מעל א, 6.7 מעל ב`.
 */
export function formatOverflowShelfCaption(
  geom: OverflowShelfGeometry,
  primaryCode: string,
  neighborCode: string
): string {
  const segParts: string[] = [];
  if (geom.primaryOverlapCm > 0) {
    segParts.push(`${geom.primaryOverlapCm} מעל ${primaryCode}`);
  }
  if (geom.neighborOverlapCm > 0) {
    segParts.push(`${geom.neighborOverlapCm} מעל ${neighborCode}`);
  }
  const overhang = round1(geom.leftOverhangCm + geom.rightOverhangCm);
  if (overhang > 0) {
    segParts.push(`בליטה חיצונית ${overhang}`);
  }
  if (segParts.length === 0) {
    return `${geom.shelfWidthCm} ס״מ`;
  }
  return `${geom.shelfWidthCm} ס״מ · ${segParts.join(", ")}`;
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

export interface ShelfLikeForOverlap extends OverflowShelfFields {
  cabinet_id?: number | null;
  cabinet_sync_id?: string | null;
  shelf_number: number;
  deleted_at?: string | null;
}

export interface CabinetLikeForOverlap {
  id?: number | null;
  sync_id?: string | null;
  code: string;
  width_cm?: number | null;
  shelves_count?: number | null;
}

export interface IncomingShelfOverlap {
  sourceCabinetSyncId: string;
  sourceCabinetCode: string;
  sourceCabinetWidthCm: number;
  sourceShelfNumber: number;
  sourceOverflowSide: OverflowSide;
  sourceShelfWidthCm: number;
  sourceOffsetCm: number;
  sourceShelfDisplayLabel: string | null;
  occupiedSideOnPrimary: OverflowSide;
  sourceShelfStartInTargetCm: number;
  sourceShelfEndInTargetCm: number;
  occupiedStartOnPrimaryCm: number;
  occupiedEndOnPrimaryCm: number;
  intrusionCm: number;
  edgeSnapOffsetCm: number;
  /** 1 = direct neighbor overflowing onto target; 2+ = extra-wide shelf propagated across intermediate cabinet(s). */
  hops?: number;
}

export interface IncomingCoverageSegment {
  incoming: IncomingShelfOverlap;
  rect: NormalizedRectPct;
}

export interface ShelfIncomingCoverage {
  cabinetWidthCm: number;
  coveredCm: number;
  uncoveredCm: number;
  isFullyCovered: boolean;
  segments: IncomingCoverageSegment[];
  /** Largest contiguous uncovered interval in [0, 100]% LTR coordinates, or null when fully covered. */
  freeGapRect: NormalizedRectPct | null;
  freeGapStartCm: number;
  freeGapEndCm: number;
}

export type CompactShelfTargetMode = "inline" | "stacked-medium" | "stacked-tight";

export interface CompactShelfTargetLayout {
  mode: CompactShelfTargetMode;
  targetLabel: string;
}

export interface ShelfOverflowCollision {
  incoming: IncomingShelfOverlap;
  overlapCm: number;
  kind: "facing_each_other" | "chain";
}

export interface ShelfOutgoingEvaluation {
  hasCollision: boolean;
  collisions: ShelfOverflowCollision[];
  suggestedSnapOffsetCm: number | null;
  snapSource: IncomingShelfOverlap | null;
}

const COLLISION_EPSILON_CM = 0.05;

function resolveCabinetByShelfRow(
  shelf: ShelfLikeForOverlap,
  cabinets: readonly CabinetLikeForOverlap[]
): CabinetLikeForOverlap | null {
  const sid = String(shelf.cabinet_sync_id || "").trim();
  if (sid) {
    const bySid = cabinets.find((c) => String(c.sync_id || "").trim() === sid);
    if (bySid) return bySid;
  }
  if (shelf.cabinet_id != null) {
    const byId = cabinets.find((c) => c.id != null && c.id === shelf.cabinet_id);
    if (byId) return byId;
  }
  return null;
}

/**
 * Discovers the immediately adjacent wall cabinet next to `currentCab` on `side` ("left" or "right")
 * using existing overflow links (preferring matching `shelfNumber`, then falling back to any shelf link).
 * Zero schema changes required.
 */
function findAdjacentWallCabinet(
  currentCab: CabinetLikeForOverlap,
  side: OverflowSide,
  shelfNumber: number,
  cabinets: readonly CabinetLikeForOverlap[],
  cabinetShelves: readonly ShelfLikeForOverlap[],
  excludedSyncIds: ReadonlySet<string>
): CabinetLikeForOverlap | null {
  const currSid = String(currentCab.sync_id || "").trim();
  if (!currSid) return null;
  const oppositeSide: OverflowSide = side === "left" ? "right" : "left";

  const pickTarget = (matchSameShelf: boolean): CabinetLikeForOverlap | null => {
    // 1. Outgoing overflow link from currentCab toward `side`
    for (const row of cabinetShelves) {
      if (!row || row.deleted_at) continue;
      if (matchSameShelf && Math.round(Number(row.shelf_number)) !== shelfNumber) continue;
      const src = resolveCabinetByShelfRow(row, cabinets);
      const srcSid = String(src?.sync_id || "").trim();
      if (!src || srcSid !== currSid) continue;
      const cfg = normalizeOverflowConfig(row);
      if (!cfg || cfg.overflow_side !== side) continue;
      if (excludedSyncIds.has(cfg.overflow_cabinet_sync_id)) continue;
      const next = cabinets.find(
        (c) => String(c.sync_id || "").trim() === cfg.overflow_cabinet_sync_id
      );
      if (next) return next;
    }

    // 2. Incoming overflow link from another cabinet into currentCab on `oppositeSide`
    //    (e.g. C -> B on "right" implies C sits immediately to the "left" of B)
    for (const row of cabinetShelves) {
      if (!row || row.deleted_at) continue;
      if (matchSameShelf && Math.round(Number(row.shelf_number)) !== shelfNumber) continue;
      const cfg = normalizeOverflowConfig(row);
      if (!cfg || cfg.overflow_cabinet_sync_id !== currSid || cfg.overflow_side !== oppositeSide) {
        continue;
      }
      const other = resolveCabinetByShelfRow(row, cabinets);
      const otherSid = String(other?.sync_id || "").trim();
      if (!other || !otherSid || excludedSyncIds.has(otherSid)) continue;
      return other;
    }

    return null;
  };

  return pickTarget(true) ?? pickTarget(false);
}

/**
 * Finds all shelves from OTHER cabinets that overflow onto `targetCabinet` at `shelfNumber`,
 * computed in `targetCabinet`s local left-to-right cm frame `[0, targetWidthCm]`.
 * - Returns an array covering ALL neighbors (from left and/or right).
 * - Propagates extra-wide shelves past an intermediate cabinet onto the next cabinet along the wall chain.
 * - Keeps direct (hops === 1) entries even when `intrusionCm === 0` so facing-each-other configs remain visible to collision checks.
 */
export function findIncomingShelfOverlaps(params: {
  targetCabinet: CabinetLikeForOverlap | null | undefined;
  shelfNumber: number | null | undefined;
  cabinets: readonly CabinetLikeForOverlap[];
  cabinetShelves: readonly ShelfLikeForOverlap[];
}): IncomingShelfOverlap[] {
  const target = params.targetCabinet;
  const targetSid = String(target?.sync_id || "").trim();
  const shelfNum = params.shelfNumber != null ? Math.round(Number(params.shelfNumber)) : NaN;
  if (!target || !targetSid || !Number.isFinite(shelfNum) || shelfNum <= 0) {
    return [];
  }

  const byKey = new Map<string, IncomingShelfOverlap>();
  const maxHops = Math.max(2, params.cabinets.length + 1);

  for (const row of params.cabinetShelves) {
    if (!row || row.deleted_at) continue;
    if (Math.round(Number(row.shelf_number)) !== shelfNum) continue;
    const cfg = normalizeOverflowConfig(row);
    if (!cfg) continue;

    const sourceCab = resolveCabinetByShelfRow(row, params.cabinets);
    const sourceSid = String(sourceCab?.sync_id || "").trim();
    if (!sourceCab || !sourceSid) continue;

    let currCab: CabinetLikeForOverlap | null = params.cabinets.find(
      (c) => String(c.sync_id || "").trim() === cfg.overflow_cabinet_sync_id
    ) ?? null;
    if (!currCab) continue;
    let currSid = String(currCab.sync_id || "").trim();
    if (!currSid || currSid === sourceSid) continue;

    const W_A = safeCabinetWidthCm(sourceCab.width_cm);
    const visited = new Set<string>([sourceSid]);
    let currStart: number;
    let currEnd: number;

    if (cfg.overflow_side === "right") {
      // Source sits to the LEFT of first neighbor ([-W_A, 0]) and extends right.
      currStart = round1(cfg.overflow_offset_cm - W_A);
      currEnd = round1(cfg.overflow_offset_cm + cfg.overflow_width_cm - W_A);
    } else {
      // Source sits to the RIGHT of first neighbor ([W_first, W_first + W_A]) and extends left.
      const W_first = safeCabinetWidthCm(currCab.width_cm);
      currEnd = round1(W_first + W_A - cfg.overflow_offset_cm);
      currStart = round1(currEnd - cfg.overflow_width_cm);
    }

    for (let hops = 1; hops <= maxHops && currCab; hops++) {
      currSid = String(currCab.sync_id || "").trim();
      if (!currSid || visited.has(currSid)) break;
      visited.add(currSid);

      const W_curr = safeCabinetWidthCm(currCab.width_cm);

      if (currSid === targetSid) {
        const clampedStart = round1(Math.max(0, Math.min(W_curr, currStart)));
        const clampedEnd = round1(Math.max(clampedStart, Math.min(W_curr, currEnd)));
        const intrusionCm = round1(Math.max(0, clampedEnd - clampedStart));

        // Direct entries are always included (for facing-each-other collision checks).
        // Transitive multi-hop entries are included only when they physically intrude.
        if (hops === 1 || intrusionCm > COLLISION_EPSILON_CM) {
          const occupiedSideOnPrimary: OverflowSide =
            cfg.overflow_side === "right" ? "left" : "right";
          const edgeSnapOffsetCm =
            occupiedSideOnPrimary === "left"
              ? round1(Math.max(0, clampedEnd))
              : round1(Math.max(0, W_curr - clampedStart));

          const entry: IncomingShelfOverlap = {
            sourceCabinetSyncId: sourceSid,
            sourceCabinetCode: sourceCab.code,
            sourceCabinetWidthCm: W_A,
            sourceShelfNumber: shelfNum,
            sourceOverflowSide: cfg.overflow_side,
            sourceShelfWidthCm: cfg.overflow_width_cm,
            sourceOffsetCm: cfg.overflow_offset_cm,
            sourceShelfDisplayLabel: cfg.shelf_display_label,
            occupiedSideOnPrimary,
            sourceShelfStartInTargetCm: currStart,
            sourceShelfEndInTargetCm: currEnd,
            occupiedStartOnPrimaryCm: clampedStart,
            occupiedEndOnPrimaryCm: clampedEnd,
            intrusionCm,
            edgeSnapOffsetCm,
            hops,
          };

          const dedupeKey = sourceSid + "::" + shelfNum;
          const prev = byKey.get(dedupeKey);
          if (!prev || (prev.hops ?? 1) > hops) {
            byKey.set(dedupeKey, entry);
          }
        }
        break;
      }

      // Check whether this extra-wide shelf continues past currCab toward the next wall cabinet.
      const extendsPast =
        cfg.overflow_side === "left"
          ? currStart < -COLLISION_EPSILON_CM
          : currEnd > W_curr + COLLISION_EPSILON_CM;
      if (!extendsPast) break;

      const nextCab = findAdjacentWallCabinet(
        currCab,
        cfg.overflow_side,
        shelfNum,
        params.cabinets,
        params.cabinetShelves,
        visited
      );
      if (!nextCab) break;

      const W_next = safeCabinetWidthCm(nextCab.width_cm);
      if (cfg.overflow_side === "left") {
        // currCab left edge (0) maps to nextCab right edge (W_next)
        currStart = round1(currStart + W_next);
        currEnd = round1(currEnd + W_next);
      } else {
        // currCab right edge (W_curr) maps to nextCab left edge (0)
        currStart = round1(currStart - W_curr);
        currEnd = round1(currEnd - W_curr);
      }
      currCab = nextCab;
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.occupiedStartOnPrimaryCm !== b.occupiedStartOnPrimaryCm) {
      return a.occupiedStartOnPrimaryCm - b.occupiedStartOnPrimaryCm;
    }
    if (a.occupiedSideOnPrimary !== b.occupiedSideOnPrimary) {
      return a.occupiedSideOnPrimary === "left" ? -1 : 1;
    }
    return a.sourceCabinetCode.localeCompare(b.sourceCabinetCode, "he");
  });
}

/**
 * Lists sorted unique shelf numbers where `targetCabinet` receives an incoming overflow
 * (including extra-wide multi-hop shelves propagated past an intermediate cabinet).
 */
export function findIncomingShelfNumbers(params: {
  targetCabinet: CabinetLikeForOverlap | null | undefined;
  cabinets: readonly CabinetLikeForOverlap[];
  cabinetShelves: readonly ShelfLikeForOverlap[];
}): number[] {
  const targetSid = String(params.targetCabinet?.sync_id || "").trim();
  if (!targetSid) return [];
  const candidateShelfNums = new Set<number>();
  for (const row of params.cabinetShelves) {
    if (!row || row.deleted_at) continue;
    if (!normalizeOverflowConfig(row)) continue;
    const n = Math.round(Number(row.shelf_number));
    if (Number.isFinite(n) && n > 0) candidateShelfNums.add(n);
  }
  const nums: number[] = [];
  for (const shelfNum of Array.from(candidateShelfNums).sort((a, b) => a - b)) {
    const inc = findIncomingShelfOverlaps({
      targetCabinet: params.targetCabinet,
      shelfNumber: shelfNum,
      cabinets: params.cabinets,
      cabinetShelves: params.cabinetShelves,
    });
    if (inc.length > 0) nums.push(shelfNum);
  }
  return nums;
}

/**
 * Computes exact proportional LTR coverage of a cabinet shelf from all incoming neighbor overlaps.
 * Merges overlapping intervals so total coverage never exceeds `cabinetWidthCm`.
 */
export function computeShelfIncomingCoverage(
  cabinetWidthCm: number | null | undefined,
  incomingOverlaps: readonly IncomingShelfOverlap[]
): ShelfIncomingCoverage {
  const P = safeCabinetWidthCm(cabinetWidthCm);
  const visible = incomingOverlaps
    .filter((inc) => inc.intrusionCm > COLLISION_EPSILON_CM)
    .slice()
    .sort((a, b) => a.occupiedStartOnPrimaryCm - b.occupiedStartOnPrimaryCm);

  const segments: IncomingCoverageSegment[] = visible.map((inc) => ({
    incoming: inc,
    rect: toRectPct(inc.occupiedStartOnPrimaryCm, inc.occupiedEndOnPrimaryCm, 0, P),
  }));

  if (visible.length === 0) {
    return {
      cabinetWidthCm: P,
      coveredCm: 0,
      uncoveredCm: P,
      isFullyCovered: false,
      segments: [],
      freeGapRect: { leftPct: 0, widthPct: 100 },
      freeGapStartCm: 0,
      freeGapEndCm: P,
    };
  }

  // Merge occupied intervals in [0, P]
  const merged: Array<[number, number]> = [];
  for (const inc of visible) {
    const s = Math.max(0, Math.min(P, inc.occupiedStartOnPrimaryCm));
    const e = Math.max(s, Math.min(P, inc.occupiedEndOnPrimaryCm));
    if (e - s <= 0) continue;
    const last = merged[merged.length - 1];
    if (last && s <= last[1] + COLLISION_EPSILON_CM) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }

  const coveredCm = round1(Math.min(P, merged.reduce((sum, [s, e]) => sum + (e - s), 0)));
  const uncoveredCm = round1(Math.max(0, P - coveredCm));
  const isFullyCovered = coveredCm > 0 && uncoveredCm <= COLLISION_EPSILON_CM;

  if (isFullyCovered) {
    return {
      cabinetWidthCm: P,
      coveredCm,
      uncoveredCm: 0,
      isFullyCovered: true,
      segments,
      freeGapRect: null,
      freeGapStartCm: 0,
      freeGapEndCm: 0,
    };
  }

  // Find largest contiguous uncovered gap in [0, P]
  let bestStart = 0;
  let bestEnd = 0;
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s - cursor > bestEnd - bestStart) {
      bestStart = cursor;
      bestEnd = s;
    }
    cursor = Math.max(cursor, e);
  }
  if (P - cursor > bestEnd - bestStart) {
    bestStart = cursor;
    bestEnd = P;
  }

  const gapStart = round1(bestStart);
  const gapEnd = round1(bestEnd);
  return {
    cabinetWidthCm: P,
    coveredCm,
    uncoveredCm,
    isFullyCovered: false,
    segments,
    freeGapRect: gapEnd > gapStart ? toRectPct(gapStart, gapEnd, 0, P) : null,
    freeGapStartCm: gapStart,
    freeGapEndCm: gapEnd,
  };
}

/**
 * Picks a clean non-truncating layout for a target shelf badge based on its visual width percentage.
 * Prevents the "מ... הספר נמצא כאן" truncation when a neighbor strip narrows the shelf bar.
 */
export function resolveCompactShelfTargetLayout(
  widthPct: number,
  compact = false
): CompactShelfTargetLayout {
  if (compact) {
    if (widthPct >= 62) {
      return { mode: "inline", targetLabel: "כאן" };
    }
    if (widthPct >= 34) {
      return { mode: "stacked-medium", targetLabel: "הספר כאן" };
    }
    return { mode: "stacked-tight", targetLabel: "כאן" };
  }
  if (widthPct >= 58) {
    return { mode: "inline", targetLabel: "הספר נמצא כאן" };
  }
  if (widthPct >= 36) {
    return { mode: "stacked-medium", targetLabel: "הספר כאן" };
  }
  return { mode: "stacked-tight", targetLabel: "כאן" };
}

/**
 * Evaluates a cabinets outgoing overflow shelf against incoming overlaps on the same shelf number.
 * Detects both chain collisions (A -> B -> C) and facing-each-other collisions (A -> B and B -> A).
 */
export function evaluateOutgoingShelfAgainstIncoming(params: {
  targetWidthCm?: number | null;
  outgoing: OverflowShelfConfig | null | undefined;
  incomingOverlaps: readonly IncomingShelfOverlap[];
}): ShelfOutgoingEvaluation {
  const outgoing = params.outgoing;
  const incomingList = params.incomingOverlaps;
  if (!outgoing || incomingList.length === 0) {
    return {
      hasCollision: false,
      collisions: [],
      suggestedSnapOffsetCm: null,
      snapSource: null,
    };
  }

  const P = safeCabinetWidthCm(params.targetWidthCm);
  const b0 =
    outgoing.overflow_side === "right"
      ? round1(outgoing.overflow_offset_cm)
      : round1(P - outgoing.overflow_offset_cm - outgoing.overflow_width_cm);
  const b1 =
    outgoing.overflow_side === "right"
      ? round1(outgoing.overflow_offset_cm + outgoing.overflow_width_cm)
      : round1(P - outgoing.overflow_offset_cm);

  const collisions: ShelfOverflowCollision[] = [];
  let suggestedSnapOffsetCm: number | null = null;
  let snapSource: IncomingShelfOverlap | null = null;

  for (const inc of incomingList) {
    const kind: "facing_each_other" | "chain" =
      outgoing.overflow_cabinet_sync_id === inc.sourceCabinetSyncId
        ? "facing_each_other"
        : "chain";

    const overlapCm = round1(
      Math.max(0, Math.min(b1, inc.sourceShelfEndInTargetCm) - Math.max(b0, inc.sourceShelfStartInTargetCm))
    );
    if (overlapCm > COLLISION_EPSILON_CM) {
      collisions.push({ incoming: inc, overlapCm, kind });
    }

    if (
      kind === "chain" &&
      inc.occupiedSideOnPrimary !== outgoing.overflow_side &&
      inc.intrusionCm > 0
    ) {
      if (suggestedSnapOffsetCm == null || inc.edgeSnapOffsetCm > suggestedSnapOffsetCm) {
        suggestedSnapOffsetCm = inc.edgeSnapOffsetCm;
        snapSource = inc;
      }
    }
  }

  return {
    hasCollision: collisions.length > 0,
    collisions,
    suggestedSnapOffsetCm,
    snapSource,
  };
}

/**
 * Projects an incoming overlap strip (in primary cabinets local [0, P] space) onto
 * the normalized [0, 100]% coordinate frame of an `OverflowShelfWallDiagram`.
 */
export function mapIncomingOverlapRectToWallPct(
  incoming: IncomingShelfOverlap,
  geometry: OverflowShelfGeometry
): NormalizedRectPct {
  const pOriginX = geometry.overflowSide === "right" ? 0 : geometry.neighborWidthCm;
  return toRectPct(
    pOriginX + incoming.occupiedStartOnPrimaryCm,
    pOriginX + incoming.occupiedEndOnPrimaryCm,
    geometry.minXCm,
    geometry.totalSpanCm
  );
}

/**
 * Projects an incoming overlap strip (in the neighbor cabinet's local [0, N] space) onto
 * the normalized [0, 100]% coordinate frame of an `OverflowShelfWallDiagram`.
 */
export function mapNeighborIncomingOverlapRectToWallPct(
  incoming: IncomingShelfOverlap,
  geometry: OverflowShelfGeometry
): NormalizedRectPct {
  const nOriginX = geometry.overflowSide === "right" ? geometry.primaryWidthCm : 0;
  return toRectPct(
    nOriginX + incoming.occupiedStartOnPrimaryCm,
    nOriginX + incoming.occupiedEndOnPrimaryCm,
    geometry.minXCm,
    geometry.totalSpanCm
  );
}

export interface TopRowNeighborOnlyShift {
  /** True when shelf 1 has no outgoing overflow of its own and receives top-shelf overflows from both sides OR full coverage. */
  shouldShiftDown: boolean;
  /** Row offset (1 when shifted down so real shelf 1 sits on row 2, 0 otherwise). */
  rowOffset: 0 | 1;
  /** Total visual rows required to render the cabinet (shelves_count + rowOffset). */
  visualRowCount: number;
  /** Visible incoming neighbor overlaps occupying physical row 1 (empty when not shifted). */
  topRowIncoming: IncomingShelfOverlap[];
  /** Coverage geometry of physical row 1 (null when not shifted). */
  topRowCoverage: ShelfIncomingCoverage | null;
}

export interface ShelfVisualRow {
  /** 1-based physical row index on the wall (1 = top row). */
  visualRow: number;
  /** True for the neighbor-only top row when the cabinet lacks an independent top shelf. */
  isNeighborOnlyTopRow: boolean;
  /** Real cabinet shelf number rendered on this row (1..N), or null for the neighbor-only top row. */
  shelfNumber: number | null;
  /** Visible incoming neighbor overlaps aligned to this physical row. */
  incomingOverlaps: IncomingShelfOverlap[];
  /** Coverage geometry for this physical row. */
  coverage: ShelfIncomingCoverage;
}

/**
 * Detects whether `targetCabinet` lacks an independent top shelf on row 1:
 * - No outgoing overflow configured on shelf_number = 1, AND
 * - Incoming overlaps on shelf_number = 1 arrive from BOTH left and right sides, OR cover its full width.
 * Leaves cabinets with their own outgoing overflow or single-side partial overlap untouched.
 */
export function detectTopRowNeighborOnlyShift(params: {
  targetCabinet: CabinetLikeForOverlap | null | undefined;
  cabinets: readonly CabinetLikeForOverlap[];
  cabinetShelves: readonly ShelfLikeForOverlap[];
  shelvesCountOverride?: number | null;
}): TopRowNeighborOnlyShift {
  const target = params.targetCabinet;
  const targetSid = String(target?.sync_id || "").trim();
  const baseCount = Math.max(
    1,
    Math.min(20, Math.round(Number(params.shelvesCountOverride ?? target?.shelves_count) || 5))
  );
  if (!target || !targetSid) {
    return {
      shouldShiftDown: false,
      rowOffset: 0,
      visualRowCount: baseCount,
      topRowIncoming: [],
      topRowCoverage: null,
    };
  }

  const shelf1Row = params.cabinetShelves.find(
    (s) =>
      s &&
      !s.deleted_at &&
      Math.round(Number(s.shelf_number)) === 1 &&
      ((targetSid && String(s.cabinet_sync_id || "").trim() === targetSid) ||
        (target.id != null && s.cabinet_id === target.id))
  );
  if (normalizeOverflowConfig(shelf1Row)) {
    return {
      shouldShiftDown: false,
      rowOffset: 0,
      visualRowCount: baseCount,
      topRowIncoming: [],
      topRowCoverage: null,
    };
  }

  const topRowIncoming = findIncomingShelfOverlaps({
    targetCabinet: target,
    shelfNumber: 1,
    cabinets: params.cabinets,
    cabinetShelves: params.cabinetShelves,
  }).filter((inc) => inc.intrusionCm > COLLISION_EPSILON_CM);

  if (topRowIncoming.length === 0) {
    return {
      shouldShiftDown: false,
      rowOffset: 0,
      visualRowCount: baseCount,
      topRowIncoming: [],
      topRowCoverage: null,
    };
  }

  const topRowCoverage = computeShelfIncomingCoverage(target.width_cm, topRowIncoming);
  const hasLeft = topRowIncoming.some((inc) => inc.occupiedSideOnPrimary === "left");
  const hasRight = topRowIncoming.some((inc) => inc.occupiedSideOnPrimary === "right");
  const shouldShiftDown = (hasLeft && hasRight) || topRowCoverage.isFullyCovered;

  if (!shouldShiftDown) {
    return {
      shouldShiftDown: false,
      rowOffset: 0,
      visualRowCount: baseCount,
      topRowIncoming: [],
      topRowCoverage: null,
    };
  }

  return {
    shouldShiftDown: true,
    rowOffset: 1,
    visualRowCount: baseCount + 1,
    topRowIncoming,
    topRowCoverage,
  };
}

/**
 * Builds the top-to-bottom visual shelf rows for a cabinet diagram:
 * - Normal cabinets render rows 1..N directly.
 * - When `detectTopRowNeighborOnlyShift` triggers, row 1 is neighbor-only (no "מדף 1" label)
 *   and real shelves 1..N render shifted down on physical rows 2..N+1.
 */
export function buildShiftedShelfVisualRows(params: {
  targetCabinet: CabinetLikeForOverlap | null | undefined;
  cabinets: readonly CabinetLikeForOverlap[];
  cabinetShelves: readonly ShelfLikeForOverlap[];
  shelvesCountOverride?: number | null;
}): ShelfVisualRow[] {
  const target = params.targetCabinet;
  const baseCount = Math.max(
    1,
    Math.min(20, Math.round(Number(params.shelvesCountOverride ?? target?.shelves_count) || 5))
  );
  const shift = detectTopRowNeighborOnlyShift({
    targetCabinet: target,
    cabinets: params.cabinets,
    cabinetShelves: params.cabinetShelves,
    shelvesCountOverride: baseCount,
  });

  const rows: ShelfVisualRow[] = [];
  if (shift.shouldShiftDown && shift.topRowCoverage) {
    rows.push({
      visualRow: 1,
      isNeighborOnlyTopRow: true,
      shelfNumber: null,
      incomingOverlaps: shift.topRowIncoming,
      coverage: shift.topRowCoverage,
    });
    for (let realShelf = 1; realShelf <= baseCount; realShelf++) {
      const visualRow = realShelf + 1;
      const incoming = findIncomingShelfOverlaps({
        targetCabinet: target,
        shelfNumber: visualRow,
        cabinets: params.cabinets,
        cabinetShelves: params.cabinetShelves,
      }).filter((inc) => inc.intrusionCm > COLLISION_EPSILON_CM);
      rows.push({
        visualRow,
        isNeighborOnlyTopRow: false,
        shelfNumber: realShelf,
        incomingOverlaps: incoming,
        coverage: computeShelfIncomingCoverage(target?.width_cm, incoming),
      });
    }
    return rows;
  }

  for (let realShelf = 1; realShelf <= baseCount; realShelf++) {
    const incoming = findIncomingShelfOverlaps({
      targetCabinet: target,
      shelfNumber: realShelf,
      cabinets: params.cabinets,
      cabinetShelves: params.cabinetShelves,
    }).filter((inc) => inc.intrusionCm > COLLISION_EPSILON_CM);
    rows.push({
      visualRow: realShelf,
      isNeighborOnlyTopRow: false,
      shelfNumber: realShelf,
      incomingOverlaps: incoming,
      coverage: computeShelfIncomingCoverage(target?.width_cm, incoming),
    });
  }
  return rows;
}

/**
 * Unambiguous Hebrew label for the overflow offset input, matching `computeOverflowShelfGeometry`.
 */
export function formatOverflowOffsetFieldLabel(
  primaryCode: string,
  overflowSide: OverflowSide
): string {
  return overflowSide === "left"
    ? `מרחק מהקצה הימני של ארון ${primaryCode} (ס״מ)`
    : `מרחק מהקצה השמאלי של ארון ${primaryCode} (ס״מ)`;
}

/**
 * Proportionally stretches incoming neighbor strips across 100% of a neighbor-only row width,
 * preserving the exact mathematical ratio of their `intrusionCm` values (reader views only).
 * Used when a cabinet has no independent top shelf on row 1 so wood-divider gaps do not appear.
 */
export function computeProportionalNeighborRowSegments(
  incomingOverlaps: readonly IncomingShelfOverlap[]
): IncomingCoverageSegment[] {
  const visible = incomingOverlaps
    .filter((inc) => inc.intrusionCm > COLLISION_EPSILON_CM)
    .slice()
    .sort((a, b) => a.occupiedStartOnPrimaryCm - b.occupiedStartOnPrimaryCm);
  if (visible.length === 0) return [];
  const totalIntrusion = visible.reduce((sum, inc) => sum + inc.intrusionCm, 0);
  if (totalIntrusion <= 0) return [];

  let cursorPct = 0;
  return visible.map((inc, idx) => {
    const isLast = idx === visible.length - 1;
    const widthPct = isLast
      ? round3(Math.max(0, 100 - cursorPct))
      : round3((inc.intrusionCm / totalIntrusion) * 100);
    const leftPct = round3(cursorPct);
    cursorPct = leftPct + widthPct;
    return {
      incoming: inc,
      rect: { leftPct, widthPct },
    };
  });
}
