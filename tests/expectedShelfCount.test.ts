import assert from "node:assert/strict";
import test from "node:test";
import { computeExpectedShelfCountStatus } from "../shared/torah/expectedShelfCount.ts";

test("computeExpectedShelfCountStatus returns match, short, and over cleanly with loanedNote", () => {
  const books = Array.from({ length: 16 }, (_, i) => ({
    cabinet_id: 1,
    shelf_number: 3,
    status: i < 2 ? "borrowed" : "available",
    deleted_at: null,
  }));
  // Add deleted book and different shelf book (must be excluded)
  books.push({ cabinet_id: 1, shelf_number: 3, status: "available", deleted_at: "2026-12-01T00:00:00Z" });
  books.push({ cabinet_id: 1, shelf_number: 4, status: "available", deleted_at: null });

  const shortRes = computeExpectedShelfCountStatus({
    expectedCount: 18,
    cabinetId: 1,
    shelfNumber: 3,
    books,
    pendingQueueItems: [],
  });
  assert.ok(shortRes);
  assert.equal(shortRes.inBooks, 16);
  assert.equal(shortRes.loanedCount, 2);
  assert.equal(shortRes.pendingAi, 0);
  assert.equal(shortRes.total, 16);
  assert.equal(shortRes.diff, -2);
  assert.equal(shortRes.state, "short");
  assert.equal(shortRes.label, "16 / 18 · חסרים 2");
  assert.equal(shortRes.loanedNote, "(מתוכם 2 מושאלים)");

  const matchRes = computeExpectedShelfCountStatus({
    expectedCount: 18,
    cabinetId: 1,
    shelfNumber: 3,
    books,
    pendingQueueItems: [
      {
        approval_status: "pending",
        default_cabinet_id: 1,
        default_shelf_number: 3,
        extracted: { title: "חדש א" },
      },
      {
        approval_status: "pending",
        default_cabinet_id: 1,
        default_shelf_number: 3,
        extracted: { title: "חדש ב" },
      },
    ],
  });
  assert.ok(matchRes);
  assert.equal(matchRes.pendingAi, 2);
  assert.equal(matchRes.total, 18);
  assert.equal(matchRes.state, "match");
  assert.equal(matchRes.label, "18 / 18 ✓");

  const overRes = computeExpectedShelfCountStatus({
    expectedCount: 18,
    cabinetId: 1,
    shelfNumber: 3,
    books,
    pendingQueueItems: [
      {
        approval_status: "pending",
        default_cabinet_id: 1,
        default_shelf_number: 3,
        is_shelf_set: 1,
        extracted: {
          volumes: [{ title: "א" }, { title: "ב" }, { title: "ג" }],
        },
      },
    ],
  });
  assert.ok(overRes);
  assert.equal(overRes.pendingAi, 3);
  assert.equal(overRes.total, 19);
  assert.equal(overRes.diff, 1);
  assert.equal(overRes.state, "over");
  assert.equal(overRes.label, "19 / 18 · עודף 1");
});

test("computeExpectedShelfCountStatus never double-counts queue items updating existing books", () => {
  const books = [
    { cabinet_id: 2, shelf_number: 1, status: "available", deleted_at: null },
    { cabinet_id: 2, shelf_number: 1, status: "available", deleted_at: null },
  ];
  const verifiedLegacy = new Set(["L-100"]);

  const res = computeExpectedShelfCountStatus({
    expectedCount: 3,
    cabinetId: 2,
    shelfNumber: 1,
    books,
    verifiedLegacyIdsInBooks: verifiedLegacy,
    pendingQueueItems: [
      // Update via source_book_barcode -> excluded
      {
        approval_status: "pending",
        default_cabinet_id: 2,
        default_shelf_number: 1,
        source_book_barcode: "10001",
      },
      // Update via verified legacy_item_id -> excluded
      {
        approval_status: "pending",
        default_cabinet_id: 2,
        default_shelf_number: 1,
        legacy_item_id: "L-100",
      },
      // Shelf-set with 1 already-verified legacy volume + 1 brand-new volume -> counts ONLY 1
      {
        approval_status: "pending",
        default_cabinet_id: 2,
        default_shelf_number: 1,
        is_shelf_set: true,
        extracted: {
          volumes: [
            { title: "כרך א", legacy_id: "L-100" },
            { title: "כרך ב", legacy_id: "L-101" },
          ],
        },
      },
      // Already approved -> excluded
      {
        approval_status: "approved",
        default_cabinet_id: 2,
        default_shelf_number: 1,
      },
    ],
  });
  assert.ok(res);
  assert.equal(res.inBooks, 2);
  assert.equal(res.pendingAi, 1);
  assert.equal(res.total, 3);
  assert.equal(res.state, "match");
  assert.equal(res.loanedNote, "");

  assert.equal(
    computeExpectedShelfCountStatus({
      expectedCount: null,
      cabinetId: 2,
      shelfNumber: 1,
      books,
    }),
    null
  );
});