import React, { useEffect, useState } from "react";
import { CheckCircle2, Mail, Send, AlertTriangle } from "lucide-react";

export const BugReportWebhookSettings: React.FC = () => {
  const [enabled, setEnabled] = useState(false);
  const [desktopNotifyEnabled, setDesktopNotifyEnabled] = useState(true);
  const [url, setUrl] = useState("");
  const [secretInput, setSecretInput] = useState("");
  const [hasSecret, setHasSecret] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/bug-reports/webhook-config")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setEnabled(Boolean(d.enabled));
        setDesktopNotifyEnabled(d.desktopNotifyEnabled !== false);
        setUrl(String(d.url || ""));
        setHasSecret(Boolean(d.hasSecret));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/bug-reports/webhook-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          desktopNotifyEnabled,
          url: url.trim(),
          secret: secretInput.trim() || undefined,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "שגיאה בשמירת הגדרות Webhook");
      setHasSecret(Boolean(d.hasSecret));
      setSecretInput("");
      setMsg({ type: "ok", text: "הגדרות ההתראה למייל נשמרו מקומית בלבד." });
    } catch (err: any) {
      setMsg({ type: "err", text: err?.message || "שגיאה בשמירה" });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setMsg(null);
    try {
      const res = await fetch("/api/bug-reports/webhook-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim() || undefined,
          secret: secretInput.trim() || undefined,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) throw new Error(d.error || "שליחת מייל הבדיקה נכשלה");
      setMsg({ type: "ok", text: d.message || "מייל הבדיקה נשלח בהצלחה!" });
    } catch (err: any) {
      setMsg({ type: "err", text: err?.message || "שגיאה בשליחת מייל בדיקה" });
    } finally {
      setTesting(false);
    }
  };

  if (loading) return null;

  return (
    <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-base">
          <Mail className="w-4 h-4 text-[var(--otzar-accent)]" />
          <span>התראות דיווחים ורעיונות למייל</span>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="accent-[var(--otzar-accent)]"
          />
          <span>הפעל שליחה מיידית</span>
        </label>
      </div>
      <label className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs cursor-pointer">
        <span className="font-semibold">התראת Windows בזמן אמת על באג או רעיון חדש</span>
        <input
          type="checkbox"
          checked={desktopNotifyEnabled}
          onChange={(e) => setDesktopNotifyEnabled(e.target.checked)}
          className="accent-[var(--otzar-accent)]"
        />
      </label>
      <p className="text-xs text-[var(--otzar-text-muted)]">
        נשמר מקומית בלבד (לעולם אינו נשלח ל-Firestore ציבורי או ל-Git). מתאים ל-Google Apps Script Web App.
      </p>

      <div className="grid grid-cols-1 gap-3 text-sm">
        <div>
          <label htmlFor="bug-webhook-url" className="block text-xs font-medium mb-1">
            Webhook URL
          </label>
          <input
            id="bug-webhook-url"
            type="url"
            dir="ltr"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://script.google.com/macros/s/.../exec"
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono text-xs"
          />
        </div>
        <div>
          <label htmlFor="bug-webhook-secret" className="block text-xs font-medium mb-1">
            Secret {hasSecret ? "(שמור מקומית — השאר ריק כדי לשמור את הקיים)" : "(חובה)"}
          </label>
          <input
            id="bug-webhook-secret"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            value={secretInput}
            onChange={(e) => setSecretInput(e.target.value)}
            placeholder={hasSecret ? "••••••••" : "הזן מפתח סודי תואם ל-Apps Script"}
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono text-xs"
          />
        </div>
      </div>

      {msg && (
        <div
          className={
            "flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium border " +
            (msg.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300")
          }
        >
          {msg.type === "ok" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
        >
          {saving ? "שומר..." : "שמור הגדרות"}
        </button>
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={testing || (!url.trim()) || (!secretInput.trim() && !hasSecret)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{testing ? "שולח בדיקה..." : "שלח מייל בדיקה"}</span>
        </button>
      </div>
    </div>
  );
};
