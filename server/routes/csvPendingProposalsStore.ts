import type { DbClient } from "../db/adapter.ts";
import { enqueueSyncOutbox } from "../db/schema.ts";
import { resolveBookAiCsvStatus, type AiCsvStatus } from "../../shared/aiCsvStatus.ts";

export const AI_CSV_PENDING_PROPOSALS_KEY = "ai_csv_pending_proposals";
export const AI_CSV_PENDING_UPDATED_AT_KEY = "ai_csv_pending_updated_at";
export const AI_CSV_PENDING_DIRTY_KEY = "ai_csv_pending_dirty";

export function markPendingProposalsDirty(db: DbClient, updatedAtIso?: string): string {
  const ts = String(updatedAtIso || "").trim() || new Date().toISOString();
  db.run(
    "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    AI_CSV_PENDING_UPDATED_AT_KEY,
    ts
  );
  db.run(
    "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    AI_CSV_PENDING_DIRTY_KEY,
    "1"
  );
  return ts;
}

export interface PendingProposalEntry {
  savedAt: string;
  cells: Record<string, string>;
}

export type PendingProposalsMap = Record<string, PendingProposalEntry>;

export interface PendingProposalBookSummary {
  barcode: string;
  title: string;
  setName: string;
  savedAt: string;
  fields: string[];
}

export function sanitizePendingProposalsMap(raw: unknown): PendingProposalsMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean: PendingProposalsMap = {};
  for (const [bc, entry] of Object.entries(raw as Record<string, any>)) {
    const barcode = String(bc || "").trim();
    if (!barcode || !entry || typeof entry !== "object") continue;
    const rawCells = entry.cells;
    if (!rawCells || typeof rawCells !== "object" || Array.isArray(rawCells)) continue;
    const cells: Record<string, string> = {};
    for (const [col, val] of Object.entries(rawCells as Record<string, unknown>)) {
      const colKey = String(col || "").trim();
      if (!colKey || colKey === "barcode") continue;
      cells[colKey] = String(val ?? "");
    }
    if (Object.keys(cells).length > 0) {
      clean[barcode] = {
        savedAt: String(entry.savedAt || ""),
        cells,
      };
    }
  }
  return clean;
}

export function readPendingProposalsMap(db: DbClient): PendingProposalsMap {
  const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", AI_CSV_PENDING_PROPOSALS_KEY)?.value;
  if (!raw) return {};
  try {
    return sanitizePendingProposalsMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writePendingProposalsMap(
  db: DbClient,
  map: PendingProposalsMap,
  options?: { skipDirty?: boolean; updatedAt?: string }
): void {
  const clean: PendingProposalsMap = {};
  for (const [bc, entry] of Object.entries(map || {})) {
    const barcode = String(bc || "").trim();
    if (!barcode || !entry || !entry.cells || Object.keys(entry.cells).length === 0) continue;
    clean[barcode] = {
      savedAt: String(entry.savedAt || new Date().toISOString()),
      cells: { ...entry.cells },
    };
  }
  db.run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    AI_CSV_PENDING_PROPOSALS_KEY,
    JSON.stringify(clean)
  );
  if (!options?.skipDirty) {
    markPendingProposalsDirty(db, options?.updatedAt);
  }
}

export function removePendingProposalsForBarcodes(
  db: DbClient,
  barcodes: string[],
  options?: { skipDirty?: boolean }
): boolean {
  const targetSet = new Set(barcodes.map((b) => String(b || "").trim()).filter(Boolean));
  if (targetSet.size === 0) return false;
  const current = readPendingProposalsMap(db);
  let changed = false;
  for (const bc of targetSet) {
    if (bc in current) {
      delete current[bc];
      changed = true;
    }
  }
  if (changed) {
    writePendingProposalsMap(db, current, options);
  }
  return changed;
}

export function renamePendingProposalBarcode(
  db: DbClient,
  oldBarcode: string,
  newBarcode: string,
  options?: { skipDirty?: boolean }
): boolean {
  const oldClean = String(oldBarcode || "").trim();
  const newClean = String(newBarcode || "").trim();
  if (!oldClean || !newClean || oldClean === newClean) return false;
  const current = readPendingProposalsMap(db);
  if (!(oldClean in current)) return false;
  if (!(newClean in current)) {
    current[newClean] = current[oldClean];
  }
  delete current[oldClean];
  writePendingProposalsMap(db, current, options);
  return true;
}

export function pruneStalePendingProposals(
  db: DbClient,
  options?: { skipDirty?: boolean; pruneMissing?: boolean }
): boolean {
  const current = readPendingProposalsMap(db);
  const barcodes = Object.keys(current);
  if (barcodes.length === 0) return false;

  const rowByBarcode = new Map<
    string,
    { barcode: string; deleted_at: string | null; ai_csv_status: string | null; ai_csv_checked_at: string | null }
  >();
  for (let i = 0; i < barcodes.length; i += 200) {
    const chunk = barcodes.slice(i, i + 200);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = db.all<{
      barcode: string;
      deleted_at: string | null;
      ai_csv_status: string | null;
      ai_csv_checked_at: string | null;
    }>(
      `SELECT barcode, deleted_at, ai_csv_status, ai_csv_checked_at FROM books WHERE barcode IN (${placeholders})`,
      ...chunk
    );
    for (const r of rows) {
      const bc = String(r.barcode).trim();
      const prev = rowByBarcode.get(bc);
      if (!prev || (prev.deleted_at != null && r.deleted_at == null)) {
        rowByBarcode.set(bc, r);
      }
    }
  }

  let changed = false;
  for (const bc of barcodes) {
    const row = rowByBarcode.get(bc);
    if (!row) {
      if (options?.pruneMissing) {
        delete current[bc];
        changed = true;
      }
      continue;
    }
    if (row.deleted_at != null || resolveBookAiCsvStatus(row) !== "pending") {
      delete current[bc];
      changed = true;
    }
  }

  if (changed) {
    writePendingProposalsMap(db, current, { skipDirty: options?.skipDirty });
  }
  return changed;
}

export function getPendingProposalsSummary(db: DbClient): {
  count: number;
  books: PendingProposalBookSummary[];
} {
  pruneStalePendingProposals(db);
  const map = readPendingProposalsMap(db);
  const barcodes = Object.keys(map);
  if (barcodes.length === 0) {
    return { count: 0, books: [] };
  }

  const activeByBarcode = new Map<
    string,
    { barcode: string; title: string; set_name: string; ai_csv_status: string | null; ai_csv_checked_at: string | null }
  >();
  for (let i = 0; i < barcodes.length; i += 200) {
    const chunk = barcodes.slice(i, i + 200);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = db.all<{
      barcode: string;
      title: string;
      set_name: string;
      ai_csv_status: string | null;
      ai_csv_checked_at: string | null;
    }>(
      `SELECT barcode, title, set_name, ai_csv_status, ai_csv_checked_at FROM books WHERE deleted_at IS NULL AND barcode IN (${placeholders})`,
      ...chunk
    );
    for (const r of rows) {
      activeByBarcode.set(String(r.barcode).trim(), r);
    }
  }

  const books: PendingProposalBookSummary[] = [];
  for (const bc of barcodes) {
    const row = activeByBarcode.get(bc);
    const entry = map[bc];
    if (!row || !entry) continue;
    if (resolveBookAiCsvStatus(row) !== "pending") continue;
    books.push({
      barcode: bc,
      title: String(row.title || ""),
      setName: String(row.set_name || ""),
      savedAt: entry.savedAt,
      fields: Object.keys(entry.cells),
    });
  }

  return {
    count: books.length,
    books,
  };
}

export function setSingleBookAiCsvStatus(
  db: DbClient,
  barcode: string,
  status: AiCsvStatus,
  onCatalogMutated?: () => void
): { ok: boolean; barcode: string; ai_csv_status: AiCsvStatus; ai_csv_checked_at: string | null } {
  const cleanBarcode = String(barcode || "").trim();
  if (!cleanBarcode) {
    throw new Error("ברקוד חסר לעדכון סטטוס");
  }
  const existing = db.get<{ barcode: string; sync_id: string | null }>(
    "SELECT barcode, sync_id FROM books WHERE barcode = ? AND deleted_at IS NULL",
    cleanBarcode
  );
  if (!existing) {
    throw new Error("הספר לא נמצא במאגר");
  }

  const nowIso = new Date().toISOString();
  const nextCheckedAt = status === "checked" ? nowIso : null;

  db.transaction(() => {
    db.run(
      "UPDATE books SET ai_csv_status = ?, ai_csv_checked_at = ?, updated_at = ? WHERE barcode = ? AND deleted_at IS NULL",
      status,
      nextCheckedAt,
      nowIso,
      cleanBarcode
    );
    if (status !== "pending") {
      removePendingProposalsForBarcodes(db, [cleanBarcode]);
    }
    if (existing.sync_id) {
      enqueueSyncOutbox(db, "book", String(existing.sync_id), "upsert", { barcode: cleanBarcode });
    }
  });

  onCatalogMutated?.();
  return {
    ok: true,
    barcode: cleanBarcode,
    ai_csv_status: status,
    ai_csv_checked_at: nextCheckedAt,
  };
}

export function dismissPendingProposals(
  db: DbClient,
  barcodes: string[],
  nextStatus: "checked" | "unchecked",
  onCatalogMutated?: () => void
): { ok: boolean; count: number; nextStatus: "checked" | "unchecked" } {
  const cleanBarcodes = Array.from(new Set(barcodes.map((b) => String(b || "").trim()).filter(Boolean)));
  if (cleanBarcodes.length === 0) {
    throw new Error("לא נבחרו ברקודים להסרה מרשימת ההמתנה");
  }
  const nowIso = new Date().toISOString();
  const nextCheckedAt = nextStatus === "checked" ? nowIso : null;

  db.transaction(() => {
    for (const bc of cleanBarcodes) {
      const existing = db.get<{ barcode: string; sync_id: string | null }>(
        "SELECT barcode, sync_id FROM books WHERE barcode = ? AND deleted_at IS NULL",
        bc
      );
      if (!existing) continue;
      db.run(
        "UPDATE books SET ai_csv_status = ?, ai_csv_checked_at = ?, updated_at = ? WHERE barcode = ? AND deleted_at IS NULL",
        nextStatus,
        nextCheckedAt,
        nowIso,
        bc
      );
      if (existing.sync_id) {
        enqueueSyncOutbox(db, "book", String(existing.sync_id), "upsert", { barcode: bc });
      }
    }
    removePendingProposalsForBarcodes(db, cleanBarcodes);
  });

  onCatalogMutated?.();
  return { ok: true, count: cleanBarcodes.length, nextStatus };
}
