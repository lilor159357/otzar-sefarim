import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  resolveContinueSetMetadataOnly,
  resolveQueueItemLocationWithSetContext,
  shouldAttachSetFallbackLocation,
} from "../shared/torah/continueSetLocation.ts";

describe("Continue-set location protection (Mobile & Desktop)", () => {
  it("preserves active cabinet and shelf when adopting an existing set from another shelf", () => {
    const res = resolveContinueSetMetadataOnly({
      currentCabinetId: "cab_locked_2",
      currentShelfNumber: 4,
      existingSet: {
        set_name: "שולחן ערוך",
        cabinet_sync_id: "cab_other_7",
        cabinet_code: "ז-1",
        shelf_number: 2,
      },
    });

    assert.equal(res.cabinetId, "cab_locked_2");
    assert.equal(res.shelfNumber, 4);
    assert.equal(res.locationDiffersFromActive, true);
    assert.equal(res.previousLocationLabel, "ארון ז-1 מדף 2");
  });

  it("reports no location mismatch when active shelf matches the existing set shelf", () => {
    const res = resolveContinueSetMetadataOnly({
      currentCabinetId: 5,
      currentShelfNumber: 3,
      existingSet: {
        set_name: "משנה ברורה",
        cabinet_id: 5,
        cabinet_code: "ב-2",
        shelf_number: 3,
      },
    });

    assert.equal(res.cabinetId, 5);
    assert.equal(res.shelfNumber, 3);
    assert.equal(res.locationDiffersFromActive, false);
  });

  it("blocks fallback location injection whenever queue item already carries locked cabinet or shelf", () => {
    assert.equal(shouldAttachSetFallbackLocation(5, 3), false);
    assert.equal(shouldAttachSetFallbackLocation(5, null), false);
    assert.equal(shouldAttachSetFallbackLocation(null, 3), false);
    assert.equal(shouldAttachSetFallbackLocation(null, null), true);
  });

  it("never overwrites locked default_cabinet_id / default_shelf_number with extracted set-context location", () => {
    const mobileLocked = resolveQueueItemLocationWithSetContext({
      defaultCabinetId: 8,
      defaultShelfNumber: 2,
      extractedCabinetId: 1,
      extractedShelfNumber: 6,
    });
    assert.deepEqual(mobileLocked, { cabinetId: 8, shelfNumber: 2 });

    // Partial lock (e.g. cabinet locked without shelf) must not pull old shelf from another cabinet
    const cabOnlyLocked = resolveQueueItemLocationWithSetContext({
      defaultCabinetId: 8,
      defaultShelfNumber: null,
      extractedCabinetId: 1,
      extractedShelfNumber: 6,
    });
    assert.deepEqual(cabOnlyLocked, { cabinetId: 8, shelfNumber: null });

    // Unassigned queue item may still use fallback suggestion
    const unassigned = resolveQueueItemLocationWithSetContext({
      defaultCabinetId: null,
      defaultShelfNumber: null,
      extractedCabinetId: 1,
      extractedShelfNumber: 6,
    });
    assert.deepEqual(unassigned, { cabinetId: 1, shelfNumber: 6 });
  });
});
