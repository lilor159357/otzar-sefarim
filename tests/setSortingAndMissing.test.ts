import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  compareSetBooks,
  compareSetBooksByVolume,
  computeMissingSetSlots,
  formatBookDisplayParts,
  formatDisplayFieldValue,
  formatHebrewGlobalNumber,
  formatHebrewGlobalRange,
  makeMissingVolumeIgnoreKey,
  normalizeGlobalNumberRange,
  parseGlobalNumberInput,
  parseGlobalNumberRangeInput,
} from "../shared/torah/volumeAndCoverage.ts";

describe("Torah set sorting (canonical sub-series & volume)", () => {
  it("sorts Chumashim, Shas Masechtot, Shulchan Aruch, and back-matter canonically", () => {
    const shulchanAruch = [
      { title: "שו\"ע", sub_series: "חושן משפט", volume: "חלק א'", barcode: "4" },
      { title: "שו\"ע", sub_series: "יורה דעה", volume: "חלק א'", barcode: "3" },
      { title: "שו\"ע", sub_series: "אורח חיים", volume: "חלק ב'", barcode: "2" },
      { title: "שו\"ע", sub_series: "אורח חיים", volume: "חלק א'", barcode: "1" },
      { title: "שו\"ע", sub_series: "מפתחות", volume: "", barcode: "5" },
    ];
    const sorted = [...shulchanAruch].sort((a, b) => compareSetBooks(a, b));
    assert.deepEqual(
      sorted.map((b) => b.barcode),
      ["1", "2", "3", "4", "5"]
    );

    const shas = [
      { sub_series: "בבא קמא", barcode: "3" },
      { sub_series: "שבת", barcode: "2" },
      { sub_series: "ברכות", barcode: "1" },
    ];
    assert.deepEqual(
      [...shas].sort((a, b) => compareSetBooks(a, b)).map((b) => b.barcode),
      ["1", "2", "3"]
    );
  });

  it("sorts catalog and set books by global number and natural volume ascending/descending", () => {
    const books = [
      { set_name: "אגרות משה", volume: "חלק י'", set_global_number: 10, barcode: "10" },
      { set_name: "אגרות משה", volume: "חלק ב'", set_global_number: 2, barcode: "2" },
      { set_name: "אגרות משה", volume: "חלק א'", set_global_number: 1, barcode: "1" },
    ];
    assert.deepEqual(
      [...books].sort((a, b) => compareSetBooksByVolume(a, b)).map((b) => b.barcode),
      ["1", "2", "10"]
    );
    assert.deepEqual(
      [...books].sort((a, b) => compareCatalogBooksByVolume(a, b)).map((b) => b.barcode),
      ["1", "2", "10"]
    );
    assert.deepEqual(
      [...books].sort((a, b) => compareCatalogBooksByVolumeDesc(a, b)).map((b) => b.barcode),
      ["10", "2", "1"]
    );
  });

  it("maintains strict weak ordering when mixing set_global_number > 0 and 0/null, keeping מועד א/ב and נשים נזיקין vs ספר נשים distinct", () => {
    const mixedSet = [
      { barcode: "b0_nashim", title: "משנה נשים", sub_series: "נשים", volume: "חלק א'", set_global_number: 0 },
      { barcode: "b4", title: "משנה מועד ב", sub_series: "מועד", volume: "חלק ב'", set_global_number: 4 },
      { barcode: "b0_moed", title: "משנה מועד ג", sub_series: "מועד", volume: "חלק ג'", set_global_number: null },
      { barcode: "b5", title: "משנה נשים נזיקין", sub_series: "נשים נזיקין", volume: "", set_global_number: 5 },
      { barcode: "b3", title: "משנה מועד א", sub_series: "מועד", volume: "חלק א'", set_global_number: 3 },
      { barcode: "b0_zeraim", title: "משנה זרעים", sub_series: "זרעים", volume: "", set_global_number: 0 },
    ];

    // Check strict weak ordering transitivity across all triples in both comparators
    for (const cmp of [compareSetBooks, compareSetBooksByVolume]) {
      for (const x of mixedSet) {
        assert.equal(cmp(x, x), 0);
        for (const y of mixedSet) {
          assert.equal(Math.sign(cmp(x, y)) || 0, (-Math.sign(cmp(y, x))) || 0);
          for (const z of mixedSet) {
            if (cmp(x, y) < 0 && cmp(y, z) < 0) {
              assert.ok(cmp(x, z) < 0, `Transitivity violated for ${x.barcode}, ${y.barcode}, ${z.barcode}`);
            }
          }
        }
      }
    }

    assert.deepEqual(
      [...mixedSet].sort((a, b) => compareSetBooks(a, b)).map((b) => b.barcode),
      ["b3", "b4", "b5", "b0_zeraim", "b0_moed", "b0_nashim"]
    );

    // Ensure Rambam "ספר נשים" (40040) is NOT confused with Seder Nashim / Nashim-Nezikin
    const rambamVsShas = [
      { barcode: "rambam_nashim", sub_series: "ספר נשים", volume: "" },
      { barcode: "seder_nashim_nezikin", sub_series: "נשים נזיקין", volume: "" },
      { barcode: "seder_moed", sub_series: "מועד", volume: "" },
    ];
    assert.deepEqual(
      [...rambamVsShas].sort((a, b) => compareSetBooks(a, b)).map((b) => b.barcode),
      ["seder_moed", "seder_nashim_nezikin", "rambam_nashim"]
    );
  });
});

describe("Missing set slot & coverage anomaly detection", () => {
  it("detects missing volume gaps and respects ignored keys", () => {
    const books = [
      { barcode: "101", title: "משנה ברורה א", set_name: "משנה ברורה", volume: "חלק א'" },
      { barcode: "103", title: "משנה ברורה ג", set_name: "משנה ברורה", volume: "חלק ג'" },
    ];
    const slots = computeMissingSetSlots(books, "משנה ברורה");
    assert.equal(slots.length, 1);
    assert.equal(slots[0].kind, "missing");
    assert.equal(slots[0].slotType, "volume");
    assert.equal(slots[0].index, 2);
    assert.equal(slots[0].suggestedVolume, "חלק ב'");
    assert.equal(slots[0].ignored, false);

    const ignoreSet = new Set([makeMissingVolumeIgnoreKey("משנה ברורה", "", "volume", 2)]);
    const ignoredSlots = computeMissingSetSlots(books, "משנה ברורה", ignoreSet);
    assert.equal(ignoredSlots[0].ignored, true);
  });

  it("flags >20 volume jumps and coverage range anomalies (reversed & inverted order)", () => {
    const jumpSet = [
      { barcode: "201", set_name: "סט בדיקה", volume: "כרך א'" },
      { barcode: "230", set_name: "סט בדיקה", volume: "כרך ל'" },
    ];
    const jumpSlots = computeMissingSetSlots(jumpSet, "סט בדיקה");
    assert.equal(jumpSlots.some((s) => s.kind === "anomaly" && s.index === 30), true);

    const covIssueSet = [
      {
        barcode: "301",
        title: "שוע א",
        set_name: "שוע",
        sub_series: "אורח חיים",
        volume: "חלק א'",
        coverage_range: "סימנים א'-נ'",
      },
      {
        barcode: "302",
        title: "שוע ב",
        set_name: "שוע",
        sub_series: "אורח חיים",
        volume: "חלק ב'",
        coverage_range: "סימנים ק'-י'",
      },
    ];
    const covSlots = computeMissingSetSlots(covIssueSet, "שוע");
    assert.equal(covSlots.some((s) => s.kind === "anomaly" && s.sourceBookBarcode === "302"), true);
  });
});

describe("Hebrew global number gematria formatting & parsing", () => {
  it("formats positive integers 1..125 into canonical Hebrew numerals with geresh/gershayim", () => {
    assert.equal(formatHebrewGlobalNumber(1), "א׳");
    assert.equal(formatHebrewGlobalNumber(3), "ג׳");
    assert.equal(formatHebrewGlobalNumber(10), "י׳");
    assert.equal(formatHebrewGlobalNumber(15), "ט״ו");
    assert.equal(formatHebrewGlobalNumber(16), "ט״ז");
    assert.equal(formatHebrewGlobalNumber(24), "כ״ד");
    assert.equal(formatHebrewGlobalNumber(115), "קט״ו");
    assert.equal(formatHebrewGlobalNumber(124), "קכ״ד");
    assert.equal(formatHebrewGlobalNumber(0), "");
    assert.equal(formatHebrewGlobalNumber(null), "");
  });

  it("parses both Hebrew letters and Arabic digits cleanly and rejects non-numeral words", () => {
    assert.equal(parseGlobalNumberInput("ג"), 3);
    assert.equal(parseGlobalNumberInput("ג׳"), 3);
    assert.equal(parseGlobalNumberInput("כרך ג׳"), 3);
    assert.equal(parseGlobalNumberInput("ט״ו"), 15);
    assert.equal(parseGlobalNumberInput("טו"), 15);
    assert.equal(parseGlobalNumberInput("ט״ז"), 16);
    assert.equal(parseGlobalNumberInput("כ״ד"), 24);
    assert.equal(parseGlobalNumberInput("3"), 3);
    assert.equal(parseGlobalNumberInput("24"), 24);
    assert.equal(parseGlobalNumberInput("#12"), 12);
    for (let n = 1; n <= 125; n++) {
      const formatted = formatHebrewGlobalNumber(n);
      assert.equal(parseGlobalNumberInput(formatted), n);
    }
    assert.equal(parseGlobalNumberInput("לא ידוע"), null);
    assert.equal(parseGlobalNumberInput("ידוע"), null);
    assert.equal(parseGlobalNumberInput("מועד"), null);
    assert.equal(parseGlobalNumberInput(""), null);
    assert.equal(parseGlobalNumberInput("0"), null);
  });

  it("renders set_global_number in Hebrew letters in prefixParts and supports custom number formats", () => {
    assert.equal(formatDisplayFieldValue({ set_global_number: 3 }, "set_global_number"), "ג׳");
    assert.equal(formatDisplayFieldValue({ set_global_number: 15 }, "set_global_number"), "ט״ו");
    assert.equal(formatDisplayFieldValue({ set_global_number: 3 }, "set_global_number", "chelek"), "חלק ג׳");
    assert.equal(formatDisplayFieldValue({ set_global_number: 3 }, "set_global_number", "kerech"), "כרך ג׳");
    const autoParts = formatBookDisplayParts({
      title: "ש״ס משניות",
      set_name: "ש״ס משניות",
      sub_series: "מועד",
      volume: "חלק א׳",
      set_global_number: 3,
    });
    assert.deepEqual(autoParts.prefixParts, ["ג׳"]);
    assert.deepEqual(autoParts.headerParts, ["מועד (חלק א׳)"]);
    assert.equal(autoParts.subtitleParts.some((s) => s.includes("בסט")), false);
  });
});

describe("Global number ranges (ד-ה) parsing, sorting, missing slots & display", () => {
  it("parses single numbers, dash ranges, reversed ranges, and contiguous commas while rejecting gaps", () => {
    assert.deepEqual(parseGlobalNumberRangeInput("ג"), { start: 3, end: null });
    assert.deepEqual(parseGlobalNumberRangeInput("ד-ה"), { start: 4, end: 5 });
    assert.deepEqual(parseGlobalNumberRangeInput("ד׳–ה׳"), { start: 4, end: 5 });
    assert.deepEqual(parseGlobalNumberRangeInput("4-5"), { start: 4, end: 5 });
    assert.deepEqual(parseGlobalNumberRangeInput("ה-ד"), { start: 4, end: 5 });
    assert.deepEqual(parseGlobalNumberRangeInput("ד, ה"), { start: 4, end: 5 });
    assert.deepEqual(parseGlobalNumberRangeInput("א, ב, ג"), { start: 1, end: 3 });

    // Non-contiguous commas and mixed-script tokens must be rejected
    assert.equal(parseGlobalNumberRangeInput("א, ג"), null);
    assert.equal(parseGlobalNumberRangeInput("א-2"), null);
    assert.equal(parseGlobalNumberRangeInput("1-30"), null);

    assert.equal(formatHebrewGlobalRange(4, 5), "ד׳–ה׳");
    assert.equal(formatHebrewGlobalRange(3, null), "ג׳");
    assert.deepEqual(normalizeGlobalNumberRange("ד-ה"), { start: 4, end: 5 });
  });

  it("sorts א׳, ב׳, ג׳, ד׳–ה׳, ו׳ in exact order with set_global_end tie-breaker", () => {
    const books = [
      { title: "ספר", set_global_number: 6, set_global_end: null, barcode: "6" },
      { title: "ספר", set_global_number: 4, set_global_end: 5, barcode: "4-5" },
      { title: "ספר", set_global_number: 4, set_global_end: null, barcode: "4" },
      { title: "ספר", set_global_number: 1, set_global_end: null, barcode: "1" },
      { title: "ספר", set_global_number: 3, set_global_end: null, barcode: "3" },
      { title: "ספר", set_global_number: 2, set_global_end: null, barcode: "2" },
    ];
    const sorted = [...books].sort((a, b) => compareSetBooks(a, b));
    assert.deepEqual(
      sorted.map((b) => b.barcode),
      ["1", "2", "3", "4", "4-5", "6"]
    );
  });

  it("marks both ד׳ and ה׳ as covered by ד׳–ה׳ in computeMissingSetSlots without false missing warning", () => {
    const fullSet = [
      { barcode: "1", title: "סט", set_name: "סט", set_global_number: 1, set_global_end: null },
      { barcode: "2", title: "סט", set_name: "סט", set_global_number: 2, set_global_end: null },
      { barcode: "3", title: "סט", set_name: "סט", set_global_number: 3, set_global_end: null },
      { barcode: "45", title: "סט", set_name: "סט", set_global_number: 4, set_global_end: 5 },
      { barcode: "6", title: "סט", set_name: "סט", set_global_number: 6, set_global_end: null },
    ];
    assert.deepEqual(computeMissingSetSlots(fullSet, "סט"), []);

    // Missing 3 must still be flagged, while 5 (inside 4-5) must NOT be flagged
    const gappedSet = fullSet.filter((b) => b.barcode !== "3");
    const missing = computeMissingSetSlots(gappedSet, "סט");
    assert.deepEqual(
      missing.map((s) => s.index),
      [3]
    );

    // Combined sub_series volume range ("חלק ד׳–ה׳") also covers both 4 and 5
    const subSeriesCombined = [
      { barcode: "s1", title: "סט", set_name: "סט", sub_series: "מועד", volume: "חלק א׳", set_global_number: 1 },
      { barcode: "s2", title: "סט", set_name: "סט", sub_series: "מועד", volume: "חלק ב׳", set_global_number: 2 },
      { barcode: "s3", title: "סט", set_name: "סט", sub_series: "מועד", volume: "חלק ג׳", set_global_number: 3 },
      { barcode: "s45", title: "סט", set_name: "סט", sub_series: "מועד", volume: "חלק ד׳–ה׳", set_global_number: 4, set_global_end: 5 },
      { barcode: "s6", title: "סט", set_name: "סט", sub_series: "מועד", volume: "חלק ו׳", set_global_number: 6 },
    ];
    assert.deepEqual(computeMissingSetSlots(subSeriesCombined, "סט"), []);
  });

  it("displays range prefixParts (ד׳–ה׳) in bookDisplayLayout while keeping combined Tashbetz clean", () => {
    const rangedSub = formatBookDisplayParts({
      title: "משנה תורה",
      set_name: "משנה תורה",
      sub_series: "זרעים",
      volume: "חלק א׳",
      set_global_number: 4,
      set_global_end: 5,
    });
    assert.deepEqual(rangedSub.prefixParts, ["ד׳–ה׳"]);
    assert.deepEqual(rangedSub.headerParts, ["זרעים (חלק א׳)"]);

    const bareRanged = formatBookDisplayParts({
      title: "אגרות משה",
      set_name: "אגרות משה",
      set_global_number: 4,
      set_global_end: 5,
    });
    assert.deepEqual(bareRanged.prefixParts, ["ד׳–ה׳"]);

    const tashbetzRange = formatBookDisplayParts({
      title: "ספר התשב״ץ",
      set_name: "ספר התשב״ץ",
      volume: "חלק ג׳–ד׳",
      set_global_number: 2,
      set_global_end: 3,
    });
    assert.deepEqual(tashbetzRange.prefixParts, []);
    assert.deepEqual(tashbetzRange.headerParts, ["חלק ג׳–ד׳"]);
  });
});
