import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPreviewSameSetBooks,
  formatBookDisplayParts,
} from "../shared/torah/bookDisplayLayout.ts";

test("AI review preview matches post-approval display without duplicating חלק א׳ alongside א׳", () => {
  const draft = {
    title: "ספר לדוגמה",
    set_name: "ספר לדוגמה",
    sub_series: "דרוש",
    volume: "חלק א׳",
    set_global_number: 1,
    set_global_end: null,
    category: "כללי",
  };

  // Pre-approval for a brand-new set includes draft itself -> matches SearchResultsTable/LocationModal
  const previewSameSet = buildPreviewSameSetBooks([], draft);
  assert.equal(previewSameSet?.length, 1);
  const previewParts = formatBookDisplayParts(draft, previewSameSet, null, { mode: "desktop" });
  const savedParts = formatBookDisplayParts(draft, [draft], null, { mode: "desktop" });
  assert.deepEqual(previewParts, savedParts);
  assert.deepEqual(previewParts.prefixParts, ["א׳"]);
  assert.deepEqual(previewParts.headerParts, ["דרוש"]);

  // With coverage_range, duplicate חלק א׳ remains hidden while coverage appears in subtitle
  const draftWithCov = { ...draft, coverage_range: "סימנים א–כ" };
  const covParts = formatBookDisplayParts(
    draftWithCov,
    buildPreviewSameSetBooks([], draftWithCov),
    null,
    { mode: "desktop" }
  );
  assert.deepEqual(covParts.prefixParts, ["א׳"]);
  assert.deepEqual(covParts.headerParts, ["דרוש"]);
  assert.ok(covParts.subtitleParts.includes("סימנים א–כ"));
});

test("AI review preview keeps empty set_name undefined and preserves genuine distinct internal part", () => {
  const noSetDraft = {
    title: "ספר בודד",
    set_name: "",
    sub_series: "דרוש",
    volume: "חלק א׳",
    set_global_number: 1,
  };
  assert.equal(buildPreviewSameSetBooks([], noSetDraft), undefined);

  const existingSiblings = [
    { barcode: "B1", set_name: "פירוש המשניות", sub_series: "זרעים", volume: "חלק א׳", set_global_number: 1 },
    { barcode: "B2", set_name: "פירוש המשניות", sub_series: "זרעים", volume: "חלק ב׳", set_global_number: 2 },
  ];
  const draftMultiSub = {
    title: "פירוש המשניות",
    set_name: "פירוש המשניות",
    sub_series: "מועד",
    volume: "חלק א׳",
    set_global_number: 3,
  };
  const partsMultiSub = formatBookDisplayParts(
    draftMultiSub,
    buildPreviewSameSetBooks(existingSiblings, draftMultiSub),
    null,
    { mode: "desktop" }
  );
  assert.deepEqual(partsMultiSub.prefixParts, ["ג׳"]);
  assert.deepEqual(partsMultiSub.headerParts, ["מועד (חלק א׳)"]);
});

test("AI review preview excludes source_book_barcode during re-analysis", () => {
  const existing = [
    { barcode: "OLD-1", set_name: "סט בדיקה", sub_series: "דרוש", volume: "חלק ב׳", set_global_number: 2 },
    { barcode: "KEEP-2", set_name: "סט בדיקה", sub_series: "חלק אחר", volume: "חלק א׳", set_global_number: 3 },
  ];
  const revisedDraft = {
    barcode: "OLD-1",
    set_name: "סט בדיקה",
    sub_series: "דרוש",
    volume: "חלק א׳",
    set_global_number: 1,
  };
  const sameSet = buildPreviewSameSetBooks(existing, revisedDraft, { excludeBarcode: "OLD-1" });
  assert.equal(sameSet?.length, 2);
  const parts = formatBookDisplayParts(revisedDraft, sameSet, null, { mode: "desktop" });
  assert.deepEqual(parts.prefixParts, ["א׳"]);
  assert.deepEqual(parts.headerParts, ["דרוש"]);
});
