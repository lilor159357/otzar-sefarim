// =========================================================================
// Measured Shelf Stale Detection & Safe Location Timestamp Helpers
// =========================================================================

import { parseShelfType, type ShelfType } from "./shelfModel.ts";

export interface SessionMeasuredTargetMeta {
  cabinetId?: number | string | null;
  cabinetSyncId?: string | null;
  shelfNumber?: number | null;
  measuredAt?: string | null;
}

export interface ResolveNextLocationUpdatedAtParams {
  isNew?: boolean;
  prevCabinetId?: number | string | null;
  prevShelfNumber?: number | null;
  nextCabinetId?: number | string | null;
  nextShelfNumber?: number | null;
  prevLocationUpdatedAt?: string | null;
  prevCreatedAt?: string | null;
  prevUpdatedAt?: string | null;
  nowIso: string;
  sessionMeasuredTarget?: SessionMeasuredTargetMeta | null;
}

export interface StaleShelfInput {
  cabinetRef: string | number;
  shelfNumber: number;
  shelfType?: ShelfType | string | null;
  widthCm?: number | null;
  standingCm?: number | null;
  lyingCm?: number | null;
  measuredAt?: string | null;
}

export interface StaleBookInput {
  cabinetRef?: string | number | null;
  shelfNumber?: number | null;
  location_updated_at?: string | null;
  deleted_at?: string | null;
}

export interface ShelfStaleStatus {
  shelfKey: string;
  isMeasured: boolean;
  needsRemeasure: boolean;
  addedBooksCount: number;
  measuredAtMs: number | null;
  freeCm: number;
  shelfType: ShelfType;
  widthCm: number;
  standingCm: number;
  lyingCm: number;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

export function parseIsoTimestampMs(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

export function areIsoTimestampsEqual(a: unknown, b: unknown): boolean {
  const msA = parseIsoTimestampMs(a);
  const msB = parseIsoTimestampMs(b);
  return msA !== null && msB !== null && msA === msB;
}

export function isBookAddedAfterShelfMeasurement(
  bookLocationUpdatedAt: unknown,
  shelfMeasuredAt: unknown
): boolean {
  const measuredMs = parseIsoTimestampMs(shelfMeasuredAt);
  if (measuredMs === null) return false;
  const locMs = parseIsoTimestampMs(bookLocationUpdatedAt);
  if (locMs === null) return false;
  return locMs > measuredMs;
}

export function normalizeLocationRef(raw: unknown): string | null {
  if (raw === null || raw === undefined || typeof raw === "boolean") return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? String(Math.round(raw)) : null;
  }
  const str = String(raw).trim();
  if (!str || str === "0" || str === "null" || str === "undefined") return null;
  const asNum = Number(str);
  if (Number.isFinite(asNum) && String(Math.round(asNum)) === str) {
    return asNum > 0 ? String(Math.round(asNum)) : null;
  }
  return str;
}

export function normalizeLocationShelf(raw: unknown, hasCabinet: boolean): number | null {
  if (!hasCabinet) return null;
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

export function buildShelfLocationKey(
  cabinetRef: string | number | null | undefined,
  shelfNumber: number | null | undefined
): string | null {
  const cab = normalizeLocationRef(cabinetRef);
  const shelf = normalizeLocationShelf(shelfNumber, cab !== null);
  if (cab === null || shelf === null) return null;
  return cab + ":" + String(shelf);
}

export function resolveNextLocationUpdatedAt(params: ResolveNextLocationUpdatedAtParams): string {
  const prevCab = normalizeLocationRef(params.prevCabinetId);
  const nextCab = normalizeLocationRef(params.nextCabinetId);
  const prevShelf = normalizeLocationShelf(params.prevShelfNumber, prevCab !== null);
  const nextShelf = normalizeLocationShelf(params.nextShelfNumber, nextCab !== null);

  const locationChanged = params.isNew || prevCab !== nextCab || prevShelf !== nextShelf;
  const preservedExisting =
    String(params.prevLocationUpdatedAt || "").trim() ||
    String(params.prevCreatedAt || "").trim() ||
    String(params.prevUpdatedAt || "").trim() ||
    params.nowIso;

  if (!locationChanged) {
    return preservedExisting;
  }

  const sess = params.sessionMeasuredTarget;
  if (sess && nextCab !== null && nextShelf !== null) {
    const sessMeasuredMs = parseIsoTimestampMs(sess.measuredAt);
    const sessCab = normalizeLocationRef(sess.cabinetId ?? sess.cabinetSyncId);
    const sessShelf = normalizeLocationShelf(sess.shelfNumber, sessCab !== null);
    if (
      sessMeasuredMs !== null &&
      sessCab !== null &&
      sessShelf !== null &&
      sessCab === nextCab &&
      sessShelf === nextShelf
    ) {
      return new Date(sessMeasuredMs).toISOString();
    }
  }

  return params.nowIso;
}

export function applyInitialRelayShelfMeasuredMeta(
  initialMeta: Record<string, unknown>,
  params: {
    resolvedCabId: number | null;
    cabinetSyncId?: string | null;
    defaultShelfNumber: number | null;
    rawMeasuredAt: unknown;
  }
): void {
  const measuredMs = parseIsoTimestampMs(params.rawMeasuredAt);
  const shelfNum = normalizeLocationShelf(
    params.defaultShelfNumber,
    params.resolvedCabId !== null || normalizeLocationRef(params.cabinetSyncId) !== null
  );
  if (measuredMs === null || shelfNum === null) return;
  if (params.resolvedCabId !== null && params.resolvedCabId > 0) {
    initialMeta._shelf_measured_cab_id = Math.round(params.resolvedCabId);
  }
  const cleanSync = normalizeLocationRef(params.cabinetSyncId);
  if (cleanSync) {
    initialMeta._shelf_measured_cab_sync_id = cleanSync;
  }
  initialMeta._shelf_measured_shelf_num = shelfNum;
  initialMeta._shelf_measured_at = new Date(measuredMs).toISOString();
}

export function preserveRelayShelfMeasuredMeta(
  preMeta: Record<string, unknown> | null | undefined,
  extracted: Record<string, unknown> | null | undefined
): void {
  if (!preMeta || !extracted || typeof extracted !== "object") return;
  const measuredMs = parseIsoTimestampMs(preMeta._shelf_measured_at);
  if (measuredMs === null) return;
  const shelfNum = normalizeLocationShelf(preMeta._shelf_measured_shelf_num, true);
  if (shelfNum === null) return;
  if (preMeta._shelf_measured_cab_id != null) {
    extracted._shelf_measured_cab_id = preMeta._shelf_measured_cab_id;
  }
  if (preMeta._shelf_measured_cab_sync_id) {
    extracted._shelf_measured_cab_sync_id = preMeta._shelf_measured_cab_sync_id;
  }
  extracted._shelf_measured_shelf_num = shelfNum;
  extracted._shelf_measured_at = new Date(measuredMs).toISOString();
}

export function resolveRelaySessionMeasuredTarget(
  extracted: Record<string, unknown> | null | undefined
): SessionMeasuredTargetMeta | null {
  if (!extracted || typeof extracted !== "object") return null;
  const measuredMs = parseIsoTimestampMs(extracted._shelf_measured_at);
  if (measuredMs === null) return null;
  const cabId = normalizeLocationRef(extracted._shelf_measured_cab_id);
  const cabSyncId = normalizeLocationRef(extracted._shelf_measured_cab_sync_id);
  const shelfNum = normalizeLocationShelf(
    extracted._shelf_measured_shelf_num,
    cabId !== null || cabSyncId !== null
  );
  if (shelfNum === null || (cabId === null && cabSyncId === null)) return null;
  return {
    cabinetId: cabId ?? cabSyncId,
    cabinetSyncId: cabSyncId,
    shelfNumber: shelfNum,
    measuredAt: new Date(measuredMs).toISOString(),
  };
}

export function computeStaleShelfStatuses(
  shelves: StaleShelfInput[],
  books: StaleBookInput[]
): {
  byKey: Map<string, ShelfStaleStatus>;
  staleShelvesCount: number;
  staleAddedBooksCount: number;
} {
  const byKey = new Map<string, ShelfStaleStatus>();

  for (const sh of shelves) {
    const key = buildShelfLocationKey(sh.cabinetRef, sh.shelfNumber);
    if (!key) continue;
    const measuredAtMs = parseIsoTimestampMs(sh.measuredAt);
    const isMeasured = measuredAtMs !== null;
    const shelfType = parseShelfType(sh.shelfType);
    const widthCm = Math.max(0, round1(Number(sh.widthCm) || 0));
    const standingCm = Math.max(0, round1(Number(sh.standingCm) || 0));
    const lyingCm = Math.max(0, round1(Number(sh.lyingCm) || 0));
    const freeCm =
      shelfType === "standard" && widthCm > 0
        ? Math.max(0, round1(widthCm - standingCm))
        : 0;

    byKey.set(key, {
      shelfKey: key,
      isMeasured,
      needsRemeasure: false,
      addedBooksCount: 0,
      measuredAtMs,
      freeCm,
      shelfType,
      widthCm,
      standingCm,
      lyingCm,
    });
  }

  for (const b of books) {
    if (b.deleted_at != null && String(b.deleted_at).trim() !== "") continue;
    const key = buildShelfLocationKey(b.cabinetRef, b.shelfNumber);
    if (!key) continue;
    const entry = byKey.get(key);
    if (!entry || entry.measuredAtMs === null) continue;
    const locMs = parseIsoTimestampMs(b.location_updated_at);
    if (locMs !== null && locMs > entry.measuredAtMs) {
      entry.addedBooksCount += 1;
      entry.needsRemeasure = true;
    }
  }

  let staleShelvesCount = 0;
  let staleAddedBooksCount = 0;
  for (const entry of byKey.values()) {
    if (entry.needsRemeasure && entry.addedBooksCount > 0) {
      staleShelvesCount += 1;
      staleAddedBooksCount += entry.addedBooksCount;
    }
  }

  return { byKey, staleShelvesCount, staleAddedBooksCount };
}
