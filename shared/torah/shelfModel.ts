// =========================================================================
// Unified Shelf Entity Model (4 Core Fields + Measured Timestamp)
// =========================================================================

export type ShelfType = "standard" | "overflow";

export interface UnifiedShelfDoc {
  id?: number;
  sync_id: string;
  cabinet_id?: number | null;
  cabinet_sync_id: string;
  cabinet_code?: string;
  shelf_number: number;
  shelf_type: ShelfType;
  width_cm: number;
  standing_cm: number;
  lying_cm: number;
  measured_at: string | null;
  expected_book_count?: number | null;
  expected_book_counted_at?: string | null;
  overflow_cabinet_sync_id?: string | null;
  overflow_side?: "right" | "left" | null;
  overflow_width_cm?: number | null;
  overflow_offset_cm?: number | null;
  shelf_display_label?: string | null;
  updated_at: string;
  deleted_at: string | null;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

export function parseShelfType(raw?: unknown): ShelfType {
  return raw === "overflow" ? "overflow" : "standard";
}

export function normalizeShelfNumber(raw: unknown): number {
  const n = Math.round(Number(raw) || 1);
  return Math.max(1, Math.min(99, n));
}

export function buildCabinetShelfSyncId(cabinetSyncId: string, shelfNumber: number): string {
  const cab = String(cabinetSyncId || "").trim();
  const s = normalizeShelfNumber(shelfNumber);
  return cab ? `${cab}__s${s}` : `cab_s${s}_${Date.now()}`;
}

export function computeStandingCmFromFreeCm(widthCm: number, freeCm: number): number {
  const safeW = Number.isFinite(widthCm) && widthCm > 0 ? round1(widthCm) : 0;
  const safeFree = Number.isFinite(freeCm) && freeCm >= 0 ? round1(freeCm) : 0;
  return Math.max(0, round1(safeW - safeFree));
}

export function computeFreeCmFromStandingCm(widthCm: number, standingCm: number): number {
  const safeW = Number.isFinite(widthCm) && widthCm > 0 ? round1(widthCm) : 0;
  const safeStand = Number.isFinite(standingCm) && standingCm >= 0 ? round1(standingCm) : 0;
  return Math.max(0, round1(safeW - safeStand));
}

export function computeStandardRemainingFreeCm(shelf: {
  shelf_type?: ShelfType | string | null;
  width_cm?: number | null;
  standing_cm?: number | null;
}): number {
  if (parseShelfType(shelf.shelf_type) === "overflow") return 0;
  return computeFreeCmFromStandingCm(Number(shelf.width_cm) || 0, Number(shelf.standing_cm) || 0);
}

export interface BuildQuickShelfParams {
  cabinetSyncId: string;
  cabinetId?: number | null;
  cabinetCode?: string;
  shelfNumber: number;
  shelfType: ShelfType;
  widthCm: number;
  freeCm?: number | null;
  directStandingCm?: number | null;
  lyingCm?: number | null;
  measuredAt?: string | null;
  updatedAt?: string;
}

export function buildUnifiedShelfWritePayload(params: BuildQuickShelfParams): UnifiedShelfDoc {
  const shelfNumber = normalizeShelfNumber(params.shelfNumber);
  const shelfType = parseShelfType(params.shelfType);
  const widthCm = Math.max(1, round1(Number(params.widthCm) || 0));
  const lyingCm = Math.max(0, round1(Number(params.lyingCm) || 0));
  const nowIso = String(params.updatedAt || "").trim() || new Date().toISOString();
  const measuredAt =
    params.measuredAt === null
      ? null
      : String(params.measuredAt || "").trim() || nowIso;

  let standingCm = 0;
  if (shelfType === "standard" && params.freeCm != null && Number.isFinite(Number(params.freeCm))) {
    standingCm = computeStandingCmFromFreeCm(widthCm, Number(params.freeCm));
  } else if (params.directStandingCm != null && Number.isFinite(Number(params.directStandingCm))) {
    standingCm = Math.max(0, round1(Number(params.directStandingCm)));
  }

  return {
    sync_id: buildCabinetShelfSyncId(params.cabinetSyncId, shelfNumber),
    cabinet_id: params.cabinetId ?? null,
    cabinet_sync_id: String(params.cabinetSyncId || "").trim(),
    cabinet_code: params.cabinetCode,
    shelf_number: shelfNumber,
    shelf_type: shelfType,
    width_cm: widthCm,
    standing_cm: standingCm,
    lying_cm: lyingCm,
    measured_at: measuredAt,
    updated_at: nowIso,
    deleted_at: null,
  };
}

export function buildMarkShelfFullMeasureParams(params: {
  cabinetSyncId: string;
  cabinetId?: number | null;
  cabinetCode?: string;
  shelfNumber: number;
  widthCm: number;
  lyingCm?: number | null;
  updatedAt?: string;
}): BuildQuickShelfParams {
  const safeWidth = Math.max(1, round1(Number(params.widthCm) || 116));
  const preservedLyingCm = Math.max(0, round1(Number(params.lyingCm) || 0));
  return {
    cabinetSyncId: params.cabinetSyncId,
    cabinetId: params.cabinetId ?? null,
    cabinetCode: params.cabinetCode,
    shelfNumber: normalizeShelfNumber(params.shelfNumber),
    shelfType: "standard",
    widthCm: safeWidth,
    freeCm: 0,
    lyingCm: preservedLyingCm,
    updatedAt: params.updatedAt,
  };
}

export function buildMarkShelfFullWritePayload(params: {
  cabinetSyncId: string;
  cabinetId?: number | null;
  cabinetCode?: string;
  shelfNumber: number;
  widthCm: number;
  lyingCm?: number | null;
  updatedAt?: string;
}): UnifiedShelfDoc {
  return buildUnifiedShelfWritePayload(buildMarkShelfFullMeasureParams(params));
}

export function buildResetShelfPayload(params: {
  cabinetSyncId: string;
  cabinetId?: number | null;
  cabinetCode?: string;
  shelfNumber: number;
  widthCm: number;
  shelfType?: ShelfType;
  updatedAt?: string;
}): UnifiedShelfDoc {
  const shelfNumber = normalizeShelfNumber(params.shelfNumber);
  const nowIso = String(params.updatedAt || "").trim() || new Date().toISOString();
  return {
    sync_id: buildCabinetShelfSyncId(params.cabinetSyncId, shelfNumber),
    cabinet_id: params.cabinetId ?? null,
    cabinet_sync_id: String(params.cabinetSyncId || "").trim(),
    cabinet_code: params.cabinetCode,
    shelf_number: shelfNumber,
    shelf_type: parseShelfType(params.shelfType),
    width_cm: Math.max(1, round1(Number(params.widthCm) || 116)),
    standing_cm: 0,
    lying_cm: 0,
    measured_at: null,
    updated_at: nowIso,
    deleted_at: null,
  };
}

export interface QuickMeasureFormValues {
  shelfType: ShelfType;
  widthCmText: string;
  freeCmText: string;
  standingCmText: string;
  lyingCmText: string;
  isMeasured: boolean;
}

export function extractShelfQuickFormValues(
  shelf: Partial<UnifiedShelfDoc> | null | undefined,
  defaultWidthCm: number,
  options?: { isRoofSlot?: boolean }
): QuickMeasureFormValues {
  const safeDefaultW = Number.isFinite(defaultWidthCm) && defaultWidthCm > 0 ? round1(defaultWidthCm) : 116;
  const isMeasured = Boolean(shelf && shelf.measured_at);
  const shelfType: ShelfType = shelf
    ? parseShelfType(shelf.shelf_type)
    : options?.isRoofSlot
    ? "overflow"
    : "standard";
  const widthCm =
    shelf && Number(shelf.width_cm) > 0 ? round1(Number(shelf.width_cm)) : safeDefaultW;

  if (!isMeasured || !shelf) {
    return {
      shelfType,
      widthCmText: String(widthCm),
      freeCmText: "",
      standingCmText: "",
      lyingCmText: "0",
      isMeasured: false,
    };
  }

  const standingCm = Math.max(0, round1(Number(shelf.standing_cm) || 0));
  const lyingCm = Math.max(0, round1(Number(shelf.lying_cm) || 0));
  const freeCm = computeFreeCmFromStandingCm(widthCm, standingCm);

  return {
    shelfType,
    widthCmText: String(widthCm),
    freeCmText: String(freeCm),
    standingCmText: String(standingCm),
    lyingCmText: String(lyingCm),
    isMeasured: true,
  };
}
