import React, { useState } from "react";
import { X } from "lucide-react";
import type { BookRow, CabinetRow, UnifiedShelfRow } from "../../types.ts";
import { MeasuredShelfWarningBanner } from "../MeasuredShelfWarningBanner.tsx";
import { FORMAT_SIZE_OPTIONS } from "../../types.ts";
import { AutocompleteInput } from "../AutocompleteInput.tsx";
import { AuthorsArrayInput } from "../AuthorsArrayInput.tsx";
import { CategoriesArrayInput } from "../CategoriesArrayInput.tsx";
import {
  resolveBookAuthors,
  normalizeAuthorsList,
  joinAuthorsDisplay,
  resolveBookCategories,
  normalizeCategoriesList,
  joinCategoriesDisplay,
  formatHebrewGlobalRange,
  parseGlobalNumberRangeInput,
} from "../../lib/torahUtils.ts";

interface BulkEditModalProps {
  selectedCount: number;
  firstSelectedBook?: BookRow;
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  books?: BookRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  applyingBulk: boolean;
  onSubmitFields: (fields: Record<string, any>, tagsMode: "merge" | "replace") => Promise<void>;
  onClose: () => void;
}

export const BulkEditModal: React.FC<BulkEditModalProps> = ({
  selectedCount,
  firstSelectedBook,
  cabinets,
  cabinetShelves,
  books,
  onRefreshCabinetShelves,
  applyingBulk,
  onSubmitFields,
  onClose,
}) => {
  const [bulkEnabled, setBulkEnabled] = useState<Record<string, boolean>>({});
  const [bulkTitle, setBulkTitle] = useState("");
  const [bulkSetName, setBulkSetName] = useState(() => firstSelectedBook?.set_name || "");
  const [bulkSubSeries, setBulkSubSeries] = useState(() => firstSelectedBook?.sub_series || "");
  const [bulkSetGlobalNum, setBulkSetGlobalNum] = useState("");
  const [bulkFormError, setBulkFormError] = useState<string | null>(null);
  const [bulkVolume, setBulkVolume] = useState("");
  const [bulkCoverage, setBulkCoverage] = useState("");
  const [bulkAuthors, setBulkAuthors] = useState<string[]>(() => {
    const init = firstSelectedBook ? resolveBookAuthors(firstSelectedBook) : [];
    return init.length > 0 ? init : [""];
  });
  const [bulkPublisher, setBulkPublisher] = useState(() => firstSelectedBook?.publisher || "");
  const [bulkPubYear, setBulkPubYear] = useState(() => firstSelectedBook?.pub_year || "");
  const [bulkEdition, setBulkEdition] = useState(() => firstSelectedBook?.edition || "");
  const [bulkCategories, setBulkCategories] = useState<string[]>(() => {
    const init = firstSelectedBook ? resolveBookCategories(firstSelectedBook) : [];
    return init.length > 0 ? init : [""];
  });
  const [bulkFormatSize, setBulkFormatSize] = useState(() => firstSelectedBook?.format_size || "");
  const [bulkThicknessMm, setBulkThicknessMm] = useState("");
  const [bulkPagesCount, setBulkPagesCount] = useState("");
  const [bulkStatus, setBulkStatus] = useState<"available" | "reference_only" | "lost">("available");
  const [bulkCabinetId, setBulkCabinetId] = useState(() =>
    firstSelectedBook?.cabinet_id
      ? String(firstSelectedBook.cabinet_id)
      : cabinets[0]
      ? String(cabinets[0].id)
      : ""
  );
  const [bulkShelfNumber, setBulkShelfNumber] = useState<number>(() => firstSelectedBook?.shelf_number ?? 1);
  const [bulkTags, setBulkTags] = useState("");
  const [bulkTagsMode, setBulkTagsMode] = useState<"merge" | "replace">("merge");
  const [bulkNotes, setBulkNotes] = useState("");
  const [bulkAiCsvAction, setBulkAiCsvAction] = useState<"mark" | "pending" | "clear">("mark");

  const bulkCabinet = cabinets.find((c) => String(c.id) === bulkCabinetId) || null;
  const bulkShelfMax = bulkCabinet?.shelves_count || 15;
  const enabledBulkFieldCount = Object.values(bulkEnabled).filter(Boolean).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedCount === 0 || enabledBulkFieldCount === 0) return;

    const fields: Record<string, any> = {};
    if (bulkEnabled.title && bulkTitle.trim()) fields.title = bulkTitle.trim();
    if (bulkEnabled.set_name) fields.set_name = bulkSetName.trim();
    if (bulkEnabled.sub_series) fields.sub_series = bulkSubSeries.trim();
    setBulkFormError(null);
    if (bulkEnabled.set_global_number) {
      if (!bulkSetGlobalNum.trim()) {
        fields.set_global_number = null;
        fields.set_global_end = null;
      } else {
        const parsedRange = parseGlobalNumberRangeInput(bulkSetGlobalNum);
        if (!parsedRange) {
          setBulkFormError("טווח מספר כללי אינו תקין (למשל: ג׳ או ד׳–ה׳)");
          return;
        }
        fields.set_global_number = parsedRange.start;
        fields.set_global_end = parsedRange.end;
      }
    }
    if (bulkEnabled.volume) fields.volume = bulkVolume.trim();
    if (bulkEnabled.coverage_range) fields.coverage_range = bulkCoverage.trim();
    if (bulkEnabled.author) {
      fields.authors = normalizeAuthorsList(bulkAuthors);
      fields.author = joinAuthorsDisplay(bulkAuthors);
    }
    if (bulkEnabled.publisher) fields.publisher = bulkPublisher.trim();
    if (bulkEnabled.pub_year) fields.pub_year = bulkPubYear.trim();
    if (bulkEnabled.edition) fields.edition = bulkEdition.trim();
    if (bulkEnabled.category) {
      fields.categories = normalizeCategoriesList(bulkCategories);
      fields.category = joinCategoriesDisplay(bulkCategories);
    }
    if (bulkEnabled.format_size) fields.format_size = bulkFormatSize.trim();
    if (bulkEnabled.thickness_mm) {
      fields.thickness_mm = bulkThicknessMm.trim() ? Number(bulkThicknessMm) : null;
    }
    if (bulkEnabled.pages_count) {
      fields.pages_count = bulkPagesCount.trim() ? Number(bulkPagesCount) : null;
    }
    if (bulkEnabled.status) fields.status = bulkStatus;
    if (bulkEnabled.location) {
      fields.cabinet_id = bulkCabinetId ? Number(bulkCabinetId) : null;
      fields.shelf_number = bulkCabinetId ? bulkShelfNumber : null;
    }
    if (bulkEnabled.tags) {
      fields.tags = bulkTags
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
    }
    if (bulkEnabled.notes) fields.notes = bulkNotes.trim();
    if (bulkEnabled.ai_csv_checked_at) {
      fields.ai_csv_status =
        bulkAiCsvAction === "mark" ? "checked" : bulkAiCsvAction === "pending" ? "pending" : "unchecked";
      fields.ai_csv_checked_at = bulkAiCsvAction === "mark" ? "now" : null;
    }

    await onSubmitFields(fields, bulkTagsMode);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        aria-label="סגור"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-transparent"
      />
      <div className="relative z-10 w-full max-w-3xl max-h-[90vh] rounded-2xl bg-[var(--otzar-bg)] border border-[var(--otzar-border)] shadow-2xl overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">
              עריכה קבוצתית סלקטיבית ({selectedCount} ספרים נבחרים)
            </h2>
            <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
              סמן אך ורק את השדות שברצונך לשנות — כל שאר הערכים הייחודיים בספרים הנבחרים לא יידרסו.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4 text-xs">
          {bulkFormError && (
            <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/40 text-red-700 dark:text-red-300 text-xs font-medium">
              {bulkFormError}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* title */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.title ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.title)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, title: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>שם הספר</span>
              </label>
              <input
                type="text"
                disabled={!bulkEnabled.title}
                value={bulkTitle}
                onChange={(e) => setBulkTitle(e.target.value)}
                placeholder="הקלד כותר חדש..."
                className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
              />
            </div>

            {/* set_name */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.set_name ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.set_name)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, set_name: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>שם הסט / סדרה</span>
              </label>
              <AutocompleteInput
                field="set_name"
                value={bulkSetName}
                onChange={setBulkSetName}
                placeholder="שם סט (ריק ינתק מסט)"
                inputClassName="!py-1.5 !text-xs !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
              />
            </div>

            {/* sub_series */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.sub_series ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.sub_series)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, sub_series: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>תת-סדרה / מסכת</span>
              </label>
              <input
                type="text"
                disabled={!bulkEnabled.sub_series}
                value={bulkSubSeries}
                onChange={(e) => setBulkSubSeries(e.target.value)}
                placeholder="למשל: מסכת שבת / אורח חיים"
                className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
              />
            </div>

            {/* volume & set_global_number */}
            <div className="grid grid-cols-2 gap-2">
              <div className={`p-2.5 rounded-lg border ${bulkEnabled.volume ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
                <label className="flex items-center gap-1.5 font-semibold mb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(bulkEnabled.volume)}
                    onChange={(e) => setBulkEnabled((p) => ({ ...p, volume: e.target.checked }))}
                    className="rounded accent-[var(--otzar-accent)]"
                  />
                  <span>כרך / חלק</span>
                </label>
                <input
                  type="text"
                  disabled={!bulkEnabled.volume}
                  value={bulkVolume}
                  onChange={(e) => setBulkVolume(e.target.value)}
                  placeholder="כרך א׳ / ריק"
                  className="w-full px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
                />
              </div>
              <div className={`p-2.5 rounded-lg border ${bulkEnabled.set_global_number ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
                <label className="flex items-center gap-1.5 font-semibold mb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(bulkEnabled.set_global_number)}
                    onChange={(e) => setBulkEnabled((p) => ({ ...p, set_global_number: e.target.checked }))}
                    className="rounded accent-[var(--otzar-accent)]"
                  />
                  <span>מספר כללי</span>
                </label>
                <input
                  type="text"
                  disabled={!bulkEnabled.set_global_number}
                  value={bulkSetGlobalNum}
                  onChange={(e) => {
                    setBulkSetGlobalNum(e.target.value);
                    if (bulkFormError) setBulkFormError(null);
                  }}
                  onBlur={() => {
                    if (!bulkSetGlobalNum.trim()) return;
                    const parsed = parseGlobalNumberRangeInput(bulkSetGlobalNum);
                    if (parsed) setBulkSetGlobalNum(formatHebrewGlobalRange(parsed.start, parsed.end));
                  }}
                  placeholder="ג׳, 3 או ד׳–ה׳"
                  className={`w-full px-2 py-1.5 rounded border bg-[var(--otzar-bg)] disabled:opacity-50 ${
                    bulkEnabled.set_global_number && bulkSetGlobalNum.trim() && !parseGlobalNumberRangeInput(bulkSetGlobalNum)
                      ? "border-red-500"
                      : "border-[var(--otzar-border-muted)]"
                  }`}
                />
              </div>
            </div>

            {/* author */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.author ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.author)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, author: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>מחבר / מפרש</span>
              </label>
              <AuthorsArrayInput
                label=""
                values={bulkAuthors}
                onChange={setBulkAuthors}
                disabled={!bulkEnabled.author}
                placeholder="שם המחבר..."
                inputClassName="!py-1.5 !text-xs !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
              />
            </div>

            {/* category */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.category ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.category)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, category: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>קטגוריה</span>
              </label>
              <CategoriesArrayInput
                label=""
                values={bulkCategories}
                onChange={setBulkCategories}
                disabled={!bulkEnabled.category}
                placeholder="הלכה / ש״ס בבלי..."
                inputClassName="!py-1.5 !text-xs !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
              />
            </div>

            {/* publisher */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.publisher ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.publisher)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, publisher: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>הוצאה לאור / מכון</span>
              </label>
              <AutocompleteInput
                field="publisher"
                value={bulkPublisher}
                onChange={setBulkPublisher}
                inputClassName="!py-1.5 !text-xs !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
              />
            </div>

            {/* edition & pub_year */}
            <div className="grid grid-cols-2 gap-2">
              <div className={`p-2.5 rounded-lg border ${bulkEnabled.edition ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
                <label className="flex items-center gap-1.5 font-semibold mb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(bulkEnabled.edition)}
                    onChange={(e) => setBulkEnabled((p) => ({ ...p, edition: e.target.checked }))}
                    className="rounded accent-[var(--otzar-accent)]"
                  />
                  <span>מהדורה</span>
                </label>
                <input
                  type="text"
                  disabled={!bulkEnabled.edition}
                  value={bulkEdition}
                  onChange={(e) => setBulkEdition(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
                />
              </div>
              <div className={`p-2.5 rounded-lg border ${bulkEnabled.pub_year ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
                <label className="flex items-center gap-1.5 font-semibold mb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(bulkEnabled.pub_year)}
                    onChange={(e) => setBulkEnabled((p) => ({ ...p, pub_year: e.target.checked }))}
                    className="rounded accent-[var(--otzar-accent)]"
                  />
                  <span>שנת הוצאה</span>
                </label>
                <input
                  type="text"
                  disabled={!bulkEnabled.pub_year}
                  value={bulkPubYear}
                  onChange={(e) => setBulkPubYear(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
                />
              </div>
            </div>

            {/* coverage_range */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.coverage_range ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.coverage_range)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, coverage_range: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>טווח סימנים / דפים</span>
              </label>
              <input
                type="text"
                disabled={!bulkEnabled.coverage_range}
                value={bulkCoverage}
                onChange={(e) => setBulkCoverage(e.target.value)}
                placeholder="למשל: סימנים א׳–ל״ד"
                className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
              />
            </div>

            {/* format_size, thickness_mm, pages_count */}
            <div className="grid grid-cols-3 gap-2">
              <div className={`p-2 rounded-lg border ${bulkEnabled.format_size ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
                <label className="flex items-center gap-1 font-semibold mb-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(bulkEnabled.format_size)}
                    onChange={(e) => setBulkEnabled((p) => ({ ...p, format_size: e.target.checked }))}
                    className="rounded accent-[var(--otzar-accent)]"
                  />
                  <span>פורמט</span>
                </label>
                <input
                  list="otzar-bulk-format-sizes"
                  disabled={!bulkEnabled.format_size}
                  value={bulkFormatSize}
                  onChange={(e) => setBulkFormatSize(e.target.value)}
                  className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
                />
                <datalist id="otzar-bulk-format-sizes">
                  {FORMAT_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt} />
                  ))}
                </datalist>
              </div>
              <div className={`p-2 rounded-lg border ${bulkEnabled.thickness_mm ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
                <label className="flex items-center gap-1 font-semibold mb-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(bulkEnabled.thickness_mm)}
                    onChange={(e) => setBulkEnabled((p) => ({ ...p, thickness_mm: e.target.checked }))}
                    className="rounded accent-[var(--otzar-accent)]"
                  />
                  <span>עובי מ״מ</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={300}
                  step="0.5"
                  disabled={!bulkEnabled.thickness_mm}
                  value={bulkThicknessMm}
                  onChange={(e) => setBulkThicknessMm(e.target.value)}
                  className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums disabled:opacity-50"
                />
              </div>
              <div className={`p-2 rounded-lg border ${bulkEnabled.pages_count ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
                <label className="flex items-center gap-1 font-semibold mb-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(bulkEnabled.pages_count)}
                    onChange={(e) => setBulkEnabled((p) => ({ ...p, pages_count: e.target.checked }))}
                    className="rounded accent-[var(--otzar-accent)]"
                  />
                  <span>עמודים</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  disabled={!bulkEnabled.pages_count}
                  value={bulkPagesCount}
                  onChange={(e) => setBulkPagesCount(e.target.value)}
                  className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums disabled:opacity-50"
                />
              </div>
            </div>

            {/* location */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.location ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.location)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, location: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>ארון ומדף במפה</span>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  disabled={!bulkEnabled.location}
                  value={bulkCabinetId}
                  onChange={(e) => {
                    setBulkCabinetId(e.target.value);
                    setBulkShelfNumber(1);
                  }}
                  className="px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
                >
                  <option value="">לא שויך</option>
                  {cabinets.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      ארון {c.code}
                    </option>
                  ))}
                </select>
                <select
                  disabled={!bulkEnabled.location || !bulkCabinetId}
                  value={bulkShelfNumber}
                  onChange={(e) => setBulkShelfNumber(Number(e.target.value) || 1)}
                  className="px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums disabled:opacity-50"
                >
                  {Array.from({ length: bulkShelfMax }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      מדף {n}
                    </option>
                  ))}
                </select>
              </div>
              {bulkEnabled.location && bulkCabinetId && (
                <MeasuredShelfWarningBanner
                  cabinetId={bulkCabinetId}
                  shelfNumber={bulkShelfNumber}
                  cabinetShelves={cabinetShelves}
                  books={books}
                  compact
                  className="mt-2"
                  onMarkedFull={onRefreshCabinetShelves}
                />
              )}
            </div>

            {/* status */}
            <div className={`p-2.5 rounded-lg border ${bulkEnabled.status ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.status)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, status: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>סטטוס זמינות (ספרים מושאלים מוגנים מדריסה)</span>
              </label>
              <select
                disabled={!bulkEnabled.status}
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value as "available" | "reference_only" | "lost")}
                className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
              >
                <option value="available">זמין על המדף</option>
                <option value="reference_only">לעיון בלבד</option>
                <option value="lost">אבוד / חסר</option>
              </select>
            </div>

            {/* tags */}
            <div className={`md:col-span-2 p-2.5 rounded-lg border ${bulkEnabled.tags ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(bulkEnabled.tags)}
                    onChange={(e) => setBulkEnabled((p) => ({ ...p, tags: e.target.checked }))}
                    className="rounded accent-[var(--otzar-accent)]"
                  />
                  <span>תגיות חיפוש (מופרדות בפסיקים)</span>
                </label>
                {bulkEnabled.tags && (
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="radio"
                        name="bulkTagsMode"
                        checked={bulkTagsMode === "merge"}
                        onChange={() => setBulkTagsMode("merge")}
                        className="accent-[var(--otzar-accent)]"
                      />
                      <span>מזג עם הקיימות</span>
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="radio"
                        name="bulkTagsMode"
                        checked={bulkTagsMode === "replace"}
                        onChange={() => setBulkTagsMode("replace")}
                        className="accent-[var(--otzar-accent)]"
                      />
                      <span>החלף תגיות</span>
                    </label>
                  </div>
                )}
              </div>
              <input
                type="text"
                disabled={!bulkEnabled.tags}
                value={bulkTags}
                onChange={(e) => setBulkTags(e.target.value)}
                placeholder="למשל: ש״ס, מבואר, הלכה..."
                className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
              />
            </div>

            {/* notes */}
            <div className={`md:col-span-2 p-2.5 rounded-lg border ${bulkEnabled.notes ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.notes)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, notes: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>הערות</span>
              </label>
              <input
                type="text"
                disabled={!bulkEnabled.notes}
                value={bulkNotes}
                onChange={(e) => setBulkNotes(e.target.value)}
                placeholder="הערה לכל הנבחרים..."
                className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
              />
            </div>

            {/* ai_csv_checked_at */}
            <div className={`md:col-span-2 p-2.5 rounded-lg border ${bulkEnabled.ai_csv_checked_at ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)]/40" : "border-[var(--otzar-border-muted)] opacity-75"}`}>
              <label className="flex items-center gap-2 font-semibold mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bulkEnabled.ai_csv_checked_at)}
                  onChange={(e) => setBulkEnabled((p) => ({ ...p, ai_csv_checked_at: e.target.checked }))}
                  className="rounded accent-[var(--otzar-accent)]"
                />
                <span>בדיקת AI CSV (עדכון או איפוס סטטוס בדיקה)</span>
              </label>
              <select
                disabled={!bulkEnabled.ai_csv_checked_at}
                value={bulkAiCsvAction}
                onChange={(e) => setBulkAiCsvAction(e.target.value as "mark" | "pending" | "clear")}
                className="w-full px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] disabled:opacity-50"
              >
                <option value="mark">סמן כנבדק עכשיו (חותמת זמן עדכנית)</option>
                <option value="pending">העבר ל"נבדק ולא אושר" (ממתין)</option>
                <option value="clear">אפס ל"טרם נבדק"</option>
              </select>
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--otzar-border-muted)] flex items-center justify-between">
            <span className="text-[var(--otzar-text-muted)] tabular-nums">
              {enabledBulkFieldCount === 0
                ? "סמן לפחות שדה אחד כדי להחיל שינוי"
                : `נבחרו ${enabledBulkFieldCount} שדות לעדכון`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-[var(--otzar-border-muted)] cursor-pointer"
              >
                ביטול
              </button>
              <button
                type="submit"
                disabled={applyingBulk || enabledBulkFieldCount === 0}
                className="px-5 py-2 rounded-lg bg-[var(--otzar-accent)] text-white font-bold hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
              >
                {applyingBulk
                  ? "מעדכן..."
                  : `החל ${enabledBulkFieldCount} שדות על ${selectedCount} ספרים`}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};