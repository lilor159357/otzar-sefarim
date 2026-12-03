export interface Point2D {
  x: number;
  y: number;
}

/**
 * Four shelf-cavity corners in normalized original-image coordinates [0..1]:
 * [topLeft, topRight, bottomRight, bottomLeft]
 */
export type FourCornersNormalized = [Point2D, Point2D, Point2D, Point2D];

export const DEFAULT_PERSPECTIVE_CORNERS: FourCornersNormalized = [
  { x: 0.06, y: 0.12 },
  { x: 0.94, y: 0.12 },
  { x: 0.94, y: 0.88 },
  { x: 0.06, y: 0.88 },
];

export function solveLinearSystem8x8(matrix: number[][], rhs: number[]): number[] | null {
  const n = 8;
  const a = matrix.map((row, r) => [...row, rhs[r]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let bestAbs = Math.abs(a[col][col]);
    for (let r = col + 1; r < n; r++) {
      const candidate = Math.abs(a[r][col]);
      if (candidate > bestAbs) {
        bestAbs = candidate;
        pivotRow = r;
      }
    }
    if (bestAbs < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }

    const pivot = a[col][col];
    for (let c = col; c <= n; c++) {
      a[col][c] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = a[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let c = col; c <= n; c++) {
        a[r][c] -= factor * a[col][c];
      }
    }
  }

  return a.map((row) => row[n]);
}

/**
 * Computes 3x3 projective Homography matrix [h0..h8] (row-major, h8 = 1)
 * mapping each srcPts[i] (u, v) -> dstPts[i] (x, y).
 */
export function computeHomographyMatrix(
  srcPts: readonly [Point2D, Point2D, Point2D, Point2D],
  dstPts: readonly [Point2D, Point2D, Point2D, Point2D]
): number[] | null {
  const a: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = srcPts[i].x;
    const v = srcPts[i].y;
    const x = dstPts[i].x;
    const y = dstPts[i].y;

    a.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    a.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }

  const sol = solveLinearSystem8x8(a, b);
  if (!sol) return null;
  return [...sol, 1];
}

export function applyHomography(h: readonly number[], x: number, y: number): Point2D {
  const denom = h[6] * x + h[7] * y + h[8];
  if (Math.abs(denom) < 1e-10) {
    return { x: 0, y: 0 };
  }
  return {
    x: (h[0] * x + h[1] * y + h[2]) / denom,
    y: (h[3] * x + h[4] * y + h[5]) / denom,
  };
}

export function estimateWarpedDimensionsPx(params: {
  srcWidth: number;
  srcHeight: number;
  corners: FourCornersNormalized;
  targetWidthCm?: number | null;
  targetHeightCm?: number | null;
  maxWidthPx?: number;
}): { dstWidth: number; dstHeight: number } {
  const [tl, tr, br, bl] = params.corners;
  const sw = Math.max(1, params.srcWidth);
  const sh = Math.max(1, params.srcHeight);

  const p0 = { x: tl.x * sw, y: tl.y * sh };
  const p1 = { x: tr.x * sw, y: tr.y * sh };
  const p2 = { x: br.x * sw, y: br.y * sh };
  const p3 = { x: bl.x * sw, y: bl.y * sh };

  const topW = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const botW = Math.hypot(p2.x - p3.x, p2.y - p3.y);
  const leftH = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const rightH = Math.hypot(p2.x - p1.x, p2.y - p1.y);

  const avgW = Math.max(16, (topW + botW) / 2);
  const avgH = Math.max(16, (leftH + rightH) / 2);

  let aspect: number;
  if (
    params.targetWidthCm &&
    params.targetWidthCm > 0 &&
    params.targetHeightCm &&
    params.targetHeightCm > 0
  ) {
    aspect = params.targetHeightCm / params.targetWidthCm;
  } else {
    aspect = avgH / avgW;
  }
  aspect = Math.max(0.15, Math.min(2.2, aspect));

  const maxW = params.maxWidthPx ?? 2000;
  const dstWidth = Math.max(32, Math.min(maxW, Math.round(avgW)));
  const dstHeight = Math.max(32, Math.min(1600, Math.round(dstWidth * aspect)));
  return { dstWidth, dstHeight };
}

/**
 * Pure bilinear inverse perspective warp over RGBA buffers (Canvas ImageData-compatible).
 */
export function warpImageDataPerspective(params: {
  srcData: Uint8ClampedArray;
  srcWidth: number;
  srcHeight: number;
  dstWidth: number;
  dstHeight: number;
  corners: FourCornersNormalized;
}): Uint8ClampedArray {
  const { srcData, srcWidth, srcHeight, dstWidth, dstHeight, corners } = params;
  const out = new Uint8ClampedArray(dstWidth * dstHeight * 4);

  const dstQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: Math.max(1, dstWidth - 1), y: 0 },
    { x: Math.max(1, dstWidth - 1), y: Math.max(1, dstHeight - 1) },
    { x: 0, y: Math.max(1, dstHeight - 1) },
  ];
  const srcQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: corners[0].x * (srcWidth - 1), y: corners[0].y * (srcHeight - 1) },
    { x: corners[1].x * (srcWidth - 1), y: corners[1].y * (srcHeight - 1) },
    { x: corners[2].x * (srcWidth - 1), y: corners[2].y * (srcHeight - 1) },
    { x: corners[3].x * (srcWidth - 1), y: corners[3].y * (srcHeight - 1) },
  ];

  const hInv = computeHomographyMatrix(dstQuad, srcQuad);
  if (!hInv) return out;

  for (let y = 0; y < dstHeight; y++) {
    for (let x = 0; x < dstWidth; x++) {
      const denom = hInv[6] * x + hInv[7] * y + hInv[8];
      if (Math.abs(denom) < 1e-10) continue;
      const sx = (hInv[0] * x + hInv[1] * y + hInv[2]) / denom;
      const sy = (hInv[3] * x + hInv[4] * y + hInv[5]) / denom;

      if (sx < 0 || sx > srcWidth - 1 || sy < 0 || sy > srcHeight - 1) continue;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const y1 = Math.min(srcHeight - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;

      const i00 = (y0 * srcWidth + x0) * 4;
      const i10 = (y0 * srcWidth + x1) * 4;
      const i01 = (y1 * srcWidth + x0) * 4;
      const i11 = (y1 * srcWidth + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const outIdx = (y * dstWidth + x) * 4;
      out[outIdx] = Math.round(srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11);
      out[outIdx + 1] = Math.round(srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11);
      out[outIdx + 2] = Math.round(srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11);
      out[outIdx + 3] = Math.round(srcData[i00 + 3] * w00 + srcData[i10 + 3] * w10 + srcData[i01 + 3] * w01 + srcData[i11 + 3] * w11);
    }
  }

  return out;
}
