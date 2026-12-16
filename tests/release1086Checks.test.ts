import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_DISPLAY_LAYOUT_RULE,
  formatBookDisplayParts,
  isPurePartOrVolumeSubSeries,
  isRedundantPureVolumeSubSeries,
} from "../shared/torah/volumeAndCoverage.ts";
import { groupSetBySubSeries } from "../client/src/lib/torahUtils.ts";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import { scanCatalogHierarchyAndAuthors } from "../server/maintenance/catalogHierarchyScanner.ts";
import type { BookRow } from "../client/src/types.ts";

describe("Release 1.0.86 pure-volume sub_series, format_size & flat layout checks", () => {
  it("detects pure part/volume sub_series strictly and ignores topical names", () => {
    assert.equal(isPurePartOrVolumeSubSeries("חלק ראשון", 1, null), true);
    assert.equal(isPurePartOrVolumeSubSeries("חלק שני", 2, null), true);
    assert.equal(isPurePartOrVolumeSubSeries("כרך א", 1, null), true);
    assert.equal(isPurePartOrVolumeSubSeries("כרך ב׳", 2, null), true);
    assert.equal(isPurePartOrVolumeSubSeries('ח"ג', 3, null), true);
    assert.equal(isPurePartOrVolumeSubSeries("כרך ג׳–ד׳", 3, 4), true);

    // Mismatched or missing global number
    assert.equal(isPurePartOrVolumeSubSeries("חלק ראשון", 2, null), false);
    assert.equal(isPurePartOrVolumeSubSeries("חלק ראשון", null, null), false);

    // Topical sub-series without unit prefix must NEVER be treated as pure volume
    assert.equal(isPurePartOrVolumeSubSeries("שמיני", 8, null), false);
    assert.equal(isPurePartOrVolumeSubSeries("בראשית", 1, null), false);
    assert.equal(isPurePartOrVolumeSubSeries("ראשון לציון", 1, null), false);
    assert.equal(isPurePartOrVolumeSubSeries("ד׳", 4, null), false);
    assert.equal(isPurePartOrVolumeSubSeries("פרק ד", 4, null), false);
    assert.equal(isPurePartOrVolumeSubSeries("סדר מועד חלק א", 1, null), false);
  });

  it("renders Minchat Asher #100781-100783 as prefix-only even before DB cleanup (Desktop & Mobile parity)", async () => {
    const minchatSet = [
      { title: 'שו"ת מנחת אשר', set_name: 'שו"ת מנחת אשר', sub_series: "חלק ראשון", volume: "א'", set_global_number: 1, set_global_end: null },
      { title: 'שו"ת מנחת אשר', set_name: 'שו"ת מנחת אשר', sub_series: "חלק שני", volume: "ב'", set_global_number: 2, set_global_end: null },
      { title: 'שו"ת מנחת אשר', set_name: 'שו"ת מנחת אשר', sub_series: "חלק שלישי", volume: "ג'", set_global_number: 3, set_global_end: null },
    ];
    for (const [idx, expected] of ["א׳", "ב׳", "ג׳"].entries()) {
      const res = formatBookDisplayParts(minchatSet[idx], minchatSet, null, { mode: "desktop" });
      assert.deepEqual(res.prefixParts, [expected]);
      assert.deepEqual(res.headerParts, []);
    }

    // Protected 2-level set: שו״ת עטרת פז (gn: null)
    const ateretNull = [
      { title: 'שו"ת עטרת פז', set_name: 'שו"ת עטרת פז', sub_series: "חלק ראשון", volume: "כרך א׳", set_global_number: null },
      { title: 'שו"ת עטרת פז', set_name: 'שו"ת עטרת פז', sub_series: "חלק ראשון", volume: "כרך ב׳", set_global_number: null },
    ];
    const ateretRes = formatBookDisplayParts(ateretNull[1], ateretNull, null, { mode: "desktop" });
    assert.deepEqual(ateretRes.prefixParts, []);
    assert.ok(ateretRes.headerParts.some((h) => h.includes("חלק ראשון")));

    // Protected synthetic 2-level set WITH gn: 1, 2
    const twoLevelWithGn = [
      { title: "ספר דוגמה", set_name: "ספר דוגמה", sub_series: "חלק ראשון", volume: "כרך א׳", set_global_number: 1 },
      { title: "ספר דוגמה", set_name: "ספר דוגמה", sub_series: "חלק ראשון", volume: "כרך ב׳", set_global_number: 2 },
    ];
    assert.equal(isRedundantPureVolumeSubSeries(twoLevelWithGn[0], twoLevelWithGn), false);
    assert.equal(isRedundantPureVolumeSubSeries(twoLevelWithGn[1], twoLevelWithGn), false);

    // Mobile body parity check
    const desktopLayoutPath = path.resolve("shared/torah/bookDisplayLayout.ts");
    const mobileLayoutPath = path.resolve("../OtzarSefarimMobile/shared/torah/bookDisplayLayout.ts");
    if (fs.existsSync(mobileLayoutPath)) {
      const marker = "export type DisplayFieldKey =";
      const dBody = fs.readFileSync(desktopLayoutPath, "utf8").split(marker)[1];
      const mBody = fs.readFileSync(mobileLayoutPath, "utf8").split(marker)[1];
      assert.equal(mBody, dBody, "Mobile bookDisplayLayout.ts body must match Desktop verbatim");

      const mobileMod = await import(pathToFileURL(mobileLayoutPath).href);
      const mRes = mobileMod.formatBookDisplayParts(minchatSet[0], minchatSet, null, { mode: "mobile_list" });
      assert.deepEqual(mRes.prefixParts, ["א׳"]);
      assert.deepEqual(mRes.headerParts, []);
    }
  });

  it("omits format_size from DEFAULT_DISPLAY_LAYOUT_RULE and auto subtitleParts", () => {
    assert.equal(DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields.includes("format_size"), false);
    const res = formatBookDisplayParts(
      {
        title: "שאלות ותשובות מנחת פרי",
        category: 'שו"ת',
        edition: "מהדורה חדשה",
        pub_year: 2020,
        format_size: "רגיל",
        thickness_mm: 35,
      },
      [],
      null,
      { mode: "desktop" }
    );
    assert.equal(res.subtitleParts.some((p) => p.includes("רגיל")), false);
    assert.ok(res.subtitleParts.includes('שו"ת'));
  });

  it("uses flat layout for Torah Shleima (no explicit volumes) and boxed layout for Schottenstein", () => {
    const mkBook = (id: number, overrides: Partial<BookRow>): BookRow =>
      ({
        id,
        barcode: String(100000 + id),
        title: "ספר",
        titles_json: "[]",
        author: "",
        authors_json: "[]",
        category: "תורה",
        categories_json: "[]",
        set_name: "",
        sub_series: "",
        volume: "",
        set_global_number: null,
        set_global_end: null,
        coverage_range: "",
        status: "available",
        cabinet_id: 1,
        cabinet_code: "א-1",
        shelf_number: 1,
        ...overrides,
      }) as BookRow;

    const torahShleima = [
      mkBook(1, { set_name: "תורה שלמה", sub_series: "בא", set_global_number: 12 }),
      mkBook(2, { set_name: "תורה שלמה", sub_series: "בא", set_global_number: null }),
      mkBook(3, { set_name: "תורה שלמה", sub_series: "משפטים", set_global_number: 17 }),
      mkBook(4, { set_name: "תורה שלמה", sub_series: "משפטים", set_global_number: 18 }),
      mkBook(5, { set_name: "תורה שלמה", sub_series: "משפטים", set_global_number: 19 }),
    ];
    const tsSections = groupSetBySubSeries(torahShleima, []);
    const tsBoxed = tsSections.some(
      (s) => Boolean(s.subSeriesLabel) && s.volumes.length > 1 && s.volumes.some((v) => v.hasExplicitVolume)
    );
    assert.equal(tsBoxed, false);

    const schottenstein = [
      mkBook(10, { set_name: "תלמוד בבלי (שוטנשטיין)", sub_series: "מסכת נזיר", volume: "כרך א׳", set_global_number: 35 }),
      mkBook(11, { set_name: "תלמוד בבלי (שוטנשטיין)", sub_series: "מסכת נזיר", volume: "כרך ב׳", set_global_number: 36 }),
    ];
    const scSections = groupSetBySubSeries(schottenstein, []);
    const scBoxed = scSections.some(
      (s) => Boolean(s.subSeriesLabel) && s.volumes.length > 1 && s.volumes.some((v) => v.hasExplicitVolume)
    );
    assert.equal(scBoxed, true);
  });

  describe("scanCatalogHierarchyAndAuthors pure-volume sub_series rule", () => {
    let tmpDir: string;
    let db: DbClient;

    before(async () => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-1086-"));
      db = await openDatabase(path.join(tmpDir, "test.db"));
      initSchemaAndSeed(db);
      db.run("DELETE FROM books");
      const now = new Date().toISOString();
      const ins = (bc: string, title: string, setName: string, sub: string, vol: string, gn: number | null) => {
        db.run(
          `INSERT INTO books (barcode, title, titles_json, set_name, sub_series, volume, set_global_number, author, authors_json, category, categories_json, tags, notes, status, barcode_status, sync_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, '', '[]', 'כללי', '["כללי"]', '', '', 'available', 'official', ?, ?, ?)`,
          bc, title, JSON.stringify([title]), setName, sub, vol, gn, `sync-${bc}`, now, now
        );
      };
      // Safe to clear (6 rows)
      ins("100781", 'שו"ת מנחת אשר', 'שו"ת מנחת אשר', "חלק ראשון", "א'", 1);
      ins("100782", 'שו"ת מנחת אשר', 'שו"ת מנחת אשר', "חלק שני", "ב'", 2);
      ins("100783", 'שו"ת מנחת אשר', 'שו"ת מנחת אשר', "חלק שלישי", "ג'", 3);
      ins("101070", "רמב״ם מדויק (שילת)", "רמב״ם מדויק (שילת)", "כרך א", "כרך א׳", 1);
      ins("101071", "רמב״ם מדויק (שילת)", "רמב״ם מדויק (שילת)", "כרך ב", "כרך ב׳", 2);
      ins("100938", "קובץ תשובות הרמב״ם ואגרותיו", "קובץ תשובות הרמב״ם ואגרותיו", "חלק ראשון", "", 1);
      // Must stay protected
      ins("100892", "שו״ת עטרת פז", "שו״ת עטרת פז", "חלק ראשון", "כרך ב׳", null);
      ins("100893", "שו״ת עטרת פז", "שו״ת עטרת פז", "חלק ראשון", "כרך א׳", null);
      ins("109001", "סט דו-שלבי", "סט דו-שלבי", "חלק ראשון", "כרך א׳", 1);
      ins("109002", "סט דו-שלבי", "סט דו-שלבי", "חלק ראשון", "כרך ב׳", 2);
      ins("109003", "פירוש על התורה", "פירוש על התורה", "שמיני", "", 8);
    });

    after(() => {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it("clears redundant pure-volume sub_series & volume while protecting 2-level sets and topical sub_series", () => {
      const scan = scanCatalogHierarchyAndAuthors(db, { includeAuthorUnification: false });
      const byBarcode = new Map(scan.rows.map((r) => [r.barcode, r]));

      for (const bc of ["100781", "100782", "100783", "101070", "101071"]) {
        const row = byBarcode.get(bc);
        assert.ok(row, `Expected barcode ${bc} in scan preview`);
        assert.equal(row.cells.sub_series?.after, "");
        assert.equal(row.cells.volume?.after, "");
      }

      const r938 = byBarcode.get("100938");
      assert.ok(r938, "Expected 100938 in scan preview");
      assert.equal(r938.cells.sub_series?.after, "");
      assert.equal("volume" in r938.cells, false);

      for (const protectedBc of ["100892", "100893", "109001", "109002", "109003"]) {
        assert.equal(byBarcode.has(protectedBc), false, `Barcode ${protectedBc} must NOT be modified`);
      }
    });
  });
});
