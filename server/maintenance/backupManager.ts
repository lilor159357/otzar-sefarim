import fs from "fs";
import path from "path";
import type { DbClient } from "../db/adapter.ts";

export interface BackupPruneOptions {
  keepPreUpdate?: number;
  keepPreCsvPatch?: number;
  keepDailyDays?: number;
  nowMs?: number;
}

export interface BackupPruneResult {
  removedDbFiles: number;
  removedSidecars: number;
  keptDbFiles: number;
}

const SQLITE_SIDECAR_SUFFIXES = ["-shm", "-wal", "-journal"] as const;

export function removeSqliteSidecars(dbFilePath: string): number {
  let removed = 0;
  for (const suffix of SQLITE_SIDECAR_SUFFIXES) {
    const sidecar = `${dbFilePath}${suffix}`;
    try {
      if (fs.existsSync(sidecar)) {
        fs.unlinkSync(sidecar);
        removed++;
      }
    } catch {}
  }
  return removed;
}

function extractDayKeyFromFilename(name: string, mtimeMs: number): string {
  const m = name.match(/(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  return new Date(mtimeMs).toISOString().slice(0, 10);
}

/**
 * Rotates SQLite backups inside `backupsDir`:
 * - Keeps the newest `keepPreUpdate` (default 10) `pre-update-*.db` files
 * - Keeps the newest `keepPreCsvPatch` (default 10) `pre-csv-patch-*.db` files
 * - For all other `.db` backups (e.g. `otzar-backup-*.db`), keeps 1 per day for `keepDailyDays` (default 30) days
 * - Removes any stale `-shm`, `-wal`, `-journal` sidecars left in `backupsDir`
 */
export function pruneBackupsDir(backupsDir: string, options: BackupPruneOptions = {}): BackupPruneResult {
  const keepPreUpdate = options.keepPreUpdate ?? 10;
  const keepPreCsvPatch = options.keepPreCsvPatch ?? 10;
  const keepDailyDays = options.keepDailyDays ?? 30;
  const nowMs = options.nowMs ?? Date.now();
  const dailyCutoffMs = nowMs - keepDailyDays * 24 * 60 * 60 * 1000;

  if (!fs.existsSync(backupsDir)) {
    return { removedDbFiles: 0, removedSidecars: 0, keptDbFiles: 0 };
  }

  let removedDbFiles = 0;
  let removedSidecars = 0;
  const entries = fs.readdirSync(backupsDir, { withFileTypes: true });

  type DbEntry = { name: string; fullPath: string; mtimeMs: number };
  const preUpdate: DbEntry[] = [];
  const preCsvPatch: DbEntry[] = [];
  const dailyOther: DbEntry[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = path.join(backupsDir, entry.name);

    // Always clean orphaned SQLite sidecar files inside the backups directory
    if (
      entry.name.endsWith(".db-shm") ||
      entry.name.endsWith(".db-wal") ||
      entry.name.endsWith(".db-journal")
    ) {
      try {
        fs.unlinkSync(fullPath);
        removedSidecars++;
      } catch {}
      continue;
    }

    if (!entry.name.endsWith(".db")) continue;
    // Skip active download temp files that may still be streaming
    if (entry.name.startsWith("download_tmp_")) continue;

    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(fullPath).mtimeMs;
    } catch {
      continue;
    }
    const item: DbEntry = { name: entry.name, fullPath, mtimeMs };
    if (entry.name.startsWith("pre-update-")) {
      preUpdate.push(item);
    } else if (entry.name.startsWith("pre-csv-patch-") || entry.name.startsWith("pre-category-cleanup-")) {
      preCsvPatch.push(item);
    } else {
      dailyOther.push(item);
    }
  }

  // Sort newest first (filename contains ISO timestamp, fallback to mtime)
  const sortNewestFirst = (a: DbEntry, b: DbEntry) => {
    const byTime = b.mtimeMs - a.mtimeMs;
    if (byTime !== 0) return byTime;
    return b.name.localeCompare(a.name);
  };
  preUpdate.sort(sortNewestFirst);
  preCsvPatch.sort(sortNewestFirst);
  dailyOther.sort(sortNewestFirst);

  const deleteItem = (item: DbEntry) => {
    try {
      fs.unlinkSync(item.fullPath);
      removedDbFiles++;
      removedSidecars += removeSqliteSidecars(item.fullPath);
    } catch {}
  };

  let keptDbFiles = 0;

  for (let i = 0; i < preUpdate.length; i++) {
    if (i < keepPreUpdate) keptDbFiles++;
    else deleteItem(preUpdate[i]);
  }

  for (let i = 0; i < preCsvPatch.length; i++) {
    if (i < keepPreCsvPatch) keptDbFiles++;
    else deleteItem(preCsvPatch[i]);
  }

  const keptDays = new Set<string>();
  for (const item of dailyOther) {
    const dayKey = extractDayKeyFromFilename(item.name, item.mtimeMs);
    if (item.mtimeMs < dailyCutoffMs || keptDays.has(dayKey)) {
      deleteItem(item);
    } else {
      keptDays.add(dayKey);
      keptDbFiles++;
    }
  }

  return { removedDbFiles, removedSidecars, keptDbFiles };
}

/**
 * Checkpoints WAL, creates a clean backup snapshot without sidecar files,
 * and runs automatic rotation inside `<dataDir>/backups`.
 */
export function createRotatedBackupFile(
  db: DbClient,
  dataDir: string,
  prefix = "pre-update"
): string {
  const backupsDir = path.join(dataDir, "backups");
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupPath = path.join(backupsDir, `${prefix}-${stamp}.db`);
  try {
    db.checkpoint();
  } catch {}
  db.backupTo(backupPath);
  removeSqliteSidecars(backupPath);
  try {
    pruneBackupsDir(backupsDir);
  } catch {}
  return backupPath;
}

/**
 * Deletes only ALREADY-SYNCED `sync_outbox` rows older than `retentionDays`.
 * Never touches pending rows where `synced_at IS NULL`.
 */
export function pruneSyncedOutbox(
  db: DbClient,
  retentionDays = 30,
  nowMs = Date.now()
): number {
  const cutoffIso = new Date(nowMs - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const info = db.run(
    "DELETE FROM sync_outbox WHERE synced_at IS NOT NULL AND synced_at != '' AND synced_at < ?",
    cutoffIso
  );
  return Number(info?.changes || 0);
}
