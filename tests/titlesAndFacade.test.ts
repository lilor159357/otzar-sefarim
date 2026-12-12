import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as facade from "../shared/torah/volumeAndCoverage.ts";
import * as gematriaAndCanon from "../shared/torah/gematriaAndCanon.ts";
import * as setSorting from "../shared/torah/setSorting.ts";
import * as coverageParsing from "../shared/torah/coverageParsing.ts";
import * as coverageInference from "../shared/torah/coverageInference.ts";
import * as bookDisplayLayout from "../shared/torah/bookDisplayLayout.ts";
import * as multiFieldNormalizers from "../shared/torah/multiFieldNormalizers.ts";
import * as cabinetCapacity from "../shared/torah/cabinetCapacity.ts";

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
      ["הלכה", 'שו"ת']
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
    assert.deepEqual(desk.headerParts, ["חלק א'"]);
    assert.ok(desk.subtitleParts.includes("סט: משנה ברורה"));
    assert.ok(desk.subtitleParts.includes("מהדורה: מבוארת"));

    const mobList = bookDisplayLayout.formatBookDisplayParts(book, [book], null, { mode: "mobile_list" });
    assert.deepEqual(mobList.headerParts, ["חלק א'"]);
    assert.equal(mobList.subtitleParts.some((s) => s.startsWith("סט:")), false);

    const layout = bookDisplayLayout.sanitizeBookDisplayLayoutConfig({
      global: {
        customized: true,
        headerFields: ["volume", "sub_series"],
        subtitleFields: ["coverage_range", "edition"],
      },
      setOverrides: {
        "משנה ברורה": {
          setName: "משנה ברורה",
          headerFields: ["coverage_range"],
          subtitleFields: ["volume"],
        },
      },
    });
    const overridden = bookDisplayLayout.formatBookDisplayParts(book, [book], layout);
    assert.equal(overridden.source, "set_override");
    assert.deepEqual(overridden.headerParts, [`סימנים א'-קכ"ז`]);
    assert.deepEqual(overridden.subtitleParts, ["חלק א'"]);
  });

  it("shows global volume label in auto mode without duplicating explicit volume or title === sub_series", () => {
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
    assert.deepEqual(deskMoed.headerParts, ["חלק א׳"]);
    assert.ok(deskMoed.subtitleParts.includes("מועד"));
    assert.ok(deskMoed.subtitleParts.includes("כרך ג׳ בסט"));

    const deskMoedInTitle = bookDisplayLayout.formatBookDisplayParts(moedPart1InTitle, [moedPart1InTitle, moedPart2], null, { mode: "desktop" });
    assert.deepEqual(deskMoedInTitle.headerParts, []);
    assert.ok(deskMoedInTitle.subtitleParts.includes("כרך ג׳ בסט"));

    const mobMoed = bookDisplayLayout.formatBookDisplayParts(moedPart1, sameSet, null, { mode: "mobile_list" });
    assert.deepEqual(mobMoed.headerParts, ["חלק א׳"]);
    assert.ok(mobMoed.subtitleParts.includes("כרך ג׳ בסט"));

    // Do NOT duplicate "כרך ג׳ בסט" when volume is already "כרך ג׳"
    const directVol3 = {
      title: "אגרות משה",
      set_name: "אגרות משה",
      sub_series: "",
      volume: "כרך ג׳",
      set_global_number: 3,
      category: "שו״ת",
    };
    const deskDirect = bookDisplayLayout.formatBookDisplayParts(directVol3, [directVol3], null, { mode: "desktop" });
    assert.deepEqual(deskDirect.headerParts, ["כרך ג׳"]);
    assert.equal(deskDirect.subtitleParts.includes("כרך ג׳ בסט"), false);

    const mobDirect = bookDisplayLayout.formatBookDisplayParts(directVol3, [directVol3], null, { mode: "mobile_list" });
    assert.equal(mobDirect.subtitleParts.includes("כרך ג׳ בסט"), false);

    // Do NOT duplicate sub_series in subtitle if legacy book.title already equals sub_series
    const dupLegacy = {
      title: "נשים נזיקין",
      set_name: "משנה",
      sub_series: "נשים נזיקין",
      volume: "",
      set_global_number: 5,
      category: "משנה",
    };
    const deskDup = bookDisplayLayout.formatBookDisplayParts(dupLegacy, [dupLegacy], null, { mode: "desktop" });
    assert.equal(deskDup.subtitleParts.includes("נשים נזיקין"), false);
    assert.ok(deskDup.subtitleParts.includes("כרך ה׳ בסט"));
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
});
