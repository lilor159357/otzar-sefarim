import {
  estimateWarpedDimensionsPx,
  warpImageDataPerspective,
  type FourCornersNormalized,
} from "../../../../shared/torah/perspectiveWarp.ts";

export async function applyPerspectiveWarpToImageUrl(
  sourceUrl: string,
  corners: FourCornersNormalized,
  options?: { targetWidthCm?: number | null; targetHeightCm?: number | null }
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("טעינת התמונה ליישור פרספקטיבה נכשלה"));
    el.src = sourceUrl;
  });

  const natW = Math.max(1, img.naturalWidth || img.width || 1);
  const natH = Math.max(1, img.naturalHeight || img.height || 1);
  const capScale = Math.min(1, 2200 / Math.max(natW, natH));
  const srcW = Math.max(32, Math.round(natW * capScale));
  const srcH = Math.max(32, Math.round(natH * capScale));

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) return sourceUrl;
  srcCtx.drawImage(img, 0, 0, srcW, srcH);
  const srcImgData = srcCtx.getImageData(0, 0, srcW, srcH);

  const { dstWidth, dstHeight } = estimateWarpedDimensionsPx({
    srcWidth: srcW,
    srcHeight: srcH,
    corners,
    targetWidthCm: options?.targetWidthCm ?? null,
    targetHeightCm: options?.targetHeightCm ?? null,
    maxWidthPx: 2000,
  });

  const dstBytes = warpImageDataPerspective({
    srcData: srcImgData.data,
    srcWidth: srcW,
    srcHeight: srcH,
    dstWidth,
    dstHeight,
    corners,
  });

  const dstCanvas = document.createElement("canvas");
  dstCanvas.width = dstWidth;
  dstCanvas.height = dstHeight;
  const dstCtx = dstCanvas.getContext("2d");
  if (!dstCtx) return sourceUrl;
  const outImageData = new ImageData(new Uint8ClampedArray(dstBytes), dstWidth, dstHeight);
  dstCtx.putImageData(outImageData, 0, 0);
  return dstCanvas.toDataURL("image/jpeg", 0.92);
}
