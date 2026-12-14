import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeNextWheelZoom,
  computeRelativeScrollDelta,
  computeWheelZoomStep,
} from "../client/src/lib/ctrlWheelZoom.ts";

describe("Ctrl + Wheel zoom helpers", () => {
  it("zooms in on negative deltaY and out on positive deltaY for QueueImageViewer scale", () => {
    const opts = { min: 0.5, max: 4, step: 0.25, precision: 2 };
    assert.equal(computeNextWheelZoom(1, -120, opts), 1.25);
    assert.equal(computeNextWheelZoom(1.25, 120, opts), 1);
    assert.equal(computeNextWheelZoom(1, 120, opts), 0.75);
  });

  it("clamps zoom to [min, max] bounds without overshooting", () => {
    const opts = { min: 0.5, max: 4, step: 0.25, precision: 2 };
    assert.equal(computeNextWheelZoom(4, -120, opts), 4);
    assert.equal(computeNextWheelZoom(0.5, 120, opts), 0.5);

    const pctOpts = { min: 100, max: 400, step: 25, minTrackpadStep: 10, precision: 0 };
    assert.equal(computeNextWheelZoom(100, -100, pctOpts), 125);
    assert.equal(computeNextWheelZoom(400, -100, pctOpts), 400);
    assert.equal(computeNextWheelZoom(100, 100, pctOpts), 100);
  });

  it("scales small precision trackpad deltas proportionally instead of full notch jumps", () => {
    const smallStep = computeWheelZoomStep(8, 0.25);
    assert.ok(smallStep > 0 && smallStep < 0.25, `Expected proportional trackpad step, got ${smallStep}`);
    assert.equal(computeWheelZoomStep(0, 0.25), 0);
    assert.equal(computeNextWheelZoom(1, 0, { min: 0.5, max: 4, step: 0.25, precision: 2 }), 1);
  });

  it("computes scroll delta to keep the point under the cursor anchored during zoom", () => {
    // Content was left=100, width=400 (center=300). Cursor is at clientX=400 (rel = 0.75).
    // After 2x zoom, content is left=100, width=800, so rel=0.75 sits at screenX=700.
    // ScrollLeft must advance by +300 so screenX=700 shifts back under cursor at 400.
    const dx = computeRelativeScrollDelta(100, 400, 100, 800, 400);
    assert.equal(dx, 300);
  });
});
