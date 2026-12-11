import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import { runStartupMigrations } from "../server/db/startupMigrations.ts";
import { issueAdminToken, revokeAdminToken } from "../server/auth/adminAuth.ts";
import { registerBookRoutes } from "../server/routes/books.ts";
import { registerCabinetRoutes } from "../server/routes/cabinets.ts";
import { registerCabinetShelvesRoutes } from "../server/routes/cabinetShelves.ts";
import { registerCatalogAiRoutes } from "../server/routes/catalogAi.ts";
import { registerCirculationRoutes } from "../server/routes/circulation.ts";
import { registerLabelsAndAdminRoutes } from "../server/routes/labelsAndAdmin.ts";
import { registerShelfAuditRoutes } from "../server/routes/shelfAudits.ts";
import { fallbackT } from "../shared/strings/engine.ts";
import {
  buildMarkShelfFullMeasureParams,
  buildMarkShelfFullWritePayload,
} from "../shared/torah/shelfModel.ts";
import {
  applyInitialRelayShelfMeasuredMeta,
  areIsoTimestampsEqual,
  computeStaleShelfStatuses,
  isBookAddedAfterShelfMeasurement,
  parseIsoTimestampMs,
  preserveRelayShelfMeasuredMeta,
  resolveNextLocationUpdatedAt,
  resolveRelaySessionMeasuredTarget,
} from "../shared/torah/measuredShelfStale.ts";

describe("Measured shelf stale detection — numeric Date.parse & helpers", () => {
  it("compares ISO timestamps numerically (.000Z vs Z, offsets, and rejects invalid values)", () => {
    assert.equal(parseIsoTimestampMs("2026-12-10T10:00:00Z"), parseIsoTimestampMs("2026-12-10T10:00:00.000Z"));
    assert.equal(areIsoTimestampsEqual("2026-12-10T10:00:00Z", "2026-12-10T10:00:00.000Z"), true);
    assert.equal(areIsoTimestampsEqual("2026-12-10T12:00:00+02:00", "2026-12-10T10:00:00.000Z"), true);
    assert.equal(parseIsoTimestampMs(""), null);
    assert.equal(parseIsoTimestampMs(null), null);
    assert.equal(parseIsoTimestampMs("not-a-timestamp"), null);
    assert.equal(areIsoTimestampsEqual("bad-date", "bad-date"), false);

    // Equal timestamps (even in different string formats) must NOT trigger stale alert
    assert.equal(isBookAddedAfterShelfMeasurement("2026-12-10T10:00:00.000Z", "2026-12-10T10:00:00Z"), false);
    assert.equal(isBookAddedAfterShelfMeasurement("2026-12-10T09:59:59Z", "2026-12-10T10:00:00.000Z"), false);
    assert.equal(isBookAddedAfterShelfMeasurement("invalid", "2026-12-10T10:00:00.000Z"), false);
    assert.equal(isBookAddedAfterShelfMeasurement("2026-12-10T10:00:01Z", null), false);
    assert.equal(isBookAddedAfterShelfMeasurement("2026-12-10T10:00:01Z", "2026-12-10T10:00:00.999Z"), true);
  });

  it("computes stale shelf counts while ignoring soft-deleted books and unmeasured shelves", () => {
    const res = computeStaleShelfStatuses(
      [
        {
          cabinetRef: 1,
          shelfNumber: 1,
          measuredAt: "2026-12-10T10:00:00Z",
          shelfType: "standard",
          widthCm: 100,
          standingCm: 75,
          lyingCm: 8,
        },
        {
          cabinetRef: 1,
          shelfNumber: 2,
          measuredAt: null,
          shelfType: "standard",
          widthCm: 100,
          standingCm: 0,
          lyingCm: 0,
        },
      ],
      [
        // Equal timestamp formatted differently -> NOT stale
        { cabinetRef: 1, shelfNumber: 1, location_updated_at: "2026-12-10T10:00:00.000Z" },
        // Soft-deleted book after measurement -> ignored
        { cabinetRef: 1, shelfNumber: 1, location_updated_at: "2026-12-10T12:00:00.000Z", deleted_at: "2026-12-10T13:00:00.000Z" },
        // Added after measurement -> stale!
        { cabinetRef: 1, shelfNumber: 1, location_updated_at: "2026-12-10T10:05:00.000Z" },
        { cabinetRef: 1, shelfNumber: 1, location_updated_at: "2026-12-10T10:06:00.000Z" },
        // Book on unmeasured shelf -> NOT stale
        { cabinetRef: 1, shelfNumber: 2, location_updated_at: "2026-12-10T10:06:00.000Z" },
      ]
    );

    assert.equal(res.staleShelvesCount, 1);
    assert.equal(res.staleAddedBooksCount, 2);
    const s1 = res.byKey.get("1:1");
    assert.ok(s1);
    assert.equal(s1.needsRemeasure, true);
    assert.equal(s1.addedBooksCount, 2);
    assert.equal(s1.freeCm, 25);
    const s2 = res.byKey.get("1:2");
    assert.ok(s2);
    assert.equal(s2.isMeasured, false);
    assert.equal(s2.needsRemeasure, false);
  });

  it("preserves existing lying_cm when building mark-full payloads", () => {
    const params = buildMarkShelfFullMeasureParams({
      cabinetSyncId: "cab-sync-1",
      cabinetId: 7,
      cabinetCode: "א-1",
      shelfNumber: 3,
      widthCm: 92.5,
      lyingCm: 14.5,
      updatedAt: "2026-12-10T11:00:00.000Z",
    });
    assert.equal(params.freeCm, 0);
    assert.equal(params.lyingCm, 14.5);

    const payload = buildMarkShelfFullWritePayload({
      cabinetSyncId: "cab-sync-1",
      cabinetId: 7,
      cabinetCode: "א-1",
      shelfNumber: 3,
      widthCm: 92.5,
      lyingCm: 14.5,
      updatedAt: "2026-12-10T11:00:00.000Z",
    });
    assert.equal(payload.shelf_type, "standard");
    assert.equal(payload.width_cm, 92.5);
    assert.equal(payload.standing_cm, 92.5);
    assert.equal(payload.lying_cm, 14.5);
    assert.equal(payload.measured_at, "2026-12-10T11:00:00.000Z");
  });

  it("handles 3-step session protection vs skip or shelf change in resolveNextLocationUpdatedAt", () => {
    const measuredAt = "2026-12-10T10:00:00Z";
    const nowIso = "2026-12-10T10:15:00.000Z";

    // Matching 3-step session target -> pins location_updated_at to measuredAt
    const sameShelf = resolveNextLocationUpdatedAt({
      isNew: true,
      nextCabinetId: 4,
      nextShelfNumber: 2,
      nowIso,
      sessionMeasuredTarget: { cabinetId: 4, cabinetSyncId: "cab-4", shelfNumber: 2, measuredAt },
    });
    assert.equal(sameShelf, "2026-12-10T10:00:00.000Z");
    assert.equal(isBookAddedAfterShelfMeasurement(sameShelf, measuredAt), false);

    // Different shelf chosen on step 3/review -> uses nowIso (> measuredAt)
    const differentShelf = resolveNextLocationUpdatedAt({
      isNew: true,
      nextCabinetId: 4,
      nextShelfNumber: 3,
      nowIso,
      sessionMeasuredTarget: { cabinetId: 4, cabinetSyncId: "cab-4", shelfNumber: 2, measuredAt },
    });
    assert.equal(differentShelf, nowIso);
    assert.equal(isBookAddedAfterShelfMeasurement(differentShelf, measuredAt), true);

    // Measurement skipped -> uses nowIso
    const skippedMeasure = resolveNextLocationUpdatedAt({
      isNew: true,
      nextCabinetId: 4,
      nextShelfNumber: 2,
      nowIso,
      sessionMeasuredTarget: null,
    });
    assert.equal(skippedMeasure, nowIso);

    // Metadata edit on existing book (same location) -> preserves prevLocationUpdatedAt
    const metadataOnly = resolveNextLocationUpdatedAt({
      isNew: false,
      prevCabinetId: 4,
      prevShelfNumber: 2,
      prevLocationUpdatedAt: "2026-12-09T08:00:00.000Z",
      prevCreatedAt: "2026-12-01T08:00:00.000Z",
      prevUpdatedAt: "2026-12-10T09:00:00.000Z",
      nextCabinetId: 4,
      nextShelfNumber: 2,
      nowIso,
    });
    assert.equal(metadataOnly, "2026-12-09T08:00:00.000Z");
  });
});

describe("Measured shelf stale end-to-end DB, migration & Express routes", () => {
  let tmpDir = "";
  let db: DbClient;
  let server: ReturnType<express.Express["listen"]>;
  let baseUrl = "";
  let adminToken = "";
  let cabId = 0;
  let cabSyncId = "";
  let borrowerId = 0;

  const authHeaders = () => ({
    "Content-Type": "application/json",
    "x-admin-token": adminToken,
  });

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-stale-test-"));
    db = await openDatabase(path.join(tmpDir, "test.db"));
    initSchemaAndSeed(db);
    adminToken = issueAdminToken();

    const app = express();
    app.use(express.json({ limit: "5mb" }));
    registerBookRoutes(app, db, fallbackT, () => {});
    registerCabinetRoutes(app, db, fallbackT);
    registerCabinetShelvesRoutes(app, db, () => {});
    registerCatalogAiRoutes(app, db, tmpDir, () => {});
    registerCirculationRoutes(app, db, fallbackT);
    registerLabelsAndAdminRoutes(app, db, tmpDir, fallbackT);
    registerShelfAuditRoutes(app, db, tmpDir, () => {});

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const cab = db.get<{ id: number; sync_id: string }>(
      "SELECT id, sync_id FROM cabinets WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1"
    );
    assert.ok(cab);
    cabId = cab.id;
    cabSyncId = cab.sync_id;

    const br = db.get<{ id: number }>(
      "SELECT id FROM borrowers WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1"
    );
    assert.ok(br);
    borrowerId = br.id;
  });

  after(async () => {
    revokeAdminToken(adminToken);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("backfills location_updated_at via COALESCE(NULLIF(created_at, ''), updated_at) on startup migration", async () => {
    const migDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-mig-stale-"));
    const migDb = await openDatabase(path.join(migDir, "mig.db"));
    try {
      initSchemaAndSeed(migDb);
      // Simulate pre-Plan-59 rows with empty location_updated_at and later metadata updated_at
      migDb.run(
        `INSERT INTO books (barcode, title, created_at, updated_at, location_updated_at, sync_id)
         VALUES ('MIG-1', 'ספר ישן א', '2026-12-01T10:00:00.000Z', '2026-12-10T10:00:00.000Z', '', 'mig-sync-1')`,
      );
      migDb.run(
        `INSERT INTO books (barcode, title, created_at, updated_at, location_updated_at, sync_id)
         VALUES ('MIG-2', 'ספר ישן ב', '', '2026-12-05T09:00:00.000Z', '', 'mig-sync-2')`,
      );

      runStartupMigrations(migDb, true, "1.0.67");

      const r1 = migDb.get<{ location_updated_at: string }>("SELECT location_updated_at FROM books WHERE barcode = 'MIG-1'");
      const r2 = migDb.get<{ location_updated_at: string }>("SELECT location_updated_at FROM books WHERE barcode = 'MIG-2'");
      assert.equal(r1?.location_updated_at, "2026-12-01T10:00:00.000Z");
      assert.equal(r2?.location_updated_at, "2026-12-05T09:00:00.000Z");
    } finally {
      migDb.close();
      fs.rmSync(migDir, { recursive: true, force: true });
    }
  });

  it("tracks location additions, ignores metadata/loans/labels, clears on re-measure/mark-full while preserving lying_cm", async () => {
    // 1. Measure shelf 1 with lying_cm = 12.5
    const measureRes = await fetch(`${baseUrl}/api/cabinets/${cabId}/shelves/1/measure`, {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ shelf_type: "standard", width_cm: 100, free_cm: 20, lying_cm: 12.5 }),
    });
    assert.equal(measureRes.status, 200);
    const measJson = (await measureRes.json()) as { shelf: { measured_at: string; lying_cm: number } };
    assert.equal(measJson.shelf.lying_cm, 12.5);

    await new Promise((r) => setTimeout(r, 15));

    // 2. Add a new book onto shelf 1 -> triggers stale alert
    const createRes = await fetch(`${baseUrl}/api/books`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        barcode: "STALE-B1",
        title: "שו״ת בדיקת מדף",
        cabinet_id: cabId,
        shelf_number: 1,
        thickness_mm: 30,
      }),
    });
    assert.equal(createRes.status, 201);

    const shelvesRes1 = await fetch(`${baseUrl}/api/cabinet-shelves`);
    const shelves1 = (await shelvesRes1.json()) as Array<any>;
    const rowS1 = shelves1.find((s) => s.cabinet_id === cabId && s.shelf_number === 1);
    assert.ok(rowS1);
    assert.equal(rowS1.needs_remeasure, true);
    assert.equal(rowS1.stale_additions_count, 1);

    const reportRes1 = await fetch(`${baseUrl}/api/reports/shelving`, { headers: authHeaders() });
    const report1 = (await reportRes1.json()) as any;
    assert.equal(report1.planning.staleShelvesCount >= 1, true);
    assert.equal(report1.planning.staleAddedBooksCount >= 1, true);

    await new Promise((r) => setTimeout(r, 15));

    // 3. Mark shelf 1 as full (0 free) -> clears stale alert AND preserves lying_cm = 12.5
    const markFullRes = await fetch(`${baseUrl}/api/cabinets/${cabId}/shelves/1/mark-full`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({}),
    });
    assert.equal(markFullRes.status, 200);
    const markFullJson = (await markFullRes.json()) as { shelf: { standing_cm: number; width_cm: number; lying_cm: number } };
    assert.equal(markFullJson.shelf.standing_cm, markFullJson.shelf.width_cm);
    assert.equal(markFullJson.shelf.lying_cm, 12.5);

    const shelvesRes2 = await fetch(`${baseUrl}/api/cabinet-shelves`);
    const shelves2 = (await shelvesRes2.json()) as Array<any>;
    const rowS1AfterFull = shelves2.find((s) => s.cabinet_id === cabId && s.shelf_number === 1);
    assert.equal(rowS1AfterFull.needs_remeasure, false);
    assert.equal(rowS1AfterFull.stale_additions_count, 0);

    const beforeNonLocationRow = db.get<{ location_updated_at: string }>(
      "SELECT location_updated_at FROM books WHERE barcode = 'STALE-B1'"
    );
    assert.ok(beforeNonLocationRow?.location_updated_at);

    await new Promise((r) => setTimeout(r, 15));

    // 4a. Metadata-only edit on same cabinet+shelf must NOT update location_updated_at or trigger alarm
    const editMetaRes = await fetch(`${baseUrl}/api/books/STALE-B1`, {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({
        title: "שו״ת בדיקת מדף מהדורה מתוקנת",
        author: "הרב פלוני",
        cabinet_id: cabId,
        shelf_number: 1,
      }),
    });
    assert.equal(editMetaRes.status, 200);

    // 4b. Loan checkout & return must NOT update location_updated_at or trigger alarm
    const checkoutRes = await fetch(`${baseUrl}/api/loans/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ borrower_id: borrowerId, barcodes: ["STALE-B1"] }),
    });
    assert.equal(checkoutRes.status, 201);

    const returnRes = await fetch(`${baseUrl}/api/loans/return`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ barcode: "STALE-B1" }),
    });
    assert.equal(returnRes.status, 200);

    // 4c. Label mark-printed must NOT update location_updated_at or trigger alarm
    const labelRes = await fetch(`${baseUrl}/api/labels/queue/mark-printed`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ barcodes: ["STALE-B1"] }),
    });
    assert.equal(labelRes.status, 200);

    const afterNonLocationRow = db.get<{ location_updated_at: string }>(
      "SELECT location_updated_at FROM books WHERE barcode = 'STALE-B1'"
    );
    assert.equal(afterNonLocationRow?.location_updated_at, beforeNonLocationRow.location_updated_at);

    const shelvesRes3 = await fetch(`${baseUrl}/api/cabinet-shelves`);
    const shelves3 = (await shelvesRes3.json()) as Array<any>;
    assert.equal(shelves3.find((s) => s.cabinet_id === cabId && s.shelf_number === 1).needs_remeasure, false);
  });

  it("updates location_updated_at on shelfAudits move/create (ignoring orientation-only) and clears on calibrate", async () => {
    // Measure shelf 2
    await fetch(`${baseUrl}/api/cabinets/${cabId}/shelves/2/measure`, {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ shelf_type: "standard", width_cm: 110, free_cm: 30, lying_cm: 0 }),
    });
    await new Promise((r) => setTimeout(r, 15));

    // Create a book on shelf 1 first, and another already on shelf 2 before measurement
    const preTime = new Date(Date.now() - 60_000).toISOString();
    db.run(
      `INSERT INTO books (barcode, title, cabinet_id, shelf_number, created_at, updated_at, location_updated_at, sync_id)
       VALUES ('AUDIT-STAY', 'ספר קיים במדף 2', ?, 2, ?, ?, ?, 'audit-stay-sync')`,
      cabId, preTime, preTime, preTime
    );
    db.run(
      `INSERT INTO books (barcode, title, cabinet_id, shelf_number, created_at, updated_at, location_updated_at, sync_id)
       VALUES ('AUDIT-MOVE', 'ספר שיועבר למדף 2', ?, 1, ?, ?, ?, 'audit-move-sync')`,
      cabId, preTime, preTime, preTime
    );

    const auditIns = db.run(
      `INSERT INTO shelf_audits (
         source_relay_id, cabinet_id, cabinet_code, shelf_number, reported_width_cm, approved_width_cm,
         image_path, image_rotation, audit_items_json, caliper_anchors_json, calibration_json, status, created_at, updated_at
       ) VALUES (?, ?, 'א-1', 2, 110, 110, '', 0, ?, '[]', '{}', 'pending', ?, ?)`,
      "relay-audit-test-1",
      cabId,
      JSON.stringify([
        // Orientation-only change on AUDIT-STAY (already on shelf 2) -> must NOT change location_updated_at
        { barcode: "AUDIT-STAY", title: "ספר קיים במדף 2", status_choice: "lying_top" },
        // Location move into shelf 2 -> MUST update location_updated_at
        { barcode: "AUDIT-MOVE", title: "ספר שיועבר למדף 2", added_from_mobile: true, status_choice: "standing" },
      ]),
      new Date().toISOString(),
      new Date().toISOString()
    );
    const auditId = Number(auditIns.lastInsertRowid);

    const applyRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}/apply-diff`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ applyLocationMoves: true, applyLyingTopStates: true }),
    });
    assert.equal(applyRes.status, 200);

    const stayRow = db.get<{ location_updated_at: string; placement_orientation: string }>(
      "SELECT location_updated_at, placement_orientation FROM books WHERE barcode = 'AUDIT-STAY'"
    );
    assert.equal(stayRow?.placement_orientation, "lying_top");
    assert.equal(stayRow?.location_updated_at, preTime);

    const moveRow = db.get<{ cabinet_id: number; shelf_number: number; location_updated_at: string }>(
      "SELECT cabinet_id, shelf_number, location_updated_at FROM books WHERE barcode = 'AUDIT-MOVE'"
    );
    assert.equal(moveRow?.cabinet_id, cabId);
    assert.equal(moveRow?.shelf_number, 2);
    assert.notEqual(moveRow?.location_updated_at, preTime);

    const shelvesAfterDiff = (await (await fetch(`${baseUrl}/api/cabinet-shelves`)).json()) as Array<any>;
    const rowS2Diff = shelvesAfterDiff.find((s) => s.cabinet_id === cabId && s.shelf_number === 2);
    assert.equal(rowS2Diff.needs_remeasure, true);
    assert.equal(rowS2Diff.stale_additions_count, 1);

    await new Promise((r) => setTimeout(r, 15));

    // Calibrate shelf 2 -> clears needs_remeasure
    const calRes = await fetch(`${baseUrl}/api/shelf-audits/${auditId}/calibrate`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ markCalibrated: true, standingCm: 65, lyingCm: 5, approvedWidthCm: 110 }),
    });
    assert.equal(calRes.status, 200);

    const shelvesAfterCal = (await (await fetch(`${baseUrl}/api/cabinet-shelves`)).json()) as Array<any>;
    const rowS2Cal = shelvesAfterCal.find((s) => s.cabinet_id === cabId && s.shelf_number === 2);
    assert.equal(rowS2Cal.needs_remeasure, false);
    assert.equal(rowS2Cal.stale_additions_count, 0);
  });

  it("enforces 3-step AI queue protection on matching shelf vs alerts on shelf change or skip", async () => {
    // Measure shelf 3 and shelf 4
    const m3Res = await fetch(`${baseUrl}/api/cabinets/${cabId}/shelves/3/measure`, {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ shelf_type: "standard", width_cm: 100, free_cm: 40, lying_cm: 0 }),
    });
    const m3Json = (await m3Res.json()) as { shelf: { measured_at: string } };
    const shelf3MeasuredAt = m3Json.shelf.measured_at;

    await fetch(`${baseUrl}/api/cabinets/${cabId}/shelves/4/measure`, {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ shelf_type: "standard", width_cm: 100, free_cm: 40, lying_cm: 0 }),
    });

    await new Promise((r) => setTimeout(r, 15));

    // Build queue metadata as produced by relay -> processPendingQueue
    const initialMeta: Record<string, unknown> = { title: "ספר מצולם בשלב 3" };
    applyInitialRelayShelfMeasuredMeta(initialMeta, {
      resolvedCabId: cabId,
      cabinetSyncId: cabSyncId,
      defaultShelfNumber: 3,
      rawMeasuredAt: shelf3MeasuredAt,
    });
    const reExtracted: Record<string, unknown> = { title: "ספר מצולם בשלב 3" };
    preserveRelayShelfMeasuredMeta(initialMeta, reExtracted);
    assert.ok(resolveRelaySessionMeasuredTarget(reExtracted));

    const nowQ = new Date().toISOString();
    // Case A: Approve onto matching shelf 3 -> must NOT trigger stale alert
    const q1 = db.run(
      `INSERT INTO ai_catalog_queue (image_path, extracted_json, default_cabinet_id, default_shelf_number, processing_status, approval_status, created_at)
       VALUES ('', ?, ?, 3, 'done', 'pending', ?)`,
      JSON.stringify(reExtracted), cabId, nowQ
    );
    const app1 = await fetch(`${baseUrl}/api/ai-queue/${Number(q1.lastInsertRowid)}/approve`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ title: "ספר בשלב 3 מוגן", cabinet_id: cabId, shelf_number: 3 }),
    });
    assert.equal(app1.status, 201);

    let shelves = (await (await fetch(`${baseUrl}/api/cabinet-shelves`)).json()) as Array<any>;
    assert.equal(shelves.find((s) => s.cabinet_id === cabId && s.shelf_number === 3).needs_remeasure, false);

    // Case B: Approve with shelf 3 session meta onto DIFFERENT shelf 4 -> MUST trigger stale alert on shelf 4
    const q2 = db.run(
      `INSERT INTO ai_catalog_queue (image_path, extracted_json, default_cabinet_id, default_shelf_number, processing_status, approval_status, created_at)
       VALUES ('', ?, ?, 3, 'done', 'pending', ?)`,
      JSON.stringify(reExtracted), cabId, nowQ
    );
    const app2 = await fetch(`${baseUrl}/api/ai-queue/${Number(q2.lastInsertRowid)}/approve`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ title: "ספר הועבר למדף 4", cabinet_id: cabId, shelf_number: 4 }),
    });
    assert.equal(app2.status, 201);

    shelves = (await (await fetch(`${baseUrl}/api/cabinet-shelves`)).json()) as Array<any>;
    assert.equal(shelves.find((s) => s.cabinet_id === cabId && s.shelf_number === 4).needs_remeasure, true);
    assert.equal(shelves.find((s) => s.cabinet_id === cabId && s.shelf_number === 3).needs_remeasure, false);

    // Case C: Skipped measurement (no _shelf_measured_at) approved onto shelf 3 -> MUST trigger stale alert on shelf 3
    const q3 = db.run(
      `INSERT INTO ai_catalog_queue (image_path, extracted_json, default_cabinet_id, default_shelf_number, processing_status, approval_status, created_at)
       VALUES ('', ?, ?, 3, 'done', 'pending', ?)`,
      JSON.stringify({ title: "ספר בדילוג מדידה" }), cabId, nowQ
    );
    const app3 = await fetch(`${baseUrl}/api/ai-queue/${Number(q3.lastInsertRowid)}/approve`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ title: "ספר בדילוג מדידה", cabinet_id: cabId, shelf_number: 3 }),
    });
    assert.equal(app3.status, 201);

    shelves = (await (await fetch(`${baseUrl}/api/cabinet-shelves`)).json()) as Array<any>;
    assert.equal(shelves.find((s) => s.cabinet_id === cabId && s.shelf_number === 3).needs_remeasure, true);
  });
});
