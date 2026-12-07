import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyMagneticSnap,
  clampRotatedCabinet,
  computeSelectedMeasurements,
  formatCmFromPx,
  getCabBounds,
  getOverlapArea,
  getRoomBounds,
  resolveNonOverlappingMove,
} from "../client/src/components/map/mapGeometryUtils.ts";
import { computeCabinetCapacityMetrics } from "../shared/torah/cabinetCapacity.ts";
import { adaptCabinetsToCanvas, getRoomCanvasSize, MAP_PADDING } from "../client/src/components/LibraryMap2D.tsx";
import type { CabinetRow } from "../client/src/types.ts";

function makeCab(partial: Partial<CabinetRow> & { id: number; code: string }): CabinetRow {
  return {
    main_subject: "",
    shelves_count: 5,
    x: 50,
    y: 50,
    width: 120,
    height: 40,
    rotation: 0,
    ...partial,
  };
}

describe("2D Map geometry utilities", () => {
  const room = getRoomBounds(800, 600);

  it("computes effective axis-aligned bounds for 0° and 90° rotated cabinets", () => {
    const b0 = getCabBounds({ x: 100, y: 100, width: 120, height: 40, rotation: 0 });
    assert.equal(b0.left, 100);
    assert.equal(b0.right, 220);
    assert.equal(b0.effW, 120);
    assert.equal(b0.effH, 40);

    const b90 = getCabBounds({ x: 100, y: 100, width: 120, height: 40, rotation: 90 });
    assert.ok(Math.abs(b90.effW - 40) < 0.01);
    assert.ok(Math.abs(b90.effH - 120) < 0.01);
    assert.equal(b90.cx, 160);
    assert.equal(b90.cy, 120);
    assert.ok(Math.abs(b90.left - 140) < 0.01);
    assert.ok(Math.abs(b90.top - 60) < 0.01);
  });

  it("clamps rotated cabinet inside room walls and computes overlap area", () => {
    const clamped = clampRotatedCabinet({ width: 120, height: 40, rotation: 90 }, 800, -50, room);
    const bounds = getCabBounds({ x: clamped.x, y: clamped.y, width: 120, height: 40, rotation: 90 });
    assert.ok(bounds.right <= room.maxX + 0.1);
    assert.ok(bounds.top >= room.minY - 0.1);

    const a = getCabBounds({ x: 100, y: 100, width: 100, height: 50, rotation: 0 });
    const b = getCabBounds({ x: 180, y: 120, width: 100, height: 50, rotation: 0 });
    assert.equal(getOverlapArea(a, b), 600);
  });

  it("applies magnetic snap and prevents cabinet overlaps on drag", () => {
    const other = makeCab({ id: 1, code: "א-1", x: 100, y: 100, width: 100, height: 50 });
    const near = makeCab({ id: 2, code: "א-2", x: 205, y: 103, width: 100, height: 50 });
    const snapped = applyMagneticSnap(near, [other], room);
    assert.equal(snapped.x, 200);
    assert.equal(snapped.y, 100);

    const overlappingCandidate = makeCab({ id: 2, code: "א-2", x: 140, y: 110, width: 100, height: 50 });
    const prevClean = makeCab({ id: 2, code: "א-2", x: 250, y: 110, width: 100, height: 50 });
    const resolved = resolveNonOverlappingMove(overlappingCandidate, prevClean, [other], room);
    const resolvedOverlap = getOverlapArea(
      getCabBounds({ ...overlappingCandidate, x: resolved.x, y: resolved.y }),
      getCabBounds(other)
    );
    assert.equal(resolvedOverlap, 0);
  });

  it("computes wall & neighbor gap measurements accurately", () => {
    const leftCab = makeCab({ id: 1, code: "א-1", x: 40, y: 100, width: 100, height: 50 });
    const selCab = makeCab({ id: 2, code: "א-2", x: 190, y: 100, width: 100, height: 50 });
    const m = computeSelectedMeasurements(selCab, [leftCab], room);
    assert.equal(m.wallLeftPx, 190 - room.minX);
    assert.equal(m.neighborLeft?.cabinetCode, "א-1");
    assert.equal(m.neighborLeft?.gapPx, 50);
    assert.equal(formatCmFromPx(50, 1), "50");
  });

  it("aligns getRoomBounds and adaptCabinetsToCanvas with MAP_PADDING = 10 so wall distances sum to room dimensions", () => {
    const { canvasW, canvasH, pxPerCm } = getRoomCanvasSize({ length_m: 7.62, width_m: 4.65 });
    const bounds = getRoomBounds(canvasW, canvasH);
    assert.deepEqual(bounds, {
      minX: MAP_PADDING,
      maxX: canvasW - MAP_PADDING,
      minY: MAP_PADDING,
      maxY: canvasH - MAP_PADDING,
    });
    assert.equal(bounds.maxX - bounds.minX, canvasW - 20);
    assert.equal(bounds.maxY - bounds.minY, canvasH - 20);

    // 90-deg rotated cabinet (51 x 24.5 cm): vertical & horizontal distances + cabinet footprint must sum to full room span
    const wPx = Math.round(51 * pxPerCm * 10) / 10;
    const hPx = Math.round(24.5 * pxPerCm * 10) / 10;
    const cab = makeCab({ id: 3, code: "ג-1", x: 700, y: 340, width: wPx, height: hPx, width_cm: 51, depth_cm: 24.5, rotation: 90 });
    const m = computeSelectedMeasurements(cab, [], bounds, { pxPerCm });
    const totalWidthCm = (m.wallLeftPx + m.bounds.effW + m.wallRightPx) / pxPerCm;
    const totalHeightCm = (m.wallTopPx + m.bounds.effH + m.wallBottomPx) / pxPerCm;
    assert.ok(Math.abs(totalWidthCm - 762) < 0.8, `Expected ~762 cm, got ${totalWidthCm}`);
    assert.ok(Math.abs(totalHeightCm - 465.4) < 0.8, `Expected ~465.4 cm, got ${totalHeightCm}`);

    // adaptCabinetsToCanvas must clamp to MAP_PADDING = 10 on all 4 edges (not 15/20)
    const topLeftCab = makeCab({ id: 4, code: "ש-1", x: 0, y: 0, width: 50, height: 25, width_cm: 60.9, depth_cm: 30, rotation: 0 });
    const bottomRightCab = makeCab({ id: 5, code: "ג-1", x: canvasW, y: canvasH, width: 40, height: 20, width_cm: 51, depth_cm: 24.5, rotation: 90 });
    const [adaptedTL, adaptedBR] = adaptCabinetsToCanvas([topLeftCab, bottomRightCab], canvasW, canvasH, canvasW, canvasH, true, pxPerCm);
    assert.equal(adaptedTL.x, MAP_PADDING);
    assert.equal(adaptedTL.y, MAP_PADDING);
    const brBounds = getCabBounds(adaptedBR);
    assert.ok(Math.abs(brBounds.right - (canvasW - MAP_PADDING)) < 0.15);
    assert.ok(Math.abs(brBounds.bottom - (canvasH - MAP_PADDING)) < 0.15);
  });
});

describe("Cabinet physical capacity calculation", () => {
  it("computes usable width and shelf height with custom thickness and dividers", () => {
    const metrics = computeCabinetCapacityMetrics(
      {
        width_cm: 120,
        height_cm: 200,
        shelves_count: 5,
        wall_thickness_cm: 2,
        shelf_thickness_cm: 2,
        internal_dividers: 1,
      },
      {}
    );
    assert.equal(metrics.effectiveWallCm, 2);
    assert.equal(metrics.effectiveShelfCm, 2);
    assert.equal(metrics.dividersCount, 1);
    // 120 - (2 + 1) * 2 = 114
    assert.equal(metrics.usableWidthCm, 114);
    // (200 - (5 + 1) * 2) / 5 = 188 / 5 = 37.6
    assert.equal(metrics.usableShelfHeightCm, 37.6);
  });

  it("uses library defaults and enforces safe lower clamps", () => {
    const metrics = computeCabinetCapacityMetrics(
      { width_cm: 5, height_cm: null, shelves_count: 4, internal_dividers: 2 },
      { default_wall_thickness_cm: 2.5, default_shelf_thickness_cm: 2, default_cabinet_height_cm: 190 }
    );
    assert.equal(metrics.effectiveWallCm, 2.5);
    assert.equal(metrics.usableWidthCm, 10);
    assert.equal(metrics.usableShelfHeightCm, 45);
  });
});
