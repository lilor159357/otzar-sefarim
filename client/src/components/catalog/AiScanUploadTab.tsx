import React, { useState } from "react";
import { AlertTriangle, BookCopy, Camera, CheckCircle2, Crop, FolderOpen, ImagePlus, Upload, X } from "lucide-react";
import type { AiQueueItem, CabinetRow } from "../../types.ts";
import { AutocompleteInput } from "../AutocompleteInput.tsx";
import type { CapturedFrame, CatalogSubTab, ShelfExistingSetInfo } from "./catalogTypes.ts";
import { ShelfSetScanPanel } from "./ShelfSetScanPanel.tsx";
import { AiQueueMonitorBar } from "./AiQueueMonitorBar.tsx";
import { ImageCropModal } from "./ImageCropModal.tsx";

interface AiScanUploadTabProps {
  hasApiKey: boolean;
  aiError: string | null;
  compressionStats: string | null;
  scanMode: "standard" | "shelf-set";
  setScanMode: React.Dispatch<React.SetStateAction<"standard" | "shelf-set">>;
  stickySetEnabled: boolean;
  setStickySetEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  stickyBatchId: string;
  setStickyBatchId: React.Dispatch<React.SetStateAction<string>>;
  stickyPresetSetName: string;
  setStickyPresetSetName: React.Dispatch<React.SetStateAction<string>>;
  uploadMode: "single_book" | "batch_books";
  setUploadMode: React.Dispatch<React.SetStateAction<"single_book" | "batch_books">>;
  uploadingAi: boolean;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  folderInputRef: React.RefObject<HTMLInputElement | null>;
  onUploadFiles: (fileList: FileList | null) => Promise<void>;
  cameraOpen: boolean;
  cameraErr: string | null;
  stagedFrames: CapturedFrame[];
  setStagedFrames: React.Dispatch<React.SetStateAction<CapturedFrame[]>>;
  reviewingShot: boolean;
  setReviewingShot: React.Dispatch<React.SetStateAction<boolean>>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onStartWebcam: () => Promise<void>;
  onStopWebcam: () => void;
  onCaptureFrameToStage: () => Promise<void>;
  onRetakeLastStagedFrame: () => void;
  onConfirmStagedBookToQueue: () => Promise<void>;
  cabinets: CabinetRow[];
  shelfTitleImages: CapturedFrame[];
  setShelfTitleImages: React.Dispatch<React.SetStateAction<CapturedFrame[]>>;
  shelfSpineImages: CapturedFrame[];
  setShelfSpineImages: React.Dispatch<React.SetStateAction<CapturedFrame[]>>;
  shelfCabId: string;
  setShelfCabId: React.Dispatch<React.SetStateAction<string>>;
  shelfNum: number;
  setShelfNum: React.Dispatch<React.SetStateAction<number>>;
  shelfPresetSetName: string;
  setShelfPresetSetName: React.Dispatch<React.SetStateAction<string>>;
  shelfExistingSet: ShelfExistingSetInfo | null;
  shelfTitleInputRef: React.RefObject<HTMLInputElement | null>;
  shelfSpineInputRef: React.RefObject<HTMLInputElement | null>;
  onPickShelfTitleFiles: (fileList: FileList | null) => Promise<void>;
  onPickShelfSpineFiles: (fileList: FileList | null) => Promise<void>;
  onSubmitShelfSet: () => Promise<void>;
  queueItems: AiQueueItem[];
  pendingCount: number;
  doneCount: number;
  errorCount: number;
  workerRunning: boolean;
  refreshingQueue: boolean;
  setRefreshingQueue: React.Dispatch<React.SetStateAction<boolean>>;
  now: number;
  loadQueue: () => Promise<void>;
  onReload: () => Promise<void>;
  onRefreshAiItem: (id: number) => Promise<void>;
  setSelectedQueueId: React.Dispatch<React.SetStateAction<number | null>>;
  setSubTab: React.Dispatch<React.SetStateAction<CatalogSubTab>>;
  reanalyzeItemId: number | null;
  setReanalyzeItemId: React.Dispatch<React.SetStateAction<number | null>>;
  reanalyzeHint: string;
  setReanalyzeHint: React.Dispatch<React.SetStateAction<string>>;
  reanalyzeStrongModel: boolean;
  setReanalyzeStrongModel: React.Dispatch<React.SetStateAction<boolean>>;
  reanalyzingQueue: boolean;
  onReanalyzeQueueItem: (itemId: number, customPrompt?: string, useStrongModel?: boolean) => Promise<void>;
}

export const AiScanUploadTab: React.FC<AiScanUploadTabProps> = ({
  hasApiKey,
  aiError,
  compressionStats,
  scanMode,
  setScanMode,
  stickySetEnabled,
  setStickySetEnabled,
  stickyBatchId,
  setStickyBatchId,
  stickyPresetSetName,
  setStickyPresetSetName,
  uploadMode,
  setUploadMode,
  uploadingAi,
  fileInputRef,
  folderInputRef,
  onUploadFiles,
  cameraOpen,
  cameraErr,
  stagedFrames,
  setStagedFrames,
  reviewingShot,
  setReviewingShot,
  videoRef,
  onStartWebcam,
  onStopWebcam,
  onCaptureFrameToStage,
  onRetakeLastStagedFrame,
  onConfirmStagedBookToQueue,
  cabinets,
  shelfTitleImages,
  setShelfTitleImages,
  shelfSpineImages,
  setShelfSpineImages,
  shelfCabId,
  setShelfCabId,
  shelfNum,
  setShelfNum,
  shelfPresetSetName,
  setShelfPresetSetName,
  shelfExistingSet,
  shelfTitleInputRef,
  shelfSpineInputRef,
  onPickShelfTitleFiles,
  onPickShelfSpineFiles,
  onSubmitShelfSet,
  queueItems,
  pendingCount,
  doneCount,
  errorCount,
  workerRunning,
  refreshingQueue,
  setRefreshingQueue,
  now,
  loadQueue,
  onReload,
  onRefreshAiItem,
  setSelectedQueueId,
  setSubTab,
  reanalyzeItemId,
  setReanalyzeItemId,
  reanalyzeHint,
  setReanalyzeHint,
  reanalyzeStrongModel,
  setReanalyzeStrongModel,
  reanalyzingQueue,
  onReanalyzeQueueItem,
}) => {
  const [cropStageIdx, setCropStageIdx] = useState<number | null>(null);

  return (
    <div className="space-y-4">
      {!hasApiKey && (
        <div className="flex items-center gap-2 p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            שירות פענוח השערים האוטומטי עדיין לא הוגדר (במסך הגדרות ומפה). ניתן עדיין לצלם או להעלות תמונות ולבצע פענוח לאחר ההגדרה.
          </span>
        </div>
      )}

      {aiError && (
        <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm">{aiError}</div>
      )}
      {compressionStats && (
        <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{compressionStats}</span>
        </div>
      )}

      {/* Scan Mode Switcher & Sticky Set Bar */}
      <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)]">
            <button
              type="button"
              onClick={() => setScanMode("standard")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                scanMode === "standard"
                  ? "bg-[var(--otzar-accent)] text-white"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              סריקה רגילה / מקבץ רציף
            </button>
            <button
              type="button"
              onClick={() => setScanMode("shelf-set")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                scanMode === "shelf-set"
                  ? "bg-[var(--otzar-accent)] text-white"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
              }`}
            >
              <BookCopy className="w-3.5 h-3.5" />
              צילום סט מהמדף (שער + שדרות)
            </button>
          </div>

          {scanMode === "standard" && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={stickySetEnabled}
                  onChange={(e) => {
                    const on = e.target.checked;
                    setStickySetEnabled(on);
                    if (on && !stickyBatchId) setStickyBatchId(`batch_${Date.now()}`);
                  }}
                  className="accent-[var(--otzar-accent)]"
                />
                <span>קיבוץ צילומים לסט (Sticky Set)</span>
              </label>
              {stickySetEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    setStickyBatchId(`batch_${Date.now()}`);
                    setStickyPresetSetName("");
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                >
                  התחל מקבץ סט חדש
                </button>
              )}
            </div>
          )}
        </div>

        {scanMode === "standard" && stickySetEnabled && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-[var(--otzar-border-muted)] items-end">
            <div className="md:col-span-5">
              <AutocompleteInput
                label="שם סט מקדים לכל הצילומים במקבץ (אופציונלי)"
                field="set_name"
                value={stickyPresetSetName}
                onChange={setStickyPresetSetName}
                placeholder="למשל: אגרות משה / שו״ת יביע אומר"
              />
            </div>
            <div className="md:col-span-7 text-xs text-[var(--otzar-text-muted)] pb-2">
              מקבץ פעיל: <span className="font-mono font-semibold text-[var(--otzar-accent)]">{stickyBatchId}</span> · כל תמונה שתועלה או תצולם תשויך למקבץ זה ותוכל להחיל את פרטי הסט על כולן בלחיצה אחת במסך האישור.
            </div>
          </div>
        )}
      </div>

      {scanMode === "shelf-set" ? (
        <ShelfSetScanPanel
          cabinets={cabinets}
          uploadingAi={uploadingAi}
          shelfTitleImages={shelfTitleImages}
          setShelfTitleImages={setShelfTitleImages}
          shelfSpineImages={shelfSpineImages}
          setShelfSpineImages={setShelfSpineImages}
          shelfCabId={shelfCabId}
          setShelfCabId={setShelfCabId}
          shelfNum={shelfNum}
          setShelfNum={setShelfNum}
          shelfPresetSetName={shelfPresetSetName}
          setShelfPresetSetName={setShelfPresetSetName}
          shelfExistingSet={shelfExistingSet}
          shelfTitleInputRef={shelfTitleInputRef}
          shelfSpineInputRef={shelfSpineInputRef}
          onPickShelfTitleFiles={onPickShelfTitleFiles}
          onPickShelfSpineFiles={onPickShelfSpineFiles}
          onSubmitShelfSet={onSubmitShelfSet}
        />
      ) : (
        /* Upload Dropzone & Webcam */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void onUploadFiles(e.dataTransfer.files);
            }}
            className="lg:col-span-7 rounded-xl border-2 border-dashed border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-6 flex flex-col items-center justify-center text-center space-y-3"
          >
            <ImagePlus className="w-9 h-9 text-[var(--otzar-accent)]" />
            <div>
              <div className="font-bold text-base">גרור לכאן צילומי שערי ספרים (או בחר קבצים/תיקייה)</div>
              <p className="text-xs text-[var(--otzar-text-muted)] mt-1">
                כל תמונה מותאמת ונדחסת אוטומטית לפני השמירה לחיסכון בנפח האחסון.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <div className="w-full flex flex-wrap items-center justify-center gap-1.5 pb-1">
                <span className="text-[11px] font-bold text-[var(--otzar-text-muted)]">מצב בחירת קבצים:</span>
                <button
                  type="button"
                  onClick={() => setUploadMode("single_book")}
                  className={"px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer " + (uploadMode === "single_book" ? "bg-[var(--otzar-accent)] text-white" : "bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]")}
                >
                  ספר יחיד (ריבוי דפים/שערים)
                </button>
                <button
                  type="button"
                  onClick={() => setUploadMode("batch_books")}
                  className={"px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer " + (uploadMode === "batch_books" ? "bg-[var(--otzar-accent)] text-white" : "text-[var(--otzar-text-muted)] bg-[var(--otzar-surface-alt)] hover:text-[var(--otzar-text)]")}
                >
                  מקבץ ספרים (תמונה לכל ספר)
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => onUploadFiles(e.target.files)}
                className="hidden"
              />
              <input
                ref={folderInputRef}
                type="file"
                accept="image/*"
                multiple
                {...({ webkitdirectory: "" } as Record<string, string>)}
                onChange={(e) => onUploadFiles(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingAi}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                {uploadingAi ? "דוחס ומעלה..." : "בחר תמונות"}
              </button>
              <button
                type="button"
                disabled={uploadingAi}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
                בחר תיקייה שלמה
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-[var(--otzar-accent)]" />
                צילום שער ספר ממצלמת רשת
              </h3>
              {cameraOpen && (
                <button type="button" onClick={onStopWebcam} className="text-xs text-red-600 cursor-pointer flex items-center gap-1">
                  <X className="w-3.5 h-3.5" />
                  סגור מצלמה
                </button>
              )}
            </div>

            {cameraErr && <div className="text-xs text-red-600">{cameraErr}</div>}

            {!cameraOpen ? (
              <div className="h-40 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] flex flex-col items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onStartWebcam}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-[var(--otzar-accent)] text-white hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  הפעל מצלמה
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* Keep video mounted so switching between shot preview & viewfinder is instant */}
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  className={`w-full h-44 object-cover rounded-lg bg-black ${reviewingShot ? "hidden" : "block"}`}
                />

                {reviewingShot && stagedFrames.length > 0 && (
                  <div className="relative h-44 rounded-lg bg-black/5 border border-[var(--otzar-border-muted)] overflow-hidden flex items-center justify-center">
                    <img
                      src={stagedFrames[stagedFrames.length - 1].dataUrl}
                      alt="תצוגה מקדימה של הדף שצולם"
                      className="max-h-full max-w-full object-contain"
                    />
                    <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/70 text-white text-[11px] font-medium tabular-nums">
                      דף {stagedFrames.length} ({stagedFrames[stagedFrames.length - 1].compKb} KB)
                    </span>
                    <button
                      type="button"
                      disabled={uploadingAi}
                      onClick={() => setCropStageIdx(stagedFrames.length - 1)}
                      className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900/80 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                      title="חתוך תמונה לפני שליחה"
                    >
                      <Crop className="w-3 h-3" />
                      חתוך
                    </button>
                  </div>
                )}

                {stagedFrames.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto py-1">
                    {stagedFrames.map((f, idx) => (
                      <div key={idx} className="relative shrink-0">
                        <img
                          src={f.dataUrl}
                          alt={`דף ${idx + 1}`}
                          className="w-10 h-12 object-cover rounded border border-[var(--otzar-border)]"
                        />
                        <span className="absolute bottom-0 right-0 px-1 bg-black/70 text-white text-[9px] rounded-tl tabular-nums">
                          {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCropStageIdx(idx)}
                          className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-slate-900 text-white flex items-center justify-center cursor-pointer"
                          title="חתוך דף"
                        >
                          <Crop className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStagedFrames((prev) => {
                              const next = prev.filter((_, i) => i !== idx);
                              if (next.length === 0) setReviewingShot(false);
                              return next;
                            });
                          }}
                          className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-red-600 text-white flex items-center justify-center text-[10px] cursor-pointer"
                          title="הסר דף"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {!reviewingShot ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={uploadingAi}
                      onClick={onCaptureFrameToStage}
                      className="flex-1 py-2 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer inline-flex items-center justify-center gap-1.5"
                    >
                      <Camera className="w-4 h-4" />
                      {stagedFrames.length > 0 ? `צלם דף ${stagedFrames.length + 1}` : "צלם תמונה"}
                    </button>
                    {stagedFrames.length > 0 && (
                      <button
                        type="button"
                        disabled={uploadingAi}
                        onClick={onConfirmStagedBookToQueue}
                        className="px-3.5 py-2 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        אישור ({stagedFrames.length})
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={uploadingAi}
                        onClick={onConfirmStagedBookToQueue}
                        className="py-2 px-3 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer inline-flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {uploadingAi ? "שולח..." : `אישור (${stagedFrames.length} ${stagedFrames.length === 1 ? "דף" : "דפים"})`}
                      </button>
                      <button
                        type="button"
                        disabled={uploadingAi}
                        onClick={() => setReviewingShot(false)}
                        className="py-2 px-3 rounded-lg text-xs font-bold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] bg-[var(--otzar-surface)] hover:bg-[var(--otzar-accent-soft)] cursor-pointer inline-flex items-center justify-center gap-1.5"
                      >
                        <Camera className="w-4 h-4" />
                        צילום תמונה נוספת
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={uploadingAi}
                      onClick={onRetakeLastStagedFrame}
                      className="w-full py-1 text-[11px] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                    >
                      צלם שוב (החלף תמונה אחרונה)
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <AiQueueMonitorBar
        queueItems={queueItems}
        pendingCount={pendingCount}
        doneCount={doneCount}
        errorCount={errorCount}
        workerRunning={workerRunning}
        refreshingQueue={refreshingQueue}
        setRefreshingQueue={setRefreshingQueue}
        now={now}
        loadQueue={loadQueue}
        onReload={onReload}
        onRefreshAiItem={onRefreshAiItem}
        setSelectedQueueId={setSelectedQueueId}
        setSubTab={setSubTab}
        reanalyzeItemId={reanalyzeItemId}
        setReanalyzeItemId={setReanalyzeItemId}
        reanalyzeHint={reanalyzeHint}
        setReanalyzeHint={setReanalyzeHint}
        reanalyzeStrongModel={reanalyzeStrongModel}
        setReanalyzeStrongModel={setReanalyzeStrongModel}
        reanalyzingQueue={reanalyzingQueue}
        onReanalyzeQueueItem={onReanalyzeQueueItem}
      />

      <ImageCropModal
        open={cropStageIdx !== null && Boolean(stagedFrames[cropStageIdx])}
        imageSrc={cropStageIdx !== null ? stagedFrames[cropStageIdx]?.dataUrl || "" : ""}
        title={cropStageIdx !== null ? `חיתוך דף ${cropStageIdx + 1}` : "חיתוך תמונה"}
        maxOutputDim={2200}
        jpegQuality={0.90}
        confirmLabel="שמור חיתוך"
        onClose={() => setCropStageIdx(null)}
        onConfirm={(res) => {
          if (cropStageIdx === null) return;
          const updated: CapturedFrame = { dataUrl: res.dataUrl, base64: res.base64, compKb: res.compKb };
          setStagedFrames((prev) => prev.map((item, i) => (i === cropStageIdx ? updated : item)));
          setCropStageIdx(null);
        }}
      />
    </div>
  );
};
