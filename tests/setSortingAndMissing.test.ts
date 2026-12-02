import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  compareSetBooks,
  compareSetBooksByVolume,
  computeMissingSetSlots,
  makeMissingVolumeIgnoreKey,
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
