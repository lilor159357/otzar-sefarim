import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DISPLAY_LAYOUT_RULE,
  formatBookDisplayParts,
  sanitizeBookDisplayLayoutConfig,
} from "../shared/torah/bookDisplayLayout.ts";

describe("Per-set disableAutoDedupe override", () => {
  const devarSet = [
    { title: "דבר אברהם", set_name: "דבר אברהם", sub_series: "חלק א׳", volume: "", set_global_number: 1 },
    { title: "דבר אברהם", set_name: "דבר אברהם", sub_series: "חלק א׳", volume: "", set_global_number: 2 },
    { title: "דבר אברהם", set_name: "דבר אברהם", sub_series: "חלק ב׳", volume: "", set_global_number: 3 },
    { title: "דבר אברהם", set_name: "דבר אברהם", sub_series: "חלק ג׳", volume: "", set_global_number: 4 },
  ];

  it("preserves disableAutoDedupe when true and omits it when false/missing", () => {
    const sanitized = sanitizeBookDisplayLayoutConfig({
      global: { customized: false, ...DEFAULT_DISPLAY_LAYOUT_RULE },
      setOverrides: {
        "דבר אברהם": {
          setName: "דבר אברהם",
          prefixFields: ["set_global_number"],
          headerFields: ["sub_series", "volume"],
          subtitleFields: ["set_name", "coverage_range"],
          globalNumberFormat: "letter",
          disableAutoDedupe: true,
        },
        "אגרות משה": {
          setName: "אגרות משה",
          prefixFields: ["set_global_number"],
          headerFields: ["sub_series", "volume"],
          subtitleFields: ["set_name"],
          globalNumberFormat: "letter",
          disableAutoDedupe: false,
        },
      },
    });
    assert.equal(sanitized.setOverrides["דבר אברהם"]?.disableAutoDedupe, true);
    assert.equal("disableAutoDedupe" in (sanitized.setOverrides["אגרות משה"] || {}), false);
  });

  it("keeps existing auto-dedupe intact when disableAutoDedupe is not enabled", () => {
    const layout = sanitizeBookDisplayLayoutConfig({
      global: { customized: false, ...DEFAULT_DISPLAY_LAYOUT_RULE },
      setOverrides: {
        "דבר אברהם": {
          setName: "דבר אברהם",
          prefixFields: ["set_global_number"],
          headerFields: ["sub_series", "volume"],
          subtitleFields: ["set_name"],
          globalNumberFormat: "letter",
        },
      },
    });
    const first = formatBookDisplayParts(devarSet[0], devarSet, layout, { mode: "desktop" });
    assert.deepEqual(first.prefixParts, []);
    assert.deepEqual(first.headerParts, ["חלק א׳"]);
  });

  it("shows prefix, sub_series, and volume when disableAutoDedupe is enabled for a set", () => {
    const layout = sanitizeBookDisplayLayoutConfig({
      global: { customized: false, ...DEFAULT_DISPLAY_LAYOUT_RULE },
      setOverrides: {
        "דבר אברהם": {
          setName: "דבר אברהם",
          prefixFields: ["set_global_number"],
          headerFields: ["sub_series", "volume"],
          subtitleFields: ["set_name"],
          globalNumberFormat: "letter",
          disableAutoDedupe: true,
        },
      },
    });

    const rendered = devarSet.map((b) => {
      const p = formatBookDisplayParts(b, devarSet, layout, { mode: "desktop" });
      return `${p.prefixParts.join(" · ")} · ${b.title} · ${p.headerParts.join(" · ")}`;
    });
    assert.deepEqual(rendered, [
      "א׳ · דבר אברהם · חלק א׳",
      "ב׳ · דבר אברהם · חלק א׳",
      "ג׳ · דבר אברהם · חלק ב׳",
      "ד׳ · דבר אברהם · חלק ג׳",
    ]);

    const withVol = [
      { title: "דבר אברהם", set_name: "דבר אברהם", sub_series: "חלק א׳", volume: "כרך א׳", set_global_number: 1 },
      { title: "דבר אברהם", set_name: "דבר אברהם", sub_series: "חלק א׳", volume: "כרך ב׳", set_global_number: 2 },
    ];
    const p1 = formatBookDisplayParts(withVol[0], withVol, layout, { mode: "desktop" });
    const p2 = formatBookDisplayParts(withVol[1], withVol, layout, { mode: "desktop" });
    assert.deepEqual(p1.prefixParts, ["א׳"]);
    assert.deepEqual(p1.headerParts, ["חלק א׳ (כרך א׳)"]);
    assert.deepEqual(p2.prefixParts, ["ב׳"]);
    assert.deepEqual(p2.headerParts, ["חלק א׳ (כרך ב׳)"]);

    // Unrelated set in the same config keeps auto-dedupe untouched
    const other = { title: "שו״ת מנחת אשר", set_name: "שו״ת מנחת אשר", sub_series: "", volume: "חלק א׳", set_global_number: 1 };
    const pOther = formatBookDisplayParts(other, [other], layout, { mode: "desktop" });
    assert.deepEqual(pOther.prefixParts, ["א׳"]);
    assert.deepEqual(pOther.headerParts, []);
  });
});
