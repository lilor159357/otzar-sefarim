import React, { useEffect, useState } from "react";
import { ListFilter, Plus, Trash2 } from "lucide-react";
import type { VolumeNotationRule } from "../../types.ts";
import { parseVolumeNotationRules, torahNaturalVolumeRank } from "../../lib/torahUtils.ts";

interface VolumeNotationRulesSectionProps {
  settingsVolumeRules: unknown;
  volumeNotationRules: VolumeNotationRule[];
  onReload: () => Promise<void>;
}

export const VolumeNotationRulesSection: React.FC<VolumeNotationRulesSectionProps> = ({
  settingsVolumeRules,
  volumeNotationRules,
  onReload,
}) => {
  const [editingVolumeRules, setEditingVolumeRules] = useState<VolumeNotationRule[] | null>(null);
  const [newVolSymbol, setNewVolSymbol] = useState("");
  const [newVolRank, setNewVolRank] = useState(1);
  const [newVolLabel, setNewVolLabel] = useState("");
  const [volumeRulesSaveMsg, setVolumeRulesSaveMsg] = useState<string | null>(null);
  const [testVolInput, setTestVolInput] = useState("");

  useEffect(() => {
    if (editingVolumeRules === null && settingsVolumeRules) {
      setEditingVolumeRules(parseVolumeNotationRules(settingsVolumeRules));
    }
  }, [settingsVolumeRules]);

  return (
    <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-base">
          <ListFilter className="w-4 h-4 text-[var(--otzar-accent)]" />
          <span>חוקי המרת סימוני כרכים גמישים (Volume Notation Rules)</span>
        </div>
        <button
          type="button"
          onClick={() => {
            const defaultRules = parseVolumeNotationRules(null);
            setEditingVolumeRules(defaultRules);
            setVolumeRulesSaveMsg("שוחזרו כללי ברירת המחדל. לחץ שמור חוקי כרכים כדי לעדכן.");
          }}
          className="text-xs text-[var(--otzar-accent)] hover:underline cursor-pointer"
        >
          שחזר חוקי ברירת מחדל
        </button>
      </div>
      <p className="text-xs text-[var(--otzar-text-muted)]">
        הגדרת זוגות המרה וסדר מיון לכרכים בסטים: כוכביות (*, **), ספרות רומיות (I, II, III), נקודות (•, ••), אותיות וסימונים חופשיים. המערכת מזהה וממיינת אוטומטית לפיהם במחשב ובנייד.
      </p>

      {/* Rules table */}
      <div className="rounded-lg border border-[var(--otzar-border-muted)] overflow-hidden">
        <table className="w-full text-xs text-right">
          <thead className="bg-[var(--otzar-surface)] border-b border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]">
            <tr>
              <th className="p-2 font-semibold">סימון / תו (Symbol)</th>
              <th className="p-2 font-semibold">סדר מיון (Rank)</th>
              <th className="p-2 font-semibold">תיאור / תווית</th>
              <th className="p-2 font-semibold text-center w-12">הסר</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
            {(editingVolumeRules || volumeNotationRules).map((rule, idx) => (
              <tr key={idx} className="hover:bg-[var(--otzar-surface)]/50">
                <td className="p-2 font-mono font-bold text-sm text-[var(--otzar-accent)]" dir="ltr">
                  {rule.symbol}
                </td>
                <td className="p-2 font-mono tabular-nums font-semibold">
                  {rule.rank}
                </td>
                <td className="p-2 text-[var(--otzar-text-muted)]">
                  {rule.label || "—"}
                </td>
                <td className="p-2 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      const current = editingVolumeRules || [...volumeNotationRules];
                      setEditingVolumeRules(current.filter((_, i) => i !== idx));
                    }}
                    className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    title="הסר חוק"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add new rule row */}
      <div className="p-3 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] space-y-2">
        <div className="text-xs font-semibold">הוספת סימון חדש:</div>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
          <input
            type="text"
            value={newVolSymbol}
            onChange={(e) => setNewVolSymbol(e.target.value)}
            placeholder="סימון (למשל: **** או IV)"
            className="sm:col-span-4 px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono"
            dir="ltr"
          />
          <input
            type="number"
            min={1}
            max={999}
            value={newVolRank}
            onChange={(e) => setNewVolRank(Number(e.target.value) || 1)}
            placeholder="סדר מיון (למשל: 4)"
            className="sm:col-span-3 px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono tabular-nums"
          />
          <input
            type="text"
            value={newVolLabel}
            onChange={(e) => setNewVolLabel(e.target.value)}
            placeholder="תיאור (למשל: חלק ד)"
            className="sm:col-span-4 px-2.5 py-1.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
          />
          <button
            type="button"
            onClick={() => {
              if (!newVolSymbol.trim()) return;
              const current = editingVolumeRules ? [...editingVolumeRules] : [...volumeNotationRules];
              current.push({
                symbol: newVolSymbol.trim(),
                rank: Math.max(1, newVolRank),
                label: newVolLabel.trim() || undefined,
              });
              current.sort((a, b) => a.rank - b.rank);
              setEditingVolumeRules(current);
              setNewVolSymbol("");
              setNewVolRank(current.length + 1);
              setNewVolLabel("");
            }}
            className="sm:col-span-1 inline-flex items-center justify-center p-1.5 rounded bg-[var(--otzar-accent)] text-white hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
            title="הוסף חוק"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Test live preview */}
      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
        <span className="text-[var(--otzar-text-muted)] font-medium">בדיקת פענוח סימון בלייב:</span>
        <input
          type="text"
          value={testVolInput}
          onChange={(e) => setTestVolInput(e.target.value)}
          placeholder="הקלד סימון לבדיקה (למשל: ** או III או א-1)..."
          className="px-2.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-mono text-xs w-56"
          dir="ltr"
        />
        {testVolInput && (
          <span className="text-[var(--otzar-accent)] font-semibold tabular-nums">
            דירוג מחושב: {torahNaturalVolumeRank(testVolInput, editingVolumeRules || volumeNotationRules)}
          </span>
        )}
      </div>

      {/* Save rules button */}
      <div className="flex flex-wrap items-center gap-3 pt-2">
        <button
          type="button"
          onClick={async () => {
            setVolumeRulesSaveMsg(null);
            const rulesToSave = editingVolumeRules || volumeNotationRules;
            const res = await fetch("/api/settings", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                volume_notation_rules: rulesToSave,
              }),
            });
            if (res.ok) {
              await onReload();
              setVolumeRulesSaveMsg("חוקי סימוני הכרכים נשמרו בהצלחה ויסונכרנו למובייל.");
            } else {
              setVolumeRulesSaveMsg("שגיאה בשמירת חוקי כרכים.");
            }
          }}
          className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
        >
          שמור חוקי כרכים
        </button>
        {volumeRulesSaveMsg && (
          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            {volumeRulesSaveMsg}
          </span>
        )}
      </div>
    </div>
  );
};
