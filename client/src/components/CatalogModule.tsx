import React, { useEffect, useState } from "react";
import { Camera, CheckCircle2, Layers, Trash2, X } from "lucide-react";
import type { AiQueueItem, BookRow, CabinetRow, UnifiedShelfRow, VolumeNotationRule } from "../types.ts";
import { RecycleBinModal } from "./RecycleBinModal.tsx";
import { SetPatternBuilderModal } from "./SetPatternBuilderModal.tsx";
import type { BookDisplayLayoutConfig, CoverageVolumeSuggestion } from "../lib/torahUtils.ts";
import { useStrings } from "../lib/stringsContext.tsx";
import type { CatalogSubTab, MissingSetSummaryItem } from "./catalog/catalogTypes.ts";
import { CatalogMissingSetsBanner } from "./catalog/CatalogMissingSetsBanner.tsx";
import { ManualCatalogTab } from "./catalog/ManualCatalogTab.tsx";
import { AiScanUploadTab } from "./catalog/AiScanUploadTab.tsx";
import { AiReviewQueueTab } from "./catalog/AiReviewQueueTab.tsx";
import { useManualCatalog } from "./catalog/useManualCatalog.ts";
import { useAiScanAndWebcam } from "./catalog/useAiScanAndWebcam.ts";
import { useAiReviewQueue } from "./catalog/useAiReviewQueue.ts";

interface CatalogModuleProps {
  isActive?: boolean;
  refreshTick?: number;
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  books?: BookRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  nextBarcode: string;
  barcodePrefix: string;
  aiModel: string;
  hasApiKey: boolean;
  volumeNotationRules?: VolumeNotationRule[];
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  recycleBinCount?: number;
  onOpenBookByBarcode?: (barcode: string, editMode?: boolean) => void;
  onReload: () => Promise<void>;
}

export const CatalogModule: React.FC<CatalogModuleProps> = ({
  isActive = true,
  refreshTick = 0,
  cabinets,
  cabinetShelves,
  books,
  onRefreshCabinetShelves,
  nextBarcode,
  barcodePrefix,
  hasApiKey,
  volumeNotationRules,
  bookDisplayLayout,
  recycleBinCount = 0,
  onOpenBookByBarcode,
  onReload,
}) => {
  const { t } = useStrings();
  const [subTab, setSubTab] = useState<CatalogSubTab>("manual");
  const [showRecycleBin, setShowRecycleBin] = useState(false);
  const [now, setNow] = useState(Date.now());

  // Shared AI Queue state
  const [queueItems, setQueueItems] = useState<AiQueueItem[]>([]);
  const [workerRunning, setWorkerRunning] = useState(false);
  const [uploadingAi, setUploadingAi] = useState(false);
  const [refreshingQueue, setRefreshingQueue] = useState(false);
  const [compressionStats, setCompressionStats] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [selectedQueueId, setSelectedQueueId] = useState<number | null>(null);

  // Missing sets summary & coverage volume suggestions state
  const [missingSetsSummary, setMissingSetsSummary] = useState<MissingSetSummaryItem[]>([]);
  const [volumeSuggestions, setVolumeSuggestions] = useState<CoverageVolumeSuggestion[]>([]);
  const [editedSuggestedVolumes, setEditedSuggestedVolumes] = useState<Record<string, string>>({});
  const [applyingVolumeSuggestions, setApplyingVolumeSuggestions] = useState(false);
  const [volumeSuggestionsNotice, setVolumeSuggestionsNotice] = useState<string | null>(null);
  const [missingSetsExpanded, setMissingSetsExpanded] = useState(false);

  const loadMissingSetsSummary = async () => {
    try {
      const res = await fetch("/api/books/missing-sets-summary");
      if (res.ok) {
        const data = await res.json();
        setMissingSetsSummary(Array.isArray(data.missingSets) ? data.missingSets : []);
        const nextVols: CoverageVolumeSuggestion[] = Array.isArray(data.volumeSuggestions) ? data.volumeSuggestions : [];
        setVolumeSuggestions(nextVols);
        setEditedSuggestedVolumes((prev) => {
          const updated: Record<string, string> = {};
          for (const s of nextVols) {
            updated[s.barcode] = prev[s.barcode] !== undefined ? prev[s.barcode] : s.suggestedVolume;
          }
          return updated;
        });
      }
    } catch {}
  };

  const handleApplyVolumeSuggestions = async () => {
    const items = volumeSuggestions
      .map((s) => ({
        barcode: s.barcode,
        volume: String(editedSuggestedVolumes[s.barcode] ?? s.suggestedVolume).trim(),
      }))
      .filter((it) => it.barcode && it.volume);
    if (items.length === 0) return;

    setApplyingVolumeSuggestions(true);
    setVolumeSuggestionsNotice(null);
    try {
      const res = await fetch("/api/books/apply-volume-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (res.ok) {
        const data = await res.json();
        setVolumeSuggestionsNotice(`הושלמו ונשמרו ${Number(data.updatedCount || items.length)} מספרי חלקים בהצלחה`);
        await loadMissingSetsSummary();
        await onReload();
      }
    } catch {} finally {
      setApplyingVolumeSuggestions(false);
    }
  };

  const handleIgnoreMissingSlotInSummary = async (key: string) => {
    try {
      await fetch("/api/books/ignore-missing-volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, ignore: true }),
      });
      await loadMissingSetsSummary();
    } catch {}
  };

  const handleIgnoreMultipleMissingSlots = async (keys: string[]) => {
    if (!Array.isArray(keys) || keys.length === 0) return;
    try {
      await fetch("/api/books/ignore-missing-volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys, ignore: true }),
      });
      await loadMissingSetsSummary();
    } catch {}
  };

  const loadQueue = async () => {
    try {
      const res = await fetch("/api/ai-queue?approval=pending");
      if (res.ok) {
        const data = await res.json();
        setQueueItems(data.items || []);
        setWorkerRunning(Boolean(data.workerRunning));
      }
    } catch {}
    void loadMissingSetsSummary();
  };

  const handleRefreshAiItem = async (id: number) => {
    try {
      const res = await fetch(`/api/ai-queue/${id}/refresh`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה ברענון");
      await loadQueue();
    } catch (err: any) {
      setAiError(err?.message || "שגיאה ברענון");
    }
  };

  useEffect(() => {
    const hasProcessing = queueItems.some((i) => i.processing_status === "processing");
    if (!hasProcessing) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [queueItems]);

  useEffect(() => {
    void loadQueue();
  }, []);

  useEffect(() => {
    if (isActive) {
      void loadMissingSetsSummary();
    }
  }, [isActive, refreshTick]);

  // Poll while worker or pending items active
  useEffect(() => {
    const hasPendingOrProcessing = queueItems.some(
      (i) => i.processing_status === "pending" || i.processing_status === "processing"
    );
    if (!workerRunning && !hasPendingOrProcessing) return;
    const timer = setInterval(() => {
      void loadQueue();
    }, 1800);
    return () => clearInterval(timer);
  }, [workerRunning, queueItems]);

  const manual = useManualCatalog({ cabinets, nextBarcode, barcodePrefix, onReload, t });
  const scan = useAiScanAndWebcam({
    cabinets,
    hasApiKey,
    loadQueue,
    onReload,
    setUploadingAi,
    setAiError,
    setCompressionStats,
  });
  const review = useAiReviewQueue({
    subTab,
    queueItems,
    selectedQueueId,
    setSelectedQueueId,
    cabinets,
    loadQueue,
    onReload,
    setAiError,
  });

  const doneCount = queueItems.filter((i) => i.processing_status === "done").length;
  const pendingCount = queueItems.filter(
    (i) => i.processing_status === "pending" || i.processing_status === "processing"
  ).length;
  const errorCount = queueItems.filter((i) => i.processing_status === "error").length;

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("catalog.pageTitle")}</h1>
          <p className="text-sm text-[var(--otzar-text-muted)]">
            {t("catalog.pageSubtitle")}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowRecycleBin(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)] text-xs font-semibold cursor-pointer"
          >
            <Trash2 className="w-4 h-4 text-[var(--otzar-accent)]" />
            <span>סל מחזור</span>
            {recycleBinCount > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full bg-[var(--otzar-accent)] text-white text-[10px] font-bold tabular-nums">
                {recycleBinCount}
              </span>
            ) : null}
          </button>
          <div className="px-3.5 py-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs flex items-center gap-3">
            <span className="text-[var(--otzar-text-muted)]">{t("catalog.nextBarcodeLabel")}</span>
            <strong className="font-mono text-sm tabular-nums text-[var(--otzar-accent)]">{manual.previewStart}</strong>
          </div>
        </div>
      </div>

      {volumeSuggestionsNotice && (
        <div className="p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{volumeSuggestionsNotice}</span>
          </div>
          <button type="button" onClick={() => setVolumeSuggestionsNotice(null)} className="cursor-pointer hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <CatalogMissingSetsBanner
        missingSetsSummary={missingSetsSummary}
        volumeSuggestions={volumeSuggestions}
        editedSuggestedVolumes={editedSuggestedVolumes}
        setEditedSuggestedVolumes={setEditedSuggestedVolumes}
        applyingVolumeSuggestions={applyingVolumeSuggestions}
        missingSetsExpanded={missingSetsExpanded}
        setMissingSetsExpanded={setMissingSetsExpanded}
        onApplyVolumeSuggestions={handleApplyVolumeSuggestions}
        onIgnoreMissingSlot={handleIgnoreMissingSlotInSummary}
        onIgnoreMultipleMissingSlots={handleIgnoreMultipleMissingSlots}
        onOpenBookByBarcode={onOpenBookByBarcode}
      />

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] w-fit">
        {[
          { id: "manual", label: t("catalog.quickCatalogTab"), icon: Layers },
          { id: "ai-scan", label: t("catalog.aiScanTabCount", { count: queueItems.length }), icon: Camera },
          { id: "ai-review", label: t("catalog.aiReviewTabCount", { count: doneCount }), icon: CheckCircle2 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as CatalogSubTab)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium cursor-pointer transition-colors ${
                active
                  ? "bg-[var(--otzar-accent)] text-white"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {subTab === "manual" && (
        <ManualCatalogTab
          cabinets={cabinets}
          cabinetShelves={cabinetShelves}
          books={books}
          onRefreshCabinetShelves={onRefreshCabinetShelves}
          selectedManualCab={manual.selectedManualCab}
          previewStart={manual.previewStart}
          previewEnd={manual.previewEnd}
          manualNotice={manual.manualNotice}
          manualError={manual.manualError}
          titles={manual.titles}
          setTitles={manual.setTitles}
          title={manual.title}
          setTitle={manual.setTitle}
          setName={manual.setName}
          setSetName={manual.setSetName}
          manualExistingSet={manual.manualExistingSet}
          includeLocationInManualPull={manual.includeLocationInManualPull}
          setIncludeLocationInManualPull={manual.setIncludeLocationInManualPull}
          onPullSetDetailsInManual={manual.handlePullSetDetailsInManual}
          authors={manual.authors}
          setAuthors={manual.setAuthors}
          subSeries={manual.subSeries}
          setSubSeries={manual.setSubSeries}
          volume={manual.volume}
          setVolume={manual.setVolume}
          nextVolSuggestion={manual.nextVolSuggestion}
          setNextVolSuggestion={manual.setNextVolSuggestion}
          setGlobalNumber={manual.setGlobalNumber}
          setSetGlobalNumber={manual.setSetGlobalNumber}
          coverageRange={manual.coverageRange}
          setCoverageRange={manual.setCoverageRange}
          categories={manual.categories}
          setCategories={manual.setCategories}
          setCategory={manual.setCategory}
          publisher={manual.publisher}
          setPublisher={manual.setPublisher}
          edition={manual.edition}
          setEdition={manual.setEdition}
          pubYear={manual.pubYear}
          setPubYear={manual.setPubYear}
          tagsText={manual.tagsText}
          setTagsText={manual.setTagsText}
          formatSize={manual.formatSize}
          setFormatSize={manual.setFormatSize}
          thicknessMm={manual.thicknessMm}
          setThicknessMm={manual.setThicknessMm}
          pagesCount={manual.pagesCount}
          setPagesCount={manual.setPagesCount}
          cabinetId={manual.cabinetId}
          setCabinetId={manual.setCabinetId}
          shelfNumber={manual.shelfNumber}
          setShelfNumber={manual.setShelfNumber}
          status={manual.status}
          setStatus={manual.setStatus}
          copiesCount={manual.copiesCount}
          setCopiesCount={manual.setCopiesCount}
          notes={manual.notes}
          setNotes={manual.setNotes}
          savingManual={manual.savingManual}
          onSaveManual={manual.handleSaveManual}
          volumeRef={manual.volumeRef}
        />
      )}

      {subTab === "ai-scan" && (
        <AiScanUploadTab
          hasApiKey={hasApiKey}
          aiError={aiError}
          compressionStats={compressionStats}
          scanMode={scan.scanMode}
          setScanMode={scan.setScanMode}
          stickySetEnabled={scan.stickySetEnabled}
          setStickySetEnabled={scan.setStickySetEnabled}
          stickyBatchId={scan.stickyBatchId}
          setStickyBatchId={scan.setStickyBatchId}
          stickyPresetSetName={scan.stickyPresetSetName}
          setStickyPresetSetName={scan.setStickyPresetSetName}
          uploadMode={scan.uploadMode}
          setUploadMode={scan.setUploadMode}
          uploadingAi={uploadingAi}
          fileInputRef={scan.fileInputRef}
          folderInputRef={scan.folderInputRef}
          onUploadFiles={scan.handleUploadFiles}
          cameraOpen={scan.cameraOpen}
          cameraErr={scan.cameraErr}
          stagedFrames={scan.stagedFrames}
          setStagedFrames={scan.setStagedFrames}
          reviewingShot={scan.reviewingShot}
          setReviewingShot={scan.setReviewingShot}
          videoRef={scan.videoRef}
          onStartWebcam={scan.startWebcam}
          onStopWebcam={scan.stopWebcam}
          onCaptureFrameToStage={scan.captureFrameToStage}
          onRetakeLastStagedFrame={scan.retakeLastStagedFrame}
          onConfirmStagedBookToQueue={scan.confirmStagedBookToQueue}
          cabinets={cabinets}
          shelfTitleImages={scan.shelfTitleImages}
          setShelfTitleImages={scan.setShelfTitleImages}
          shelfSpineImages={scan.shelfSpineImages}
          setShelfSpineImages={scan.setShelfSpineImages}
          shelfCabId={scan.shelfCabId}
          setShelfCabId={scan.setShelfCabId}
          shelfNum={scan.shelfNum}
          setShelfNum={scan.setShelfNum}
          shelfPresetSetName={scan.shelfPresetSetName}
          setShelfPresetSetName={scan.setShelfPresetSetName}
          shelfExistingSet={scan.shelfExistingSet}
          shelfTitleInputRef={scan.shelfTitleInputRef}
          shelfSpineInputRef={scan.shelfSpineInputRef}
          onPickShelfTitleFiles={scan.handlePickShelfTitleFiles}
          onPickShelfSpineFiles={scan.handlePickShelfSpineFiles}
          onSubmitShelfSet={scan.handleSubmitShelfSet}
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
          onRefreshAiItem={handleRefreshAiItem}
          setSelectedQueueId={setSelectedQueueId}
          setSubTab={setSubTab}
          reanalyzeItemId={review.reanalyzeItemId}
          setReanalyzeItemId={review.setReanalyzeItemId}
          reanalyzeHint={review.reanalyzeHint}
          setReanalyzeHint={review.setReanalyzeHint}
          reanalyzeStrongModel={review.reanalyzeStrongModel}
          setReanalyzeStrongModel={review.setReanalyzeStrongModel}
          reanalyzingQueue={review.reanalyzingQueue}
          onReanalyzeQueueItem={review.handleReanalyzeQueueItem}
        />
      )}

      {subTab === "ai-review" && (
        <AiReviewQueueTab
          reviewNotice={review.reviewNotice}
          setReviewNotice={review.setReviewNotice}
          activeReviewItem={review.activeReviewItem}
          queueItems={queueItems}
          setSelectedQueueId={setSelectedQueueId}
          setSubTab={setSubTab}
          loadQueue={loadQueue}
          cabinets={cabinets}
          cabinetShelves={cabinetShelves}
          books={books}
          onRefreshCabinetShelves={onRefreshCabinetShelves}
          selectedRevCab={review.selectedRevCab}
          volumeNotationRules={volumeNotationRules}
          bookDisplayLayout={bookDisplayLayout}
          activeImageIndex={review.activeImageIndex}
          setActiveImageIndex={review.setActiveImageIndex}
          imgZoom={review.imgZoom}
          setImgZoom={review.setImgZoom}
          imgRotate={review.imgRotate}
          setImgRotate={review.setImgRotate}
          imgCacheBuster={review.imgCacheBuster}
          imgNaturalSize={review.imgNaturalSize}
          setImgNaturalSize={review.setImgNaturalSize}
          imgBoxSize={review.imgBoxSize}
          imgFullscreen={review.imgFullscreen}
          setImgFullscreen={review.setImgFullscreen}
          isDraggingImg={review.isDraggingImg}
          setIsDraggingImg={review.setIsDraggingImg}
          imgViewerRef={review.imgViewerRef}
          imgDragRef={review.imgDragRef}
          rotatingOnDisk={review.rotatingOnDisk}
          onRotateImageOnDisk={review.handleRotateImageOnDisk}
          onSaveCroppedImageOnDisk={review.handleSaveCroppedImageOnDisk}
          reanalyzeItemId={review.reanalyzeItemId}
          setReanalyzeItemId={review.setReanalyzeItemId}
          reanalyzeHint={review.reanalyzeHint}
          setReanalyzeHint={review.setReanalyzeHint}
          reanalyzeStrongModel={review.reanalyzeStrongModel}
          setReanalyzeStrongModel={review.setReanalyzeStrongModel}
          reanalyzingQueue={review.reanalyzingQueue}
          onReanalyzeQueueItem={review.handleReanalyzeQueueItem}
          revReprintLabel={review.revReprintLabel}
          setRevReprintLabel={review.setRevReprintLabel}
          applyingBatch={review.applyingBatch}
          onApplyBatchDetails={review.handleApplyBatchDetails}
          revTitles={review.revTitles}
          setRevTitles={review.setRevTitles}
          revTitle={review.revTitle}
          setRevTitle={review.setRevTitle}
          revSetName={review.revSetName}
          setRevSetName={review.setRevSetName}
          revExistingSet={review.revExistingSet}
          revIncludeLocation={review.revIncludeLocation}
          setRevIncludeLocation={review.setRevIncludeLocation}
          revAuthors={review.revAuthors}
          setRevAuthors={review.setRevAuthors}
          revSubSeries={review.revSubSeries}
          setRevSubSeries={review.setRevSubSeries}
          revSetGlobalNumber={review.revSetGlobalNumber}
          setRevSetGlobalNumber={review.setRevSetGlobalNumber}
          revCoverageRange={review.revCoverageRange}
          setRevCoverageRange={review.setRevCoverageRange}
          revVolume={review.revVolume}
          setRevVolume={review.setRevVolume}
          revCategories={review.revCategories}
          setRevCategories={review.setRevCategories}
          setRevCategory={review.setRevCategory}
          revPublisher={review.revPublisher}
          setRevPublisher={review.setRevPublisher}
          revEdition={review.revEdition}
          setRevEdition={review.setRevEdition}
          revPubYear={review.revPubYear}
          setRevPubYear={review.setRevPubYear}
          revFormatSize={review.revFormatSize}
          setRevFormatSize={review.setRevFormatSize}
          revThicknessMm={review.revThicknessMm}
          setRevThicknessMm={review.setRevThicknessMm}
          revPagesCount={review.revPagesCount}
          setRevPagesCount={review.setRevPagesCount}
          revVolumes={review.revVolumes}
          setRevVolumes={review.setRevVolumes}
          shelfScanSortMode={review.shelfScanSortMode}
          setShelfScanSortMode={review.setShelfScanSortMode}
          uncertainShelfOrder={review.uncertainShelfOrder}
          setUncertainShelfOrder={review.setUncertainShelfOrder}
          revTags={review.revTags}
          setRevTags={review.setRevTags}
          revCabinetId={review.revCabinetId}
          setRevCabinetId={review.setRevCabinetId}
          revShelf={review.revShelf}
          setRevShelf={review.setRevShelf}
          revCopies={review.revCopies}
          setRevCopies={review.setRevCopies}
          revStatus={review.revStatus}
          setRevStatus={review.setRevStatus}
          revNotes={review.revNotes}
          setRevNotes={review.setRevNotes}
          revSyncFields={review.revSyncFields}
          setRevSyncFields={review.setRevSyncFields}
          onToggleRevSyncField={review.handleToggleRevSyncField}
          revSetSyncCount={review.revSetSyncCount}
          setShowRevPatternBuilder={review.setShowRevPatternBuilder}
          setRevPatternBuilderField={review.setRevPatternBuilderField}
          approving={review.approving}
          onApproveReview={review.handleApproveReview}
          onRejectReview={review.handleRejectReview}
        />
      )}

      {review.showRevPatternBuilder && review.activeReviewItem && review.revSetName.trim() && (
        <SetPatternBuilderModal
          setName={review.revSetName.trim()}
          sampleTitle={review.revTitle.trim() || review.revSetName.trim()}
          initialField={review.revPatternBuilderField}
          currentKind="queue"
          currentId={review.activeReviewItem.id}
          currentVolume={review.revVolume}
          currentSubSeries={review.revSubSeries}
          onApplied={async (updated) => {
            if (updated?.title) review.setRevTitle(updated.title);
            if (typeof updated?.sub_series === "string") review.setRevSubSeries(updated.sub_series);
            if (typeof updated?.volume === "string") review.setRevVolume(updated.volume);
            await Promise.all([loadQueue(), onReload()]);
          }}
          onClose={() => review.setShowRevPatternBuilder(false)}
        />
      )}

      {showRecycleBin && (
        <RecycleBinModal
          onClose={() => setShowRecycleBin(false)}
          onRestoredBook={async () => {
            await Promise.all([loadQueue(), onReload()]);
          }}
          onRestoredAi={async () => {
            await Promise.all([loadQueue(), onReload()]);
          }}
        />
      )}
    </div>
  );
};
