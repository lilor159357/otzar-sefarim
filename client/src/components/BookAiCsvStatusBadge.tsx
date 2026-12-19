import React, { useEffect, useState } from "react";
import { CheckCircle2, Clock } from "lucide-react";
import type { BookRow } from "../types.ts";
import { resolveBookAiCsvStatus, type AiCsvStatus } from "../../../shared/aiCsvStatus.ts";

export interface BookAiCsvStatusBadgeProps {
  book: BookRow;
  isAdmin: boolean;
  onStatusUpdated?: () => Promise<void> | void;
}

export const BookAiCsvStatusBadge: React.FC<BookAiCsvStatusBadgeProps> = ({
  book,
  isAdmin,
  onStatusUpdated,
}) => {
  const resolved = resolveBookAiCsvStatus(book);
  const [status, setStatus] = useState<AiCsvStatus>(resolved);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setStatus(resolveBookAiCsvStatus(book));
  }, [book.barcode, book.ai_csv_status, book.ai_csv_checked_at]);

  const handleMarkChecked = async () => {
    if (saving || !isAdmin) return;
    setSaving(true);
    try {
      const res = await fetch("/api/maintenance/csv-patch/book-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcode: book.barcode, status: "checked" }),
      });
      if (res.ok) {
        setStatus("checked");
        window.dispatchEvent(new Event("otzar-pending-proposals-changed"));
        await onStatusUpdated?.();
      }
    } finally {
      setSaving(false);
    }
  };

  if (!isAdmin || status === "unchecked") return null;

  if (status === "pending") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[11px] font-semibold">
        <Clock className="w-3 h-3 shrink-0" />
        <span>AI CSV: נבדק ולא אושר</span>
        {isAdmin && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleMarkChecked()}
            className="mr-1 px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? "שומר..." : "סמן כנבדק"}
          </button>
        )}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 text-[11px] font-medium">
      <CheckCircle2 className="w-3 h-3 shrink-0" />
      <span>AI CSV: נבדק</span>
    </span>
  );
};
