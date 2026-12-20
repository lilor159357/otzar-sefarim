import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, EyeOff, GitMerge, RefreshCw, RotateCcw, Search } from "lucide-react";
import { hasAuthorHonorificOrGenericPrefix } from "../lib/torahUtils.ts";

export type NormalizationField = "author" | "publisher" | "category";

interface NormalizationItem {
  value: string;
  count: number;
}

interface NormalizationCluster {
  id: string;
  signature: string;
  field: NormalizationField;
  reason: "honorific_diff" | "spelling_punctuation";
  reasonLabel: string;
  suggestedTarget: string;
  totalBooks: number;
  items: NormalizationItem[];
}

interface NormalizationCenterPanelProps {
  onCatalogUpdated?: () => Promise<void> | void;
}

const PRECISION_STORAGE_KEY = "otzar_norm_precision_v1";
const DEFAULT_PRECISION = 88;

const FIELD_TABS: Array<{ id: NormalizationField; label: string; singular: string }> = [
  { id: "author", label: "מחברים", singular: "מחבר" },
  { id: "publisher", label: "הוצאות לאור ומכונים", singular: "הוצאה / מכון" },
  { id: "category", label: "קטגוריות", singular: "קטגוריה" },
];

const PANEL_EXPANDED_KEY = "otzar_norm_panel_expanded_v1";

export const NormalizationCenterPanel: React.FC<NormalizationCenterPanelProps> = ({
  onCatalogUpdated,
}) => {
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PANEL_EXPANDED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PANEL_EXPANDED_KEY, next ? "1" : "0");
      } catch {}
      return next;
    });
  };
  const [field, setField] = useState<NormalizationField>("author");
  const [viewMode, setViewMode] = useState<"clusters" | "all">("clusters");
  const [honorificOnly, setHonorificOnly] = useState(false);
  const [precision, setPrecision] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(PRECISION_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 70 && saved <= 100) return Math.round(saved);
    } catch {}
    return DEFAULT_PRECISION;
  });
  const [searchText, setSearchText] = useState("");
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clusters, setClusters] = useState<NormalizationCluster[]>([]);
  const [allValues, setAllValues] = useState<NormalizationItem[]>([]);
  const [ignoredCount, setIgnoredCount] = useState(0);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Per-cluster target input & selected source values
  const [targetByCluster, setTargetByCluster] = useState<Record<string, string>>({});
  const [selectedByCluster, setSelectedByCluster] = useState<Record<string, string[]>>({});

  // Single-value bulk rename state (in "all" mode)
  const [editingSingleValue, setEditingSingleValue] = useState<string | null>(null);
  const [singleTargetDraft, setSingleTargetDraft] = useState("");

  const loadScan = useCallback(async (activeField: NormalizationField, activePrecision = precision) => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/maintenance/normalization/scan?field=${encodeURIComponent(activeField)}&precision=${encodeURIComponent(String(activePrecision))}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error || "שגיאה בסריקת כפילויות" });
        return;
      }
      const nextClusters: NormalizationCluster[] = Array.isArray(data.clusters) ? data.clusters : [];
      setClusters(nextClusters);
      setAllValues(Array.isArray(data.allValues) ? data.allValues : []);
      setIgnoredCount(Number(data.ignoredCount) || 0);
      const nextTargets: Record<string, string> = {};
      const nextSelected: Record<string, string[]> = {};
      for (const cl of nextClusters) {
        nextTargets[cl.id] = cl.suggestedTarget;
        nextSelected[cl.id] = cl.items.map((x) => x.value);
      }
      setTargetByCluster(nextTargets);
      setSelectedByCluster(nextSelected);
      setEditingSingleValue(null);
      setSingleTargetDraft("");
    } catch {
      setNotice({ kind: "err", text: "תקלת תקשורת בסריקת הנתונים" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(PRECISION_STORAGE_KEY, String(precision));
    } catch {}
  }, [precision]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadScan(field, precision);
    }, 140);
    return () => clearTimeout(timer);
  }, [field, precision, loadScan]);

  const filteredClusters = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return clusters.filter((cl) => {
      if (field === "author" && honorificOnly && cl.reason !== "honorific_diff") return false;
      if (!q) return true;
      return (
        cl.suggestedTarget.toLowerCase().includes(q) ||
        cl.items.some((x) => x.value.toLowerCase().includes(q))
      );
    });
  }, [clusters, field, honorificOnly, searchText]);

  const filteredAllValues = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return allValues;
    return allValues.filter((x) => x.value.toLowerCase().includes(q));
  }, [allValues, searchText]);

  const handleToggleVariant = (clusterId: string, val: string) => {
    setSelectedByCluster((prev) => {
      const cur = new Set(prev[clusterId] || []);
      if (cur.has(val)) cur.delete(val);
      else cur.add(val);
      return { ...prev, [clusterId]: Array.from(cur) };
    });
  };

  const handleMergeCluster = async (cl: NormalizationCluster) => {
    const selected = selectedByCluster[cl.id] || [];
    const targetValue = (targetByCluster[cl.id] ?? cl.suggestedTarget).replace(/\s+/g, " ").trim();
    const fromValues = selected.filter((v) => v.trim() && v.trim() !== targetValue);
    if (!targetValue || fromValues.length === 0) {
      setNotice({ kind: "err", text: "יש לבחור לפחות ערך שונה אחד למיזוג אל שם היעד" });
      return;
    }

    setBusyId(cl.id);
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/normalization/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field: cl.field, fromValues, targetValue }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error || "שגיאה במיזוג הערכים" });
        return;
      }
      setNotice({
        kind: "ok",
        text: `אוחדו בהצלחה ${fromValues.length} וריאציות אל "${targetValue}" (${Number(data.updatedBooks) || 0} ספרים עודכנו).`,
      });
      await loadScan(field);
      await onCatalogUpdated?.();
    } catch {
      setNotice({ kind: "err", text: "תקלת תקשורת בביצוע המיזוג" });
    } finally {
      setBusyId(null);
    }
  };

  const handleIgnoreCluster = async (cl: NormalizationCluster) => {
    setBusyId(`ignore:${cl.id}`);
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/normalization/ignore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ignore",
          field: cl.field,
          values: cl.items.map((x) => x.value),
        }),
      });
      if (res.ok) {
        setClusters((prev) => prev.filter((x) => x.id !== cl.id));
        setIgnoredCount((c) => c + 1);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleResetIgnored = async () => {
    setBusyId("reset-ignored");
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/normalization/ignore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset", field }),
      });
      if (res.ok) {
        await loadScan(field);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRenameSingle = async (fromVal: string) => {
    const targetValue = singleTargetDraft.replace(/\s+/g, " ").trim();
    if (!targetValue || targetValue === fromVal.trim()) return;
    setBusyId(`single:${fromVal}`);
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/normalization/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field, fromValues: [fromVal], targetValue }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error || "שגיאה בעדכון השם" });
        return;
      }
      setNotice({
        kind: "ok",
        text: `הערך "${fromVal}" עודכן ל-"${targetValue}" ב-${Number(data.updatedBooks) || 0} ספרים.`,
      });
      await loadScan(field);
      await onCatalogUpdated?.();
    } finally {
      setBusyId(null);
    }
  };

  const activeFieldMeta = FIELD_TABS.find((t) => t.id === field) || FIELD_TABS[0];

  return (
    <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] space-y-4" dir="rtl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button
          type="button"
          onClick={toggleExpanded}
          aria-expanded={expanded}
          className="text-right cursor-pointer group flex-1 min-w-[220px]"
        >
          <div className="flex flex-wrap items-center gap-2 font-semibold text-base">
            <GitMerge className="w-4 h-4 text-[var(--otzar-accent)] shrink-0" />
            <span className="group-hover:text-[var(--otzar-accent)] transition-colors">מרכז האחדת ערכים וזיהוי כפילויות</span>
            {!loading && (
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                clusters.length > 0
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                  : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
              }`}>
                {clusters.length > 0 ? `${clusters.length} אשכולות` : "ללא כפילויות"}
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--otzar-text-muted)] mt-1">
            איתור ומיזוג כפילויות כתיב, פיסוק והבדלי תארים (כגון הרב/רבי) לרוחב הקטלוג, כולל סנכרון אוטומטי לענן ולמובייל.
          </p>
        </button>
        <div className="flex items-center gap-2 shrink-0">
          {expanded && ignoredCount > 0 && (
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => void handleResetIgnored()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] text-xs font-medium text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>הצג התעלמויות (<span className="tabular-nums">{ignoredCount}</span>)</span>
            </button>
          )}
          {expanded && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadScan(field, precision)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] text-xs font-semibold hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>סרוק מחדש</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleExpanded}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] text-xs font-semibold hover:bg-[var(--otzar-surface)] cursor-pointer"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{expanded ? "קפל" : "פתח"}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-4">
      {/* Field Tabs + View Switcher + Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--otzar-border-muted)] pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {FIELD_TABS.map((tab) => {
            const active = field === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setField(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  active
                    ? "bg-[var(--otzar-accent)] text-white border-[var(--otzar-accent)]"
                    : "border-[var(--otzar-border-muted)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[var(--otzar-border-muted)] overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setViewMode("clusters")}
              className={`px-2.5 py-1.5 font-semibold cursor-pointer ${
                viewMode === "clusters"
                  ? "bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                  : "text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface)]/60"
              }`}
            >
              אשכולות חשודים (<span className="tabular-nums">{clusters.length}</span>)
            </button>
            <button
              type="button"
              onClick={() => setViewMode("all")}
              className={`px-2.5 py-1.5 font-semibold border-s border-[var(--otzar-border-muted)] cursor-pointer ${
                viewMode === "all"
                  ? "bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                  : "text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface)]/60"
              }`}
            >
              כל הערכים (<span className="tabular-nums">{allValues.length}</span>)
            </button>
          </div>
        </div>
      </div>

      {/* Precision Slider Control */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)]/40">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--otzar-text)]">
            <label htmlFor="norm-precision-slider">רמת דיוק בזיהוי</label>
            <span className="px-1.5 py-0.5 rounded bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)] font-bold tabular-nums">
              {precision}%
            </span>
          </div>
          <p className="text-[11px] text-[var(--otzar-text-muted)]">
            {precision === 100
              ? "התאמה מדויקת בלבד (פיסוק, ניקוד והבדלי תארים — ללא דמיון משוער)"
              : precision >= 90
                ? "קפדני — מזהה שגיאות כתיב קלות בלבד עם מינימום התאמות שווא"
                : precision >= 84
                  ? "מאוזן (ברירת מחדל: 88%) — מומלץ לרוב הספריות"
                  : "מורחב — מאתר גם הבדלי כתיב רחבים יותר (כדאי לבדוק לפני מיזוג)"}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <div dir="ltr" className="flex items-center gap-2">
            <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">70%</span>
            <input
              id="norm-precision-slider"
              type="range"
              min={70}
              max={100}
              step={2}
              value={precision}
              onChange={(e) => setPrecision(Number(e.target.value))}
              aria-label="רמת דיוק בזיהוי"
              className="w-36 sm:w-44 accent-[var(--otzar-accent)] cursor-pointer"
            />
            <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">100%</span>
          </div>
          {precision !== DEFAULT_PRECISION && (
            <button
              type="button"
              onClick={() => setPrecision(DEFAULT_PRECISION)}
              className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[11px] font-medium text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
              title="אפס לברירת מחדל (88%)"
            >
              ברירת מחדל
            </button>
          )}
        </div>
      </div>

      {/* Search & Honorific Toggle Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[var(--otzar-text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={`חפש ${activeFieldMeta.singular}...`}
            className="w-full pr-8 pl-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)]/40 text-xs"
          />
        </div>
        {field === "author" && viewMode === "clusters" && (
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--otzar-text)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={honorificOnly}
              onChange={(e) => setHonorificOnly(e.target.checked)}
              className="rounded accent-[var(--otzar-accent)]"
            />
            <span>הצג רק הבדלי תארים (הרב / רבי)</span>
          </label>
        )}
      </div>

      {notice && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            notice.kind === "ok"
              ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200"
              : "border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200"
          }`}
        >
          {notice.kind === "ok" && <Check className="w-4 h-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="space-y-2.5 animate-pulse">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)]/50" />
          ))}
        </div>
      )}

      {/* Clusters Mode */}
      {!loading && viewMode === "clusters" && (
        filteredClusters.length === 0 ? (
          <div className="py-8 px-4 text-center border border-dashed border-[var(--otzar-border-muted)] rounded-xl text-xs text-[var(--otzar-text-muted)] space-y-2">
            <div>
              {clusters.length === 0
                ? `לא נמצאו כפילויות חשודות בתחום ה${activeFieldMeta.label}.`
                : "לא נמצאו אשכולות התואמים לסינון הנוכחי."}
            </div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setViewMode("all")}
                className="px-3 py-1 rounded-lg border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] text-[var(--otzar-text)] font-medium cursor-pointer"
              >
                עיון בכל הערכים לשינוי גורף
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[var(--otzar-border-muted)] border border-[var(--otzar-border-muted)] rounded-xl max-h-[520px] overflow-y-auto">
            {filteredClusters.map((cl) => {
              const targetVal = targetByCluster[cl.id] ?? cl.suggestedTarget;
              const selectedSet = new Set(selectedByCluster[cl.id] || []);
              const checkedDifferentCount = Array.from(selectedSet).filter(
                (v) => v.trim() !== targetVal.trim()
              ).length;
              const isBusy = busyId === cl.id || busyId === `ignore:${cl.id}`;
              const trimmedTarget = targetVal.trim();
              const showTargetHonorificBtns =
                field === "author" &&
                trimmedTarget.length > 0 &&
                !hasAuthorHonorificOrGenericPrefix(trimmedTarget);

              return (
                <div key={cl.id} className="p-3.5 bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface)]/25 transition-colors space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[var(--otzar-text-muted)]">
                      <span className="font-semibold text-[var(--otzar-text)]">{cl.reasonLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{cl.items.length} גרסאות</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{cl.totalBooks} ספרים</span>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleIgnoreCluster(cl)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--otzar-border-muted)] text-[11px] font-medium text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer disabled:opacity-50"
                    >
                      <EyeOff className="w-3 h-3" />
                      <span>התעלם / ערכים שונים</span>
                    </button>
                  </div>

                  {/* Variants table */}
                  <div className="divide-y divide-[var(--otzar-border-muted)]/60 border border-[var(--otzar-border-muted)]/70 rounded-lg bg-[var(--otzar-surface)]/20">
                    {cl.items.map((item) => {
                      const checked = selectedSet.has(item.value);
                      const isTarget = item.value === targetVal;
                      return (
                        <div
                          key={item.value}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                        >
                          <label className="inline-flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleVariant(cl.id, item.value)}
                              className="rounded accent-[var(--otzar-accent)] shrink-0"
                            />
                            <span className="truncate font-medium text-[var(--otzar-text)]">{item.value}</span>
                          </label>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                              {item.count} ספרים
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setTargetByCluster((prev) => ({ ...prev, [cl.id]: item.value }))
                              }
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer transition-colors ${
                                isTarget
                                  ? "border-[var(--otzar-accent)] text-[var(--otzar-accent)] bg-[var(--otzar-accent)]/10"
                                  : "border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                              }`}
                            >
                              {isTarget ? "נבחר כיעד" : "קבע כיעד"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Target & Merge Controls */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="text-xs font-medium text-[var(--otzar-text-muted)] shrink-0">
                      איחוד אל:
                    </span>
                    <input
                      type="text"
                      value={targetVal}
                      onChange={(e) =>
                        setTargetByCluster((prev) => ({ ...prev, [cl.id]: e.target.value }))
                      }
                      className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs font-semibold"
                    />
                    {showTargetHonorificBtns && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setTargetByCluster((prev) => ({ ...prev, [cl.id]: `הרב ${trimmedTarget}` }))
                          }
                          className="px-2 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-xs font-semibold hover:border-[var(--otzar-accent)] hover:text-[var(--otzar-accent)] cursor-pointer"
                        >
                          הרב
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setTargetByCluster((prev) => ({ ...prev, [cl.id]: `רבי ${trimmedTarget}` }))
                          }
                          className="px-2 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-xs font-semibold hover:border-[var(--otzar-accent)] hover:text-[var(--otzar-accent)] cursor-pointer"
                        >
                          רבי
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={isBusy || !trimmedTarget || checkedDifferentCount === 0}
                      onClick={() => void handleMergeCluster(cl)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] text-white text-xs font-semibold cursor-pointer disabled:opacity-45 shrink-0"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>אחד נבחרים</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* All Values Mode (for bulk renaming single entries, adding honorifics, etc.) */}
      {!loading && viewMode === "all" && (
        filteredAllValues.length === 0 ? (
          <div className="py-8 px-4 text-center border border-dashed border-[var(--otzar-border-muted)] rounded-xl text-xs text-[var(--otzar-text-muted)]">
            לא נמצאו ערכים התואמים לחיפוש.
          </div>
        ) : (
          <div className="border border-[var(--otzar-border-muted)] rounded-xl overflow-hidden max-h-[420px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-[var(--otzar-surface)] border-b border-[var(--otzar-border-muted)] sticky top-0 z-10">
                <tr>
                  <th className="text-right px-3 py-2 font-semibold">{activeFieldMeta.singular}</th>
                  <th className="text-left px-3 py-2 font-semibold w-24">ספרים</th>
                  <th className="text-left px-3 py-2 font-semibold w-36">פעולה</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--otzar-border-muted)]">
                {filteredAllValues.slice(0, 250).map((item) => {
                  const isEditing = editingSingleValue === item.value;
                  const trimmedDraft = singleTargetDraft.trim();
                  const showSingleHonorificBtns =
                    field === "author" &&
                    trimmedDraft.length > 0 &&
                    !hasAuthorHonorificOrGenericPrefix(trimmedDraft);
                  return (
                    <tr key={item.value} className="hover:bg-[var(--otzar-surface)]/30">
                      <td className="px-3 py-2 font-medium">
                        {isEditing ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={singleTargetDraft}
                              onChange={(e) => setSingleTargetDraft(e.target.value)}
                              className="flex-1 min-w-[160px] px-2 py-1 rounded border border-[var(--otzar-accent)] bg-[var(--otzar-bg)] text-xs font-semibold"
                            />
                            {showSingleHonorificBtns && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setSingleTargetDraft(`הרב ${trimmedDraft}`)}
                                  className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] font-semibold hover:border-[var(--otzar-accent)] cursor-pointer"
                                >
                                  הרב
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSingleTargetDraft(`רבי ${trimmedDraft}`)}
                                  className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] font-semibold hover:border-[var(--otzar-accent)] cursor-pointer"
                                >
                                  רבי
                                </button>
                              </>
                            )}
                          </div>
                        ) : (
                          <span>{item.value}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-left text-[var(--otzar-text-muted)] tabular-nums">
                        {item.count}
                      </td>
                      <td className="px-3 py-2 text-left">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyId !== null || !trimmedDraft || trimmedDraft === item.value}
                              onClick={() => void handleRenameSingle(item.value)}
                              className="px-2.5 py-1 rounded bg-[var(--otzar-accent)] text-white font-semibold cursor-pointer disabled:opacity-45"
                            >
                              שמור
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSingleValue(null);
                                setSingleTargetDraft("");
                              }}
                              className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] cursor-pointer"
                            >
                              ביטול
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSingleValue(item.value);
                              setSingleTargetDraft(item.value);
                            }}
                            className="px-2.5 py-1 rounded border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] font-medium cursor-pointer"
                          >
                            שנה שם גורף
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredAllValues.length > 250 && (
              <div className="px-3 py-2 text-[11px] text-[var(--otzar-text-muted)] bg-[var(--otzar-surface)]/40 border-t border-[var(--otzar-border-muted)]">
                מוצגים 250 הערכים המובילים — סנן בחיפוש כדי להגיע לערכים נוספים.
              </div>
            )}
          </div>
        )
      )}
        </div>
      )}
    </div>
  );
};
