export type CatalogSubTab = "manual" | "ai-scan" | "ai-review";

export interface CapturedFrame {
  dataUrl: string;
  base64: string;
  compKb: number;
}

export interface MissingSetSummaryItem {
  setName: string;
  count: number;
  missingCount: number;
  slots: any[];
}

export interface ShelfExistingSetInfo {
  set_name: string;
  count: number;
  author: string;
  publisher: string;
  cabinet_id: number | null;
  cabinet_code: string;
  shelf_number: number | null;
}

export interface RevExistingSetInfo {
  set_name: string;
  count: number;
  author: string;
  authors?: string[];
  publisher: string;
  pub_year: string;
  edition: string;
  category: string;
  categories?: string[];
  format_size: string;
  status?: string;
  cabinet_id: number | null;
  cabinet_code: string;
  shelf_number: number | null;
  sampleBooks?: any[];
}

export interface RevVolumeRow {
  title?: string;
  volume: string;
  sub_series?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
  coverage_range?: string;
  format_size?: string;
  pub_year?: string;
  copiesCount: number;
  notes?: string;
  scanOrder?: number;
}

export async function compressImageToJpeg(
  source: File | HTMLVideoElement,
  maxDim = 1400,
  quality = 0.82
): Promise<{ base64: string; origKb: number; compKb: number }> {
  let width = 0;
  let height = 0;
  let origBytes = 0;
  let drawTarget: CanvasImageSource;

  if (source instanceof File) {
    origBytes = source.size;
    const url = URL.createObjectURL(source);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      drawTarget = img;

      const scale = Math.min(1, maxDim / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(drawTarget, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      const base64 = dataUrl.split(",")[1] || "";
      const compBytes = Math.round((base64.length * 3) / 4);
      return {
        base64,
        origKb: Math.max(1, Math.round(origBytes / 1024)),
        compKb: Math.max(1, Math.round(compBytes / 1024)),
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    width = source.videoWidth || 1280;
    height = source.videoHeight || 720;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.drawImage(source, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const base64 = dataUrl.split(",")[1] || "";
    const compBytes = Math.round((base64.length * 3) / 4);
    return {
      base64,
      origKb: Math.max(1, Math.round((width * height) / 1024)),
      compKb: Math.max(1, Math.round(compBytes / 1024)),
    };
  }
}

