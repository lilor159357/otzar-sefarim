import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  CloudUpload,
  DatabaseBackup,
  Layers,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  SkipForward,
  Upload,
  XCircle,
} from "lucide-react";
import type { CabinetRow } from "../../types.ts";
import { groupLegacyItemsBySet } from "../../../../shared/torah/legacySetGrouping.ts";

interface LegacyCandidates {
  author?: string[];
  publisher?: string[];
}

interface LegacyItemDto {
  id: string;
  sheet_label: string;
  source_ref: string;
  legacy_shelf: string;
  raw_text: string;
  title: string;
  set_name: string;
  sub_series: string;
  volume: string;
  set_global_number: number | null;
  coverage_range: string;
  author: string;
  publisher: string;
  pub_year: string;
  category: string;
  notes: string;
  copies: number;
  enrich_status: string;
  enrich_note: string;
  candidates: LegacyCandidates | null;
  verify_status: "pending" | "verified_to_books" | "missing_on_shelf" | "skipped";
  verified_copies: number;
  verified_barcodes: string[];
  cabinet_id: number | null;
  cabinet_code: string;
  shelf_number: number | null;
  updated_at: string;
}

interface LegacyStats {
  total: number;
  pending: number;
  verified_to_books: number;
  missing_on_shelf: number;
  skipped: number;
  with_candidates: number;
  verified_books_created: number;
}

interface LegacyShelfSummary {
  legacy_shelf: string;
  sheet_label: string;
  total: number;
  pending: number;
  verified_to_books: number;
  missing_on_shelf: number;
  skipped: number;
}

interface LegacyImportVerifyCardProps {
  cabinets: CabinetRow[];
  onCatalogUpdated: () => Promise<void>;
  onOpenLabelsForShelf?: (cabinetCode?: string, shelfNumber?: number) => void;
}

const ENRICH_BADGE: Record<string, { label: string; cls: string }> = {
  verified: { label: "מאומת", cls: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800" },
  partial: { label: "חלקי", cls: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800" },
  not_found: { label: "לא זוהה", cls: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800" },
};

const VERIFY_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: "ממתין", cls: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700" },
  verified_to_books: { label: "אומת למאגר", cls: "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800" },
  missing_on_shelf: { label: "לא במדף", cls: "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800" },
  skipped: { label: "דולג", cls: "bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700" },
};

export const LegacyImportVerifyCard: React.FC<LegacyImportVerifyCardProps> = ({
  cabinets,
  onCatalogUpdated,
  onOpenLabelsForShelf,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [stats, setStats] = useState<LegacyStats>({
    total: 0,
    pending: 0,
    verified_to_books: 0,
    missing_on_shelf: 0,
    skipped: 0,
    with_candidates: 0,
    verified_books_created: 0,
  });
  const [shelves, setShelves] = useState<LegacyShelfSummary[]>([]);
  const [dataJsExists, setDataJsExists] = useState(false);
  const [dataJsPathFound, setDataJsPathFound] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [processorEnabled, setProcessorEnabled] = useState(true);
  const [desktopDeviceId, setDesktopDeviceId] = useState("");
  const [expandedSetKeys, setExpandedSetKeys] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingSyncRequests, setPendingSyncRequests] = useState(0);

  const [items, setItems] = useState<LegacyItemDto[]>([]);
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [shelfFilter, setShelfFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("pending");
  const [onlyCandidates, setOnlyCandidates] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [offset, setOffset] = useState(0);
  const pageSize = 40;

  const [targetCabinetId, setTargetCabinetId] = useState<string>("");
  const [targetShelfNum, setTargetShelfNum] = useState<string>("1");
  const [applyToSet, setApplyToSet] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [lastVerifiedLoc, setLastVerifiedLoc] = useState<{ cabinetCode: string; shelfNumber: number } | null>(null);

  useEffect(() => {
    if (!targetCabinetId && cabinets.length > 0) {
      setTargetCabinetId(String(cabinets[0].id));
    }
  }, [cabinets, targetCabinetId]);

  const loadSummary = useCallback(async () => {
    try {
      const res = await fetch("/api/legacy-import/summary");
      if (!res.ok) return;
      const data = await res.json();
      setStats(data.stats);
      setShelves(Array.isArray(data.shelves) ? data.shelves : []);
      setDataJsExists(Boolean(data.dataJsExists));
      setDataJsPathFound(typeof data.dataJsPathFound === "string" ? data.dataJsPathFound : null);
      setConnected(Boolean(data.connected));
      setPendingSyncRequests(Number(data.pendingSyncRequests) || 0);
      if (typeof data.processorEnabled === "boolean") setProcessorEnabled(data.processorEnabled);
      if (typeof data.desktopDeviceId === "string") setDesktopDeviceId(data.desktopDeviceId);
    } catch {
      // Ignore transient load error
    }
  }, []);

  const loadItems = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        shelf: shelfFilter,
        status: statusFilter,
        q: searchQ,
        onlyCandidates: onlyCandidates ? "1" : "0",
        limit: String(pageSize),
        offset: String(offset),
      });
      const res = await fetch(`/api/legacy-import/items?${params.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      setItems(Array.isArray(data.items) ? data.items : []);
      setFilteredTotal(Number(data.total) || 0);
    } catch {
      // Ignore transient load error
    }
  }, [shelfFilter, statusFilter, searchQ, onlyCandidates, offset]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (expanded) {
      void loadItems();
    }
  }, [expanded, loadItems]);

  const submitLegacyLoad = async (payload?: { content?: string; fileName?: string }) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/legacy-import/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload || {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בטעינה");
      if (data.stats) setStats(data.stats);
      if (data.shelves) setShelves(data.shelves);
      if (typeof data.dataJsExists === "boolean") setDataJsExists(data.dataJsExists);
      if (data.dataJsPathFound !== undefined) setDataJsPathFound(data.dataJsPathFound || null);
      setOffset(0);
      const srcPart = data.sourceLabel ? ` · מקור: ${data.sourceLabel}` : "";
      setMessage({
        kind: "ok",
        text: `נטען בהצלחה: נוספו ${data.inserted}, עודכנו ${data.updated}, נשמרו נעולים ${data.skipped_verified_or_locked}${data.cloudPushed ? ` · סונכרנו ${data.cloudPushed} לענן` : ""}${srcPart}`,
      });
      await loadItems();
    } catch (err: any) {
      setMessage({ kind: "err", text: err?.message || "שגיאה בטעינת data.js / JSON" });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDataJs = async () => {
    await submitLegacyLoad();
  };

  const handleManualFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const content = await file.text();
      await submitLegacyLoad({ content, fileName: file.name });
    } catch (err: any) {
      setMessage({ kind: "err", text: err?.message || "שגיאה בקריאת הקובץ שנבחר" });
    }
  };

  const handleToggleProcessor = async (next: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/legacy-import/processor-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בעדכון מצב מעבד");
      setProcessorEnabled(Boolean(data.processorEnabled));
      if (data.desktopDeviceId) setDesktopDeviceId(String(data.desktopDeviceId));
      setMessage({
        kind: "ok",
        text: data.processorEnabled
          ? "מחשב זה מוגדר כמעבד בקשות אימות מדף מהמובייל (נעילת claim אטומית פעילה)."
          : "מחשב זה במצב צפייה בלבד ולא יקצה ברקודים מבקשות מובייל.",
      });
    } catch (err: any) {
      setMessage({ kind: "err", text: err?.message || "שגיאה בעדכון מצב מעבד" });
    } finally {
      setBusy(false);
    }
  };

  const handlePullCloud = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/legacy-import/pull-cloud", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה במשיכת עדכונים מהענן");
      if (data.stats) setStats(data.stats);
      if (data.shelves) setShelves(data.shelves);
      setMessage({
        kind: "ok",
        text: `נמשכו מהענן ${data.pulled} רשומות (נוספו ${data.inserted}, עודכנו ${data.updated}, נשמרו ${data.skipped}).`,
      });
      await loadItems();
    } catch (err: any) {
      setMessage({ kind: "err", text: err?.message || "שגיאה במשיכה מהענן" });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifySetPending = async (setItems: LegacyItemDto[]) => {
    if (!targetCabinetId) {
      setMessage({ kind: "err", text: "בחר ארון ומדף יעד לפני אישור כרכי הסט." });
      return;
    }
    const pending = setItems.filter((x) => x.verify_status === "pending");
    if (pending.length === 0) return;
    setBusy(true);
    setMessage(null);
    try {
      const selectedCab = cabinets.find((c) => String(c.id) === targetCabinetId);
      let okCount = 0;
      for (const it of pending) {
        const res = await fetch(`/api/legacy-import/items/${encodeURIComponent(it.id)}/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "verify",
            cabinet_id: Number(targetCabinetId),
            cabinet_code: selectedCab?.code || "",
            shelf_number: Math.max(1, Number(targetShelfNum) || 1),
            copies: it.copies || 1,
          }),
        });
        if (res.ok) okCount++;
      }
      setMessage({
        kind: "ok",
        text: `אושרו ${okCount} מתוך ${pending.length} כרכים ממתינים בסט אל ארון ${selectedCab?.code || ""} מדף ${targetShelfNum}.`,
      });
      await loadSummary();
      await loadItems();
      await onCatalogUpdated();
    } catch (err: any) {
      setMessage({ kind: "err", text: err?.message || "שגיאה באישור כרכי הסט" });
    } finally {
      setBusy(false);
    }
  };

  const handlePushAll = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/legacy-import/push-all", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בסנכרון לענן");
      setMessage({ kind: "ok", text: `סונכרנו ${data.pushed} מתוך ${data.total} רשומות אימות מדף לענן (Firestore).` });
      await loadSummary();
    } catch (err: any) {
      setMessage({ kind: "err", text: err?.message || "שגיאה בסנכרון לענן" });
    } finally {
      setBusy(false);
    }
  };

  const runItemAction = async (
    item: LegacyItemDto,
    action: "verify" | "missing" | "skip" | "pending" | "update_fields",
    extra?: { author?: string; publisher?: string; copies?: number; apply_to_set?: boolean }
  ) => {
    if (action === "verify" && !targetCabinetId) {
      setMessage({ kind: "err", text: "בחר ארון ומדף יעד לפני אישור ספר למאגר." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const selectedCab = cabinets.find((c) => String(c.id) === targetCabinetId);
      const body: Record<string, unknown> = {
        action,
        ...(extra || {}),
      };
      if (action === "verify") {
        body.cabinet_id = Number(targetCabinetId);
        body.cabinet_code = selectedCab?.code || "";
        body.shelf_number = Math.max(1, Number(targetShelfNum) || 1);
        body.copies = extra?.copies ?? item.copies ?? 1;
      }
      const res = await fetch(`/api/legacy-import/items/${encodeURIComponent(item.id)}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בפעולה");
      if (data.stats) setStats(data.stats);
      if (data.shelves) setShelves(data.shelves);
      if (action === "verify" && selectedCab) {
        setLastVerifiedLoc({ cabinetCode: selectedCab.code, shelfNumber: Math.max(1, Number(targetShelfNum) || 1) });
        setMessage({
          kind: "ok",
          text: `אומת ׳${item.title}׳ (${(data.createdBarcodes || []).join(", ")}) לארון ${selectedCab.code} מדף ${targetShelfNum} · ממתין להדפסת מדבקות.`,
        });
        await onCatalogUpdated();
      } else if (action === "update_fields") {
        const cnt = Array.isArray(data.updatedItems) ? data.updatedItems.length : 1;
        setMessage({
          kind: "ok",
          text: cnt > 1 ? `עודכנה בחירת Quiz והוחלה על ${cnt} כרכים בסט.` : `עודכנה בחירת Quiz עבור ${item.id}.`,
        });
      }
      await loadItems();
    } catch (err: any) {
      setMessage({ kind: "err", text: err?.message || "שגיאה בביצוע הפעולה" });
    } finally {
      setBusy(false);
    }
  };

  const selectedCabObj = cabinets.find((c) => String(c.id) === targetCabinetId);
  const maxShelves = Math.max(1, selectedCabObj?.shelves_count || 10);

  return (
    <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] shadow-sm overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-5 py-4 flex items-center justify-between gap-3 text-right hover:bg-[var(--otzar-bg)]/50 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)] flex items-center justify-center shrink-0">
            <DatabaseBackup className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-base flex flex-wrap items-center gap-2">
              <span>אימות מדף (קליטת אקסל)</span>
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 tabular-nums">
                {stats.total} רשומות
              </span>
              {stats.pending > 0 && (
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 tabular-nums">
                  {stats.pending} ממתינים
                </span>
              )}
              {pendingSyncRequests > 0 && (
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300 tabular-nums">
                  {pendingSyncRequests} ממתינים בסנכרון
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
              טבלת קליטה מבודדת (`legacy_import_items`) — ספרים נכנסים ל-`books` רק לאחר אישור ידני מול המדף.
            </p>
          </div>
        </div>
        {expanded ? <ChevronUp className="w-5 h-5 shrink-0 opacity-60" /> : <ChevronDown className="w-5 h-5 shrink-0 opacity-60" />}
      </button>

      {expanded && (
        <div className="px-5 pb-5 pt-1 border-t border-[var(--otzar-border-muted)] space-y-4">
          {/* Progress counters + primary actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex flex-wrap gap-2 text-xs font-semibold">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 tabular-nums">
                ממתינים: {stats.pending}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 tabular-nums">
                אומתו למאגר: {stats.verified_to_books} ({stats.verified_books_created} עותקים)
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 tabular-nums">
                לא במדף: {stats.missing_on_shelf}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 tabular-nums">
                דולגו: {stats.skipped}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800 tabular-nums">
                עם Quiz: {stats.with_candidates}
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".js,.json"
                onChange={(e) => void handleManualFileChange(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={busy || !dataJsExists}
                onClick={() => void handleLoadDataJs()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--otzar-accent)] text-white text-xs font-bold hover:opacity-95 disabled:opacity-50"
                title={dataJsExists ? `טוען וממזג בבטחה את ${dataJsPathFound || "tmp_legacy_import/data.js"}` : "לא נמצא data.js אוטומטי — ניתן לבחור קובץ ידנית"}
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                <span>טען / רענן מ-data.js</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs font-bold hover:border-[var(--otzar-accent)] disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>בחר קובץ data.js / JSON ידנית</span>
              </button>
              <button
                type="button"
                disabled={busy || !connected || stats.total === 0}
                onClick={() => void handlePushAll()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-xs font-bold hover:border-[var(--otzar-accent)] disabled:opacity-50"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>סנכרן הכול לענן</span>
              </button>
              <button
                type="button"
                disabled={busy || !connected}
                onClick={() => void handlePullCloud()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-xs font-bold hover:border-[var(--otzar-accent)] disabled:opacity-50"
                title="מושך עדכונים מדסקטופ אחר בלי לדרוס עבודה מקומית חדשה"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                <span>משוך מהענן</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => { void loadSummary(); void loadItems(); }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[var(--otzar-border)] text-xs font-semibold hover:bg-[var(--otzar-bg)]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              {onOpenLabelsForShelf && stats.verified_to_books > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenLabelsForShelf(lastVerifiedLoc?.cabinetCode, lastVerifiedLoc?.shelfNumber)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{lastVerifiedLoc ? `הדפסת מדבקות (${lastVerifiedLoc.cabinetCode}/${lastVerifiedLoc.shelfNumber})` : "הדפסת מדבקות"}</span>
                </button>
              )}
            </div>
          </div>

          {!dataJsExists ? (
            <div className="px-3 py-2 rounded-xl text-xs font-medium border border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-200">
              לא נמצא data.js אוטומטי — ניתן לבחור קובץ ידנית
            </div>
          ) : dataJsPathFound ? (
            <div className="text-[11px] text-[var(--otzar-text-muted)] px-1 truncate" dir="ltr" title={dataJsPathFound}>
              {dataJsPathFound}
            </div>
          ) : null}

          {message && (
            <div className={`px-3 py-2 rounded-xl text-xs font-semibold border ${
              message.kind === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200"
                : "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200"
            }`}>
              {message.text}
            </div>
          )}

          {/* Filters + Target Shelf Selector */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 bg-[var(--otzar-bg)] p-3 rounded-xl border border-[var(--otzar-border-muted)]">
            <div className="md:col-span-3 relative">
              <Search className="w-3.5 h-3.5 absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--otzar-text-muted)]" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => { setSearchQ(e.target.value); setOffset(0); }}
                placeholder="חיפוש ספר, סט, מחבר, מזהה..."
                className="w-full pr-8 pl-2 py-1.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs"
              />
            </div>
            <div className="md:col-span-2">
              <select
                value={shelfFilter}
                onChange={(e) => { setShelfFilter(e.target.value); setOffset(0); }}
                className="w-full px-2 py-1.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs"
              >
                <option value="all">כל מדפי האקסל</option>
                {shelves.map((s) => (
                  <option key={s.legacy_shelf} value={s.legacy_shelf}>
                    {s.legacy_shelf} ({s.pending} ממתינים)
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <select
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setOffset(0); }}
                className="w-full px-2 py-1.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs"
              >
                <option value="pending">ממתינים</option>
                <option value="verified_to_books">אומתו למאגר</option>
                <option value="missing_on_shelf">לא במדף</option>
                <option value="skipped">דולגו</option>
                <option value="all">הכול</option>
              </select>
            </div>
            <div className="md:col-span-2 flex items-center gap-1.5 text-xs font-semibold">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyCandidates}
                  onChange={(e) => { setOnlyCandidates(e.target.checked); setOffset(0); }}
                />
                <span>רק Quiz</span>
              </label>
            </div>
            <div className="md:col-span-3 flex items-center gap-1.5">
              <select
                value={targetCabinetId}
                onChange={(e) => setTargetCabinetId(e.target.value)}
                className="flex-1 min-w-0 px-2 py-1.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs"
                title="ארון יעד לאישור ידני"
              >
                {cabinets.map((c) => (
                  <option key={c.id} value={String(c.id)}>ארון {c.code}</option>
                ))}
              </select>
              <select
                value={targetShelfNum}
                onChange={(e) => setTargetShelfNum(e.target.value)}
                className="w-20 px-2 py-1.5 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs"
                title="מדף יעד לאישור ידני"
              >
                {Array.from({ length: maxShelves }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={String(n)}>מדף {n}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--otzar-text-muted)] px-1">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-semibold">
                <input
                  type="checkbox"
                  checked={applyToSet}
                  onChange={(e) => setApplyToSet(e.target.checked)}
                />
                <span>בבחירת Quiz, החל גם על שאר הכרכים הממתינים באותו סט</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-semibold text-indigo-800 dark:text-indigo-300">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={processorEnabled}
                  onChange={(e) => void handleToggleProcessor(e.target.checked)}
                />
                <span>מחשב זה מעבד בקשות אימות מדף מהמובייל{desktopDeviceId ? ` (${desktopDeviceId})` : ""}</span>
              </label>
            </div>
            <span className="tabular-nums">מוצגות {items.length} מתוך {filteredTotal}</span>
          </div>

          {/* Items list */}
          {stats.total === 0 ? (
            <div className="text-center py-8 text-sm text-[var(--otzar-text-muted)]">
              טבלת האימות ריקה כרגע. לחץ על <strong>״טען / רענן מ-data.js״</strong> כדי לטעון את 1,577 הרשומות המועשרות.
            </div>
          ) : items.length === 0 ? (
            <div className="text-center py-6 text-sm text-[var(--otzar-text-muted)]">אין תוצאות תואמות למסנן הנוכחי.</div>
          ) : (
            <div className="max-h-[480px] overflow-y-auto divide-y divide-[var(--otzar-border-muted)] border border-[var(--otzar-border-muted)] rounded-xl">
              {groupLegacyItemsBySet(items).map((entry) => {
                const renderItemRow = (item: LegacyItemDto, nested = false) => {
                const eb = ENRICH_BADGE[item.enrich_status];
                const vb = VERIFY_BADGE[item.verify_status] || VERIFY_BADGE.pending;
                return (
                  <div key={item.id} className={`${nested ? "p-2.5 pr-5 bg-[var(--otzar-bg)]/40" : "p-3 bg-[var(--otzar-surface)]"} hover:bg-[var(--otzar-bg)]/60 transition-colors flex flex-col gap-2`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">{item.id}</span>
                          <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">{item.legacy_shelf}</span>
                          <strong className="text-sm">{item.title || item.raw_text}</strong>
                          {(item.volume || item.set_global_number != null) && (
                            <span className="text-xs text-[var(--otzar-text-muted)]">
                              {[item.set_name && item.set_name !== item.title ? item.set_name : "", item.volume, item.set_global_number != null ? `#${item.set_global_number}` : ""].filter(Boolean).join(" · ")}
                            </span>
                          )}
                          <span className="text-[11px] text-[var(--otzar-text-muted)]">({item.copies} עותק{item.copies > 1 ? "ים" : ""})</span>
                          {eb && <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${eb.cls}`}>{eb.label}</span>}
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${vb.cls}`}>{vb.label}</span>
                        </div>

                        <div className="text-xs flex flex-wrap gap-x-3 gap-y-0.5 text-[var(--otzar-text-muted)]">
                          <span>מחבר: <strong className="text-[var(--otzar-text)]">{item.author || "—"}</strong></span>
                          {item.publisher && <span>הוצאה: <strong className="text-[var(--otzar-text)]">{item.publisher}</strong></span>}
                          {item.pub_year && <span>שנה: <strong className="text-[var(--otzar-text)]">{item.pub_year}</strong></span>}
                          {item.verified_barcodes.length > 0 && (
                            <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                              ברקודים: {item.verified_barcodes.join(", ")} ({item.cabinet_code}/{item.shelf_number})
                            </span>
                          )}
                        </div>

                        {item.enrich_note && (
                          <div className="text-[11px] text-[var(--otzar-text-muted)] line-clamp-2">{item.enrich_note}</div>
                        )}

                        {item.candidates && (item.candidates.author?.length || item.candidates.publisher?.length) && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {item.candidates.author?.map((cand) => (
                              <button
                                key={`a-${cand}`}
                                type="button"
                                disabled={busy}
                                onClick={() => void runItemAction(item, "update_fields", { author: cand, apply_to_set: applyToSet })}
                                className={`text-[11px] px-2 py-0.5 rounded-full border font-semibold transition-colors ${
                                  item.author === cand
                                    ? "bg-indigo-600 border-indigo-600 text-white"
                                    : "bg-indigo-50 border-indigo-200 text-indigo-800 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:border-indigo-800 dark:text-indigo-200"
                                }`}
                              >
                                מחבר: {cand}
                              </button>
                            ))}
                            {item.candidates.publisher?.map((cand) => (
                              <button
                                key={`p-${cand}`}
                                type="button"
                                disabled={busy}
                                onClick={() => void runItemAction(item, "update_fields", { publisher: cand, apply_to_set: applyToSet })}
                                className={`text-[11px] px-2 py-0.5 rounded-full border font-semibold transition-colors ${
                                  item.publisher === cand
                                    ? "bg-teal-600 border-teal-600 text-white"
                                    : "bg-teal-50 border-teal-200 text-teal-800 hover:bg-teal-100 dark:bg-teal-950/40 dark:border-teal-800 dark:text-teal-200"
                                }`}
                              >
                                הוצאה: {cand}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Manual actions */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {item.verify_status !== "verified_to_books" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runItemAction(item, "verify")}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>נמצא</span>
                          </button>
                        )}
                        {item.verify_status !== "missing_on_shelf" && item.verify_status !== "verified_to_books" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runItemAction(item, "missing")}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-xs font-semibold hover:bg-rose-100 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>לא במדף</span>
                          </button>
                        )}
                        {item.verify_status === "pending" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runItemAction(item, "skip")}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--otzar-border)] text-xs font-semibold hover:bg-[var(--otzar-bg)]"
                          >
                            <SkipForward className="w-3.5 h-3.5" />
                            <span>דלג</span>
                          </button>
                        )}
                        {item.verify_status !== "pending" && item.verify_status !== "verified_to_books" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runItemAction(item, "pending")}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--otzar-border)] text-xs font-semibold hover:bg-[var(--otzar-bg)]"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>החזר לממתין</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
                };
                if (entry.kind === "single") {
                  return renderItemRow(entry.item, false);
                }
                const isSetOpen = Boolean(expandedSetKeys[entry.key]);
                return (
                  <div key={entry.key} className="bg-indigo-50/35 dark:bg-indigo-950/15">
                    <div className="p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-300 shrink-0" />
                          <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">{entry.legacy_shelf}</span>
                          <strong className="text-sm">{entry.set_name}</strong>
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200 tabular-nums">
                            {entry.items.length} כרכים · {entry.totalCopies} עותקים
                          </span>
                          <span className="text-[11px] text-amber-800 dark:text-amber-300 font-semibold tabular-nums">
                            ממתינים: {entry.pendingCount}
                          </span>
                          {entry.verifiedCount > 0 && (
                            <span className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold tabular-nums">
                              אומתו: {entry.verifiedCount}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {entry.pendingCount > 0 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleVerifySetPending(entry.items)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>אשר כרכים ({entry.pendingCount})</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedSetKeys((prev) => ({ ...prev, [entry.key]: !prev[entry.key] }))}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs font-semibold hover:bg-[var(--otzar-bg)]"
                        >
                          {isSetOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          <span>{isSetOpen ? "סגור כרכים" : "פתח כרכים"}</span>
                        </button>
                      </div>
                    </div>
                    {isSetOpen && (
                      <div className="divide-y divide-[var(--otzar-border-muted)] border-t border-[var(--otzar-border-muted)]">
                        {entry.items.map((sub) => renderItemRow(sub, true))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {filteredTotal > pageSize && (
            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - pageSize))}
                className="px-3 py-1 rounded-lg border border-[var(--otzar-border)] disabled:opacity-40"
              >
                הקודם
              </button>
              <span className="tabular-nums text-[var(--otzar-text-muted)]">
                עמוד {Math.floor(offset / pageSize) + 1} / {Math.ceil(filteredTotal / pageSize)}
              </span>
              <button
                type="button"
                disabled={offset + pageSize >= filteredTotal}
                onClick={() => setOffset((o) => o + pageSize)}
                className="px-3 py-1 rounded-lg border border-[var(--otzar-border)] disabled:opacity-40"
              >
                הבא
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};