import { shouldSkipAutoCapture } from "../../../shared/torah/screenshotCaptureUtils.ts";

interface OtzarDesktopBridge {
  isElectron?: boolean;
  captureScreenshot?: () => Promise<string | null>;
}

function getDesktopBridge(): OtzarDesktopBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as unknown as { otzarDesktop?: OtzarDesktopBridge }).otzarDesktop;
  return bridge && typeof bridge === "object" ? bridge : null;
}

export function canNativeCaptureScreenshot(): boolean {
  const bridge = getDesktopBridge();
  return typeof bridge?.captureScreenshot === "function";
}

export async function captureDesktopScreenshot(): Promise<string | null> {
  const bridge = getDesktopBridge();
  if (typeof bridge?.captureScreenshot !== "function") return null;
  try {
    const dataUrl = await bridge.captureScreenshot();
    if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
      return dataUrl;
    }
    return null;
  } catch {
    return null;
  }
}

export function isPrivacySensitiveScreenActive(showPinModal: boolean): boolean {
  if (typeof document === "undefined") return showPinModal;
  const hasPinModalElement = Boolean(document.querySelector('[data-pin-modal="true"]'));
  const active = document.activeElement;
  const hasPasswordInputFocused =
    active instanceof HTMLInputElement &&
    (active.type === "password" ||
      String(active.placeholder || "").trim().toUpperCase() === "PIN");
  return shouldSkipAutoCapture({
    showPinModal,
    hasPinModalElement,
    hasPasswordInputFocused,
  });
}

export function waitFramesForRepaint(extraDelayMs = 85): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      window.setTimeout(resolve, extraDelayMs);
    };
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(finish);
      });
    } else {
      finish();
    }
  });
}
