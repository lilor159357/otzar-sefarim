import { MAX_SCREENSHOT_BASE64_LENGTH } from "./bugReportUtils.ts";

export const SCREENSHOT_MAX_WIDTH = 1280;
export const SCREENSHOT_QUALITY_STEPS = [72, 62, 52, 42, 34, 26] as const;
export const SCREENSHOT_SCALE_STEPS = [1, 0.85, 0.72] as const;

export interface ImageSize {
  width: number;
  height: number;
}

export function computeResizedDimensions(
  width: number,
  height: number,
  maxWidth: number = SCREENSHOT_MAX_WIDTH
): ImageSize {
  const w = Math.max(0, Math.round(Number(width) || 0));
  const h = Math.max(0, Math.round(Number(height) || 0));
  if (w === 0 || h === 0) return { width: 0, height: 0 };
  if (w <= maxWidth) return { width: w, height: h };
  const scale = maxWidth / w;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/**
 * Encodes a captured image via the provided callback (Electron nativeImage or test stub),
 * stepping down JPEG quality and dimensions if needed so the resulting data URL stays
 * strictly within Firestore's base64 limit (420KB by default).
 */
export function encodeImageUnderLimit(
  encoder: (dims: ImageSize, quality: number) => string,
  originalSize: ImageSize,
  options?: {
    maxWidth?: number;
    maxLength?: number;
    qualitySteps?: readonly number[];
    scaleSteps?: readonly number[];
  }
): string | null {
  const maxWidth = options?.maxWidth ?? SCREENSHOT_MAX_WIDTH;
  const maxLength = options?.maxLength ?? MAX_SCREENSHOT_BASE64_LENGTH;
  const qualitySteps = options?.qualitySteps ?? SCREENSHOT_QUALITY_STEPS;
  const scaleSteps = options?.scaleSteps ?? SCREENSHOT_SCALE_STEPS;

  const baseDims = computeResizedDimensions(originalSize.width, originalSize.height, maxWidth);
  if (baseDims.width === 0 || baseDims.height === 0) return null;

  for (const scale of scaleSteps) {
    const dims: ImageSize = {
      width: Math.max(1, Math.round(baseDims.width * scale)),
      height: Math.max(1, Math.round(baseDims.height * scale)),
    };
    for (const quality of qualitySteps) {
      const dataUrl = encoder(dims, quality);
      if (dataUrl && dataUrl.startsWith("data:image/jpeg;base64,") && dataUrl.length <= maxLength) {
        return dataUrl;
      }
    }
  }
  return null;
}

export function shouldSkipAutoCapture(state: {
  showPinModal?: boolean;
  hasPinModalElement?: boolean;
  hasPasswordInputFocused?: boolean;
}): boolean {
  return Boolean(state.showPinModal || state.hasPinModalElement || state.hasPasswordInputFocused);
}

export interface BugCaptureModeState {
  modalOpen: boolean;
  navigating: boolean;
  floatingBarHidden: boolean;
}

export const INITIAL_BUG_CAPTURE_STATE: BugCaptureModeState = {
  modalOpen: false,
  navigating: false,
  floatingBarHidden: false,
};

export function openBugModalState(): BugCaptureModeState {
  return { modalOpen: true, navigating: false, floatingBarHidden: false };
}

export function startNavigateCapture(prev: BugCaptureModeState): BugCaptureModeState {
  if (!prev.modalOpen) return prev;
  return { modalOpen: true, navigating: true, floatingBarHidden: false };
}

export function beginFloatingBarCapture(prev: BugCaptureModeState): BugCaptureModeState {
  if (!prev.navigating) return prev;
  return { ...prev, floatingBarHidden: true };
}

export function finishFloatingBarCapture(): BugCaptureModeState {
  return { modalOpen: true, navigating: false, floatingBarHidden: false };
}

export function cancelNavigateCapture(prev: BugCaptureModeState): BugCaptureModeState {
  if (!prev.navigating) return prev;
  return { modalOpen: true, navigating: false, floatingBarHidden: false };
}
