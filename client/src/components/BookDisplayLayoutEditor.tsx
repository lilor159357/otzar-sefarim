import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  EyeOff,
  LayoutList,
  Loader2,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import type { BookRow } from "../types.ts";
import {
  DEFAULT_DISPLAY_LAYOUT_RULE,
  DISPLAY_FIELD_OPTIONS,
  GLOBAL_NUMBER_FORMAT_OPTIONS,
  findSetDisplayOverride,
  formatBookDisplayParts,
  formatDisplayFieldValue,
  normalizeSetOverrideKey,
  sanitizeBookDisplayLayoutConfig,
  sanitizeGlobalNumberFormat,
  type BookDisplayLayoutConfig,
  type DisplayFieldKey,
  type DisplayLayoutRule,
} from "../lib/torahUtils.ts";

type FieldPlacement = "prefix" | "header" | "subtitle" | "hidden";

const FALLBACK_SAMPLE_BOOK: BookRow = {
  barcode: "100316",
  title: "אגרות משה",
  author: "רבי משה פיינשטיין",
  volume: "חלק א׳",
  set_name: "אגרות משה",
  sub_series: "אורח חיים חלק א׳",
  set_global_number: 1,
  coverage_range: "סימנים א'-תקי\"ב",
  publisher: "הוצאת המחבר",
  pub_year: "תשי\"ט",
  edition: "מהדורה רגילה",
  category: "שו״ת",
  tags: "[]",
  tagsList: [],
  format_size: "בינוני",
  thickness_mm: 35,
  cabinet_id: 1,
  cabinet_code: "ש-1",
  cabinet_subject: "שו״ת",
  cabinet_shelves_count: 7,
  shelf_number: 2,
  notes: "",
  status: "available",
  label_printed: 0,
  created_at: "",
};

function getFieldPlacement(rule: DisplayLayoutRule, key: DisplayFieldKey): FieldPlacement {
  if ((rule.prefixFields || []).includes(key)) return "prefix";
  if (rule.headerFields.includes(key)) return "header";
  if (rule.subtitleFields.includes(key)) return "subtitle";
  return "hidden";
}

function moveFieldToPlacement(
  rule: DisplayLayoutRule,
  key: DisplayFieldKey,
  placement: FieldPlacement
): DisplayLayoutRule {
  const prefixFields = (rule.prefixFields || []).filter((k) => k !== key);
  const headerFields = rule.headerFields.filter((k) => k !== key);
  const subtitleFields = rule.subtitleFields.filter((k) => k !== key);
  if (placement === "prefix") prefixFields.push(key);
  else if (placement === "header") headerFields.push(key);
  else if (placement === "subtitle") subtitleFields.push(key);
  return {
    ...rule,
    prefixFields,
    headerFields,
    subtitleFields,
  };
}

function reorderFieldWithinPlacement(
  rule: DisplayLayoutRule,
  key: DisplayFieldKey,
  direction: -1 | 1
): DisplayLayoutRule {
  const inPrefix = (rule.prefixFields || []).includes(key);
  const inHeader = rule.headerFields.includes(key);
  const inSub = rule.subtitleFields.includes(key);
  if (!inPrefix && !inHeader && !inSub) return rule;
  const list = inPrefix ? [...(rule.prefixFields || [])] : inHeader ? [...rule.headerFields] : [...rule.subtitleFields];
  const idx = list.indexOf(key);
  const target = idx + direction;
  if (idx < 0 || target < 0 || target >= list.length) return rule;
  [list[idx], list[target]] = [list[target], list[idx]];
  if (inPrefix) return { ...rule, prefixFields: list };
  return inHeader
    ? { ...rule, headerFields: list }
    : { ...rule, subtitleFields: list };
}

interface RuleEditorPanelProps {
  rule: DisplayLayoutRule;
  sampleBook: BookRow;
  previewLayout: BookDisplayLayoutConfig;
  sameSetBooks?: BookRow[];
  disabled?: boolean;
  onChangeRule: (next: DisplayLayoutRule) => void;
}

const RuleEditorPanel: React.FC<RuleEditorPanelProps> = ({
  rule,
  sampleBook,
  previewLayout,
  sameSetBooks,
  disabled = false,
  onChangeRule,
}) => {
  const preview = useMemo(
    () => formatBookDisplayParts(sampleBook, sameSetBooks, previewLayout, { mode: "desktop" }),
    [sampleBook, sameSetBooks, previewLayout]
  );

  const orderedFields = useMemo(() => {
    const metaMap = new Map(DISPLAY_FIELD_OPTIONS.map((o) => [o.key, o]));
    const result: typeof DISPLAY_FIELD_OPTIONS = [];
    const seen = new Set<DisplayFieldKey>();
    for (const k of [...(rule.prefixFields || []), ...rule.headerFields, ...rule.subtitleFields]) {
      if (seen.has(k)) continue;
      const m = metaMap.get(k);
      if (m) {
        seen.add(k);
        result.push(m);
      }
    }
    for (const o of DISPLAY_FIELD_OPTIONS) {
      if (!seen.has(o.key)) {
        result.push(o);
      }
    }
    return result;
  }, [rule]);

  return (
    <div className="space-y-4">
      {/* Live preview box */}
      <div className="p-3.5 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)]">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[11px] font-bold text-[var(--otzar-accent)]">
            תצוגה מקדימה בחיפוש ובכותרת הספר
          </span>
          <span className="text-[11px] text-[var(--otzar-text-muted)]">
            דוגמה: {sampleBook.title}
          </span>
        </div>
        <div className="p-3 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">
          <div className="font-semibold text-sm leading-snug">
            {preview.prefixParts.length > 0 && (
              <span className="text-[var(--otzar-text-muted)] font-normal tabular-nums whitespace-nowrap">
                {preview.prefixParts.join(" · ")} ·{" "}
              </span>
            )}
            <span>{sampleBook.title}</span>
            {preview.headerParts.length > 0 && (
              <span className="text-[var(--otzar-text-muted)] font-normal">
                {" "}· {preview.headerParts.join(" · ")}
              </span>
            )}
          </div>
          <div className="text-xs text-[var(--otzar-text-muted)] mt-1 tabular-nums">
            {preview.subtitleParts.length > 0 ? preview.subtitleParts.join(" · ") : "— ללא שורת משנה —"}
          </div>
        </div>
      </div>

      {/* Per-field placement & order list */}
      <div className="rounded-xl border border-[var(--otzar-border-muted)] divide-y divide-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] overflow-hidden">
        {orderedFields.map((opt) => {
          const placement = getFieldPlacement(rule, opt.key);
          const activeNumFmt = sanitizeGlobalNumberFormat(rule.globalNumberFormat);
          const list =
            placement === "prefix"
              ? rule.prefixFields || []
              : placement === "header"
              ? rule.headerFields
              : placement === "subtitle"
              ? rule.subtitleFields
              : [];
          const idxInGroup = list.indexOf(opt.key);
          const canMoveUp = !disabled && placement !== "hidden" && idxInGroup > 0;
          const canMoveDown = !disabled && placement !== "hidden" && idxInGroup >= 0 && idxInGroup < list.length - 1;
          const sampleVal = formatDisplayFieldValue(sampleBook, opt.key, activeNumFmt);

          return (
            <div
              key={opt.key}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
            >
              <div className="min-w-[170px] flex-1 space-y-1">
                <div className="font-semibold text-[var(--otzar-text)]">{opt.label}</div>
                <div className="text-[11px] text-[var(--otzar-text-muted)] truncate">
                  {sampleVal ? `בספר לדוגמה: ${sampleVal}` : `לדוגמה: ${opt.example}`}
                </div>
                {opt.key === "set_global_number" && (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <span className="text-[11px] text-[var(--otzar-text-muted)]">פורמט תצוגה:</span>
                    {GLOBAL_NUMBER_FORMAT_OPTIONS.map((fmtOpt) => (
                      <button
                        key={fmtOpt.value}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          onChangeRule({
                            ...rule,
                            globalNumberFormat: fmtOpt.value,
                          })
                        }
                        className={`px-2 py-0.5 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-50 ${
                          activeNumFmt === fmtOpt.value
                            ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)]/15 text-[var(--otzar-accent)] font-bold"
                            : "border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                        }`}
                      >
                        {fmtOpt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex flex-wrap rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-0.5">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChangeRule(moveFieldToPlacement(rule, opt.key, "prefix"))}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                      placement === "prefix"
                        ? "bg-[var(--otzar-accent)] text-white"
                        : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                    }`}
                  >
                    לפני הכותרת (באפור)
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChangeRule(moveFieldToPlacement(rule, opt.key, "header"))}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                      placement === "header"
                        ? "bg-[var(--otzar-accent)] text-white"
                        : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                    }`}
                  >
                    אחרי הכותרת (באפור)
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChangeRule(moveFieldToPlacement(rule, opt.key, "subtitle"))}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                      placement === "subtitle"
                        ? "bg-[var(--otzar-accent)] text-white"
                        : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                    }`}
                  >
                    בשורת המשנה
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChangeRule(moveFieldToPlacement(rule, opt.key, "hidden"))}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                      placement === "hidden"
                        ? "bg-slate-600 text-white dark:bg-slate-500"
                        : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
                    }`}
                  >
                    <EyeOff className="w-3 h-3" />
                    מוסתר
                  </button>
                </div>

                <div className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={!canMoveUp}
                    onClick={() => onChangeRule(reorderFieldWithinPlacement(rule, opt.key, -1))}
                    title="הזז קדימה"
                    className="p-1.5 rounded-md border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canMoveDown}
                    onClick={() => onChangeRule(reorderFieldWithinPlacement(rule, opt.key, 1))}
                    title="הזז אחורה"
                    className="p-1.5 rounded-md border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface GlobalDisplayLayoutSectionProps {
  layoutConfig?: BookDisplayLayoutConfig | null;
  books: BookRow[];
  onSaved: () => Promise<void>;
}

export const GlobalDisplayLayoutSection: React.FC<GlobalDisplayLayoutSectionProps> = ({
  layoutConfig,
  books,
  onSaved,
}) => {
  const initialConfig = useMemo(() => sanitizeBookDisplayLayoutConfig(layoutConfig), [layoutConfig]);
  const [draftConfig, setDraftConfig] = useState<BookDisplayLayoutConfig>(initialConfig);
  const [selectedSetToEdit, setSelectedSetToEdit] = useState<string>("__global__");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  React.useEffect(() => {
    setDraftConfig(sanitizeBookDisplayLayoutConfig(layoutConfig));
  }, [layoutConfig]);

  const setNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of books) {
      const sn = String(b.set_name || "").trim();
      if (sn && !map.has(normalizeSetOverrideKey(sn))) {
        map.set(normalizeSetOverrideKey(sn), sn);
      }
    }
    for (const ov of Object.values(draftConfig.setOverrides)) {
      const k = normalizeSetOverrideKey(ov.setName);
      if (k && !map.has(k)) map.set(k, ov.setName);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, "he"));
  }, [books, draftConfig.setOverrides]);

  const activeSampleBook = useMemo(() => {
    if (selectedSetToEdit !== "__global__") {
      const found = books.find((b) => normalizeSetOverrideKey(b.set_name) === normalizeSetOverrideKey(selectedSetToEdit));
      if (found) return found;
      return { ...FALLBACK_SAMPLE_BOOK, title: selectedSetToEdit, set_name: selectedSetToEdit };
    }
    return books.find((b) => b.set_name && b.volume && b.sub_series) || books[0] || FALLBACK_SAMPLE_BOOK;
  }, [books, selectedSetToEdit]);

  const activeSameSetBooks = useMemo(() => {
    const sn = String(activeSampleBook.set_name || "").trim();
    if (!sn) return undefined;
    return books.filter((b) => String(b.set_name || "").trim() === sn);
  }, [books, activeSampleBook]);

  const isEditingGlobal = selectedSetToEdit === "__global__";
  const currentOverride = !isEditingGlobal ? findSetDisplayOverride(draftConfig, selectedSetToEdit) : null;

  const activeRule: DisplayLayoutRule = isEditingGlobal
    ? draftConfig.global
    : currentOverride || {
        prefixFields: [...(draftConfig.global.prefixFields || [])],
        headerFields: [...draftConfig.global.headerFields],
        subtitleFields: [...draftConfig.global.subtitleFields],
        globalNumberFormat: draftConfig.global.globalNumberFormat,
      };

  const handleRuleChange = (nextRule: DisplayLayoutRule) => {
    setSaveMsg(null);
    setErrMsg(null);
    if (isEditingGlobal) {
      setDraftConfig((prev) => ({
        ...prev,
        global: {
          customized: true,
          prefixFields: nextRule.prefixFields,
          headerFields: nextRule.headerFields,
          subtitleFields: nextRule.subtitleFields,
          globalNumberFormat: nextRule.globalNumberFormat,
        },
      }));
    } else {
      const key = normalizeSetOverrideKey(selectedSetToEdit);
      setDraftConfig((prev) => ({
        ...prev,
        setOverrides: {
          ...prev.setOverrides,
          [key]: {
            setName: selectedSetToEdit,
            prefixFields: nextRule.prefixFields,
            headerFields: nextRule.headerFields,
            subtitleFields: nextRule.subtitleFields,
            globalNumberFormat: nextRule.globalNumberFormat,
          },
        },
      }));
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveMsg(null);
    setErrMsg(null);
    try {
      const cleaned = sanitizeBookDisplayLayoutConfig(draftConfig);
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ book_display_layout: cleaned }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "שגיאה בשמירת הגדרות התצוגה");
      }
      await onSaved();
      setSaveMsg("תבנית התצוגה נשמרה בהצלחה ותסונכרן למובייל.");
    } catch (e: unknown) {
      setErrMsg(e instanceof Error ? e.message : "שגיאה בשמירת הגדרות התצוגה");
    } finally {
      setSaving(false);
    }
  };

  const overrideEntries = Object.entries(draftConfig.setOverrides);

  return (
    <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold text-base">
            <LayoutList className="w-4 h-4 text-[var(--otzar-accent)]" />
            <span>תבנית תצוגת פרטי ספרים (כותרת אפורה ושורת משנה)</span>
          </div>
          <p className="text-xs text-[var(--otzar-text-muted)] mt-1">
            קבע אילו שדות יוצגו באפור ליד שם הספר ואילו יישארו בשורת המשנה — ברמה כללית או מותאמת לכל סט.
            כאשר מוגדרת תבנית מותאמת, כל השדות שנבחרו יוצגו במדויק לפי הסדר שקבעת ללא הסתרה אוטומטית.
          </p>
        </div>
      </div>

      {/* Selector: Global vs Specific Set */}
      <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] text-xs">
        <span className="font-semibold text-[var(--otzar-text)]">עריכת תבנית עבור:</span>
        <select
          value={selectedSetToEdit}
          onChange={(e) => {
            setSelectedSetToEdit(e.target.value);
            setSaveMsg(null);
          }}
          className="px-3 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-medium min-w-[220px]"
        >
          <option value="__global__">ברירת מחדל גלובלית (לכל הספרייה)</option>
          {setNames.map((sn) => {
            const hasOv = Boolean(findSetDisplayOverride(draftConfig, sn));
            return (
              <option key={sn} value={sn}>
                {sn} {hasOv ? "✓ (מותאם אישית)" : ""}
              </option>
            );
          })}
        </select>

        {isEditingGlobal ? (
          <div className="flex items-center gap-2 mr-auto">
            <span
              className={`px-2 py-1 rounded-md font-semibold ${
                draftConfig.global.customized
                  ? "bg-[var(--otzar-accent)]/15 text-[var(--otzar-accent)]"
                  : "bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] border border-[var(--otzar-border-muted)]"
              }`}
            >
              {draftConfig.global.customized ? "מצב: תבנית גלובלית מותאמת" : "מצב: אוטומטי חכם (ברירת מחדל)"}
            </span>
            {draftConfig.global.customized && (
              <button
                type="button"
                onClick={() => {
                  setDraftConfig((prev) => ({
                    ...prev,
                    global: {
                      customized: false,
                      prefixFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.prefixFields],
                      headerFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.headerFields],
                      subtitleFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields],
                      globalNumberFormat: DEFAULT_DISPLAY_LAYOUT_RULE.globalNumberFormat,
                    },
                  }));
                  setSaveMsg(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface)] cursor-pointer font-medium"
              >
                <RotateCcw className="w-3 h-3" />
                חזור למצב אוטומטי
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 mr-auto">
            {currentOverride ? (
              <>
                <span className="px-2 py-1 rounded-md font-semibold bg-[var(--otzar-accent)]/15 text-[var(--otzar-accent)]">
                  לסט זה מוגדרת תבנית מותאמת
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const key = normalizeSetOverrideKey(selectedSetToEdit);
                    setDraftConfig((prev) => {
                      const nextOverrides = { ...prev.setOverrides };
                      delete nextOverrides[key];
                      return { ...prev, setOverrides: nextOverrides };
                    });
                    setSaveMsg(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-400 bg-[var(--otzar-bg)] hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer font-medium"
                >
                  <Trash2 className="w-3 h-3" />
                  הסר התאמה (השתמש בכללי)
                </button>
              </>
            ) : (
              <span className="text-[var(--otzar-text-muted)]">
                סט זה משתמש כעת בכללי — לחץ על שינוי מיקום או סדר כדי ליצור לו התאמה אישית
              </span>
            )}
          </div>
        )}
      </div>

      <RuleEditorPanel
        rule={activeRule}
        sampleBook={activeSampleBook}
        previewLayout={draftConfig}
        sameSetBooks={activeSameSetBooks}
        onChangeRule={handleRuleChange}
      />

      {overrideEntries.length > 0 && (
        <div className="p-3 rounded-xl bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] space-y-2 text-xs">
          <div className="font-semibold text-[var(--otzar-text)]">
            סטים עם תבנית מותאמת אישית ({overrideEntries.length}):
          </div>
          <div className="flex flex-wrap gap-2">
            {overrideEntries.map(([k, ov]) => (
              <div
                key={k}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                <button
                  type="button"
                  onClick={() => setSelectedSetToEdit(ov.setName)}
                  className="font-medium text-[var(--otzar-accent)] hover:underline cursor-pointer"
                >
                  {ov.setName}
                </button>
                <button
                  type="button"
                  title="הסר התאמה"
                  onClick={() => {
                    setDraftConfig((prev) => {
                      const next = { ...prev.setOverrides };
                      delete next[k];
                      return { ...prev, setOverrides: next };
                    });
                    setSaveMsg(null);
                  }}
                  className="text-[var(--otzar-text-muted)] hover:text-rose-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {errMsg && (
        <div className="text-xs text-rose-600 dark:text-rose-400 font-medium">{errMsg}</div>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          שמור תבנית תצוגה
        </button>
        {saveMsg && (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
            {saveMsg}
          </span>
        )}
      </div>
    </div>
  );
};

interface SetDisplayLayoutModalProps {
  setName: string;
  sampleBook: BookRow;
  sameSetBooks?: BookRow[];
  layoutConfig?: BookDisplayLayoutConfig | null;
  onSaved: () => Promise<void>;
  onClose: () => void;
}

export const SetDisplayLayoutModal: React.FC<SetDisplayLayoutModalProps> = ({
  setName,
  sampleBook,
  sameSetBooks,
  layoutConfig,
  onSaved,
  onClose,
}) => {
  const baseConfig = useMemo(() => sanitizeBookDisplayLayoutConfig(layoutConfig), [layoutConfig]);
  const normKey = normalizeSetOverrideKey(setName);
  const existingOverride = findSetDisplayOverride(baseConfig, setName);

  const [useCustomForSet, setUseCustomForSet] = useState<boolean>(Boolean(existingOverride));
  const [disableAutoDedupe, setDisableAutoDedupe] = useState<boolean>(Boolean(existingOverride?.disableAutoDedupe));
  const [rule, setRule] = useState<DisplayLayoutRule>(() =>
    existingOverride
      ? {
          prefixFields: [...(existingOverride.prefixFields || [])],
          headerFields: [...existingOverride.headerFields],
          subtitleFields: [...existingOverride.subtitleFields],
          globalNumberFormat: existingOverride.globalNumberFormat,
        }
      : {
          prefixFields: [...(baseConfig.global.prefixFields || [])],
          headerFields: [...baseConfig.global.headerFields],
          subtitleFields: [...baseConfig.global.subtitleFields],
          globalNumberFormat: baseConfig.global.globalNumberFormat,
        }
  );
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const previewConfig: BookDisplayLayoutConfig = useMemo(() => {
    if (!useCustomForSet) {
      const nextOverrides = { ...baseConfig.setOverrides };
      delete nextOverrides[normKey];
      return { ...baseConfig, setOverrides: nextOverrides };
    }
    return {
      ...baseConfig,
      setOverrides: {
        ...baseConfig.setOverrides,
        [normKey]: {
          setName,
          prefixFields: rule.prefixFields,
          headerFields: rule.headerFields,
          subtitleFields: rule.subtitleFields,
          globalNumberFormat: rule.globalNumberFormat,
          ...(disableAutoDedupe ? { disableAutoDedupe: true } : {}),
        },
      },
    };
  }, [baseConfig, normKey, setName, useCustomForSet, rule, disableAutoDedupe]);

  const handleSave = async () => {
    setSaving(true);
    setErrMsg(null);
    try {
      const nextConfig = sanitizeBookDisplayLayoutConfig(previewConfig);
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ book_display_layout: nextConfig }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "שגיאה בשמירת תבנית התצוגה");
      }
      await onSaved();
      onClose();
    } catch (e: unknown) {
      setErrMsg(e instanceof Error ? e.message : "שגיאה בשמירת תבנית התצוגה");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        aria-label="סגור"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-transparent"
      />
      <div className="relative z-10 w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] shadow-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold flex items-center gap-2">
              <LayoutList className="w-5 h-5 text-[var(--otzar-accent)]" />
              תבנית תצוגה לסט &ldquo;{setName}&rdquo;
            </h3>
            <p className="text-xs text-[var(--otzar-text-muted)] mt-1">
              בחר אילו שדות יוצגו באפור ליד שם הספר ואילו בשורת המשנה. ההגדרה חלה על החיפוש ועל כותרת כרטיס הספר (במחשב ובמובייל), בלי לשנות את טבלת &ldquo;כרכים נוספים בסט זה&rdquo;.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toggle global vs set override */}
        <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] text-xs">
          <button
            type="button"
            onClick={() => setUseCustomForSet(false)}
            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer border transition-colors ${
              !useCustomForSet
                ? "bg-[var(--otzar-accent)] text-white border-[var(--otzar-accent)]"
                : "bg-[var(--otzar-bg)] text-[var(--otzar-text)] border-[var(--otzar-border-muted)]"
            }`}
          >
            שימוש בתבנית הכללית של הספרייה
          </button>
          <button
            type="button"
            onClick={() => setUseCustomForSet(true)}
            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer border transition-colors ${
              useCustomForSet
                ? "bg-[var(--otzar-accent)] text-white border-[var(--otzar-accent)]"
                : "bg-[var(--otzar-bg)] text-[var(--otzar-text)] border-[var(--otzar-border-muted)]"
            }`}
          >
            התאמה אישית לסט זה בלבד
          </button>

          {useCustomForSet && (
            <button
              type="button"
              onClick={() => {
                setDisableAutoDedupe(false);
                setRule({
                  prefixFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.prefixFields],
                  headerFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.headerFields],
                  subtitleFields: [...DEFAULT_DISPLAY_LAYOUT_RULE.subtitleFields],
                  globalNumberFormat: DEFAULT_DISPLAY_LAYOUT_RULE.globalNumberFormat,
                });
              }}
              className="inline-flex items-center gap-1 mr-auto px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface)] cursor-pointer font-medium"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              אפס שדות לברירת מחדל
            </button>
          )}
        </div>

        {useCustomForSet && (
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={disableAutoDedupe}
              onChange={(e) => setDisableAutoDedupe(e.target.checked)}
              className="mt-0.5 rounded accent-[var(--otzar-accent)] cursor-pointer"
            />
            <span>
              <span className="font-semibold text-[var(--otzar-text)] block">
                החרג מהסתרת כפילויות אוטומטית (לסט זה בלבד)
              </span>
              <span className="text-[var(--otzar-text-muted)]">
                מציג תמיד את המספר הכללי, שם החלק והכרך לפי הבחירה למטה — גם כשיש חפיפה ביניהם (למשל: א׳ · דבר אברהם · חלק א׳).
              </span>
            </span>
          </label>
        )}

        <RuleEditorPanel
          rule={useCustomForSet ? rule : baseConfig.global}
          sampleBook={sampleBook}
          previewLayout={previewConfig}
          sameSetBooks={sameSetBooks}
          disabled={!useCustomForSet}
          onChangeRule={(next) => {
            if (!useCustomForSet) setUseCustomForSet(true);
            setRule(next);
          }}
        />

        {errMsg && <div className="text-xs text-rose-600 dark:text-rose-400 font-medium">{errMsg}</div>}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--otzar-border-muted)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
          >
            ביטול
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            שמור תבנית לסט
          </button>
        </div>
      </div>
    </div>
  );
};