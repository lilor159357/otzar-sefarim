import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as facade from "../shared/torah/volumeAndCoverage.ts";
import * as gematriaAndCanon from "../shared/torah/gematriaAndCanon.ts";
import * as setSorting from "../shared/torah/setSorting.ts";
import * as coverageParsing from "../shared/torah/coverageParsing.ts";
import * as coverageInference from "../shared/torah/coverageInference.ts";
import * as bookDisplayLayout from "../shared/torah/bookDisplayLayout.ts";
import * as multiFieldNormalizers from "../shared/torah/multiFieldNormalizers.ts";
import * as cabinetCapacity from "../shared/torah/cabinetCapacity.ts";
import * as suspiciousChars from "../shared/torah/suspiciousChars.ts";

describe("Rabbinic titles & unified author preference", () => {
  it("strips rabbinic honorific tokens in cleanRabbinicTitles", () => {
    assert.equal(multiFieldNormalizers.cleanRabbinicTitles("הרב משה פיינשטיין"), "משה פיינשטיין");
    assert.equal(
      multiFieldNormalizers.cleanRabbinicTitles('מרן הגאון רבי עובדיה יוסף זצ"ל'),
      "עובדיה יוסף"
    );
    assert.equal(
      multiFieldNormalizers.cleanRabbinicTitles('הרה"ג רבי שלמה זלמן אויערבאך זצוקללה"ה'),
      "שלמה זלמן אויערבאך"
    );
  });

  it("preserves הרב / רבי over bare names or trailing suffixes in pickPreferredUnifiedAuthorLabel", () => {
    assert.equal(
      multiFieldNormalizers.pickPreferredUnifiedAuthorLabel([
        ["משה פיינשטיין", 8],
        ["הרב משה פיינשטיין", 2],
        ['הרב משה פיינשטיין זצ"ל', 12],
      ]),
      "הרב משה פיינשטיין"
    );
    assert.equal(
      multiFieldNormalizers.pickPreferredUnifiedAuthorLabel([
        ["עקיבא איגר", 4],
        ["רבי עקיבא איגר", 1],
      ]),
      "רבי עקיבא איגר"
    );
  });
});

describe("Multi-value fields, title deduplication & display layout", () => {
  it("normalizes, parses, serializes, and joins authors/titles/categories", () => {
    assert.deepEqual(
      multiFieldNormalizers.normalizeAuthorsList([" הרב א ", "הרב א", "   ", "רבי ב"]),
      ["הרב א", "רבי ב"]
    );
    assert.deepEqual(
      multiFieldNormalizers.parseAuthorsJson('["הרב א","הרב ב"]', "fallback"),
      ["הרב א", "הרב ב"]
    );
    assert.deepEqual(
      multiFieldNormalizers.parseAuthorsJson("not-json", "מחבר יחיד"),
      ["מחבר יחיד"]
    );
    assert.equal(
      multiFieldNormalizers.joinTitlesDisplay(["שם ראשון", "שם שני"]),
      "שם ראשון · שם שני"
    );
    assert.deepEqual(
      multiFieldNormalizers.resolveBookTitles({ title: "ספר א", titles_json: '["ספר ב"]' }),
      ["ספר א", "ספר ב"]
    );
    assert.deepEqual(
      multiFieldNormalizers.resolveBookCategories({ category: "הלכה", categories_json: JSON.stringify(['שו"ת']) }),
      ["הלכה", "שו״ת"]
    );
  });

  it("strips overlapping volume suffixes and detects redundant titles without breaking composite works", () => {
    const stripped = multiFieldNormalizers.stripOverlappingVolumeFromTitle("משנה ברורה - חלק א'", "חלק א'");
    assert.equal(stripped.cleanedTitle, "משנה ברורה");
    assert.equal(stripped.matchedSuffix, "חלק א'");

    const overlap = multiFieldNormalizers.detectRedundantTitleOverlap(
      ["אגרות משה", "אגרות משה חלק א'"],
      { volume: "חלק א'" }
    );
    assert.equal(overlap.hasSuggestion, true);
    assert.deepEqual(overlap.cleanedTitles, ["אגרות משה"]);

    const distinct = multiFieldNormalizers.detectRedundantTitleOverlap([
      "תורת הבית",
      "משמרת הבית",
    ]);
    assert.equal(distinct.hasSuggestion, false);
    assert.deepEqual(distinct.cleanedTitles, ["תורת הבית", "משמרת הבית"]);
  });

  it("formats display parts across desktop, mobile, global custom, and set overrides", () => {
    const book = {
      title: "משנה ברורה",
      set_name: "משנה ברורה",
      sub_series: "אורח חיים",
      volume: "חלק א'",
      coverage_range: `סימנים א'-קכ"ז`,
      category: "הלכה",
      edition: "מבוארת",
    };

    const desk = bookDisplayLayout.formatBookDisplayParts(book, [book]);
    assert.equal(desk.source, "auto");
    assert.deepEqual(desk.prefixParts, []);
    assert.deepEqual(desk.headerParts, ["אורח חיים (חלק א')"]);
    assert.equal(desk.subtitleParts.includes("אורח חיים"), false);
    assert.ok(desk.subtitleParts.includes("סט: משנה ברורה"));
    assert.ok(desk.subtitleParts.includes("מהדורה: מבוארת"));

    const mobList = bookDisplayLayout.formatBookDisplayParts(book, [book], null, { mode: "mobile_list" });
    assert.deepEqual(mobList.prefixParts, []);
    assert.deepEqual(mobList.headerParts, ["אורח חיים (חלק א')"]);
    assert.equal(mobList.subtitleParts.some((s) => s.startsWith("סט:")), false);

    const layout = bookDisplayLayout.sanitizeBookDisplayLayoutConfig({
      global: {
        customized: true,
        prefixFields: ["set_global_number"],
        headerFields: ["volume", "sub_series"],
        subtitleFields: ["coverage_range", "edition"],
        globalNumberFormat: "chelek",
      },
      setOverrides: {
        "משנה ברורה": {
          setName: "משנה ברורה",
          prefixFields: [],
          headerFields: ["coverage_range"],
          subtitleFields: ["volume"],
        },
      },
    });
    const overridden = bookDisplayLayout.formatBookDisplayParts(book, [book], layout);
    assert.equal(overridden.source, "set_override");
    assert.deepEqual(overridden.prefixParts, []);
    assert.deepEqual(overridden.headerParts, [`סימנים א'-קכ"ז`]);
    assert.deepEqual(overridden.subtitleParts, ["חלק א'"]);
  });

  it("places short global number in prefixParts, pairs sub_series+volume, and handles edge cases cleanly", () => {
    const moedPart1 = {
      title: "ש״ס משניות",
      set_name: "ש״ס משניות",
      sub_series: "מועד",
      volume: "חלק א׳",
      set_global_number: 3,
      category: "משנה",
    };
    const moedPart1InTitle = {
      ...moedPart1,
      title: "ש״ס משניות - מועד (חלק א׳)",
    };
    const moedPart2 = {
      title: "ש״ס משניות",
      set_name: "ש״ס משניות",
      sub_series: "מועד",
      volume: "חלק ב׳",
      set_global_number: 4,
      category: "משנה",
    };
    const sameSet = [moedPart1, moedPart2];

    const deskMoed = bookDisplayLayout.formatBookDisplayParts(moedPart1, sameSet, null, { mode: "desktop" });
    assert.deepEqual(deskMoed.prefixParts, ["ג׳"]);
    assert.deepEqual(deskMoed.headerParts, ["מועד (חלק א׳)"]);
    assert.equal(deskMoed.subtitleParts.includes("מועד"), false);

    const deskMoedInTitle = bookDisplayLayout.formatBookDisplayParts(moedPart1InTitle, [moedPart1InTitle, moedPart2], null, { mode: "desktop" });
    assert.deepEqual(deskMoedInTitle.prefixParts, ["ג׳"]);
    assert.deepEqual(deskMoedInTitle.headerParts, []);

    const mobMoed = bookDisplayLayout.formatBookDisplayParts(moedPart1, sameSet, null, { mode: "mobile_list" });
    assert.deepEqual(mobMoed.prefixParts, ["ג׳"]);
    assert.deepEqual(mobMoed.headerParts, ["מועד (חלק א׳)"]);

    const mobDetailMoed = bookDisplayLayout.formatBookDisplayParts(moedPart1, sameSet, null, { mode: "mobile_detail" });
    assert.deepEqual(mobDetailMoed.prefixParts, ["ג׳"]);
    assert.deepEqual(mobDetailMoed.headerParts, ["מועד (חלק א׳)"]);

    // Combined range volumes without sub_series (e.g. Tashbetz חלק א׳–ב׳ / חלק ג׳–ד׳ with set_global_number=2) hide prefixParts
    const tashbetz = {
      title: "ספר התשב״ץ",
      set_name: "ספר התשב״ץ",
      sub_series: "",
      volume: "חלק ג׳–ד׳",
      set_global_number: 2,
      category: "שו״ת",
    };
    const deskTashbetz = bookDisplayLayout.formatBookDisplayParts(tashbetz, [tashbetz], null, { mode: "desktop" });
    assert.deepEqual(deskTashbetz.prefixParts, []);
    assert.deepEqual(deskTashbetz.headerParts, ["חלק ג׳–ד׳"]);
    assert.deepEqual(
      bookDisplayLayout.formatBookDisplayParts(tashbetz, [tashbetz], null, { mode: "mobile_list" }).prefixParts,
      []
    );

    // Same volume without sub_series (e.g. Igrot Moshe חלק א׳ + set_global_number=1) aligns to prefixParts
    const directVol1 = {
      title: "אגרות משה",
      set_name: "אגרות משה",
      sub_series: "",
      volume: "חלק א׳",
      set_global_number: 1,
      category: "שו״ת",
    };
    const deskDirectVol1 = bookDisplayLayout.formatBookDisplayParts(directVol1, [directVol1], null, { mode: "desktop" });
    assert.deepEqual(deskDirectVol1.prefixParts, ["א׳"]);
    assert.deepEqual(deskDirectVol1.headerParts, []);

    // Book with set_global_number ONLY (no volume, no sub_series) displays prefixParts clearly
    const globalOnly = {
      title: "אגרות משה",
      set_name: "אגרות משה",
      sub_series: "",
      volume: "",
      set_global_number: 4,
      category: "שו״ת",
    };
    const deskGlobalOnly = bookDisplayLayout.formatBookDisplayParts(globalOnly, [globalOnly], null, { mode: "desktop" });
    assert.deepEqual(deskGlobalOnly.prefixParts, ["ד׳"]);
    assert.deepEqual(deskGlobalOnly.headerParts, []);

    // sub_series + bare Hebrew letter volume="א׳" + set_global_number=1 still shows prefixParts & pairs header
    const zeraimBare = {
      title: "ש״ס משניות",
      set_name: "ש״ס משניות",
      sub_series: "זרעים",
      volume: "א׳",
      set_global_number: 1,
      category: "משנה",
    };
    const zeraim2 = { ...zeraimBare, volume: "ב׳", set_global_number: 2 };
    const moed1 = { ...zeraimBare, sub_series: "מועד", volume: "א׳", set_global_number: 3 };
    const deskZeraim = bookDisplayLayout.formatBookDisplayParts(zeraimBare, [zeraimBare, zeraim2, moed1], null, { mode: "desktop" });
    assert.deepEqual(deskZeraim.prefixParts, ["א׳"]);
    assert.deepEqual(deskZeraim.headerParts, ["זרעים (א׳)"]);
    // When the entire set has only one sub_series whose volumes strictly match set_global_number, avoid repeating (א׳)
    const deskZeraimSingleSub = bookDisplayLayout.formatBookDisplayParts(zeraimBare, [zeraimBare, zeraim2], null, { mode: "desktop" });
    assert.deepEqual(deskZeraimSingleSub.prefixParts, ["א׳"]);
    assert.deepEqual(deskZeraimSingleSub.headerParts, ["זרעים"]);

    // Do NOT duplicate sub_series in header/subtitle if legacy book.title already equals sub_series
    const dupLegacy = {
      title: "נשים נזיקין",
      set_name: "משנה",
      sub_series: "נשים נזיקין",
      volume: "",
      set_global_number: 5,
      category: "משנה",
    };
    const deskDup = bookDisplayLayout.formatBookDisplayParts(dupLegacy, [dupLegacy], null, { mode: "desktop" });
    assert.deepEqual(deskDup.prefixParts, ["ה׳"]);
    assert.deepEqual(deskDup.headerParts, []);
    assert.equal(deskDup.subtitleParts.includes("נשים נזיקין"), false);

    // isVolumeAlreadyInTitle handles space before keyword + short volume ("משנה ברורה חלק א'")
    assert.equal(coverageInference.isVolumeAlreadyInTitle("משנה ברורה חלק א'", "א'"), true);
    assert.equal(coverageInference.isVolumeAlreadyInTitle("משנה ברורה חלק א'", "חלק א'"), true);
    const titleAlreadyHasPart1 = {
      title: "משנה ברורה חלק א'",
      set_name: "משנה ברורה",
      sub_series: "",
      volume: "",
      set_global_number: 1,
      category: "הלכה",
    };
    assert.deepEqual(
      bookDisplayLayout.formatBookDisplayParts(titleAlreadyHasPart1, [titleAlreadyHasPart1], null, { mode: "desktop" }).prefixParts,
      []
    );

    // Custom global & per-set rules support chelek/kerech formats AND clean redundancy dedupe
    const customConfig = bookDisplayLayout.sanitizeBookDisplayLayoutConfig({
      global: {
        customized: true,
        prefixFields: ["set_global_number"],
        headerFields: ["sub_series", "volume"],
        subtitleFields: ["set_name", "category"],
        globalNumberFormat: "chelek",
      },
      setOverrides: {
        "משנה": {
          setName: "משנה",
          prefixFields: ["set_global_number"],
          headerFields: ["sub_series"],
          subtitleFields: ["set_name"],
          globalNumberFormat: "kerech",
        },
      },
    });
    const customMoed = bookDisplayLayout.formatBookDisplayParts(moedPart1, sameSet, customConfig, { mode: "desktop" });
    assert.deepEqual(customMoed.prefixParts, ["חלק ג׳"]);
    assert.deepEqual(customMoed.headerParts, ["מועד (חלק א׳)"]);

    // Custom global still filters redundant prefix on Tashbetz
    const customTashbetz = bookDisplayLayout.formatBookDisplayParts(tashbetz, [tashbetz], customConfig, { mode: "desktop" });
    assert.deepEqual(customTashbetz.prefixParts, []);
    assert.deepEqual(customTashbetz.headerParts, ["חלק ג׳–ד׳"]);

    // Per-set override respects kerech format & suppresses duplicate sub_series === title
    const customDup = bookDisplayLayout.formatBookDisplayParts(dupLegacy, [dupLegacy], customConfig, { mode: "desktop" });
    assert.deepEqual(customDup.prefixParts, ["כרך ה׳"]);
    assert.deepEqual(customDup.headerParts, []);
  });
});

describe("Facade volumeAndCoverage.ts 100% export parity", () => {
  it("re-exports exact references from all 7 modular shared/torah submodules", () => {
    const submodules: Array<{ name: string; mod: Record<string, unknown> }> = [
      { name: "gematriaAndCanon", mod: gematriaAndCanon },
      { name: "setSorting", mod: setSorting },
      { name: "coverageParsing", mod: coverageParsing },
      { name: "coverageInference", mod: coverageInference },
      { name: "bookDisplayLayout", mod: bookDisplayLayout },
      { name: "multiFieldNormalizers", mod: multiFieldNormalizers },
      { name: "cabinetCapacity", mod: cabinetCapacity },
      { name: "suspiciousChars", mod: suspiciousChars },
    ];

    const facadeRecord = facade as Record<string, unknown>;
    const missingFromFacade: string[] = [];
    for (const key of Object.keys(facadeRecord)) {
      const val = facadeRecord[key];
      assert.notEqual(val, undefined, `facade export "${key}" must not be undefined`);
      const match = submodules.find(({ mod }) => Object.prototype.hasOwnProperty.call(mod, key) && mod[key] === val);
      assert.ok(match, `facade export "${key}" does not strictly match any submodule export`);
    }

    const expectedKeys = [
      "hebrewGematriya",
      "numberToHebrewGematriya",
      "torahNaturalVolumeRank",
      "compareSetBooks",
      "compareSetBooksByVolume",
      "compareCatalogBooksByVolume",
      "parseHebrewOrArabicNumber",
      "normalizeCoverageRange",
      "computeMissingSetSlots",
      "formatBookDisplayParts",
      "cleanRabbinicTitles",
      "pickPreferredUnifiedAuthorLabel",
      "detectRedundantTitleOverlap",
      "computeCabinetCapacityMetrics",
    ];
    for (const k of expectedKeys) {
      if (!(k in facadeRecord)) missingFromFacade.push(k);
    }
    assert.deepEqual(missingFromFacade, []);
  });

  it("matches Mobile shared/torah range parsing, sorting, missing slots, and display layout parity when sibling repo exists", async () => {
    const mobileVolPath = path.resolve(process.cwd(), "..", "OtzarSefarimMobile", "shared", "torah", "volumeAndCoverage.ts");
    const mobileLayoutPath = path.resolve(process.cwd(), "..", "OtzarSefarimMobile", "shared", "torah", "bookDisplayLayout.ts");
    if (!fs.existsSync(mobileVolPath) || !fs.existsSync(mobileLayoutPath)) {
      return;
    }
    const mobileVol = await import(pathToFileURL(mobileVolPath).href);
    const mobileLayout = await import(pathToFileURL(mobileLayoutPath).href);

    assert.deepEqual(mobileVol.parseGlobalNumberRangeInput("ד-ה"), { start: 4, end: 5 });
    assert.equal(mobileVol.parseGlobalNumberRangeInput("א, ג"), null);
    assert.equal(mobileVol.formatHebrewGlobalRange(4, 5), "ד׳–ה׳");

    const sampleSet = [
      { barcode: "1", title: "סט", set_name: "סט", set_global_number: 1, set_global_end: null },
      { barcode: "2", title: "סט", set_name: "סט", set_global_number: 2, set_global_end: null },
      { barcode: "3", title: "סט", set_name: "סט", set_global_number: 3, set_global_end: null },
      { barcode: "45", title: "סט", set_name: "סט", set_global_number: 4, set_global_end: 5 },
      { barcode: "6", title: "סט", set_name: "סט", set_global_number: 6, set_global_end: null },
    ];
    assert.deepEqual(mobileVol.computeMissingSetSlots(sampleSet, "סט"), []);

    const mobileParts = mobileLayout.formatBookDisplayParts({
      title: "משנה תורה",
      set_name: "משנה תורה",
      sub_series: "מועד",
      volume: "חלק א׳",
      set_global_number: 4,
      set_global_end: 5,
    });
    assert.deepEqual(mobileParts.prefixParts, ["ד׳–ה׳"]);
    assert.deepEqual(mobileParts.headerParts, ["מועד (חלק א׳)"]);
  });
});
