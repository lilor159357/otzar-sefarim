import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, ListOrdered, MapPinOff, Pencil, RefreshCw, RotateCcw, Trash2 } from "lucide-react";

interface UnassignedBookItem {
  barcode: string;
  title: string;
  set_name: string;
  sub_series: string;
  volume: string;
  created_at: string;
}

interface DuplicateCopyItem {
  barcode: string;
  cabinet_code: string | null;
  shelf_number: number | null;
  created_at: string;
  status: string;
}

interface DuplicateGroupItem {
  groupKey: string;
  title: string;
  set_name: string;
  sub_series: string;
  volume: string;
  set_global_number: number | null;
  coverage_range: string;
  sameShelf: boolean;
  copies: DuplicateCopyItem[];
}

interface PartialGnSetItem {
  setName: string;
  total: number;
  withGlobalNumber: number;
  missingGlobalNumber: number;
  sampleMissingBarcodes: string[];
}

interface DataQualityReport {
  unassignedBooks: UnassignedBookItem[];
  duplicateGroups: DuplicateGroupItem[];
  ignoredDuplicateCount: number;
  partialGlobalNumberSets: PartialGnSetItem[];
}

interface DataQualityPanelProps {
  onOpenBookByBarcode: (barcode: string, edit?: boolean) => void;
  onCatalogUpdated: () => Promise<void> | void;
}

type SectionTab = "duplicates" | "unassigned" | "partial_gn";

export const DataQualityPanel: React.FC<DataQualityPanelProps> = ({
  onOpenBookByBarcode,
  onCatalogUpdated,
}) => {
  const [report, setReport] = useState<DataQualityReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<SectionTab>("duplicates");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDeleteBarcode, setConfirmDeleteBarcode] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/maintenance/data-quality");
      if (!res.ok) throw new Error("שגיאה בטעינת דוח איכות הנתונים");
      const data = (await res.json()) as DataQualityReport;
      setReport(data);
    } catch (e: any) {
      setNotice({ kind: "err", text: e?.message || "שגיאה בטעינת הדוח" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleIgnoreDuplicate = async (groupKey: string) => {
    setBusyKey(groupKey);
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/data-quality/ignore-duplicate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupKey }),
      });
      if (!res.ok) throw new Error("שגיאה בשמירת האישור");
      setNotice({ kind: "ok", text: "הקבוצה סומנה כעותקים נוספים מאושרים ותוסתר מבדיקות עתידיות." });
      await loadReport();
    } catch (e: any) {
      setNotice({ kind: "err", text: e?.message || "שגיאה" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestoreIgnored = async () => {
    setBusyKey("__restore__");
    setNotice(null);
    try {
      const res = await fetch("/api/maintenance/data-quality/restore-ignored", { method: "POST" });
      if (!res.ok) throw new Error("שגיאה בשחזור");
      setNotice({ kind: "ok", text: "כל קבוצות הכפילויות שאושרו הוחזרו להצגה." });
      await loadReport();
    } catch (e: any) {
      setNotice({ kind: "err", text: e?.message || "שגיאה" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteCopy = async (barcode: string) => {
    setBusyKey(barcode);
    setNotice(null);
    try {
      const res = await fetch(`/api/books/${encodeURIComponent(barcode)}`, { method: "DELETE" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "שגיאה בהעברת העותק לסל המחזור");
      }
      setConfirmDeleteBarcode(null);
      setNotice({ kind: "ok", text: `עותק #${barcode} הועבר לסל המחזור.` });
      await loadReport();
      await onCatalogUpdated();
    } catch (e: any) {
      setNotice({ kind: "err", text: e?.message || "שגיאה במחיקת עותק" });
    } finally {
      setBusyKey(null);
    }
  };

  const dupCount = report?.duplicateGroups.length ?? 0;
  const unCount = report?.unassignedBooks.length ?? 0;
  const gnCount = report?.partialGlobalNumberSets.length ?? 0;

  return (
    <div className="p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 font-semibold text-sm">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>כפילויות, ספרים ללא ארון ומספור חלקי (קריאה ואישור ידני בלבד)</span>
          </div>
          <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
            שום ספר לא נמחק או משתנה אוטומטית — כל פעולה דורשת אישור ידני מפורש.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(report?.ignoredDuplicateCount ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => void handleRestoreIgnored()}
              disabled={busyKey === "__restore__"}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs border border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer tabular-nums"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              הצג {report?.ignoredDuplicateCount} מאושרים
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadReport()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            רענן דוח
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`text-xs font-medium px-3 py-2 rounded-lg border ${
            notice.kind === "ok"
              ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200"
              : "border-red-300 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] w-fit text-xs">
        {[
          { id: "duplicates" as SectionTab, label: `כפילויות חשודות (${dupCount})`, icon: Copy },
          { id: "unassigned" as SectionTab, label: `ללא ארון (${unCount})`, icon: MapPinOff },
          { id: "partial_gn" as SectionTab, label: `מספור כללי חלקי (${gnCount})`, icon: ListOrdered },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium cursor-pointer tabular-nums ${
                active
                  ? "bg-[var(--otzar-accent)] text-white"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading && !report ? (
        <div className="py-6 text-center text-xs text-[var(--otzar-text-muted)]">סורק את המאגר...</div>
      ) : activeTab === "duplicates" ? (
        dupCount === 0 ? (
          <div className="py-5 text-center text-xs text-[var(--otzar-text-muted)]">אין קבוצות כפילות פתוחות כרגע.</div>
        ) : (
          <div className="max-h-[420px] overflow-y-auto divide-y divide-[var(--otzar-border-muted)] rounded-lg border border-[var(--otzar-border-muted)]">
            {report!.duplicateGroups.map((g) => (
              <div key={g.groupKey} className="p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold flex flex-wrap items-center gap-1.5">
                    <span>{g.title}</span>
                    {g.sub_series && <span className="text-[var(--otzar-text-muted)] font-normal">· {g.sub_series}</span>}
                    {g.volume && <span className="text-[var(--otzar-text-muted)] font-normal">({g.volume})</span>}
                    {g.coverage_range && <span className="text-[var(--otzar-text-muted)] font-normal">[{g.coverage_range}]</span>}
                    {g.sameShelf && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 text-[10px] font-bold">
                        אותו מדף
                      </span>
                    )}
                    <span className="text-[var(--otzar-text-muted)] font-normal tabular-nums">({g.copies.length} עותקים)</span>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === g.groupKey}
                    onClick={() => void handleIgnoreDuplicate(g.groupKey)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-400/70 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-medium cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-3 h-3" />
                    אשר כעותק נוסף
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {g.copies.map((c) => (
                    <div
                      key={c.barcode}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[var(--otzar-surface)] border border-[var(--otzar-border-muted)]"
                    >
                      <span className="font-mono font-bold tabular-nums">#{c.barcode}</span>
                      <span className="text-[var(--otzar-text-muted)] tabular-nums">
                        {c.cabinet_code ? `ארון ${c.cabinet_code} · מדף ${c.shelf_number ?? "-"}` : "ללא ארון"}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenBookByBarcode(c.barcode, true)}
                        className="p-0.5 text-[var(--otzar-accent)] hover:underline cursor-pointer"
                        title="ערוך ספר"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      {confirmDeleteBarcode === c.barcode ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busyKey === c.barcode}
                            onClick={() => void handleDeleteCopy(c.barcode)}
                            className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold cursor-pointer"
                          >
                            מחק
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBarcode(null)}
                            className="px-1 py-0.5 text-[10px] text-[var(--otzar-text-muted)] cursor-pointer"
                          >
                            בטל
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBarcode(c.barcode)}
                          className="p-0.5 text-[var(--otzar-text-muted)] hover:text-red-600 cursor-pointer"
                          title="העבר עותק לסל המחזור"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeTab === "unassigned" ? (
        unCount === 0 ? (
          <div className="py-5 text-center text-xs text-[var(--otzar-text-muted)]">לכל הספרים במאגר משויך ארון.</div>
        ) : (
          <div className="max-h-[340px] overflow-y-auto divide-y divide-[var(--otzar-border-muted)] rounded-lg border border-[var(--otzar-border-muted)]">
            {report!.unassignedBooks.map((b) => (
              <div key={b.barcode} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0 truncate">
                  <span className="font-mono font-bold tabular-nums text-[var(--otzar-accent)] ml-2">#{b.barcode}</span>
                  <span className="font-semibold">{b.title}</span>
                  {b.sub_series && <span className="text-[var(--otzar-text-muted)] mr-1">· {b.sub_series}</span>}
                  {b.volume && <span className="text-[var(--otzar-text-muted)] mr-1">({b.volume})</span>}
                </div>
                <button
                  type="button"
                  onClick={() => onOpenBookByBarcode(b.barcode, true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--otzar-border)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)] font-medium cursor-pointer shrink-0"
                >
                  <Pencil className="w-3 h-3" />
                  שייך ארון / ערוך
                </button>
              </div>
            ))}
          </div>
        )
      ) : gnCount === 0 ? (
        <div className="py-5 text-center text-xs text-[var(--otzar-text-muted)]">אין סטים עם מספור כללי חלקי.</div>
      ) : (
        <div className="max-h-[380px] overflow-y-auto divide-y divide-[var(--otzar-border-muted)] rounded-lg border border-[var(--otzar-border-muted)]">
          {report!.partialGlobalNumberSets.map((s) => (
            <div key={s.setName} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold">{s.setName}</div>
                <div className="text-[var(--otzar-text-muted)] tabular-nums">
                  חסר מס׳ בסט ב-{s.missingGlobalNumber} מתוך {s.total} כרכים ({s.withGlobalNumber} ממוספרים)
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {s.sampleMissingBarcodes.map((bc) => (
                  <button
                    key={bc}
                    type="button"
                    onClick={() => onOpenBookByBarcode(bc, true)}
                    className="px-2 py-0.5 rounded bg-[var(--otzar-surface)] border border-[var(--otzar-border-muted)] font-mono tabular-nums text-[var(--otzar-accent)] hover:underline cursor-pointer"
                    title="פתח כרך לעריכה"
                  >
                    #{bc}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
