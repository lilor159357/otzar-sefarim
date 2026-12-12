import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Loader2, RotateCcw, ShieldCheck, Sparkles } from "lucide-react";
import { useStrings } from "../../lib/stringsContext.tsx";

interface AiPromptsApiResponse {
  singleBookPrompt: string;
  shelfSetPrompt: string;
  defaultSingleBookPrompt: string;
  defaultShelfSetPrompt: string;
  isSingleBookCustom: boolean;
  isShelfSetCustom: boolean;
}

interface AiPromptsEditorSectionProps {
  onReload?: () => Promise<void>;
}

const normalizeLocal = (s: string) => s.replace(/\r\n/g, "\n").trim();

export const AiPromptsEditorSection: React.FC<AiPromptsEditorSectionProps> = ({ onReload }) => {
  const { t } = useStrings();
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [singlePrompt, setSinglePrompt] = useState("");
  const [shelfPrompt, setShelfPrompt] = useState("");
  const [defaultSingle, setDefaultSingle] = useState("");
  const [defaultShelf, setDefaultShelf] = useState("");
  const [isSingleCustomSaved, setIsSingleCustomSaved] = useState(false);
  const [isShelfCustomSaved, setIsShelfCustomSaved] = useState(false);

  const loadPrompts = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/ai/prompts");
      if (!res.ok) return;
      const data = (await res.json()) as AiPromptsApiResponse;
      setSinglePrompt(data.singleBookPrompt || "");
      setShelfPrompt(data.shelfSetPrompt || "");
      setDefaultSingle(data.defaultSingleBookPrompt || "");
      setDefaultShelf(data.defaultShelfSetPrompt || "");
      setIsSingleCustomSaved(Boolean(data.isSingleBookCustom));
      setIsShelfCustomSaved(Boolean(data.isShelfSetCustom));
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPrompts();
  }, []);

  const singleChangedFromDefault =
    Boolean(defaultSingle) && normalizeLocal(singlePrompt) !== "" && normalizeLocal(singlePrompt) !== normalizeLocal(defaultSingle);
  const shelfChangedFromDefault =
    Boolean(defaultShelf) && normalizeLocal(shelfPrompt) !== "" && normalizeLocal(shelfPrompt) !== normalizeLocal(defaultShelf);

  const applyServerState = (data: AiPromptsApiResponse) => {
    setSinglePrompt(data.singleBookPrompt || "");
    setShelfPrompt(data.shelfSetPrompt || "");
    setDefaultSingle(data.defaultSingleBookPrompt || "");
    setDefaultShelf(data.defaultShelfSetPrompt || "");
    setIsSingleCustomSaved(Boolean(data.isSingleBookCustom));
    setIsShelfCustomSaved(Boolean(data.isShelfSetCustom));
  };

  const handleSave = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/ai/prompts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          singleBookPrompt: singlePrompt,
          shelfSetPrompt: shelfPrompt,
        }),
      });
      const data = (await res.json()) as AiPromptsApiResponse & { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || "שגיאה בשמירת הנחיות ה-AI");
      applyServerState(data);
      setNotice({ ok: true, text: t("settings.aiPromptsSavedNotice") });
      if (onReload) await onReload();
    } catch (err: any) {
      setNotice({ ok: false, text: err?.message || "שגיאה בשמירה" });
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreOne = async (which: "single" | "shelf") => {
    setSaving(true);
    setNotice(null);
    try {
      const payload = which === "single" ? { singleBookPrompt: null } : { shelfSetPrompt: null };
      const res = await fetch("/api/ai/prompts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as AiPromptsApiResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || "שגיאה בשחזור");
      if (which === "single") {
        setSinglePrompt(data.defaultSingleBookPrompt || "");
        setIsSingleCustomSaved(false);
      } else {
        setShelfPrompt(data.defaultShelfSetPrompt || "");
        setIsShelfCustomSaved(false);
      }
      setNotice({ ok: true, text: t("settings.aiPromptsRestoredNotice") });
      if (onReload) await onReload();
    } catch (err: any) {
      setNotice({ ok: false, text: err?.message || "שגיאה בשחזור" });
    } finally {
      setSaving(false);
    }
  };

  const anyCustom = isSingleCustomSaved || isShelfCustomSaved;

  return (
    <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] space-y-4">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-3 text-right cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Sparkles className="w-4 h-4 text-[var(--otzar-accent)] shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold text-base flex flex-wrap items-center gap-2">
              <span>{t("settings.aiPromptsSectionTitle")}</span>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                  anyCustom
                    ? "bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-300/70 dark:border-amber-700/60"
                    : "bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-300/60 dark:border-emerald-700/50"
                }`}
              >
                {anyCustom ? t("settings.aiPromptsStatusCustom") : t("settings.aiPromptsStatusDefault")}
              </span>
            </div>
            <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
              {t("settings.aiPromptsSectionSubtitle")}
            </p>
          </div>
        </div>
        <span className="p-1.5 rounded-lg border border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)] shrink-0">
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {expanded && (
        <div className="space-y-4 pt-2 border-t border-[var(--otzar-border-muted)]">
          <div className="flex items-start gap-2 p-3 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] text-xs text-[var(--otzar-text-muted)]">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{t("settings.aiPromptsSchemaProtectedNotice")}</span>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-xs text-[var(--otzar-text-muted)] py-3">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>טוען הנחיות...</span>
            </div>
          ) : (
            <>
              {/* Single Book Prompt */}
              <div className="space-y-2 p-3.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label htmlFor="ai-prompt-single-book" className="text-xs font-bold">
                      {t("settings.aiPromptsSingleBookLabel")}
                    </label>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                        isSingleCustomSaved || singleChangedFromDefault
                          ? "bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-300/70"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                      }`}
                    >
                      {isSingleCustomSaved || singleChangedFromDefault
                        ? t("settings.aiPromptsStatusCustom")
                        : t("settings.aiPromptsStatusDefault")}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={saving || (!isSingleCustomSaved && !singleChangedFromDefault)}
                    onClick={() => handleRestoreOne("single")}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer disabled:opacity-40 disabled:no-underline disabled:cursor-default"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {t("settings.aiPromptsRestoreDefault")}
                  </button>
                </div>
                <textarea
                  id="ai-prompt-single-book"
                  dir="rtl"
                  rows={6}
                  value={singlePrompt}
                  onChange={(e) => setSinglePrompt(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs leading-relaxed resize-y"
                />
              </div>

              {/* Shelf Set Prompt */}
              <div className="space-y-2 p-3.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label htmlFor="ai-prompt-shelf-set" className="text-xs font-bold">
                      {t("settings.aiPromptsShelfSetLabel")}
                    </label>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                        isShelfCustomSaved || shelfChangedFromDefault
                          ? "bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-300/70"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                      }`}
                    >
                      {isShelfCustomSaved || shelfChangedFromDefault
                        ? t("settings.aiPromptsStatusCustom")
                        : t("settings.aiPromptsStatusDefault")}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={saving || (!isShelfCustomSaved && !shelfChangedFromDefault)}
                    onClick={() => handleRestoreOne("shelf")}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--otzar-accent)] hover:underline cursor-pointer disabled:opacity-40 disabled:no-underline disabled:cursor-default"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {t("settings.aiPromptsRestoreDefault")}
                  </button>
                </div>
                <textarea
                  id="ai-prompt-shelf-set"
                  dir="rtl"
                  rows={8}
                  value={shelfPrompt}
                  onChange={(e) => setShelfPrompt(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs leading-relaxed resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
                >
                  {saving ? t("settings.aiPromptsSavingBtn") : t("settings.aiPromptsSaveBtn")}
                </button>
                {notice && (
                  <span className={`text-xs font-medium ${notice.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"}`}>
                    {notice.text}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
