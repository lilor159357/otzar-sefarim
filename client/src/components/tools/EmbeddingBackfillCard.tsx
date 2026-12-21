import React, { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";

export interface EmbeddingStats {
  total: number;
  indexed: number;
  missing: number;
}

export function parseEmbeddingStatsPayload(d: Record<string, unknown> | null | undefined): EmbeddingStats {
  const total = Number(d?.totalBooks ?? d?.total ?? 0);
  const indexed = Number(d?.indexedBooks ?? d?.indexed ?? 0);
  const missing = Number(d?.missingBooks ?? d?.missing ?? Math.max(0, total - indexed));
  return {
    total: Number.isFinite(total) ? total : 0,
    indexed: Number.isFinite(indexed) ? indexed : 0,
    missing: Number.isFinite(missing) ? Math.max(0, missing) : Math.max(0, total - indexed),
  };
}

export const EmbeddingBackfillCard: React.FC = () => {
  const [stats, setStats] = useState<EmbeddingStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/ai/embeddings-stats");
      if (!res.ok) return;
      const d = await res.json();
      setStats(parseEmbeddingStatsPayload(d));
    } catch {
      // Ignore transient network errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleBackfill = async () => {
    if (running) return;
    setRunning(true);
    setNotice(null);
    try {
      const res = await fetch("/api/ai/reindex-embeddings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceAll: false }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "err", text: d.error || "שגיאה בהשלמת חתימות החיפוש" });
      } else {
        const msg = d.failed
          ? `הושלמו ${d.indexed ?? 0} חתימות (נכשלו ${d.failed})`
          : `הושלמו בהצלחה ${d.indexed ?? 0} חתימות חיפוש סמנטי`;
        setNotice({ kind: d.failed ? "err" : "ok", text: msg });
        await loadStats();
      }
    } catch (e: any) {
      setNotice({ kind: "err", text: e?.message || "שגיאה בהשלמת חתימות החיפוש" });
    } finally {
      setRunning(false);
    }
  };

  const missing = stats?.missing ?? 0;

  return (
    <div className="p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-0.5">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Sparkles className="w-4 h-4 text-[var(--otzar-accent)] shrink-0" />
          <span>חתימות חיפוש סמנטי (Embeddings)</span>
        </div>
        <div className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
          {loading ? (
            "בודק מצב אינדוקס..."
          ) : stats ? (
            missing > 0 ? (
              <>
                מאונדקסים <strong className="text-[var(--otzar-text)]">{stats.indexed}</strong> מתוך{" "}
                <strong className="text-[var(--otzar-text)]">{stats.total}</strong> ספרים ·{" "}
                <strong className="text-amber-700 dark:text-amber-400">חסרים {missing}</strong>
              </>
            ) : (
              <>
                כל <strong className="text-emerald-700 dark:text-emerald-400">{stats.total}</strong> הספרים מאונדקסים ומעודכנים.
              </>
            )
          ) : (
            "לא ניתן לטעון נתוני אינדוקס כרגע."
          )}
        </div>
        {notice && (
          <div
            className={`text-xs font-medium mt-1 ${
              notice.kind === "ok"
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-red-600 dark:text-red-400"
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void loadStats()}
          disabled={loading || running}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
          title="רענן סטטוס אינדוקס"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          רענן
        </button>
        <button
          type="button"
          onClick={() => void handleBackfill()}
          disabled={running || loading || missing === 0}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50 tabular-nums"
        >
          {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          {running ? "מאינדקס חסרים..." : missing > 0 ? `השלם ${missing} חסרים` : "הכל מאונדקס"}
        </button>
      </div>
    </div>
  );
};
