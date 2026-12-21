import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MAX_SCREENSHOT_BASE64_LENGTH } from "../shared/torah/bugReportUtils.ts";
import {
  beginFloatingBarCapture,
  cancelNavigateCapture,
  computeResizedDimensions,
  encodeImageUnderLimit,
  finishFloatingBarCapture,
  INITIAL_BUG_CAPTURE_STATE,
  openBugModalState,
  shouldSkipAutoCapture,
  startNavigateCapture,
} from "../shared/torah/screenshotCaptureUtils.ts";

describe("Bug report native screenshot capture helpers", () => {
  it("resizes images wider than 1280px preserving aspect ratio and leaves smaller ones untouched", () => {
    assert.deepEqual(computeResizedDimensions(1920, 1080), { width: 1280, height: 720 });
    assert.deepEqual(computeResizedDimensions(2560, 1440), { width: 1280, height: 720 });
    assert.deepEqual(computeResizedDimensions(1024, 768), { width: 1024, height: 768 });
    assert.deepEqual(computeResizedDimensions(1280, 720), { width: 1280, height: 720 });
    assert.deepEqual(computeResizedDimensions(0, 500), { width: 0, height: 0 });
  });

  it("picks initial quality (72) when encoded JPEG already fits under 420KB", () => {
    const attempts: Array<{ w: number; h: number; q: number }> = [];
    const result = encodeImageUnderLimit(
      (dims, q) => {
        attempts.push({ w: dims.width, h: dims.height, q });
        return "data:image/jpeg;base64," + "A".repeat(100_000);
      },
      { width: 1920, height: 1080 }
    );
    assert.ok(result && result.length <= MAX_SCREENSHOT_BASE64_LENGTH);
    assert.deepEqual(attempts, [{ w: 1280, h: 720, q: 72 }]);
  });

  it("steps down quality first, then dimensions, to stay strictly under 420KB", () => {
    const attempts: Array<{ w: number; q: number }> = [];
    const result = encodeImageUnderLimit(
      (dims, q) => {
        attempts.push({ w: dims.width, q });
        // Only fits once width drops below 1280 and quality <= 52
        const size = dims.width < 1280 && q <= 52 ? 250_000 : 450_000;
        return "data:image/jpeg;base64," + "B".repeat(size);
      },
      { width: 1920, height: 1080 }
    );
    assert.ok(result && result.length <= MAX_SCREENSHOT_BASE64_LENGTH);
    assert.equal(attempts[0].w, 1280);
    assert.equal(attempts[0].q, 72);
    const last = attempts[attempts.length - 1];
    assert.ok(last.w < 1280);
    assert.equal(last.q, 52);
  });

  it("returns null if image is empty or cannot fit under limit", () => {
    assert.equal(
      encodeImageUnderLimit(() => "data:image/jpeg;base64,AA", { width: 0, height: 0 }),
      null
    );
    assert.equal(
      encodeImageUnderLimit(
        () => "data:image/jpeg;base64," + "Z".repeat(MAX_SCREENSHOT_BASE64_LENGTH + 100),
        { width: 1920, height: 1080 }
      ),
      null
    );
  });

  it("skips auto-capture on PIN modal or focused password/PIN input", () => {
    assert.equal(shouldSkipAutoCapture({}), false);
    assert.equal(shouldSkipAutoCapture({ showPinModal: true }), true);
    assert.equal(shouldSkipAutoCapture({ hasPinModalElement: true }), true);
    assert.equal(shouldSkipAutoCapture({ hasPasswordInputFocused: true }), true);
  });

  it("manages navigate-and-capture state transitions while keeping modal mounted", () => {
    const opened = openBugModalState();
    assert.deepEqual(opened, { modalOpen: true, navigating: false, floatingBarHidden: false });

    const nav = startNavigateCapture(opened);
    assert.deepEqual(nav, { modalOpen: true, navigating: true, floatingBarHidden: false });

    const hiding = beginFloatingBarCapture(nav);
    assert.deepEqual(hiding, { modalOpen: true, navigating: true, floatingBarHidden: true });

    const finished = finishFloatingBarCapture();
    assert.deepEqual(finished, { modalOpen: true, navigating: false, floatingBarHidden: false });

    const canceled = cancelNavigateCapture(nav);
    assert.deepEqual(canceled, { modalOpen: true, navigating: false, floatingBarHidden: false });

    // No-op guards
    assert.deepEqual(startNavigateCapture(INITIAL_BUG_CAPTURE_STATE), INITIAL_BUG_CAPTURE_STATE);
    assert.deepEqual(cancelNavigateCapture(opened), opened);
  });
});
