import { MAX_SCREENSHOT_BASE64_LENGTH } from "../../../shared/torah/bugReportUtils.ts";

export async function compressImageToJpegDataUrl(
  file: File | Blob,
  maxWidth = 1280,
  initialQuality = 0.72
): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("לא ניתן לקרוא את התמונה שנבחרה"));
      el.src = objectUrl;
    });

    const scale = img.width > maxWidth ? maxWidth / img.width : 1;
    let width = Math.max(1, Math.round(img.width * scale));
    let height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("הדפדפן לא תומך בדחיסת תמונה");

    const qualities = [initialQuality, 0.58, 0.45, 0.34];
    for (let pass = 0; pass < 3; pass++) {
      canvas.width = width;
      canvas.height = height;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      for (const q of qualities) {
        const dataUrl = canvas.toDataURL("image/jpeg", q);
        if (dataUrl.length <= MAX_SCREENSHOT_BASE64_LENGTH) {
          return dataUrl;
        }
      }
      width = Math.max(320, Math.round(width * 0.78));
      height = Math.max(240, Math.round(height * 0.78));
    }

    throw new Error("התמונה גדולה מדי גם לאחר דחיסה — נסה צילום ממוקד יותר");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function extractImageFileFromPasteEvent(e: React.ClipboardEvent): File | null {
  const items = e.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  return null;
}
