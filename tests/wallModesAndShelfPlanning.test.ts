import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import { issueAdminToken, revokeAdminToken } from "../server/auth/adminAuth.ts";
import { registerCabinetRoutes } from "../server/routes/cabinets.ts";
import { registerCabinetShelvesRoutes } from "../server/routes/cabinetShelves.ts";
import { registerLabelsAndAdminRoutes } from "../server/routes/labelsAndAdmin.ts";
import { registerShelfAuditRoutes } from "../server/routes/shelfAudits.ts";
import { FIRESTORE_RULES_TEMPLATE } from "../server/sync/firebaseSync.ts";
import { fallbackT } from "../shared/strings/engine.ts";
import {
  computeCabinetCapacityMetrics,
  computeSharedWallOverlapBetweenEdgesCm,
  getCabinetWallSidesGeometry,
  getEffectiveShelfWidthCm,
  getSharedWallPairOverlapDirections,
  parseSideWallMode,
} from "../shared/torah/cabinetCapacity.ts";
import {
  analyzeCabinetPairOverlap,
  applyMagneticSnap,
  collectSharedOverlapSeams,
  computeSelectedMeasurements,
  getCabBounds,
  getRoomBounds,
  resolveNonOverlappingMove,
} from "../client/src/components/map/mapGeometryUtils.ts";
import type { CabinetRow } from "../client/src/types.ts";
import {
  buildCabinetShelfSyncId,
  buildResetShelfPayload,
  buildUnifiedShelfWritePayload,
  computeStandingCmFromFreeCm,
  extractShelfQuickFormValues,
} from "../shared/torah/shelfModel.ts";
import {
  computeLibraryPlanningSummary,
  computeNewLibraryOrderEstimate,
  resolveShelfEffectiveTruth,
} from "../shared/torah/libraryPlanning.ts";
import { resolveEntitySyncPlan } from "../shared/torah/mobileSyncStrategy.ts";

describe("Cabinet side walls and rotated orientation geometry", () => {
  it("computes net internal shelf width with full, shared, and none side walls + dividers", () => {
    // Default full/full: 120 - 2*2 = 116
    const fullBoth = computeCabinetCapacityMetrics(
      { width_cm: 120, wall_thickness_cm: 2, shelves_count: 5 },
      {}
    );
    assert.equal(fullBoth.leftWallMode, "full");
    assert.equal(fullBoth.rightWallMode, "full");
    assert.equal(fullBoth.usableWidthCm, 116);

    // Full + shared (full outer measurement includes shared partition): 120 - 2*2 = 116
    const fullShared = computeCabinetCapacityMetrics(
      { width_cm: 120, wall_thickness_cm: 2, left_wall_mode: "full", right_wall_mode: "shared" },
      {}
    );
    assert.equal(fullShared.usableWidthCm, 116);

    // Shared + shared with 1 divider: 120 - (2 + 1) * 2 = 114
    const sharedBothDiv = computeCabinetCapacityMetrics(
      {
        width_cm: 120,
        wall_thickness_cm: 2,
        internal_dividers: 1,
        left_wall_mode: "shared",
        right_wall_mode: "shared",
      },
      {}
    );
    assert.equal(sharedBothDiv.usableWidthCm, 114);

    // Real field measurement: 60.9 cm cabinet with 1.78 cm wall thickness -> 60.9 - 1.78 - 1.78 = 57.34 cm
    const fieldMeasured = computeCabinetCapacityMetrics(
      {
        width_cm: 60.9,
        wall_thickness_cm: 1.78,
        left_wall_mode: "shared",
        right_wall_mode: "shared",
      },
      {}
    );
    assert.equal(fieldMeasured.effectiveWallCm, 1.78);
    assert.equal(fieldMeasured.usableWidthCm, 57.34);

    // None + none: 120 - 0 = 120
    const noneBoth = computeCabinetCapacityMetrics(
      { width_cm: 120, wall_thickness_cm: 2, left_wall_mode: "none", right_wall_mode: "none" },
      {}
    );
    assert.equal(noneBoth.usableWidthCm, 120);
    assert.equal(parseSideWallMode("invalid"), "full");
  });

  it("maps front/left/right world edges consistently across 0/90/180/270 rotations", () => {
    assert.deepEqual(getCabinetWallSidesGeometry(0), {
      front: "bottom",
      back: "top",
      left: "left",
      right: "right",
    });
    assert.deepEqual(getCabinetWallSidesGeometry(90), {
      front: "left",
      back: "right",
      left: "top",
      right: "bottom",
    });
    assert.deepEqual(getCabinetWallSidesGeometry(180), {
      front: "top",
      back: "bottom",
      left: "right",
      right: "left",
    });
    assert.deepEqual(getCabinetWallSidesGeometry(270), {
      front: "right",
      back: "left",
      left: "bottom",
      right: "top",
    });
  });

  it("uses side-wall adjusted width in getEffectiveShelfWidthCm fallback", () => {
    const eff = getEffectiveShelfWidthCm({
      width_cm: 100,
      wall_thickness_cm: 2,
      left_wall_mode: "none",
      right_wall_mode: "shared",
      shelf_widths_json: "{}",
    }, 1, {});
    // 100 - 1.0*2 = 98
    assert.deepEqual(eff, { widthCm: 98, isMeasured: false });
  });

  it("computes 2D map shared-wall overlap across combinations and cabinet rotations", () => {
    const makeMapCab = (partial: Partial<CabinetRow> & { id: number; code: string }): CabinetRow => ({
      main_subject: "",
      shelves_count: 5,
      x: 50,
      y: 100,
      width: 60.9,
      height: 35,
      width_cm: 60.9,
      depth_cm: 35,
      wall_thickness_cm: 1.78,
      rotation: 0,
      ...partial,
    });
    const room = getRoomBounds(800, 600);
    const ctx = { pxPerCm: 1 };

    // 1) shared + shared: 1.78 cm overlap -> two 60.9 cm cabinets occupy ~120.02 cm
    const leftShared = makeMapCab({ id: 1, code: "א-1", x: 50, y: 100, left_wall_mode: "full", right_wall_mode: "shared" });
    const rightSharedNear = makeMapCab({ id: 2, code: "א-2", x: 113, y: 100, left_wall_mode: "shared", right_wall_mode: "full" });
    const dirsSS = getSharedWallPairOverlapDirections(rightSharedNear, leftShared, 1);
    assert.equal(dirsSS.rightOfOtherCm, 1.78);
    const snappedSS = applyMagneticSnap(rightSharedNear, [leftShared], room, ctx);
    assert.ok(Math.abs(snappedSS.x - (50 + 60.9 - 1.78)) < 0.15);
    const placedRight = { ...rightSharedNear, x: snappedSS.x, y: snappedSS.y };
    const resolvedSS = resolveNonOverlappingMove(placedRight, rightSharedNear, [leftShared], room, ctx);
    assert.ok(Math.abs(resolvedSS.x - snappedSS.x) < 0.01);
    const pairSS = analyzeCabinetPairOverlap(leftShared, placedRight, ctx);
    assert.equal(pairSS.isAllowedSharedOverlap, true);
    assert.equal(pairSS.excessArea, 0);
    const totalSpanCm = getCabBounds(placedRight).right - getCabBounds(leftShared).left;
    assert.ok(totalSpanCm > 119.9 && totalSpanCm < 120.2);
    const seams = collectSharedOverlapSeams([leftShared, placedRight], ctx);
    assert.equal(seams.length, 1);
    const meas = computeSelectedMeasurements(placedRight, [leftShared], room, ctx);
    assert.equal(meas.neighborLeft?.cabinetId, 1);
    assert.equal(meas.neighborLeft?.gapPx, 0);

    // 2) shared + full -> overlaps by min(wallThicknessA, wallThicknessB)
    const rightFull = makeMapCab({ id: 3, code: "א-3", x: 112, y: 100, wall_thickness_cm: 2, left_wall_mode: "full", right_wall_mode: "full" });
    assert.equal(computeSharedWallOverlapBetweenEdgesCm(leftShared, "right", rightFull, "left"), 1.78);

    // 3) full + full -> 0 overlap allowed
    const leftFull = makeMapCab({ id: 4, code: "א-4", x: 50, y: 100, left_wall_mode: "full", right_wall_mode: "full" });
    assert.equal(computeSharedWallOverlapBetweenEdgesCm(leftFull, "right", rightFull, "left"), 0);
    const pushedFF = resolveNonOverlappingMove({ ...rightFull, x: 109.1 }, { ...rightFull, x: 120 }, [leftFull], room, ctx);
    assert.equal(analyzeCabinetPairOverlap(leftFull, { ...rightFull, x: pushedFF.x }, ctx).excessArea, 0);
    assert.ok(pushedFF.x >= 50 + 60.9 - 0.1);

    // 4) shared + none -> 0 overlap allowed
    const rightNone = makeMapCab({ id: 5, code: "א-5", x: 112, y: 100, left_wall_mode: "none", right_wall_mode: "full" });
    assert.equal(computeSharedWallOverlapBetweenEdgesCm(leftShared, "right", rightNone, "left"), 0);

    // 5) Rotated 90 deg cabinets stacked vertically (right wall at 90° is bottom edge, left wall at 90° is top edge)
    const topRot90 = makeMapCab({ id: 6, code: "ב-1", x: 200, y: 120, rotation: 90, left_wall_mode: "full", right_wall_mode: "shared" });
    const botRot90 = makeMapCab({ id: 7, code: "ב-2", x: 200, y: 183, rotation: 90, left_wall_mode: "shared", right_wall_mode: "full" });
    const dirsRot90 = getSharedWallPairOverlapDirections(botRot90, topRot90, 1);
    assert.equal(dirsRot90.belowOtherCm, 1.78);
    assert.equal(dirsRot90.rightOfOtherCm, 0); // front/back edges do not share side walls
    const snappedRot90 = applyMagneticSnap(botRot90, [topRot90], room, ctx);
    const expectedBotTopY = getCabBounds(topRot90).bottom - 1.78;
    assert.ok(Math.abs(getCabBounds({ ...botRot90, y: snappedRot90.y }).top - expectedBotTopY) < 0.15);

    // 6) Rotated 180 deg neighbor (right_wall_mode maps to world left edge)
    const rightRot180 = makeMapCab({ id: 8, code: "ג-1", x: 112, y: 100, rotation: 180, left_wall_mode: "none", right_wall_mode: "shared" });
    assert.equal(computeSharedWallOverlapBetweenEdgesCm(leftShared, "right", rightRot180, "left"), 1.78);
  });
});

describe("Unified shelf entity calculations & mobile quick-form hydration", () => {
  it("computes standing span from free space, full shelf = 0, and overflow roof = 0", () => {
    assert.equal(computeStandingCmFromFreeCm(117, 17), 100);
    assert.equal(computeStandingCmFromFreeCm(117, 0), 117);
    assert.equal(computeStandingCmFromFreeCm(117, 150), 0);

    const std = buildUnifiedShelfWritePayload({
      cabinetSyncId: "cab-1",
      shelfNumber: 2,
      shelfType: "standard",
      widthCm: 117,
      freeCm: 0,
      lyingCm: 8.5,
      updatedAt: "2026-12-07T00:00:00.000Z",
    });
    assert.equal(std.sync_id, "cab-1__s2");
    assert.equal(std.standing_cm, 117);
    assert.equal(std.lying_cm, 8.5);
    assert.ok(std.measured_at);

    const roof = buildUnifiedShelfWritePayload({
      cabinetSyncId: "cab-1",
      shelfNumber: 6,
      shelfType: "overflow",
      widthCm: 117,
      directStandingCm: 0,
      lyingCm: 4,
      updatedAt: "2026-12-07T00:00:00.000Z",
    });
    assert.equal(roof.shelf_type, "overflow");
    assert.equal(roof.standing_cm, 0);
    assert.equal(roof.lying_cm, 4);
    assert.ok(roof.measured_at);
  });

  it("prefills saved free/lying fields when shelf was previously measured and resets cleanly", () => {
    const measuredDoc = buildUnifiedShelfWritePayload({
      cabinetSyncId: "cab-1",
      shelfNumber: 3,
      shelfType: "standard",
      widthCm: 110,
      freeCm: 14.5,
      lyingCm: 6,
      measuredAt: "2026-12-07T01:00:00.000Z",
      updatedAt: "2026-12-07T01:00:00.000Z",
    });
    const form = extractShelfQuickFormValues(measuredDoc, 116);
    assert.equal(form.isMeasured, true);
    assert.equal(form.widthCmText, "110");
    assert.equal(form.freeCmText, "14.5");
    assert.equal(form.lyingCmText, "6");

    const resetDoc = buildResetShelfPayload({
      cabinetSyncId: "cab-1",
      shelfNumber: 3,
      widthCm: 110,
      shelfType: "standard",
      updatedAt: "2026-12-07T02:00:00.000Z",
    });
    assert.equal(resetDoc.measured_at, null);
    assert.equal(resetDoc.standing_cm, 0);
    assert.equal(resetDoc.lying_cm, 0);
    const resetForm = extractShelfQuickFormValues(resetDoc, 116);
    assert.equal(resetForm.isMeasured, false);
    assert.equal(resetForm.freeCmText, "");

    const unmeasuredRoof = extractShelfQuickFormValues(null, 116, { isRoofSlot: true });
    assert.equal(unmeasuredRoof.shelfType, "overflow");
  });
});

describe("Library planning truth hierarchy and order calculator", () => {
  it("uses measured physical truth over catalog estimate and excludes overflow from standard free reserve", () => {
    const measuredStd = resolveShelfEffectiveTruth({
      shelfNumber: 1,
      shelfType: "standard",
      widthCm: 100,
      standingCm: 82,
      lyingCm: 5,
      measuredAt: "2026-12-07T01:00:00.000Z",
      catalogEstimatedStandingCm: 40,
      catalogEstimatedLyingCm: 0,
    });
    assert.equal(measuredStd.isMeasured, true);
    assert.equal(measuredStd.effectiveOccupiedCm, 87);
    assert.equal(measuredStd.freeCm, 18);

    const measuredRoof = resolveShelfEffectiveTruth({
      shelfNumber: 6,
      shelfType: "overflow",
      widthCm: 100,
      standingCm: 65,
      lyingCm: 0,
      measuredAt: "2026-12-07T01:00:00.000Z",
      catalogEstimatedStandingCm: 0,
      catalogEstimatedLyingCm: 0,
    });
    assert.equal(measuredRoof.effectiveOccupiedCm, 65);
    assert.equal(measuredRoof.freeCm, 0);

    const unmeasuredStd = resolveShelfEffectiveTruth({
      shelfNumber: 2,
      shelfType: "standard",
      widthCm: 100,
      standingCm: 0,
      lyingCm: 0,
      measuredAt: null,
      catalogEstimatedStandingCm: 55,
      catalogEstimatedLyingCm: 10,
    });
    assert.equal(unmeasuredStd.isMeasured, false);
    assert.equal(unmeasuredStd.effectiveOccupiedCm, 65);
    assert.equal(unmeasuredStd.freeCm, 45);

    const summary = computeLibraryPlanningSummary(
      [
        { shelfNumber: 1, shelfType: "standard", widthCm: 100, standingCm: 82, lyingCm: 5, measuredAt: "2026-12-07T01:00:00.000Z", catalogEstimatedStandingCm: 40, catalogEstimatedLyingCm: 0 },
        { shelfNumber: 6, shelfType: "overflow", widthCm: 100, standingCm: 65, lyingCm: 0, measuredAt: "2026-12-07T01:00:00.000Z", catalogEstimatedStandingCm: 0, catalogEstimatedLyingCm: 0 },
        { shelfNumber: 2, shelfType: "standard", widthCm: 100, standingCm: 0, lyingCm: 0, measuredAt: null, catalogEstimatedStandingCm: 55, catalogEstimatedLyingCm: 10 },
      ],
      { unassignedBooksCm: 20 }
    );
    assert.equal(summary.measuredOccupiedCm, 152);
    assert.equal(summary.estimatedUnmeasuredOccupiedCm, 85);
    assert.equal(summary.totalOccupiedCm, 237);
    assert.equal(summary.overflowOccupiedCm, 65);
    assert.equal(summary.standardFreeCm, 63);
    assert.equal(summary.measuredStandardFreeCm, 18);

    const order = computeNewLibraryOrderEstimate({
      totalOccupiedCm: 800,
      reservePercent: 25,
      targetShelfWidthCm: 80,
    });
    assert.equal(order.requiredMetersWithReserve, 10);
    assert.equal(order.shelvesToOrder, 13);
  });

  it("includes cabinet_shelf in mobile delta/reconcile strategy", () => {
    const planFull = resolveEntitySyncPlan("cabinet_shelf", {
      cursors: {},
      lastSyncAt: null,
      hasCachedCabinetShelves: false,
    });
    assert.equal(planFull.fullScan, true);

    const planDelta = resolveEntitySyncPlan(
      "cabinet_shelf",
      {
        cursors: { cabinet_shelf: "2026-12-07T00:00:00.000Z" },
        lastSyncAt: "2026-12-07T00:00:00.000Z",
        lastSmallReconcileAt: "2026-12-07T00:00:00.000Z",
        hasCachedCabinetShelves: true,
      },
      { nowMs: Date.parse("2026-12-07T01:00:00.000Z") }
    );
    assert.equal(planDelta.fullScan, false);
    assert.equal(planDelta.cursor, "2026-12-07T00:00:00.000Z");
  });
});

describe("End-to-end DB, Express routes, Firestore rules & sync outbox", () => {
  let tmpDir = "";
  let db: DbClient;
  let server: ReturnType<express.Express["listen"]>;
  let baseUrl = "";
  let adminToken = "";
  let cabId = 0;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-shelves-test-"));
    db = await openDatabase(path.join(tmpDir, "test.db"));
    initSchemaAndSeed(db);
    adminToken = issueAdminToken();

    const app = express();
    app.use(express.json({ limit: "5mb" }));
    registerCabinetRoutes(app, db, fallbackT);
    registerCabinetShelvesRoutes(app, db, () => {});
    registerLabelsAndAdminRoutes(app, db, tmpDir, fallbackT);
    registerShelfAuditRoutes(app, db, tmpDir, () => {});

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    revokeAdminToken(adminToken);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("checks firestore.rules and FIRESTORE_RULES_TEMPLATE include cabinet_shelves", () => {
    const repoRules = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
    for (const src of [repoRules, FIRESTORE_RULES_TEMPLATE]) {
      assert.match(src, /match \/cabinet_shelves\/\{syncId\}/);
      assert.match(src, /allow create, update: if isSignedIn\(\) && isValidSyncDoc\(\);/);
    }
  });

  it("persists side wall modes, shelf measure/reset, audit calibration, and shelving planning report", async () => {
    const authHeaders = {
      "Content-Type": "application/json",
      "X-Admin-Token": adminToken,
    };

    const createRes = await fetch(`${baseUrl}/api/cabinets`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        code: "T-1",
        main_subject: "בדיקה",
        shelves_count: 5,
        width_cm: 120,
        wall_thickness_cm: 2,
        left_wall_mode: "shared",
        right_wall_mode: "none",
      }),
    });
    assert.equal(createRes.status, 201);
    const cab = await createRes.json();
    cabId = cab.id;
    assert.equal(cab.left_wall_mode, "shared");
    assert.equal(cab.right_wall_mode, "none");

    // Effective width = 120 - 1.0*2 = 118
    const mRes = await fetch(`${baseUrl}/api/cabinets/${cabId}/shelves/1/measure`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ shelfType: "standard", freeCm: 18, lyingCm: 6 }),
    });
    assert.equal(mRes.status, 200);
    const mData = await mRes.json();
    assert.equal(mData.shelf.width_cm, 118);
    assert.equal(mData.shelf.standing_cm, 100);
    assert.equal(mData.shelf.lying_cm, 6);
    assert.ok(mData.shelf.measured_at);
    assert.equal(mData.shelf.sync_id, buildCabinetShelfSyncId(cab.sync_id, 1));

    // Add roof overflow shelf with 0 standing cm (already measured continuously)
    const roofRes = await fetch(`${baseUrl}/api/cabinets/${cabId}/shelves/6/measure`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ shelfType: "overflow", widthCm: 118, standingCm: 0, lyingCm: 4 }),
    });
    assert.equal(roofRes.status, 200);
    const roofData = await roofRes.json();
    assert.equal(roofData.shelf.shelf_type, "overflow");
    assert.equal(roofData.shelf.standing_cm, 0);

    // Report check
    const repRes = await fetch(`${baseUrl}/api/reports/shelving`, { headers: authHeaders });
    assert.equal(repRes.status, 200);
    const rep = await repRes.json();
    const t1 = rep.cabinets.find((c: any) => c.id === cabId);
    assert.ok(t1);
    assert.equal(t1.usableWidthCm, 118);
    const s1 = t1.shelves.find((s: any) => s.shelfNumber === 1);
    assert.equal(s1.isMeasured, true);
    assert.equal(s1.occupiedCm, 106);
    assert.equal(s1.freeCm, 18);

    // Outbox verification
    const outboxRow = db.get<{ entity_type: string; sync_id: string }>(
      "SELECT entity_type, sync_id FROM sync_outbox WHERE entity_type = 'cabinet_shelf' AND sync_id = ? ORDER BY id DESC LIMIT 1",
      mData.shelf.sync_id
    );
    assert.ok(outboxRow);

    // Reset shelf 1
    const resetRes = await fetch(`${baseUrl}/api/cabinets/${cabId}/shelves/1/reset`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(resetRes.status, 200);
    const resetData = await resetRes.json();
    assert.equal(resetData.shelf.measured_at, null);
    assert.equal(resetData.shelf.standing_cm, 0);
    assert.equal(resetData.shelf.lying_cm, 0);

    // Audit calibration populates cabinet_shelves
    const now = new Date().toISOString();
    const auditIns = db.run(
      "INSERT INTO shelf_audits (cabinet_id, cabinet_code, shelf_number, reported_width_cm, image_path, audit_items_json, caliper_anchors_json, calibration_json, status, created_at, updated_at) VALUES (?, ?, 2, 119, '', '[]', '[]', '{}', 'pending', ?, ?)",
      cabId,
      "T-1",
      now,
      now
    );
    const calRes = await fetch(`${baseUrl}/api/shelf-audits/${auditIns.lastInsertRowid}/calibrate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        approvedWidthCm: 118.5,
        standingCm: 84,
        lyingCm: 5,
        updates: [],
        calibration: { imageRotation: 0 },
      }),
    });
    assert.equal(calRes.status, 200);
    const calShelf = db.get<Record<string, any>>(
      "SELECT * FROM cabinet_shelves WHERE cabinet_id = ? AND shelf_number = 2",
      cabId
    );
    assert.ok(calShelf);
    assert.equal(calShelf.width_cm, 118.5);
    assert.equal(calShelf.standing_cm, 84);
    assert.equal(calShelf.lying_cm, 5);
    assert.ok(calShelf.measured_at);
  });
});
