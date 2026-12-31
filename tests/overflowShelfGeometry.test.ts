import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../server/db/adapter.ts";
import {
  buildOverflowWallColumns,
  buildOverflowWallRows,
  buildShiftedShelfVisualRows,
  detectTopRowNeighborOnlyShift,
  mapNeighborIncomingOverlapRectToWallPct,
  computeOverflowShelfGeometry,
  DEFAULT_OVERFLOW_CABINET_WIDTH_CM,
  formatOverflowLocationHeader,
  formatOverflowShelfCaption,
  formatOverflowShelfSummary,
  computeProportionalNeighborRowSegments,
  computeShelfIncomingCoverage,
  findIncomingShelfNumbers,
  findIncomingShelfOverlaps,
  normalizeOverflowConfig,
  resolveCompactShelfTargetLayout,
} from "../shared/torah/overflowShelfGeometry.ts";
import { runCabinetShelfOverflowMigration } from "../server/db/schema.ts";

test("overflowShelfGeometry right side with offset=0 spans cleanly from primary outer edge", () => {
  const g = computeOverflowShelfGeometry({
    primaryWidthCm: 100,
    neighborWidthCm: 100,
    overflowSide: "right",
    shelfWidthCm: 140,
    offsetFromPrimaryOuterCm: 0,
  });
  assert.equal(g.primaryOverlapCm, 100);
  assert.equal(g.neighborOverlapCm, 40);
  assert.equal(g.leftOverhangCm, 0);
  assert.equal(g.rightOverhangCm, 0);
  assert.equal(g.totalSpanCm, 200);
  assert.equal(g.shelfRect.leftPct, 0);
  assert.equal(g.shelfRect.widthPct, 70);
  assert.ok(g.shelfPrimarySegRect);
  assert.ok(g.shelfNeighborSegRect);
  assert.equal(g.shelfPrimarySegRect.widthPct, 50);
  assert.equal(g.shelfNeighborSegRect.widthPct, 20);
});

test("overflowShelfGeometry right side with positive offset (60cm over A, 40cm over B)", () => {
  const g = computeOverflowShelfGeometry({
    primaryWidthCm: 120,
    neighborWidthCm: 80,
    overflowSide: "right",
    shelfWidthCm: 100,
    offsetFromPrimaryOuterCm: 60,
  });
  assert.equal(g.primaryOverlapCm, 60);
  assert.equal(g.neighborOverlapCm, 40);
  assert.equal(g.leftOverhangCm, 0);
  assert.equal(g.rightOverhangCm, 0);
  assert.equal(g.totalSpanCm, 200);
  assert.equal(g.primaryRect.leftPct, 0);
  assert.equal(g.primaryRect.widthPct, 60);
  assert.equal(g.neighborRect.leftPct, 60);
  assert.equal(g.neighborRect.widthPct, 40);
  assert.equal(g.shelfRect.leftPct, 30);
  assert.equal(g.shelfRect.widthPct, 50);
  assert.equal(formatOverflowShelfSummary(g, "א", "ב"), "60 ס״מ מעל ארון א · 40 ס״מ מעל ארון ב");
});

test("overflowShelfGeometry left side mirrors right side cleanly", () => {
  const g = computeOverflowShelfGeometry({
    primaryWidthCm: 120,
    neighborWidthCm: 80,
    overflowSide: "left",
    shelfWidthCm: 100,
    offsetFromPrimaryOuterCm: 60,
  });
  // Neighbor is [0, 80], primary is [80, 200]. Shelf ends at 200-60=140, starts at 40.
  assert.equal(g.neighborRect.leftPct, 0);
  assert.equal(g.neighborRect.widthPct, 40);
  assert.equal(g.primaryRect.leftPct, 40);
  assert.equal(g.primaryRect.widthPct, 60);
  assert.equal(g.primaryOverlapCm, 60);
  assert.equal(g.neighborOverlapCm, 40);
  assert.equal(g.shelfRect.leftPct, 20);
  assert.equal(g.shelfRect.widthPct, 50);
});

test("overflowShelfGeometry supports negative overhang without clipping out of bounds", () => {
  const rightOver = computeOverflowShelfGeometry({
    primaryWidthCm: 100,
    neighborWidthCm: 100,
    overflowSide: "right",
    shelfWidthCm: 120,
    offsetFromPrimaryOuterCm: -20,
  });
  assert.equal(rightOver.leftOverhangCm, 20);
  assert.equal(rightOver.rightOverhangCm, 0);
  assert.equal(rightOver.totalSpanCm, 220);
  assert.equal(rightOver.primaryOverlapCm, 100);
  assert.equal(rightOver.neighborOverlapCm, 0);
  assert.equal(rightOver.shelfRect.leftPct, 0);

  const leftOver = computeOverflowShelfGeometry({
    primaryWidthCm: 100,
    neighborWidthCm: 100,
    overflowSide: "left",
    shelfWidthCm: 120,
    offsetFromPrimaryOuterCm: -10,
  });
  assert.equal(leftOver.rightOverhangCm, 10);
  assert.equal(leftOver.leftOverhangCm, 0);
  assert.equal(leftOver.totalSpanCm, 210);
  assert.equal(leftOver.primaryOverlapCm, 100);
  assert.equal(leftOver.neighborOverlapCm, 10);
});

test("overflowShelfGeometry falls back to 120cm when cabinet width is missing or invalid", () => {
  const g = computeOverflowShelfGeometry({
    primaryWidthCm: null,
    neighborWidthCm: 0,
    overflowSide: "right",
    shelfWidthCm: 120,
    offsetFromPrimaryOuterCm: 60,
  });
  assert.equal(g.primaryWidthCm, DEFAULT_OVERFLOW_CABINET_WIDTH_CM);
  assert.equal(g.neighborWidthCm, DEFAULT_OVERFLOW_CABINET_WIDTH_CM);
  assert.equal(g.primaryOverlapCm, 60);
  assert.equal(g.neighborOverlapCm, 60);
});

test("normalizeOverflowConfig & formatOverflowLocationHeader behave cleanly", () => {
  assert.equal(normalizeOverflowConfig(null), null);
  assert.equal(normalizeOverflowConfig({ overflow_cabinet_sync_id: "" }), null);
  assert.equal(
    normalizeOverflowConfig({ overflow_cabinet_sync_id: "cab-2", overflow_side: "right", overflow_width_cm: 0 }),
    null
  );
  const cfg = normalizeOverflowConfig({
    overflow_cabinet_sync_id: "cab-2",
    overflow_side: "left",
    overflow_width_cm: 95,
    overflow_offset_cm: 25,
    shelf_display_label: "תוספת עליונה",
  });
  assert.ok(cfg);
  assert.equal(cfg.overflow_side, "left");
  assert.equal(
    formatOverflowLocationHeader({
      primaryCode: "א",
      neighborCode: "ב",
      shelfNumber: 6,
      shelfDisplayLabel: cfg.shelf_display_label,
      zone: "ש״ס",
    }),
    "אזור: ש״ס  |  ארון א (גולש מעל ב)  |  מדף 6 (תוספת עליונה)"
  );
});

test("runCabinetShelfOverflowMigration resets cursor_cabinet_shelf exactly once", async () => {
  const db = await openDatabase(":memory:");
  db.exec("CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  db.run(
    "INSERT INTO sync_state (key, value) VALUES (?, ?)",
    "cursor_cabinet_shelf",
    "2026-12-22T21:56:44.481Z"
  );

  // First run: must delete cursor_cabinet_shelf and record guard flag
  assert.equal(runCabinetShelfOverflowMigration(db), true);
  assert.equal(
    db.get("SELECT value FROM sync_state WHERE key = ?", "cursor_cabinet_shelf"),
    undefined
  );
  assert.equal(
    db.get<{ value: string }>("SELECT value FROM sync_state WHERE key = ?", "cabinet_shelf_overflow_cursor_reset_v1")?.value,
    "1"
  );

  // Second run: must NOT delete a newly stored cursor_cabinet_shelf
  db.run(
    "INSERT INTO sync_state (key, value) VALUES (?, ?)",
    "cursor_cabinet_shelf",
    "2026-12-23T01:00:00.000Z"
  );
  assert.equal(runCabinetShelfOverflowMigration(db), false);
  assert.equal(
    db.get<{ value: string }>("SELECT value FROM sync_state WHERE key = ?", "cursor_cabinet_shelf")?.value,
    "2026-12-23T01:00:00.000Z"
  );
  db.close();
});

test("buildOverflowWallColumns orders shelves ascending 1->N, avoids duplicating overflow shelf, and top-aligns columns", () => {
  const cols = buildOverflowWallColumns({
    primaryCode: "א",
    primaryShelvesCount: 5,
    neighborCode: "ב",
    neighborShelvesCount: 8,
    overflowShelfNumber: 1,
  });
  assert.equal(cols.topAlignment, "start");
  assert.equal(cols.primaryHeader, "ארון א");
  assert.equal(cols.neighborHeader, "ארון ב");
  // Shelf 1 is rendered ONLY in top bar, NOT repeated inside primary body
  assert.deepEqual(cols.primaryShelfNumbers, [2, 3, 4, 5]);
  assert.deepEqual(cols.neighborShelfNumbers, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(cols.maxRows, 8);
  assert.equal(cols.primaryHasEmptySpace, true);
  assert.equal(cols.neighborHasEmptySpace, false);

  // When neighbor is shorter than primary, neighbor flags empty space below
  const rev = buildOverflowWallColumns({
    primaryCode: "א",
    primaryShelvesCount: 8,
    neighborCode: "ב",
    neighborShelvesCount: 4,
    overflowShelfNumber: 1,
  });
  assert.deepEqual(rev.primaryShelfNumbers, [2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(rev.neighborShelfNumbers, [1, 2, 3, 4]);
  assert.equal(rev.maxRows, 7);
  assert.equal(rev.primaryHasEmptySpace, false);
  assert.equal(rev.neighborHasEmptySpace, true);

  // Single-shelf primary with overflow on shelf 1 leaves body empty (no duplicate)
  const single = buildOverflowWallColumns({
    primaryCode: "א",
    primaryShelvesCount: 1,
    neighborCode: "ב",
    neighborShelvesCount: 3,
    overflowShelfNumber: 1,
  });
  assert.deepEqual(single.primaryShelfNumbers, []);
  assert.deepEqual(single.neighborShelfNumbers, [1, 2, 3]);
  assert.equal(single.primaryHasEmptySpace, true);
});

test("buildOverflowWallRows aligns shelves row-by-row and computes neighbor shelf 1 remainder", () => {
  // Right-side overhang: 80cm primary, 80cm neighbor, 58cm shelf (51.3 over primary, 6.7 over neighbor)
  const gRight = computeOverflowShelfGeometry({
    primaryWidthCm: 80,
    neighborWidthCm: 80,
    overflowSide: "right",
    shelfWidthCm: 58,
    offsetFromPrimaryOuterCm: 28.7,
  });
  assert.equal(gRight.primaryOverlapCm, 51.3);
  assert.equal(gRight.neighborOverlapCm, 6.7);
  assert.equal(
    formatOverflowShelfCaption(gRight, "א", "ב"),
    "58 ס״מ · 51.3 מעל א, 6.7 מעל ב"
  );

  const rightRows = buildOverflowWallRows({
    primaryCode: "א",
    primaryShelvesCount: 5,
    neighborCode: "ב",
    neighborShelvesCount: 8,
    overflowShelfNumber: 1,
    geometry: gRight,
  });
  assert.equal(rightRows.maxRows, 8);
  assert.equal(rightRows.rows.length, 8);
  assert.equal(rightRows.primaryHeader, "ארון א");
  assert.equal(rightRows.neighborHeader, "ארון ב");
  assert.equal(rightRows.primaryEmptyFromRow, 6);
  assert.equal(rightRows.neighborEmptyFromRow, null);

  // Row 1 aligns overflow shelf 1 with remaining 73.3cm of neighbor's shelf 1
  const r1 = rightRows.rows[0];
  assert.equal(r1.shelfNumber, 1);
  assert.equal(r1.isOverflowRow, true);
  assert.equal(r1.primaryHasShelf, true);
  assert.equal(r1.neighborHasShelf, true);
  assert.equal(r1.neighborRemainderCm, 73.3);
  assert.equal(r1.neighborRemainderSide, "right");
  assert.ok(r1.neighborRemainderRect);
  assert.ok(Math.abs(r1.neighborRemainderRect.leftPct - (86.7 / 160) * 100) < 0.05);
  assert.ok(Math.abs(r1.neighborRemainderRect.widthPct - (73.3 / 160) * 100) < 0.05);

  // Rows 2..5 align 2..5 across from 2..5; rows 6..8 only exist on neighbor
  assert.equal(rightRows.rows[1].shelfNumber, 2);
  assert.equal(rightRows.rows[1].isOverflowRow, false);
  assert.equal(rightRows.rows[1].primaryHasShelf, true);
  assert.equal(rightRows.rows[1].neighborHasShelf, true);
  assert.equal(rightRows.rows[4].primaryHasShelf, true);
  assert.equal(rightRows.rows[5].primaryHasShelf, false);
  assert.equal(rightRows.rows[5].neighborHasShelf, true);

  // Left-side overhang mirrors cleanly
  const gLeft = computeOverflowShelfGeometry({
    primaryWidthCm: 80,
    neighborWidthCm: 80,
    overflowSide: "left",
    shelfWidthCm: 58,
    offsetFromPrimaryOuterCm: 28.7,
  });
  const leftRows = buildOverflowWallRows({
    primaryCode: "א",
    primaryShelvesCount: 8,
    neighborCode: "ב",
    neighborShelvesCount: 4,
    overflowShelfNumber: 1,
    geometry: gLeft,
  });
  assert.equal(leftRows.rows[0].neighborRemainderCm, 73.3);
  assert.equal(leftRows.rows[0].neighborRemainderSide, "left");
  assert.ok(leftRows.rows[0].neighborRemainderRect);
  assert.equal(leftRows.rows[0].neighborRemainderRect.leftPct, 0);
  assert.equal(leftRows.primaryEmptyFromRow, null);
  assert.equal(leftRows.neighborEmptyFromRow, 5);

  // Full coverage of neighbor shelf leaves no remainder card
  const gFull = computeOverflowShelfGeometry({
    primaryWidthCm: 100,
    neighborWidthCm: 60,
    overflowSide: "right",
    shelfWidthCm: 160,
    offsetFromPrimaryOuterCm: 0,
  });
  const fullRows = buildOverflowWallRows({
    primaryCode: "א",
    primaryShelvesCount: 5,
    neighborCode: "ב",
    neighborShelvesCount: 5,
    overflowShelfNumber: 1,
    geometry: gFull,
  });
  assert.equal(fullRows.rows[0].neighborRemainderRect, null);
  assert.equal(fullRows.rows[0].neighborRemainderCm, 0);

  // Top-addition shelf (row 6 above 5/5 cabinets) has no neighbor shelf on row 6
  const topRows = buildOverflowWallRows({
    primaryCode: "א",
    primaryShelvesCount: 5,
    neighborCode: "ב",
    neighborShelvesCount: 5,
    overflowShelfNumber: 6,
    geometry: gRight,
  });
  assert.equal(topRows.maxRows, 6);
  assert.equal(topRows.rows[5].isOverflowRow, true);
  assert.equal(topRows.rows[5].primaryHasShelf, true);
  assert.equal(topRows.rows[5].neighborHasShelf, false);
  assert.equal(topRows.rows[5].neighborRemainderRect, null);
  assert.equal(topRows.neighborEmptyFromRow, 6);
  assert.equal(topRows.primaryEmptyFromRow, null);
});

test("chained overlapping shelves A -> B -> C (incoming, collision, flush snap, mirror, facing)", async () => {
  const {
    evaluateOutgoingShelfAgainstIncoming,
    computeShelfIncomingCoverage,  mapIncomingOverlapRectToWallPct,
    formatOverflowOffsetFieldLabel,
  } = await import("../shared/torah/overflowShelfGeometry.ts");

  // Right-to-left chain: cabA (51.3) -> cabB (51) -> cabC (51)
  const cabA = { id: 1, sync_id: "cab-a", code: "א", width_cm: 51.3, shelves_count: 5 };
  const cabB = { id: 2, sync_id: "cab-b", code: "ב", width_cm: 51, shelves_count: 8 };
  const cabC = { id: 3, sync_id: "cab-c", code: "ג", width_cm: 51, shelves_count: 5 };
  const cabinets = [cabA, cabB, cabC];
  const shelves = [
    {
      cabinet_id: 1,
      cabinet_sync_id: "cab-a",
      shelf_number: 1,
      overflow_cabinet_sync_id: "cab-b",
      overflow_side: "left",
      overflow_width_cm: 58,
      overflow_offset_cm: 0,
    },
    // Deleted row should be ignored
    {
      cabinet_id: 3,
      cabinet_sync_id: "cab-c",
      shelf_number: 1,
      overflow_cabinet_sync_id: "cab-b",
      overflow_side: "right",
      overflow_width_cm: 60,
      overflow_offset_cm: 0,
      deleted_at: "2026-01-01T00:00:00Z",
    },
  ];

  const incomingNums = findIncomingShelfNumbers({ targetCabinet: cabB, cabinets, cabinetShelves: shelves });
  assert.deepEqual(incomingNums, [1]);
  assert.deepEqual(findIncomingShelfOverlaps({ targetCabinet: cabB, shelfNumber: 2, cabinets, cabinetShelves: shelves }), []);

  const incomingB1 = findIncomingShelfOverlaps({ targetCabinet: cabB, shelfNumber: 1, cabinets, cabinetShelves: shelves });
  assert.equal(incomingB1.length, 1);
  assert.equal(incomingB1[0].sourceCabinetCode, "א");
  assert.equal(incomingB1[0].occupiedSideOnPrimary, "right");
  assert.equal(incomingB1[0].intrusionCm, 6.7);
  assert.equal(incomingB1[0].edgeSnapOffsetCm, 6.7);

  // B -> C at offset 0 collides by 6.7 cm
  const bOutColliding = {
    overflow_cabinet_sync_id: "cab-c",
    overflow_side: "left" as const,
    overflow_width_cm: 51,
    overflow_offset_cm: 0,
    shelf_display_label: null,
  };
  const evalCollide = evaluateOutgoingShelfAgainstIncoming({
    targetWidthCm: cabB.width_cm,
    outgoing: bOutColliding,
    incomingOverlaps: incomingB1,
  });
  assert.equal(evalCollide.hasCollision, true);
  assert.equal(evalCollide.collisions.length, 1);
  assert.equal(evalCollide.collisions[0].kind, "chain");
  assert.equal(evalCollide.collisions[0].overlapCm, 6.7);
  assert.equal(evalCollide.suggestedSnapOffsetCm, 6.7);

  // B -> C snapped flush at offset 6.7 has NO collision
  const bOutSnapped = { ...bOutColliding, overflow_offset_cm: 6.7 };
  const evalSnapped = evaluateOutgoingShelfAgainstIncoming({
    targetWidthCm: cabB.width_cm,
    outgoing: bOutSnapped,
    incomingOverlaps: incomingB1,
  });
  assert.equal(evalSnapped.hasCollision, false);
  assert.equal(evalSnapped.collisions.length, 0);
  assert.equal(evalSnapped.suggestedSnapOffsetCm, 6.7);

  // Map incoming rect onto B->C wall geometry (C on left [0,51], B on right [51,102])
  const geomBC = computeOverflowShelfGeometry({
    primaryWidthCm: cabB.width_cm,
    neighborWidthCm: cabC.width_cm,
    overflowSide: "left",
    shelfWidthCm: bOutSnapped.overflow_width_cm,
    offsetFromPrimaryOuterCm: bOutSnapped.overflow_offset_cm,
  });
  const incRect = mapIncomingOverlapRectToWallPct(incomingB1[0], geomBC);
  assert.ok(incRect.widthPct > 5 && incRect.widthPct < 10);
  assert.ok(Math.abs(incRect.leftPct + incRect.widthPct - 100) < 0.05);

  // Unambiguous offset field labels
  assert.equal(formatOverflowOffsetFieldLabel("ב", "left"), "מרחק מהקצה הימני של ארון ב (ס״מ)");
  assert.equal(formatOverflowOffsetFieldLabel("ב", "right"), "מרחק מהקצה השמאלי של ארון ב (ס״מ)");

  // Facing-each-other collision: A -> B (left) AND B -> A (right) on shelf 1
  const evalFacing = evaluateOutgoingShelfAgainstIncoming({
    targetWidthCm: cabB.width_cm,
    outgoing: {
      overflow_cabinet_sync_id: "cab-a",
      overflow_side: "right",
      overflow_width_cm: 55,
      overflow_offset_cm: 0,
      shelf_display_label: null,
    },
    incomingOverlaps: incomingB1,
  });
  assert.equal(evalFacing.hasCollision, true);
  assert.equal(evalFacing.collisions[0].kind, "facing_each_other");
  assert.equal(evalFacing.suggestedSnapOffsetCm, null);

  // Left-to-right chain mirror: cabL (50) -> cabM (50) -> cabR (50)
  const cabL = { id: 10, sync_id: "cab-l", code: "L", width_cm: 50, shelves_count: 5 };
  const cabM = { id: 11, sync_id: "cab-m", code: "M", width_cm: 50, shelves_count: 5 };
  const cabR = { id: 12, sync_id: "cab-r", code: "R", width_cm: 50, shelves_count: 5 };
  const incM1 = findIncomingShelfOverlaps({
    targetCabinet: cabM,
    shelfNumber: 1,
    cabinets: [cabL, cabM, cabR],
    cabinetShelves: [{
      cabinet_id: 10,
      cabinet_sync_id: "cab-l",
      shelf_number: 1,
      overflow_cabinet_sync_id: "cab-m",
      overflow_side: "right",
      overflow_width_cm: 60,
      overflow_offset_cm: 0,
    }],
  });
  assert.equal(incM1.length, 1);
  assert.equal(incM1[0].occupiedSideOnPrimary, "left");
  assert.equal(incM1[0].intrusionCm, 10);
  assert.equal(incM1[0].edgeSnapOffsetCm, 10);
  const evalMCollide = evaluateOutgoingShelfAgainstIncoming({
    targetWidthCm: 50,
    outgoing: { overflow_cabinet_sync_id: "cab-r", overflow_side: "right", overflow_width_cm: 50, overflow_offset_cm: 0, shelf_display_label: null },
    incomingOverlaps: incM1,
  });
  assert.equal(evalMCollide.hasCollision, true);
  assert.equal(evalMCollide.collisions[0].overlapCm, 10);
  const evalMSnapped = evaluateOutgoingShelfAgainstIncoming({
    targetWidthCm: 50,
    outgoing: { overflow_cabinet_sync_id: "cab-r", overflow_side: "right", overflow_width_cm: 50, overflow_offset_cm: 10, shelf_display_label: null },
    incomingOverlaps: incM1,
  });
  assert.equal(evalMSnapped.hasCollision, false);
});

test("overflowShelfGeometry detects incoming overlaps from BOTH sides (partial and full automatic coverage)", () => {
  const cabLeft = { id: 20, sync_id: "cab-left", code: "שמאל", width_cm: 50, shelves_count: 5 };
  const cabMid = { id: 21, sync_id: "cab-mid", code: "אמצע", width_cm: 50, shelves_count: 5 };
  const cabRight = { id: 22, sync_id: "cab-right", code: "ימין", width_cm: 50, shelves_count: 5 };
  const cabs = [cabLeft, cabMid, cabRight];

  // Partial coverage from both sides: left intrudes 15cm, right intrudes 20cm -> 15cm gap in middle
  const partialShelves = [
    {
      cabinet_id: 20,
      cabinet_sync_id: "cab-left",
      shelf_number: 1,
      overflow_cabinet_sync_id: "cab-mid",
      overflow_side: "right" as const,
      overflow_width_cm: 65,
      overflow_offset_cm: 0,
    },
    {
      cabinet_id: 22,
      cabinet_sync_id: "cab-right",
      shelf_number: 1,
      overflow_cabinet_sync_id: "cab-mid",
      overflow_side: "left" as const,
      overflow_width_cm: 70,
      overflow_offset_cm: 0,
    },
  ];
  const incPartial = findIncomingShelfOverlaps({
    targetCabinet: cabMid,
    shelfNumber: 1,
    cabinets: cabs,
    cabinetShelves: partialShelves,
  });
  assert.equal(incPartial.length, 2);
  assert.equal(incPartial[0].sourceCabinetSyncId, "cab-left");
  assert.equal(incPartial[0].occupiedSideOnPrimary, "left");
  assert.equal(incPartial[0].intrusionCm, 15);
  assert.equal(incPartial[1].sourceCabinetSyncId, "cab-right");
  assert.equal(incPartial[1].occupiedSideOnPrimary, "right");
  assert.equal(incPartial[1].intrusionCm, 20);

  const covPartial = computeShelfIncomingCoverage(cabMid.width_cm, incPartial);
  assert.equal(covPartial.isFullyCovered, false);
  assert.equal(covPartial.coveredCm, 35);
  assert.equal(covPartial.uncoveredCm, 15);
  assert.ok(covPartial.freeGapRect);
  assert.equal(covPartial.freeGapStartCm, 15);
  assert.equal(covPartial.freeGapEndCm, 30);
  assert.equal(covPartial.segments.length, 2);

  // Full automatic coverage from both sides: left intrudes 22cm, right intrudes 28cm -> 50cm fully covered
  const fullShelves = [
    { ...partialShelves[0], overflow_width_cm: 72 },
    { ...partialShelves[1], overflow_width_cm: 78 },
  ];
  const incFull = findIncomingShelfOverlaps({
    targetCabinet: cabMid,
    shelfNumber: 1,
    cabinets: cabs,
    cabinetShelves: fullShelves,
  });
  const covFull = computeShelfIncomingCoverage(cabMid.width_cm, incFull);
  assert.equal(covFull.isFullyCovered, true);
  assert.equal(covFull.coveredCm, 50);
  assert.equal(covFull.uncoveredCm, 0);
  assert.equal(covFull.freeGapRect, null);
  assert.equal(covFull.segments.length, 2);

  // Non-overlapping full coverage fills [0, 100]% cleanly
  const totalPct = covFull.segments.reduce((sum, s) => sum + s.rect.widthPct, 0);
  assert.ok(Math.abs(totalPct - 100) < 0.05);
});

test("overflowShelfGeometry propagates extra-wide shelf past one neighbor in the wall chain (left & right)", () => {
  const cab1 = { id: 30, sync_id: "c1", code: "C1", width_cm: 50, shelves_count: 5 };
  const cab2 = { id: 31, sync_id: "c2", code: "C2", width_cm: 50, shelves_count: 5 };
  const cab3 = { id: 32, sync_id: "c3", code: "C3", width_cm: 50, shelves_count: 5 };
  const cabs = [cab1, cab2, cab3];

  // Right-to-left extra-wide shelf on C1 (width 120cm): crosses all 50cm of C2 and intrudes 20cm into C3
  const rtlShelves = [
    {
      cabinet_id: 30,
      cabinet_sync_id: "c1",
      shelf_number: 1,
      overflow_cabinet_sync_id: "c2",
      overflow_side: "left" as const,
      overflow_width_cm: 120,
      overflow_offset_cm: 0,
    },
    {
      cabinet_id: 31,
      cabinet_sync_id: "c2",
      shelf_number: 1,
      overflow_cabinet_sync_id: "c3",
      overflow_side: "left" as const,
      overflow_width_cm: 60,
      overflow_offset_cm: 0,
    },
  ];
  const incC2 = findIncomingShelfOverlaps({
    targetCabinet: cab2,
    shelfNumber: 1,
    cabinets: cabs,
    cabinetShelves: rtlShelves,
  });
  assert.equal(incC2.length, 1);
  assert.equal(incC2[0].intrusionCm, 50);
  assert.equal(incC2[0].hops, 1);

  const incC3 = findIncomingShelfOverlaps({
    targetCabinet: cab3,
    shelfNumber: 1,
    cabinets: cabs,
    cabinetShelves: rtlShelves,
  });
  assert.equal(incC3.length, 2);
  const fromC1 = incC3.find((x) => x.sourceCabinetSyncId === "c1");
  const fromC2 = incC3.find((x) => x.sourceCabinetSyncId === "c2");
  assert.ok(fromC1);
  assert.ok(fromC2);
  assert.equal(fromC1.hops, 2);
  assert.equal(fromC1.occupiedSideOnPrimary, "right");
  assert.equal(fromC1.intrusionCm, 20);
  assert.equal(fromC1.occupiedStartOnPrimaryCm, 30);
  assert.equal(fromC1.occupiedEndOnPrimaryCm, 50);
  assert.equal(fromC2.hops, 1);
  assert.equal(fromC2.intrusionCm, 10);

  // findIncomingShelfNumbers detects multi-hop target even when C3 has no direct link from C1
  assert.deepEqual(
    findIncomingShelfNumbers({ targetCabinet: cab3, cabinets: cabs, cabinetShelves: rtlShelves }),
    [1]
  );

  // Left-to-right mirror: C3 (width 115cm) crosses all 50cm of C2 and intrudes 15cm into C1
  const ltrShelves = [
    {
      cabinet_id: 32,
      cabinet_sync_id: "c3",
      shelf_number: 1,
      overflow_cabinet_sync_id: "c2",
      overflow_side: "right" as const,
      overflow_width_cm: 115,
      overflow_offset_cm: 0,
    },
    {
      cabinet_id: 31,
      cabinet_sync_id: "c2",
      shelf_number: 1,
      overflow_cabinet_sync_id: "c1",
      overflow_side: "right" as const,
      overflow_width_cm: 50,
      overflow_offset_cm: 0,
    },
  ];
  const incC1 = findIncomingShelfOverlaps({
    targetCabinet: cab1,
    shelfNumber: 1,
    cabinets: cabs,
    cabinetShelves: ltrShelves,
  });
  const fromC3 = incC1.find((x) => x.sourceCabinetSyncId === "c3");
  assert.ok(fromC3);
  assert.equal(fromC3.hops, 2);
  assert.equal(fromC3.occupiedSideOnPrimary, "left");
  assert.equal(fromC3.intrusionCm, 15);
  assert.equal(fromC3.occupiedStartOnPrimaryCm, 0);
  assert.equal(fromC3.occupiedEndOnPrimaryCm, 15);
});

test("overflowShelfGeometry keeps rows 2..N aligned and switches narrow target badges cleanly", () => {
  const geom = computeOverflowShelfGeometry({
    primaryWidthCm: 51,
    neighborWidthCm: 51,
    overflowSide: "left",
    shelfWidthCm: 58,
    offsetFromPrimaryOuterCm: 0,
  });
  const layout = buildOverflowWallRows({
    primaryCode: "P",
    primaryShelvesCount: 5,
    neighborCode: "N",
    neighborShelvesCount: 8,
    overflowShelfNumber: 1,
    geometry: geom,
  });
  assert.equal(layout.maxRows, 8);
  assert.equal(layout.rows[0].shelfNumber, 1);
  assert.equal(layout.rows[0].isOverflowRow, true);
  // Rows 2..5 stay aligned with both cabinets present
  for (let s = 2; s <= 5; s++) {
    const r = layout.rows[s - 1];
    assert.equal(r.shelfNumber, s);
    assert.equal(r.isOverflowRow, false);
    assert.equal(r.primaryHasShelf, true);
    assert.equal(r.neighborHasShelf, true);
  }
  // Rows 6..8 remain neighbor-only while keeping shelf numbers aligned
  for (let s = 6; s <= 8; s++) {
    const r = layout.rows[s - 1];
    assert.equal(r.shelfNumber, s);
    assert.equal(r.primaryHasShelf, false);
    assert.equal(r.neighborHasShelf, true);
  }

  // Non-truncating compact target shelf badge thresholds (desktop & mobile)
  assert.deepEqual(resolveCompactShelfTargetLayout(80, false), { mode: "inline", targetLabel: "הספר נמצא כאן" });
  assert.deepEqual(resolveCompactShelfTargetLayout(45, false), { mode: "stacked-medium", targetLabel: "הספר כאן" });
  assert.deepEqual(resolveCompactShelfTargetLayout(27, false), { mode: "stacked-tight", targetLabel: "כאן" });
  assert.deepEqual(resolveCompactShelfTargetLayout(75, true), { mode: "inline", targetLabel: "כאן" });
  assert.deepEqual(resolveCompactShelfTargetLayout(42, true), { mode: "stacked-medium", targetLabel: "הספר כאן" });
  assert.deepEqual(resolveCompactShelfTargetLayout(25, true), { mode: "stacked-tight", targetLabel: "כאן" });
});

test("detectTopRowNeighborOnlyShift & buildShiftedShelfVisualRows shift B down 1 row when lacking own top shelf", () => {
  const cabA = { id: 40, sync_id: "cab-a-shift", code: "A", width_cm: 51, shelves_count: 8 };
  const cabB = { id: 41, sync_id: "cab-b-shift", code: "B", width_cm: 51, shelves_count: 7 };
  const cabC = { id: 42, sync_id: "cab-c-shift", code: "C", width_cm: 51, shelves_count: 7 };
  const cabs = [cabA, cabB, cabC];

  // A (right) intrudes 20.5cm from right; C (left) intrudes 17cm from left; 13.5cm neutral gap in middle (< 100%)
  const shelves = [
    {
      cabinet_id: 40,
      cabinet_sync_id: "cab-a-shift",
      shelf_number: 1,
      overflow_cabinet_sync_id: "cab-b-shift",
      overflow_side: "left" as const,
      overflow_width_cm: 57.8,
      overflow_offset_cm: 13.7,
    },
    {
      cabinet_id: 42,
      cabinet_sync_id: "cab-c-shift",
      shelf_number: 1,
      overflow_cabinet_sync_id: "cab-b-shift",
      overflow_side: "right" as const,
      overflow_width_cm: 58,
      overflow_offset_cm: 10,
    },
  ];

  const shiftB = detectTopRowNeighborOnlyShift({
    targetCabinet: cabB,
    cabinets: cabs,
    cabinetShelves: shelves,
  });
  assert.equal(shiftB.shouldShiftDown, true);
  assert.equal(shiftB.rowOffset, 1);
  assert.equal(shiftB.visualRowCount, 8);
  assert.equal(shiftB.topRowIncoming.length, 2);
  assert.ok(shiftB.topRowCoverage);
  assert.equal(shiftB.topRowCoverage.isFullyCovered, false);
  assert.equal(shiftB.topRowCoverage.uncoveredCm, 13.5);

  const vRows = buildShiftedShelfVisualRows({
    targetCabinet: cabB,
    cabinets: cabs,
    cabinetShelves: shelves,
  });
  assert.equal(vRows.length, 8);
  // Row 1 is neighbor-only: ONLY A & C gray strips, NO own shelf 1 label
  assert.equal(vRows[0].visualRow, 1);
  assert.equal(vRows[0].isNeighborOnlyTopRow, true);
  assert.equal(vRows[0].shelfNumber, null);
  assert.equal(vRows[0].coverage.segments.length, 2);
  // Rows 2..8 show B's real shelves 1..7 aligned with neighbors' shelves 2..8
  for (let s = 1; s <= 7; s++) {
    assert.equal(vRows[s].visualRow, s + 1);
    assert.equal(vRows[s].isNeighborOnlyTopRow, false);
    assert.equal(vRows[s].shelfNumber, s);
  }

  // Overflow wall diagram with neighborShiftDown aligns B's shelf 1..7 to rows 2..8
  const geomAB = computeOverflowShelfGeometry({
    primaryWidthCm: cabA.width_cm,
    neighborWidthCm: cabB.width_cm,
    overflowSide: "left",
    shelfWidthCm: 57.8,
    offsetFromPrimaryOuterCm: 13.7,
  });
  const wallLayout = buildOverflowWallRows({
    primaryCode: "A",
    primaryShelvesCount: 8,
    neighborCode: "B",
    neighborShelvesCount: 7,
    overflowShelfNumber: 1,
    geometry: geomAB,
    neighborShiftDown: true,
  });
  assert.equal(wallLayout.maxRows, 8);
  assert.equal(wallLayout.rows[0].isOverflowRow, true);
  assert.equal(wallLayout.rows[0].neighborHasShelf, false);
  assert.equal(wallLayout.rows[0].neighborShelfLabelNumber, null);
  assert.equal(wallLayout.rows[0].neighborRemainderRect, null);
  for (let r = 2; r <= 8; r++) {
    const row = wallLayout.rows[r - 1];
    assert.equal(row.shelfNumber, r);
    assert.equal(row.primaryHasShelf, true);
    assert.equal(row.neighborHasShelf, true);
    assert.equal(row.neighborShelfLabelNumber, r - 1);
  }
  assert.equal(wallLayout.neighborEmptyFromRow, null);

  // Neighbor-only incoming map onto wall diagram keeps C on the left side of B
  const incFromC = shiftB.topRowIncoming.filter((x) => x.sourceCabinetSyncId === "cab-c-shift");
  assert.equal(incFromC.length, 1);
  const cWallRect = mapNeighborIncomingOverlapRectToWallPct(incFromC[0], geomAB);
  assert.ok(cWallRect.leftPct < 0.05);
  assert.ok(cWallRect.widthPct > 10 && cWallRect.widthPct < 25);

  // Unaffected cabinets:
  // 1. A (has its own outgoing overflow) is NOT shifted
  assert.equal(
    detectTopRowNeighborOnlyShift({ targetCabinet: cabA, cabinets: cabs, cabinetShelves: shelves }).shouldShiftDown,
    false
  );
  // 2. B with outgoing overflow added is NOT shifted
  const shelvesWithBOut = [
    ...shelves,
    {
      cabinet_id: 41,
      cabinet_sync_id: "cab-b-shift",
      shelf_number: 1,
      overflow_cabinet_sync_id: "cab-c-shift",
      overflow_side: "left" as const,
      overflow_width_cm: 50,
      overflow_offset_cm: 20.5,
    },
  ];
  assert.equal(
    detectTopRowNeighborOnlyShift({ targetCabinet: cabB, cabinets: cabs, cabinetShelves: shelvesWithBOut }).shouldShiftDown,
    false
  );
  // 3. Single-side partial overlap (only A intruding 20.5cm) is NOT shifted
  assert.equal(
    detectTopRowNeighborOnlyShift({ targetCabinet: cabB, cabinets: cabs, cabinetShelves: [shelves[0]] }).shouldShiftDown,
    false
  );
  // 4. Single-side full coverage (100% covered) with no outgoing overflow IS shifted
  assert.equal(
    detectTopRowNeighborOnlyShift({
      targetCabinet: cabB,
      cabinets: cabs,
      cabinetShelves: [{ ...shelves[0], overflow_width_cm: 102, overflow_offset_cm: 0 }],
    }).shouldShiftDown,
    true
  );
});

test("computeProportionalNeighborRowSegments stretches neighbors to 100% preserving ratio", () => {
  assert.deepEqual(computeProportionalNeighborRowSegments([]), []);

  const segs = computeProportionalNeighborRowSegments([
    {
      sourceCabinetSyncId: "cab-a",
      sourceCabinetCode: "A",
      sourceCabinetName: "Cabinet A",
      sourceShelfNumber: 1,
      targetShelfNumber: 1,
      occupiedSideOnPrimary: "right",
      occupiedStartOnPrimaryCm: 30.5,
      occupiedEndOnPrimaryCm: 51,
      intrusionCm: 20.5,
      primaryWidthCm: 51,
    },
    {
      sourceCabinetSyncId: "cab-c",
      sourceCabinetCode: "C",
      sourceCabinetName: "Cabinet C",
      sourceShelfNumber: 1,
      targetShelfNumber: 1,
      occupiedSideOnPrimary: "left",
      occupiedStartOnPrimaryCm: 0,
      occupiedEndOnPrimaryCm: 17,
      intrusionCm: 17,
      primaryWidthCm: 51,
    },
  ]);

  assert.equal(segs.length, 2);
  // Sorted left-to-right by occupiedStartOnPrimaryCm
  assert.equal(segs[0].incoming.sourceCabinetCode, "C");
  assert.equal(segs[1].incoming.sourceCabinetCode, "A");

  // Contiguous from 0% and sums exactly to 100%
  assert.equal(segs[0].rect.leftPct, 0);
  assert.ok(Math.abs(segs[1].rect.leftPct - segs[0].rect.widthPct) < 0.002);
  assert.ok(Math.abs(segs[0].rect.widthPct + segs[1].rect.widthPct - 100) < 0.002);

  // Preserves exact mathematical ratio 17 : 20.5
  const expectedRatio = 17 / 20.5;
  const actualRatio = segs[0].rect.widthPct / segs[1].rect.widthPct;
  assert.ok(Math.abs(actualRatio - expectedRatio) < 0.001);
  assert.ok(Math.abs(segs[0].rect.widthPct - (17 / 37.5) * 100) < 0.01);
  assert.ok(Math.abs(segs[1].rect.widthPct - (20.5 / 37.5) * 100) < 0.01);
});
