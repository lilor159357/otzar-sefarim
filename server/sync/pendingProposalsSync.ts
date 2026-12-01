import type { DbClient } from "../db/adapter.ts";
import {
  AI_CSV_PENDING_DIRTY_KEY,
  AI_CSV_PENDING_UPDATED_AT_KEY,
  markPendingProposalsDirty,
  readPendingProposalsMap,
  sanitizePendingProposalsMap,
  writePendingProposalsMap,
  type PendingProposalsMap,
} from "../routes/csvPendingProposalsStore.ts";

export const MAX_PENDING_FIRESTORE_BYTES = 900_000;

function getSyncStateVal(db: DbClient, key: string, fallback = ""): string {
  return db.get<{ value: string }>("SELECT value FROM sync_state WHERE key = ?", key)?.value ?? fallback;
}

function setSyncStateVal(db: DbClient, key: string, value: string): void {
  db.run(
    "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value
  );
}

export function getLatestProposalSavedAt(map: PendingProposalsMap): string {
  let latest = "";
  for (const entry of Object.values(map)) {
    const s = String(entry?.savedAt || "").trim();
    if (s && s > latest) latest = s;
  }
  return latest;
}

export function isPendingProposalsDirty(db: DbClient): boolean {
  return getSyncStateVal(db, AI_CSV_PENDING_DIRTY_KEY, "0") === "1";
}

export function getPendingProposalsUpdatedAt(db: DbClient): string {
  return getSyncStateVal(db, AI_CSV_PENDING_UPDATED_AT_KEY, "");
}

/**
 * If a Desktop upgraded from v1.0.54 already has non-empty pending proposals in local settings
 * with no sync_state timestamp yet, assign its max(savedAt) and mark dirty so it pushes cleanly
 * to Firestore rather than being overwritten or ignored.
 */
export function ensurePreUpgradePendingBackfill(db: DbClient): boolean {
  const localUpdated = getPendingProposalsUpdatedAt(db);
  if (localUpdated) return false;
  const localMap = readPendingProposalsMap(db);
  if (Object.keys(localMap).length === 0) return false;
  const backfillTs = getLatestProposalSavedAt(localMap) || new Date().toISOString();
  markPendingProposalsDirty(db, backfillTs);
  return true;
}

export function shouldPushPendingProposals(db: DbClient, remoteExists: boolean): boolean {
  ensurePreUpgradePendingBackfill(db);
  if (isPendingProposalsDirty(db)) return true;
  if (!remoteExists) {
    const localMap = readPendingProposalsMap(db);
    const localUpdated = getPendingProposalsUpdatedAt(db);
    return Object.keys(localMap).length > 0 || Boolean(localUpdated);
  }
  return false;
}

export function buildPendingProposalsFirestorePayload(
  db: DbClient,
  deviceId: string,
  markDirty = false
): {
  ts: string;
  payload: {
    proposals: PendingProposalsMap;
    updated_at: string;
    source_device: string;
  };
} {
  ensurePreUpgradePendingBackfill(db);
  const proposals = readPendingProposalsMap(db);
  let ts = markDirty ? markPendingProposalsDirty(db) : getPendingProposalsUpdatedAt(db);
  if (!ts) {
    ts = getLatestProposalSavedAt(proposals) || new Date().toISOString();
    setSyncStateVal(db, AI_CSV_PENDING_UPDATED_AT_KEY, ts);
  }
  const payload = {
    proposals,
    updated_at: ts,
    source_device: deviceId,
  };
  const byteLen = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (byteLen > MAX_PENDING_FIRESTORE_BYTES) {
    throw new Error("רשימת ההמתנה חורגת ממגבלת הגודל לסנכרון ענן (900KB)");
  }
  return { ts, payload };
}

export function markPendingProposalsClean(db: DbClient, updatedAtIso?: string): void {
  if (updatedAtIso) {
    setSyncStateVal(db, AI_CSV_PENDING_UPDATED_AT_KEY, updatedAtIso);
  }
  setSyncStateVal(db, AI_CSV_PENDING_DIRTY_KEY, "0");
}

export function applyRemotePendingProposals(
  db: DbClient,
  deviceId: string,
  data: Record<string, unknown>
): { applied: boolean; preservedLocalNeedsPush: boolean } {
  ensurePreUpgradePendingBackfill(db);

  const remoteUpdated = String(data.updated_at || "");
  const sourceDevice = String(data.source_device || "");
  const localUpdated = getPendingProposalsUpdatedAt(db);
  const localDirty = isPendingProposalsDirty(db);
  const remoteProposals = sanitizePendingProposalsMap(data.proposals);

  if (sourceDevice === deviceId) {
    if (!localUpdated && remoteUpdated) {
      setSyncStateVal(db, AI_CSV_PENDING_UPDATED_AT_KEY, remoteUpdated);
    }
    return { applied: false, preservedLocalNeedsPush: localDirty };
  }

  const shouldApply =
    (!localUpdated && !localDirty) ||
    Boolean(remoteUpdated && (!localUpdated || remoteUpdated > localUpdated));

  if (!shouldApply) {
    return { applied: false, preservedLocalNeedsPush: localDirty };
  }

  db.transaction(() => {
    writePendingProposalsMap(db, remoteProposals, { skipDirty: true });
    setSyncStateVal(db, AI_CSV_PENDING_UPDATED_AT_KEY, remoteUpdated || new Date().toISOString());
    setSyncStateVal(db, AI_CSV_PENDING_DIRTY_KEY, "0");
  });

  return { applied: true, preservedLocalNeedsPush: false };
}
