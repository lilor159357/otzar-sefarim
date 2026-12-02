import React from "react";
import { CheckCircle2, Loader2, Play, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import type { AiQueueItem } from "../../types.ts";
import { getAdminToken } from "../../lib/adminSession.ts";
import { resolveBookAuthors } from "../../lib/torahUtils.ts";
import type { CatalogSubTab } from "./catalogTypes.ts";

interface AiQueueMonitorBarProps {
  queueItems: AiQueueItem[];
  pendingCount: number;
  doneCount: number;
  errorCount: number;
  workerRunning: boolean;
  refreshingQueue: boolean;
  setRefreshingQueue: React.Dispatch<React.SetStateAction<boolean>>;
  now: number;
  loadQueue: () => Promise<void>;
  onReload: () => Promise<void>;
  onRefreshAiItem: (id: number) => Promise<void>;
  setSelectedQueueId: React.Dispatch<React.SetStateAction<number | null>>;
  setSubTab: React.Dispatch<React.SetStateAction<CatalogSubTab>>;
  reanalyzeItemId: number | null;
  setReanalyzeItemId: React.Dispatch<React.SetStateAction<number | null>>;
  reanalyzeHint: string;
  setReanalyzeHint: React.Dispatch<React.SetStateAction<string>>;
  reanalyzeStrongModel: boolean;
  setReanalyzeStrongModel: React.Dispatch<React.SetStateAction<boolean>>;
  reanalyzingQueue: boolean;
  onReanalyzeQueueItem: (itemId: number, customPrompt?: string, useStrongModel?: boolean) => Promise<void>;
}

export const AiQueueMonitorBar: React.FC<AiQueueMonitorBarProps> = ({
  queueItems,
  pendingCount,
  doneCount,
  errorCount,
  workerRunning,
  refreshingQueue,
  setRefreshingQueue,
  now,
  loadQueue,
  onReload,
  onRefreshAiItem,
  setSelectedQueueId,
  setSubTab,
  reanalyzeItemId,
  setReanalyzeItemId,
  reanalyzeHint,
  setReanalyzeHint,
  reanalyzeStrongModel,
  setReanalyzeStrongModel,
  reanalyzingQueue,
  onReanalyzeQueueItem,
}) => {
  return (
    <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 text-sm tabular-nums">
          <span>ממתינים/בעיבוד: <strong>{pendingCount}</strong></span>
          <span>מוכנים לאישור: <strong className="text-emerald-700">{doneCount}</strong></span>
          <span>שגיאות: <strong className="text-red-600">{errorCount}</strong></span>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={refreshingQueue}
            onClick={async () => {
              setRefreshingQueue(true);
              try {
                await loadQueue();
              } finally {
                setRefreshingQueue(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={"w-3.5 h-3.5 " + (refreshingQueue ? "animate-spin" : "")} />
            רענן תור AI
          </button>
          <button
            type="button"
            onClick={async () => {
              await fetch("/api/ai-queue/process", { method: "POST" });
              await loadQueue();
            }}
            disabled={pendingCount === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-40"
          >
            {workerRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            הפעל עיבוד תור
          </button>
          {errorCount > 0 && (
            <button
              type="button"
              onClick={async () => {
                await fetch("/api/ai-queue/retry-errors", { method: "POST" });
                await loadQueue();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/30 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              נסה שנית שגיאות ({errorCount})
            </button>
          )}
          {doneCount > 0 && (
            <button
              type="button"
              onClick={() => setSubTab("ai-review")}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              עבור לאישור ({doneCount})
            </button>
          )}
        </div>
      </div>

      {queueItems.length > 0 && (
        <div className="divide-y divide-[var(--otzar-border-muted)] max-h-64 overflow-y-auto">
          {queueItems.map((item) => (
            <div key={item.id} className="py-2.5 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {item.has_image && (
                    <img
                      src={`/api/ai-queue/image/${item.id}?adminToken=${encodeURIComponent(getAdminToken())}`}
                      alt=""
                      className="w-10 h-12 object-cover rounded border border-[var(--otzar-border-muted)]"
                    />
                  )}
                  <div>
                    <div className="font-semibold">
                      {item.extracted?.title || `פריט #${item.id}`}
                      {(item.image_count ?? 1) > 1 && (
                        <span className="mr-2 text-xs font-normal text-[var(--otzar-accent)]">
                          ({item.image_count} דפים)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--otzar-text-muted)]">
                      {item.processing_status === "pending" && "ממתין בתור..."}
                      {item.processing_status === "processing" && (
                        <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-medium">
                          <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                          <span>מפענח פרטי ספר... ({Math.max(0, Math.floor((now - new Date(item.processing_started_at || item.created_at).getTime()) / 1000))} שניות)</span>
                        </span>
                      )}
                      {item.processing_status === "done" && (() => { const da = resolveBookAuthors({ authors: item.extracted?.authors, author: item.extracted?.author }); const aLabel = da.length >= 2 ? `${da.join(", ")} (מספר מחברים: ${da.length})` : (da[0] || ""); return `פוענח: ${aLabel} (${item.extracted?.tags?.length || 0} תגיות)`; })()}
                      {item.processing_status === "error" && (
                        <span className="text-red-600">{item.error_message}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {item.processing_status === "processing" && (
                    <button
                      type="button"
                      onClick={() => onRefreshAiItem(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-300 cursor-pointer font-medium"
                      title="רענן מפתח Gemini שנתקע"
                    >
                      <RefreshCw className="w-3 h-3 text-amber-700" />
                      רענן / החלף מפתח
                    </button>
                  )}
                  {item.processing_status === "error" && (
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/ai-queue/${item.id}/retry`, { method: "POST" });
                        await loadQueue();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs border border-[var(--otzar-border-muted)] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      נסה שנית
                    </button>
                  )}
                  {(item.processing_status === "done" || item.processing_status === "error") && (
                    <button
                      type="button"
                      onClick={() => {
                        if (reanalyzeItemId === item.id) {
                          setReanalyzeItemId(null);
                        } else {
                          setReanalyzeItemId(item.id);
                          setReanalyzeHint("");
                          setReanalyzeStrongModel(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                      title="פענוח מחדש בלי למחוק מהתור (משמר את כל התמונות)"
                    >
                      <Sparkles className="w-3 h-3 text-[var(--otzar-accent)]" />
                      פענוח מחדש
                    </button>
                  )}
                  {item.processing_status === "done" && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedQueueId(item.id);
                        setSubTab("ai-review");
                      }}
                      className="px-3 py-1 rounded text-xs font-semibold bg-[var(--otzar-surface)] text-[var(--otzar-accent)] cursor-pointer"
                    >
                      בדוק ואשר
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/ai-queue/${item.id}`, { method: "DELETE" });
                      await loadQueue();
                      void onReload();
                    }}
                    className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {reanalyzeItemId === item.id && (
                <div className="p-2.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface-alt)] space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={reanalyzeHint}
                      onChange={(e) => setReanalyzeHint(e.target.value)}
                      placeholder="הנחיית תיקון אופציונלית ל-Gemini (למשל: מהדורת דרשו, בדוק מסכת ושנה...)"
                      className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                    />
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={reanalyzeStrongModel}
                        onChange={(e) => setReanalyzeStrongModel(e.target.checked)}
                        className="rounded accent-[var(--otzar-accent)]"
                      />
                      <span>מודל מדויק (מדף/גיבוי)</span>
                    </label>
                    <button
                      type="button"
                      disabled={reanalyzingQueue}
                      onClick={() => onReanalyzeQueueItem(item.id, reanalyzeHint, reanalyzeStrongModel)}
                      className="px-3 py-1.5 rounded bg-[var(--otzar-accent)] text-white font-bold hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
                    >
                      {reanalyzingQueue ? "מפעיל..." : "הפעל פענוח מחדש"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReanalyzeItemId(null)}
                      className="px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] cursor-pointer"
                    >
                      ביטול
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

