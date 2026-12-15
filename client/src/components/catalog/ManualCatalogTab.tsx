import React from "react";
import { Barcode, CheckCircle2, Layers, Save, Sparkles } from "lucide-react";
import { FORMAT_SIZE_OPTIONS, type BookRow, type CabinetRow, type UnifiedShelfRow } from "../../types.ts";
import { AutocompleteInput } from "../AutocompleteInput.tsx";
import { MeasuredShelfWarningBanner } from "../MeasuredShelfWarningBanner.tsx";
import { AuthorsArrayInput } from "../AuthorsArrayInput.tsx";
import { TitlesArrayInput } from "../TitlesArrayInput.tsx";
import { CategoriesArrayInput } from "../CategoriesArrayInput.tsx";
import { SearchableSelect } from "../SearchableSelect.tsx";
import { formatHebrewGlobalRange, parseGlobalNumberRangeInput } from "../../lib/torahUtils.ts";

interface ManualCatalogTabProps {
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  books?: BookRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  selectedManualCab?: CabinetRow;
  previewStart: string;
  previewEnd: string;
  manualNotice: string | null;
  manualError: string | null;
  titles: string[];
  setTitles: React.Dispatch<React.SetStateAction<string[]>>;
  title: string;
  setTitle: React.Dispatch<React.SetStateAction<string>>;
  setName: string;
  setSetName: React.Dispatch<React.SetStateAction<string>>;
  manualExistingSet: any | null;
  includeLocationInManualPull: boolean;
  setIncludeLocationInManualPull: React.Dispatch<React.SetStateAction<boolean>>;
  onPullSetDetailsInManual: (d: any) => void;
  authors: string[];
  setAuthors: React.Dispatch<React.SetStateAction<string[]>>;
  subSeries: string;
  setSubSeries: React.Dispatch<React.SetStateAction<string>>;
  volume: string;
  setVolume: React.Dispatch<React.SetStateAction<string>>;
  nextVolSuggestion: string;
  setNextVolSuggestion: React.Dispatch<React.SetStateAction<string>>;
  setGlobalNumber: string;
  setSetGlobalNumber: React.Dispatch<React.SetStateAction<string>>;
  coverageRange: string;
  setCoverageRange: React.Dispatch<React.SetStateAction<string>>;
  categories: string[];
  setCategories: React.Dispatch<React.SetStateAction<string[]>>;
  setCategory: React.Dispatch<React.SetStateAction<string>>;
  publisher: string;
  setPublisher: React.Dispatch<React.SetStateAction<string>>;
  edition: string;
  setEdition: React.Dispatch<React.SetStateAction<string>>;
  pubYear: string;
  setPubYear: React.Dispatch<React.SetStateAction<string>>;
  tagsText: string;
  setTagsText: React.Dispatch<React.SetStateAction<string>>;
  formatSize: string;
  setFormatSize: React.Dispatch<React.SetStateAction<string>>;
  thicknessMm: string;
  setThicknessMm: React.Dispatch<React.SetStateAction<string>>;
  pagesCount: string;
  setPagesCount: React.Dispatch<React.SetStateAction<string>>;
  cabinetId: string;
  setCabinetId: React.Dispatch<React.SetStateAction<string>>;
  shelfNumber: number;
  setShelfNumber: React.Dispatch<React.SetStateAction<number>>;
  status: "available" | "reference_only";
  setStatus: React.Dispatch<React.SetStateAction<"available" | "reference_only">>;
  copiesCount: number;
  setCopiesCount: React.Dispatch<React.SetStateAction<number>>;
  notes: string;
  setNotes: React.Dispatch<React.SetStateAction<string>>;
  savingManual: boolean;
  onSaveManual: (keepForNextVolume: boolean) => Promise<void>;
  volumeRef: React.RefObject<HTMLInputElement | null>;
}

export const ManualCatalogTab: React.FC<ManualCatalogTabProps> = ({
  cabinets,
  cabinetShelves,
  books,
  onRefreshCabinetShelves,
  selectedManualCab,
  previewStart,
  previewEnd,
  manualNotice,
  manualError,
  titles,
  setTitles,
  title,
  setTitle,
  setName,
  setSetName,
  manualExistingSet,
  includeLocationInManualPull,
  setIncludeLocationInManualPull,
  onPullSetDetailsInManual,
  authors,
  setAuthors,
  subSeries,
  setSubSeries,
  volume,
  setVolume,
  nextVolSuggestion,
  setNextVolSuggestion,
  setGlobalNumber,
  setSetGlobalNumber,
  coverageRange,
  setCoverageRange,
  categories,
  setCategories,
  setCategory,
  publisher,
  setPublisher,
  edition,
  setEdition,
  pubYear,
  setPubYear,
  tagsText,
  setTagsText,
  formatSize,
  setFormatSize,
  thicknessMm,
  setThicknessMm,
  pagesCount,
  setPagesCount,
  cabinetId,
  setCabinetId,
  shelfNumber,
  setShelfNumber,
  status,
  setStatus,
  copiesCount,
  setCopiesCount,
  notes,
  setNotes,
  savingManual,
  onSaveManual,
  volumeRef,
}) => {
  return (
    <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-5 space-y-4">
      {manualNotice && (
        <div className="flex items-center gap-2 p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-sm font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{manualNotice}</span>
        </div>
      )}
      {manualError && (
        <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm">{manualError}</div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 text-sm">
        <div className="md:col-span-4">
          <TitlesArrayInput
            label="שם הספר *"
            values={titles}
            onChange={(next) => {
              setTitles(next);
              setTitle(next[0] || "");
            }}
            volumeValue={volume}
            subSeriesValue={subSeries}
            setNameValue={setName}
            placeholder="למשל: קצות החושן"
            required
          />
        </div>

        <div className="md:col-span-3 space-y-1.5">
          <AutocompleteInput
            label="שם הסט / סדרה (אופציונלי)"
            field="set_name"
            value={setName}
            onChange={setSetName}
            placeholder="למשל: ש״ס וילנא / משנה ברורה"
          />
          {setName.trim() && manualExistingSet && (
            <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                נמצא סט קיים ({manualExistingSet.count} כרכים)
              </span>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeLocationInManualPull}
                    onChange={(e) => setIncludeLocationInManualPull(e.target.checked)}
                    className="rounded accent-emerald-600"
                  />
                  <span>כלול מיקום</span>
                </label>
                <button
                  type="button"
                  onClick={() => onPullSetDetailsInManual(manualExistingSet)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer text-xs transition-colors shadow-sm"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>משוך פרטי סט</span>
                </button>
              </div>
            </div>
          )}
          {setName.trim() && !manualExistingSet && (
            <div className="text-[11px] text-[var(--otzar-text-muted)] italic">
              סט חדש (טרם נוספו כרכים בשם זה)
            </div>
          )}
        </div>

        <div className="md:col-span-3">
          <AuthorsArrayInput
            label="מחבר / מפרש"
            values={authors}
            onChange={setAuthors}
            placeholder="למשל: רבי אריה לייב הלר"
          />
        </div>

        <div className="md:col-span-3">
          <AutocompleteInput
            label="תת-סדרה / מסכת / חלק ראשי בסט"
            field="sub_series"
            value={subSeries}
            onChange={setSubSeries}
            placeholder="למשל: אורח חיים / מסכת שבת"
          />
        </div>

        <div className="md:col-span-2">
          <label htmlFor="cat-manual-volume" className="block text-xs font-medium mb-1">כרך / פורמט סימון</label>
          <input
            id="cat-manual-volume"
            ref={volumeRef}
            type="text"
            value={volume}
            onChange={(e) => {
              setVolume(e.target.value);
              if (nextVolSuggestion) setNextVolSuggestion("");
            }}
            placeholder="למשל: חלק א׳ / ** / •"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>

        <div className="md:col-span-2">
          <label htmlFor="cat-manual-set-global-number" className="block text-xs font-medium mb-1">מספר כרך כללי בסט</label>
          <input
            id="cat-manual-set-global-number"
            type="text"
            value={setGlobalNumber}
            onChange={(e) => setSetGlobalNumber(e.target.value)}
            onBlur={() => {
              if (!setGlobalNumber.trim()) {
                setSetGlobalNumber("");
                return;
              }
              const parsed = parseGlobalNumberRangeInput(setGlobalNumber);
              if (parsed) setSetGlobalNumber(formatHebrewGlobalRange(parsed.start, parsed.end));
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

        <div className="md:col-span-5">
          <label htmlFor="cat-manual-coverage" className="block text-xs font-medium mb-1">טווח סימנים / דפים / פרקים</label>
          <input
            id="cat-manual-coverage"
            type="text"
            value={coverageRange}
            onChange={(e) => setCoverageRange(e.target.value)}
            placeholder="למשל: סימנים א-קכז / דפים ב-מה"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
          {nextVolSuggestion && (
            <button
              type="button"
              onClick={() => {
                setVolume(nextVolSuggestion);
                setNextVolSuggestion("");
                setTimeout(() => volumeRef.current?.focus(), 20);
              }}
              className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-300/70 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              הצעה לכרך הבא: {nextVolSuggestion}
            </button>
          )}
        </div>

        <div className="md:col-span-3">
          <CategoriesArrayInput
            label="קטגוריה"
            values={categories}
            onChange={(next) => {
              setCategories(next);
              setCategory(next[0] || "");
            }}
            placeholder="הלכה / ש״ס בבלי..."
          />
        </div>

        <div className="md:col-span-3">
          <AutocompleteInput
            label="הוצאה / מכון"
            field="publisher"
            value={publisher}
            onChange={setPublisher}
            placeholder="מכון ירושלים / פלדהיים..."
          />
        </div>

        <div className="md:col-span-3">
          <label htmlFor="cat-manual-edition" className="block text-xs font-medium mb-1">מהדורה (אופציונלי)</label>
          <input
            id="cat-manual-edition"
            type="text"
            value={edition}
            onChange={(e) => setEdition(e.target.value)}
            placeholder="למשל: מהדורה מתוקנת / מורחבת"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>

        <div className="md:col-span-3">
          <label htmlFor="cat-manual-pub-year" className="block text-xs font-medium mb-1">שנת הוצאה (אופציונלי)</label>
          <input
            id="cat-manual-pub-year"
            type="text"
            value={pubYear}
            onChange={(e) => setPubYear(e.target.value)}
            placeholder="למשל: תשפ״ד / 2024"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>

        <div className="md:col-span-6">
          <label htmlFor="cat-manual-tags" className="block text-xs font-medium mb-1">תגיות חיפוש וכינויים (מופרדות בפסיק)</label>
          <input
            id="cat-manual-tags"
            type="text"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="למשל: חושן משפט, קצוה״ח, ממון, פוסקים"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>

        <div className="md:col-span-4">
          <label htmlFor="cat-manual-format-size" className="block text-xs font-medium mb-1">גודל / פורמט (אופציונלי — למידוף)</label>
          <input
            id="cat-manual-format-size"
            list="otzar-format-sizes-cat"
            value={formatSize}
            onChange={(e) => setFormatSize(e.target.value)}
            placeholder="רגיל / גדול (פוליו) / כיס"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
          <datalist id="otzar-format-sizes-cat">
            {FORMAT_SIZE_OPTIONS.map((opt) => (
              <option key={opt} value={opt} />
            ))}
          </datalist>
        </div>

        <div className="md:col-span-4">
          <label htmlFor="cat-manual-thickness-mm" className="block text-xs font-medium mb-1">עובי שדרה במ״מ (אופציונלי)</label>
          <input
            id="cat-manual-thickness-mm"
            type="number"
            min={1}
            max={300}
            step="0.5"
            value={thicknessMm}
            onChange={(e) => setThicknessMm(e.target.value)}
            placeholder="למשל: 35"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </div>

        <div className="md:col-span-4">
          <label htmlFor="cat-manual-pages-count" className="block text-xs font-medium mb-1">מספר עמודים (אופציונלי)</label>
          <input
            id="cat-manual-pages-count"
            type="number"
            min={1}
            max={10000}
            value={pagesCount}
            onChange={(e) => setPagesCount(e.target.value)}
            placeholder="למשל: 420"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </div>

        <div className="md:col-span-3">
          <label htmlFor="cat-manual-cabinet-id" className="block text-xs font-medium mb-1">ארון במפה</label>
          <SearchableSelect
            id="cat-manual-cabinet-id"
            ariaLabel="ארון במפה"
            value={String(cabinetId || "")}
            onChange={(val) => {
              setCabinetId(val);
              setShelfNumber(1);
            }}
            options={cabinets.map((c) => ({
              value: String(c.id),
              label: c.main_subject ? `ארון ${c.code} (${c.main_subject})` : `ארון ${c.code}`,
              keywords: `${c.code} ${c.main_subject || ""}`,
            }))}
          />
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-medium mb-1">
            מדף (1–{selectedManualCab?.shelves_count || 6})
          </label>
          <input
            type="number"
            min={1}
            max={selectedManualCab?.shelves_count || 20}
            value={shelfNumber}
            onChange={(e) => setShelfNumber(Math.max(1, Number(e.target.value) || 1))}
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </div>

        <div className="md:col-span-2">
          <label htmlFor="cat-manual-status" className="block text-xs font-medium mb-1">סטטוס השאלה</label>
          <select
            id="cat-manual-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as "available" | "reference_only")}
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          >
            <option value="available">זמין להשאלה</option>
            <option value="reference_only">לעיון בלבד</option>
          </select>
        </div>

        <div className="md:col-span-3">
          <label htmlFor="cat-manual-copies" className="block text-xs font-medium mb-1">כמות עותקים זהים</label>
          <div className="flex items-center gap-2">
            <input
              id="cat-manual-copies"
              type="number"
              min={1}
              max={100}
              value={copiesCount}
              onChange={(e) => setCopiesCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
              className="w-24 px-3 py-2 rounded-lg border-2 border-[var(--otzar-border)] bg-[var(--otzar-surface)] font-bold tabular-nums text-center"
            />
            <span className="text-xs text-[var(--otzar-text-muted)] font-mono tabular-nums">
              {copiesCount > 1 ? `${previewStart}–${previewEnd}` : previewStart}
            </span>
          </div>
        </div>

        <div className="md:col-span-2">
          <label htmlFor="cat-manual-notes" className="block text-xs font-medium mb-1">הערות</label>
          <input
            id="cat-manual-notes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
        </div>

        {cabinetId && (
          <div className="md:col-span-12">
            <MeasuredShelfWarningBanner
              cabinetId={cabinetId}
              shelfNumber={shelfNumber}
              cabinetShelves={cabinetShelves}
              books={books}
              onMarkedFull={onRefreshCabinetShelves}
            />
          </div>
        )}
      </div>

      <div className="pt-3 border-t border-[var(--otzar-border-muted)] flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[var(--otzar-text-muted)] flex items-center gap-1.5">
          <Barcode className="w-4 h-4 text-[var(--otzar-accent)]" />
          <span>כל העותקים יקבלו ברקוד עוקב ויתווספו אוטומטית לתור הדפסת המדבקות.</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={savingManual || !title.trim()}
            onClick={() => onSaveManual(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-40"
          >
            <Layers className="w-4 h-4" />
            שמור והמשך לכרך/עותק הבא
          </button>
          <button
            type="button"
            disabled={savingManual || !title.trim()}
            onClick={() => onSaveManual(false)}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-40"
          >
            <Save className="w-4 h-4" />
            {savingManual ? "שומר..." : "שמור והוסף לתור מדבקות"}
          </button>
        </div>
      </div>
    </div>
  );
};

