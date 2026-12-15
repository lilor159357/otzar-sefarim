import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeCursorAnchoredScrollOffset,
  computeNextWheelZoom,
  computeNormalizedCursorPoint,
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

  it("normalizes cursor ratios to [0, 1] and handles edge/non-positive dimensions safely", () => {
    assert.equal(computeNormalizedCursorPoint(100, 400, 300), 0.5);
    assert.equal(computeNormalizedCursorPoint(100, 400, 50), 0);
    assert.equal(computeNormalizedCursorPoint(100, 400, 700), 1);
    assert.equal(computeNormalizedCursorPoint(100, 0, 200), 0.5);
  });

  it("computes cursor-anchored scroll offsets for Zoom In, Zoom Out, and RTL layouts", () => {
    // Zoom In in LTR (content grows from 400x300 to 800x600 at origin (100, 50))
    const inOffset = computeCursorAnchoredScrollOffset(
      { u: 0.25, v: 0.5, clientX: 200, clientY: 200 },
      { left: 100, top: 50, width: 800, height: 600 }
    );
    // Target point is (100 + 0.25*800 = 300, 50 + 0.5*600 = 350) -> dx=+100, dy=+150
    assert.deepEqual(inOffset, { dx: 100, dy: 150 });

    // Zoom Out in LTR (content shrinks from 800x600 back to 400x300 while scrolled)
    const outOffset = computeCursorAnchoredScrollOffset(
      { u: 0.75, v: 0.5, clientX: 400, clientY: 200 },
      { left: 0, top: -100, width: 400, height: 300 }
    );
    // Target point is (0 + 0.75*400 = 300, -100 + 0.5*300 = 50) -> dx=-100, dy=-150
    assert.deepEqual(outOffset, { dx: -100, dy: -150 });

    // RTL container where content overflows toward the left (newRect.left is negative)
    const rtlOffset = computeCursorAnchoredScrollOffset(
      { u: 0.2, v: 0.4, clientX: 250, clientY: 180 },
      { left: -300, top: 20, width: 1000, height: 500 }
    );
    // Target point is (-300 + 200 = -100, 20 + 200 = 220) -> dx=-350, dy=+40
    assert.deepEqual(rtlOffset, { dx: -350, dy: 40 });
  });
});
