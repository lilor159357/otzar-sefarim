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
import { OtzarFirebaseSyncService } from "../server/sync/firebaseSync.ts";
import { parseHebrewSpokenNumber } from "../shared/torah/hebrewVoiceNumber.ts";
import {
  buildIdenticalCopyKey,
  computeShelfLoadMetrics,
  computeStandingRowCalibration,
  getEffectiveShelfWidthCm,
  parseShelfWidthsJson,
} from "../shared/torah/cabinetCapacity.ts";
import {
  appendPresentBookToAudit,
  applyItemVerificationChange,
  hasAnySeenOrderData,
  isBorrowedBookStatus,
  markAllUnverifiedItems,
  resolveBookAuditMetadata,
  serializeStep2ItemsForRelay,
  sortCalibrationRowsBySeenOrder,
  type AuditOrderItemBase,
} from "../shared/torah/shelfAuditOrder.ts";
import {
  createSingleFlightHydrator,
  isSmallEntityReconcileDue,
  resolveEntitySyncPlan,
  resolveListenerCursor,
} from "../shared/torah/mobileSyncStrategy.ts";
import {
  applyHomography,
  computeHomographyMatrix,
  estimateWarpedDimensionsPx,
  solveLinearSystem8x8,
  warpImageDataPerspective,
  type FourCornersNormalized,
} from "../shared/torah/perspectiveWarp.ts";
import {
  clampDraggedSpineDivider,
  clampRowBoundaryAgainstDividers,
  computeClosedSpineMeasurements,
  getActiveDividerPlacementZone,
  getOrderedStandingBooksForSpines,
  isManualThicknessProtected,
  normalizeSpineDividersForBounds,
  tryAppendSpineDividerClick,
} from "../shared/torah/shelfSpineDividers.ts";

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

    // Verify authenticated image serving vs unauthenticated 401
    const unauthImgRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}/image`);
    assert.equal(unauthImgRes.status, 401);

    const authHeaderImgRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}/image`, {
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(authHeaderImgRes.status, 200);
    assert.match(authHeaderImgRes.headers.get("content-type") || "", /image\/jpeg/);
    const authBuf = Buffer.from(await authHeaderImgRes.arrayBuffer());
    assert.equal(authBuf.toString("hex"), "ffd8ffe0");

    const queryTokenImgRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}/image?adminToken=${encodeURIComponent(adminToken)}`);
    assert.equal(queryTokenImgRes.status, 200);

    const delRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}`, {
      method: "DELETE",
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(delRes.status, 200);
  });

  it("ingests data-URI base64 and chunked shelf_audit relay images to disk and serves 200 OK via authenticated fetch and PC upload", async () => {
    const sampleJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const sampleDataUrl = `data:image/jpeg;base64,${sampleJpeg.toString("base64")}`;

    const aiDir = path.join(tmpDir, "ai_images");
    fs.mkdirSync(aiDir, { recursive: true });
    const stagedSingle = path.join(aiDir, "relay_single_test.jpg");
    const cleanB64 = sampleDataUrl.includes(",") ? sampleDataUrl.split(",")[1] : sampleDataUrl;
    fs.writeFileSync(stagedSingle, Buffer.from(cleanB64, "base64"));

    let ocrTriggered = 0;
    const syncSvc = new OtzarFirebaseSyncService(db, tmpDir, () => {
      ocrTriggered += 1;
    });
    (syncSvc as any).insertShelfAuditFromRelay(
      "mobaudit-datauri-1",
      {
        relay_type: "shelf_audit",
        default_cabinet_code: "א-1",
        default_shelf_number: 1,
        shelf_audit_json: JSON.stringify({
          cabinet_code: "א-1",
          shelf_number: 1,
          reported_width_cm: 94.5,
          image_rotation: 0,
          items: [],
          caliper_anchors: [],
        }),
        created_at: new Date().toISOString(),
      },
      stagedSingle
    );
    assert.equal(ocrTriggered, 0);

    // Also verify chunked finalize path with shelf_audit
    const stagedPart0 = path.join(aiDir, "relay_chunk_p0.jpg");
    fs.writeFileSync(stagedPart0, sampleJpeg);
    (syncSvc as any).firestore = {}; // mock non-null firestore guard in finalizeChunkedRelay
    await (syncSvc as any).finalizeChunkedRelay("mobaudit-chunked-1", {
      parts: new Map([[0, stagedPart0]]),
      total: 2,
      meta: {
        relay_type: "shelf_audit",
        default_cabinet_code: "א-1",
        default_shelf_number: 2,
        shelf_audit_json: JSON.stringify({ cabinet_code: "א-1", shelf_number: 2, reported_width_cm: 95 }),
        created_at: new Date().toISOString(),
      },
    });
    assert.equal(ocrTriggered, 0);

    const listRes = await fetch(`${baseUrl}/api/shelf-audits`, {
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json() as any;
    const rel1 = listData.audits.find((a: any) => a.source_relay_id === "mobaudit-datauri-1");
    const rel2 = listData.audits.find((a: any) => a.source_relay_id === "mobaudit-chunked-1");
    assert.ok(rel1?.has_image);
    assert.ok(rel2?.has_image);

    for (const audit of [rel1, rel2]) {
      const imgRes = await fetch(`${baseUrl}/api/shelf-audits/${audit.id}/image`, {
        headers: { "x-admin-token": adminToken },
      });
      assert.equal(imgRes.status, 200);
      assert.match(imgRes.headers.get("content-type") || "", /image\/jpeg/);
      const received = Buffer.from(await imgRes.arrayBuffer());
      assert.deepEqual(received, sampleJpeg);
    }

    // Verify PC upload endpoint also stores and serves valid image with admin auth
    const samplePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const uploadRes = await fetch(`${baseUrl}/api/shelf-audits/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-token": adminToken },
      body: JSON.stringify({
        cabinetId: testCabId,
        shelfNumber: 1,
        reportedWidthCm: 92.3,
        imageBase64: `data:image/png;base64,${samplePng.toString("base64")}`,
      }),
    });
    assert.equal(uploadRes.status, 200);
    const upData = await uploadRes.json() as any;
    const pcImgRes = await fetch(`${baseUrl}/api/shelf-audits/${upData.id}/image`, {
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(pcImgRes.status, 200);
    assert.match(pcImgRes.headers.get("content-type") || "", /image\/png/);
    assert.deepEqual(Buffer.from(await pcImgRes.arrayBuffer()), samplePng);

    // Missing audit image returns clean JSON 404
    const missRes = await fetch(`${baseUrl}/api/shelf-audits/999999/image`, {
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(missRes.status, 404);
    const missJson = await missRes.json() as any;
    assert.ok(typeof missJson.error === "string" && missJson.error.length > 0);
  });

  it("merges mobile-added & pending_catalog_creation books immediately and creates transactional barcodes + calibration mappings on save without apply-diff", async () => {
    const now = new Date().toISOString();
    // Seed a book currently residing on shelf 2 that mobile adds to shelf 1
    db.run(
      `INSERT INTO books (barcode, title, volume, publisher, cabinet_id, shelf_number, status, created_at, sync_id, updated_at, placement_orientation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      "SA-9003", "חזון איש", "מועד", "אח", testCabId, 2, "available", now, "sync-sa-9003", now, "standing"
    );
    // Configure barcode_prefix + next_barcode and seed a collision on BK-5001
    db.run("INSERT INTO settings (key, value) VALUES ('barcode_prefix', 'BK-') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    db.run("INSERT INTO settings (key, value) VALUES ('next_barcode', '5001') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    db.run(
      `INSERT INTO books (barcode, title, cabinet_id, shelf_number, status, created_at, sync_id, updated_at, placement_orientation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      "BK-5001", "ספר מתנגש קיים", testCabId, 2, "available", now, "sync-bk-5001", now, "standing"
    );

    const imgPath = path.join(tmpDir, "shelf_audits", "mob_uncat_test.jpg");
    fs.mkdirSync(path.dirname(imgPath), { recursive: true });
    fs.writeFileSync(imgPath, Buffer.from("ffd8ffe0", "hex"));

    const ins = db.run(
      `INSERT INTO shelf_audits (
        source_relay_id, cabinet_id, cabinet_code, shelf_number, reported_width_cm, approved_width_cm,
        image_path, image_rotation, audit_items_json, caliper_anchors_json, calibration_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, '[]', '{}', 'pending', ?, ?)`,
      "mobaudit-uncataloged-1",
      testCabId,
      "א-1",
      1,
      95.0,
      95.0,
      imgPath,
      JSON.stringify([
        {
          book_sync_id: "sync-sa-9003",
          barcode: "SA-9003",
          title: "חזון איש",
          status_choice: "standing",
          seen_order: 1,
          added_from_mobile: true,
        },
        {
          book_sync_id: null,
          barcode: "",
          temp_id: "mobnew-auto-1",
          title: "ספר לא מקוטלג אוטומטי",
          status_choice: "standing",
          seen_order: 2,
          added_from_mobile: true,
          pending_catalog_creation: true,
        },
        {
          book_sync_id: null,
          barcode: "EXPLICIT-777",
          temp_id: "mobnew-exp-2",
          title: "ספר עם ברקוד מפורש",
          status_choice: "lying_top",
          seen_order: 3,
          added_from_mobile: true,
          pending_catalog_creation: true,
        },
      ]),
      now,
      now
    );
    const auditId = Number(ins.lastInsertRowid);

    // 1. GET /api/shelf-audits immediately merges SA-9003 (from shelf 2) & both uncataloged mobile books
    const listRes = await fetch(`${baseUrl}/api/shelf-audits`, {
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json() as any;
    const audit = listData.audits.find((a: any) => a.id === auditId);
    assert.ok(audit);

    const mergedMoved = audit.live_shelf_books.find((b: any) => b.barcode === "SA-9003");
    assert.ok(mergedMoved, "Mobile-added book from shelf 2 must appear immediately in live_shelf_books");
    assert.equal(mergedMoved.added_from_mobile, true);
    assert.equal(mergedMoved.pending_location_move, true);
    assert.equal(mergedMoved.previous_cabinet_code, "א-1");
    assert.equal(mergedMoved.previous_shelf_number, 2);

    const mergedAuto = audit.live_shelf_books.find((b: any) => b.temp_id === "mobnew-auto-1");
    assert.ok(mergedAuto, "Uncataloged mobile book must appear in live_shelf_books");
    assert.equal(mergedAuto.pending_catalog_creation, true);
    assert.equal(mergedAuto.barcode, "");

    const mergedExp = audit.live_shelf_books.find((b: any) => b.temp_id === "mobnew-exp-2");
    assert.ok(mergedExp);
    assert.equal(mergedExp.barcode, "EXPLICIT-777");
    assert.equal(mergedExp.placement_orientation, "lying_top");

    // 2. Save directly via /calibrate WITHOUT calling /apply-diff first
    const calRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}/calibrate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-token": adminToken },
      body: JSON.stringify({
        calibration: {
          wallLeftPct: 0,
          wallRightPct: 1,
          direction: "rtl",
          spineDividersPct: [0.55],
          spineDividerRowKeys: ["SA-9003", "mobnew-auto-1"],
          perspectiveWarp: {
            enabled: true,
            corners: [
              { x: 0.08, y: 0.1 },
              { x: 0.92, y: 0.12 },
              { x: 0.95, y: 0.88 },
              { x: 0.05, y: 0.86 },
            ],
            heightCm: 32,
          },
        },
        updates: [
          { barcode: "SA-9003", thicknessMm: 21.4, thicknessSource: "photo", placementOrientation: "standing" },
          { barcode: "", tempId: "mobnew-auto-1", thicknessMm: 26.8, thicknessSource: "photo", placementOrientation: "standing" },
          { barcode: "EXPLICIT-777", tempId: "mobnew-exp-2", thicknessMm: 19.2, thicknessSource: "photo", placementOrientation: "lying_top" },
        ],
        approvedWidthCm: 95.0,
        applyPendingAuditChanges: true,
      }),
    });
    assert.equal(calRes.status, 200);
    const calData = await calRes.json() as any;
    assert.equal(calData.ok, true);
    assert.equal(calData.createdBooksCount, 2);
    assert.equal(calData.updatedBooks, 3);

    // Verify SA-9003 moved to shelf 1 and thickness applied
    const movedRow = db.get<Record<string, any>>(
      "SELECT cabinet_id, shelf_number, thickness_mm, thickness_source FROM books WHERE barcode = ?",
      "SA-9003"
    );
    assert.equal(movedRow?.cabinet_id, testCabId);
    assert.equal(movedRow?.shelf_number, 1);
    assert.equal(movedRow?.thickness_mm, 21.4);

    // Verify BK-5001 collision was skipped -> BK-5002 allocated, next_barcode updated to 5003
    const createdAuto = db.get<Record<string, any>>(
      "SELECT * FROM books WHERE barcode = ?",
      "BK-5002"
    );
    assert.ok(createdAuto, "Expected BK-5002 to be allocated atomically");
    assert.equal(createdAuto.title, "ספר לא מקוטלג אוטומטי");
    assert.equal(createdAuto.cabinet_id, testCabId);
    assert.equal(createdAuto.shelf_number, 1);
    assert.equal(createdAuto.placement_orientation, "standing");
    assert.equal(createdAuto.thickness_mm, 26.8);
    assert.equal(createdAuto.thickness_source, "photo");

    const nextBarcodeSetting = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'next_barcode'");
    assert.equal(nextBarcodeSetting?.value, "5003");

    const createdExp = db.get<Record<string, any>>(
      "SELECT * FROM books WHERE barcode = ?",
      "EXPLICIT-777"
    );
    assert.ok(createdExp);
    assert.equal(createdExp.placement_orientation, "lying_top");
    assert.equal(createdExp.thickness_mm, 19.2);

    // Verify sync_outbox entries were queued for moved & newly created books
    const outboxAuto = db.get<{ entity_type: string; operation: string }>(
      "SELECT entity_type, operation FROM sync_outbox WHERE sync_id = ?",
      createdAuto.sync_id
    );
    assert.equal(outboxAuto?.entity_type, "book");
    assert.equal(outboxAuto?.operation, "upsert");

    const outboxMoved = db.get<{ entity_type: string; operation: string }>(
      "SELECT entity_type, operation FROM sync_outbox WHERE sync_id = ?",
      "sync-sa-9003"
    );
    assert.equal(outboxMoved?.entity_type, "book");
    assert.equal(outboxMoved?.operation, "upsert");

    // Verify audit_items_json and calibration_json.spineDividerRowKeys updated from tempId -> BK-5002
    const savedAudit = db.get<{ audit_items_json: string; calibration_json: string; status: string }>(
      "SELECT audit_items_json, calibration_json, status FROM shelf_audits WHERE id = ?",
      auditId
    );
    assert.equal(savedAudit?.status, "calibrated");
    const savedItems = JSON.parse(savedAudit!.audit_items_json) as any[];
    const autoItem = savedItems.find((i) => i.temp_id === "mobnew-auto-1");
    assert.equal(autoItem?.barcode, "BK-5002");
    assert.equal(autoItem?.pending_catalog_creation, undefined);

    const savedCal = JSON.parse(savedAudit!.calibration_json) as any;
    assert.deepEqual(savedCal.spineDividerRowKeys, ["SA-9003", "BK-5002"]);
    assert.equal(savedCal.perspectiveWarp?.enabled, true);
  });
});

describe("Shelf audit Step 2 seen_order & Desktop sorting", () => {
  interface TestStep2Item extends AuditOrderItemBase {
    title: string;
    volume?: string;
    publisher?: string;
    original_status?: string;
    added_from_mobile?: boolean;
  }

  const makeItems = (): TestStep2Item[] => [
    { book_sync_id: "s1", barcode: "B001", title: "שולחן ערוך או״ח", volume: "א", original_status: "available", verification_status: "unverified", seen_order: null },
    { book_sync_id: "s2", barcode: "B002", title: "שולחן ערוך יו״ד", volume: "ב", original_status: "loaned", verification_status: "unverified", seen_order: null },
    { book_sync_id: "s3", barcode: "B003", title: "שולחן ערוך חו״מ", volume: "ג", original_status: "borrowed", verification_status: "unverified", seen_order: null },
    { book_sync_id: "s4", barcode: "B004", title: "טור אבן העזר", volume: "ד", original_status: "available", verification_status: "unverified", seen_order: null },
  ];

  it("assigns seen_order strictly to physically present books and clears it on missing/unverified", () => {
    assert.equal(isBorrowedBookStatus("loaned"), true);
    assert.equal(isBorrowedBookStatus("borrowed"), true);
    assert.equal(isBorrowedBookStatus("available"), false);

    let list = makeItems();
    // Mark s3 standing -> gets #1
    list = applyItemVerificationChange(list, { book_sync_id: "s3", barcode: "B003" }, "standing");
    // Mark s1 lying_top -> gets #2
    list = applyItemVerificationChange(list, { book_sync_id: "s1", barcode: "B001" }, "lying_top");
    // Mark s2 missing -> MUST stay seen_order: null
    list = applyItemVerificationChange(list, { book_sync_id: "s2", barcode: "B002" }, "missing");

    assert.equal(list.find((x) => x.book_sync_id === "s3")?.seen_order, 1);
    assert.equal(list.find((x) => x.book_sync_id === "s1")?.seen_order, 2);
    assert.equal(list.find((x) => x.book_sync_id === "s2")?.seen_order, null);

    // Switching standing <-> lying_top preserves seen_order
    list = applyItemVerificationChange(list, { book_sync_id: "s3", barcode: "B003" }, "lying_top");
    assert.equal(list.find((x) => x.book_sync_id === "s3")?.seen_order, 1);

    // Unmarking clears seen_order
    list = applyItemVerificationChange(list, { book_sync_id: "s1", barcode: "B001" }, "unverified");
    assert.equal(list.find((x) => x.book_sync_id === "s1")?.seen_order, null);

    // Moving a previously present item to missing clears seen_order
    list = applyItemVerificationChange(list, { book_sync_id: "s3", barcode: "B003" }, "missing");
    assert.equal(list.find((x) => x.book_sync_id === "s3")?.seen_order, null);
  });

  it("handles bulk mark-all-standing, remaining resolution, and added books cleanly", () => {
    let list = makeItems();
    list = applyItemVerificationChange(list, { book_sync_id: "s4", barcode: "B004" }, "standing"); // #1
    list = markAllUnverifiedItems(list, "standing"); // s1=#2, s2=#3, s3=#4
    assert.deepEqual(
      list.map((x) => [x.book_sync_id, x.verification_status, x.seen_order]),
      [
        ["s1", "standing", 2],
        ["s2", "standing", 3],
        ["s3", "standing", 4],
        ["s4", "standing", 1],
      ]
    );

    // Remaining missing path leaves unverified items as missing with seen_order=null
    let list2 = makeItems();
    list2 = applyItemVerificationChange(list2, { book_sync_id: "s2", barcode: "B002" }, "standing"); // #1
    list2 = appendPresentBookToAudit(list2, () => ({
      book_sync_id: "s99",
      barcode: "B099",
      title: "ספר נוסף בסריקה",
    })); // #2
    list2 = markAllUnverifiedItems(list2, "missing");

    const serialized = serializeStep2ItemsForRelay(list2);
    assert.equal(serialized.find((x) => x.book_sync_id === "s2")?.seen_order, 1);
    assert.equal(serialized.find((x) => x.book_sync_id === "s99")?.seen_order, 2);
    assert.equal(serialized.find((x) => x.book_sync_id === "s1")?.seen_order, null);
    assert.equal(serialized.find((x) => x.book_sync_id === "s1")?.status_choice, "missing");
  });

  it("sorts Desktop calibration rows by seen_order with missing placed at the end and preserves legacy compatibility", () => {
    const legacyAuditItems = [
      { book_sync_id: "s1", barcode: "B001", status_choice: "standing" as const },
      { book_sync_id: "s2", barcode: "B002", status_choice: "missing" as const },
    ];
    assert.equal(hasAnySeenOrderData(legacyAuditItems), false);

    const newAuditItems = [
      { book_sync_id: "s1", barcode: "B001", status_choice: "missing" as const, seen_order: 99 }, // coerced null
      { book_sync_id: "s2", barcode: "B002", status_choice: "lying_top" as const, seen_order: 2 },
      { book_sync_id: "s3", barcode: "B003", status_choice: "standing" as const, seen_order: 1 },
    ];
    assert.equal(hasAnySeenOrderData(newAuditItems), true);

    const desktopRows = [
      { sync_id: "s1", barcode: "B001", title: "Book 1" },
      { sync_id: "s2", barcode: "B002", title: "Book 2" },
      { sync_id: "s3", barcode: "B003", title: "Book 3" },
      { sync_id: "s4", barcode: "B004", title: "Book 4 (extra catalog)" },
    ].map((b) => ({
      ...b,
      ...resolveBookAuditMetadata(b, newAuditItems),
    }));

    const sorted = sortCalibrationRowsBySeenOrder(desktopRows);
    // Found with seen_order (#1 s3, #2 s2), then unmatched non-missing (s4), then missing (s1) at the end
    assert.deepEqual(
      sorted.map((r) => [r.sync_id, r.seenOrder, r.auditStatusChoice]),
      [
        ["s3", 1, "standing"],
        ["s2", 2, "lying_top"],
        ["s4", null, null],
        ["s1", null, "missing"],
      ]
    );
  });
});

describe("Mobile IndexedDB hydration race prevention & Delta Sync strategy", () => {
  it("hydrates cache once before concurrent connect/startListeners callers proceed", async () => {
    let loadCalls = 0;
    const state = {
      booksCount: 0,
      bookCursor: "",
    };

    const hydrator = createSingleFlightHydrator(
      async () => {
        loadCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return { booksCount: 4200, bookCursor: "2026-12-03T10:00:00.000Z" };
      },
      (loaded) => {
        state.booksCount = loaded.booksCount;
        state.bookCursor = loaded.bookCursor;
      }
    );

    const observedDuringConnect: string[] = [];
    const observedDuringListeners: string[] = [];

    await Promise.all([
      hydrator.ensureHydrated(),
      hydrator.ensureHydrated().then(() => {
        observedDuringConnect.push(state.bookCursor);
      }),
      hydrator.ensureHydrated().then(() => {
        observedDuringListeners.push(state.bookCursor);
      }),
    ]);

    assert.equal(loadCalls, 1);
    assert.equal(hydrator.isHydrated(), true);
    assert.equal(state.booksCount, 4200);
    assert.deepEqual(observedDuringConnect, ["2026-12-03T10:00:00.000Z"]);
    assert.deepEqual(observedDuringListeners, ["2026-12-03T10:00:00.000Z"]);
  });

  it("prevents stale in-flight IndexedDB load from overwriting cleared cache", async () => {
    let booksCount = 0;
    const hydrator = createSingleFlightHydrator(
      async () => {
        await new Promise((r) => setTimeout(r, 20));
        return { booksCount: 3000 };
      },
      (loaded) => {
        booksCount = loaded.booksCount;
      }
    );

    const pending = hydrator.ensureHydrated();
    hydrator.markSuperseded();
    booksCount = 0;
    await pending;

    assert.equal(booksCount, 0);
  });

  it("keeps books on strict Delta Sync past 12h while only reconciling small cabinets collection", () => {
    const now = Date.parse("2026-12-03T20:00:00.000Z");
    const staleReconcile = "2026-12-03T01:00:00.000Z"; // 19h ago
    const freshReconcile = "2026-12-03T15:00:00.000Z"; // 5h ago

    assert.equal(isSmallEntityReconcileDue(staleReconcile, now), true);
    assert.equal(isSmallEntityReconcileDue(freshReconcile, now), false);

    const state = {
      cursors: {
        cabinet: "2026-12-03T01:00:00.000Z",
        borrower: "2026-12-03T01:00:00.000Z",
        book: "2026-12-03T01:00:00.000Z",
        loan: "2026-12-03T01:00:00.000Z",
      },
      lastSyncAt: "2026-12-03T01:00:00.000Z",
      lastSmallReconcileAt: staleReconcile,
      hasCachedCabinets: true,
      hasCachedBooks: true,
      hasCachedBorrowers: true,
      hasCachedLoans: true,
    };

    // Books, borrowers, loans NEVER reset after 12h -> strict Delta Sync
    assert.deepEqual(resolveEntitySyncPlan("book", state, { nowMs: now }), {
      fullScan: false,
      cursor: "2026-12-03T01:00:00.000Z",
    });
    assert.deepEqual(resolveEntitySyncPlan("borrower", state, { nowMs: now }), {
      fullScan: false,
      cursor: "2026-12-03T01:00:00.000Z",
    });
    assert.deepEqual(resolveEntitySyncPlan("loan", state, { nowMs: now }), {
      fullScan: false,
      cursor: "2026-12-03T01:00:00.000Z",
    });

    // Cabinets reconcile when >12h, and use Delta Sync when <12h
    assert.deepEqual(resolveEntitySyncPlan("cabinet", state, { nowMs: now }), {
      fullScan: true,
      cursor: "",
    });
    assert.deepEqual(
      resolveEntitySyncPlan("cabinet", { ...state, lastSmallReconcileAt: freshReconcile }, { nowMs: now }),
      {
        fullScan: false,
        cursor: "2026-12-03T01:00:00.000Z",
      }
    );

    // Explicit fullReconcile forces fullScan on all entities
    assert.deepEqual(resolveEntitySyncPlan("book", state, { fullReconcile: true, nowMs: now }), {
      fullScan: true,
      cursor: "",
    });

    // Listener cursor falls back to lastSyncAt if cache has books without explicit cursor
    assert.equal(
      resolveListenerCursor("book", {
        cursors: {},
        lastSyncAt: "2026-12-02T12:00:00.000Z",
        hasCachedBooks: true,
      }),
      "2026-12-02T12:00:00.000Z"
    );
  });
});

describe("3x3 Homography & Perspective Warp math", () => {
  it("solves 8x8 linear systems and detects singular matrices", () => {
    const identity = Array.from({ length: 8 }, (_, r) =>
      Array.from({ length: 8 }, (__, c) => (r === c ? 1 : 0))
    );
    const rhs = [1, 2, 3, 4, 5, 6, 7, 8];
    assert.deepEqual(solveLinearSystem8x8(identity, rhs), rhs);

    const singular = identity.map((row) => [...row]);
    singular[7] = [...singular[0]];
    assert.equal(solveLinearSystem8x8(singular, rhs), null);
  });

  it("maps a skewed trapezoid quad cleanly to target rectangle corners via 3x3 Homography", () => {
    const srcQuad = [
      { x: 150, y: 120 },
      { x: 850, y: 80 },
      { x: 940, y: 520 },
      { x: 60, y: 490 },
    ] as const;
    const dstQuad = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 400 },
      { x: 0, y: 400 },
    ] as const;

    const h = computeHomographyMatrix(srcQuad, dstQuad);
    assert.ok(h && h.length === 9);
    for (let i = 0; i < 4; i++) {
      const mapped = applyHomography(h, srcQuad[i].x, srcQuad[i].y);
      assert.ok(Math.abs(mapped.x - dstQuad[i].x) < 1e-4, `corner ${i} x mismatch: ${mapped.x}`);
      assert.ok(Math.abs(mapped.y - dstQuad[i].y) < 1e-4, `corner ${i} y mismatch: ${mapped.y}`);
    }
  });

  it("estimates warped canvas dimensions using explicit heightCm or quad aspect", () => {
    const corners: FourCornersNormalized = [
      { x: 0.1, y: 0.2 },
      { x: 0.9, y: 0.2 },
      { x: 0.9, y: 0.6 },
      { x: 0.1, y: 0.6 },
    ];
    const explicit = estimateWarpedDimensionsPx({
      srcWidth: 1000,
      srcHeight: 1000,
      corners,
      targetWidthCm: 100,
      targetHeightCm: 40,
    });
    assert.equal(explicit.dstWidth, 800);
    assert.equal(explicit.dstHeight, 320);

    const autoAspect = estimateWarpedDimensionsPx({
      srcWidth: 1000,
      srcHeight: 500,
      corners,
    });
    assert.equal(autoAspect.dstWidth, 800);
    assert.equal(autoAspect.dstHeight, 200);
  });

  it("warps RGBA image pixels from interior quad to full destination rectangle", () => {
    const srcW = 20;
    const srcH = 20;
    const srcData = new Uint8ClampedArray(srcW * srcH * 4);
    for (let y = 0; y < srcH; y++) {
      for (let x = 0; x < srcW; x++) {
        const i = (y * srcW + x) * 4;
        const inside = x >= 4 && x <= 15 && y >= 4 && y <= 15;
        srcData[i] = inside ? 200 : 10;
        srcData[i + 1] = inside ? 100 : 10;
        srcData[i + 2] = inside ? 50 : 10;
        srcData[i + 3] = 255;
      }
    }
    const corners: FourCornersNormalized = [
      { x: 5 / (srcW - 1), y: 5 / (srcH - 1) },
      { x: 14 / (srcW - 1), y: 5 / (srcH - 1) },
      { x: 14 / (srcW - 1), y: 14 / (srcH - 1) },
      { x: 5 / (srcW - 1), y: 14 / (srcH - 1) },
    ];
    const warped = warpImageDataPerspective({
      srcData,
      srcWidth: srcW,
      srcHeight: srcH,
      dstWidth: 10,
      dstHeight: 10,
      corners,
    });
    // Center pixel in warped output should match the interior color
    const midIdx = (5 * 10 + 5) * 4;
    assert.equal(warped[midIdx], 200);
    assert.equal(warped[midIdx + 1], 100);
    assert.equal(warped[midIdx + 2], 50);
    assert.equal(warped[midIdx + 3], 255);
  });
});

describe("Shelf Spine Dividers monotonic & closed-only logic", () => {
  it("orders standing books by seen_order and excludes missing and lying_top", () => {
    const ordered = getOrderedStandingBooksForSpines(
      [
        { rowKey: "miss", barcode: "M", title: "Missing", placementOrientation: "standing", auditStatusChoice: "missing", seenOrder: 1 },
        { rowKey: "b2", barcode: "B2", title: "Book 2", placementOrientation: "standing", auditStatusChoice: "standing", seenOrder: 2 },
        { rowKey: "lie", barcode: "L", title: "Lying", placementOrientation: "lying_top", auditStatusChoice: "lying_top", seenOrder: 3 },
        { rowKey: "b1", barcode: "B1", title: "Book 1", placementOrientation: "standing", auditStatusChoice: "standing", seenOrder: 1 },
      ],
      "seen_order"
    );
    assert.deepEqual(
      ordered.map((b) => b.rowKey),
      ["b1", "b2"]
    );
  });

  it("calculates ONLY closed books 1..k when k < N-1 (never giving remainder to k+1) and closes N only on divider N-1", () => {
    const keys = ["k1", "k2", "k3", "k4"];
    // RTL: rowStart 0.90 -> rowEnd 0.10 (span 0.80 = 800mm)
    const k1 = computeClosedSpineMeasurements({
      standingRowKeys: keys,
      dividersPct: [0.70],
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      totalStandingMm: 800,
    });
    assert.deepEqual(
      k1.map((m) => [m.rowKey, m.widthMm]),
      [["k1", 200]]
    );

    const k2 = computeClosedSpineMeasurements({
      standingRowKeys: keys,
      dividersPct: [0.70, 0.50],
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      totalStandingMm: 800,
    });
    assert.deepEqual(
      k2.map((m) => [m.rowKey, m.widthMm]),
      [
        ["k1", 200],
        ["k2", 200],
      ]
    );

    const kFull = computeClosedSpineMeasurements({
      standingRowKeys: keys,
      dividersPct: [0.70, 0.50, 0.25],
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      totalStandingMm: 800,
    });
    assert.deepEqual(
      kFull.map((m) => [m.rowKey, m.widthMm]),
      [
        ["k1", 200],
        ["k2", 200],
        ["k3", 250],
        ["k4", 150],
      ]
    );

    // Verify LTR direction too (0.10 -> 0.90)
    const ltrPartial = computeClosedSpineMeasurements({
      standingRowKeys: keys,
      dividersPct: [0.30],
      rowStartPct: 0.10,
      rowEndPct: 0.90,
      totalStandingMm: 800,
    });
    assert.deepEqual(
      ltrPartial.map((m) => [m.rowKey, m.widthMm]),
      [["k1", 200]]
    );
  });

  it("blocks backward clicks, out-of-zone clicks, 0mm compression, and excess dividers in RTL & LTR", () => {
    // RTL
    const zoneRtl = getActiveDividerPlacementZone({
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      direction: "rtl",
      dividersPct: [0.70],
    });
    assert.equal(zoneRtl.valid, true);
    assert.equal(zoneRtl.maxPct, 0.698);

    const backward = tryAppendSpineDividerClick({
      clickXPct: 0.75, // behind previous divider 0.70 in RTL
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      direction: "rtl",
      dividersPct: [0.70],
      maxDividers: 3,
    });
    assert.deepEqual(backward, { ok: false, reason: "out_of_zone" });

    const zeroMm = tryAppendSpineDividerClick({
      clickXPct: 0.6995, // < MIN_SPINE_DIVIDER_GAP_PCT from 0.70
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      direction: "rtl",
      dividersPct: [0.70],
      maxDividers: 3,
    });
    assert.deepEqual(zeroMm, { ok: false, reason: "out_of_zone" });

    const pastEnd = tryAppendSpineDividerClick({
      clickXPct: 0.08,
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      direction: "rtl",
      dividersPct: [0.70],
      maxDividers: 3,
    });
    assert.deepEqual(pastEnd, { ok: false, reason: "out_of_zone" });

    const validNext = tryAppendSpineDividerClick({
      clickXPct: 0.50,
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      direction: "rtl",
      dividersPct: [0.70],
      maxDividers: 3,
    });
    assert.deepEqual(validNext, { ok: true, nextDividersPct: [0.70, 0.50] });

    const complete = tryAppendSpineDividerClick({
      clickXPct: 0.20,
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      direction: "rtl",
      dividersPct: [0.70, 0.50, 0.30],
      maxDividers: 3,
    });
    assert.deepEqual(complete, { ok: false, reason: "complete" });

    // LTR backward click check
    const ltrBack = tryAppendSpineDividerClick({
      clickXPct: 0.25,
      rowStartPct: 0.10,
      rowEndPct: 0.90,
      direction: "ltr",
      dividersPct: [0.30],
      maxDividers: 3,
    });
    assert.deepEqual(ltrBack, { ok: false, reason: "out_of_zone" });
  });

  it("clamps dragged dividers monotonically between neighbors and prevents row bounds from crossing dividers", () => {
    // Dragging divider 1 past divider 0 (0.70) or divider 2 (0.30) in RTL
    const clampedHigh = clampDraggedSpineDivider({
      dividerIndex: 1,
      targetXPct: 0.85,
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      direction: "rtl",
      dividersPct: [0.70, 0.50, 0.30],
    });
    assert.equal(clampedHigh[1], 0.698);

    const clampedLow = clampDraggedSpineDivider({
      dividerIndex: 1,
      targetXPct: 0.15,
      rowStartPct: 0.90,
      rowEndPct: 0.10,
      direction: "rtl",
      dividersPct: [0.70, 0.50, 0.30],
    });
    assert.equal(clampedLow[1], 0.302);

    // Row boundaries cannot cross first/last dividers
    assert.equal(
      clampRowBoundaryAgainstDividers({
        which: "rowStart",
        targetXPct: 0.50,
        rowStartPct: 0.90,
        rowEndPct: 0.10,
        direction: "rtl",
        dividersPct: [0.70, 0.50],
      }),
      0.702
    );
    assert.equal(
      clampRowBoundaryAgainstDividers({
        which: "rowEnd",
        targetXPct: 0.60,
        rowStartPct: 0.90,
        rowEndPct: 0.10,
        direction: "rtl",
        dividersPct: [0.70, 0.50],
      }),
      0.498
    );

    // Normalization preserves monotonic order and drops out-of-range AI guesses
    assert.deepEqual(
      normalizeSpineDividersForBounds({
        rawDividersPct: [0.95, 0.50, 0.70, 0.30, 0.05],
        rowStartPct: 0.90,
        rowEndPct: 0.10,
        direction: "rtl",
        maxDividers: 3,
      }),
      [0.7, 0.5, 0.3]
    );
  });

  it("enforces manual thickness protection unless explicitly unlocked", () => {
    assert.equal(isManualThicknessProtected({ thicknessSource: "manual" }), true);
    assert.equal(isManualThicknessProtected({ thicknessSource: "photo", existingWasManual: true }), true);
    assert.equal(
      isManualThicknessProtected({ thicknessSource: "manual", existingWasManual: true, forceOverwriteManual: true }),
      false
    );
    assert.equal(isManualThicknessProtected({ thicknessSource: "photo", existingWasManual: false }), false);
  });
});
