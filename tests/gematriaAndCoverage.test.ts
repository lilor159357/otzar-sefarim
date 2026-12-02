import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  hebrewGematriya,
  numberToHebrewGematriya,
  torahNaturalVolumeRank,
} from "../shared/torah/gematriaAndCanon.ts";
import {
  extractQueryCoverageTargets,
  formatHebrewNumeralWithPunctuation,
  isCanonicalHebrewNumeralLetters,
  matchCoverageRange,
  normalizeCoverageRange,
  parseCoverageRanges,
  parseHebrewOrArabicNumber,
} from "../shared/torah/coverageParsing.ts";

describe("Gematria & Hebrew numerals (1–999)", () => {
  it("computes basic gematria and ignores geresh/gershayim and spaces", () => {
    assert.equal(hebrewGematriya("א"), 1);
    assert.equal(hebrewGematriya("א'"), 1);
    assert.equal(hebrewGematriya("ס\"ה"), 65);
    assert.equal(hebrewGematriya("ק״כ"), 120);
    assert.equal(hebrewGematriya("תת\"ל"), 830);
    assert.equal(hebrewGematriya("תתקצ״ט"), 999);
    assert.equal(hebrewGematriya("abc"), 0);
  });

  it("formats numbers 1–999 including 15/16 and 800–999", () => {
    assert.equal(numberToHebrewGematriya(15), "טו");
    assert.equal(numberToHebrewGematriya(16), "טז");
    assert.equal(numberToHebrewGematriya(800), "תת");
    assert.equal(numberToHebrewGematriya(830), "תתל");
    assert.equal(numberToHebrewGematriya(850), "תתנ");
    assert.equal(numberToHebrewGematriya(999), "תתקצט");
    assert.equal(formatHebrewNumeralWithPunctuation(1), "א'");
    assert.equal(formatHebrewNumeralWithPunctuation(830), "תת\"ל");
    assert.equal(formatHebrewNumeralWithPunctuation(999), "תתקצ\"ט");
  });

  it("validates canonical Hebrew numeral letters", () => {
    assert.equal(isCanonicalHebrewNumeralLetters("א"), true);
    assert.equal(isCanonicalHebrewNumeralLetters("תתל"), true);
    assert.equal(isCanonicalHebrewNumeralLetters("טו"), true);
    assert.equal(isCanonicalHebrewNumeralLetters("ך"), false);
    assert.equal(isCanonicalHebrewNumeralLetters("שלום"), false);
  });
});

describe("Non-numeral Hebrew word guards & coverage ranges", () => {
  it("protects common Hebrew words (עד, של, על, רב, נח) unless explicitly punctuated or after unit", () => {
    for (const word of ["עד", "של", "על", "רב", "נח"]) {
      assert.equal(parseHebrewOrArabicNumber(word), 0, `expected "${word}" without context to return 0`);
      assert.equal(
        parseHebrewOrArabicNumber(word, { hasNumericContext: true, afterExplicitUnit: false }),
        0,
        `expected "${word}" without explicit unit/gershayim to return 0`
      );
    }
    assert.equal(parseHebrewOrArabicNumber("ע\"ד"), 74);
    assert.equal(parseHebrewOrArabicNumber("ר\"ב"), 202);
    assert.equal(parseHebrewOrArabicNumber("נח", { hasNumericContext: true, afterExplicitUnit: true }), 58);
  });

  it("does not mangle descriptive Hebrew coverage text like \"אורח חיים חלק א'\"", () => {
    assert.equal(normalizeCoverageRange("אורח חיים חלק א'"), "אורח חיים חלק א'");
    assert.equal(normalizeCoverageRange("אורח חיים חלק א׳", "siman"), "אורח חיים חלק א'");
    assert.equal(parseCoverageRanges("אורח חיים").length, 0);
  });

  it("normalizes numeric and 800-999 coverage ranges cleanly", () => {
    assert.equal(normalizeCoverageRange("סימנים 1-120"), "סימנים א'-ק\"כ");
    assert.equal(normalizeCoverageRange("דפים 2-36"), "דפים ב'-ל\"ו");
    assert.equal(normalizeCoverageRange("800-830"), "ת\"ת-תת\"ל");
    assert.equal(normalizeCoverageRange("סימן 830"), "סימן תת\"ל");
    assert.equal(normalizeCoverageRange("1-15", "siman"), "סימנים א'-ט\"ו");
  });

  it("matches coverage query targets accurately", () => {
    const siman65 = extractQueryCoverageTargets("סימן 65");
    assert.equal(siman65.length, 1);
    assert.equal(siman65[0].unit, "siman");
    assert.equal(siman65[0].value, 65);

    const hit = matchCoverageRange("סימנים א'-ק\"כ", siman65);
    assert.ok(hit?.matched);
    assert.equal(hit.value, 65);

    const wrongUnit = matchCoverageRange("דפים ב'-ל\"ו", extractQueryCoverageTargets("סימן 10"));
    assert.equal(wrongUnit, null);
  });

  it("ranks canonical Torah names before bare gematriya collisions in volume sorting", () => {
    assert.ok(torahNaturalVolumeRank("שבת") >= 100000);
    assert.ok(torahNaturalVolumeRank("בראשית") >= 100000);
  });
});
