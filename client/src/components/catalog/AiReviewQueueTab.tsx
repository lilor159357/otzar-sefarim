import React from "react";
import { CheckCircle2, Eye, Sparkles, Wand2 } from "lucide-react";
import { type AiQueueItem, type BookRow, type CabinetRow, type UnifiedShelfRow, type VolumeNotationRule } from "../../types.ts";
import { resolveRelaySessionMeasuredTarget } from "../../../../shared/torah/measuredShelfStale.ts";
import { MeasuredShelfWarningBanner } from "../MeasuredShelfWarningBanner.tsx";
import { ExpectedShelfCountBadge } from "../common/ExpectedShelfCountBadge.tsx";
import { AutocompleteInput } from "../AutocompleteInput.tsx";
import { AuthorsArrayInput } from "../AuthorsArrayInput.tsx";
import { TitlesArrayInput } from "../TitlesArrayInput.tsx";
import { CategoriesArrayInput } from "../CategoriesArrayInput.tsx";
import type { PatternTargetField } from "../SetPatternBuilderModal.tsx";
import {
  deriveTitleFromSetTemplate,
  detectSuspiciousCharsInBook,
  formatBookDisplayParts,
  formatHebrewGlobalRange,
  normalizeAuthorsList,
  normalizeCategoriesList,
  normalizeTitlesList,
  parseGlobalNumberRangeInput,
  type BookDisplayLayoutConfig,
} from "../../lib/torahUtils.ts";
import type { CatalogSubTab, RevExistingSetInfo, RevVolumeRow } from "./catalogTypes.ts";
import { LegacyDiffApprovalPanel, type LegacyResolutionState } from "./LegacyDiffApprovalPanel.tsx";
import { SetSyncFieldCheckbox } from "./SetSyncFieldCheckbox.tsx";
import { QueueImageViewer } from "./QueueImageViewer.tsx";
import { ShelfSetVolumesEditor } from "./ShelfSetVolumesEditor.tsx";
import { AiReviewBanners } from "./AiReviewBanners.tsx";
import { SuspiciousCharsBanner } from "../SuspiciousCharsBanner.tsx";
import { SearchableSelect } from "../SearchableSelect.tsx";
import { selectApprovableShelfSetRows } from "../../../../shared/torah/shelfSetRows.ts";
import { joinTagsDisplay, parseTagsSafe } from "../../../../shared/torah/tags.ts";

interface AiReviewQueueTabProps {
  reviewNotice: string | null;
  setReviewNotice: React.Dispatch<React.SetStateAction<string | null>>;
  activeReviewItem: AiQueueItem | null;
  queueItems: AiQueueItem[];
  setSelectedQueueId: React.Dispatch<React.SetStateAction<number | null>>;
  setSubTab: React.Dispatch<React.SetStateAction<CatalogSubTab>>;
  loadQueue: () => Promise<void>;
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  books?: BookRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  selectedRevCab?: CabinetRow;
  volumeNotationRules?: VolumeNotationRule[];
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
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
  reanalyzeItemId: number | null;
  setReanalyzeItemId: React.Dispatch<React.SetStateAction<number | null>>;
  reanalyzeHint: string;
  setReanalyzeHint: React.Dispatch<React.SetStateAction<string>>;
  reanalyzeStrongModel: boolean;
  setReanalyzeStrongModel: React.Dispatch<React.SetStateAction<boolean>>;
  reanalyzingQueue: boolean;
  onReanalyzeQueueItem: (itemId: number, customPrompt?: string, useStrongModel?: boolean) => Promise<void>;
  revReprintLabel: boolean;
  setRevReprintLabel: React.Dispatch<React.SetStateAction<boolean>>;
  applyingBatch: boolean;
  onApplyBatchDetails: () => Promise<void>;
  revTitles: string[];
  setRevTitles: React.Dispatch<React.SetStateAction<string[]>>;
  revTitle: string;
  setRevTitle: React.Dispatch<React.SetStateAction<string>>;
  revSetName: string;
  setRevSetName: React.Dispatch<React.SetStateAction<string>>;
  revExistingSet: RevExistingSetInfo | null;
  revIncludeLocation: boolean;
  setRevIncludeLocation: React.Dispatch<React.SetStateAction<boolean>>;
  revAuthors: string[];
  setRevAuthors: React.Dispatch<React.SetStateAction<string[]>>;
  revSubSeries: string;
  setRevSubSeries: React.Dispatch<React.SetStateAction<string>>;
  revSetGlobalNumber: string;
  setRevSetGlobalNumber: React.Dispatch<React.SetStateAction<string>>;
  revCoverageRange: string;
  setRevCoverageRange: React.Dispatch<React.SetStateAction<string>>;
  revVolume: string;
  setRevVolume: React.Dispatch<React.SetStateAction<string>>;
  revCategories: string[];
  setRevCategories: React.Dispatch<React.SetStateAction<string[]>>;
  setRevCategory: React.Dispatch<React.SetStateAction<string>>;
  revPublisher: string;
  setRevPublisher: React.Dispatch<React.SetStateAction<string>>;
  revEdition: string;
  setRevEdition: React.Dispatch<React.SetStateAction<string>>;
  revPubYear: string;
  setRevPubYear: React.Dispatch<React.SetStateAction<string>>;
  revThicknessMm: string;
  setRevThicknessMm: React.Dispatch<React.SetStateAction<string>>;
  revPagesCount: string;
  setRevPagesCount: React.Dispatch<React.SetStateAction<string>>;
  revVolumes: RevVolumeRow[];
  setRevVolumes: React.Dispatch<React.SetStateAction<RevVolumeRow[]>>;
  shelfScanSortMode: "scan" | "torah";
  setShelfScanSortMode: React.Dispatch<React.SetStateAction<"scan" | "torah">>;
  uncertainShelfOrder: boolean;
  setUncertainShelfOrder: React.Dispatch<React.SetStateAction<boolean>>;
  revTags: string;
  setRevTags: React.Dispatch<React.SetStateAction<string>>;
  revCabinetId: string;
  setRevCabinetId: React.Dispatch<React.SetStateAction<string>>;
  revShelf: number;
  setRevShelf: React.Dispatch<React.SetStateAction<number>>;
  revCopies: number;
  setRevCopies: React.Dispatch<React.SetStateAction<number>>;
  revStatus: "available" | "reference_only";
  setRevStatus: React.Dispatch<React.SetStateAction<"available" | "reference_only">>;
  revNotes: string;
  setRevNotes: React.Dispatch<React.SetStateAction<string>>;
  revSyncFields: Record<string, boolean>;
  setRevSyncFields: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onToggleRevSyncField: (fieldKey: string, checked: boolean) => void;
  revSetSyncCount: { booksCount: number; queueCount: number } | null;
  setShowRevPatternBuilder: React.Dispatch<React.SetStateAction<boolean>>;
  setRevPatternBuilderField: React.Dispatch<React.SetStateAction<PatternTargetField>>;
  approving: boolean;
  onApproveReview: (e?: React.FormEvent) => Promise<void>;
  onLegacyResolutionChange?: (state: LegacyResolutionState | null) => void;
  onRejectReview: (id: number) => Promise<void>;
}

export const AiReviewQueueTab: React.FC<AiReviewQueueTabProps> = ({
  reviewNotice,
  setReviewNotice,
  activeReviewItem,
  queueItems,
  setSelectedQueueId,
  setSubTab,
  loadQueue,
  cabinets,
  cabinetShelves,
  books,
  onRefreshCabinetShelves,
  selectedRevCab,
  volumeNotationRules,
  bookDisplayLayout,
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
  reanalyzeItemId,
  setReanalyzeItemId,
  reanalyzeHint,
  setReanalyzeHint,
  reanalyzeStrongModel,
  setReanalyzeStrongModel,
  reanalyzingQueue,
  onReanalyzeQueueItem,
  revReprintLabel,
  setRevReprintLabel,
  applyingBatch,
  onApplyBatchDetails,
  revTitles,
  setRevTitles,
  revTitle,
  setRevTitle,
  revSetName,
  setRevSetName,
  revExistingSet,
  revIncludeLocation,
  setRevIncludeLocation,
  revAuthors,
  setRevAuthors,
  revSubSeries,
  setRevSubSeries,
  revSetGlobalNumber,
  setRevSetGlobalNumber,
  revCoverageRange,
  setRevCoverageRange,
  revVolume,
  setRevVolume,
  revCategories,
  setRevCategories,
  setRevCategory,
  revPublisher,
  setRevPublisher,
  revEdition,
  setRevEdition,
  revPubYear,
  setRevPubYear,
  revThicknessMm,
  setRevThicknessMm,
  revPagesCount,
  setRevPagesCount,
  revVolumes,
  setRevVolumes,
  shelfScanSortMode,
  setShelfScanSortMode,
  uncertainShelfOrder,
  setUncertainShelfOrder,
  revTags,
  setRevTags,
  revCabinetId,
  setRevCabinetId,
  revShelf,
  setRevShelf,
  revCopies,
  setRevCopies,
  revStatus,
  setRevStatus,
  revNotes,
  setRevNotes,
  revSyncFields,
  setRevSyncFields,
  onToggleRevSyncField,
  revSetSyncCount,
  setShowRevPatternBuilder,
  setRevPatternBuilderField,
  approving,
  onApproveReview,
  onLegacyResolutionChange,
  onRejectReview,
}) => {
  const showSync = Boolean(revSetName.trim());

  const suspiciousFindings = React.useMemo(() => {
    if (!activeReviewItem) return [];
    const base = detectSuspiciousCharsInBook({
      titles: revTitles.length > 0 && revTitles[0]?.trim() ? revTitles : [revTitle],
      set_name: revSetName,
      sub_series: revSubSeries,
      authors: revAuthors,
      volume: revVolume,
      publisher: revPublisher,
      notes: revNotes,
    });
    if (!activeReviewItem.is_shelf_set || !Array.isArray(revVolumes)) return base;
    const rowFindings = revVolumes.flatMap((row, idx) =>
      detectSuspiciousCharsInBook({
        title: row.title || "",
        sub_series: row.sub_series || "",
        volume: row.volume || "",
        notes: row.notes || "",
      }).map((f) => ({
        ...f,
        fieldLabel: `שורה ${idx + 1} · ${f.fieldLabel}`,
      }))
    );
    return [...base, ...rowFindings];
  }, [activeReviewItem, revTitles, revTitle, revSetName, revSubSeries, revAuthors, revVolume, revPublisher, revNotes, revVolumes]);

  const sameSetExistingBooks = React.useMemo(() => {
    const sn = revSetName.trim();
    if (!sn || !Array.isArray(books)) return undefined;
    return books.filter((b) => String(b.set_name || "").trim() === sn);
  }, [books, revSetName]);

  const singleBookPreview = React.useMemo(() => {
    if (!activeReviewItem || activeReviewItem.is_shelf_set) return null;
    const effectiveTitles = normalizeTitlesList(
      revTitles.length > 0 && revTitles[0].trim()
        ? revTitles
        : [revTitle.trim() || revSetName.trim()]
    );
    const effectiveTitle = effectiveTitles[0] || "";
    if (!effectiveTitle) return null;
    const parsedGn = revSetGlobalNumber.trim()
      ? parseGlobalNumberRangeInput(revSetGlobalNumber)
      : null;
    const parts = formatBookDisplayParts(
      {
        title: effectiveTitle,
        titles: effectiveTitles,
        set_name: revSetName.trim(),
        sub_series: revSubSeries.trim() || undefined,
        volume: revVolume.trim(),
        set_global_number: parsedGn ? parsedGn.start : null,
        set_global_end: parsedGn ? parsedGn.end : null,
        coverage_range: revCoverageRange.trim() || undefined,
        category: revCategories[0] || "",
        categories: revCategories,
        edition: revEdition.trim(),
        pub_year: revPubYear.trim(),
        thickness_mm: revThicknessMm.trim() ? Number(revThicknessMm) : null,
      },
      sameSetExistingBooks,
      bookDisplayLayout,
      { mode: "desktop" }
    );
    return { effectiveTitle, extraTitles: effectiveTitles.slice(1), parts };
  }, [
    activeReviewItem,
    revTitles,
    revTitle,
    revSetName,
    revSubSeries,
    revVolume,
    revSetGlobalNumber,
    revCoverageRange,
    revCategories,
    revEdition,
    revPubYear,
    revThicknessMm,
    sameSetExistingBooks,
    bookDisplayLayout,
  ]);

  return (
    <div className="space-y-4">
      {reviewNotice && (
        <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{reviewNotice}</span>
        </div>
      )}

      {!activeReviewItem ? (
        <div className="p-8 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-center space-y-2">
          <p className="font-semibold">אין כרגע ספרים שממתינים לאישור.</p>
          <button
            type="button"
            onClick={() => setSubTab("ai-scan")}
            className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] cursor-pointer"
          >
            העלה או צלם שערי ספרים
          </button>
        </div>
      ) : (
        <>
          {/* Queue Strip */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {queueItems.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => setSelectedQueueId(q.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer ${
                  activeReviewItem.id === q.id
                    ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                    : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                }`}
              >
                #{q.id} · {q.is_shelf_set ? "[סט מהמדף] " : ""}{q.extracted?.title || q.extracted?.set_name || (q.processing_status === "error" ? "שגיאה" : "ממתין")}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <QueueImageViewer
              activeReviewItem={activeReviewItem}
              activeImageIndex={activeImageIndex}
              setActiveImageIndex={setActiveImageIndex}
              imgZoom={imgZoom}
              setImgZoom={setImgZoom}
              imgRotate={imgRotate}
              setImgRotate={setImgRotate}
              imgCacheBuster={imgCacheBuster}
              imgNaturalSize={imgNaturalSize}
              setImgNaturalSize={setImgNaturalSize}
              imgBoxSize={imgBoxSize}
              imgFullscreen={imgFullscreen}
              setImgFullscreen={setImgFullscreen}
              isDraggingImg={isDraggingImg}
              setIsDraggingImg={setIsDraggingImg}
              imgViewerRef={imgViewerRef}
              imgDragRef={imgDragRef}
              rotatingOnDisk={rotatingOnDisk}
              onRotateImageOnDisk={onRotateImageOnDisk}
              onSaveCroppedImageOnDisk={onSaveCroppedImageOnDisk}
            />

            {/* Editable Form */}
            <form
              onSubmit={onApproveReview}
              className="lg:col-span-7 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-5 space-y-3.5 text-sm"
            >
              <AiReviewBanners
                activeReviewItem={activeReviewItem}
                queueItems={queueItems}
                loadQueue={loadQueue}
                reanalyzeItemId={reanalyzeItemId}
                setReanalyzeItemId={setReanalyzeItemId}
                reanalyzeHint={reanalyzeHint}
                setReanalyzeHint={setReanalyzeHint}
                reanalyzeStrongModel={reanalyzeStrongModel}
                setReanalyzeStrongModel={setReanalyzeStrongModel}
                reanalyzingQueue={reanalyzingQueue}
                onReanalyzeQueueItem={onReanalyzeQueueItem}
                revReprintLabel={revReprintLabel}
                setRevReprintLabel={setRevReprintLabel}
                revSetName={revSetName}
                applyingBatch={applyingBatch}
                onApplyBatchDetails={onApplyBatchDetails}
                revAuthors={revAuthors}
                setRevAuthors={setRevAuthors}
              />
              {(activeReviewItem.legacy_item_id || (activeReviewItem.legacy_set_item_ids && activeReviewItem.legacy_set_item_ids.length > 0)) && onLegacyResolutionChange && (
                <LegacyDiffApprovalPanel
                  legacyItemId={activeReviewItem.legacy_item_id}
                  legacySetItemIds={activeReviewItem.legacy_set_item_ids}
                  extracted={{
                    title: revTitles[0] || revTitle,
                    author: revAuthors.filter(Boolean).join(" | "),
                    publisher: revPublisher,
                    pub_year: revPubYear,
                    edition: revEdition,
                    category: revCategories[0] || "",
                    notes: revNotes,
                    copiesCount: revCopies,
                    confidence: (activeReviewItem.extracted as any)?.confidence,
                    volumes: revVolumes as any,
                  }}
                  onChange={onLegacyResolutionChange}
                />
              )}
              <SuspiciousCharsBanner findings={suspiciousFindings} />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <TitlesArrayInput
                    label={activeReviewItem.is_shelf_set ? "שם הספר הכללי (אופציונלי אם הוזן שם סט)" : "שם הספר *"}
                    labelAction={
                      revSetName.trim() ? (
                        <button
                          type="button"
                          onClick={() => { setRevPatternBuilderField("title"); setShowRevPatternBuilder(true); }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                        >
                          <Wand2 className="w-3 h-3" />
                          קבע תבנית לסט
                        </button>
                      ) : undefined
                    }
                    values={revTitles}
                    onChange={(next) => {
                      setRevTitles(next);
                      setRevTitle(next[0] || "");
                    }}
                    volumeValue={revVolume}
                    subSeriesValue={revSubSeries}
                    setNameValue={revSetName}
                    placeholder="למשל: קצות החושן"
                    required={!activeReviewItem.is_shelf_set}
                  />
                </div>
                <div>
                  <AutocompleteInput
                    label="שם הסט / סדרה"
                    field="set_name"
                    value={revSetName}
                    onChange={setRevSetName}
                    placeholder="למשל: משנה ברורה / שו״ת יביע אומר"
                  />
                  {revExistingSet && (
                    <div className="mt-1 p-2 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 rounded-lg">
                      <span className="font-semibold">נמצא במאגר ({revExistingSet.count} כרכים)</span>
                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-1 cursor-pointer select-none text-[11px]">
                          <input
                            type="checkbox"
                            checked={revIncludeLocation}
                            onChange={(e) => setRevIncludeLocation(e.target.checked)}
                            className="rounded accent-emerald-600"
                          />
                          <span>כלול מיקום</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const derived = deriveTitleFromSetTemplate({
                              setName: revSetName.trim(),
                              subSeries: revSubSeries.trim(),
                              volume: revVolume.trim(),
                              coverageRange: revCoverageRange.trim(),
                              sampleBooks: revExistingSet.sampleBooks,
                            });
                            if (derived) setRevTitle(derived);
                            else if (!revTitle.trim()) setRevTitle(revExistingSet.set_name);
                            { const pulled = Array.isArray(revExistingSet.authors) && revExistingSet.authors.length > 0 ? normalizeAuthorsList(revExistingSet.authors) : (revExistingSet.author ? [String(revExistingSet.author)] : []); if (pulled.length > 0) setRevAuthors(pulled); }
                            if (revExistingSet.publisher) setRevPublisher(revExistingSet.publisher);
                            if (revExistingSet.pub_year) setRevPubYear(revExistingSet.pub_year);
                            if (revExistingSet.edition) setRevEdition(revExistingSet.edition);
                            if (revExistingSet.category || revExistingSet.categories) {
                              const pulledCats = Array.isArray(revExistingSet.categories) && revExistingSet.categories.length > 0 ? normalizeCategoriesList(revExistingSet.categories) : (revExistingSet.category ? [String(revExistingSet.category)] : []);
                              if (pulledCats.length > 0) { setRevCategories(pulledCats); setRevCategory(pulledCats[0]); }
                              else if (revExistingSet.category) setRevCategory(revExistingSet.category);
                            }
                            if (revExistingSet.status) setRevStatus(revExistingSet.status === "reference_only" ? "reference_only" : "available");
                            if (revIncludeLocation) {
                              if (revExistingSet.cabinet_id) setRevCabinetId(String(revExistingSet.cabinet_id));
                              if (revExistingSet.shelf_number) setRevShelf(revExistingSet.shelf_number);
                            }
                            setReviewNotice(`הושלמו פרטי הסט "${revExistingSet.set_name}"${revIncludeLocation ? " ומיקום המדף" : " (מיקום לא שונה)"}`);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer text-xs transition-colors shadow-sm"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>משוך פרטי סט</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  {(() => {
                    const uni = activeReviewItem.extracted?.authority_unified;
                    const uniObj = typeof uni === "object" && uni ? uni : null;
                    return (
                      <AuthorsArrayInput
                        label="מחבר / מפרש"
                        labelAction={
                          <SetSyncFieldCheckbox
                            visible={showSync}
                            checked={Boolean(revSyncFields.author)}
                            onToggle={(c) => onToggleRevSyncField("author", c)}
                          />
                        }
                        values={revAuthors}
                        onChange={setRevAuthors}
                        onMoveSecondaryToTagsNotes={(_primary, secondary) => {
                          if (secondary.length === 0) return;
                          setRevTags((prev) => joinTagsDisplay([...parseTagsSafe(prev), ...secondary]));
                          setRevNotes((prev) => {
                            const cleanPrev = String(prev || "").trim();
                            const addition = `כולל מפרשים: ${secondary.join(", ")}`;
                            if (cleanPrev.includes(addition)) return cleanPrev;
                            return cleanPrev ? `${cleanPrev} · ${addition}` : addition;
                          });
                          setReviewNotice(`הועברו ${secondary.length} מפרשים לתגיות ולהערות`);
                        }}
                        badgeText={uniObj ? `אוחד עם השם הקיים במאגר (${uniObj.matched})` : uni ? "אוחד עם השם הקיים במאגר" : undefined}
                        rawRestorableValue={uniObj?.original}
                        onRestoreRaw={uniObj?.original ? () => setRevAuthors((prev) => { const arr = prev.length > 0 ? [...prev] : [""]; const idx = arr.findIndex((x) => x.trim() === (uniObj.matched || "")); arr[idx >= 0 ? idx : 0] = uniObj.original; return arr; }) : undefined}
                      />
                    );
                  })()}
                </div>
                <div>
                  <AutocompleteInput
                    label="תת-סדרה / מסכת / חלק ראשי בסט"
                    labelAction={
                      revSetName.trim() ? (
                        <div className="flex items-center gap-2">
                          <SetSyncFieldCheckbox
                            visible={showSync}
                            checked={Boolean(revSyncFields.sub_series)}
                            onToggle={(c) => onToggleRevSyncField("sub_series", c)}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setRevPatternBuilderField("sub_series");
                              setShowRevPatternBuilder(true);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                          >
                            <Wand2 className="w-3 h-3" />
                            קבע תבנית לסט
                          </button>
                        </div>
                      ) : undefined
                    }
                    field="sub_series"
                    value={revSubSeries}
                    onChange={setRevSubSeries}
                    placeholder="למשל: אורח חיים"
                  />
                </div>
                {!activeReviewItem.is_shelf_set && (() => {
                  const invalidGlobalRange = Boolean(revSetGlobalNumber.trim() && !parseGlobalNumberRangeInput(revSetGlobalNumber));
                  return (
                    <div>
                      <label htmlFor="cat-rev-set-global-number" className="block text-xs font-medium mb-1">מספר כרך כללי בסט (אופציונלי)</label>
                      <input
                        id="cat-rev-set-global-number"
                        type="text"
                        value={revSetGlobalNumber}
                        onChange={(e) => setRevSetGlobalNumber(e.target.value)}
                        onBlur={() => {
                          if (!revSetGlobalNumber.trim()) {
                            setRevSetGlobalNumber("");
                            return;
                          }
                          const parsed = parseGlobalNumberRangeInput(revSetGlobalNumber);
                          if (parsed) setRevSetGlobalNumber(formatHebrewGlobalRange(parsed.start, parsed.end));
                        }}
                        placeholder="למשל: ג׳, 3 או ד׳–ה׳"
                        className={`w-full px-3 py-2 rounded-lg border bg-[var(--otzar-bg)] ${invalidGlobalRange ? "border-red-500" : "border-[var(--otzar-border-muted)]"}`}
                      />
                      {invalidGlobalRange && (
                        <p className="text-[11px] text-red-600 mt-1">הזן מספר בודד (ג׳ / 3) או טווח רציף (ד׳–ה׳ / 4-5)</p>
                      )}
                    </div>
                  );
                })()}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="cat-rev-coverage" className="block text-xs font-medium">טווח סימנים / דפים / פרקים</label>
                    <SetSyncFieldCheckbox
                      visible={showSync}
                      checked={Boolean(revSyncFields.coverage_range)}
                      onToggle={(c) => onToggleRevSyncField("coverage_range", c)}
                    />
                  </div>
                  <input
                    id="cat-rev-coverage"
                    type="text"
                    value={revCoverageRange}
                    onChange={(e) => setRevCoverageRange(e.target.value)}
                    placeholder="למשל: סימנים א-קכז"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                {!activeReviewItem.is_shelf_set && (
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="cat-rev-volume" className="block text-xs font-medium">כרך / סימון כרך (*, III, חלק א׳)</label>
                      {revSetName.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            setRevPatternBuilderField("volume");
                            setShowRevPatternBuilder(true);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                        >
                          <Wand2 className="w-3 h-3" />
                          קבע תבנית לסט
                        </button>
                      )}
                    </div>
                    <input
                      id="cat-rev-volume"
                      type="text"
                      value={revVolume}
                      onChange={(e) => setRevVolume(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                    />
                  </div>
                )}
                <div>
                  <CategoriesArrayInput
                    label="קטגוריה"
                    labelAction={
                      <SetSyncFieldCheckbox
                        visible={showSync}
                        checked={Boolean(revSyncFields.category)}
                        onToggle={(c) => onToggleRevSyncField("category", c)}
                      />
                    }
                    values={revCategories}
                    onChange={(next) => {
                      setRevCategories(next);
                      setRevCategory(next[0] || "");
                    }}
                  />
                </div>
                <div>
                  <AutocompleteInput
                    label="הוצאה לאור"
                    labelAction={
                      <SetSyncFieldCheckbox
                        visible={showSync}
                        checked={Boolean(revSyncFields.publisher)}
                        onToggle={(c) => onToggleRevSyncField("publisher", c)}
                      />
                    }
                    field="publisher"
                    value={revPublisher}
                    onChange={setRevPublisher}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="cat-rev-edition" className="block text-xs font-medium">מהדורה (אופציונלי)</label>
                    <SetSyncFieldCheckbox
                      visible={showSync}
                      checked={Boolean(revSyncFields.edition)}
                      onToggle={(c) => onToggleRevSyncField("edition", c)}
                    />
                  </div>
                  <input
                    id="cat-rev-edition"
                    type="text"
                    value={revEdition}
                    onChange={(e) => setRevEdition(e.target.value)}
                    placeholder="למשל: מהדורה מתוקנת"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="cat-rev-pub-year" className="block text-xs font-medium">שנת הוצאה (אופציונלי)</label>
                    <SetSyncFieldCheckbox
                      visible={showSync}
                      checked={Boolean(revSyncFields.pub_year)}
                      onToggle={(c) => onToggleRevSyncField("pub_year", c)}
                    />
                  </div>
                  <input
                    id="cat-rev-pub-year"
                    type="text"
                    value={revPubYear}
                    onChange={(e) => setRevPubYear(e.target.value)}
                    placeholder="למשל: תשפ״ד / 2024"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="cat-rev-thickness-mm" className="block text-xs font-medium">עובי (מ״מ)</label>
                      <SetSyncFieldCheckbox
                        visible={showSync}
                        checked={Boolean(revSyncFields.thickness_mm)}
                        onToggle={(c) => onToggleRevSyncField("thickness_mm", c)}
                      />
                    </div>
                    <input
                      id="cat-rev-thickness-mm"
                      type="number"
                      min={1}
                      max={300}
                      step="0.5"
                      value={revThicknessMm}
                      onChange={(e) => setRevThicknessMm(e.target.value)}
                      placeholder="35"
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="cat-rev-pages-count" className="block text-xs font-medium">עמודים</label>
                      <SetSyncFieldCheckbox
                        visible={showSync}
                        checked={Boolean(revSyncFields.pages_count)}
                        onToggle={(c) => onToggleRevSyncField("pages_count", c)}
                      />
                    </div>
                    <input
                      id="cat-rev-pages-count"
                      type="number"
                      min={1}
                      max={10000}
                      value={revPagesCount}
                      onChange={(e) => setRevPagesCount(e.target.value)}
                      placeholder="420"
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                    />
                  </div>
                </div>
                {activeReviewItem.is_shelf_set && (
                  <ShelfSetVolumesEditor
                    revVolumes={revVolumes}
                    setRevVolumes={setRevVolumes}
                    revSubSeries={revSubSeries}
                    revSetName={revSetName}
                    revTitle={revTitle}
                    shelfScanSortMode={shelfScanSortMode}
                    setShelfScanSortMode={setShelfScanSortMode}
                    uncertainOrder={uncertainShelfOrder}
                    setUncertainOrder={setUncertainShelfOrder}
                    volumeNotationRules={volumeNotationRules}
                    books={books}
                    bookDisplayLayout={bookDisplayLayout}
                  />
                )}
                <div className="md:col-span-2">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="cat-rev-tags" className="block text-xs font-medium">תגיות חיפוש ונושאים (ניתנות לעריכה · מסונכרנות במיזוג בלבד)</label>
                    <SetSyncFieldCheckbox
                      visible={showSync}
                      checked={Boolean(revSyncFields.tags)}
                      onToggle={(c) => onToggleRevSyncField("tags", c)}
                    />
                  </div>
                  <input
                    id="cat-rev-tags"
                    type="text"
                    value={revTags}
                    onChange={(e) => setRevTags(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="cat-rev-cabinet-id" className="block text-xs font-medium">ארון במפה</label>
                    <SetSyncFieldCheckbox
                      visible={showSync}
                      checked={Boolean(revSyncFields.location)}
                      onToggle={(c) => onToggleRevSyncField("location", c)}
                    />
                  </div>
                  <SearchableSelect
                    id="cat-rev-cabinet-id"
                    ariaLabel="ארון במפה"
                    value={String(revCabinetId || "")}
                    onChange={(val) => {
                      setRevCabinetId(val);
                      setRevShelf(1);
                    }}
                    options={cabinets.map((c) => ({
                      value: String(c.id),
                      label: c.main_subject ? `ארון ${c.code} · ${c.main_subject}` : `ארון ${c.code}`,
                      keywords: `${c.code} ${c.main_subject || ""}`,
                    }))}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      מדף (1–{selectedRevCab?.shelves_count || 6})
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={selectedRevCab?.shelves_count || 20}
                      value={revShelf}
                      onChange={(e) => setRevShelf(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="cat-rev-copies" className="block text-xs font-medium mb-1">עותקים זהים</label>
                    <input
                      id="cat-rev-copies"
                      type="number"
                      min={1}
                      max={50}
                      value={revCopies}
                      onChange={(e) => setRevCopies(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                    />
                  </div>
                </div>
                {revCabinetId && (
                  <>
                    <MeasuredShelfWarningBanner
                      cabinetId={revCabinetId}
                      shelfNumber={revShelf}
                      cabinetShelves={cabinetShelves}
                      books={books}
                      sessionMeasuredTarget={resolveRelaySessionMeasuredTarget(activeReviewItem?.extracted)}
                      onMarkedFull={onRefreshCabinetShelves}
                    />
                    <ExpectedShelfCountBadge
                      cabinetId={revCabinetId}
                      shelfNumber={revShelf}
                      isAdmin={true}
                      refreshKey={`${queueItems.length}_${books?.length || 0}`}
                      onUpdated={onRefreshCabinetShelves}
                    />
                  </>
                )}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="cat-rev-status" className="block text-xs font-medium">סטטוס</label>
                    <SetSyncFieldCheckbox
                      visible={showSync}
                      checked={Boolean(revSyncFields.status)}
                      onToggle={(c) => onToggleRevSyncField("status", c)}
                    />
                  </div>
                  <select
                    id="cat-rev-status"
                    value={revStatus}
                    onChange={(e) => setRevStatus(e.target.value as "available" | "reference_only")}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  >
                    <option value="available">זמין להשאלה</option>
                    <option value="reference_only">לעיון בלבד</option>
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="cat-rev-notes" className="block text-xs font-medium">הערות</label>
                    <SetSyncFieldCheckbox
                      visible={showSync}
                      checked={Boolean(revSyncFields.notes)}
                      onToggle={(c) => onToggleRevSyncField("notes", c)}
                    />
                  </div>
                  <input
                    id="cat-rev-notes"
                    type="text"
                    value={revNotes}
                    onChange={(e) => setRevNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                  />
                </div>
              </div>

              {revSetName.trim() && (
                <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--otzar-text-muted)]">
                    סימוני &quot;לכל הסט&quot; נשמרים גם בין אישורי ספרים.
                    {Object.values(revSyncFields).some(Boolean) && revSetSyncCount ? (
                      <span className="text-amber-800 dark:text-amber-300 font-semibold mr-1.5">
                        יעדכן יחד {revSetSyncCount.booksCount} ספרים במאגר ו-{revSetSyncCount.queueCount} בתור ה-AI
                      </span>
                    ) : null}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setRevSyncFields({
                          author: true,
                          category: true,
                          publisher: true,
                          edition: true,
                          pub_year: true,
                          location: true,
                        })
                      }
                      className="text-[11px] font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                    >
                      סמן פרטי מהדורה ומיקום
                    </button>
                    {Object.values(revSyncFields).some(Boolean) && (
                      <button
                        type="button"
                        onClick={() => setRevSyncFields({})}
                        className="text-[11px] text-[var(--otzar-text-muted)] hover:underline cursor-pointer"
                      >
                        נקה סימונים
                      </button>
                    )}
                  </div>
                </div>
              )}

              {singleBookPreview && (
                <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--otzar-text-muted)]">
                    <Eye className="w-3.5 h-3.5 text-[var(--otzar-accent)] shrink-0" />
                    <span>תצוגה סופית בחיפוש</span>
                  </div>
                  <div className="text-sm font-semibold leading-snug text-[var(--otzar-text)]">
                    {singleBookPreview.parts.prefixParts.length > 0 ? (
                      <span className="text-[var(--otzar-text-muted)] font-normal tabular-nums">
                        {singleBookPreview.parts.prefixParts.join(" · ")} ·{" "}
                      </span>
                    ) : null}
                    <span>{singleBookPreview.effectiveTitle}</span>
                    {singleBookPreview.extraTitles.length > 0 && (
                      <span className="text-[var(--otzar-text-muted)] font-normal">
                        {" "}· {singleBookPreview.extraTitles.join(" · ")}
                      </span>
                    )}
                    {singleBookPreview.parts.headerParts.length > 0 ? (
                      <span className="text-[var(--otzar-text-muted)] font-normal">
                        {" "}· {singleBookPreview.parts.headerParts.join(" · ")}
                      </span>
                    ) : null}
                  </div>
                  {singleBookPreview.parts.subtitleParts.length > 0 && (
                    <div className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
                      {singleBookPreview.parts.subtitleParts.join(" · ")}
                    </div>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-[var(--otzar-border-muted)] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => onRejectReview(activeReviewItem.id)}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                  title="העבר לסל המחזור ל-30 יום"
                >
                  דחה והעבר לסל מחזור
                </button>
                {(() => {
                  const approvableRows = activeReviewItem.is_shelf_set
                    ? selectApprovableShelfSetRows(revVolumes, revTitle.trim() || revSetName.trim())
                    : [];
                  const totalShelfCopies = approvableRows.reduce(
                    (s, v) => s + Math.max(1, v.copiesCount || 1),
                    0
                  );
                  return (
                    <button
                      type="submit"
                      disabled={
                        approving ||
                        (activeReviewItem.is_shelf_set
                          ? approvableRows.length === 0
                          : !revTitle.trim())
                      }
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-40"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {approving
                        ? "מאשר..."
                        : activeReviewItem.is_shelf_set
                        ? `אשר את כל הסט (${totalShelfCopies} עותקים)`
                        : "אשר והוסף לאוצר (Enter)"}
                    </button>
                  );
                })()}
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
};
