import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export interface WheelZoomOptions {
  min: number;
  max: number;
  step: number;
  minTrackpadStep?: number;
  precision?: number;
}

export interface CursorZoomAnchor {
  u: number;
  v: number;
  clientX: number;
  clientY: number;
}

/**
 * Computes zoom step magnitude for a wheel event.
 * Regular mouse wheel notches (|deltaY| >= 40) advance by full `step`;
 * precision trackpad micro-events scale proportionally to avoid overshooting.
 */
export function computeWheelZoomStep(
  deltaY: number,
  notchStep: number,
  minTrackpadStep?: number
): number {
  const absDelta = Math.abs(deltaY);
  if (!Number.isFinite(absDelta) || absDelta === 0) return 0;
  if (absDelta >= 40) return notchStep;
  const fallbackMin = minTrackpadStep ?? Math.min(notchStep, notchStep * 0.25);
  const scaled = notchStep * (absDelta / 40);
  return Math.max(fallbackMin, Math.min(notchStep, scaled));
}

export function computeNextWheelZoom(
  currentZoom: number,
  deltaY: number,
  options: WheelZoomOptions
): number {
  const { min, max, step, minTrackpadStep, precision = 2 } = options;
  if (!Number.isFinite(deltaY) || deltaY === 0) return currentZoom;
  const deltaStep = computeWheelZoomStep(deltaY, step, minTrackpadStep);
  if (deltaStep === 0) return currentZoom;
  // Scroll up (deltaY < 0) zooms in; scroll down (deltaY > 0) zooms out.
  const direction = deltaY < 0 ? 1 : -1;
  const raw = currentZoom + direction * deltaStep;
  const clamped = Math.max(min, Math.min(max, raw));
  const factor = Math.pow(10, precision);
  return Math.round(clamped * factor) / factor;
}

/**
 * Normalizes a cursor coordinate inside a bounding box edge [origin, origin + size] into [0, 1].
 */
export function computeNormalizedCursorPoint(
  contentOrigin: number,
  contentSize: number,
  clientCoord: number
): number {
  if (!Number.isFinite(contentSize) || contentSize <= 0) return 0.5;
  const raw = (clientCoord - contentOrigin) / contentSize;
  if (!Number.isFinite(raw)) return 0.5;
  return Math.max(0, Math.min(1, raw));
}

/**
 * Computes the exact scrollLeft / scrollTop delta required after DOM layout update
 * so that the normalized content point (u, v) stays pinned at (clientX, clientY).
 * Works identically in both LTR and CSSOM RTL scroll containers.
 */
export function computeCursorAnchoredScrollOffset(
  anchor: CursorZoomAnchor,
  newRect: { left: number; top: number; width: number; height: number }
): { dx: number; dy: number } {
  if (
    !Number.isFinite(newRect.width) ||
    !Number.isFinite(newRect.height) ||
    newRect.width <= 0 ||
    newRect.height <= 0
  ) {
    return { dx: 0, dy: 0 };
  }
  const newPointX = newRect.left + anchor.u * newRect.width;
  const newPointY = newRect.top + anchor.v * newRect.height;
  return {
    dx: newPointX - anchor.clientX,
    dy: newPointY - anchor.clientY,
  };
}

export function computeRelativeScrollDelta(
  prevContentOrigin: number,
  prevContentSize: number,
  newContentOrigin: number,
  newContentSize: number,
  clientCoord: number
): number {
  if (prevContentSize <= 0 || newContentSize <= 0) return 0;
  const rel = computeNormalizedCursorPoint(prevContentOrigin, prevContentSize, clientCoord);
  const targetScreenCoord = newContentOrigin + rel * newContentSize;
  return targetScreenCoord - clientCoord;
}

export interface UseCtrlWheelZoomParams<TContainer extends HTMLElement, TContent extends HTMLElement, TListen extends HTMLElement = TContainer> {
  containerRef: RefObject<TContainer | null>;
  contentRef?: RefObject<TContent | null>;
  listenRef?: RefObject<TListen | null>;
  zoom: number;
  setZoom: (nextZoom: number) => void;
  min: number;
  max: number;
  step: number;
  minTrackpadStep?: number;
  precision?: number;
  enabled?: boolean;
}

/**
 * Enables Ctrl+Wheel (or Cmd+Wheel) zoom inside an image/canvas viewport without
 * triggering browser/Electron page zoom, keeping the point under the cursor anchored
 * synchronously in useLayoutEffect right after React commits the zoomed dimensions.
 */
export function useCtrlWheelZoom<
  TContainer extends HTMLElement,
  TContent extends HTMLElement = TContainer,
  TListen extends HTMLElement = TContainer,
>({
  containerRef,
  contentRef,
  listenRef,
  zoom,
  setZoom,
  min,
  max,
  step,
  minTrackpadStep,
  precision = 2,
  enabled = true,
}: UseCtrlWheelZoomParams<TContainer, TContent, TListen>): void {
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const setZoomRef = useRef(setZoom);
  setZoomRef.current = setZoom;

  const optsRef = useRef<WheelZoomOptions>({ min, max, step, minTrackpadStep, precision });
  optsRef.current = { min, max, step, minTrackpadStep, precision };

  const pendingAnchorRef = useRef<CursorZoomAnchor | null>(null);

  useEffect(() => {
    if (!enabled) {
      pendingAnchorRef.current = null;
      return;
    }
    const listenEl = (listenRef?.current ?? containerRef.current) as HTMLElement | null;
    if (!listenEl) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();

      const prevZoom = zoomRef.current;
      const nextZoom = computeNextWheelZoom(prevZoom, e.deltaY, optsRef.current);
      if (nextZoom === prevZoom) return;

      // Preserve the original (u, v) pre-DOM-update anchor if rapid wheel events fire
      // before React commits useLayoutEffect.
      if (pendingAnchorRef.current === null) {
        const containerEl = containerRef.current;
        const contentEl = contentRef?.current ?? containerEl;
        if (containerEl && contentEl) {
          const prevRect = contentEl.getBoundingClientRect();
          if (prevRect.width > 0 && prevRect.height > 0) {
            pendingAnchorRef.current = {
              u: computeNormalizedCursorPoint(prevRect.left, prevRect.width, e.clientX),
              v: computeNormalizedCursorPoint(prevRect.top, prevRect.height, e.clientY),
              clientX: e.clientX,
              clientY: e.clientY,
            };
          }
        }
      }

      zoomRef.current = nextZoom;
      setZoomRef.current(nextZoom);
    };

    listenEl.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      listenEl.removeEventListener("wheel", handleWheel);
      pendingAnchorRef.current = null;
    };
  }, [enabled, containerRef, contentRef, listenRef]);

  useLayoutEffect(() => {
    if (!enabled) {
      pendingAnchorRef.current = null;
      return;
    }
    const anchor = pendingAnchorRef.current;
    if (!anchor) return;
    pendingAnchorRef.current = null;

    const containerEl = containerRef.current;
    const contentEl = contentRef?.current ?? containerEl;
    if (!containerEl || !contentEl) return;

    const newRect = contentEl.getBoundingClientRect();
    const { dx, dy } = computeCursorAnchoredScrollOffset(anchor, newRect);
    if (Math.abs(dx) >= 0.5) containerEl.scrollLeft += dx;
    if (Math.abs(dy) >= 0.5) containerEl.scrollTop += dy;
  }, [zoom, enabled, containerRef, contentRef]);
}
