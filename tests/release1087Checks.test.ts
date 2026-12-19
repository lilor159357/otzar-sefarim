import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pruneBackupsDir, pruneSyncedOutbox, removeSqliteSidecars } from "../server/maintenance/backupManager.ts";
import { isTransientQuotaCooldownError, extractCooldownWaitMs, resolveQueueRetryDecision } from "../server/ai/aiQueueRetry.ts";
import { normalizeCategoryPunctuation, normalizeCategoriesList } from "../shared/torah/multiFieldNormalizers.ts";

test("backup rotation keeps 10 newest pre-update and pre-csv-patch, 1 daily per day for 30d, and removes sidecars", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-backup-rot-"));
  try {
    // 14 pre-update backups + sidecars
    for (let i = 1; i <= 14; i++) {
      const name = `pre-update-2026-12-${String(i).padStart(2, "0")}-10-00-00.db`;
      const full = path.join(dir, name);
      fs.writeFileSync(full, "db");
      fs.writeFileSync(`${full}-wal`, "wal");
      fs.writeFileSync(`${full}-shm`, "shm");
      const t = new Date(Date.UTC(2026, 11, i, 10, 0, 0));
      fs.utimesSync(full, t, t);
    }
    // 13 pre-csv-patch backups
    for (let i = 1; i <= 13; i++) {
      const name = `pre-csv-patch-2026-12-${String(i).padStart(2, "0")}-12-00-00.db`;
      const full = path.join(dir, name);
      fs.writeFileSync(full, "db");
      const t = new Date(Date.UTC(2026, 11, i, 12, 0, 0));
      fs.utimesSync(full, t, t);
    }
    // 3 daily backups on same day (should keep only newest) + 1 very old (45 days ago)
    for (let h = 1; h <= 3; h++) {
      const full = path.join(dir, `otzar-backup-2026-12-18-${String(h).padStart(2, "0")}-00-00.db`);
      fs.writeFileSync(full, "db");
      const t = new Date(Date.UTC(2026, 11, 18, h, 0, 0));
      fs.utimesSync(full, t, t);
    }
    const oldDaily = path.join(dir, "otzar-backup-2026-10-01-09-00-00.db");
    fs.writeFileSync(oldDaily, "db");
    const oldT = new Date(Date.UTC(2026, 9, 1, 9, 0, 0));
    fs.utimesSync(oldDaily, oldT, oldT);

    // Sidecar helper
    const sideTarget = path.join(dir, "standalone.db");
    fs.writeFileSync(sideTarget, "db");
    fs.writeFileSync(`${sideTarget}-wal`, "wal");
    fs.writeFileSync(`${sideTarget}-shm`, "shm");
    removeSqliteSidecars(sideTarget);
    assert.equal(fs.existsSync(`${sideTarget}-wal`), false);
    assert.equal(fs.existsSync(`${sideTarget}-shm`), false);

    pruneBackupsDir(dir, new Date(Date.UTC(2026, 11, 19, 12, 0, 0)));
    const remaining = fs.readdirSync(dir);
    assert.equal(remaining.filter((f) => f.endsWith("-wal") || f.endsWith("-shm")).length, 0);
    assert.equal(remaining.filter((f) => f.startsWith("pre-update-")).length, 10);
    assert.equal(remaining.filter((f) => f.startsWith("pre-csv-patch-")).length, 10);
    assert.equal(remaining.filter((f) => f.startsWith("otzar-backup-2026-12-18")).length, 1);
    assert.equal(remaining.includes("otzar-backup-2026-10-01-09-00-00.db"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pruneSyncedOutbox deletes only already-synced rows older than retentionDays", () => {
  const executed: Array<{ sql: string; params: any[] }> = [];
  const fakeDb = {
    run(sql: string, ...params: any[]) {
      executed.push({ sql, params });
      return { changes: 4 };
    },
  };
  const deleted = pruneSyncedOutbox(fakeDb as any, 30);
  assert.equal(deleted, 4);
  assert.equal(executed.length, 1);
  assert.match(executed[0].sql, /synced_at\s+IS\s+NOT\s+NULL/i);
  assert.match(executed[0].sql, /DELETE\s+FROM\s+sync_outbox/i);
  assert.equal(executed[0].params.length, 1);
});

test("aiQueueRetry detects transient quota cooldown errors and caps retries at 5", () => {
  const err429 = "429 RESOURCE_EXHAUSTED quota exceeded; retry in 12s";
  assert.equal(isTransientQuotaCooldownError(err429), true);
  assert.equal(isTransientQuotaCooldownError("Invalid API key provided"), false);
  assert.ok(extractCooldownWaitMs(err429) >= 12000);

  const retry1 = resolveQueueRetryDecision(err429, 0);
  assert.equal(retry1.shouldRetry, true);
  assert.equal(retry1.nextAttempts, 1);

  const retryCap = resolveQueueRetryDecision(err429, 5);
  assert.equal(retryCap.shouldRetry, false);
  assert.equal(retryCap.nextAttempts, 6);

  const fatal = resolveQueueRetryDecision("Bad request: malformed image", 0);
  assert.equal(fatal.shouldRetry, false);
});

test("normalizeCategoryPunctuation converts ASCII quotes to Hebrew gershayim/geresh", () => {
  assert.equal(normalizeCategoryPunctuation('שו"ת'), "שו״ת");
  assert.equal(normalizeCategoryPunctuation('רמב"ם'), "רמב״ם");
  assert.equal(normalizeCategoryPunctuation('ש"ס בבלי'), "ש״ס בבלי");
  assert.equal(normalizeCategoryPunctuation("חלק א'"), "חלק א׳");
  assert.deepEqual(normalizeCategoriesList(['שו"ת', "שו״ת", 'רמב"ם']), ["שו״ת", "רמב״ם"]);
});
