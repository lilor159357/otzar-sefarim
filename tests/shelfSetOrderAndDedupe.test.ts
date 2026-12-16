import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ensureRowScanOrder,
  isRedundantGlobalVolumeMarker,
  normalizeShelfSetVolumeRow,
  resolveShelfSetBookTitle,
  reverseShelfSetRows,
  sortRowsByScanOrder,
} from "../shared/torah/shelfSetRows.ts";
import { compareSetBooks } from "../shared/torah/setSorting.ts";

describe("Shelf-set global number vs volume deduplication & scan order restoration", () => {
  it("clears redundant volume markers matching set_global_number when sub_series identifies the book", () => {
    assert.equal(isRedundantGlobalVolumeMarker("ז׳", "משפטים, שופטים", 7), true);
    assert.equal(isRedundantGlobalVolumeMarker("כרך א׳", "ספר המצוות, המדע", 1), true);
    assert.equal(isRedundantGlobalVolumeMarker("7", "משפטים, שופטים", 7), true);

    const rambamRow = normalizeShelfSetVolumeRow(
      {
        title: "",
        sub_series: "משפטים, שופטים",
        volume: "ז׳",
        set_global_number: 7,
        notes: "",
      },
      { setName: 'משנה תורה להרמב"ם (פרנקל)' }
    );
    assert.equal(rambamRow.volume, "");
    assert.equal(rambamRow.set_global_number, 7);
    assert.equal(rambamRow.sub_series, "משפטים, שופטים");

    const title = resolveShelfSetBookTitle({
      setName: 'משנה תורה להרמב"ם (פרנקל)',
      subSeries: "משפטים, שופטים",
      volume: "ז׳",
      setGlobalNumber: 7,
    });
    assert.equal(title, 'משנה תורה להרמב"ם (פרנקל)');
  });

  it("preserves internal sub-parts (חלק א׳), differing internal indices, empty-sub_series sets, and symbolic markers", () => {
    // Same index (1 === 1) but explicit "חלק א׳" inside sub_series
    const mbPart1 = normalizeShelfSetVolumeRow({
      sub_series: "אורח חיים",
      volume: "חלק א׳",
      set_global_number: 1,
    });
    assert.equal(mbPart1.volume, "חלק א׳");

    // Different internal index (א׳ inside מועד vs global כרך ג׳)
    const moedPart1 = normalizeShelfSetVolumeRow({
      sub_series: "מועד",
      volume: "א׳",
      set_global_number: 3,
    });
    assert.equal(moedPart1.volume, "א׳");

    // Empty sub_series with matching set_global_number: clear redundant "כרך ג׳"
    const igrotVol3 = normalizeShelfSetVolumeRow({
      sub_series: "",
      volume: "כרך ג׳",
      set_global_number: 3,
    });
    assert.equal(igrotVol3.volume, "");

    // Symbolic marker "*"
    const sym = normalizeShelfSetVolumeRow({
      sub_series: "הלכות שבת",
      volume: "*",
      set_global_number: 1,
    });
    assert.equal(sym.volume, "*");
  });

  it("restores exact original physical shelf order after toggling to Torah order and back", () => {
    const initialShelfRows = [
      { sub_series: "משפטים, שופטים", volume: "", set_global_number: 7, scanOrder: 0 },
      { sub_series: "ספר המצוות, המדע", volume: "", set_global_number: 1, scanOrder: 1 },
      { sub_series: "טהרה, נזיקין, קנין", volume: "", set_global_number: 6, scanOrder: 2 },
      { sub_series: "הפלאה, זרעים", volume: "", set_global_number: 4, scanOrder: 3 },
      { sub_series: "נשים, קדושה", volume: "", set_global_number: 3, scanOrder: 4 },
      { sub_series: "אהבה, זמנים", volume: "", set_global_number: 2, scanOrder: 5 },
      { sub_series: "עבודה, קרבנות", volume: "", set_global_number: 5, scanOrder: 6 },
    ];

    // Toggle to Torah order
    const torahSorted = ensureRowScanOrder(initialShelfRows).sort((a, b) => compareSetBooks(a, b));
    assert.deepEqual(
      torahSorted.map((r) => r.set_global_number),
      [1, 2, 3, 4, 5, 6, 7]
    );

    // Toggle back to shelf standing order ("סדר מדף")
    const restoredShelf = sortRowsByScanOrder(torahSorted);
    assert.deepEqual(
      restoredShelf.map((r) => r.set_global_number),
      [7, 1, 6, 4, 3, 2, 5]
    );

    // Reverse updates scanOrder so toggling preserves reversed shelf order
    const reversed = reverseShelfSetRows(restoredShelf);
    assert.deepEqual(
      reversed.map((r) => r.set_global_number),
      [5, 2, 3, 4, 6, 1, 7]
    );
    const torahAgain = ensureRowScanOrder(reversed).sort((a, b) => compareSetBooks(a, b));
    assert.deepEqual(
      sortRowsByScanOrder(torahAgain).map((r) => r.set_global_number),
      [5, 2, 3, 4, 6, 1, 7]
    );
  });
});
