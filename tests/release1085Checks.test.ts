import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  formatBookDisplayParts,
  isVolumeRedundantWithGlobalRange,
  isVolumeAlreadyInTitle,
  detectSuspiciousCharsInBook,
} from "../shared/torah/volumeAndCoverage.ts";
import { normalizeShelfSetVolumeRow, resolveShelfSetBookTitle } from "../shared/torah/shelfSetRows.ts";
import { groupSetBySubSeries, groupSetVolumes } from "../client/src/lib/torahUtils.ts";
import { searchBooksOffline, type SearchableBook } from "../server/search/torahSearch.ts";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import { scanCatalogHierarchyAndAuthors } from "../server/maintenance/catalogHierarchyScanner.ts";
import type { BookRow } from "../client/src/types.ts";

describe("Release 1.0.85 display alignment & dedupe checks", () => {
  it("matches isVolumeRedundantWithGlobalRange strictly and preserves special labels", () => {
    assert.equal(isVolumeRedundantWithGlobalRange("חלק ראשון", 1, null), true);
    assert.equal(isVolumeRedundantWithGlobalRange("חלק א׳", 1, null), true);
    assert.equal(isVolumeRedundantWithGlobalRange("כרך ב׳", 2, null), true);
    assert.equal(isVolumeRedundantWithGlobalRange("חלק ג׳–ד׳", 3, 4), true);
    assert.equal(isVolumeRedundantWithGlobalRange("חלק ג׳–ד׳", 2, 3), false);
    assert.equal(isVolumeRedundantWithGlobalRange("חלק ג׳–ד׳", 3, null), false);
    assert.equal(isVolumeRedundantWithGlobalRange("מפתח", 5, null), false);
    assert.equal(isVolumeRedundantWithGlobalRange("מילואים", 1, null), false);
    assert.equal(isVolumeRedundantWithGlobalRange("★", 1, null), false);
  });

  it("handles real catalog edge cases (#101437, #101435, #101422, #101446, #101198, range 3..4)", async () => {
    // Range volume without sub_series -> prefixParts only
    const rangeBook = { title: "שו״ת דוגמה", set_name: "שו״ת דוגמה", sub_series: "", volume: "חלק ג׳–ד׳", set_global_number: 3, set_global_end: 4 };
    const rangeParts = formatBookDisplayParts(rangeBook, [rangeBook], null, { mode: "desktop" });
    assert.deepEqual(rangeParts.prefixParts, ["ג׳–ד׳"]);
    assert.deepEqual(rangeParts.headerParts, []);

    // #101437: sub_series matches secondary entry inside titles_json
    const b101437 = {
      title: "ילקוט מעם לועז",
      titles_json: JSON.stringify(["ילקוט מעם לועז", "מסכת אבות", "מסכת דרך ארץ זוטא"]),
      set_name: "ילקוט מעם לועז",
      sub_series: "מסכת אבות",
      volume: "",
      set_global_number: null,
    };
    const p1437 = formatBookDisplayParts(b101437, [b101437], null, { mode: "desktop" });
    assert.deepEqual(p1437.headerParts, []);

    // #101435 & #101422: trailing punctuated Hebrew numeral at end of title
    assert.equal(isVolumeAlreadyInTitle("מסכת אבות דרבי נתן עם ביאור מגן אבות א׳", "א׳"), true);
    assert.equal(isVolumeAlreadyInTitle("אבות לדור ב׳", "ב׳"), true);
    assert.equal(isVolumeAlreadyInTitle("אבות לדור ב", "ב׳"), false); // unpunctuated bare letter rejected

    // #101446 & #101447: single-sub-series set with volumes matching set_global_number -> no duplicate (חלק ב׳)
    const b1447 = { title: "אוצרות החכמה היהודית", set_name: "אוצרות החכמה היהודית", sub_series: "פרקי אבות", volume: "חלק א׳", set_global_number: 1 };
    const b1446 = { title: "אוצרות החכמה היהודית", set_name: "אוצרות החכמה היהודית", sub_series: "פרקי אבות", volume: "חלק ב׳", set_global_number: 2 };
    const p1446 = formatBookDisplayParts(b1446, [b1447, b1446], null, { mode: "desktop" });
    assert.deepEqual(p1446.prefixParts, ["ב׳"]);
    assert.deepEqual(p1446.headerParts, ["פרקי אבות"]);

    // #101198: bare coverage_range "ט'" already inside title "(ט׳)"
    const b1198 = { title: "אבן האזל - נשים, קדושה (ט׳)", set_name: "אבן האזל", sub_series: "", volume: "ט׳", set_global_number: null, coverage_range: "ט'" };
    const p1198 = formatBookDisplayParts(b1198, [b1198], null, { mode: "desktop" });
    assert.deepEqual(p1198.headerParts, []);
    assert.equal(p1198.subtitleParts.some((s) => /^ט[\x27׳]?$/.test(s.trim())), false);

    // Shelf-set title stripping happens BEFORE clearing redundant volume
    const normRow = normalizeShelfSetVolumeRow(
      { title: "תנא דבי אליהו רבה חלק ב׳", sub_series: "", volume: "חלק ב׳", set_global_number: 2 },
      { setName: "תנא דבי אליהו רבה" }
    );
    assert.equal(normRow.title, "");
    assert.equal(normRow.volume, "");
    assert.equal(
      resolveShelfSetBookTitle({
        rowTitle: "תנא דבי אליהו רבה חלק ב׳",
        setName: "תנא דבי אליהו רבה",
        subSeries: "",
        volume: "חלק ב׳",
        setGlobalNumber: 2,
      }),
      "תנא דבי אליהו רבה"
    );

    // Mobile parity when sibling repo is present
    const mobileLayoutPath = path.resolve("..", "OtzarSefarimMobile", "shared", "torah", "bookDisplayLayout.ts");
    if (fs.existsSync(mobileLayoutPath)) {
      const mobileLayout = await import(pathToFileURL(mobileLayoutPath).href);
      const mp1446 = mobileLayout.formatBookDisplayParts(b1446, [b1447, b1446], null, { mode: "mobile_list" });
      assert.deepEqual(mp1446.prefixParts, ["ב׳"]);
      assert.deepEqual(mp1446.headerParts, ["פרקי אבות"]);
      const mp1198 = mobileLayout.formatBookDisplayParts(b1198, [b1198], null, { mode: "mobile_detail" });
      assert.equal(mp1198.subtitleParts.some((s: string) => /^ט[\x27׳]?$/.test(s.trim())), false);
    }
  });

  it("groups and sorts Torah Shelemah sub-series by minGlobalNumber first and splits distinct global numbers", () => {
    const mk = (barcode: string, sub_series: string, gn: number | null): BookRow => ({
      id: Number(barcode),
      barcode,
      title: "תורה שלמה",
      set_name: "תורה שלמה",
      sub_series,
      volume: "",
      set_global_number: gn,
      set_global_end: null,
      author: "הרב מנחם מנדל כשר",
      publisher: "",
      category: "חומש",
      status: "available",
      tags: "[]",
    } as unknown as BookRow);

    const rows = [
      mk("10", "שלח", 39),
      mk("11", "משפטים", 19),
      mk("12", "משפטים", 17),
      mk("13", "משפטים", 18),
      mk("14", "בא", null),
      mk("15", "בא", 12),
      mk("16", "תרגומי התורה", 24),
      mk("17", "כתב התורה ואותיותיה", 29),
      mk("18", "לך לך", 3),
      mk("19", "נספח ללא מספר", null),
    ];

    const groups = groupSetVolumes(rows);
    const mishpatimGroups = groups.filter((g) => g.subSeriesLabel === "משפטים");
    assert.equal(mishpatimGroups.length, 3);
    assert.deepEqual(mishpatimGroups.map((g) => g.minGlobalNumber), [17, 18, 19]);
    assert.equal(mishpatimGroups[0].volumeLabel, "כרך י״ז");

    const boGroups = groups.filter((g) => g.subSeriesLabel === "בא");
    assert.equal(boGroups.length, 2);

    const sections = groupSetBySubSeries(rows);
    assert.deepEqual(
      sections.map((s) => s.subSeriesLabel),
      ["לך לך", "בא", "משפטים", "תרגומי התורה", "כתב התורה ואותיותיה", "שלח", "נספח ללא מספר"]
    );
  });

  it("detects suspicious characters across fields while allowing volume symbols", () => {
    const clean = detectSuspiciousCharsInBook({
      title: "שולחן ערוך (מכון המאור)",
      titles_json: JSON.stringify(["שולחן ערוך", "אורח חיים — ב״ח"]),
      volume: "✦",
      notes: "מהדורה חדשה, תשפ״ד. (Vol. 1)",
    });
    assert.equal(clean.length, 0);

    const dirty = detectSuspiciousCharsInBook({
      title: "ספר תקין",
      titles_json: JSON.stringify(["ספר תקין", "כותרת משנית مع عربي"]),
      volume: "★",
      notes: "תקלה OCR בקירילית: рот",
    });
    assert.deepEqual(dirty.map((f) => f.field), ["title", "notes"]);
    assert.equal(dirty[0].chars.some((c) => c.script === "ערבית"), true);
    assert.equal(dirty[1].chars.some((c) => c.script === "קירילית"), true);
  });

  it("returns ONLY exact barcode matches and tie-breaks equal-score set items with compareSetBooks", () => {
    const mk = (barcode: string, title: string, set_name: string, gn: number | null, notes = ""): SearchableBook => ({
      barcode,
      title,
      set_name,
      sub_series: "",
      volume: "",
      set_global_number: gn,
      set_global_end: null,
      author: "מחבר",
      publisher: "",
      category: "כללי",
      tags: "[]",
      normalized_search: `${barcode} ${title} ${notes}`,
      notes,
    });

    const books = [
      mk("1001", "ספר א", "סט", 1),
      mk("10012", "ספר ב", "סט", 2, "אזכור 1001"),
      mk("1002", "מנחת אשר", "שו״ת מנחת אשר", 10),
      mk("1003", "מנחת אשר", "שו״ת מנחת אשר", 2),
      mk("1004", "מנחת אשר", "שו״ת מנחת אשר", 1),
    ];

    const exact = searchBooksOffline(books, "1001");
    assert.deepEqual(exact.map((r) => r.book.barcode), ["1001"]);

    const setRes = searchBooksOffline(books, "מנחת אשר");
    assert.deepEqual(setRes.map((r) => r.book.set_global_number), [1, 2, 10]);
  });
});

describe("Local scanner #101456 title strip, redundant volume clear, and suspicious warnings", () => {
  let tmpDir = "";
  let db: DbClient;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-scan-1085-"));
    db = await openDatabase(path.join(tmpDir, "test.db"));
    initSchemaAndSeed(db);

    const ins = (barcode: string, title: string, setName: string, vol: string, gn: number | null, notes = "", titlesJson?: string) => {
      db.run(
        `INSERT INTO books (barcode, title, titles_json, set_name, sub_series, volume, set_global_number, author, authors_json, category, categories_json, tags, notes, status, barcode_status, sync_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', ?, ?, 'מחבר', '["מחבר"]', 'כללי', '["כללי"]', '[]', ?, 'available', 'assigned', ?, '2025-01-01', '2025-01-01')`,
        barcode, title, titlesJson ?? JSON.stringify([title]), setName, vol, gn, notes, `s-${barcode}`
      );
    };

    ins("101456", "תנא דבי אליהו רבה חלק ב׳", "תנא דבי אליהו רבה", "חלק ב׳", 2);
    ins("101457", "ספר נקי", "", "✦", null, "הערה עם ערבית ا וקירילית р");
  });

  after(() => {
    try { db?.close(); } catch {}
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("strips volume from title even without sub_series, clears redundant volume, and flags suspicious chars", () => {
    const scan = scanCatalogHierarchyAndAuthors(db);
    const byBarcode = new Map(scan.rows.map((r) => [r.barcode, r]));
    const r456 = byBarcode.get("101456");
    assert.ok(r456);
    assert.equal(r456.cells.title?.after, "תנא דבי אליהו רבה");
    assert.equal(r456.cells.volume?.after, "");

    assert.equal(byBarcode.has("101457"), false);
    const w457 = scan.suspiciousCharWarnings.find((w) => w.barcode === "101457");
    assert.ok(w457);
    assert.deepEqual(w457.findings.map((f) => f.field), ["notes"]);
  });
});
