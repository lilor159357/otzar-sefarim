import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as bookDisplayLayout from "../shared/torah/bookDisplayLayout.ts";
import * as multiFieldNormalizers from "../shared/torah/multiFieldNormalizers.ts";
import * as coverageInference from "../shared/torah/coverageInference.ts";
import * as shelfSetRows from "../shared/torah/shelfSetRows.ts";
import * as gematriaAndCanon from "../shared/torah/gematriaAndCanon.ts";
import * as setSorting from "../shared/torah/setSorting.ts";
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
    assert.deepEqual(swallowedParts.prefixParts, ["ב׳"]);
    assert.deepEqual(swallowedParts.headerParts, []);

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
    assert.deepEqual(mobileSwallowedParts.prefixParts, ["ב׳"]);
    assert.deepEqual(mobileSwallowedParts.headerParts, []);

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

    // Mobile ordinal word parity (שו״ת מנחת אשר & false-positive guards)
    assert.equal(mobileVol.extractVolumeNumberIndex("חלק ראשון"), 1);
    assert.equal(mobileVol.extractVolumeNumberIndex("חלק שני"), 2);
    assert.equal(mobileVol.extractVolumeNumberIndex("חלק שמיני"), 8);
    assert.equal(mobileVol.extractVolumeNumberIndex("תורה שלמה - שמיני"), null);
    assert.equal(mobileVol.extractVolumeNumberIndex("ראשון לציון"), null);
    assert.equal(mobileVol.extractVolumeNumberIndex("בית שני"), null);
    assert.equal(mobileVol.isVolumeAlreadyInTitle("שו״ת יביע אומר חלק שני", "חלק ב׳"), true);
    assert.equal(mobileVol.isVolumeAlreadyInTitle("בית שני", "שני"), false);
    assert.equal(mobileVol.isVolumeAlreadyInTitle("תורה שלמה - שמיני", "חלק ח׳"), false);

    const minchatMobile = [
      { title: "שו״ת מנחת אשר", set_name: "שו״ת מנחת אשר", sub_series: "", volume: "חלק ראשון", set_global_number: 1 },
      { title: "שו״ת מנחת אשר", set_name: "שו״ת מנחת אשר", sub_series: "", volume: "חלק שני", set_global_number: 2 },
      { title: "שו״ת מנחת אשר", set_name: "שו״ת מנחת אשר", sub_series: "", volume: "חלק שלישי", set_global_number: 3 },
    ];
    const expectedMinchatPrefixes = ["א׳", "ב׳", "ג׳"];
    minchatMobile.forEach((b, i) => {
      const mParts = mobileLayout.formatBookDisplayParts(b, minchatMobile, null, { mode: "mobile_list" });
      assert.deepEqual(mParts.prefixParts, [expectedMinchatPrefixes[i]]);
      assert.deepEqual(mParts.headerParts, []);
    });
  });

  it("parses, sorts, deduplicates, and guards Hebrew ordinal volume words (ראשון..עשירי / ראשונה..עשירית)", () => {
    // 1. Direct ordinal parsing across masculine, feminine, and full/defective spellings
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("חלק ראשון"), 1);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("כרך שני"), 2);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("חלק שניה"), 2);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("חלק שנייה"), 2);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("שלישי"), 3);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("פרק שלישי"), 3);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("מחברת רביעית"), 4);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("חלק חמישי"), 5);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("חלק ששי"), 6);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("חלק שישית"), 6);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("שביעי"), 7);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("חלק שמיני"), 8);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("שער תשיעית"), 9);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("מהדורה עשירית"), 10);

    // 2. False-positive protection on multi-word titles and canonical Parasha names
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("תורה שלמה - שמיני"), null);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("שמיני"), null);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("ראשון לציון"), null);
    assert.equal(gematriaAndCanon.extractVolumeNumberIndex("בית שני"), null);

    // 3. Natural sorting ranks ordinals 1..10 in true numerical order (NOT Gematriya 360/557/740)
    const unsortedVols = [
      "חלק שמיני",
      "חלק שלישי",
      "חלק עשירי",
      "חלק שני",
      "חלק ששי",
      "חלק ראשון",
    ];
    assert.deepEqual(
      [...unsortedVols].sort(gematriaAndCanon.torahNaturalVolumeSort),
      ["חלק ראשון", "חלק שני", "חלק שלישי", "חלק ששי", "חלק שמיני", "חלק עשירי"]
    );
    const ordinalBooks = [
      { barcode: "3", title: "שו״ת מנחת אשר", volume: "חלק שלישי" },
      { barcode: "1", title: "שו״ת מנחת אשר", volume: "חלק ראשון" },
      { barcode: "2", title: "שו״ת מנחת אשר", volume: "חלק שני" },
      { barcode: "8", title: "שו״ת מנחת אשר", volume: "חלק שמיני" },
    ];
    assert.deepEqual(
      [...ordinalBooks].sort(setSorting.compareSetBooks).map((b) => b.barcode),
      ["1", "2", "3", "8"]
    );
    // Bare "שמיני" keeps Chumash order (after צו, before תזריע), not rank 8
    assert.deepEqual(
      ["תזריע", "שמיני", "צו"].sort(gematriaAndCanon.torahNaturalVolumeSort),
      ["צו", "שמיני", "תזריע"]
    );

    // 4. Display deduplication on שו״ת מנחת אשר ("חלק ראשון".."חלק שלישי" with set_global_number 1..3)
    const minchatAsher = [
      { title: "שו״ת מנחת אשר", set_name: "שו״ת מנחת אשר", sub_series: "", volume: "חלק ראשון", set_global_number: 1 },
      { title: "שו״ת מנחת אשר", set_name: "שו״ת מנחת אשר", sub_series: "", volume: "חלק שני", set_global_number: 2 },
      { title: "שו״ת מנחת אשר", set_name: "שו״ת מנחת אשר", sub_series: "", volume: "חלק שלישי", set_global_number: 3 },
    ];
    const expectedMinchatDeskPrefixes = ["א׳", "ב׳", "ג׳"];
    minchatAsher.forEach((book, i) => {
      const parts = bookDisplayLayout.formatBookDisplayParts(book, minchatAsher, null, { mode: "desktop" });
      assert.deepEqual(parts.prefixParts, [expectedMinchatDeskPrefixes[i]]);
      assert.deepEqual(parts.headerParts, []);
    });
    const minchatRedundantSub = {
      title: "שו״ת מנחת אשר",
      set_name: "שו״ת מנחת אשר",
      sub_series: "שו״ת מנחת אשר",
      volume: "חלק שני",
      set_global_number: 2,
    };
    const minchatSubParts = bookDisplayLayout.formatBookDisplayParts(minchatRedundantSub, [minchatRedundantSub], null, { mode: "desktop" });
    assert.deepEqual(minchatSubParts.prefixParts, ["ב׳"]);
    assert.deepEqual(minchatSubParts.headerParts, []);

    // 5. isVolumeAlreadyInTitle positive unit+ordinal cross-matching & false-positive safety
    assert.equal(coverageInference.isVolumeAlreadyInTitle("שו״ת יביע אומר חלק שני", "חלק שני"), true);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("שו״ת יביע אומר חלק שני", "חלק ב׳"), true);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("שו״ת יביע אומר חלק שני", "ב׳"), true);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("שו״ת יביע אומר חלק שני", "2"), true);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("שו״ת מנחת אשר - חלק א׳", "חלק ראשון"), true);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("חובות הלבבות (שער שני)", "ב׳"), true);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("ספר היצירה - פרק שלישי", "ג׳"), true);

    assert.equal(coverageInference.isVolumeAlreadyInTitle("בית שני", "שני"), false);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("בית שני", "ב׳"), false);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("בית שני", "חלק ב׳"), false);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("ראשון לציון", "ראשון"), false);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("ראשון לציון", "א׳"), false);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("ספר ראשון לציון", "א׳"), false);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("תורה שלמה - שמיני", "שמיני"), false);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("תורה שלמה - שמיני", "ח׳"), false);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("תורה שלמה - שמיני", "חלק ח׳"), false);

    // 6. Display guard for "תורה שלמה - שמיני" (כ״ח / ח׳) and "בית שני"
    const torahShelemaShemini = {
      title: "תורה שלמה - שמיני",
      set_name: "תורה שלמה",
      sub_series: "שמיני",
      volume: "",
      set_global_number: 28,
    };
    const tssParts = bookDisplayLayout.formatBookDisplayParts(torahShelemaShemini, [torahShelemaShemini], null, { mode: "desktop" });
    assert.deepEqual(tssParts.prefixParts, ["כ״ח"]);
    assert.deepEqual(tssParts.headerParts, []);

    const torahShelemaGn8 = { ...torahShelemaShemini, set_global_number: 8 };
    const tssParts8 = bookDisplayLayout.formatBookDisplayParts(torahShelemaGn8, [torahShelemaGn8], null, { mode: "desktop" });
    assert.deepEqual(tssParts8.prefixParts, ["ח׳"]);

    const bayitSheni = {
      title: "בית שני",
      set_name: "בית שני",
      sub_series: "",
      volume: "ב׳",
      set_global_number: 2,
    };
    const bayitParts = bookDisplayLayout.formatBookDisplayParts(bayitSheni, [bayitSheni], null, { mode: "desktop" });
    assert.deepEqual(bayitParts.prefixParts, ["ב׳"]);
    assert.deepEqual(bayitParts.headerParts, []);
  });
});
