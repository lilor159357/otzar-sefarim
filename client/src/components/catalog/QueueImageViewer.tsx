import React, { useRef, useState } from "react";
import { Crop, Maximize2, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import type { AiQueueItem } from "../../types.ts";
import { getAdminToken } from "../../lib/adminSession.ts";
import { useCtrlWheelZoom } from "../../lib/ctrlWheelZoom.ts";
import { ImageCropModal } from "./ImageCropModal.tsx";

interface QueueImageViewerProps {
  activeReviewItem: AiQueueItem;
  activeImageIndex: number;
  setActiveImageIndex: React.Dispatch<React.SetStateAction<number>>;
  imgZoom: number;
  setImgZoom: React.Dispatch<React.SetStateAction<number>>;
  imgRotate: number;
  setImgRotate: React.Dispatch<React.SetStateAction<number>>;
  imgCacheBuster: number;
  imgNaturalSize: { w: number; h: number } | null;
  setImgNaturalSize: React.Dispatch<React.SetStateAction<{ w: number; h: number } | null>>;
  imgBoxSize: { w: number; h: number };
  imgFullscreen: boolean;
  setImgFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  isDraggingImg: boolean;
  setIsDraggingImg: React.Dispatch<React.SetStateAction<boolean>>;
  imgViewerRef: React.RefObject<HTMLDivElement | null>;
  imgDragRef: React.MutableRefObject<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>;
  rotatingOnDisk: boolean;
  onRotateImageOnDisk: () => Promise<void>;
  onSaveCroppedImageOnDisk: (croppedDataUrl: string, reanalyzeAfter?: boolean) => Promise<void>;
}

export const QueueImageViewer: React.FC<QueueImageViewerProps> = ({
  activeReviewItem,
  activeImageIndex,
  setActiveImageIndex,
  imgZoom,
  setImgZoom,
  imgRotate,
  setImgRotate,
  imgCacheBuster,
  imgNaturalSize,
  setImgNaturalSize,
  imgBoxSize,
  imgFullscreen,
  setImgFullscreen,
  isDraggingImg,
  setIsDraggingImg,
  imgViewerRef,
  imgDragRef,
  rotatingOnDisk,
  onRotateImageOnDisk,
  onSaveCroppedImageOnDisk,
}) => {
  const [showCropModal, setShowCropModal] = useState(false);
  const [isDraggingLightbox, setIsDraggingLightbox] = useState(false);
  const inlineStageRef = useRef<HTMLDivElement>(null);
  const lightboxDialogRef = useRef<HTMLDivElement>(null);
  const lightboxViewerRef = useRef<HTMLDivElement>(null);
  const lightboxStageRef = useRef<HTMLDivElement>(null);
  const lightboxDragRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);
  const currentImgUrl = `/api/ai-queue/image/${activeReviewItem.id}?index=${activeImageIndex}&adminToken=${encodeURIComponent(getAdminToken())}&t=${imgCacheBuster}`;

  useCtrlWheelZoom({
    containerRef: imgViewerRef,
    contentRef: inlineStageRef,
    zoom: imgZoom,
    setZoom: setImgZoom,
    min: 0.5,
    max: 4,
    step: 0.25,
    precision: 2,
    enabled: Boolean(activeReviewItem.has_image) && !showCropModal && !imgFullscreen,
  });

  useCtrlWheelZoom({
    containerRef: lightboxViewerRef,
    contentRef: lightboxStageRef,
    listenRef: lightboxDialogRef,
    zoom: imgZoom,
    setZoom: setImgZoom,
    min: 0.5,
    max: 4,
    step: 0.25,
    precision: 2,
    enabled: imgFullscreen && Boolean(activeReviewItem.has_image) && !showCropModal,
  });

  return (
    <div className="lg:col-span-5 lg:sticky lg:top-2 lg:self-start rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3 space-y-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold">
          צילום שער הספר (#{activeReviewItem.id})
          {(activeReviewItem.image_count ?? 1) > 1 ? ` · דף ${activeImageIndex + 1} מתוך ${activeReviewItem.image_count}` : ""}
          {activeReviewItem.source_relay_id ? " · נשלח מהנייד" : ""}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setImgZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="p-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
            title="הקטן (או Ctrl + גלגלת)"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setImgZoom(1)}
            className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[11px] font-medium tabular-nums cursor-pointer"
            title="איפוס זום ל-100%"
          >
            {Math.round(imgZoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setImgZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
            className="p-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
            title="הגדל (או Ctrl + גלגלת)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setImgRotate((r) => (r + 90) % 360)}
            className="p-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
            title="סובב 90° בתצוגה"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          {activeReviewItem.has_image && (
            <>
              <button
                type="button"
                disabled={rotatingOnDisk}
                onClick={() => setShowCropModal(true)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--otzar-accent)]/50 bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer text-[11px] font-bold"
                title="חתוך תמונה ושמור (להסרת ספרים מסטים סמוכים)"
              >
                <Crop className="w-3.5 h-3.5" />
                חתוך
              </button>
              <button
                type="button"
                disabled={rotatingOnDisk}
                onClick={onRotateImageOnDisk}
                className="px-2 py-1 rounded border border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 cursor-pointer text-[11px] font-bold"
                title="סובב 90° לצמיתות ושמור בדיסק לקריאת AI ישרה"
              >
                {rotatingOnDisk ? "שומר..." : "סובב 90° ושמור"}
              </button>
            </>
          )}
          {activeReviewItem.has_image && (
            <button
              type="button"
              onClick={() => setImgFullscreen(true)}
              className="p-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
              title="הגדל למסך מלא"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      {(activeReviewItem.image_count ?? 1) > 1 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          {Array.from({ length: activeReviewItem.image_count || 1 }, (_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setActiveImageIndex(i)}
              className={`px-2.5 py-1 rounded text-xs font-medium border cursor-pointer ${
                activeImageIndex === i
                  ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent)] text-white"
                  : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
              }`}
            >
              דף {i + 1}
            </button>
          ))}
        </div>
      )}
      <div
        ref={imgViewerRef}
        role="application"
        aria-label="תצוגת תמונת שער"
        tabIndex={0}
        dir="ltr"
        onKeyDown={(e) => {
          if (!imgViewerRef.current) return;
          if (e.key === "ArrowLeft") imgViewerRef.current.scrollLeft -= 40;
          else if (e.key === "ArrowRight") imgViewerRef.current.scrollLeft += 40;
          else if (e.key === "ArrowUp") imgViewerRef.current.scrollTop -= 40;
          else if (e.key === "ArrowDown") imgViewerRef.current.scrollTop += 40;
        }}
        onMouseDown={(e) => {
          if (!imgViewerRef.current || imgZoom <= 1) return;
          setIsDraggingImg(true);
          imgDragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            scrollLeft: imgViewerRef.current.scrollLeft,
            scrollTop: imgViewerRef.current.scrollTop,
          };
        }}
        onMouseMove={(e) => {
          if (!isDraggingImg || !imgDragRef.current || !imgViewerRef.current) return;
          e.preventDefault();
          const dx = e.clientX - imgDragRef.current.startX;
          const dy = e.clientY - imgDragRef.current.startY;
          imgViewerRef.current.scrollLeft = imgDragRef.current.scrollLeft - dx;
          imgViewerRef.current.scrollTop = imgDragRef.current.scrollTop - dy;
        }}
        onMouseUp={() => {
          setIsDraggingImg(false);
          imgDragRef.current = null;
        }}
        onMouseLeave={() => {
          setIsDraggingImg(false);
          imgDragRef.current = null;
        }}
        className={`h-[380px] lg:h-[calc(100vh-225px)] min-h-[280px] max-h-[540px] overflow-auto rounded-lg border border-[var(--otzar-border-muted)] bg-black/5 select-none ${
          imgZoom > 1 ? (isDraggingImg ? "cursor-grabbing" : "cursor-grab") : ""
        }`}
      >
        {activeReviewItem.has_image ? (
          (() => {
            const natW = imgNaturalSize?.w || 800;
            const natH = imgNaturalSize?.h || 1000;
            const rotated = imgRotate % 180 !== 0;
            const availW = Math.max(200, imgBoxSize.w - 20);
            const availH = Math.max(200, imgBoxSize.h - 20);
            const fitScale = Math.min(
              availW / (rotated ? natH : natW),
              availH / (rotated ? natW : natH)
            );
            const drawW = Math.max(40, Math.round(natW * fitScale * imgZoom));
            const drawH = Math.max(40, Math.round(natH * fitScale * imgZoom));
            const stageW = rotated ? drawH : drawW;
            const stageH = rotated ? drawW : drawH;
            return (
              <div className="w-fit h-fit min-w-full min-h-full flex items-center justify-center p-2">
                <div
                  ref={inlineStageRef}
                  style={{ width: `${stageW}px`, height: `${stageH}px` }}
                  className="relative shrink-0 flex items-center justify-center"
                >
                  <img
                    src={currentImgUrl}
                    alt="שער הספר"
                    draggable={false}
                    onLoad={(e) => {
                      const w = e.currentTarget.naturalWidth;
                      const h = e.currentTarget.naturalHeight;
                      if (w > 0 && h > 0) setImgNaturalSize({ w, h });
                    }}
                    style={{
                      width: `${drawW}px`,
                      height: `${drawH}px`,
                      maxWidth: "none",
                      maxHeight: "none",
                      transform: `rotate(${imgRotate}deg)`,
                      transition: "transform 150ms ease",
                    }}
                    className="shrink-0 object-contain select-none"
                  />
                </div>
              </div>
            );
          })()
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <span className="text-xs text-[var(--otzar-text-muted)]">תמונה לא זמינה</span>
          </div>
        )}
      </div>
      {imgFullscreen && activeReviewItem.has_image && (
        <div
          ref={lightboxDialogRef}
          className="fixed inset-0 z-50 bg-black/85 flex flex-col p-4"
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            aria-label="סגור"
            tabIndex={-1}
            onClick={() => setImgFullscreen(false)}
            className="fixed inset-0 cursor-default bg-transparent"
          />
          <div className="relative z-10 flex items-center justify-between gap-3 pb-3 text-white text-xs">
            <span className="font-bold">
              צילום שער הספר (#{activeReviewItem.id})
              {(activeReviewItem.image_count ?? 1) > 1 ? ` · דף ${activeImageIndex + 1} מתוך ${activeReviewItem.image_count}` : ""}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setImgZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                className="p-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="הקטן (או Ctrl + גלגלת)"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setImgZoom(1)}
                className="px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/20 tabular-nums cursor-pointer"
              >
                {Math.round(imgZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setImgZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                className="p-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="הגדל (או Ctrl + גלגלת)"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={rotatingOnDisk}
                onClick={() => {
                  setImgFullscreen(false);
                  setShowCropModal(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer text-xs font-semibold"
                title="חתוך תמונה"
              >
                <Crop className="w-4 h-4" />
                חתוך
              </button>
              <button
                type="button"
                onClick={() => setImgRotate((r) => (r + 90) % 360)}
                className="p-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="סובב 90°"
              >
                <RotateCw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setImgFullscreen(false)}
                className="p-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="סגור מסך מלא"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div
            ref={lightboxViewerRef}
            dir="ltr"
            onMouseDown={(e) => {
              if (!lightboxViewerRef.current || imgZoom <= 1) return;
              setIsDraggingLightbox(true);
              lightboxDragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                scrollLeft: lightboxViewerRef.current.scrollLeft,
                scrollTop: lightboxViewerRef.current.scrollTop,
              };
            }}
            onMouseMove={(e) => {
              if (!isDraggingLightbox || !lightboxDragRef.current || !lightboxViewerRef.current) return;
              e.preventDefault();
              const dx = e.clientX - lightboxDragRef.current.startX;
              const dy = e.clientY - lightboxDragRef.current.startY;
              lightboxViewerRef.current.scrollLeft = lightboxDragRef.current.scrollLeft - dx;
              lightboxViewerRef.current.scrollTop = lightboxDragRef.current.scrollTop - dy;
            }}
            onMouseUp={() => {
              setIsDraggingLightbox(false);
              lightboxDragRef.current = null;
            }}
            onMouseLeave={() => {
              setIsDraggingLightbox(false);
              lightboxDragRef.current = null;
            }}
            className={`relative z-10 flex-1 overflow-auto rounded-xl bg-black/40 select-none ${
              imgZoom > 1 ? (isDraggingLightbox ? "cursor-grabbing" : "cursor-grab") : ""
            }`}
          >
            <div className="w-fit h-fit min-w-full min-h-full flex items-center justify-center p-6">
              {(() => {
                const natW = imgNaturalSize?.w || 0;
                const natH = imgNaturalSize?.h || 0;
                const rotated = imgRotate % 180 !== 0;
                const fitScale =
                  natW > 0 && natH > 0
                    ? Math.min(900 / (rotated ? natH : natW), 680 / (rotated ? natW : natH))
                    : 1;
                const drawW = natW > 0 ? Math.max(40, Math.round(natW * fitScale * imgZoom)) : 0;
                const drawH = natH > 0 ? Math.max(40, Math.round(natH * fitScale * imgZoom)) : 0;
                const stageW = rotated ? drawH : drawW;
                const stageH = rotated ? drawW : drawH;
                return (
                  <div
                    ref={lightboxStageRef}
                    style={drawW > 0 && drawH > 0 ? { width: `${stageW}px`, height: `${stageH}px` } : undefined}
                    className="relative shrink-0 flex items-center justify-center"
                  >
                    <img
                      src={currentImgUrl}
                      alt="שער הספר בהגדלה"
                      draggable={false}
                      style={{
                        width: drawW > 0 ? `${drawW}px` : undefined,
                        height: drawH > 0 ? `${drawH}px` : undefined,
                        maxWidth: drawW > 0 ? "none" : "90vw",
                        maxHeight: drawH > 0 ? "none" : "80vh",
                        transform: `rotate(${imgRotate}deg)`,
                      }}
                      className="shrink-0 object-contain select-none"
                    />
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      <ImageCropModal
        open={showCropModal && Boolean(activeReviewItem.has_image)}
        imageSrc={currentImgUrl}
        initialRotation={imgRotate}
        title={`חיתוך תמונה (#${activeReviewItem.id} · דף ${activeImageIndex + 1})`}
        subtitle="השאר בתמונה רק את הספרים הרצויים — תוכל לשמור בלבד או לשמור ולשלוח לפענוח AI מחדש"
        maxOutputDim={2800}
        jpegQuality={0.92}
        confirmLabel="שמור חיתוך בלבד"
        secondaryActionLabel="שמור חיתוך ופענח מחדש עם AI"
        busy={rotatingOnDisk}
        onClose={() => setShowCropModal(false)}
        onConfirm={async (res) => {
          await onSaveCroppedImageOnDisk(res.dataUrl, false);
          setShowCropModal(false);
        }}
        onSecondaryConfirm={async (res) => {
          await onSaveCroppedImageOnDisk(res.dataUrl, true);
          setShowCropModal(false);
        }}
      />
    </div>
  );
};

