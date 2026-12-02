import React, { useState } from "react";
import { KeyRound, Printer } from "lucide-react";
import type { BookRow, VolumeNotationRule } from "../../types.ts";
import type { BookDisplayLayoutConfig } from "../../lib/torahUtils.ts";
import { GlobalDisplayLayoutSection } from "../BookDisplayLayoutEditor.tsx";
import { VolumeNotationRulesSection } from "./VolumeNotationRulesSection.tsx";

interface GeneralSettingsSectionProps {
  settings: Record<string, any>;
  setSettings: React.Dispatch<React.SetStateAction<Record<string, any>>>;
  updateThemeSetting: (preset: string, mode: string) => Promise<void>;
  volumeNotationRules: VolumeNotationRule[];
  bookDisplayLayout: BookDisplayLayoutConfig;
  books: BookRow[];
  onOpenLabelsTab: () => void;
  onReloadGeneral: () => Promise<void>;
  onReloadWithSemantic: () => Promise<void>;
}

export const GeneralSettingsSection: React.FC<GeneralSettingsSectionProps> = ({
  settings,
  setSettings,
  updateThemeSetting,
  volumeNotationRules,
  bookDisplayLayout,
  books,
  onOpenLabelsTab,
  onReloadGeneral,
  onReloadWithSemantic,
}) => {
  const [generalSaveMsg, setGeneralSaveMsg] = useState<string | null>(null);
  const [newPin, setNewPin] = useState("");
  const [pinMsg, setPinMsg] = useState<string | null>(null);

  return (
    <div className="space-y-5 max-w-3xl">
      <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] space-y-4">
        <h2 className="font-semibold text-base">ערכת צבעים ומצב תאורה</h2>
        <div className="flex flex-wrap gap-2">
          {[
            { id: "otzar-orange", label: "כתום-לבן (אוצר החוכמה)" },
            { id: "classic-blue", label: "כחול קלאסי" },
            { id: "forest-green", label: "ירוק זית רגוע" },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => updateThemeSetting(p.id, settings.theme_mode || "light")}
              className={`px-4 py-2 rounded-lg text-sm font-medium border cursor-pointer ${
                (settings.theme_preset || "otzar-orange") === p.id
                  ? "border-[var(--otzar-accent)] bg-[var(--otzar-surface)] text-[var(--otzar-accent)]"
                  : "border-[var(--otzar-border-muted)]"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex gap-2 pt-2">
          {[
            { id: "light", label: "מצב בהיר" },
            { id: "dark", label: "מצב כהה" },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => updateThemeSetting(settings.theme_preset || "otzar-orange", m.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium border cursor-pointer ${
                (settings.theme_mode || "light") === m.id
                  ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)] text-white"
                  : "border-[var(--otzar-border-muted)]"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] space-y-4">
        <h2 className="font-semibold text-base">הגדרות כלליות, השאלה וברקודים</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <label htmlFor="app-library-name" className="block text-xs font-medium mb-1">שם הספרייה / הישיבה</label>
            <input
              id="app-library-name"
              type="text"
              value={settings.library_name || ""}
              onChange={(e) => setSettings((p) => ({ ...p, library_name: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
            />
          </div>
          <div>
            <label htmlFor="app-default-loan-days" className="block text-xs font-medium mb-1">ימי השאלה כברירת מחדל</label>
            <input
              id="app-default-loan-days"
              type="number"
              min={1}
              max={365}
              value={settings.default_loan_days || "14"}
              onChange={(e) => setSettings((p) => ({ ...p, default_loan_days: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="app-barcode-prefix" className="block text-xs font-medium mb-1">קידומת ברקוד (אופציונלי)</label>
            <input
              id="app-barcode-prefix"
              type="text"
              dir="ltr"
              placeholder="למשל: OTZ-"
              value={settings.barcode_prefix ?? ""}
              onChange={(e) => setSettings((p) => ({ ...p, barcode_prefix: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono"
            />
          </div>
          <div>
            <label htmlFor="app-next-barcode" className="block text-xs font-medium mb-1">מונה ברקוד אוטומטי הבא</label>
            <input
              id="app-next-barcode"
              type="number"
              min={1}
              dir="ltr"
              value={settings.next_barcode || "100001"}
              onChange={(e) => setSettings((p) => ({ ...p, next_barcode: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono tabular-nums"
            />
          </div>
        </div>
        <div className="pt-3 border-t border-[var(--otzar-border-muted)] space-y-2.5">
          <div className="text-xs font-semibold text-[var(--otzar-text)]">מידות ברירת מחדל של ארונות ומדפים (עובי דופן/מדף וגובה)</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
            <div>
              <label htmlFor="app-default-wall-thickness" className="block text-xs font-medium mb-1">עובי דופן ארון (ס״מ)</label>
              <input
                id="app-default-wall-thickness"
                type="number"
                min={0}
                max={30}
                step="0.5"
                dir="ltr"
                placeholder="2"
                value={settings.default_wall_thickness_cm ?? "2"}
                onChange={(e) => setSettings((p) => ({ ...p, default_wall_thickness_cm: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="app-default-shelf-thickness" className="block text-xs font-medium mb-1">עובי מדף (ס״מ)</label>
              <input
                id="app-default-shelf-thickness"
                type="number"
                min={0}
                max={30}
                step="0.5"
                dir="ltr"
                placeholder="2"
                value={settings.default_shelf_thickness_cm ?? "2"}
                onChange={(e) => setSettings((p) => ({ ...p, default_shelf_thickness_cm: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="app-default-cabinet-height" className="block text-xs font-medium mb-1">גובה ארון כולל (ס״מ · אופציונלי)</label>
              <input
                id="app-default-cabinet-height"
                type="number"
                min={30}
                max={500}
                step="any"
                dir="ltr"
                placeholder="לא הוגדר"
                value={settings.default_cabinet_height_cm ?? ""}
                onChange={(e) => setSettings((p) => ({ ...p, default_cabinet_height_cm: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </div>
          </div>
          <p className="text-[11px] text-[var(--otzar-text-muted)]">השאר גובה ארון ריק אם הארונות בגבהים שונים; ניתן להגדיר עובי דופן/מדף וגובה גם לכל ארון בנפרד בעורך המפה.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={async () => {
              setGeneralSaveMsg(null);
              await fetch("/api/settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  library_name: settings.library_name || "אוצר ספרים",
                  default_loan_days: String(settings.default_loan_days || "14"),
                  barcode_prefix: String(settings.barcode_prefix ?? "").trim(),
                  next_barcode: String(settings.next_barcode || "100001").trim(),
                  default_wall_thickness_cm: String(settings.default_wall_thickness_cm ?? "2").trim() || "2",
                  default_shelf_thickness_cm: String(settings.default_shelf_thickness_cm ?? "2").trim() || "2",
                  default_cabinet_height_cm: String(settings.default_cabinet_height_cm ?? "").trim(),
                }),
              });
              await onReloadGeneral();
              setGeneralSaveMsg("הגדרות הספרייה והברקודים נשמרו בהצלחה.");
            }}
            className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
          >
            שמור הגדרות
          </button>
          <button
            type="button"
            onClick={onOpenLabelsTab}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
            הגדרות תבניות מדבקות A4 ({Number(settings.a4_template?.rows) || 8}×{Number(settings.a4_template?.cols) || 3})
          </button>
          {generalSaveMsg && (
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{generalSaveMsg}</span>
          )}
        </div>
      </div>

      {/* Volume Notation Rules (חוקי המרת סימוני כרכים גמישים) */}
      <VolumeNotationRulesSection
        settingsVolumeRules={settings.volume_notation_rules}
        volumeNotationRules={volumeNotationRules}
        onReload={onReloadGeneral}
      />

      <GlobalDisplayLayoutSection
        layoutConfig={bookDisplayLayout}
        books={books}
        onSaved={onReloadWithSemantic}
      />

      {/* Admin PIN Change */}
      <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] space-y-3">
        <div className="flex items-center gap-2 font-semibold text-base">
          <KeyRound className="w-4 h-4 text-[var(--otzar-accent)]" />
          <span>אבטחת מנהל (קוד PIN)</span>
        </div>
        <p className="text-xs text-[var(--otzar-text-muted)]">
          שינוי קוד ה-PIN הנדרש לפתיחת מצב מנהל (לפחות 4 תווים).
        </p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <input
            type="password"
            dir="ltr"
            value={newPin}
            onChange={(e) => setNewPin(e.target.value)}
            placeholder="קוד PIN חדש"
            className="px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono w-48"
          />
          <button
            type="button"
            onClick={async () => {
              setPinMsg(null);
              if (newPin.trim().length < 4) {
                setPinMsg("הקוד חייב להכיל לפחות 4 תווים.");
                return;
              }
              const res = await fetch("/api/admin/pin", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ newPin: newPin.trim() }),
              });
              const d = await res.json().catch(() => ({}));
              if (!res.ok) {
                setPinMsg(d.error || "שגיאה בעדכון קוד PIN");
              } else {
                setNewPin("");
                setPinMsg("קוד ה-PIN עודכן בהצלחה.");
              }
            }}
            className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
          >
            עדכן קוד PIN
          </button>
        </div>
        {pinMsg && <div className="text-xs text-[var(--otzar-accent)] font-medium">{pinMsg}</div>}
      </div>
    </div>
  );
};
