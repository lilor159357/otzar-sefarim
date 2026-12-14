import { useEffect, useRef, type RefObject } from "react";

export interface WheelZoomOptions {
  min: number;
  max: number;
  step: number;
  minTrackpadStep?: number;
  precision?: number;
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

export function computeRelativeScrollDelta(
  prevContentOrigin: number,
  prevContentSize: number,
  newContentOrigin: number,
  newContentSize: number,
  clientCoord: number
): number {
  if (prevContentSize <= 0 || newContentSize <= 0) return 0;
  const rel = (clientCoord - prevContentOrigin) / prevContentSize;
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
 * Enables Ctrl+Wheel (or Cmd+Wheel) zoom inside an image viewport without
 * triggering browser/Electron page zoom, keeping the point under the cursor anchored.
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

  useEffect(() => {
    if (!enabled) return;
    const listenEl = (listenRef?.current ?? containerRef.current) as HTMLElement | null;
    if (!listenEl) return;

    let rafId = 0;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();

      const prevZoom = zoomRef.current;
      const nextZoom = computeNextWheelZoom(prevZoom, e.deltaY, optsRef.current);
      if (nextZoom === prevZoom) return;

      const containerEl = containerRef.current;
      const contentEl = contentRef?.current ?? containerEl;
      const prevRect = contentEl ? contentEl.getBoundingClientRect() : null;
      const clientX = e.clientX;
      const clientY = e.clientY;

      zoomRef.current = nextZoom;
      setZoomRef.current(nextZoom);

      if (containerEl && contentEl && prevRect && prevRect.width > 0 && prevRect.height > 0) {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          const el = containerRef.current;
          const cEl = contentRef?.current ?? el;
          if (!el || !cEl) return;
          const newRect = cEl.getBoundingClientRect();
          const dx = computeRelativeScrollDelta(
            prevRect.left,
            prevRect.width,
            newRect.left,
            newRect.width,
            clientX
          );
          const dy = computeRelativeScrollDelta(
            prevRect.top,
            prevRect.height,
            newRect.top,
            newRect.height,
            clientY
          );
          if (Math.abs(dx) >= 0.5) el.scrollLeft += dx;
          if (Math.abs(dy) >= 0.5) el.scrollTop += dy;
        });
      }
    };

    listenEl.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      listenEl.removeEventListener("wheel", handleWheel);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [enabled, containerRef, contentRef, listenRef]);
}
