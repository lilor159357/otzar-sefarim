import React, { useEffect, useRef, useState } from "react";
import { Check, Crop, RotateCcw, Sparkles, X } from "lucide-react";

export interface CropResult {
  dataUrl: string;
  base64: string;
  compKb: number;
  width: number;
  height: number;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type DragHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "move" | "draw";

interface ImageCropModalProps {
  open: boolean;
  imageSrc: string;
  title?: string;
  subtitle?: string;
  initialRotation?: number;
  maxOutputDim?: number;
  jpegQuality?: number;
  confirmLabel?: string;
  secondaryActionLabel?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (result: CropResult) => Promise<void> | void;
  onSecondaryConfirm?: (result: CropResult) => Promise<void> | void;
}

const DEFAULT_CROP: CropRect = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
const MIN_FRAC = 0.04;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const ImageCropModal: React.FC<ImageCropModalProps> = ({
  open,
  imageSrc,
  title = "חיתוך תמונה לפני שליחה",
  subtitle = "גרור את הפינות או השוליים כדי להשאיר רק את הספרים מהסט הרצוי",
  initialRotation = 0,
  maxOutputDim = 1800,
  jpegQuality = 0.9,
  confirmLabel = "אשר חיתוך",
  secondaryActionLabel,
  busy = false,
  onClose,
  onConfirm,
  onSecondaryConfirm,
}) => {
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const loadedImgRef = useRef<HTMLImageElement | null>(null);

  const [resolvedSrc, setResolvedSrc] = useState<string>("");
  const [natSize, setNatSize] = useState<{ w: number; h: number } | null>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 680, h: 460 });
  const [crop, setCrop] = useState<CropRect>(DEFAULT_CROP);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
    anchorX: number;
    anchorY: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setCrop(DEFAULT_CROP);
    setLoadErr(null);
    setNatSize(null);
    setResolvedSrc("");
    loadedImgRef.current = null;

    let cancelled = false;
    const rawImg = new Image();
    rawImg.onload = () => {
      if (cancelled) return;
      const rot = ((Math.round(initialRotation / 90) * 90) % 360 + 360) % 360;
      if (rot === 0) {
        loadedImgRef.current = rawImg;
        setNatSize({ w: rawImg.naturalWidth || rawImg.width, h: rawImg.naturalHeight || rawImg.height });
        setResolvedSrc(imageSrc);
        return;
      }
      const w = rawImg.naturalWidth || rawImg.width || 1;
      const h = rawImg.naturalHeight || rawImg.height || 1;
      const swap = rot === 90 || rot === 270;
      const c = document.createElement("canvas");
      c.width = swap ? h : w;
      c.height = swap ? w : h;
      const ctx = c.getContext("2d");
      if (!ctx) {
        loadedImgRef.current = rawImg;
        setNatSize({ w, h });
        setResolvedSrc(imageSrc);
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      if (rot === 90) {
        ctx.translate(c.width, 0);
        ctx.rotate(Math.PI / 2);
      } else if (rot === 180) {
        ctx.translate(c.width, c.height);
        ctx.rotate(Math.PI);
      } else if (rot === 270) {
        ctx.translate(0, c.height);
        ctx.rotate((3 * Math.PI) / 2);
      }
      ctx.drawImage(rawImg, 0, 0, w, h);
      const bakedUrl = c.toDataURL("image/jpeg", 0.94);
      const bakedImg = new Image();
      bakedImg.onload = () => {
        if (cancelled) return;
        loadedImgRef.current = bakedImg;
        setNatSize({ w: bakedImg.naturalWidth || bakedImg.width, h: bakedImg.naturalHeight || bakedImg.height });
        setResolvedSrc(bakedUrl);
      };
      bakedImg.src = bakedUrl;
    };
    rawImg.onerror = () => {
      if (!cancelled) setLoadErr("לא ניתן לטעון את התמונה לחיתוך");
    };
    rawImg.src = imageSrc;
    return () => {
      cancelled = true;
    };
  }, [open, imageSrc, initialRotation]);

  useEffect(() => {
    if (!open) return;
    const el = stageWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 80 && rect.height > 80) {
        setBoxSize({ w: Math.floor(rect.width - 16), h: Math.floor(rect.height - 16) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !processing) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, processing, onClose]);

  if (!open) return null;

  const natW = natSize?.w || 1;
  const natH = natSize?.h || 1;
  const fitScale = natSize ? Math.min(boxSize.w / natW, boxSize.h / natH) : 1;
  const drawW = Math.max(80, Math.round(natW * fitScale));
  const drawH = Math.max(80, Math.round(natH * fitScale));

  const outPxW = Math.max(1, Math.round(crop.w * natW));
  const outPxH = Math.max(1, Math.round(crop.h * natH));

  const beginDrag = (e: React.PointerEvent, handle: DragHandle) => {
    const ov = overlayRef.current;
    if (!ov) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = ov.getBoundingClientRect();
    const px = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const py = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);

    const effectiveHandle: DragHandle =
      handle === "move" && crop.w >= 0.99 && crop.h >= 0.99 ? "draw" : handle;

    dragRef.current = {
      handle: effectiveHandle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      anchorX: px,
      anchorY: py,
    };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    const ov = overlayRef.current;
    if (!d || !ov) return;
    e.preventDefault();
    const rect = ov.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const dx = (e.clientX - d.startX) / w;
    const dy = (e.clientY - d.startY) / h;
    const sc = d.startCrop;

    if (d.handle === "draw") {
      const curX = clamp((e.clientX - rect.left) / w, 0, 1);
      const curY = clamp((e.clientY - rect.top) / h, 0, 1);
      const nx = Math.min(d.anchorX, curX);
      const ny = Math.min(d.anchorY, curY);
      const nw = Math.max(MIN_FRAC, Math.abs(curX - d.anchorX));
      const nh = Math.max(MIN_FRAC, Math.abs(curY - d.anchorY));
      setCrop({
        x: clamp(nx, 0, 1 - MIN_FRAC),
        y: clamp(ny, 0, 1 - MIN_FRAC),
        w: Math.min(nw, 1 - clamp(nx, 0, 1 - MIN_FRAC)),
        h: Math.min(nh, 1 - clamp(ny, 0, 1 - MIN_FRAC)),
      });
      return;
    }

    if (d.handle === "move") {
      setCrop({
        ...sc,
        x: clamp(sc.x + dx, 0, 1 - sc.w),
        y: clamp(sc.y + dy, 0, 1 - sc.h),
      });
      return;
    }

    let left = sc.x;
    let top = sc.y;
    let right = sc.x + sc.w;
    let bottom = sc.y + sc.h;

    if (d.handle.includes("w")) left = clamp(sc.x + dx, 0, right - MIN_FRAC);
    if (d.handle.includes("e")) right = clamp(sc.x + sc.w + dx, left + MIN_FRAC, 1);
    if (d.handle.includes("n")) top = clamp(sc.y + dy, 0, bottom - MIN_FRAC);
    if (d.handle.includes("s")) bottom = clamp(sc.y + sc.h + dy, top + MIN_FRAC, 1);

    setCrop({
      x: left,
      y: top,
      w: Math.max(MIN_FRAC, right - left),
      h: Math.max(MIN_FRAC, bottom - top),
    });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const renderCropped = (): CropResult => {
    const img = loadedImgRef.current;
    if (!img || !natSize) throw new Error("התמונה עדיין נטענת");
    const sx = Math.max(0, Math.round(crop.x * natSize.w));
    const sy = Math.max(0, Math.round(crop.y * natSize.h));
    const sw = Math.max(8, Math.min(natSize.w - sx, Math.round(crop.w * natSize.w)));
    const sh = Math.max(8, Math.min(natSize.h - sy, Math.round(crop.h * natSize.h)));

    const scale = Math.min(1, maxOutputDim / Math.max(sw, sh));
    const tw = Math.max(1, Math.round(sw * scale));
    const th = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);

    const dataUrl = canvas.toDataURL("image/jpeg", jpegQuality);
    const base64 = dataUrl.split(",")[1] || "";
    const compKb = Math.max(1, Math.round(((base64.length * 3) / 4) / 1024));
    return { dataUrl, base64, compKb, width: tw, height: th };
  };

  const runAction = async (cb?: (r: CropResult) => Promise<void> | void) => {
    if (!cb || busy || processing || !natSize) return;
    setProcessing(true);
    try {
      const result = renderCropped();
      await cb(result);
    } catch (err: any) {
      setLoadErr(err?.message || "שגיאה בחיתוך התמונה");
    } finally {
      setProcessing(false);
    }
  };

  const handles: Array<{ id: DragHandle; pos: string; cursor: string }> = [
    { id: "nw", pos: "-top-1.5 -left-1.5", cursor: "cursor-nwse-resize" },
    { id: "n", pos: "-top-1.5 left-1/2 -translate-x-1/2", cursor: "cursor-ns-resize" },
    { id: "ne", pos: "-top-1.5 -right-1.5", cursor: "cursor-nesw-resize" },
    { id: "e", pos: "top-1/2 -translate-y-1/2 -right-1.5", cursor: "cursor-ew-resize" },
    { id: "se", pos: "-bottom-1.5 -right-1.5", cursor: "cursor-nwse-resize" },
    { id: "s", pos: "-bottom-1.5 left-1/2 -translate-x-1/2", cursor: "cursor-ns-resize" },
    { id: "sw", pos: "-bottom-1.5 -left-1.5", cursor: "cursor-nesw-resize" },
    { id: "w", pos: "top-1/2 -translate-y-1/2 -left-1.5", cursor: "cursor-ew-resize" },
  ];

  const isDisabled = busy || processing || !natSize;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-4xl h-[88vh] max-h-[760px] rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)]">
          <div className="min-w-0">
            <h3 className="font-bold text-sm md:text-base flex items-center gap-2 text-[var(--otzar-text)]">
              <Crop className="w-4 h-4 text-[var(--otzar-accent)] shrink-0" />
              <span className="truncate">{title}</span>
            </h3>
            <p className="text-[11px] text-[var(--otzar-text-muted)] truncate mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            disabled={busy || processing}
            onClick={onClose}
            className="p-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text)] cursor-pointer disabled:opacity-40"
            title="סגור"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          ref={stageWrapRef}
          dir="ltr"
          className="flex-1 min-h-0 bg-slate-950 flex items-center justify-center p-2 overflow-hidden select-none"
        >
          {loadErr ? (
            <div className="text-sm text-red-400 font-medium px-4 text-center">{loadErr}</div>
          ) : !natSize || !resolvedSrc ? (
            <div className="text-xs text-slate-300">טוען תמונה לחיתוך...</div>
          ) : (
            <div
              ref={overlayRef}
              onPointerDown={(e) => beginDrag(e, "draw")}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              style={{ width: `${drawW}px`, height: `${drawH}px` }}
              className="relative touch-none select-none cursor-crosshair shrink-0 shadow-lg"
            >
              <img
                src={resolvedSrc}
                alt="תמונה לחיתוך"
                draggable={false}
                className="w-full h-full object-fill pointer-events-none select-none block"
              />

              {/* Darkened outer masks */}
              <div
                className="absolute left-0 right-0 top-0 bg-black/60 pointer-events-none"
                style={{ height: `${crop.y * 100}%` }}
              />
              <div
                className="absolute left-0 right-0 bottom-0 bg-black/60 pointer-events-none"
                style={{ height: `${Math.max(0, 1 - crop.y - crop.h) * 100}%` }}
              />
              <div
                className="absolute left-0 bg-black/60 pointer-events-none"
                style={{
                  top: `${crop.y * 100}%`,
                  height: `${crop.h * 100}%`,
                  width: `${crop.x * 100}%`,
                }}
              />
              <div
                className="absolute right-0 bg-black/60 pointer-events-none"
                style={{
                  top: `${crop.y * 100}%`,
                  height: `${crop.h * 100}%`,
                  width: `${Math.max(0, 1 - crop.x - crop.w) * 100}%`,
                }}
              />

              {/* Active crop rectangle */}
              <div
                onPointerDown={(e) => beginDrag(e, "move")}
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.w * 100}%`,
                  height: `${crop.h * 100}%`,
                }}
                className="absolute border-2 border-amber-400 cursor-move shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
              >
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/30 pointer-events-none" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/30 pointer-events-none" />
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/30 pointer-events-none" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/30 pointer-events-none" />

                {handles.map((h) => (
                  <div
                    key={h.id}
                    onPointerDown={(e) => beginDrag(e, h.id)}
                    className={`absolute ${h.pos} ${h.cursor} w-3.5 h-3.5 rounded-sm bg-amber-400 border border-slate-900 shadow`}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => setCrop({ x: 0, y: 0, w: 1, h: 1 })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text)] font-medium cursor-pointer disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              תמונה מלאה
            </button>
            {natSize && (
              <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                גודל נבחר: {outPxW}×{outPxH} px
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || processing}
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)] font-medium cursor-pointer disabled:opacity-40"
            >
              ביטול
            </button>
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => void runAction(onConfirm)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] text-white font-bold cursor-pointer disabled:opacity-40"
            >
              <Check className="w-3.5 h-3.5" />
              {processing || busy ? "מעבד..." : confirmLabel}
            </button>
            {secondaryActionLabel && onSecondaryConfirm && (
              <button
                type="button"
                disabled={isDisabled}
                onClick={() => void runAction(onSecondaryConfirm)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-40"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {processing || busy ? "מעבד..." : secondaryActionLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
