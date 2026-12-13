import React from "react";
import { CheckCircle2, Copy, Pencil, Sparkles, X } from "lucide-react";
import { SetPatternBuilderModal } from "./SetPatternBuilderModal.tsx";
import { SetDisplayLayoutModal } from "./BookDisplayLayoutEditor.tsx";
import { STATUS_LABELS } from "../types.ts";
import { BookAiCsvStatusBadge } from "./BookAiCsvStatusBadge.tsx";
import {
  formatBookDisplayParts,
  formatHebrewGlobalNumber,
  joinCategoriesDisplay,
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
} from "../lib/torahUtils.ts";
import type { LocationModalProps } from "./location/locationTypes.ts";
import { useLocationModal } from "./location/useLocationModal.ts";
import { LocationAiReanalyzePanel } from "./location/LocationAiReanalyzePanel.tsx";
import { LocationEditForm } from "./location/LocationEditForm.tsx";
import { LocationViewBody } from "./location/LocationViewBody.tsx";

export const LocationModal: React.FC<LocationModalProps> = ({
  book,
  cabinets,
  cabinetShelves,
  books,
  onRefreshCabinetShelves,
  entrance,
  roomDimensions,
  volumeNotationRules,
  bookDisplayLayout,
  isAdmin = false,
  initialEditMode = false,
  initialCloneMode = false,
  onBookUpdated,
  onSelectBarcode,
  onClose,
}) => {
  const m = useLocationModal({
    book,
    cabinets,
    isAdmin,
    initialEditMode,
    initialCloneMode,
    onBookUpdated,
    onSelectBarcode,
    onClose,
  });

  const headerDisplay = formatBookDisplayParts(book, m.setBooks, bookDisplayLayout, { mode: "desktop" });
  const viewAuthors = resolveBookAuthors(book);
  const extraTitles = resolveBookTitles(book);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        aria-label="סגור"
        tabIndex={-1}
        onClick={() => {
          if (!m.editing) onClose();
        }}
        className="fixed inset-0 cursor-default bg-transparent"
      />
      <div className="relative z-10 w-full max-w-4xl rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] overflow-hidden max-h-[92vh] flex flex-col">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[var(--otzar-border-muted)] flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--otzar-text-muted)]">
              <span className="font-mono tabular-nums font-semibold text-[var(--otzar-accent)]">
                {m.isCloneMode ? `שכפול מ-#${book.barcode}` : `#${book.barcode}`}
              </span>
              <span aria-hidden="true">·</span>
              <span>{joinCategoriesDisplay(resolveBookCategories(book), book.category) || "כללי"}</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  book.status === "available"
                    ? "text-emerald-700 dark:text-emerald-400 font-semibold"
                    : book.status === "reference_only"
                    ? "text-amber-700 dark:text-amber-400 font-semibold"
                    : "text-red-700 dark:text-red-400 font-semibold"
                }
              >
                {STATUS_LABELS[book.status] || book.status}
              </span>
              {book.format_size ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>פורמט: {book.format_size}</span>
                </>
              ) : null}
              {book.thickness_mm != null && book.thickness_mm > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">עובי: {book.thickness_mm} מ״מ</span>
                </>
              ) : null}
              {book.pages_count != null && book.pages_count > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{book.pages_count} עמ׳</span>
                </>
              ) : null}
              {!m.isCloneMode && (
                <BookAiCsvStatusBadge
                  book={book}
                  isAdmin={isAdmin}
                  onStatusUpdated={onBookUpdated}
                />
              )}
            </div>
            <h2 className="text-xl font-bold flex flex-wrap items-baseline gap-x-1.5">
              <span>{book.title}</span>
              {extraTitles.length > 1 && (
                <span className="text-base font-medium text-[var(--otzar-text-muted)]">
                  · {extraTitles.slice(1).join(" · ")}
                </span>
              )}
              {headerDisplay.headerParts.length > 0 ? (
                <span className="text-[var(--otzar-text-muted)] font-normal">
                  {headerDisplay.isCustomRule ? `· ${headerDisplay.headerParts.join(" · ")}` : `— ${headerDisplay.headerParts.join(" · ")}`}
                </span>
              ) : null}
            </h2>
            {headerDisplay.isCustomRule ? (
              <p className="text-sm text-[var(--otzar-text-muted)]">
                {[
                  ...headerDisplay.subtitleParts,
                  viewAuthors.length >= 2 ? `מחברים (${viewAuthors.length}): ${viewAuthors.join(", ")}` : viewAuthors.length === 1 ? `מאת: ${viewAuthors[0]}` : "מחבר לא צוין",
                  book.publisher ? `הוצאה: ${book.publisher}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : (
              <p className="text-sm text-[var(--otzar-text-muted)]">
                {book.set_name ? `סט: ${book.set_name} · ` : ""}
                {book.sub_series ? `תת-סדרה: ${book.sub_series} · ` : ""}
                {book.coverage_range ? `כיסוי: ${book.coverage_range} · ` : ""}
                {book.set_global_number != null && Number(book.set_global_number) > 0 ? `כרך כללי: ${formatHebrewGlobalNumber(book.set_global_number)} · ` : ""}
                {viewAuthors.length >= 2 ? `מחברים (${viewAuthors.length}): ${viewAuthors.join(", ")}` : viewAuthors.length === 1 ? `מאת: ${viewAuthors[0]}` : "מחבר לא צוין"}
                {book.publisher ? ` · הוצאה: ${book.publisher}` : ""}
                {book.edition ? ` · מהדורה: ${book.edition}` : ""}
                {book.pub_year ? ` · שנת הוצאה: ${book.pub_year}` : ""}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && (
              <>
                {!m.isCloneMode && (
                  <>
                    <button
                      type="button"
                      onClick={() => m.setShowAiReanalyze((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                        m.showAiReanalyze
                          ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                          : "border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)]"
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                      <span>ערוך מחדש ע״י בינה</span>
                    </button>
                    <button
                      type="button"
                      onClick={m.enterCloneMode}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                      title="שכפל ספר זה לטיוטת ספר חדש עם הקצאת ברקוד בטוחה בשמירה"
                    >
                      <Copy className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                      <span>שכפל ספר</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (m.isCloneMode) {
                      m.setIsCloneMode(false);
                      m.setClonePreviewBarcode(null);
                      m.setEditing(false);
                    } else {
                      m.setEditing((v) => !v);
                    }
                    m.setConfirmDelete(false);
                    m.setErrMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    m.editing
                      ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                      : "border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)]"
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {m.isCloneMode ? "בטל שכפול" : m.editing ? "חזור לתצוגה" : "ערוך ספר"}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] cursor-pointer"
              aria-label="סגור חלון"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {m.savedNotice && (
            <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{m.savedNotice}</span>
            </div>
          )}
          {m.errMsg && (
            <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm">{m.errMsg}</div>
          )}

          {m.showAiReanalyze && (
            <LocationAiReanalyzePanel
              barcode={book.barcode}
              savedImages={m.savedImages}
              loadingImages={m.loadingImages}
              extraFiles={m.extraFiles}
              extraFileInputRef={m.extraFileInputRef}
              onExtraFilesSelected={m.handleExtraFilesSelected}
              onClearExtraFiles={() => m.setExtraFiles([])}
              aiPrompt={m.aiPrompt}
              onAiPromptChange={m.setAiPrompt}
              saveExtraImages={m.saveExtraImages}
              onSaveExtraImagesChange={m.setSaveExtraImages}
              sendingToQueue={m.sendingToQueue}
              aiReanalyzing={m.aiReanalyzing}
              onSendToQueue={m.handleSendToQueue}
              onAiReanalyze={m.handleAiReanalyze}
              reanalyzeNotice={m.reanalyzeNotice}
              reanalyzeError={m.reanalyzeError}
              proposedDiff={m.proposedDiff}
              onToggleAllProposedDiff={() =>
                m.setProposedDiff((prev) =>
                  prev ? prev.map((d) => ({ ...d, selected: !prev.every((x) => x.selected) })) : null
                )
              }
              onToggleProposedDiffItem={(idx, selected) =>
                m.setProposedDiff((prev) =>
                  prev ? prev.map((x, i) => (i === idx ? { ...x, selected } : x)) : null
                )
              }
              onApplyProposedDiff={m.applyProposedDiff}
              onClose={() => m.setShowAiReanalyze(false)}
            />
          )}

          {m.editing ? (
            <LocationEditForm
              book={book}
              cabinets={cabinets}
              cabinetShelves={cabinetShelves}
              books={books}
              onRefreshCabinetShelves={onRefreshCabinetShelves}
              totalShelves={m.totalShelves}
              isCloneMode={m.isCloneMode}
              loadingClonePreview={m.loadingClonePreview}
              clonePreviewBarcode={m.clonePreviewBarcode}
              titles={m.titles}
              onTitlesChange={m.setTitles}
              setName={m.setName}
              onSetNameChange={m.setSetName}
              subSeries={m.subSeries}
              onSubSeriesChange={m.setSubSeries}
              volume={m.volume}
              onVolumeChange={m.setVolume}
              setGlobalNumber={m.setGlobalNumber}
              onSetGlobalNumberChange={m.setSetGlobalNumber}
              coverageRange={m.coverageRange}
              onCoverageRangeChange={m.setCoverageRange}
              coverageTypoWarnings={m.coverageTypoWarnings}
              onIgnoreCoverageAnomaly={m.handleIgnoreCoverageAnomaly}
              authors={m.authors}
              onAuthorsChange={m.setAuthors}
              categories={m.categories}
              onCategoriesChange={m.setCategories}
              publisher={m.publisher}
              onPublisherChange={m.setPublisher}
              edition={m.edition}
              onEditionChange={m.setEdition}
              pubYear={m.pubYear}
              onPubYearChange={m.setPubYear}
              formatSize={m.formatSize}
              onFormatSizeChange={m.setFormatSize}
              thicknessMm={m.thicknessMm}
              onThicknessMmChange={m.setThicknessMm}
              pagesCount={m.pagesCount}
              onPagesCountChange={m.setPagesCount}
              tagsText={m.tagsText}
              onTagsTextChange={m.setTagsText}
              cabinetId={m.cabinetId}
              onCabinetIdChange={m.setCabinetId}
              shelfNumber={m.shelfNumber}
              onShelfNumberChange={m.setShelfNumber}
              status={m.status}
              onStatusChange={m.setStatus}
              notes={m.notes}
              onNotesChange={m.setNotes}
              includeLocationInSetPull={m.includeLocationInSetPull}
              onIncludeLocationInSetPullChange={m.setIncludeLocationInSetPull}
              onPullSetDetails={(sName, overwrite) => void m.handlePullSetDetailsInEdit(sName, overwrite)}
              onOpenPatternBuilder={(field) => {
                m.setPatternBuilderField(field);
                m.setShowPatternBuilder(true);
              }}
              syncFields={m.syncFields}
              onToggleSyncField={m.toggleSyncField}
              onSelectStandardSyncFields={() =>
                m.setSyncFields({
                  author: true,
                  category: true,
                  publisher: true,
                  edition: true,
                  pub_year: true,
                  format_size: true,
                  location: true,
                })
              }
              onClearSyncFields={() => m.setSyncFields({})}
              setSyncCount={m.setSyncCount}
              confirmDelete={m.confirmDelete}
              onConfirmDeleteChange={m.setConfirmDelete}
              saving={m.saving}
              onDelete={m.handleDelete}
              onCancel={() => {
                if (m.isCloneMode) {
                  m.setIsCloneMode(false);
                  m.setClonePreviewBarcode(null);
                }
                m.setEditing(false);
              }}
              onSubmit={m.handleSave}
            />
          ) : (
            <LocationViewBody
              book={book}
              cabinets={cabinets}
              cabinet={m.cabinet}
              shelves={m.shelves}
              entrance={entrance}
              roomDimensions={roomDimensions}
              setName={m.setName}
              setBooks={m.setBooks}
              missingSlots={m.missingSlots}
              loadingSet={m.loadingSet}
              expandedVol={m.expandedVol}
              onToggleExpandedVol={(volLabel) => m.setExpandedVol(m.expandedVol === volLabel ? null : volLabel)}
              showIgnoredMissing={m.showIgnoredMissing}
              onToggleShowIgnoredMissing={() => m.setShowIgnoredMissing((v) => !v)}
              isAdmin={isAdmin}
              assigningSetLoc={m.assigningSetLoc}
              normalizingCoverage={m.normalizingCoverage}
              cleaningSingleVols={m.cleaningSingleVols}
              volumeNotationRules={volumeNotationRules}
              bookDisplayLayout={bookDisplayLayout}
              onAssignUnassignedSetLocation={m.handleAssignUnassignedSetLocation}
              onOpenPatternBuilder={(field) => {
                m.setPatternBuilderField(field);
                m.setShowPatternBuilder(true);
              }}
              onOpenDisplayLayoutModal={() => m.setShowDisplayLayoutModal(true)}
              onNormalizeSetCoverage={m.handleNormalizeSetCoverage}
              onCleanSingleVolumes={m.handleCleanSingleVolumes}
              onToggleIgnoreMissing={m.handleToggleIgnoreMissing}
              onSelectBarcode={onSelectBarcode}
            />
          )}
        </div>
      </div>
      {m.showPatternBuilder && m.setName.trim() && (
        <SetPatternBuilderModal
          setName={m.setName.trim()}
          sampleTitle={m.primaryTitle}
          initialField={m.patternBuilderField}
          currentKind="book"
          currentId={book.barcode}
          currentVolume={m.volume}
          currentSubSeries={m.subSeries}
          onApplied={async (updated) => {
            if (updated?.title) m.setPrimaryTitleVal(updated.title);
            if (typeof updated?.sub_series === "string") m.setSubSeries(updated.sub_series);
            if (typeof updated?.volume === "string") m.setVolume(updated.volume);
            m.setSavedNotice("התבנית הוחלה בהצלחה על כרכי הסט");
            await m.reloadSetBooks();
            if (onBookUpdated) await onBookUpdated();
          }}
          onClose={() => m.setShowPatternBuilder(false)}
        />
      )}
      {m.showDisplayLayoutModal && (m.setName.trim() || book.set_name) && (
        <SetDisplayLayoutModal
          setName={(m.setName.trim() || book.set_name || "").trim()}
          sampleBook={book}
          sameSetBooks={m.setBooks}
          layoutConfig={bookDisplayLayout}
          onSaved={async () => {
            if (onBookUpdated) await onBookUpdated();
          }}
          onClose={() => m.setShowDisplayLayoutModal(false)}
        />
      )}
    </div>
  );
};
