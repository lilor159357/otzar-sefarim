import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { OtzarFirebaseSyncService } from "../server/sync/firebaseSync.ts";
import { getCategoryTaxonomy } from "../server/categories/categoryTaxonomyStore.ts";
import type { DbClient } from "../server/db/adapter.ts";

function createTestDb(): DbClient {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT);
  `);
  return {
    prepare: (sql: string) => raw.prepare(sql) as unknown as ReturnType<DbClient["prepare"]>,
    exec: (sql: string) => raw.exec(sql),
    get: <T>(sql: string, ...params: unknown[]) =>
      raw.prepare(sql).get(...(params as never[])) as T | undefined,
    all: <T>(sql: string, ...params: unknown[]) =>
      raw.prepare(sql).all(...(params as never[])) as T[],
    run: (sql: string, ...params: unknown[]) =>
      raw.prepare(sql).run(...(params as never[])),
    transaction: <T>(fn: () => T) => fn(),
  } as DbClient;
}

function getSetting(db: DbClient, key: string): string | undefined {
  return db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)?.value;
}

function getSyncState(db: DbClient, key: string): string | undefined {
  return db.get<{ value: string }>("SELECT value FROM sync_state WHERE key = ?", key)?.value;
}

describe("applyRemoteLibraryMeta safe category_taxonomy backfill", () => {
  const remoteTax20 = {
    version: 1,
    categories: [
      ...Array.from({ length: 19 }, (_, i) => `קטגוריה ${i + 1}`),
      "חידושי הלכה",
    ],
    aliases: {},
  };

  it("backfills missing local category_taxonomy when remoteUpdated === localMetaUpdated and dirty=0 without touching other settings", () => {
    const db = createTestDb();
    db.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "device_id", "desktop-home");
    db.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "meta_settings_updated_at", "2026-12-26T22:53:58.053Z");
    db.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "meta_settings_dirty", "0");
    db.run("INSERT INTO settings (key, value) VALUES (?, ?)", "library_name", "ספרייה ביתית");

    const svc = new OtzarFirebaseSyncService(db, "", () => {});
    const apply = (svc as unknown as { applyRemoteLibraryMeta: (d: Record<string, unknown>) => boolean })
      .applyRemoteLibraryMeta.bind(svc);

    const applied = apply({
      updated_at: "2026-12-26T22:53:58.053Z",
      source_device: "desktop-other",
      library_name: "שם מרוחק שלא אמור לדרוס",
      category_taxonomy: remoteTax20,
    });

    assert.equal(applied, true);
    assert.equal(getSetting(db, "library_name"), "ספרייה ביתית");
    const saved = JSON.parse(getSetting(db, "category_taxonomy") || "{}");
    assert.equal(saved.categories.length, 20);
    assert.ok(saved.categories.includes("חידושי הלכה"));
  });

  it("backfills missing local category_taxonomy when remoteUpdated < localMetaUpdated without downgrading local timestamp", () => {
    const db = createTestDb();
    db.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "device_id", "desktop-home");
    db.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "meta_settings_updated_at", "2026-12-27T10:00:00.000Z");
    db.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "meta_settings_dirty", "0");

    const svc = new OtzarFirebaseSyncService(db, "", () => {});
    const apply = (svc as unknown as { applyRemoteLibraryMeta: (d: Record<string, unknown>) => boolean })
      .applyRemoteLibraryMeta.bind(svc);

    const applied = apply({
      updated_at: "2026-12-26T22:53:58.053Z",
      source_device: "desktop-other",
      category_taxonomy: remoteTax20,
    });

    assert.equal(applied, true);
    assert.equal(getSyncState(db, "meta_settings_updated_at"), "2026-12-27T10:00:00.000Z");
    assert.equal(JSON.parse(getSetting(db, "category_taxonomy") || "{}").categories.length, 20);
  });

  it("never overwrites existing local category_taxonomy or dirty metadata when remoteUpdated <= localMetaUpdated", () => {
    // Case A: local category_taxonomy already exists
    const db1 = createTestDb();
    const localTax = { version: 1, categories: ["מקומי בלבד"], aliases: {} };
    db1.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "device_id", "desktop-home");
    db1.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "meta_settings_updated_at", "2026-12-26T22:53:58.053Z");
    db1.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "meta_settings_dirty", "0");
    db1.run("INSERT INTO settings (key, value) VALUES (?, ?)", "category_taxonomy", JSON.stringify(localTax));

    const svc1 = new OtzarFirebaseSyncService(db1, "", () => {});
    const apply1 = (svc1 as unknown as { applyRemoteLibraryMeta: (d: Record<string, unknown>) => boolean })
      .applyRemoteLibraryMeta.bind(svc1);
    assert.equal(
      apply1({
        updated_at: "2026-12-26T22:53:58.053Z",
        source_device: "desktop-other",
        category_taxonomy: remoteTax20,
      }),
      false
    );
    assert.deepEqual(JSON.parse(getSetting(db1, "category_taxonomy") || "{}").categories, ["מקומי בלבד"]);

    // Case B: local category_taxonomy missing, but meta_settings_dirty === "1"
    const db2 = createTestDb();
    db2.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "device_id", "desktop-home");
    db2.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "meta_settings_updated_at", "2026-12-26T22:53:58.053Z");
    db2.run("INSERT INTO sync_state (key, value) VALUES (?, ?)", "meta_settings_dirty", "1");

    const svc2 = new OtzarFirebaseSyncService(db2, "", () => {});
    const apply2 = (svc2 as unknown as { applyRemoteLibraryMeta: (d: Record<string, unknown>) => boolean })
      .applyRemoteLibraryMeta.bind(svc2);
    assert.equal(
      apply2({
        updated_at: "2026-12-26T22:53:58.053Z",
        source_device: "desktop-other",
        category_taxonomy: remoteTax20,
      }),
      false
    );
    assert.equal(getSetting(db2, "category_taxonomy"), undefined);
  });

  it("getCategoryTaxonomy fallback returns 19 defaults without persisting settings or marking dirty", () => {
    const db = createTestDb();
    const tax = getCategoryTaxonomy(db);
    assert.equal(tax.categories.length, 19);
    assert.equal(getSetting(db, "category_taxonomy"), undefined);
    assert.equal(getSyncState(db, "meta_settings_dirty"), undefined);
  });
});
