import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Lock, Split } from "lucide-react";
import {
  areLegacyConflictsResolved,
  buildCopiesGapNotice,
  buildLegacyDiffFields,
  DEFAULT_LEGACY_PROPAGATE_SELECTION,
  type LegacyAiConfidence,
  type LegacyDiffChoice,
  type LegacyDiffFieldKey,
  type LegacyPropagatableFieldKey,
} from "../../../../shared/torah/legacyDiffRules.ts";

export interface LegacyContextItem {
  id: string;
  legacy_shelf: string;
  title: string;
  set_name: string;
  sub_series: string;
  volume: string;
  copies: number;
  author: string;
  publisher: string;
  pub_year: string;
  edition?: string;
  category: string;
  notes: string;
  enrich_status: string;
  verify_status: string;
  verified_barcodes: string[];
  human_override: Record<string, string>;
}

export interface LegacyResolutionState {
  legacyItemId: string | null;
  legacySetItemIds: string[];
  splitAsNewEdition: boolean;
  resolvedFields: Partial<Record<LegacyDiffFieldKey, string>>;
  propagateFields: Record<LegacyPropagatableFieldKey, boolean>;
  matchedSetItems: Array<{
    legacy_id: string;
    detected_copies: number;
    approved: boolean;
  }>;
  conflictsResolved: boolean;
  pendingSiblingCount: number;
}

interface Props {
  legacyItemId?: string | null;
  legacySetItemIds?: string[];
  extracted: {
    title?: string;
    author?: string;
    publisher?: string;
    pub_year?: string;
    edition?: string;
    category?: string;
    notes?: string;
    copiesCount?: number;
    confidence?: LegacyAiConfidence;
    volumes?: Array<{
      legacy_id?: string;
      volume?: string;
      sub_series?: string;
      detected_copies?: number;
      copiesCount?: number;
      unmatched_volume?: boolean;
    }>;
  };
  onChange: (state: LegacyResolutionState) => void;
}

const CONF_LABEL: Record<LegacyAiConfidence, { label: string; cls: string }> = {
  high: { label: "גבוה", cls: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800" },
  medium: { label: "בינוני", cls: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800" },
  low: { label: "נמוך", cls: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800" },
};

const PROP_LABELS: Record<LegacyPropagatableFieldKey, string> = {
  publisher: "הוצאה לאור",
  author: "מחבר",
  category: "קטגוריה",
  pub_year: "שנת הוצאה (כבוי כברירת מחדל)",
};

export const LegacyDiffApprovalPanel: React.FC<Props> = ({
  legacyItemId,
  legacySetItemIds,
  extracted,
  onChange,
}) => {
  const [items, setItems] = useState<LegacyContextItem[]>([]);
  const [pendingSiblingCount, setPendingSiblingCount] = useState(0);
  const [choices, setChoices] = useState<Record<string, LegacyDiffChoice>>({});
  const [resolvedFlags, setResolvedFlags] = useState<Record<string, boolean>>({});
  const [splitAsNewEdition, setSplitAsNewEdition] = useState(false);
  const [propagateFields, setPropagateFields] = useState<Record<LegacyPropagatableFieldKey, boolean>>({
    ...DEFAULT_LEGACY_PROPAGATE_SELECTION,
  });
  const [approvedIds, setApprovedIds] = useState<Record<string, boolean>>({});

  const targetIds = useMemo(() => {
    const out = new Set<string>();
    if (legacyItemId) out.add(legacyItemId);
    for (const id of legacySetItemIds || []) {
      if (id) out.add(id);
    }
    return Array.from(out);
  }, [legacyItemId, legacySetItemIds]);

  useEffect(() => {
    if (targetIds.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/legacy-import/context?ids=${encodeURIComponent(targetIds.join(","))}`);
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        setItems(Array.isArray(data.items) ? data.items : []);
        setPendingSiblingCount(Number(data.pendingSiblingCount) || 0);
      } catch {
        // Ignore transient load error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [targetIds.join(",")]);

  const primary = items[0] || null;
  const isSetMode = Boolean(legacySetItemIds && legacySetItemIds.length > 0);
  const aiConf: LegacyAiConfidence =
    extracted.confidence === "high" || extracted.confidence === "low" ? extracted.confidence : "medium";

  const diffRows = useMemo(() => {
    if (!primary) return [];
    return buildLegacyDiffFields({
      existing: {
        title: primary.title,
        author: primary.author,
        publisher: primary.publisher,
        pub_year: primary.pub_year,
        edition: primary.edition || "",
        category: primary.category,
        notes: primary.notes,
        enrich_status: primary.enrich_status,
        human_override: primary.human_override,
      },
      extracted: {
        title: extracted.title,
        author: extracted.author,
        publisher: extracted.publisher,
        pub_year: extracted.pub_year,
        edition: extracted.edition,
        category: extracted.category,
        notes: extracted.notes,
      },
      defaultConfidence: aiConf,
    });
  }, [primary, extracted.title, extracted.author, extracted.publisher, extracted.pub_year, extracted.edition, extracted.category, extracted.notes, aiConf]);

  useEffect(() => {
    const nextChoices: Record<string, LegacyDiffChoice> = {};
    for (const r of diffRows) {
      nextChoices[r.field] = r.defaultChoice;
    }
    setChoices(nextChoices);
    setResolvedFlags({});
  }, [primary?.id, diffRows.map((d) => `${d.field}:${d.extractedValue}:${d.existingValue}`).join("|")]);

  const matchedVolumes = useMemo(() => {
    if (!isSetMode) return [];
    const byId = new Map(items.map((it) => [it.id, it]));
    const out: Array<{
      legacy_id: string;
      item: LegacyContextItem;
      detected_copies: number;
      gap: ReturnType<typeof buildCopiesGapNotice>;
    }> = [];
    for (const v of extracted.volumes || []) {
      const lid = String(v.legacy_id || "").trim();
      if (!lid || !byId.has(lid)) continue;
      const item = byId.get(lid)!;
      const det = Math.max(1, Number(v.detected_copies ?? v.copiesCount) || 1);
      out.push({
        legacy_id: lid,
        item,
        detected_copies: det,
        gap: buildCopiesGapNotice(item.copies, det),
      });
    }
    return out;
  }, [isSetMode, items, extracted.volumes]);

  useEffect(() => {
    if (!isSetMode) return;
    const init: Record<string, boolean> = {};
    for (const m of matchedVolumes) {
      init[m.legacy_id] = m.item.verify_status !== "verified_to_books";
    }
    setApprovedIds(init);
  }, [isSetMode, matchedVolumes.map((m) => m.legacy_id).join(",")]);

  const unmatchedVolumes = useMemo(
    () => (extracted.volumes || []).filter((v) => v.unmatched_volume || (!v.legacy_id && isSetMode)),
    [extracted.volumes, isSetMode]
  );

  const unseenItems = useMemo(() => {
    if (!isSetMode) return [];
    const seen = new Set(matchedVolumes.map((m) => m.legacy_id));
    return items.filter((it) => !seen.has(it.id));
  }, [isSetMode, items, matchedVolumes]);

  const singleCopiesGap = useMemo(() => {
    if (isSetMode || !primary) return null;
    return buildCopiesGapNotice(primary.copies, extracted.copiesCount ?? 1);
  }, [isSetMode, primary, extracted.copiesCount]);

  const conflictsResolved = useMemo(
    () => areLegacyConflictsResolved(diffRows, resolvedFlags),
    [diffRows, resolvedFlags]
  );

  useEffect(() => {
    const resolvedFields: Partial<Record<LegacyDiffFieldKey, string>> = {};
    for (const r of diffRows) {
      if (r.locked) {
        resolvedFields[r.field] = r.existingValue;
      } else {
        const ch = choices[r.field] || r.defaultChoice;
        resolvedFields[r.field] = ch === "use_photo" ? r.extractedValue : r.existingValue;
      }
    }
    onChange({
      legacyItemId: legacyItemId || null,
      legacySetItemIds: legacySetItemIds || [],
      splitAsNewEdition,
      resolvedFields,
      propagateFields: conflictsResolved ? propagateFields : { ...DEFAULT_LEGACY_PROPAGATE_SELECTION },
      matchedSetItems: matchedVolumes.map((m) => ({
        legacy_id: m.legacy_id,
        detected_copies: m.detected_copies,
        approved: approvedIds[m.legacy_id] !== false,
      })),
      conflictsResolved,
      pendingSiblingCount,
    });
  }, [
    legacyItemId,
    legacySetItemIds,
    splitAsNewEdition,
    diffRows,
    choices,
    propagateFields,
    conflictsResolved,
    matchedVolumes,
    approvedIds,
    pendingSiblingCount,
  ]);

  if (targetIds.length === 0 || !primary) return null;

  const visibleDiffs = diffRows.filter((r) => r.severity !== "same");

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 dark:border-indigo-900 dark:bg-indigo-950/25 p-3.5 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-indigo-950 dark:text-indigo-100 flex flex-wrap items-center gap-2">
          <span>
            {isSetMode
              ? `השוואת סט מאימות מדף: ${primary.set_name || primary.title} (${items.length} כרכים מהאקסל)`
              : `השוואה מול פריט אקסל ${primary.id}: ${primary.title}`}
          </span>
          <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-bold ${CONF_LABEL[aiConf].cls}`}>
            ביטחון AI: {CONF_LABEL[aiConf].label}
          </span>
        </div>
        <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer text-indigo-900 dark:text-indigo-200">
          <input
            type="checkbox"
            checked={splitAsNewEdition}
            onChange={(e) => setSplitAsNewEdition(e.target.checked)}
          />
          <Split className="w-3.5 h-3.5" />
          <span>פצל כ״מהדורה נפרדת״</span>
        </label>
      </div>

      {/* Copies Gap Alert (never auto-reduces!) */}
      {singleCopiesGap?.hasGap && (
        <div className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 flex items-center gap-1.5 font-semibold">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{singleCopiesGap.message}</span>
        </div>
      )}

      {/* Side-by-side Diff Table */}
      {visibleDiffs.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-[var(--otzar-border)] bg-[var(--otzar-surface)]">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="bg-[var(--otzar-bg)] text-[11px] text-[var(--otzar-text-muted)] border-b border-[var(--otzar-border)]">
                <th className="py-1.5 px-2 font-semibold">שדה</th>
                <th className="py-1.5 px-2 font-semibold">קיים מהרשימה</th>
                <th className="py-1.5 px-2 font-semibold">מהצילום</th>
                <th className="py-1.5 px-2 font-semibold">הכרעה</th>
              </tr>
            </thead>
            <tbody>
              {visibleDiffs.map((row) => {
                const isConflict = row.severity === "conflict_warning";
                const picked = choices[row.field] || row.defaultChoice;
                const decided = Boolean(resolvedFlags[row.field]);
                return (
                  <tr
                    key={row.field}
                    className={`border-b last:border-b-0 border-[var(--otzar-border-muted)] ${
                      isConflict && !decided ? "bg-amber-50/70 dark:bg-amber-950/25" : ""
                    }`}
                  >
                    <td className="py-1.5 px-2 font-semibold whitespace-nowrap">
                      {row.label}
                      {row.locked && (
                        <span className="mr-1 inline-flex items-center gap-0.5 text-[10px] text-slate-600 dark:text-slate-300" title={row.lockedReason}>
                          <Lock className="w-3 h-3" /> נעול
                        </span>
                      )}
                      {isConflict && !decided && (
                        <span className="mr-1 inline-flex items-center gap-0.5 text-[10px] text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="w-3 h-3" /> סתירה
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2">{row.existingValue || "—"}</td>
                    <td className="py-1.5 px-2 font-medium">{row.extractedValue || "—"}</td>
                    <td className="py-1.5 px-2">
                      {row.locked ? (
                        <span className="text-[10px] text-[var(--otzar-text-muted)]">שומר ידני (נעול)</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setChoices((prev) => ({ ...prev, [row.field]: "keep_existing" }));
                              setResolvedFlags((prev) => ({ ...prev, [row.field]: true }));
                            }}
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                              picked === "keep_existing"
                                ? "bg-slate-800 text-white border-slate-800 dark:bg-slate-200 dark:text-slate-900"
                                : "border-[var(--otzar-border)] hover:bg-[var(--otzar-bg)]"
                            }`}
                          >
                            שמור קיים
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setChoices((prev) => ({ ...prev, [row.field]: "use_photo" }));
                              setResolvedFlags((prev) => ({ ...prev, [row.field]: true }));
                            }}
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                              picked === "use_photo"
                                ? "bg-indigo-600 text-white border-indigo-600"
                                : "border-[var(--otzar-border)] hover:bg-[var(--otzar-bg)]"
                            }`}
                          >
                            החלף מהצילום
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Set Mode: matched volumes, unseen stay pending, unmatched suspected extras */}
      {isSetMode && (
        <div className="space-y-1.5">
          {matchedVolumes.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/25 p-2 space-y-1">
              <div className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>כרכים שזוהו בצילום לאישור במכה ({matchedVolumes.length})</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {matchedVolumes.map((m) => (
                  <label key={m.legacy_id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={approvedIds[m.legacy_id] !== false}
                      onChange={(e) => setApprovedIds((prev) => ({ ...prev, [m.legacy_id]: e.target.checked }))}
                    />
                    <span className="font-mono text-[10px]">{m.legacy_id}</span>
                    <span>{m.item.volume || m.item.sub_series || m.item.title}</span>
                    {m.gap.hasGap && <span className="text-amber-700 font-bold">({m.gap.detectedCopies}/{m.gap.expectedCopies})</span>}
                  </label>
                ))}
              </div>
            </div>
          )}
          {unseenItems.length > 0 && (
            <div className="text-[11px] text-[var(--otzar-text-muted)]">
              כרכים שלא נראו בתמונה יישארו <strong>pending</strong> (לא יימחקו ולא יסומנו חסרים):{" "}
              {unseenItems.map((u) => `${u.id}${u.volume ? ` (${u.volume})` : ""}`).join(", ")}
            </div>
          )}
          {unmatchedVolumes.length > 0 && (
            <div className="text-[11px] text-amber-800 dark:text-amber-300 font-semibold">
              חשד ל-{unmatchedVolumes.length} כרך/כרכים נוספים שאינם באקסל — מוצעים כהוספה נפרדת בעורך הכרכים למטה.
            </div>
          )}
        </div>
      )}

      {/* Controlled Propagation Checkboxes */}
      {!splitAsNewEdition && pendingSiblingCount > 0 && (
        <div className="pt-2 border-t border-indigo-200/80 dark:border-indigo-900 space-y-1.5">
          <div className="font-semibold text-indigo-950 dark:text-indigo-200">
            החל שדות משותפים על {pendingSiblingCount} כרכים ממתינים נוספים בסט
            {!conflictsResolved && (
              <span className="mr-1.5 text-amber-700 dark:text-amber-300">(יש להכריע בסתירות הצהובות למעלה לפני החלה)</span>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            {(["publisher", "author", "category", "pub_year"] as LegacyPropagatableFieldKey[]).map((key) => (
              <label key={key} className={`inline-flex items-center gap-1.5 ${!conflictsResolved ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}>
                <input
                  type="checkbox"
                  disabled={!conflictsResolved}
                  checked={conflictsResolved ? propagateFields[key] : false}
                  onChange={(e) => setPropagateFields((prev) => ({ ...prev, [key]: e.target.checked }))}
                />
                <span>{PROP_LABELS[key]}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};