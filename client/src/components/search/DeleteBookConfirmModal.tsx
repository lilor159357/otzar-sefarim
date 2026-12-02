import React from "react";
import { Trash2 } from "lucide-react";
import type { BookRow } from "../../types.ts";

interface DeleteBookConfirmModalProps {
  book: BookRow;
  deletingBook: boolean;
  deleteBookError: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export const DeleteBookConfirmModal: React.FC<DeleteBookConfirmModalProps> = ({
  book,
  deletingBook,
  deleteBookError,
  onConfirm,
  onCancel,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      dir="rtl"
      onClick={() => {
        if (!deletingBook) onCancel();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 shrink-0">
            <Trash2 className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="font-bold text-base text-[var(--otzar-text)]">מחיקת ספר לסל המחזור</h3>
            <p className="text-xs text-[var(--otzar-text-muted)] leading-relaxed">
              האם להעביר את הספר <strong className="text-[var(--otzar-text)]">{book.title}</strong> (ברקוד{" "}
              <span className="tabular-nums font-semibold">#{book.barcode}</span>) לסל המחזור? ניתן יהיה לשחזר אותו במשך 30 יום.
            </p>
          </div>
        </div>
        {deleteBookError && (
          <div className="p-2.5 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs">
            {deleteBookError}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={deletingBook}
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg border border-[var(--otzar-border-muted)] text-xs font-semibold text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
          >
            ביטול
          </button>
          <button
            type="button"
            disabled={deletingBook}
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {deletingBook ? "מוחק..." : "העבר לסל המחזור"}
          </button>
        </div>
      </div>
    </div>
  );
};