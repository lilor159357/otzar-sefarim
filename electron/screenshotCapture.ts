import { ipcMain, type BrowserWindow } from "electron";
import { encodeImageUnderLimit } from "../shared/torah/screenshotCaptureUtils.ts";

export interface CaptureScreenshotResult {
  ok: boolean;
  dataUrl?: string;
  error?: string;
}

export function registerScreenshotCaptureIpc(getMainWindow: () => BrowserWindow | null): void {
  try {
    ipcMain.removeHandler("app:capture-screenshot");
  } catch {}

  ipcMain.handle("app:capture-screenshot", async (): Promise<CaptureScreenshotResult> => {
    try {
      const win = getMainWindow();
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
        return { ok: false, error: "Window unavailable" };
      }
      const image = await win.webContents.capturePage();
      if (!image || image.isEmpty()) {
        return { ok: false, error: "Empty capture" };
      }
      const originalSize = image.getSize();
      const dataUrl = encodeImageUnderLimit((dims, quality) => {
        const resized =
          dims.width === originalSize.width && dims.height === originalSize.height
            ? image
            : image.resize({ width: dims.width, height: dims.height, quality: "good" });
        const jpeg = resized.toJPEG(quality);
        return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
      }, originalSize);

      if (!dataUrl) {
        return { ok: false, error: "Screenshot exceeds size limit" };
      }
      return { ok: true, dataUrl };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to capture screenshot",
      };
    }
  });
}
