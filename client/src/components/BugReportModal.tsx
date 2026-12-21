import React, { useEffect, useRef, useState } from "react";
import {
  Bug,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  RotateCcw,
  ExternalLink,
  ImagePlus,
  Lightbulb,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import {
  formatReportContextText,
  formatReportFixPrompt,
  type BugReportListItem,
  type BugReportType,
} from "../../../shared/torah/bugReportUtils.ts";
import { getBugContextSnapshot } from "../lib/bugReportContext.ts";
import {
  compressImageToJpegDataUrl,
  extractImageFileFromPasteEvent,
} from "../lib/imagePasteCompress.ts";

interface BugReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmittedToast?: (msg: string) => void;
  isAdmin?: boolean;
  appVersion?: string;
  activeTab?: string;
  openBookBarcode?: string | null;
  lastSearchQuery?: string | null;
  totalBooks?: number;
  totalCabinets?: number;
  initialTab?: "compose" | "sent";
  focusReportId?: string | null;
  initialScreenshot?: string | null;
  capturedScreenshotNonce?: number;
  isHiddenForCapture?: boolean;
  canNavigateCapture?: boolean;
  onRequestNavigateCapture?: () => void;
}

function statusPill(label: string, status: string) {
  const cls =
    status === "sent" || status === "processed"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
      : status === "failed"
      ? "bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300"
      : status === "disabled"
      ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
      : "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300";
  const he =
    status === "sent"
      ? "נשלח"
      : status === "processed"
      ? "טופל"
      : status === "failed"
      ? "נכשל"
      : status === "disabled"
      ? "כבוי"
      : status === "open"
      ? "פתוח"
      : "ממתין";
  return (
    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${cls}`}>
      {label}: {he}
    </span>
  );
}

export const BugReportModal: React.FC<BugReportModalProps> = ({
  isOpen,
  onClose,
  onSubmittedToast,
  isAdmin = false,
  appVersion = "",
  activeTab,
  openBookBarcode,
  lastSearchQuery,
  totalBooks = 0,
  totalCabinets = 0,
  initialTab = "compose",
  focusReportId = null,
  initialScreenshot = null,
  capturedScreenshotNonce = 0,
  isHiddenForCapture = false,
  canNavigateCapture = false,
  onRequestNavigateCapture,
}) => {
  const [modalTab, setModalTab] = useState<"compose" | "sent">(initialTab);
  const [reportType, setReportType] = useState<BugReportType>("bug");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("פענוח AI");
  const [description, setDescription] = useState("");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [screenshotBase64, setScreenshotBase64] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Admin sent reports list
  const [reports, setReports] = useState<BugReportListItem[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [triageFilter, setTriageFilter] = useState<"open" | "resolved" | "all">("open");
  const [triageBusyId, setTriageBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastAppliedShotNonceRef = useRef<number>(0);

  useEffect(() => {
    if (isOpen) {
      setModalTab(isAdmin && initialTab === "sent" ? "sent" : "compose");
      if (focusReportId) {
        setTriageFilter("all");
      }
    }
  }, [isOpen, initialTab, focusReportId, isAdmin]);

  useEffect(() => {
    if (capturedScreenshotNonce > 0 && capturedScreenshotNonce !== lastAppliedShotNonceRef.current) {
      lastAppliedShotNonceRef.current = capturedScreenshotNonce;
      if (initialScreenshot) {
        setScreenshotBase64(initialScreenshot);
        setImageError(null);
      }
    }
  }, [capturedScreenshotNonce, initialScreenshot]);

  useEffect(() => {
    if (!isOpen || modalTab !== "sent" || !focusReportId || reports.length === 0) return;
    const el = document.getElementById(`bug-report-card-${focusReportId}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [isOpen, modalTab, focusReportId, reports]);

  const loadReports = async () => {
    if (!isAdmin) return;
    setLoadingReports(true);
    try {
      const res = await fetch("/api/bug-reports");
      if (res.ok) {
        const d = await res.json();
        setReports(Array.isArray(d.reports) ? d.reports : []);
      }
    } catch {}
    finally {
      setLoadingReports(false);
    }
  };

  useEffect(() => {
    if (isOpen && modalTab === "sent" && isAdmin) {
      void loadReports();
    }
  }, [isOpen, modalTab, isAdmin]);

  if (!isOpen || isHiddenForCapture) return null;

  const isIdea = reportType === "idea";

  const handleImageFile = async (file: File | Blob) => {
    setImageError(null);
    setCompressing(true);
    try {
      const compressed = await compressImageToJpegDataUrl(file);
      setScreenshotBase64(compressed);
    } catch (err: any) {
      setImageError(err?.message || "שגיאה בדחיסת התמונה");
    } finally {
      setCompressing(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const file = extractImageFileFromPasteEvent(e);
    if (file) {
      e.preventDefault();
      void handleImageFile(file);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;

    setSubmitting(true);
    setSubmitError(null);

    const ctxSnap = getBugContextSnapshot();
    const resolvedTab = activeTab || ctxSnap.activeTab;
    const resolvedBarcode = openBookBarcode ?? ctxSnap.openBookBarcode;
    const resolvedSearch = lastSearchQuery ?? ctxSnap.lastSearchQuery;

    const contextText = includeDiagnostics
      ? formatReportContextText({
          appVersion,
          platform: "Desktop",
          activeTab: resolvedTab,
          openBookBarcode: resolvedBarcode,
          lastSearchQuery: resolvedSearch,
          screen: `${window.innerWidth}x${window.innerHeight}`,
          counts: `${totalBooks} ספרים, ${totalCabinets} ארונות`,
          errors: ctxSnap.errors,
        })
      : "";

    const diagnosticsObj = includeDiagnostics
      ? {
          app_version: appVersion,
          user_agent: navigator.userAgent,
          platform: navigator.platform,
          screen_resolution: `${window.innerWidth}x${window.innerHeight}`,
          active_tab: resolvedTab,
          open_book_barcode: resolvedBarcode,
          last_search_query: resolvedSearch,
          total_books: totalBooks,
          total_cabinets: totalCabinets,
          time: new Date().toISOString(),
        }
      : {};

    try {
      const res = await fetch("/api/bug-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType,
          title: title.trim(),
          description: description.trim(),
          category,
          contextText,
          diagnostics: diagnosticsObj,
          screenshotBase64: screenshotBase64 || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "שגיאה בשמירת הדיווח");
      }

      setTitle("");
      setDescription("");
      setScreenshotBase64(null);
      setImageError(null);
      onClose();
      onSubmittedToast?.("נשמר ונשלח ברקע");
    } catch (err: any) {
      setSubmitError(err?.message || "שגיאה בשמירת הדיווח המקומי");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleTriage = async (r: BugReportListItem) => {
    const nextStatus = r.triageStatus === "resolved" ? "open" : "resolved";
    setTriageBusyId(r.reportId);
    try {
      const res = await fetch(`/api/bug-reports/${encodeURIComponent(r.reportId)}/triage`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ triageStatus: nextStatus }),
      });
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        setReports((prev) =>
          prev.map((item) =>
            item.reportId === r.reportId
              ? { ...item, triageStatus: nextStatus, resolvedAt: d.resolvedAt ?? (nextStatus === "resolved" ? new Date().toISOString() : null) }
              : item
          )
        );
      }
    } catch {}
    finally {
      setTriageBusyId(null);
    }
  };

  const openReportsCount = reports.filter((r) => r.triageStatus !== "resolved").length;
  const resolvedReportsCount = reports.filter((r) => r.triageStatus === "resolved").length;
  const filteredReports = reports.filter((r) => {
    if (triageFilter === "open") return r.triageStatus !== "resolved";
    if (triageFilter === "resolved") return r.triageStatus === "resolved";
    return true;
  });

  const handleCopyPrompt = async (r: BugReportListItem) => {
    try {
      await navigator.clipboard.writeText(formatReportFixPrompt(r));
      setCopiedId(r.reportId);
      setTimeout(() => setCopiedId((prev) => (prev === r.reportId ? null : prev)), 2000);
    } catch {}
  };

  return (
    <div
      onPaste={handlePaste}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
    >
      <div
        dir="rtl"
        className="bg-[var(--otzar-surface)] border border-[var(--otzar-border)] rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col text-right text-[var(--otzar-text)] overflow-hidden"
      >
        <div className="shrink-0 flex items-center justify-between border-b border-[var(--otzar-border-muted)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div
              className={
                "p-2 rounded-xl " +
                (isIdea
                  ? "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                  : "bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-400")
              }
            >
              {isIdea ? <Lightbulb className="w-5 h-5" /> : <Bug className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="font-bold text-base">
                {modalTab === "sent"
                  ? "דיווחים ורעיונות שנשלחו"
                  : isIdea
                  ? "שליחת רעיון / שיפור"
                  : "דיווח על באג / תקלה"}
              </h2>
              <p className="text-[11px] text-[var(--otzar-text-muted)]">
                נשמר מקומית מיד ונשלח ברקע · קיצור: Ctrl+Shift+B · הדבק צילום מסך עם Ctrl+V
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="p-1.5 rounded-lg text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isAdmin && (
          <div className="shrink-0 flex items-center gap-1 px-5 pt-3 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)]">
            <button
              type="button"
              onClick={() => setModalTab("compose")}
              className={
                "px-3.5 py-2 text-xs font-bold rounded-t-lg cursor-pointer " +
                (modalTab === "compose"
                  ? "bg-[var(--otzar-surface)] text-[var(--otzar-accent)] border border-b-0 border-[var(--otzar-border-muted)]"
                  : "text-[var(--otzar-text-muted)]")
              }
            >
              דיווח חדש
            </button>
            <button
              type="button"
              onClick={() => setModalTab("sent")}
              className={
                "px-3.5 py-2 text-xs font-bold rounded-t-lg cursor-pointer " +
                (modalTab === "sent"
                  ? "bg-[var(--otzar-surface)] text-[var(--otzar-accent)] border border-b-0 border-[var(--otzar-border-muted)]"
                  : "text-[var(--otzar-text-muted)]")
              }
            >
              דיווחים שנשלחו
            </button>
          </div>
        )}

        {modalTab === "compose" ? (
          <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-4">
            {/* Bug vs Idea selector */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)]">
              <button
                type="button"
                onClick={() => setReportType("bug")}
                className={
                  "flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors " +
                  (!isIdea
                    ? "bg-red-600 text-white shadow-xs"
                    : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]")
                }
              >
                <Bug className="w-4 h-4" />
                <span>באג / תקלה</span>
              </button>
              <button
                type="button"
                onClick={() => setReportType("idea")}
                className={
                  "flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors " +
                  (isIdea
                    ? "bg-amber-500 text-white shadow-xs"
                    : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]")
                }
              >
                <Lightbulb className="w-4 h-4" />
                <span>רעיון / שיפור</span>
              </button>
            </div>

            {submitError && (
              <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
                {submitError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="desktop-bug-title" className="block text-xs font-semibold mb-1">
                  {isIdea ? "כותרת הרעיון *" : "כותרת התקלה *"}
                </label>
                <input
                  id="desktop-bug-title"
                  type="text"
                  required
                  autoFocus
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isIdea ? "למשל: הוספת סינון לפי מחבר במדבקות" : "למשל: שגיאה בעת פתיחת חלון מיקום"}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-sm"
                />
              </div>
              <div>
                <label htmlFor="desktop-bug-category" className="block text-xs font-semibold mb-1">
                  קטגוריה
                </label>
                <select
                  id="desktop-bug-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-sm"
                >
                  <option value="פענוח AI">פענוח AI וצילום</option>
                  <option value="חיפוש ואיתור">חיפוש ואיתור</option>
                  <option value="השאלות והחזרות">השאלות והחזרות</option>
                  <option value="מפה וארונות">מפה וארונות</option>
                  <option value="מדבקות וייצוא">מדבקות וייצוא</option>
                  <option value="סנכרון וענן">סנכרון וענן</option>
                  <option value="כללי">כללי / ממשק</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="desktop-bug-desc" className="block text-xs font-semibold mb-1">
                {isIdea ? "פירוט הרעיון ומה זה יפתור" : "תיאור וצעדים לשחזור"}
              </label>
              <textarea
                id="desktop-bug-desc"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={isIdea ? "תאר את השיפור המבוקש ואיך תרצה שהוא יעבוד..." : "מה ניסית לעשות, ומה קרה בפועל?"}
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-sm resize-y"
              />
            </div>

            {/* Screenshot paste/upload */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">צילום מסך (אופציונלי — הדבק Ctrl+V, בחר קובץ או צלם)</span>
                <div className="flex flex-wrap items-center gap-2">
                  {canNavigateCapture && onRequestNavigateCapture && (
                    <button
                      type="button"
                      onClick={onRequestNavigateCapture}
                      disabled={compressing}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-accent)]/40 bg-[var(--otzar-accent)]/10 text-xs font-semibold text-[var(--otzar-accent)] hover:bg-[var(--otzar-accent)]/15 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>עבור למסך אחר וצלם</span>
                    </button>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImageFile(f);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={compressing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs font-semibold hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                    <span>{compressing ? "דוחס תמונה..." : "צרף תמונה"}</span>
                  </button>
                </div>
              </div>
              {imageError && <div className="text-xs text-red-600">{imageError}</div>}
              {screenshotBase64 && (
                <div className="relative inline-block rounded-lg border border-[var(--otzar-border-muted)] overflow-hidden bg-[var(--otzar-bg)]">
                  <img src={screenshotBase64} alt="תצוגה מקדימה" className="max-h-36 object-contain" />
                  <button
                    type="button"
                    onClick={() => setScreenshotBase64(null)}
                    aria-label="הסר תמונה"
                    title="הסר צילום"
                    className="absolute top-1.5 left-1.5 p-1 rounded-full bg-black/75 text-white hover:bg-black cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs text-[var(--otzar-text-muted)]">
              <input
                type="checkbox"
                id="includeDiag"
                checked={includeDiagnostics}
                onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                className="rounded accent-[var(--otzar-accent)] cursor-pointer"
              />
              <label htmlFor="includeDiag" className="cursor-pointer select-none">
                צרף הקשר אוטומטי ({appVersion ? `${appVersion}, ` : ""}טאב פעיל, ברקוד פתוח, חיפוש ושגיאות אחרונות — ללא PII/סודות)
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--otzar-border-muted)]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-[var(--otzar-border-muted)] text-sm font-medium hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
              >
                ביטול
              </button>
              <button
                type="submit"
                disabled={submitting || !title.trim() || compressing}
                className={
                  "inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-white text-sm font-bold shadow-sm cursor-pointer disabled:opacity-50 " +
                  (isIdea ? "bg-amber-500 hover:bg-amber-600" : "bg-red-600 hover:bg-red-700")
                }
              >
                <Send className="w-4 h-4" />
                <span>{submitting ? "שומר..." : isIdea ? "שלח רעיון" : "שלח דיווח תקלה"}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="overflow-y-auto p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
                {reports.length} דיווחים (מקומי + Firestore)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={flushing}
                  onClick={async () => {
                    setFlushing(true);
                    try {
                      await fetch("/api/bug-reports/flush", { method: "POST" });
                      await loadReports();
                    } finally {
                      setFlushing(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] text-xs font-semibold hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${flushing ? "animate-spin" : ""}`} />
                  <span>נסה לשלוח ממתינים</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["open", `פתוחים (${openReportsCount})`],
                  ["resolved", `טופלו (${resolvedReportsCount})`],
                  ["all", `הכול (${reports.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTriageFilter(key)}
                  className={
                    "px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer " +
                    (triageFilter === key
                      ? "bg-[var(--otzar-accent)] text-white border-[var(--otzar-accent)]"
                      : "border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)]")
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            {loadingReports ? (
              <div className="py-8 text-center text-sm text-[var(--otzar-text-muted)]">טוען דיווחים...</div>
            ) : filteredReports.length === 0 ? (
              <div className="py-8 text-center text-sm text-[var(--otzar-text-muted)]">
                {triageFilter === "open" ? "אין דיווחים פתוחים." : triageFilter === "resolved" ? "אין דיווחים שסומנו כטופלו." : "לא נמצאו דיווחים שנשלחו."}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredReports.map((r) => (
                  <div
                    key={r.reportId}
                    id={`bug-report-card-${r.reportId}`}
                    className={
                      "p-3.5 rounded-xl border bg-[var(--otzar-bg)] space-y-2 " +
                      (focusReportId === r.reportId
                        ? "border-[var(--otzar-accent)] ring-2 ring-[var(--otzar-accent)]/30"
                        : r.triageStatus === "resolved"
                        ? "border-emerald-300/60 dark:border-emerald-900/60 opacity-85"
                        : "border-[var(--otzar-border-muted)]")
                    }
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${r.reportType === "idea" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"}`}>
                            {r.reportType === "idea" ? "רעיון" : "באג"}
                          </span>
                          <span className="font-bold text-sm">{r.title}</span>
                          <span className="text-[11px] text-[var(--otzar-text-muted)]">· {r.category}</span>
                        </div>
                        <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                          {r.platform} {r.appVersion ? `(${r.appVersion})` : ""} · {r.createdAt ? new Date(r.createdAt).toLocaleString("he-IL") : ""}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {statusPill("Firestore", r.firestoreStatus)}
                        {statusPill("מייל", r.emailStatus)}
                      </div>
                    </div>

                    {r.description && (
                      <p className="text-xs whitespace-pre-wrap text-[var(--otzar-text)]">{r.description}</p>
                    )}

                    {r.lastError && (
                      <div className="text-[11px] text-red-600 font-mono" dir="ltr">{r.lastError}</div>
                    )}

                    {r.screenshotBase64 && (
                      <img
                        src={r.screenshotBase64}
                        alt="צילום דיווח"
                        className="max-h-24 rounded border border-[var(--otzar-border-muted)] object-contain"
                      />
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={triageBusyId === r.reportId}
                        onClick={() => void handleToggleTriage(r)}
                        className={
                          "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer disabled:opacity-50 " +
                          (r.triageStatus === "resolved"
                            ? "border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)]"
                            : "border-emerald-400 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300")
                        }
                      >
                        {r.triageStatus === "resolved" ? <RotateCcw className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                        <span>{triageBusyId === r.reportId ? "מעדכן..." : r.triageStatus === "resolved" ? "החזר לפתוח" : "סמן כטופל"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyPrompt(r)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] text-[11px] font-semibold hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                      >
                        {copiedId === r.reportId ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === r.reportId ? "הועתק!" : "העתק פרומפט לתיקון"}</span>
                      </button>
                      {r.githubIssueUrl && (
                        <a
                          href={r.githubIssueUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] text-[11px] font-semibold text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface-alt)]"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>פתח GitHub Issue</span>
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
