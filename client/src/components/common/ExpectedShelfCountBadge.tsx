import React, { useCallback, useEffect, useState } from "react";
import { Check, ClipboardList, Pencil, Trash2, X } from "lucide-react";
import type { ExpectedShelfCountStatus } from "../../../../shared/torah/expectedShelfCount.ts";

interface ExpectedShelfCountBadgeProps {
  cabinetId: number | string | null | undefined;
  shelfNumber: number | string | null | undefined;
  isAdmin?: boolean;
  refreshKey?: number | string;
  compact?: boolean;
  allowEdit?: boolean;
  onUpdated?: () => void;
}

export const ExpectedShelfCountBadge: React.FC<ExpectedShelfCountBadgeProps> = ({
  cabinetId,
  shelfNumber,
  isAdmin = true,
  refreshKey,
  compact = false,
  allowEdit = true,
  onUpdated,
}) => {
  const numCabId = Number(cabinetId);
  const numShelf = Number(shelfNumber);
  const validTarget =
    Number.isFinite(numCabId) && numCabId > 0 && Number.isFinite(numShelf) && numShelf > 0;

  const [status, setStatus] = useState<ExpectedShelfCountStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftCount, setDraftCount] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!validTarget || !isAdmin) {
      setStatus(null);
      return;
    }
    try {
      const res = await fetch(
        `/api/cabinet-shelves/expected-status?cabinetId=${encodeURIComponent(String(numCabId))}&shelfNumber=${encodeURIComponent(String(numShelf))}`
      );
      if (!res.ok) return;
      const data = await res.json();
      setStatus(data?.status || null);
    } catch {
      // Keep previous display on transient network error
    }
  }, [isAdmin, numCabId, numShelf, validTarget]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus, refreshKey]);

  if (!validTarget || !isAdmin) return null;

  const handleSave = async (nextVal: number | null) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/cabinets/${encodeURIComponent(String(numCabId))}/shelves/${encodeURIComponent(String(numShelf))}/expected-count`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected_book_count: nextVal }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || "שגיאה בשמירת הספירה");
        return;
      }
      setEditing(false);
      await loadStatus();
      onUpdated?.();
    } catch {
      setError("שגיאה בשמירת הספירה");
    } finally {
      setSaving(false);
    }
  };

  const badgeClass =
    status?.state === "match"
      ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-200"
      : status?.state === "short"
      ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-200"
      : status?.state === "over"
      ? "border-orange-300 bg-orange-50 text-orange-900 dark:border-orange-800 dark:bg-orange-950/35 dark:text-orange-200"
      : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)]";

  return (
    <div
      className={`inline-flex flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1 text-xs ${badgeClass}`}
    >
      <ClipboardList className="w-3.5 h-3.5 shrink-0 opacity-80" />
      {status ? (
        <>
          <span className="font-bold tabular-nums">{status.label}</span>
          {!compact && (
            <span className="text-[11px] opacity-80 tabular-nums">
              ({status.inBooks} בקטלוג{status.pendingAi > 0 ? ` + ${status.pendingAi} בתור AI` : ""})
            </span>
          )}
          {status.loanedNote && (
            <span className="text-[11px] font-medium opacity-90">{status.loanedNote}</span>
          )}
        </>
      ) : (
        <span className="text-[11px]">ללא ספירה פיזית</span>
      )}

      {allowEdit && !editing && (
        <button
          type="button"
          onClick={() => {
            setDraftCount(status ? String(status.expected) : "");
            setError(null);
            setEditing(true);
          }}
          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-bold hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          title="עדכן ספירה פיזית למדף"
        >
          <Pencil className="w-3 h-3" />
          <span>{status ? "עדכן" : "הגדר ספירה"}</span>
        </button>
      )}

      {allowEdit && editing && (
        <span className="inline-flex flex-wrap items-center gap-1">
          <input
            type="number"
            min={0}
            max={500}
            value={draftCount}
            onChange={(e) => setDraftCount(e.target.value)}
            placeholder="מס׳ ספרים"
            aria-label="ספירה פיזית במדף"
            className="w-16 rounded border border-[var(--otzar-border)] bg-[var(--otzar-surface)] px-1.5 py-0.5 text-xs text-[var(--otzar-text)] tabular-nums"
          />
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              const trimmed = draftCount.trim();
              if (trimmed === "") {
                void handleSave(null);
                return;
              }
              const parsed = Number(trimmed);
              if (!Number.isFinite(parsed) || parsed < 0 || parsed > 500) {
                setError("מספר לא תקין (0–500)");
                return;
              }
              void handleSave(Math.round(parsed));
            }}
            className="inline-flex items-center gap-0.5 rounded bg-emerald-600 px-1.5 py-0.5 text-[11px] font-bold text-white disabled:opacity-50 cursor-pointer"
          >
            <Check className="w-3 h-3" />
            שמור
          </button>
          {status && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(null)}
              className="inline-flex items-center gap-0.5 rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200 disabled:opacity-50 cursor-pointer"
              title="נקה ספירה פיזית"
            >
              <Trash2 className="w-3 h-3" />
              נקה
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setError(null);
            }}
            className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            aria-label="ביטול"
          >
            <X className="w-3.5 h-3.5" />
          </button>
          {error && <span className="text-[11px] font-bold text-rose-600">{error}</span>}
        </span>
      )}
    </div>
  );
};