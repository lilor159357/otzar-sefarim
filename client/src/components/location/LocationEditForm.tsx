import React from "react";
import { AlertTriangle, Copy, Save, Sparkles, Trash2, Wand2 } from "lucide-react";
import type { BookRow, CabinetRow, UnifiedShelfRow } from "../../types.ts";
import { FORMAT_SIZE_OPTIONS } from "../../types.ts";
import { MeasuredShelfWarningBanner } from "../MeasuredShelfWarningBanner.tsx";
import { formatHebrewGlobalRange, parseGlobalNumberRangeInput, type CoverageAnomalyWarning } from "../../lib/torahUtils.ts";
import type { PatternTargetField } from "../SetPatternBuilderModal.tsx";
import { AutocompleteInput } from "../AutocompleteInput.tsx";
import { AuthorsArrayInput } from "../AuthorsArrayInput.tsx";
import { TitlesArrayInput } from "../TitlesArrayInput.tsx";
import { CategoriesArrayInput } from "../CategoriesArrayInput.tsx";
import { SearchableSelect } from "../SearchableSelect.tsx";

interface SetSyncFieldBoxProps {
  visible: boolean;
  checked: boolean;
  onToggle: (checked: boolean) => void;
}

const SetSyncFieldBox: React.FC<SetSyncFieldBoxProps> = ({ visible, checked, onToggle }) => {
  if (!visible) return null;
  return (
    <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--otzar-accent)] cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onToggle(e.target.checked)}
        className="rounded accent-[var(--otzar-accent)]"
      />
      <span>לכל הסט</span>
    </label>
  );
};

interface LocationEditFormProps {
  book: BookRow;
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  books?: BookRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  totalShelves: number;
  isCloneMode: boolean;
  loadingClonePreview: boolean;
  clonePreviewBarcode: string | null;
  titles: string[];
  onTitlesChange: (vals: string[]) => void;
  setName: string;
  onSetNameChange: (val: string) => void;
  subSeries: string;
  onSubSeriesChange: (val: string) => void;
  volume: string;
  onVolumeChange: (val: string) => void;
  setGlobalNumber: string;
  onSetGlobalNumberChange: (val: string) => void;
  coverageRange: string;
  onCoverageRangeChange: (val: string) => void;
  coverageTypoWarnings: CoverageAnomalyWarning[];
  onIgnoreCoverageAnomaly: (key: string) => void;
  authors: string[];
  onAuthorsChange: (vals: string[]) => void;
  categories: string[];
  onCategoriesChange: (vals: string[]) => void;
  publisher: string;
  onPublisherChange: (val: string) => void;
  edition: string;
  onEditionChange: (val: string) => void;
  pubYear: string;
  onPubYearChange: (val: string) => void;
  formatSize: string;
  onFormatSizeChange: (val: string) => void;
  thicknessMm: string;
  onThicknessMmChange: (val: string) => void;
  pagesCount: string;
  onPagesCountChange: (val: string) => void;
  tagsText: string;
  onTagsTextChange: (val: string) => void;
  cabinetId: string;
  onCabinetIdChange: (val: string) => void;
  shelfNumber: number;
  onShelfNumberChange: (val: number) => void;
  status: BookRow["status"];
  onStatusChange: (val: BookRow["status"]) => void;
  notes: string;
  onNotesChange: (val: string) => void;
  includeLocationInSetPull: boolean;
  onIncludeLocationInSetPullChange: (checked: boolean) => void;
  onPullSetDetails: (targetSetName: string, overwrite: boolean) => void;
  onOpenPatternBuilder: (field: PatternTargetField) => void;
  syncFields: Record<string, boolean>;
  onToggleSyncField: (fieldKey: string, checked: boolean) => void;
  onSelectStandardSyncFields: () => void;
  onClearSyncFields: () => void;
  setSyncCount: { booksCount: number; queueCount: number } | null;
  confirmDelete: boolean;
  onConfirmDeleteChange: (v: boolean) => void;
  saving: boolean;
  onDelete: () => void;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const LocationEditForm: React.FC<LocationEditFormProps> = ({
  book,
  cabinets,
  cabinetShelves,
  books,
  onRefreshCabinetShelves,
  totalShelves,
  isCloneMode,
  loadingClonePreview,
  clonePreviewBarcode,
  titles,
  onTitlesChange,
  setName,
  onSetNameChange,
  subSeries,
  onSubSeriesChange,
  volume,
  onVolumeChange,
  setGlobalNumber,
  onSetGlobalNumberChange,
  coverageRange,
  onCoverageRangeChange,
  coverageTypoWarnings,
  onIgnoreCoverageAnomaly,
  authors,
  onAuthorsChange,
  categories,
  onCategoriesChange,
  publisher,
  onPublisherChange,
  edition,
  onEditionChange,
  pubYear,
  onPubYearChange,
  formatSize,
  onFormatSizeChange,
  thicknessMm,
  onThicknessMmChange,
  pagesCount,
  onPagesCountChange,
  tagsText,
  onTagsTextChange,
  cabinetId,
  onCabinetIdChange,
  shelfNumber,
  onShelfNumberChange,
  status,
  onStatusChange,
  notes,
  onNotesChange,
  includeLocationInSetPull,
  onIncludeLocationInSetPullChange,
  onPullSetDetails,
  onOpenPatternBuilder,
  syncFields,
  onToggleSyncField,
  onSelectStandardSyncFields,
  onClearSyncFields,
  setSyncCount,
  confirmDelete,
  onConfirmDeleteChange,
  saving,
  onDelete,
  onCancel,
  onSubmit,
}) => {
  const hasSetName = Boolean(setName.trim());
  const renderSyncBox = (fieldKey: string) => (
    <SetSyncFieldBox
      visible={hasSetName}
      checked={Boolean(syncFields[fieldKey])}
      onToggle={(checked) => onToggleSyncField(fieldKey, checked)}
    />
  );

  return (
    <form onSubmit={onSubmit} className="space-y-4 text-sm">
      {isCloneMode && (
        <div className="p-3 rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-950 dark:text-sky-100 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="font-bold flex items-center gap-1.5">
              <Copy className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>שכפול ספר #{book.barcode} — טיוטת ספר חדש</span>
            </div>
            <div className="text-[11px] text-sky-800 dark:text-sky-300">
              הברקוד החדש יוקצה בפועל רק בלחיצה על &quot;שמור שכפול&quot; (ביטול אינו מבזבז ברקוד · השאלות אינן מועתקות).
            </div>
          </div>
          <div className="px-2.5 py-1 rounded-lg border border-sky-300 dark:border-sky-700 bg-white/80 dark:bg-black/30 font-mono font-bold tabular-nums text-sky-800 dark:text-sky-200">
            {loadingClonePreview
              ? "מחשב ברקוד..."
              : clonePreviewBarcode
              ? `ברקוד צפוי: #${clonePreviewBarcode}`
              : "ברקוד יוקצה בשמירה"}
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <TitlesArrayInput
          required
          label="שם הספר *"
          labelAction={
            !isCloneMode && hasSetName ? (
              <button
                type="button"
                onClick={() => onOpenPatternBuilder("title")}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
              >
                <Wand2 className="w-3 h-3" />
                קבע תבנית לסט
              </button>
            ) : undefined
          }
          values={titles}
          onChange={onTitlesChange}
          volumeValue={volume}
          subSeriesValue={subSeries}
          setNameValue={setName}
          inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)] font-semibold"
        />
        <div className="space-y-1.5">
          <AutocompleteInput
            label="שם הסט / סדרה (אופציונלי)"
            field="set_name"
            value={setName}
            onChange={onSetNameChange}
            placeholder="למשל: משנה ברורה / שולחן ערוך"
            inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
          />
          {hasSetName && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium">
                <input
                  type="checkbox"
                  checked={includeLocationInSetPull}
                  onChange={(e) => onIncludeLocationInSetPullChange(e.target.checked)}
                  className="rounded accent-emerald-600"
                />
                <span>כלול גם מיקום (ארון ומדף)</span>
              </label>
              <button
                type="button"
                onClick={() => onPullSetDetails(setName.trim(), true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer text-xs transition-colors shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>משוך פרטי סט מהמאגר</span>
              </button>
            </div>
          )}
        </div>
        <AutocompleteInput
          label="תת-סדרה / מסכת / חלק ראשי בסט (אופציונלי)"
          labelAction={
            hasSetName ? (
              <div className="flex items-center gap-2">
                {renderSyncBox("sub_series")}
                <button
                  type="button"
                  onClick={() => onOpenPatternBuilder("sub_series")}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
                >
                  <Wand2 className="w-3 h-3" />
                  קבע תבנית לסט
                </button>
              </div>
            ) : undefined
          }
          field="sub_series"
          value={subSeries}
          onChange={onSubSeriesChange}
          placeholder="למשל: אורח חיים / מסכת שבת"
          inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
        />
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="loc-volume" className="block text-xs font-medium">כרך / חלק / פורמט סימון</label>
            {hasSetName && (
              <button
                type="button"
                onClick={() => onOpenPatternBuilder("volume")}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--otzar-accent)] hover:underline cursor-pointer"
              >
                <Wand2 className="w-3 h-3" />
                קבע תבנית לסט
              </button>
            )}
          </div>
          <input
            id="loc-volume"
            type="text"
            value={volume}
            onChange={(e) => onVolumeChange(e.target.value)}
            placeholder="למשל: חלק א׳ / ** / III / •"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>
        <div>
          <label htmlFor="loc-set-global-number" className="block text-xs font-medium mb-1">מספר כרך כללי בסדרה (אופציונלי)</label>
          <input
            id="loc-set-global-number"
            type="text"
            value={setGlobalNumber}
            onChange={(e) => onSetGlobalNumberChange(e.target.value)}
            onBlur={() => {
              if (!setGlobalNumber.trim()) {
                onSetGlobalNumberChange("");
                return;
              }
              const parsed = parseGlobalNumberRangeInput(setGlobalNumber);
              if (parsed) onSetGlobalNumberChange(formatHebrewGlobalRange(parsed.start, parsed.end));
            }}
            placeholder="למשל: ג׳, 3 או ד׳–ה׳"
            className={`w-full px-3 py-2 rounded-lg border bg-[var(--otzar-bg)] ${
              setGlobalNumber.trim() && !parseGlobalNumberRangeInput(setGlobalNumber)
                ? "border-red-500"
                : "border-[var(--otzar-border-muted)]"
            }`}
          />
          {setGlobalNumber.trim() && !parseGlobalNumberRangeInput(setGlobalNumber) && (
            <p className="text-[11px] text-red-600 mt-1">הזן מספר (ג׳) או טווח רציף (ד׳–ה׳)</p>
          )}
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="loc-coverage-range" className="block text-xs font-medium">טווח סימנים / דפים / פרקים (אופציונלי)</label>
            {renderSyncBox("coverage_range")}
          </div>
          <input
            id="loc-coverage-range"
            type="text"
            value={coverageRange}
            onChange={(e) => onCoverageRangeChange(e.target.value)}
            placeholder="למשל: סימנים א-קכז / דפים ב-מה / פרקים א-י"
            className={`w-full px-3 py-2 rounded-lg border bg-[var(--otzar-bg)] ${
              coverageTypoWarnings.length > 0
                ? "border-orange-400 dark:border-orange-600"
                : "border-[var(--otzar-border-muted)]"
            }`}
          />
          {coverageTypoWarnings.length > 0 && (
            <div className="mt-2 space-y-1.5">
              {coverageTypoWarnings.map((w) => (
                <div
                  key={w.key}
                  className="p-2.5 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-950 dark:text-orange-200 text-xs space-y-1.5"
                >
                  <div className="flex items-start gap-1.5 font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5 text-orange-600 shrink-0 mt-0.5" />
                    <span>{w.message}</span>
                  </div>
                  {w.siblingHint && (
                    <div className="text-[11px] text-orange-800 dark:text-orange-300">
                      להשוואה: {w.siblingHint}
                    </div>
                  )}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onIgnoreCoverageAnomaly(w.key)}
                      className="px-2 py-0.5 rounded border border-orange-300 dark:border-orange-700 bg-white dark:bg-black/30 text-[11px] font-semibold hover:bg-orange-100/70 cursor-pointer"
                    >
                      התעלם קבוע מאזהרה זו
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <AuthorsArrayInput
          label="מחבר / מפרש"
          labelAction={renderSyncBox("author")}
          values={authors}
          onChange={onAuthorsChange}
          inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
        />
        <CategoriesArrayInput
          label="קטגוריה"
          labelAction={renderSyncBox("category")}
          values={categories}
          onChange={onCategoriesChange}
          inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
        />
        <AutocompleteInput
          label="הוצאה / מכון"
          labelAction={renderSyncBox("publisher")}
          field="publisher"
          value={publisher}
          onChange={onPublisherChange}
          inputClassName="!bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
        />
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="loc-edition" className="block text-xs font-medium">מהדורה (אופציונלי)</label>
            {renderSyncBox("edition")}
          </div>
          <input
            id="loc-edition"
            type="text"
            value={edition}
            onChange={(e) => onEditionChange(e.target.value)}
            placeholder="למשל: מהדורה מתוקנת"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="loc-pub-year" className="block text-xs font-medium">שנת הוצאה (אופציונלי)</label>
            {renderSyncBox("pub_year")}
          </div>
          <input
            id="loc-pub-year"
            type="text"
            value={pubYear}
            onChange={(e) => onPubYearChange(e.target.value)}
            placeholder="למשל: תשפ״ד / 2024"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>

        {/* Shelving dimensions */}
        <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="loc-format-size" className="block text-xs font-medium">גודל / פורמט (למידוף)</label>
              {renderSyncBox("format_size")}
            </div>
            <input
              id="loc-format-size"
              list="otzar-format-sizes-modal"
              value={formatSize}
              onChange={(e) => onFormatSizeChange(e.target.value)}
              placeholder="רגיל / גדול / כיס"
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
            />
            <datalist id="otzar-format-sizes-modal">
              {FORMAT_SIZE_OPTIONS.map((opt) => (
                <option key={opt} value={opt} />
              ))}
            </datalist>
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="loc-thickness-mm" className="block text-xs font-medium">עובי שדרה (מ״מ)</label>
              {renderSyncBox("thickness_mm")}
            </div>
            <input
              id="loc-thickness-mm"
              type="number"
              min={1}
              max={300}
              step="0.5"
              value={thicknessMm}
              onChange={(e) => onThicknessMmChange(e.target.value)}
              placeholder="למשל: 32"
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
            />
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="loc-pages-count" className="block text-xs font-medium">מספר עמודים (אופציונלי)</label>
              {renderSyncBox("pages_count")}
            </div>
            <input
              id="loc-pages-count"
              type="number"
              min={1}
              max={10000}
              value={pagesCount}
              onChange={(e) => onPagesCountChange(e.target.value)}
              placeholder="למשל: 420"
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
            />
          </div>
        </div>

        <div className="md:col-span-2">
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="loc-tags" className="block text-xs font-medium">תגיות חיפוש וכינויים (מופרדות בפסיקים · מסונכרנות במיזוג בלבד)</label>
            {renderSyncBox("tags")}
          </div>
          <input
            id="loc-tags"
            type="text"
            value={tagsText}
            onChange={(e) => onTagsTextChange(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="loc-cabinet-id" className="block text-xs font-medium">ארון במפה ומיקום מדף</label>
            {renderSyncBox("location")}
          </div>
          <SearchableSelect
            id="loc-cabinet-id"
            ariaLabel="ארון במפה ומיקום מדף"
            value={String(cabinetId || "")}
            onChange={(val) => {
              onCabinetIdChange(val);
              onShelfNumberChange(1);
            }}
            allLabel="לא שויך לארון"
            allValue=""
            options={cabinets.map((c) => ({
              value: String(c.id),
              label: c.main_subject ? `ארון ${c.code} (${c.main_subject})` : `ארון ${c.code}`,
              keywords: `${c.code} ${c.main_subject || ""}`,
            }))}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-medium mb-1">מדף (1–{totalShelves})</label>
            <input
              type="number"
              min={1}
              max={totalShelves}
              value={shelfNumber}
              onChange={(e) => onShelfNumberChange(Math.max(1, Number(e.target.value) || 1))}
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
            />
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="loc-status" className="block text-xs font-medium">סטטוס</label>
              {renderSyncBox("status")}
            </div>
            <select
              id="loc-status"
              value={status}
              onChange={(e) => onStatusChange(e.target.value as BookRow["status"])}
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
            >
              <option value="available">זמין על המדף</option>
              <option value="borrowed">מושאל</option>
              <option value="reference_only">לעיון בלבד</option>
              <option value="lost">אבוד / חסר</option>
            </select>
          </div>
        </div>
        <div className="md:col-span-2">
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="loc-notes" className="block text-xs font-medium">הערות</label>
            {renderSyncBox("notes")}
          </div>
          <input
            id="loc-notes"
            type="text"
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>
        {cabinetId && (
          <div className="md:col-span-2">
            <MeasuredShelfWarningBanner
              cabinetId={cabinetId}
              shelfNumber={shelfNumber}
              cabinetShelves={cabinetShelves}
              books={books}
              unchangedLocation={
                !isCloneMode &&
                String(book.cabinet_id ?? "") === String(cabinetId || "") &&
                Number(book.shelf_number ?? 1) === Number(shelfNumber || 1)
              }
              onMarkedFull={onRefreshCabinetShelves}
            />
          </div>
        )}
      </div>

      {hasSetName && (
        <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-xs flex flex-wrap items-center justify-between gap-2">
          <span className="text-[var(--otzar-text-muted)]">
            סימוני &quot;לכל הסט&quot; נשמרים אוטומטית בין עריכות.
            {Object.values(syncFields).some(Boolean) && setSyncCount ? (
              <span className="text-amber-800 dark:text-amber-300 font-semibold mr-1.5">
                פעיל לעדכון {setSyncCount.booksCount} ספרים + {setSyncCount.queueCount} בתור
              </span>
            ) : null}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSelectStandardSyncFields}
              className="text-[11px] font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer"
            >
              סמן פרטי מהדורה ומיקום
            </button>
            {Object.values(syncFields).some(Boolean) && (
              <button
                type="button"
                onClick={onClearSyncFields}
                className="text-[11px] text-[var(--otzar-text-muted)] hover:underline cursor-pointer"
              >
                נקה סימונים
              </button>
            )}
          </div>
        </div>
      )}

      <div className="pt-3 border-t border-[var(--otzar-border-muted)] flex flex-wrap items-center justify-between gap-3">
        {isCloneMode ? (
          <span className="text-xs text-[var(--otzar-text-muted)]">שמירת השכפול תוסיף ספר חדש לתור הדפסת המדבקות.</span>
        ) : confirmDelete ? (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-red-700 font-semibold">
              הספר יועבר לסל המחזור ל-30 יום (וניתן לשחזרו בכל עת). להמשיך?
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={onDelete}
              className="px-3 py-1.5 rounded-md bg-red-600 text-white font-semibold cursor-pointer"
            >
              כן, העבר לסל מחזור
            </button>
            <button type="button" onClick={() => onConfirmDeleteChange(false)} className="px-2.5 py-1.5 cursor-pointer">
              ביטול
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onConfirmDeleteChange(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-red-600 hover:bg-red-50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            מחק ספר מהמאגר (סל מחזור)
          </button>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg text-sm border border-[var(--otzar-border-muted)] cursor-pointer"
          >
            ביטול
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? "שומר..." : isCloneMode ? "שמור שכפול כספר חדש" : "שמור שינויים"}
          </button>
        </div>
      </div>
    </form>
  );
};
