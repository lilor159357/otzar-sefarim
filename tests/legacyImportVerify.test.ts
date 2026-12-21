import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { openDatabase } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import {
  ensureLegacyImportSchema,
  getLegacyImportStats,
  listLegacyImportItems,
  listLegacyShelvesSummary,
  loadLegacyImportFromContent,
  parseDataJsRows,
  processLegacyVerifyRequest,
  resolveLegacyDataJsPath,
  safeMergeLegacyRows,
} from "../server/legacyImport/legacyImportRepo.ts";
import { parseEmbeddingStatsPayload } from "../client/src/components/tools/EmbeddingBackfillCard.tsx";

async function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-legacy-test-"));
  const dbPath = path.join(dir, "test.db");
  const db = await openDatabase(dbPath);
  initSchemaAndSeed(db);
  ensureLegacyImportSchema(db);
  return {
    db,
    cleanup: () => {
      try { db.close(); } catch {}
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

test("parseDataJsRows parses window assignment safely without eval", () => {
  const sample = `window.__LEGACY_IMPORT_DATA__ = ${JSON.stringify({
    rows: [{ id: "L-0001", title: "תפילה למשה", legacy_shelf: "ת-1", copies: 2 }],
  })};`;
  const rows = parseDataJsRows(sample);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "L-0001");
});

test("safeMergeLegacyRows preserves verified_to_books and human_override fields", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const initial = [
      {
        id: "L-0001",
        title: "תפילה למשה",
        legacy_shelf: "ת-1",
        author: "",
        publisher: "",
        copies: 1,
        enrich_status: "partial",
        candidates: { author: ["ר״י מיכל שטרן", "רבי משה טייטלבוים (ישמח משה)"], publisher: ["יפה נוף"] },
      },
      {
        id: "L-0002",
        title: "ספר נוסף",
        legacy_shelf: "ת-1",
        author: "מחבר מקורי",
        publisher: "",
        copies: 2,
        enrich_status: "verified",
      },
    ];
    const m1 = safeMergeLegacyRows(db, initial, "2026-01-01T00:00:00.000Z");
    assert.equal(m1.inserted, 2);
    assert.equal(m1.total, 2);

    // Apply human override on L-0001 author
    const ovRes = processLegacyVerifyRequest(db, {
      request_id: "req_ov_1",
      item_id: "L-0001",
      action: "update_fields",
      author: "ר״י מיכל שטרן",
    }, "2026-01-01T00:01:00.000Z");
    assert.equal(ovRes.ok, true);
    assert.equal(ovRes.item?.author, "ר״י מיכל שטרן");
    assert.deepEqual(ovRes.item?.candidates?.author, ["ר״י מיכל שטרן", "רבי משה טייטלבוים (ישמח משה)"]);

    // Verify L-0002 into books
    const cab = db.get<{ id: number; code: string }>("SELECT id, code FROM cabinets ORDER BY id ASC LIMIT 1")!;
    const vRes = processLegacyVerifyRequest(db, {
      request_id: "req_ver_2",
      item_id: "L-0002",
      action: "verify",
      cabinet_id: cab.id,
      shelf_number: 2,
      copies: 2,
    }, "2026-01-01T00:02:00.000Z");
    assert.equal(vRes.ok, true);
    assert.equal(vRes.createdBarcodes.length, 2);

    // Re-merge with conflicting upstream data.js
    const m2 = safeMergeLegacyRows(db, [
      {
        id: "L-0001",
        title: "תפילה למשה",
        legacy_shelf: "ת-1",
        author: "מחבר מהקובץ הישן שאסור שידרוס",
        publisher: "יפה נוף",
        copies: 1,
        enrich_status: "partial",
      },
      {
        id: "L-0002",
        title: "כותרת שונה שאסור שתדרוס",
        legacy_shelf: "ת-99",
        author: "אחר",
        copies: 9,
      },
    ], "2026-01-02T00:00:00.000Z");

    assert.equal(m2.skipped_verified_or_locked, 1);
    assert.equal(m2.preserved_override_fields, 1);

    const { items } = listLegacyImportItems(db, { status: "all" });
    const l1 = items.find((x) => x.id === "L-0001")!;
    const l2 = items.find((x) => x.id === "L-0002")!;
    assert.equal(l1.author, "ר״י מיכל שטרן");
    assert.equal(l1.publisher, "יפה נוף");
    assert.equal(l2.verify_status, "verified_to_books");
    assert.equal(l2.title, "ספר נוסף");
    assert.equal(l2.verified_barcodes.length, 2);
  } finally {
    cleanup();
  }
});

test("processLegacyVerifyRequest is idempotent by request_id and allocates unique barcodes", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    safeMergeLegacyRows(db, [
      { id: "L-0010", title: "אוצר התפלות", set_name: "אוצר התפלות", legacy_shelf: "ת-1", copies: 2 },
    ]);
    const cab = db.get<{ id: number; code: string }>("SELECT id, code FROM cabinets ORDER BY id ASC LIMIT 1")!;
    const countBefore = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books")!.c;

    const r1 = processLegacyVerifyRequest(db, {
      request_id: "req_idem_1",
      item_id: "L-0010",
      action: "verify",
      copies: 2,
      cabinet_id: cab.id,
      shelf_number: 3,
      publisher: "מכון סידור אוצר התפילות",
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.duplicate, false);
    assert.equal(r1.createdBarcodes.length, 2);
    assert.notEqual(r1.createdBarcodes[0], r1.createdBarcodes[1]);

    // Replay the exact same request_id
    const r2 = processLegacyVerifyRequest(db, {
      request_id: "req_idem_1",
      item_id: "L-0010",
      action: "verify",
      copies: 2,
      cabinet_id: cab.id,
      shelf_number: 3,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.duplicate, true);
    assert.deepEqual(r2.createdBarcodes, r1.createdBarcodes);

    const countAfter = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books")!.c;
    assert.equal(countAfter - countBefore, 2);

    // Confirm books created with label_printed = 0 and exact cabinet/shelf
    for (const bc of r1.createdBarcodes) {
      const b = db.get<{ label_printed: number; cabinet_id: number; shelf_number: number; publisher: string }>(
        "SELECT label_printed, cabinet_id, shelf_number, publisher FROM books WHERE barcode = ?",
        bc
      )!;
      assert.equal(b.label_printed, 0);
      assert.equal(b.cabinet_id, cab.id);
      assert.equal(b.shelf_number, 3);
      assert.equal(b.publisher, "מכון סידור אוצר התפילות");
    }
  } finally {
    cleanup();
  }
});

test("apply_to_set propagates Quiz selection only to remaining pending siblings & updates stats", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    safeMergeLegacyRows(db, [
      { id: "L-0101", title: "תפילה למשה", set_name: "תפילה למשה", legacy_shelf: "ת-1", copies: 1, candidates: { author: ["א", "ב"] } },
      { id: "L-0102", title: "תפילה למשה", set_name: "תפילה למשה", legacy_shelf: "ת-1", copies: 1, candidates: { author: ["א", "ב"] } },
      { id: "L-0103", title: "תפילה למשה", set_name: "תפילה למשה", legacy_shelf: "ת-1", copies: 1 },
      { id: "L-0104", title: "ספר אחר", set_name: "", legacy_shelf: "ת-2", copies: 1 },
    ]);
    // Mark L-0103 as missing first so it should NOT be overwritten by apply_to_set
    processLegacyVerifyRequest(db, { request_id: "r_miss", item_id: "L-0103", action: "missing" });
    processLegacyVerifyRequest(db, { request_id: "r_skip", item_id: "L-0104", action: "skip" });

    const prop = processLegacyVerifyRequest(db, {
      request_id: "r_prop",
      item_id: "L-0101",
      action: "update_fields",
      author: "ר״י מיכל שטרן",
      publisher: "יפה נוף",
      apply_to_set: true,
    });
    assert.equal(prop.ok, true);
    assert.equal(prop.updatedItems.length, 2); // L-0101 + pending sibling L-0102 only

    const all = listLegacyImportItems(db, { status: "all" }).items;
    assert.equal(all.find((x) => x.id === "L-0102")?.author, "ר״י מיכל שטרן");
    assert.equal(all.find((x) => x.id === "L-0102")?.publisher, "יפה נוף");
    assert.equal(all.find((x) => x.id === "L-0103")?.author, "");

    const stats = getLegacyImportStats(db);
    assert.equal(stats.total, 4);
    assert.equal(stats.pending, 2);
    assert.equal(stats.missing_on_shelf, 1);
    assert.equal(stats.skipped, 1);
    assert.equal(stats.with_candidates, 2);

    const shelves = listLegacyShelvesSummary(db);
    assert.equal(shelves.length, 2);
    assert.equal(shelves[0].legacy_shelf, "ת-1");
    assert.equal(shelves[0].pending, 2);
    assert.equal(shelves[0].missing_on_shelf, 1);
  } finally {
    cleanup();
  }
});

test("loadLegacyImportFromContent supports data.js, raw JSON object/array, and UTF-8 BOM", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const bomJsonObj = "\uFEFF" + JSON.stringify({ rows: [{ id: "L-0201", title: "ספר JSON", legacy_shelf: "א-1", copies: 1 }] });
    const r1 = loadLegacyImportFromContent(db, bomJsonObj);
    assert.equal(r1.inserted, 1);

    const jsonArr = JSON.stringify([
      { id: "L-0202", title: "ספר במערך", legacy_shelf: "א-1", copies: 2 },
    ]);
    const r2 = loadLegacyImportFromContent(db, jsonArr);
    assert.equal(r2.inserted, 1);

    const jsWrap = `window.__LEGACY_IMPORT_DATA__ = ${JSON.stringify({
      rows: [{ id: "L-0203", title: "ספר JS", legacy_shelf: "א-1", copies: 1 }],
    })};`;
    const r3 = loadLegacyImportFromContent(db, jsWrap);
    assert.equal(r3.inserted, 1);
    assert.equal(getLegacyImportStats(db).total, 3);
  } finally {
    cleanup();
  }
});

test("resolveLegacyDataJsPath finds fallback in dataDir without throwing", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-root-miss-"));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-data-hit-"));
  try {
    const folder = path.join(dataDir, "tmp_legacy_import");
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, "data.js");
    fs.writeFileSync(target, "window.__LEGACY_IMPORT_DATA__ = {\"rows\":[]};", "utf8");
    assert.equal(resolveLegacyDataJsPath(rootDir, dataDir), path.normalize(target));
  } finally {
    try { fs.rmSync(rootDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
});

test("parseEmbeddingStatsPayload supports server totalBooks/indexedBooks/missingBooks fields", () => {
  assert.deepEqual(
    parseEmbeddingStatsPayload({ totalBooks: 1563, indexedBooks: 40, missingBooks: 1523 }),
    { total: 1563, indexed: 40, missing: 1523 }
  );
  assert.deepEqual(
    parseEmbeddingStatsPayload({ totalBooks: 1563, indexedBooks: 0 }),
    { total: 1563, indexed: 0, missing: 1563 }
  );
  assert.deepEqual(
    parseEmbeddingStatsPayload({ total: 10, indexed: 7, missing: 3 }),
    { total: 10, indexed: 7, missing: 3 }
  );
});