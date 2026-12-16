import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as bookDisplayLayout from "../shared/torah/bookDisplayLayout.ts";
import * as multiFieldNormalizers from "../shared/torah/multiFieldNormalizers.ts";
import * as coverageInference from "../shared/torah/coverageInference.ts";
import * as shelfSetRows from "../shared/torah/shelfSetRows.ts";
import { searchBooksOffline } from "../server/search/torahSearch.ts";

describe("Systemic display deduplication & ingestion normalization", () => {
  it("suppresses sub_series from headerParts and subtitleParts when title already ends with or includes sub_series", () => {
    const dashBook = {
      title: "סדרת פרשיות - פרשת לך לך",
      set_name: "סדרת פרשיות",
      sub_series: "פרשת לך לך",
      volume: "",
      set_global_number: 3,
      category: "תורה",
    };
    assert.equal(bookDisplayLayout.isSubSeriesAlreadyInTitle(dashBook.title, dashBook.sub_series), true);
    const deskDash = bookDisplayLayout.formatBookDisplayParts(dashBook, [dashBook], null, { mode: "desktop" });
    assert.deepEqual(deskDash.headerParts, []);
    assert.equal(deskDash.subtitleParts.includes("פרשת לך לך"), false);
    assert.deepEqual(deskDash.prefixParts, ["ג׳"]);

    const customSubtitleLayout = bookDisplayLayout.sanitizeBookDisplayLayoutConfig({
      global: {
        customized: true,
        prefixFields: ["set_global_number"],
        headerFields: [],
        subtitleFields: ["sub_series", "volume"],
        globalNumberFormat: "letter",
      },
      setOverrides: {},
    });
    const customSub = bookDisplayLayout.formatBookDisplayParts(dashBook, [dashBook], customSubtitleLayout, { mode: "desktop" });
    assert.deepEqual(customSub.subtitleParts, []);

    const enDashWithChapter = {
      title: "ביאור על אבות – שיעורים בפרק ד",
      set_name: "ביאור על אבות",
      sub_series: "שיעורים בפרק ד",
      volume: "",
      set_global_number: 4,
      category: "מחשבה",
    };
    const deskEnDash = bookDisplayLayout.formatBookDisplayParts(enDashWithChapter, [enDashWithChapter], null, { mode: "desktop" });
    assert.deepEqual(deskEnDash.headerParts, []);
    // Global number 4 matches "פרק ד" inside title/sub_series with no distinct internal volume -> hidden from prefixParts
    assert.deepEqual(deskEnDash.prefixParts, []);

    // Partial word match must NOT falsely suppress an unrelated sub_series
    assert.equal(bookDisplayLayout.isSubSeriesAlreadyInTitle("ספר המדע", "מד"), false);
  });

  it("deduplicates double/triple volume markers when sub_series embeds volume/part/chapter", () => {
    const redundantPair = {
      title: "הלכות חקלאות",
      set_name: "הלכות חקלאות",
      sub_series: "חלק ג (סדר זרעים) - זרעים חלק ג",
      volume: "ג׳",
      set_global_number: 3,
      category: "הלכה",
    };
    // Simplified direct case: sub_series = "זרעים חלק ג", volume = "ג׳", set_global_number = 3
    const directCase = {
      title: "הלכות חקלאות",
      set_name: "הלכות חקלאות",
      sub_series: "זרעים חלק ג",
      volume: "ג׳",
      set_global_number: 3,
      category: "הלכה",
    };
    const parts = bookDisplayLayout.formatBookDisplayParts(directCase, [directCase, redundantPair], null, { mode: "desktop" });
    assert.deepEqual(parts.headerParts, ["זרעים חלק ג"]);
    assert.deepEqual(parts.prefixParts, []);

    // Separate internal volume (e.g. "חלק א׳") under global volume 3 MUST still preserve prefixParts "ג׳"
    const distinctInternal = {
      title: "סדרה כללית",
      set_name: "סדרה כללית",
      sub_series: "מועד",
      volume: "חלק א׳",
      set_global_number: 3,
    };
    const distinctParts = bookDisplayLayout.formatBookDisplayParts(
      distinctInternal,
      [distinctInternal, { ...distinctInternal, volume: "חלק ב׳", set_global_number: 4 }],
      null,
      { mode: "desktop" }
    );
    assert.deepEqual(distinctParts.prefixParts, ["ג׳"]);
    assert.deepEqual(distinctParts.headerParts, ["מועד (חלק א׳)"]);
  });

  it("prevents duplicate global/volume numbering for swallowed titles (#101189) and clean single-volume sub_series (אבי עזרי)", () => {
    const swallowed101189 = {
      title: "נשים, קדושה",
      set_name: "אבי עזרי",
      sub_series: "נשים, קדושה",
      volume: "ב׳",
      set_global_number: 2,
      category: "רמב״ם",
    };
    const swallowedParts = bookDisplayLayout.formatBookDisplayParts(
      swallowed101189,
      [swallowed101189],
      null,
      { mode: "desktop" }
    );
    assert.deepEqual(swallowedParts.prefixParts, []);
    assert.deepEqual(swallowedParts.headerParts, ["ב׳"]);

    const cleanAviEzriVol1 = {
      title: "אבי עזרי",
      set_name: "אבי עזרי",
      sub_series: "מדע, אהבה",
      volume: "א׳",
      set_global_number: 1,
    };
    const cleanAviEzriVol2 = {
      title: "אבי עזרי",
      set_name: "אבי עזרי",
      sub_series: "נשים, קדושה",
      volume: "ב׳",
      set_global_number: 2,
    };
    const cleanParts = bookDisplayLayout.formatBookDisplayParts(
      cleanAviEzriVol2,
      [cleanAviEzriVol1, cleanAviEzriVol2],
      null,
      { mode: "desktop" }
    );
    assert.deepEqual(cleanParts.prefixParts, ["ב׳"]);
    assert.deepEqual(cleanParts.headerParts, ["נשים, קדושה"]);
  });

  it("splits trailing volume from sub_series and strips overlapping sub_series from title at ingestion", () => {
    const split1 = multiFieldNormalizers.splitTrailingVolumeFromSubSeries("זרעים חלק ג", "ג׳");
    assert.deepEqual(split1, { subSeries: "זרעים", volume: "חלק ג׳" });

    const split2 = multiFieldNormalizers.splitTrailingVolumeFromSubSeries("ספר המדע כרך א", "");
    assert.deepEqual(split2, { subSeries: "ספר המדע", volume: "כרך א׳" });

    // Distinct internal volume must not overwrite
    const splitDistinct = multiFieldNormalizers.splitTrailingVolumeFromSubSeries("אורח חיים חלק א", "ג׳");
    assert.deepEqual(splitDistinct, { subSeries: "אורח חיים חלק א", volume: "ג׳" });

    assert.equal(
      multiFieldNormalizers.stripOverlappingSubSeriesFromTitle("ביאור על אבות - שיעורים בפרק ד", "שיעורים בפרק ד", "ביאור על אבות"),
      "ביאור על אבות"
    );

    const normalizedRow = shelfSetRows.normalizeShelfSetVolumeRow(
      {
        title: "הלכות חקלאות - זרעים חלק ג",
        sub_series: "זרעים חלק ג",
        volume: "ג׳",
        set_global_number: 3,
      },
      { setName: "הלכות חקלאות", baseTitle: "הלכות חקלאות" }
    );
    assert.equal(normalizedRow.title, "");
    assert.equal(normalizedRow.sub_series, "זרעים");
    assert.equal(normalizedRow.volume, "חלק ג׳");

    const resolvedTitle = shelfSetRows.resolveShelfSetBookTitle({
      rowTitle: normalizedRow.title,
      setName: "הלכות חקלאות",
      baseTitle: "הלכות חקלאות",
      subSeries: normalizedRow.sub_series,
      volume: normalizedRow.volume,
      setGlobalNumber: 3,
    });
    assert.equal(resolvedTitle, "הלכות חקלאות");

    // Thematic series WITHOUT sub_series keeps its unique topical title (e.g. "שבת")
    const thematicRow = shelfSetRows.normalizeShelfSetVolumeRow(
      { title: "שבת", sub_series: "", volume: "", set_global_number: 1 },
      { setName: "סדרת הלכה יומית", baseTitle: "סדרת הלכה יומית" }
    );
    assert.equal(thematicRow.title, "שבת");
    assert.equal(
      shelfSetRows.resolveShelfSetBookTitle({
        rowTitle: thematicRow.title,
        setName: "סדרת הלכה יומית",
        baseTitle: "סדרת הלכה יומית",
        subSeries: thematicRow.sub_series,
        volume: thematicRow.volume,
      }),
      "שבת"
    );

    // deriveTitleFromSetTemplate returns clean stem without gluing sub_series into title
    assert.equal(
      coverageInference.deriveTitleFromSetTemplate({
        setName: "הלכות חקלאות",
        subSeries: "זרעים",
        volume: "חלק ג׳",
        coverageRange: "",
      }),
      "הלכות חקלאות"
    );
  });

  it("keeps sub_series searchable when books.title only stores clean set stem", () => {
    const cleanRow = {
      barcode: "1001",
      title: "סדרת פרשיות",
      set_name: "סדרת פרשיות",
      sub_series: "לך לך",
      author: "מחבר לדוגמה",
      volume: "",
      coverage_range: "",
      category: "תורה",
      normalized_search: "1001 סדרת פרשיות לך לך מחבר לדוגמה תורה",
    };
    const hits = searchBooksOffline([cleanRow], "לך לך");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].book.barcode, "1001");
  });

  it("maintains full Mobile parity for sub_series/volume display deduplication and search", async () => {
    const mobileVolPath = path.resolve(process.cwd(), "..", "OtzarSefarimMobile", "shared", "torah", "volumeAndCoverage.ts");
    const mobileLayoutPath = path.resolve(process.cwd(), "..", "OtzarSefarimMobile", "shared", "torah", "bookDisplayLayout.ts");
    const mobileSearchPath = path.resolve(process.cwd(), "..", "OtzarSefarimMobile", "src", "lib", "torahSearch.ts");
    if (!fs.existsSync(mobileVolPath) || !fs.existsSync(mobileLayoutPath) || !fs.existsSync(mobileSearchPath)) {
      return;
    }

    const mobileVol = await import(pathToFileURL(mobileVolPath).href);
    const mobileLayout = await import(pathToFileURL(mobileLayoutPath).href);
    const mobileSearch = await import(pathToFileURL(mobileSearchPath).href);

    assert.deepEqual(mobileVol.splitTrailingVolumeFromSubSeries("זרעים חלק ג", "ג׳"), {
      subSeries: "זרעים",
      volume: "חלק ג׳",
    });

    const sampleDup = {
      title: "סדרת פרשיות - לך לך",
      set_name: "סדרת פרשיות",
      sub_series: "לך לך",
      volume: "",
      set_global_number: 3,
      category: "תורה",
    };
    const listParts = mobileLayout.formatBookDisplayParts(sampleDup, [sampleDup], null, { mode: "mobile_list" });
    const detailParts = mobileLayout.formatBookDisplayParts(sampleDup, [sampleDup], null, { mode: "mobile_detail" });
    assert.deepEqual(listParts.headerParts, []);
    assert.deepEqual(detailParts.headerParts, []);
    assert.deepEqual(listParts.prefixParts, ["ג׳"]);

    const sampleDoubleVol = {
      title: "הלכות חקלאות",
      set_name: "הלכות חקלאות",
      sub_series: "זרעים חלק ג",
      volume: "ג׳",
      set_global_number: 3,
      category: "הלכה",
    };
    const dblParts = mobileLayout.formatBookDisplayParts(sampleDoubleVol, [sampleDoubleVol], null, { mode: "mobile_list" });
    assert.deepEqual(dblParts.headerParts, ["זרעים חלק ג"]);
    assert.deepEqual(dblParts.prefixParts, []);

    const mobileSwallowed = {
      title: "נשים, קדושה",
      set_name: "אבי עזרי",
      sub_series: "נשים, קדושה",
      volume: "ב׳",
      set_global_number: 2,
    };
    const mobileSwallowedParts = mobileLayout.formatBookDisplayParts(mobileSwallowed, [mobileSwallowed], null, { mode: "mobile_list" });
    assert.deepEqual(mobileSwallowedParts.prefixParts, []);
    assert.deepEqual(mobileSwallowedParts.headerParts, ["ב׳"]);

    const mobileCleanAviEzri = {
      title: "אבי עזרי",
      set_name: "אבי עזרי",
      sub_series: "נשים, קדושה",
      volume: "ב׳",
      set_global_number: 2,
    };
    const mobileCleanParts = mobileLayout.formatBookDisplayParts(mobileCleanAviEzri, [mobileCleanAviEzri], null, { mode: "mobile_list" });
    assert.deepEqual(mobileCleanParts.prefixParts, ["ב׳"]);
    assert.deepEqual(mobileCleanParts.headerParts, ["נשים, קדושה"]);

    const mobileHits = mobileSearch.searchMobileBooks(
      [
        {
          sync_id: "s1",
          barcode: "1001",
          title: "סדרת פרשיות",
          titles: ["סדרת פרשיות"],
          set_name: "סדרת פרשיות",
          sub_series: "לך לך",
          volume: "",
          coverage_range: "",
          author: "מחבר לדוגמה",
          authors: ["מחבר לדוגמה"],
          publisher: "",
          pub_year: "",
          edition: "",
          category: "תורה",
          categories: ["תורה"],
          tags: [],
          cabinet_code: "א",
          shelf_number: 1,
          status: "available",
          notes: "",
          normalized_search: "1001 סדרת פרשיות לך לך מחבר לדוגמה תורה",
        },
      ],
      "לך לך"
    );
    assert.equal(mobileHits.length, 1);
  });
});
