import React from "react";
import { Sparkles } from "lucide-react";
import type { AiQueueItem } from "../../types.ts";
import { normalizeAuthorFilterKey, normalizeAuthorsList } from "../../lib/torahUtils.ts";

interface AiReviewBannersProps {
  activeReviewItem: AiQueueItem;
  queueItems: AiQueueItem[];
  loadQueue: () => Promise<void>;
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
  revSetName: string;
  applyingBatch: boolean;
  onApplyBatchDetails: () => Promise<void>;
  revAuthors: string[];
  setRevAuthors: React.Dispatch<React.SetStateAction<string[]>>;
}

export const AiReviewBanners: React.FC<AiReviewBannersProps> = ({
  activeReviewItem,
  queueItems,
  loadQueue,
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
  revSetName,
  applyingBatch,
  onApplyBatchDetails,
  revAuthors,
  setRevAuthors,
}) => {
  const batchId = activeReviewItem.set_batch_id;
  const cleanSet = revSetName.trim();
  const otherBatchCount = (batchId || cleanSet)
    ? queueItems.filter(
        (q) =>
          q.id !== activeReviewItem.id &&
          q.approval_status === "pending" &&
          ((batchId && q.set_batch_id === batchId) ||
            (cleanSet && String(q.extracted?.set_name || "").trim() === cleanSet))
      ).length
    : 0;

  const suggObj = activeReviewItem.extracted?.authority_suggestion;
  const suggText = typeof suggObj === "string" ? suggObj : suggObj?.suggestion;
  const suggConf = typeof suggObj === "object" && suggObj ? suggObj.confidence : null;
  const cleanRev = normalizeAuthorsList(revAuthors);
  const showAuthoritySugg = Boolean(suggText && !cleanRev.some((a) => a === suggText));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--otzar-border-muted)]">
        <div className="text-xs text-[var(--otzar-text-muted)]">
          פריט תור #{activeReviewItem.id} · {(activeReviewItem.image_count ?? 1)} תמונות שמורות
        </div>
        <button
          type="button"
          onClick={() => {
            if (reanalyzeItemId === activeReviewItem.id) {
              setReanalyzeItemId(null);
            } else {
              setReanalyzeItemId(activeReviewItem.id);
              setReanalyzeHint("");
              setReanalyzeStrongModel(false);
            }
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs font-semibold text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          פענוח מחדש (עם כל התמונות)
        </button>
      </div>

      {reanalyzeItemId === activeReviewItem.id && (
        <div className="p-3 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface-alt)] space-y-2 text-xs">
          <div className="font-semibold text-[var(--otzar-text)]">
            פענוח מחדש ע״י Gemini (ישתמש מחדש בכל {activeReviewItem.image_count ?? 1} התמונות המצורפות)
          </div>
          <input
            type="text"
            value={reanalyzeHint}
            onChange={(e) => setReanalyzeHint(e.target.value)}
            placeholder="הנחיית תיקון אופציונלית (למשל: בדוק הוצאה, שנה, או שמות מסכתות...)"
            className="w-full px-3 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={reanalyzeStrongModel}
                onChange={(e) => setReanalyzeStrongModel(e.target.checked)}
                className="rounded accent-[var(--otzar-accent)]"
              />
              <span>שדרג למודל מדף מדויק לפענוח זה</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReanalyzeItemId(null)}
                className="px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] cursor-pointer"
              >
                ביטול
              </button>
              <button
                type="button"
                disabled={reanalyzingQueue}
                onClick={() =>
                  onReanalyzeQueueItem(activeReviewItem.id, reanalyzeHint, reanalyzeStrongModel)
                }
                className="px-3.5 py-1.5 rounded bg-[var(--otzar-accent)] text-white font-bold hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
              >
                {reanalyzingQueue ? "מחזיר לתור..." : "בצע פענוח מחדש עכשיו"}
              </button>
            </div>
          </div>
        </div>
      )}

      {activeReviewItem.source_book_barcode && (
        <div className="p-2.5 rounded-lg border border-sky-300 bg-sky-50 dark:bg-sky-950/30 dark:border-sky-800 text-sky-900 dark:text-sky-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>עדכון ספר קיים #{activeReviewItem.source_book_barcode}:</strong>{" "}
            הברקוד הקיים, היסטוריית ההשאלות ומצב המדבקה יישמרו באישור.
          </div>
          <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer select-none">
            <input
              type="checkbox"
              checked={revReprintLabel}
              onChange={(e) => setRevReprintLabel(e.target.checked)}
              className="rounded accent-[var(--otzar-accent)]"
            />
            <span>סמן להדפסת מדבקה חוזרת</span>
          </label>
        </div>
      )}

      {activeReviewItem.processing_status === "error" && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs flex items-center justify-between">
          <span>{activeReviewItem.error_message}</span>
          <button
            type="button"
            onClick={async () => {
              await fetch(`/api/ai-queue/${activeReviewItem.id}/retry`, { method: "POST" });
              await loadQueue();
            }}
            className="px-2.5 py-1 rounded bg-white border border-red-300 font-semibold cursor-pointer"
          >
            נסה שוב
          </button>
        </div>
      )}

      {otherBatchCount > 0 && (
        <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            זוהו עוד {otherBatchCount} צילומים במקבץ סט זה ({batchId}) — החל עליהם את פרטי הסט (שם סט, מחבר, הוצאה, מיקום)?
          </span>
          <button
            type="button"
            disabled={applyingBatch}
            onClick={onApplyBatchDetails}
            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700 cursor-pointer disabled:opacity-50"
          >
            {applyingBatch ? "מחיל..." : "החל על כל המקבץ"}
          </button>
        </div>
      )}

      {showAuthoritySugg && suggText && (
        <div className="p-2.5 rounded-lg border border-sky-300 bg-sky-50 dark:bg-sky-950/30 dark:border-sky-800 text-sky-900 dark:text-sky-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>
            שם מחבר דומה קיים במאגר{suggConf ? ` (${suggConf}%)` : ""}: <strong>{suggText}</strong>
          </span>
          <button
            type="button"
            onClick={() => setRevAuthors((prev) => {
              const arr = prev.length > 0 ? [...prev] : [""];
              const suggKey = normalizeAuthorFilterKey(suggText);
              const matchIdx = arr.findIndex((x) => normalizeAuthorFilterKey(x) === suggKey);
              const targetIdx = matchIdx >= 0 ? matchIdx : 0;
              arr[targetIdx] = suggText;
              return arr;
            })}
            className="px-2.5 py-1 rounded bg-sky-600 text-white font-semibold hover:bg-sky-700 cursor-pointer"
          >
            לחץ להחלה
          </button>
        </div>
      )}
    </>
  );
};

