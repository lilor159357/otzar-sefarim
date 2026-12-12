import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  compareHebrewStrings,
  compareHebrewNumericStrings,
  torahSubSeriesRank,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  extractVolumeNumberIndex,
  compareSetBooks,
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  shouldSuppressSingleVolumeLabel,
  formatBookDisplayParts,
  DEFAULT_BOOK_DISPLAY_LAYOUT,
  type VolumeNotationRule,
} from "../shared/torah/volumeAndCoverage.ts";
import { compareCatalogBooks } from "../client/src/lib/torahUtils.ts";
import { sortDisplayBooks } from "../client/src/components/search/searchSortUtils.ts";
import type { BookRow } from "../client/src/types.ts";

function makeBook(overrides: Partial<BookRow>): BookRow {
  return {
    id: 1,
    barcode: "0001",
    title: "ספר בדיקה",
    author: "מחבר",
    publisher: "הוצאה",
    pub_year: "תשפ״ד",
    category: "תלמוד",
    set_name: "",
    sub_series: "",
    volume: "",
    volume_coverage: "",
    language: "he",
    status: "available",
    cabinet_id: 1,
    cabinet_code: "א",
    shelf_number: 1,
    notes: "",
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("Shared Torah sorting & caching parity", () => {
  it("keeps canonical Torah ordering across Shas, Chumash, Tur, Rambam, and Shulchan Aruch", () => {
    const chShuffled = ["דברים", "בראשית", "במדבר", "שמות", "ויקרא"];
    const chSorted = [...chShuffled].sort(torahNaturalVolumeSort);
    assert.deepEqual(chSorted, ["בראשית", "שמות", "ויקרא", "במדבר", "דברים"]);

    const shasRanks = ["ברכות", "שבת", "פסחים", "בבא קמא", "נדה"].map((t) => torahSubSeriesRank(t));
    for (let i = 1; i < shasRanks.length; i++) {
      assert.ok(shasRanks[i - 1] < shasRanks[i], `Expected ${shasRanks[i - 1]} < ${shasRanks[i]}`);
    }

    const rambamSubSeries = ["ספר מדע", "ספר אהבה", "ספר זמנים", "ספר נשים", "ספר קדושה", "ספר שופטים"];
    const rambamRanks = rambamSubSeries.map((s) => torahSubSeriesRank(s));
    for (let i = 1; i < rambamRanks.length; i++) {
      assert.ok(rambamRanks[i - 1] < rambamRanks[i], `Expected Rambam ${rambamRanks[i - 1]} < ${rambamRanks[i]}`);
    }
    const rambamVolOrder = ["מדע", "אהבה", "זמנים", "קדושה", "הפלאה"];
    assert.deepEqual([...rambamVolOrder].reverse().sort(torahNaturalVolumeSort), rambamVolOrder);

    const saOrder = ["אורח חיים", "יורה דעה", "אבן העזר", "חושן משפט"];
    assert.deepEqual(["חושן משפט", "אורח חיים", "אבן העזר", "יורה דעה"].sort(torahNaturalVolumeSort), saOrder);
  });

  it("extracts volume number indices identically across repeated calls and respects custom notation rules", () => {
    for (let i = 0; i < 3; i++) {
      assert.equal(extractVolumeNumberIndex("כרך ג׳"), 3);
      assert.equal(extractVolumeNumberIndex("חלק יב"), 12);
      assert.equal(extractVolumeNumberIndex("בבא בתרא"), null);
    }

    const rules: VolumeNotationRule[] = [
      { symbol: "פתיחה", rank: 0.5 },
      { symbol: "מפתח", rank: 99 },
    ];
    assert.equal(torahNaturalVolumeRank("מפתח", rules), 99);
    assert.ok(torahNaturalVolumeRank("מפתח", rules) > torahNaturalVolumeRank("חלק א"));
    assert.ok(torahNaturalVolumeRank("פתיחה", rules) < torahNaturalVolumeRank("כרך א", rules));
    // Default (no custom rules) must remain cached independently of custom rules
    assert.notEqual(torahNaturalVolumeRank("מפתח"), torahNaturalVolumeRank("מפתח", rules));
  });

  it("sorts catalog sets by sub_series and natural volume consistently", () => {
    const b1 = makeBook({ barcode: "1", title: "משנה ברורה", set_name: "משנה ברורה", sub_series: "אורח חיים", volume: "ג" });
    const b2 = makeBook({ barcode: "2", title: "משנה ברורה", set_name: "משנה ברורה", sub_series: "אורח חיים", volume: "א" });
    const b3 = makeBook({ barcode: "3", title: "משנה ברורה", set_name: "משנה ברורה", sub_series: "אורח חיים", volume: "ב" });
    const b4 = makeBook({ barcode: "4", title: "תלמוד בבלי", set_name: "ש״ס", sub_series: "ברכות", volume: "א" });

    assert.deepEqual(
      [b1, b2, b3, b4].sort((a, b) => compareCatalogBooks(a, b)).map((x) => x.barcode),
      ["2", "3", "1", "4"]
    );
    assert.deepEqual(
      [b1, b2, b3].sort(compareSetBooks).map((x) => x.barcode),
      ["2", "3", "1"]
    );
    assert.deepEqual(
      [b1, b2, b3].sort(compareCatalogBooksByVolume).map((x) => x.barcode),
      ["2", "3", "1"]
    );
    assert.deepEqual(
      [b1, b2, b3].sort(compareCatalogBooksByVolumeDesc).map((x) => x.barcode),
      ["1", "3", "2"]
    );
  });

  it("preserves single-volume suppression & display formatting with precomputed set metadata", () => {
    const identicalSet = [
      makeBook({ barcode: "10", title: "תלמוד בבלי ברכות", set_name: "ש״ס", sub_series: "ברכות", volume: "א" }),
      makeBook({ barcode: "11", title: "תלמוד בבלי שבת", set_name: "ש״ס", sub_series: "שבת", volume: "ב" }),
    ];
    // Multiple non-empty volumes in same set -> NOT suppressed
    assert.equal(shouldSuppressSingleVolumeLabel(identicalSet[0], identicalSet), false);

    const singleVolSameSubSeries = [
      makeBook({ barcode: "20", title: "שו״ע אורח חיים", set_name: "שו״ע", sub_series: "אורח חיים", volume: "א" }),
    ];
    assert.equal(shouldSuppressSingleVolumeLabel(singleVolSameSubSeries[0], singleVolSameSubSeries), true);

    const singleVolDifferent = [
      makeBook({ barcode: "30", title: "חומש בראשית", set_name: "מקראות גדולות", sub_series: "בראשית", volume: "א" }),
      makeBook({ barcode: "31", title: "חומש שמות", set_name: "מקראות גדולות", sub_series: "שמות", volume: "א" }),
    ];
    // Each sub_series has only 1 volume ("א") -> suppressed per sub_series
    assert.equal(shouldSuppressSingleVolumeLabel(singleVolDifferent[0], singleVolDifferent), true);
    const parts = formatBookDisplayParts(singleVolDifferent[0], singleVolDifferent, DEFAULT_BOOK_DISPLAY_LAYOUT, { mode: "desktop" });
    assert.ok(Array.isArray(parts.headerParts));
    assert.ok(Array.isArray(parts.subtitleParts));
  });

  it("compares Hebrew strings and numeric strings deterministically", () => {
    assert.ok(compareHebrewStrings("אבג", "בגד") < 0);
    assert.ok(compareHebrewNumericStrings("ארון 2", "ארון 10") < 0);
  });

  it("sorts and formats 1,200 catalog books rapidly", () => {
    const sets = ["ש״ס בבלי", "משנה ברורה", "רמב״ם", "טור", "שולחן ערוך"];
    const subs = ["ברכות", "שבת", "פסחים", "אורח חיים", "יורה דעה", "מדע", "אהבה"];
    const vols = ["א", "ב", "ג", "ד", "ה", "ו", "ז", "ח"];
    const bulk: BookRow[] = [];
    for (let i = 0; i < 1200; i++) {
      bulk.push(
        makeBook({
          id: i + 1,
          barcode: String(10000 + i),
          title: `${sets[i % sets.length]} ${subs[i % subs.length]}`,
          set_name: sets[i % sets.length],
          sub_series: subs[i % subs.length],
          volume: vols[i % vols.length],
          author: `מחבר ${(i % 40) + 1}`,
          cabinet_code: String.fromCharCode(0x05d0 + (i % 18)),
          shelf_number: (i % 6) + 1,
        })
      );
    }

    const bySet = new Map<string, BookRow[]>();
    for (const b of bulk) {
      const arr = bySet.get(b.set_name) || [];
      arr.push(b);
      bySet.set(b.set_name, arr);
    }

    const t0 = performance.now();
    const sorted = sortDisplayBooks(bulk, "torah_order");
    for (const b of sorted.slice(0, 120)) {
      formatBookDisplayParts(b, bySet.get(b.set_name), DEFAULT_BOOK_DISPLAY_LAYOUT, { mode: "desktop" });
    }
    const elapsed = performance.now() - t0;
    assert.equal(sorted.length, 1200);
    assert.ok(elapsed < 1000, `Expected 1,200-book sort+format under 1000ms, got ${elapsed.toFixed(1)}ms`);
  });
});
