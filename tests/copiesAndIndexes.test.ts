import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import {
  applyInitialRelayCopiesCount,
  normalizeRelayCopiesCount,
  preserveRelayCopiesCount,
  resolveReviewCopiesCount,
  resolveShelfVolumeCopiesCount,
} from "../shared/torah/relayCopies.ts";

describe("Mobile relay identical copies propagation (1..20)", () => {
  it("normalizes valid copy counts within 1..20 and ignores invalid inputs", () => {
    assert.equal(normalizeRelayCopiesCount(1), 1);
    assert.equal(normalizeRelayCopiesCount(3), 3);
    assert.equal(normalizeRelayCopiesCount(3.6), 4);
    assert.equal(normalizeRelayCopiesCount(99), 20);
    assert.equal(normalizeRelayCopiesCount("5"), 5);
    assert.equal(normalizeRelayCopiesCount(0), null);
    assert.equal(normalizeRelayCopiesCount(-2), null);
    assert.equal(normalizeRelayCopiesCount(""), null);
    assert.equal(normalizeRelayCopiesCount(null), null);
    assert.equal(normalizeRelayCopiesCount(undefined), null);
    assert.equal(normalizeRelayCopiesCount(true), null);
  });

  it("writes _copies_count into initialMeta only when copies > 1", () => {
    const singleMeta: Record<string, unknown> = {};
    applyInitialRelayCopiesCount(singleMeta, 1);
    assert.equal("_copies_count" in singleMeta, false);

    const multiMeta: Record<string, unknown> = { set_name: "שולחן ערוך" };
    applyInitialRelayCopiesCount(multiMeta, 4);
    assert.equal(multiMeta._copies_count, 4);
    assert.equal(multiMeta.set_name, "שולחן ערוך");

    const clampedMeta: Record<string, unknown> = {};
    applyInitialRelayCopiesCount(clampedMeta, 50);
    assert.equal(clampedMeta._copies_count, 20);
  });

  it("preserves _copies_count across AI extraction and retry seeding", () => {
    const preMeta = { _copies_count: 3, set_name: "משנה ברורה" };
    const extracted: Record<string, unknown> = {
      title: "משנה ברורה",
      volume: "חלק א׳",
    };
    preserveRelayCopiesCount(preMeta, extracted);
    assert.equal(extracted._copies_count, 3);
    assert.equal(resolveReviewCopiesCount(extracted), 3);

    // Shelf-set volume defaults to _copies_count when AI leaves volume at 1/unset,
    // while keeping explicit higher volume copy counts intact
    assert.equal(resolveShelfVolumeCopiesCount(undefined, extracted), 3);
    assert.equal(resolveShelfVolumeCopiesCount(1, extracted), 3);
    assert.equal(resolveShelfVolumeCopiesCount(5, extracted), 5);
  });

  it("defaults review copiesCount to 1 when _copies_count is absent", () => {
    assert.equal(resolveReviewCopiesCount(undefined), 1);
    assert.equal(resolveReviewCopiesCount({ title: "ספר" }), 1);
    assert.equal(resolveShelfVolumeCopiesCount(1, { title: "ספר" }), 1);
  });
});

describe("SQLite composite performance indexes", () => {
  let tmpDir = "";
  let db: DbClient;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-idx-test-"));
    db = await openDatabase(path.join(tmpDir, "test.db"));
    initSchemaAndSeed(db);
  });

  after(() => {
    try { db?.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it("creates all expected composite indexes and executes indexed queries cleanly", () => {
    const rows = db.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'"
    );
    const names = new Set(rows.map((r) => r.name));
    for (const expected of [
      "idx_books_active_barcode",
      "idx_books_active_cab_shelf",
      "idx_books_active_set",
      "idx_loans_borrower_open",
      "idx_ai_queue_status",
    ]) {
      assert.equal(names.has(expected), true, `Missing SQLite index: ${expected}`);
    }

    const planCab = db.all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT barcode FROM books WHERE deleted_at IS NULL AND cabinet_id = 1 AND shelf_number = 1"
    );
    assert.equal(
      planCab.some((p) => String(p.detail || "").includes("idx_books_active_cab_shelf")),
      true
    );

    const planLoans = db.all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT id FROM loans WHERE borrower_id = 1 AND return_date IS NULL"
    );
    assert.equal(
      planLoans.some((p) => String(p.detail || "").includes("idx_loans_borrower_open")),
      true
    );

    const planQueue = db.all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT id FROM ai_catalog_queue WHERE deleted_at IS NULL AND approval_status = 'pending' AND processing_status = 'pending'"
    );
    assert.equal(
      planQueue.some((p) => String(p.detail || "").includes("idx_ai_queue_status")),
      true
    );
  });
});
