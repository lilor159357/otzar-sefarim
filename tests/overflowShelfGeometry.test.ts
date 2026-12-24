import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../server/db/adapter.ts";
import {
  buildOverflowWallColumns,
  buildOverflowWallRows,
  computeOverflowShelfGeometry,
  DEFAULT_OVERFLOW_CABINET_WIDTH_CM,
  formatOverflowLocationHeader,
  formatOverflowShelfCaption,
  formatOverflowShelfSummary,
  normalizeOverflowConfig,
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
