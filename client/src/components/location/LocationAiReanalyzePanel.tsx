import React from "react";
import { Check, RefreshCw, Send, Sparkles, Upload } from "lucide-react";
import type { BookImageMeta } from "../../types.ts";
import { getAdminToken } from "../../lib/adminSession.ts";
import type { ProposedDiffItem } from "./locationTypes.ts";

interface ExtraImageItem {
  base64: string;
  mimeType: string;
  previewUrl: string;
}

interface LocationAiReanalyzePanelProps {
  barcode: string;
  savedImages: BookImageMeta[];
  loadingImages: boolean;
  extraFiles: ExtraImageItem[];
  extraFileInputRef: React.RefObject<HTMLInputElement | null>;
  onExtraFilesSelected: (files: FileList | null) => void;
  onClearExtraFiles: () => void;
  aiPrompt: string;
  onAiPromptChange: (val: string) => void;
  saveExtraImages: boolean;
  onSaveExtraImagesChange: (checked: boolean) => void;
  sendingToQueue: boolean;
  aiReanalyzing: boolean;
  onSendToQueue: () => void;
  onAiReanalyze: () => void;
  reanalyzeNotice: string | null;
  reanalyzeError: string | null;
  proposedDiff: ProposedDiffItem[] | null;
  onToggleAllProposedDiff: () => void;
  onToggleProposedDiffItem: (idx: number, selected: boolean) => void;
  onApplyProposedDiff: () => void;
  onClose: () => void;
}

export const LocationAiReanalyzePanel: React.FC<LocationAiReanalyzePanelProps> = ({
  barcode,
  savedImages,
  loadingImages,
  extraFiles,
  extraFileInputRef,
  onExtraFilesSelected,
  onClearExtraFiles,
  aiPrompt,
  onAiPromptChange,
  saveExtraImages,
  onSaveExtraImagesChange,
  sendingToQueue,
  aiReanalyzing,
  onSendToQueue,
  onAiReanalyze,
  reanalyzeNotice,
  reanalyzeError,
  proposedDiff,
  onToggleAllProposedDiff,
  onToggleProposedDiffItem,
  onApplyProposedDiff,
  onClose,
}) => {
  return (
    <div className="p-4 rounded-xl border-2 border-[var(--otzar-accent)]/30 bg-[var(--otzar-surface)] space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 font-bold text-sm">
          <Sparkles className="w-4 h-4 text-[var(--otzar-accent)]" />
          <span>עריכה מחדש ע״י בינה (AI Re-analyze)</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
        >
          סגור פאנל
        </button>
      </div>

      {/* 30-day Saved Images Strip */}
      <div className="space-y-1.5">
        <div className="text-xs font-semibold flex items-center justify-between text-[var(--otzar-text-muted)]">
          <span>תמונות שמורות במחשב (נשמרות אוטומטית ל-30 יום לצורך פענוח חוזר):</span>
          <span className="tabular-nums">
            {loadingImages ? "טוען..." : `${savedImages.length} תמונות זמינות`}
          </span>
        </div>
        {savedImages.length > 0 ? (
          <div className="flex items-center gap-2 overflow-x-auto py-1">
            {savedImages.map((img) => (
              <div
                key={img.id}
                className="relative group rounded-lg border border-[var(--otzar-border)] overflow-hidden bg-black/5 shrink-0"
              >
                <img
                  src={`/api/books/${encodeURIComponent(barcode)}/images/${img.id}?adminToken=${encodeURIComponent(getAdminToken())}`}
                  alt="צילום ספר שמור"
                  className="w-16 h-20 object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-black/70 text-white text-[9px] p-0.5 text-center tabular-nums">
                  נשארו {img.days_remaining} יום
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs text-[var(--otzar-text-muted)] italic">
            לא נשמרו צילומים עבור ספר זה (הספר נוסף ידנית או שחלפו 30 יום מיום הפענוח). ניתן להעלות צילומים חדשים להלן.
          </div>
        )}
      </div>

      {/* Upload Extra / Alternative Images */}
      <div className="space-y-1.5">
        <div className="text-xs font-semibold text-[var(--otzar-text-muted)]">
          העלאת צילומים נוספים (דפי שער, שדרה, דף תוכן או כריכה חלופית):
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            ref={extraFileInputRef}
            multiple
            accept="image/*"
            onChange={(e) => onExtraFilesSelected(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => extraFileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] text-xs font-medium cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
            בחר קבצי תמונה נוספים
          </button>
          {extraFiles.length > 0 && (
            <span className="text-xs text-[var(--otzar-accent)] font-semibold tabular-nums">
              {extraFiles.length} תמונות חדשות צורפו
            </span>
          )}
          {extraFiles.length > 0 && (
            <button
              type="button"
              onClick={onClearExtraFiles}
              className="text-xs text-red-600 hover:underline cursor-pointer"
            >
              נקה תמונות חדשות
            </button>
          )}
        </div>
        {extraFiles.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto py-1">
            {extraFiles.map((f, i) => (
              <img
                key={i}
                src={f.previewUrl}
                alt="תמונה חדשה"
                className="w-14 h-18 object-cover rounded border border-[var(--otzar-border)]"
              />
            ))}
          </div>
        )}
      </div>

      {/* Custom Prompt & Options */}
      <div className="space-y-2">
        <label htmlFor="loc-ai-custom-hint" className="block text-xs font-semibold">
          הוראות מותאמות אישית לבינה (למשל: &quot;שים לב שזה כרך ב ולא א&quot;, &quot;זהה את טווח הסימנים המדויק&quot;, &quot;שם המחבר הנכון הוא...&quot;):
        </label>
        <input
          id="loc-ai-custom-hint"
          type="text"
          value={aiPrompt}
          onChange={(e) => onAiPromptChange(e.target.value)}
          placeholder="הוראות מיוחדות ל-Gemini (אופציונלי)..."
          className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"
        />
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={saveExtraImages}
              onChange={(e) => onSaveExtraImagesChange(e.target.checked)}
              className="accent-[var(--otzar-accent)]"
            />
            <span>שמור תמונות חדשות אלו מקומית ל-30 יום לצורך עריכות עתידיות</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={sendingToQueue || aiReanalyzing}
              onClick={onSendToQueue}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold border border-[var(--otzar-accent)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-50"
              title="שולח את הספר לעיבוד ואישור חוזר בלשונית קטלוג AI תוך שמירת הברקוד ומצב המדבקה"
            >
              {sendingToQueue ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>שולח לתור...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>שלח לתור ה-AI מחדש</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={aiReanalyzing || sendingToQueue || (savedImages.length === 0 && extraFiles.length === 0 && !aiPrompt.trim())}
              onClick={onAiReanalyze}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
            >
              {aiReanalyzing ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>מפענח מחדש ע״י Gemini...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>בצע פענוח חוזר עכשיו</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {reanalyzeNotice && (
        <div className="p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs">
          {reanalyzeNotice}
        </div>
      )}
      {reanalyzeError && (
        <div className="p-3 rounded-lg border border-red-300 bg-red-50 text-red-800 text-xs">
          {reanalyzeError}
        </div>
      )}

      {/* Proposed Diff Table */}
      {proposedDiff && proposedDiff.length > 0 && (
        <div className="rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>השוואת נתונים: קודם מול הצעת הבינה</span>
            <button
              type="button"
              onClick={onToggleAllProposedDiff}
              className="text-[var(--otzar-accent)] hover:underline cursor-pointer"
            >
              בחר / בטל הכל
            </button>
          </div>
          <div className="divide-y divide-[var(--otzar-border-muted)] text-xs">
            {proposedDiff.map((d, idx) => (
              <div key={d.field} className="py-2 flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                  <input
                    type="checkbox"
                    checked={d.selected}
                    onChange={(e) => onToggleProposedDiffItem(idx, e.target.checked)}
                    className="accent-[var(--otzar-accent)]"
                  />
                  <span className="font-semibold text-[var(--otzar-text)] w-28 shrink-0">{d.label}:</span>
                  <span className="text-[var(--otzar-text-muted)] line-through truncate max-w-[140px]">
                    {d.currentVal || "(ריק)"}
                  </span>
                  <span className="text-[var(--otzar-accent)] font-bold truncate max-w-[200px]">
                    ← {d.proposedVal}
                  </span>
                </label>
              </div>
            ))}
          </div>
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={onApplyProposedDiff}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              החל שינויים מסומנים על טופס העריכה
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
