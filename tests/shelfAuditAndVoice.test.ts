import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import { issueAdminToken, revokeAdminToken } from "../server/auth/adminAuth.ts";
import { registerShelfAuditRoutes } from "../server/routes/shelfAudits.ts";
import { parseHebrewSpokenNumber } from "../shared/torah/hebrewVoiceNumber.ts";
import {
  buildIdenticalCopyKey,
  computeShelfLoadMetrics,
  computeStandingRowCalibration,
  getEffectiveShelfWidthCm,
  parseShelfWidthsJson,
} from "../shared/torah/cabinetCapacity.ts";

describe("Hebrew spoken number parser", () => {
  it("parses spoken Hebrew decimals and fractions naturally", () => {
    assert.equal(parseHebrewSpokenNumber("תשעים וארבע וחצי"), 94.5);
    assert.equal(parseHebrewSpokenNumber("תשעים וארבע סנטימטר וחצי"), 94.5);
    assert.equal(parseHebrewSpokenNumber("34 נקודה 5"), 34.5);
    assert.equal(parseHebrewSpokenNumber("שלושים וארבע נקודה חמש"), 34.5);
    assert.equal(parseHebrewSpokenNumber("שלושים ושבע ורבע"), 37.25);
    assert.equal(parseHebrewSpokenNumber("שמונה עשרה ושלושת רבעי"), 18.75);
    assert.equal(parseHebrewSpokenNumber("עשרים ושמונה מילימטר"), 28);
    assert.equal(parseHebrewSpokenNumber("18 נקודה אפס חמש"), 18.05);
    assert.equal(parseHebrewSpokenNumber("מאה ועשרים נקודה עשרים וחמש"), 120.25);
    assert.equal(parseHebrewSpokenNumber("94,5"), 94.5);
    assert.equal(parseHebrewSpokenNumber("חצי"), 0.5);
  });

  it("returns null for non-numeric phrases", () => {
    assert.equal(parseHebrewSpokenNumber(""), null);
    assert.equal(parseHebrewSpokenNumber("מדף עליון בארון"), null);
  });
});

describe("Per-shelf widths, lying_top load separation, and standing calibration", () => {
  it("prefers measured per-shelf width over cabinet fallback", () => {
    const cab = {
      width_cm: 120,
      wall_thickness_cm: 2,
      internal_dividers: 0,
      shelf_widths_json: JSON.stringify({ "2": 94.5 }),
    };
    const s2 = getEffectiveShelfWidthCm(cab, 2, {});
    const s1 = getEffectiveShelfWidthCm(cab, 1, {});
    assert.deepEqual(s2, { widthCm: 94.5, isMeasured: true });
    assert.deepEqual(s1, { widthCm: 116, isMeasured: false });
    assert.deepEqual(parseShelfWidthsJson({ "1": 94.54, bad: -5 }), { "1": 94.5 });
  });

  it("separates standingOccupiedMm from total shelf load that includes lying_top overflow", () => {
    const load = computeShelfLoadMetrics(
      [
        { thickness_mm: 400, placement_orientation: "standing" },
        { thickness_mm: 450, placement_orientation: "standing" },
        { thickness_mm: 200, placement_orientation: "lying_top" },
      ],
      100
    );
    assert.equal(load.standingCount, 2);
    assert.equal(load.lyingTopCount, 1);
    assert.equal(load.standingOccupiedMm, 850);
    assert.equal(load.standingFillPercent, 85);
    assert.equal(load.totalLoadMm, 1050);
    assert.equal(load.fillPercent, 105);
    assert.equal(load.isOverloaded, true);
    assert.equal(load.freeCm, -5);
  });

  it("applies manual anchor thickness to identical copies, subtracts manual totals first, and excludes lying_top from standing division", () => {
    const key1 = buildIdenticalCopyKey({ title: "משנה ברורה", volume: "חלק א׳", publisher: "עוז והדר" });
    const key2 = buildIdenticalCopyKey({ title: "משנה ברורה", volume: "חלק א'", publisher: "עוז והדר" });
    assert.equal(key1, key2);

    const res = computeStandingRowCalibration(
      [
        {
          barcode: "101",
          title: "משנה ברורה",
          volume: "חלק א׳",
          publisher: "עוז והדר",
          thickness_mm: 35,
          thickness_source: "manual",
          placement_orientation: "standing",
        },
        {
          barcode: "102",
          title: "משנה ברורה",
          volume: "חלק א'",
          publisher: "עוז והדר",
          thickness_mm: null,
          thickness_source: "",
          placement_orientation: "standing",
        },
        {
          barcode: "103",
          title: "שמירת שבת כהלכתה",
          volume: "חלק א",
          publisher: "פלדהיים",
          thickness_mm: null,
          thickness_source: "",
          placement_orientation: "standing",
        },
        {
          barcode: "104",
          title: "קיצור שו״ע",
          volume: "",
          publisher: "",
          thickness_mm: null,
          thickness_source: "",
          placement_orientation: "standing",
        },
        {
          barcode: "105",
          title: "ספר שוכב מעל",
          volume: "",
          publisher: "",
          thickness_mm: 20,
          thickness_source: "",
          placement_orientation: "lying_top",
        },
      ],
      130 // total standing row measured as 130mm
    );

    // Books 101 + 102 are identical -> both manual at 35mm -> 70mm subtracted first!
    // Remaining 60mm / 2 remaining standing books (103, 104) = 30mm each! Book 105 (lying_top) untouched.
    assert.equal(res.standingCount, 4);
    assert.equal(res.lyingTopCount, 1);
    assert.equal(res.manualCount, 2);
    assert.equal(res.manualOccupiedMm, 70);
    assert.equal(res.remainingStandingMm, 60);
    assert.equal(res.estimatedPerBookMm, 30);

    const b102 = res.allocations.find((a) => a.barcode === "102")!;
    const b103 = res.allocations.find((a) => a.barcode === "103")!;
    const b105 = res.allocations.find((a) => a.barcode === "105")!;
    assert.equal(b102.thicknessMm, 35);
    assert.equal(b102.linkedAnchorBarcode, "101");
    assert.equal(b102.isManualLocked, true);
    assert.equal(b103.thicknessMm, 30);
    assert.equal(b103.source, "photo");
    assert.equal(b105.isStanding, false);
    assert.equal(b105.thicknessMm, 20);
  });
});

describe("Shelf audits Express routes end-to-end with SQLite", () => {
  let tmpDir = "";
  let db: DbClient;
  let server: ReturnType<express.Express["listen"]> | null = null;
  let baseUrl = "";
  let adminToken = "";
  let testCabId = 0;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-shelf-audit-"));
    db = await openDatabase(path.join(tmpDir, "test.db"));
    initSchemaAndSeed(db);
    const cab = db.get<{ id: number }>("SELECT id FROM cabinets WHERE deleted_at IS NULL LIMIT 1");
    assert.ok(cab);
    testCabId = Number(cab.id);

    const now = new Date().toISOString();
    db.run(
      `INSERT INTO books (barcode, title, volume, publisher, cabinet_id, shelf_number, status, created_at, sync_id, updated_at, placement_orientation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      "SA-9001", "שולחן ערוך", "אורח חיים", "מכון ירושלים", testCabId, 1, "available", now, "sync-sa-9001", now, "standing"
    );
    db.run(
      `INSERT INTO books (barcode, title, volume, publisher, cabinet_id, shelf_number, status, created_at, sync_id, updated_at, placement_orientation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      "SA-9002", "משנה ברורה", "חלק א", "דרשו", testCabId, 2, "available", now, "sync-sa-9002", now, "standing"
    );

    const app = express();
    app.use(express.json({ limit: "2mb" }));
    registerShelfAuditRoutes(app, db, tmpDir, () => {});
    adminToken = issueAdminToken();
    server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(() => {
    if (adminToken) revokeAdminToken(adminToken);
    try { server?.close(); } catch {}
    try { db?.close(); } catch {}
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("lists mobile-relayed shelf audits with live shelf books and applies diff & calibration", async () => {
    const imgPath = path.join(tmpDir, "shelf_audits", "mob_sample.jpg");
    fs.mkdirSync(path.dirname(imgPath), { recursive: true });
    fs.writeFileSync(imgPath, Buffer.from("ffd8ffe0", "hex"));
    const now = new Date().toISOString();

    const ins = db.run(
      `INSERT INTO shelf_audits (
        source_relay_id, cabinet_id, cabinet_code, shelf_number, reported_width_cm, approved_width_cm,
        image_path, image_rotation, audit_items_json, caliper_anchors_json, calibration_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
      "mobaudit-test-1",
      testCabId,
      "א-1",
      1,
      96.5,
      96.5,
      imgPath,
      JSON.stringify([
        { book_sync_id: "sync-sa-9001", barcode: "SA-9001", title: "שולחן ערוך", status_choice: "lying_top" },
        { book_sync_id: "sync-sa-9002", barcode: "SA-9002", title: "משנה ברורה", status_choice: "standing", added_from_mobile: true },
      ]),
      JSON.stringify([
        { book_sync_id: "sync-sa-9002", barcode: "SA-9002", title: "משנה ברורה", thickness_mm: 32.5 },
      ]),
      "{}",
      "pending",
      now,
      now
    );
    const auditId = Number(ins.lastInsertRowid);

    const listRes = await fetch(`${baseUrl}/api/shelf-audits`, {
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json() as any;
    assert.equal(listData.audits.length, 1);
    assert.equal(listData.summary.pendingCount, 1);
    assert.ok(Array.isArray(listData.audits[0].live_shelf_books));
    assert.ok(listData.audits[0].live_shelf_books.some((b: any) => b.barcode === "SA-9001"));

    const diffRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}/apply-diff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-token": adminToken },
      body: JSON.stringify({ approvedWidthCm: 97.2 }),
    });
    assert.equal(diffRes.status, 200);
    const diffData = await diffRes.json() as any;
    assert.equal(diffData.ok, true);
    assert.equal(diffData.movedCount, 1);

    const calRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}/calibrate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-token": adminToken },
      body: JSON.stringify({
        calibration: { wallLeftPct: 0.05, wallRightPct: 0.95, imageRotation: 90 },
        updates: [{ barcode: "SA-9001", thicknessMm: 28.4, thicknessSource: "photo", placementOrientation: "lying_top" }],
        approvedWidthCm: 97.2,
      }),
    });
    assert.equal(calRes.status, 200);
    const calData = await calRes.json() as any;
    assert.equal(calData.ok, true);
    assert.equal(calData.updatedBooks, 1);

    const b1 = db.get<{ thickness_mm: number; placement_orientation: string }>(
      "SELECT thickness_mm, placement_orientation FROM books WHERE barcode = ?",
      "SA-9001"
    );
    assert.equal(b1?.thickness_mm, 28.4);
    assert.equal(b1?.placement_orientation, "lying_top");

    const delRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}`, {
      method: "DELETE",
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(delRes.status, 200);
  });
});
