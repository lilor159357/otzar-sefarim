import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseHebrewSpokenNumber } from "../shared/torah/hebrewVoiceNumber.ts";
import {
  buildIdenticalCopyKey,
  computeShelfLoadMetrics,
  computeStandingRowCalibration,
  getEffectiveShelfWidthCm,
  parseShelfWidthsJson,
} from "../shared/torah/cabinetCapacity.ts";

describe("Hebrew spoken number parser", () => {
  it("parses spoken Hebrew decimals and fractions naturally", () => {
    assert.equal(parseHebrewSpokenNumber("תשעים וארבע וחצי"), 94.5);
    assert.equal(parseHebrewSpokenNumber("תשעים וארבע סנטימטר וחצי"), 94.5);
    assert.equal(parseHebrewSpokenNumber("34 נקודה 5"), 34.5);
    assert.equal(parseHebrewSpokenNumber("שלושים וארבע נקודה חמש"), 34.5);
    assert.equal(parseHebrewSpokenNumber("שלושים ושבע ורבע"), 37.25);
    assert.equal(parseHebrewSpokenNumber("שמונה עשרה ושלושת רבעי"), 18.75);
    assert.equal(parseHebrewSpokenNumber("עשרים ושמונה מילימטר"), 28);
    assert.equal(parseHebrewSpokenNumber("18 נקודה אפס חמש"), 18.05);
    assert.equal(parseHebrewSpokenNumber("מאה ועשרים נקודה עשרים וחמש"), 120.25);
    assert.equal(parseHebrewSpokenNumber("94,5"), 94.5);
    assert.equal(parseHebrewSpokenNumber("חצי"), 0.5);
  });

  it("returns null for non-numeric phrases", () => {
    assert.equal(parseHebrewSpokenNumber(""), null);
    assert.equal(parseHebrewSpokenNumber("מדף עליון בארון"), null);
  });
});

describe("Per-shelf widths, lying_top load separation, and standing calibration", () => {
  it("prefers measured per-shelf width over cabinet fallback", () => {
    const cab = {
      width_cm: 120,
      wall_thickness_cm: 2,
      internal_dividers: 0,
      shelf_widths_json: JSON.stringify({ "2": 94.5 }),
    };
    const s2 = getEffectiveShelfWidthCm(cab, 2, {});
    const s1 = getEffectiveShelfWidthCm(cab, 1, {});
    assert.deepEqual(s2, { widthCm: 94.5, isMeasured: true });
    assert.deepEqual(s1, { widthCm: 116, isMeasured: false });
    assert.deepEqual(parseShelfWidthsJson({ "1": 94.54, bad: -5 }), { "1": 94.5 });
  });

  it("separates standingOccupiedMm from total shelf load that includes lying_top overflow", () => {
    const load = computeShelfLoadMetrics(
      [
        { thickness_mm: 400, placement_orientation: "standing" },
        { thickness_mm: 450, placement_orientation: "standing" },
        { thickness_mm: 200, placement_orientation: "lying_top" },
      ],
      100
    );
    assert.equal(load.standingCount, 2);
    assert.equal(load.lyingTopCount, 1);
    assert.equal(load.standingOccupiedMm, 850);
    assert.equal(load.standingFillPercent, 85);
    assert.equal(load.totalLoadMm, 1050);
    assert.equal(load.fillPercent, 105);
    assert.equal(load.isOverloaded, true);
    assert.equal(load.freeCm, -5);
  });

  it("applies manual anchor thickness to identical copies, subtracts manual totals first, and excludes lying_top from standing division", () => {
    const key1 = buildIdenticalCopyKey({ title: "משנה ברורה", volume: "חלק א׳", publisher: "עוז והדר" });
    const key2 = buildIdenticalCopyKey({ title: "משנה ברורה", volume: "חלק א'", publisher: "עוז והדר" });
    assert.equal(key1, key2);

    const res = computeStandingRowCalibration(
      [
        {
          barcode: "101",
          title: "משנה ברורה",
          volume: "חלק א׳",
          publisher: "עוז והדר",
          thickness_mm: 35,
          thickness_source: "manual",
          placement_orientation: "standing",
        },
        {
          barcode: "102",
          title: "משנה ברורה",
          volume: "חלק א'",
          publisher: "עוז והדר",
          thickness_mm: null,
          thickness_source: "",
          placement_orientation: "standing",
        },
        {
          barcode: "103",
          title: "שמירת שבת כהלכתה",
          volume: "חלק א",
          publisher: "פלדהיים",
          thickness_mm: null,
          thickness_source: "",
          placement_orientation: "standing",
        },
        {
          barcode: "104",
          title: "קיצור שו״ע",
          volume: "",
          publisher: "",
          thickness_mm: null,
          thickness_source: "",
          placement_orientation: "standing",
        },
        {
          barcode: "105",
          title: "ספר שוכב מעל",
          volume: "",
          publisher: "",
          thickness_mm: 20,
          thickness_source: "",
          placement_orientation: "lying_top",
        },
      ],
      130 // total standing row measured as 130mm
    );

    // Books 101 + 102 are identical -> both manual at 35mm -> 70mm subtracted first!
    // Remaining 60mm / 2 remaining standing books (103, 104) = 30mm each! Book 105 (lying_top) untouched.
    assert.equal(res.standingCount, 4);
    assert.equal(res.lyingTopCount, 1);
    assert.equal(res.manualCount, 2);
    assert.equal(res.manualOccupiedMm, 70);
    assert.equal(res.remainingStandingMm, 60);
    assert.equal(res.estimatedPerBookMm, 30);

    const b102 = res.allocations.find((a) => a.barcode === "102")!;
    const b103 = res.allocations.find((a) => a.barcode === "103")!;
    const b105 = res.allocations.find((a) => a.barcode === "105")!;
    assert.equal(b102.thicknessMm, 35);
    assert.equal(b102.linkedAnchorBarcode, "101");
    assert.equal(b102.isManualLocked, true);
    assert.equal(b103.thicknessMm, 30);
    assert.equal(b103.source, "photo");
    assert.equal(b105.isStanding, false);
    assert.equal(b105.thicknessMm, 20);
  });
});
