import type { DbClient } from "./adapter.ts";
import { enqueueSyncOutbox, newSyncId } from "./schema.ts";
import {
  computeCabinetCapacityMetrics,
  getEffectiveShelfWidthCm,
  parseShelfWidthsJson,
  parseSideWallMode,
  serializeShelfWidthsJson,
  type CabinetCapacityDefaults,
} from "../../shared/torah/cabinetCapacity.ts";
import { parseOverflowSide, type OverflowSide } from "../../shared/torah/overflowShelfGeometry.ts";
import {
  buildCabinetShelfSyncId,
  buildMarkShelfFullMeasureParams,
  buildResetShelfPayload,
  buildUnifiedShelfWritePayload,
  normalizeShelfNumber,
  parseShelfType,
  type ShelfType,
  type UnifiedShelfDoc,
} from "../../shared/torah/shelfModel.ts";

export function readCabinetCapacityDefaults(db: DbClient): CabinetCapacityDefaults {
  const rows = db.all<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('default_wall_thickness_cm', 'default_shelf_thickness_cm', 'default_cabinet_height_cm')"
  );
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  const toNum = (v: string | undefined) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  return {
    default_wall_thickness_cm: toNum(map.default_wall_thickness_cm),
    default_shelf_thickness_cm: toNum(map.default_shelf_thickness_cm),
    default_cabinet_height_cm: toNum(map.default_cabinet_height_cm),
  };
}

interface CabLookupRow {
  id: number;
  code: string;
  sync_id: string | null;
  shelves_count: number;
  width_cm: number | null;
  height_cm: number | null;
  wall_thickness_cm: number | null;
  shelf_thickness_cm: number | null;
  internal_dividers: number | null;
  left_wall_mode: string | null;
  right_wall_mode: string | null;
  shelf_widths_json: string | null;
}

function findActiveCabinet(db: DbClient, ref: { cabinetId?: number | null; cabinetSyncId?: string | null }): CabLookupRow | null {
  if (ref.cabinetId != null && Number.isFinite(Number(ref.cabinetId))) {
    const byId = db.get<CabLookupRow>(
      "SELECT id, code, sync_id, shelves_count, width_cm, height_cm, wall_thickness_cm, shelf_thickness_cm, internal_dividers, left_wall_mode, right_wall_mode, shelf_widths_json FROM cabinets WHERE id = ? AND deleted_at IS NULL",
      Number(ref.cabinetId)
    );
    if (byId) return byId;
  }
  const sid = String(ref.cabinetSyncId || "").trim();
  if (sid) {
    const bySid = db.get<CabLookupRow>(
      "SELECT id, code, sync_id, shelves_count, width_cm, height_cm, wall_thickness_cm, shelf_thickness_cm, internal_dividers, left_wall_mode, right_wall_mode, shelf_widths_json FROM cabinets WHERE sync_id = ? AND deleted_at IS NULL",
      sid
    );
    if (bySid) return bySid;
  }
  return null;
}

function ensureCabSyncId(db: DbClient, cab: CabLookupRow): string {
  const existing = String(cab.sync_id || "").trim();
  if (existing) return existing;
  const generated = newSyncId();
  db.run("UPDATE cabinets SET sync_id = ? WHERE id = ?", generated, cab.id);
  return generated;
}

export function resolveCabinetDefaultShelfWidthCm(
  db: DbClient,
  cab: CabLookupRow,
  shelfNumber: number
): number {
  const defaults = readCabinetCapacityDefaults(db);
  const eff = getEffectiveShelfWidthCm(
    {
      width_cm: cab.width_cm,
      height_cm: cab.height_cm,
      shelves_count: cab.shelves_count,
      wall_thickness_cm: cab.wall_thickness_cm,
      shelf_thickness_cm: cab.shelf_thickness_cm,
      internal_dividers: cab.internal_dividers,
      left_wall_mode: parseSideWallMode(cab.left_wall_mode),
      right_wall_mode: parseSideWallMode(cab.right_wall_mode),
      shelf_widths_json: cab.shelf_widths_json,
    },
    shelfNumber,
    defaults
  );
  return eff.widthCm;
}

export function upsertUnifiedShelfInDb(
  db: DbClient,
  params: {
    cabinetId?: number | null;
    cabinetSyncId?: string | null;
    shelfNumber: number;
    shelfType?: ShelfType | string | null;
    widthCm?: number | null;
    freeCm?: number | null;
    standingCm?: number | null;
    lyingCm?: number | null;
    measuredAt?: string | null;
    updatedAt?: string;
    skipOutbox?: boolean;
    syncWidthToCabinetJson?: boolean;
  }
): UnifiedShelfDoc | null {
  const cab = findActiveCabinet(db, { cabinetId: params.cabinetId, cabinetSyncId: params.cabinetSyncId });
  if (!cab) return null;

  const cabSyncId = ensureCabSyncId(db, cab);
  const shelfNumber = normalizeShelfNumber(params.shelfNumber);
  const existing = db.get<Record<string, unknown>>(
    "SELECT * FROM cabinet_shelves WHERE cabinet_id = ? AND shelf_number = ?",
    cab.id,
    shelfNumber
  );

  const defaults = readCabinetCapacityDefaults(db);
  const cabNetWidth = computeCabinetCapacityMetrics(
    {
      width_cm: cab.width_cm,
      height_cm: cab.height_cm,
      shelves_count: cab.shelves_count,
      wall_thickness_cm: cab.wall_thickness_cm,
      shelf_thickness_cm: cab.shelf_thickness_cm,
      internal_dividers: cab.internal_dividers,
      left_wall_mode: parseSideWallMode(cab.left_wall_mode),
      right_wall_mode: parseSideWallMode(cab.right_wall_mode),
    },
    defaults
  ).usableWidthCm;

  const fallbackWidth =
    existing && Number(existing.width_cm) > 0
      ? Number(existing.width_cm)
      : resolveCabinetDefaultShelfWidthCm(db, cab, shelfNumber);

  const chosenWidth =
    params.widthCm != null && Number.isFinite(Number(params.widthCm)) && Number(params.widthCm) > 0
      ? Number(params.widthCm)
      : fallbackWidth;

  const chosenType: ShelfType =
    params.shelfType != null
      ? parseShelfType(params.shelfType)
      : existing
      ? parseShelfType(existing.shelf_type)
      : shelfNumber > (Number(cab.shelves_count) || 5)
      ? "overflow"
      : "standard";

  const nowIso = String(params.updatedAt || "").trim() || new Date().toISOString();
  const doc = buildUnifiedShelfWritePayload({
    cabinetSyncId: cabSyncId,
    cabinetId: cab.id,
    cabinetCode: cab.code,
    shelfNumber,
    shelfType: chosenType,
    widthCm: chosenWidth,
    freeCm: params.freeCm,
    directStandingCm: params.standingCm,
    lyingCm: params.lyingCm ?? (existing ? Number(existing.lying_cm) : 0),
    measuredAt: params.measuredAt === undefined ? nowIso : params.measuredAt,
    updatedAt: nowIso,
  });

  const syncId = String(existing?.sync_id || "").trim() || doc.sync_id || buildCabinetShelfSyncId(cabSyncId, shelfNumber);
  doc.sync_id = syncId;
  if (existing && existing.expected_book_count != null) {
    doc.expected_book_count = Number(existing.expected_book_count);
    doc.expected_book_counted_at = existing.expected_book_counted_at ? String(existing.expected_book_counted_at) : null;
  }
  if (existing && existing.overflow_cabinet_sync_id) {
    doc.overflow_cabinet_sync_id = String(existing.overflow_cabinet_sync_id);
    doc.overflow_side = parseOverflowSide(existing.overflow_side);
    doc.overflow_width_cm = existing.overflow_width_cm != null ? Number(existing.overflow_width_cm) : null;
    doc.overflow_offset_cm = existing.overflow_offset_cm != null ? Number(existing.overflow_offset_cm) : null;
    doc.shelf_display_label = existing.shelf_display_label ? String(existing.shelf_display_label) : null;
  }

  db.run(
    `INSERT INTO cabinet_shelves (
      cabinet_id, shelf_number, shelf_type, width_cm, standing_cm, lying_cm, measured_at, sync_id, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(cabinet_id, shelf_number) DO UPDATE SET
      shelf_type = excluded.shelf_type,
      width_cm = excluded.width_cm,
      standing_cm = excluded.standing_cm,
      lying_cm = excluded.lying_cm,
      measured_at = excluded.measured_at,
      sync_id = excluded.sync_id,
      updated_at = excluded.updated_at,
      deleted_at = NULL`,
    cab.id,
    doc.shelf_number,
    doc.shelf_type,
    doc.width_cm,
    doc.standing_cm,
    doc.lying_cm,
    doc.measured_at,
    doc.sync_id,
    doc.updated_at
  );

  if (params.syncWidthToCabinetJson !== false && chosenType === "standard" && Math.abs(doc.width_cm - cabNetWidth) >= 0.05) {
    const widthsMap = parseShelfWidthsJson(cab.shelf_widths_json);
    if (widthsMap[String(doc.shelf_number)] !== doc.width_cm) {
      widthsMap[String(doc.shelf_number)] = doc.width_cm;
      db.run(
        "UPDATE cabinets SET shelf_widths_json = ?, updated_at = ? WHERE id = ?",
        serializeShelfWidthsJson(widthsMap),
        nowIso,
        cab.id
      );
      if (!params.skipOutbox) {
        enqueueSyncOutbox(db, "cabinet", cabSyncId, "upsert", { id: cab.id });
      }
    }
  }

  if (!params.skipOutbox) {
    enqueueSyncOutbox(db, "cabinet_shelf", doc.sync_id, "upsert", {
      cabinet_id: cab.id,
      cabinet_sync_id: cabSyncId,
      shelf_number: doc.shelf_number,
    });
  }

  return doc;
}

export function markUnifiedShelfFullInDb(
  db: DbClient,
  params: {
    cabinetId?: number | null;
    cabinetSyncId?: string | null;
    shelfNumber: number;
    widthCm?: number | null;
    updatedAt?: string;
    skipOutbox?: boolean;
  }
): UnifiedShelfDoc | null {
  const cab = findActiveCabinet(db, { cabinetId: params.cabinetId, cabinetSyncId: params.cabinetSyncId });
  if (!cab) return null;

  const cabSyncId = ensureCabSyncId(db, cab);
  const shelfNumber = normalizeShelfNumber(params.shelfNumber);
  const existing = db.get<Record<string, unknown>>(
    "SELECT * FROM cabinet_shelves WHERE cabinet_id = ? AND shelf_number = ? AND deleted_at IS NULL",
    cab.id,
    shelfNumber
  );

  const fallbackWidth =
    existing && Number(existing.width_cm) > 0
      ? Number(existing.width_cm)
      : resolveCabinetDefaultShelfWidthCm(db, cab, shelfNumber);
  const chosenWidth =
    params.widthCm != null && Number.isFinite(Number(params.widthCm)) && Number(params.widthCm) > 0
      ? Number(params.widthCm)
      : fallbackWidth;

  const fullParams = buildMarkShelfFullMeasureParams({
    cabinetSyncId: cabSyncId,
    cabinetId: cab.id,
    cabinetCode: cab.code,
    shelfNumber,
    widthCm: chosenWidth,
    lyingCm: existing && existing.lying_cm != null ? Number(existing.lying_cm) : 0,
    updatedAt: params.updatedAt,
  });

  return upsertUnifiedShelfInDb(db, {
    cabinetId: cab.id,
    cabinetSyncId: cabSyncId,
    shelfNumber: fullParams.shelfNumber,
    shelfType: "standard",
    widthCm: fullParams.widthCm,
    freeCm: 0,
    lyingCm: fullParams.lyingCm,
    measuredAt: fullParams.updatedAt,
    updatedAt: fullParams.updatedAt,
    skipOutbox: params.skipOutbox,
    syncWidthToCabinetJson: false,
  });
}

export function resetUnifiedShelfInDb(
  db: DbClient,
  params: {
    cabinetId?: number | null;
    cabinetSyncId?: string | null;
    shelfNumber: number;
    updatedAt?: string;
    skipOutbox?: boolean;
  }
): UnifiedShelfDoc | null {
  const cab = findActiveCabinet(db, { cabinetId: params.cabinetId, cabinetSyncId: params.cabinetSyncId });
  if (!cab) return null;

  const cabSyncId = ensureCabSyncId(db, cab);
  const shelfNumber = normalizeShelfNumber(params.shelfNumber);
  const existing = db.get<Record<string, unknown>>(
    "SELECT * FROM cabinet_shelves WHERE cabinet_id = ? AND shelf_number = ?",
    cab.id,
    shelfNumber
  );

  const widthCm =
    existing && Number(existing.width_cm) > 0
      ? Number(existing.width_cm)
      : resolveCabinetDefaultShelfWidthCm(db, cab, shelfNumber);
  const shelfType: ShelfType = existing
    ? parseShelfType(existing.shelf_type)
    : shelfNumber > (Number(cab.shelves_count) || 5)
    ? "overflow"
    : "standard";

  const nowIso = String(params.updatedAt || "").trim() || new Date().toISOString();
  const doc = buildResetShelfPayload({
    cabinetSyncId: cabSyncId,
    cabinetId: cab.id,
    cabinetCode: cab.code,
    shelfNumber,
    widthCm,
    shelfType,
    updatedAt: nowIso,
  });
  const syncId = String(existing?.sync_id || "").trim() || doc.sync_id;
  doc.sync_id = syncId;
  if (existing && existing.expected_book_count != null) {
    doc.expected_book_count = Number(existing.expected_book_count);
    doc.expected_book_counted_at = existing.expected_book_counted_at ? String(existing.expected_book_counted_at) : null;
  }
  if (existing && existing.overflow_cabinet_sync_id) {
    doc.overflow_cabinet_sync_id = String(existing.overflow_cabinet_sync_id);
    doc.overflow_side = parseOverflowSide(existing.overflow_side);
    doc.overflow_width_cm = existing.overflow_width_cm != null ? Number(existing.overflow_width_cm) : null;
    doc.overflow_offset_cm = existing.overflow_offset_cm != null ? Number(existing.overflow_offset_cm) : null;
    doc.shelf_display_label = existing.shelf_display_label ? String(existing.shelf_display_label) : null;
  }

  db.run(
    `INSERT INTO cabinet_shelves (
      cabinet_id, shelf_number, shelf_type, width_cm, standing_cm, lying_cm, measured_at, sync_id, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, 0, 0, NULL, ?, ?, NULL)
    ON CONFLICT(cabinet_id, shelf_number) DO UPDATE SET
      shelf_type = excluded.shelf_type,
      width_cm = excluded.width_cm,
      standing_cm = 0,
      lying_cm = 0,
      measured_at = NULL,
      sync_id = excluded.sync_id,
      updated_at = excluded.updated_at,
      deleted_at = NULL`,
    cab.id,
    doc.shelf_number,
    doc.shelf_type,
    doc.width_cm,
    doc.sync_id,
    doc.updated_at
  );

  if (!params.skipOutbox) {
    enqueueSyncOutbox(db, "cabinet_shelf", doc.sync_id, "upsert", {
      cabinet_id: cab.id,
      cabinet_sync_id: cabSyncId,
      shelf_number: doc.shelf_number,
    });
  }

  return doc;
}

export function setUnifiedShelfExpectedCountInDb(
  db: DbClient,
  params: {
    cabinetId?: number | null;
    cabinetSyncId?: string | null;
    shelfNumber: number;
    expectedBookCount: number | null;
    countedAt?: string | null;
    updatedAt?: string;
    skipOutbox?: boolean;
  }
): UnifiedShelfDoc | null {
  const cab = findActiveCabinet(db, { cabinetId: params.cabinetId, cabinetSyncId: params.cabinetSyncId });
  if (!cab) return null;

  const cabSyncId = ensureCabSyncId(db, cab);
  const shelfNumber = normalizeShelfNumber(params.shelfNumber);
  const existing = db.get<Record<string, unknown>>(
    "SELECT * FROM cabinet_shelves WHERE cabinet_id = ? AND shelf_number = ?",
    cab.id,
    shelfNumber
  );

  const nowIso = String(params.updatedAt || "").trim() || new Date().toISOString();
  const normalizedCount =
    params.expectedBookCount == null
      ? null
      : Math.max(0, Math.min(500, Math.round(Number(params.expectedBookCount))));
  const countedAt =
    normalizedCount == null
      ? null
      : params.countedAt !== undefined
      ? params.countedAt
      : nowIso;

  const widthCm =
    existing && Number(existing.width_cm) > 0
      ? Number(existing.width_cm)
      : resolveCabinetDefaultShelfWidthCm(db, cab, shelfNumber);
  const shelfType: ShelfType = existing
    ? parseShelfType(existing.shelf_type)
    : shelfNumber > (Number(cab.shelves_count) || 5)
    ? "overflow"
    : "standard";
  const syncId = String(existing?.sync_id || "").trim() || buildCabinetShelfSyncId(cabSyncId, shelfNumber);

  db.run(
    `INSERT INTO cabinet_shelves (
      cabinet_id, shelf_number, shelf_type, width_cm, standing_cm, lying_cm, measured_at,
      expected_book_count, expected_book_counted_at, sync_id, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, 0, 0, NULL, ?, ?, ?, ?, NULL)
    ON CONFLICT(cabinet_id, shelf_number) DO UPDATE SET
      expected_book_count = excluded.expected_book_count,
      expected_book_counted_at = excluded.expected_book_counted_at,
      sync_id = excluded.sync_id,
      updated_at = excluded.updated_at,
      deleted_at = NULL`,
    cab.id,
    shelfNumber,
    shelfType,
    widthCm,
    normalizedCount,
    countedAt,
    syncId,
    nowIso
  );

  if (!params.skipOutbox) {
    enqueueSyncOutbox(db, "cabinet_shelf", syncId, "upsert", {
      cabinet_id: cab.id,
      cabinet_sync_id: cabSyncId,
      shelf_number: shelfNumber,
    });
  }

  return {
    sync_id: syncId,
    cabinet_id: cab.id,
    cabinet_sync_id: cabSyncId,
    cabinet_code: cab.code,
    shelf_number: shelfNumber,
    shelf_type: shelfType,
    width_cm: widthCm,
    standing_cm: existing ? Math.max(0, Number(existing.standing_cm) || 0) : 0,
    lying_cm: existing ? Math.max(0, Number(existing.lying_cm) || 0) : 0,
    measured_at: existing?.measured_at ? String(existing.measured_at) : null,
    expected_book_count: normalizedCount,
    expected_book_counted_at: countedAt,
    overflow_cabinet_sync_id: existing?.overflow_cabinet_sync_id ? String(existing.overflow_cabinet_sync_id) : null,
    overflow_side: existing?.overflow_side ? parseOverflowSide(existing.overflow_side) : null,
    overflow_width_cm: existing?.overflow_width_cm != null ? Number(existing.overflow_width_cm) : null,
    overflow_offset_cm: existing?.overflow_offset_cm != null ? Number(existing.overflow_offset_cm) : null,
    shelf_display_label: existing?.shelf_display_label ? String(existing.shelf_display_label) : null,
    updated_at: nowIso,
    deleted_at: null,
  };
}

export function setUnifiedShelfOverflowInDb(
  db: DbClient,
  params: {
    cabinetId?: number | null;
    cabinetSyncId?: string | null;
    shelfNumber: number;
    overflowCabinetSyncId: string | null;
    overflowSide: OverflowSide | null;
    overflowWidthCm: number | null;
    overflowOffsetCm: number | null;
    shelfDisplayLabel?: string | null;
    updatedAt?: string;
    skipOutbox?: boolean;
  }
): UnifiedShelfDoc | null {
  const cab = findActiveCabinet(db, { cabinetId: params.cabinetId, cabinetSyncId: params.cabinetSyncId });
  if (!cab) return null;
  const cabSyncId = ensureCabSyncId(db, cab);
  const shelfNumber = normalizeShelfNumber(params.shelfNumber);
  const existing = db.get<Record<string, unknown>>(
    "SELECT * FROM cabinet_shelves WHERE cabinet_id = ? AND shelf_number = ?",
    cab.id,
    shelfNumber
  );
  const nowIso = String(params.updatedAt || "").trim() || new Date().toISOString();
  const ovCabSid = params.overflowCabinetSyncId ? String(params.overflowCabinetSyncId).trim() : null;
  const isClearing = !ovCabSid;
  const ovSide = isClearing ? null : parseOverflowSide(params.overflowSide);
  const ovWidth = isClearing || params.overflowWidthCm == null ? null : Math.round(Number(params.overflowWidthCm) * 10) / 10;
  const ovOffset = isClearing || params.overflowOffsetCm == null ? null : Math.round(Number(params.overflowOffsetCm) * 10) / 10;
  const ovLabel = isClearing ? null : (params.shelfDisplayLabel != null ? String(params.shelfDisplayLabel).trim().slice(0, 40) || null : null);

  const widthCm = existing && Number(existing.width_cm) > 0
    ? Number(existing.width_cm)
    : resolveCabinetDefaultShelfWidthCm(db, cab, shelfNumber);
  const shelfType: ShelfType = existing
    ? parseShelfType(existing.shelf_type)
    : shelfNumber > (Number(cab.shelves_count) || 5)
    ? "overflow"
    : "standard";
  const syncId = String(existing?.sync_id || "").trim() || buildCabinetShelfSyncId(cabSyncId, shelfNumber);

  db.run(
    `INSERT INTO cabinet_shelves (
      cabinet_id, shelf_number, shelf_type, width_cm, standing_cm, lying_cm, measured_at,
      overflow_cabinet_sync_id, overflow_side, overflow_width_cm, overflow_offset_cm, shelf_display_label,
      sync_id, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, 0, 0, NULL, ?, ?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(cabinet_id, shelf_number) DO UPDATE SET
      overflow_cabinet_sync_id = excluded.overflow_cabinet_sync_id,
      overflow_side = excluded.overflow_side,
      overflow_width_cm = excluded.overflow_width_cm,
      overflow_offset_cm = excluded.overflow_offset_cm,
      shelf_display_label = excluded.shelf_display_label,
      sync_id = excluded.sync_id,
      updated_at = excluded.updated_at,
      deleted_at = NULL`,
    cab.id,
    shelfNumber,
    shelfType,
    widthCm,
    ovCabSid,
    ovSide,
    ovWidth,
    ovOffset,
    ovLabel,
    syncId,
    nowIso
  );
  if (!params.skipOutbox) {
    enqueueSyncOutbox(db, "cabinet_shelf", syncId, "upsert", {
      cabinet_id: cab.id,
      cabinet_sync_id: cabSyncId,
      shelf_number: shelfNumber,
    });
  }
  return {
    sync_id: syncId,
    cabinet_id: cab.id,
    cabinet_sync_id: cabSyncId,
    cabinet_code: cab.code,
    shelf_number: shelfNumber,
    shelf_type: shelfType,
    width_cm: widthCm,
    standing_cm: existing ? Math.max(0, Number(existing.standing_cm) || 0) : 0,
    lying_cm: existing ? Math.max(0, Number(existing.lying_cm) || 0) : 0,
    measured_at: existing?.measured_at ? String(existing.measured_at) : null,
    expected_book_count: existing && existing.expected_book_count != null ? Number(existing.expected_book_count) : null,
    expected_book_counted_at: existing?.expected_book_counted_at ? String(existing.expected_book_counted_at) : null,
    overflow_cabinet_sync_id: ovCabSid,
    overflow_side: ovSide,
    overflow_width_cm: ovWidth,
    overflow_offset_cm: ovOffset,
    shelf_display_label: ovLabel,
    updated_at: nowIso,
    deleted_at: null,
  };
}
