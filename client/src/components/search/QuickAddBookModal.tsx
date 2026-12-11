import React, { useState } from "react";
import type { BookRow, CabinetRow, UnifiedShelfRow } from "../../types.ts";
import { AuthorsArrayInput } from "../AuthorsArrayInput.tsx";
import { SearchableSelect } from "../SearchableSelect.tsx";
import { MeasuredShelfWarningBanner } from "../MeasuredShelfWarningBanner.tsx";
import { normalizeAuthorsList, joinAuthorsDisplay } from "../../lib/torahUtils.ts";

interface QuickAddBookModalProps {
  isOpen: boolean;
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  books?: BookRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  onSavedNotice: (notice: string) => void;
  onError: (err: string | null) => void;
  onReload: () => Promise<void>;
}

export const QuickAddBookModal: React.FC<QuickAddBookModalProps> = ({
  isOpen,
  cabinets,
  cabinetShelves,
  books,
  onRefreshCabinetShelves,
  onSavedNotice,
  onError,
  onReload,
}) => {
  const [newTitle, setNewTitle] = useState("");
  const [newAuthors, setNewAuthors] = useState<string[]>([""]);
  const [newCategory] = useState("הלכה");
  const [newCabinetId, setNewCabinetId] = useState(() => (cabinets[0] ? String(cabinets[0].id) : ""));
  const [newShelf, setNewShelf] = useState("1");
  const [newCopies, setNewCopies] = useState("1");
  const [savingBook, setSavingBook] = useState(false);

  if (!isOpen) return null;

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setSavingBook(true);
    onError(null);
    try {
      const res = await fetch("/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim(),
          authors: normalizeAuthorsList(newAuthors),
          author: joinAuthorsDisplay(newAuthors),
          category: newCategory.trim(),
          cabinet_id: newCabinetId ? Number(newCabinetId) : cabinets[0]?.id ?? null,
          shelf_number: newShelf ? Number(newShelf) : 1,
          copiesCount: Number(newCopies) || 1,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בשמירה");
      setNewTitle("");
      setNewAuthors([""]);
      setNewCopies("1");
      onSavedNotice("נוצרו ברקודים: " + data.barcodes.join(", "));
      await onReload();
    } catch (err: any) {
      onError(err?.message || "שגיאה בהוספה");
    } finally {
      setSavingBook(false);
    }
  };

  return (
    <form
      onSubmit={handleQuickAdd}
      className="shrink-0 max-h-[42vh] overflow-y-auto p-4 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
    >
      <div className="md:col-span-2">
        <label htmlFor="search-new-book-title" className="block text-xs font-medium mb-1">שם הספר</label>
        <input
          id="search-new-book-title"
          type="text"
          required
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="למשל: קצות החושן - חלק א׳"
          className="w-full px-3 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
        />
      </div>
      <div>
        <AuthorsArrayInput
          label="מחבר"
          values={newAuthors}
          onChange={setNewAuthors}
          placeholder="בעל קצות החושן"
          inputClassName="!py-1.5 !bg-[var(--otzar-bg)] !border-[var(--otzar-border-muted)]"
        />
      </div>
      <div>
        <label htmlFor="search-new-book-cabinet" className="block text-xs font-medium mb-1">ארון</label>
        <SearchableSelect
          id="search-new-book-cabinet"
          ariaLabel="ארון"
          value={String(newCabinetId || "")}
          onChange={setNewCabinetId}
          options={cabinets.map((c) => ({
            value: String(c.id),
            label: c.main_subject ? `ארון ${c.code} · ${c.main_subject}` : `ארון ${c.code}`,
            keywords: `${c.code} ${c.main_subject || ""}`,
          }))}
        />
      </div>
      <div>
        <label htmlFor="search-new-book-shelf" className="block text-xs font-medium mb-1">מדף</label>
        <input
          id="search-new-book-shelf"
          type="number"
          min={1}
          max={15}
          value={newShelf}
          onChange={(e) => setNewShelf(e.target.value)}
          className="w-full px-3 py-1.5 text-sm rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
        />
      </div>
      <div>
        <button
          type="submit"
          disabled={savingBook}
          className="w-full px-4 py-1.5 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
        >
          {savingBook ? "שומר..." : "שמור"}
        </button>
      </div>
      {newCabinetId && (
        <div className="md:col-span-6">
          <MeasuredShelfWarningBanner
            cabinetId={newCabinetId}
            shelfNumber={Number(newShelf) || 1}
            cabinetShelves={cabinetShelves}
            books={books}
            compact
            onMarkedFull={onRefreshCabinetShelves}
          />
        </div>
      )}
    </form>
  );
};