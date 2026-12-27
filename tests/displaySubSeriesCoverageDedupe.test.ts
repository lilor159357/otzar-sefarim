import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { formatBookDisplayParts } from "../shared/torah/bookDisplayLayout.ts";

describe("isSingleSubSeriesVolumeRedundantWithGlobalPrefix with non-empty coverage_range", () => {
  it("suppresses redundant volume (including ordinal words) when set_name + single sub_series match set_global_number despite coverage_range", async () => {
    // Single-book set with ordinal volume "חלק שני" and non-empty coverage_range
    const kretiWithSet = {
      title: "כרתי ופלתי",
      set_name: "כרתי ופלתי",
      sub_series: "יורה דעה",
      volume: "חלק שני",
      set_global_number: 2,
      coverage_range: 'סימנים כ"ט-קצ"ו',
    };
    const pKreti = formatBookDisplayParts(kretiWithSet, [kretiWithSet], null, { mode: "desktop" });
    assert.deepEqual(pKreti.prefixParts, ["ב׳"]);
    assert.deepEqual(pKreti.headerParts, ["יורה דעה"]);
    assert.ok(pKreti.subtitleParts.includes('סימנים כ"ט-קצ"ו'));

    // Multi-volume single-sub_series set where both volumes carry coverage_range
    const chelk1 = {
      title: "חלקת בנימין",
      set_name: "חלקת בנימין",
      sub_series: "הלכות רבית",
      volume: "חלק א'",
      set_global_number: 1,
      coverage_range: 'סימנים ק"ט-קע"א',
    };
    const chelk2 = {
      title: "חלקת בנימין",
      set_name: "חלקת בנימין",
      sub_series: "הלכות רבית",
      volume: "חלק ב'",
      set_global_number: 2,
      coverage_range: 'סימנים קט"ב-קט"ז',
    };
    const pChelk2 = formatBookDisplayParts(chelk2, [chelk1, chelk2], null, { mode: "desktop" });
    assert.deepEqual(pChelk2.prefixParts, ["ב׳"]);
    assert.deepEqual(pChelk2.headerParts, ["הלכות רבית"]);
    assert.ok(pChelk2.subtitleParts.includes('סימנים קט"ב-קט"ז'));

    // Sibling without coverage_range is no longer blocked by another sibling's coverage_range
    const or1 = {
      title: 'שו"ת אור לציון',
      set_name: 'שו"ת אור לציון',
      sub_series: "תשובות",
      volume: "חלק א׳",
      set_global_number: 1,
      coverage_range: "",
    };
    const or5 = {
      title: 'שו"ת אור לציון',
      set_name: 'שו"ת אור לציון',
      sub_series: "תשובות",
      volume: "חלק ה׳",
      set_global_number: 5,
      coverage_range: 'רכ"א · ע"ט · א\'',
    };
    const pOr1 = formatBookDisplayParts(or1, [or1, or5], null, { mode: "desktop" });
    assert.deepEqual(pOr1.prefixParts, ["א׳"]);
    assert.deepEqual(pOr1.headerParts, ["תשובות"]);

    // Mobile parity when sibling repo exists
    const mobilePath = path.resolve("..", "OtzarSefarimMobile", "shared", "torah", "bookDisplayLayout.ts");
    if (fs.existsSync(mobilePath)) {
      const mobileMod = await import(pathToFileURL(mobilePath).href);
      const mpKretiList = mobileMod.formatBookDisplayParts(kretiWithSet, [kretiWithSet], null, { mode: "mobile_list" });
      assert.deepEqual(mpKretiList.prefixParts, ["ב׳"]);
      assert.deepEqual(mpKretiList.headerParts, ["יורה דעה"]);
      assert.ok(mpKretiList.subtitleParts.includes('סימנים כ"ט-קצ"ו'));

      const mpChelk2 = mobileMod.formatBookDisplayParts(chelk2, [chelk1, chelk2], null, { mode: "mobile_detail" });
      assert.deepEqual(mpChelk2.prefixParts, ["ב׳"]);
      assert.deepEqual(mpChelk2.headerParts, ["הלכות רבית"]);
    }
  });

  it("keeps volume/internal part visible when it differs from set_global_number, in multi-sub_series sets, or when set_name is empty", async () => {
    // 1. Internal part embedded in sub_series differs from global number (e.g. טוב טעם ודעת #100624)
    const tuvTaam = {
      title: "שאלות ותשובות טוב טעם ודעת",
      set_name: "שאלות ותשובות טוב טעם ודעת",
      sub_series: "מהדורא תליתאי (חלק ראשון)",
      volume: "ג׳",
      set_global_number: 3,
      coverage_range: 'סימנים א׳-נ׳',
    };
    const pTuv = formatBookDisplayParts(tuvTaam, [tuvTaam], null, { mode: "desktop" });
    assert.deepEqual(pTuv.prefixParts, ["ג׳"]);
    assert.deepEqual(pTuv.headerParts, ["מהדורא תליתאי (חלק ראשון)"]);

    // 2. Internal volume differs from global number (e.g. מועד + חלק א׳ with global 3)
    const moed1 = {
      title: "ש״ס משניות",
      set_name: "ש״ס משניות",
      sub_series: "מועד",
      volume: "חלק א׳",
      set_global_number: 3,
      coverage_range: "שבת-עירובין",
    };
    const moed2 = {
      title: "ש״ס משניות",
      set_name: "ש״ס משניות",
      sub_series: "מועד",
      volume: "חלק ב׳",
      set_global_number: 4,
      coverage_range: "פסחים-חגיגה",
    };
    const pMoed1 = formatBookDisplayParts(moed1, [moed1, moed2], null, { mode: "desktop" });
    assert.deepEqual(pMoed1.prefixParts, ["ג׳"]);
    assert.deepEqual(pMoed1.headerParts, ["מועד (חלק א׳)"]);

    // 3. Multi-sub_series set keeps volume even when vol index matches global number
    const midrash1 = {
      title: "מדרש הגדול",
      set_name: "מדרש הגדול",
      sub_series: "בראשית",
      volume: "חלק א׳",
      set_global_number: 1,
      coverage_range: "בראשית-תולדות",
    };
    const midrash2 = {
      title: "מדרש הגדול",
      set_name: "מדרש הגדול",
      sub_series: "בראשית",
      volume: "חלק ב׳",
      set_global_number: 2,
      coverage_range: "חיי שרה-ויחי",
    };
    const midrash3 = {
      title: "מדרש הגדול",
      set_name: "מדרש הגדול",
      sub_series: "שמות",
      volume: "חלק א׳",
      set_global_number: 3,
      coverage_range: "שמות-בשלח",
    };
    const pMidrash2 = formatBookDisplayParts(midrash2, [midrash1, midrash2, midrash3], null, { mode: "desktop" });
    assert.deepEqual(pMidrash2.prefixParts, ["ב׳"]);
    assert.deepEqual(pMidrash2.headerParts, ["בראשית (חלק ב׳)"]);

    // 4. Empty set_name (undefined sameSetBooks as in SearchResultsTable) with "חלק שני" MUST NOT be suppressed
    const noSetBook = {
      title: "כרתי ופלתי",
      set_name: "",
      sub_series: "יורה דעה",
      volume: "חלק שני",
      set_global_number: 2,
      coverage_range: 'סימנים כ"ט-קצ"ו',
    };
    const pNoSet = formatBookDisplayParts(noSetBook, undefined, null, { mode: "desktop" });
    assert.deepEqual(pNoSet.prefixParts, ["ב׳"]);
    assert.deepEqual(pNoSet.headerParts, ["יורה דעה (חלק שני)"]);

    // Mobile parity for regression guards
    const mobilePath = path.resolve("..", "OtzarSefarimMobile", "shared", "torah", "bookDisplayLayout.ts");
    if (fs.existsSync(mobilePath)) {
      const mobileMod = await import(pathToFileURL(mobilePath).href);
      const mpNoSet = mobileMod.formatBookDisplayParts(noSetBook, undefined, null, { mode: "mobile_list" });
      assert.deepEqual(mpNoSet.prefixParts, ["ב׳"]);
      assert.deepEqual(mpNoSet.headerParts, ["יורה דעה (חלק שני)"]);

      const mpMoed1 = mobileMod.formatBookDisplayParts(moed1, [moed1, moed2], null, { mode: "mobile_list" });
      assert.deepEqual(mpMoed1.prefixParts, ["ג׳"]);
      assert.deepEqual(mpMoed1.headerParts, ["מועד (חלק א׳)"]);
    }
  });
});
