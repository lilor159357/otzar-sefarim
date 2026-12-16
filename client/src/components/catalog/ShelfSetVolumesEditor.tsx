import React from "react";
import {
  ArrowLeftRight,
  BookCopy,
  ChevronDown,
  ChevronUp,
  FileText,
  Plus,
  Trash2,
} from "lucide-react";
import type { BookRow, VolumeNotationRule } from "../../types.ts";
import {
  compareSetBooks,
  formatBookDisplayParts,
  formatHebrewGlobalRange,
  parseGlobalNumberRangeInput,
  suggestNextVolume,
  type BookDisplayLayoutConfig,
} from "../../lib/torahUtils.ts";
import { useStrings } from "../../lib/stringsContext.tsx";
import {
  ensureRowScanOrder,
  isShelfSetRowTitleRedundant,
  normalizeShelfSetVolumeRow,
  resolveShelfSetBookTitle,
  reverseShelfSetRows,
  sortRowsByScanOrder,
} from "../../../../shared/torah/shelfSetRows.ts";
import type { RevVolumeRow } from "./catalogTypes.ts";

interface ShelfSetVolumesEditorProps {
  revVolumes: RevVolumeRow[];
  setRevVolumes: React.Dispatch<React.SetStateAction<RevVolumeRow[]>>;
  revSubSeries: string;
  revSetName?: string;
  revTitle?: string;
  shelfScanSortMode: "scan" | "torah";
  setShelfScanSortMode: React.Dispatch<React.SetStateAction<"scan" | "torah">>;
  uncertainOrder?: boolean;
  setUncertainOrder?: React.Dispatch<React.SetStateAction<boolean>>;
  volumeNotationRules?: VolumeNotationRule[];
  books?: BookRow[];
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
}

const SHELF_ROW_GRID_COLS =
  "grid grid-cols-[40px_56px_minmax(0,1.05fr)_minmax(0,1.15fr)_46px_minmax(0,1.05fr)_54px] gap-1 items-center";

interface GlobalNumberCellInputProps {
  value: number | null | undefined;
  endValue?: number | null | undefined;
  onCommit: (nextStart: number | null, nextEnd: number | null) => void;
  title: string;
}

const GlobalNumberCellInput: React.FC<GlobalNumberCellInputProps> = ({
  value,
  endValue,
  onCommit,
  title,
}) => {
  const [draft, setDraft] = React.useState<string | null>(null);
  const formatted = formatHebrewGlobalRange(value, endValue);
  const displayValue = draft !== null ? draft : formatted;
  const isInvalid = Boolean(draft !== null && draft.trim() && !parseGlobalNumberRangeInput(draft));

  return (
    <input
      type="text"
      value={displayValue}
      onFocus={() => setDraft(formatted)}
      onChange={(e) => {
        const nextDraft = e.target.value;
        setDraft(nextDraft);
        if (!nextDraft.trim()) {
          onCommit(null, null);
          return;
        }
        const parsed = parseGlobalNumberRangeInput(nextDraft);
        if (parsed != null) {
          onCommit(parsed.start, parsed.end);
        }
      }}
      onBlur={() => {
        if (draft !== null) {
          if (!draft.trim()) {
            onCommit(null, null);
            setDraft(null);
            return;
          }
          const parsed = parseGlobalNumberRangeInput(draft);
          if (parsed != null) {
            onCommit(parsed.start, parsed.end);
            setDraft(null);
          }
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      placeholder="—"
      title={isInvalid ? "טווח לא תקין — הזן מספר (ג׳) או טווח רציף (ד׳–ה׳)" : title}
      className={[
        "w-full min-w-0 px-1 py-1 rounded border bg-[var(--otzar-bg)] text-xs text-center font-medium",
        isInvalid ? "border-red-500 text-red-600" : "border-[var(--otzar-border-muted)]",
      ].join(" ")}
    />
  );
};

export const ShelfSetVolumesEditor: React.FC<ShelfSetVolumesEditorProps> = ({
  revVolumes,
  setRevVolumes,
  revSubSeries,
  revSetName = "",
  revTitle = "",
  shelfScanSortMode,
  setShelfScanSortMode,
  uncertainOrder: controlledUncertainOrder,
  setUncertainOrder: controlledSetUncertainOrder,
  volumeNotationRules,
  books,
  bookDisplayLayout,
}) => {
  const { t } = useStrings();
  const [localUncertainOrder, setLocalUncertainOrder] = React.useState(false);
  const uncertainOrder = controlledUncertainOrder ?? localUncertainOrder;
  const setUncertainOrder = controlledSetUncertainOrder ?? setLocalUncertainOrder;
  const [expandedOverrides, setExpandedOverrides] = React.useState<Record<number, boolean | undefined>>({});

  const effectiveBaseTitle = revTitle.trim() || revSetName.trim();

  const existingSetSiblings = React.useMemo(() => {
    const sn = revSetName.trim();
    if (!sn || !Array.isArray(books)) return [];
    return books.filter((b) => String(b.set_name || "").trim() === sn);
  }, [books, revSetName]);

  const draftPreviewEntries = React.useMemo(() => {
    const sn = revSetName.trim();
    return revVolumes.map((row) => {
      const sanitized = normalizeShelfSetVolumeRow(row, {
        setName: sn,
        baseTitle: effectiveBaseTitle,
      });
      const rowSubSeries = String(sanitized.sub_series || revSubSeries || "").trim();
      const resolvedTitle = resolveShelfSetBookTitle({
        rowTitle: sanitized.title,
        setName: sn,
        baseTitle: effectiveBaseTitle,
        subSeries: rowSubSeries,
        volume: sanitized.volume,
        setGlobalNumber: sanitized.set_global_number,
        coverageRange: sanitized.coverage_range,
        notes: sanitized.notes,
      });
      return {
        title: resolvedTitle,
        set_name: sn,
        sub_series: rowSubSeries || undefined,
        volume: sanitized.volume || "",
        set_global_number: sanitized.set_global_number ?? null,
        set_global_end: sanitized.set_global_end ?? null,
        coverage_range: sanitized.coverage_range || undefined,
      };
    });
  }, [revVolumes, revSetName, revSubSeries, effectiveBaseTitle]);

  const sameSetDraft = React.useMemo(
    () => [...existingSetSiblings, ...draftPreviewEntries],
    [existingSetSiblings, draftPreviewEntries]
  );

  const rowPreviews = React.useMemo(
    () =>
      draftPreviewEntries.map((entry) => ({
        title: entry.title,
        parts: formatBookDisplayParts(entry, sameSetDraft, bookDisplayLayout, { mode: "desktop" }),
      })),
    [draftPreviewEntries, sameSetDraft, bookDisplayLayout]
  );

  React.useEffect(() => {
    setExpandedOverrides({});
  }, [revVolumes.length, uncertainOrder]);

  const rowHasExtraDetails = (row: RevVolumeRow): boolean => {
    if (String(row.notes || "").trim()) return true;
    const rowTitle = String(row.title || "").trim();
    if (!rowTitle) return false;
    return !isShelfSetRowTitleRedundant(rowTitle, {
      subSeries: row.sub_series || revSubSeries,
      setName: revSetName,
      baseTitle: revTitle,
      volume: row.volume,
    });
  };

  const isRowExpanded = (row: RevVolumeRow, idx: number): boolean => {
    if (expandedOverrides[idx] !== undefined) return Boolean(expandedOverrides[idx]);
    return uncertainOrder || rowHasExtraDetails(row);
  };

  const toggleRowExpanded = (row: RevVolumeRow, idx: number) => {
    const currentlyOpen = isRowExpanded(row, idx);
    setExpandedOverrides((prev) => ({ ...prev, [idx]: !currentlyOpen }));
  };

  const moveRow = (fromIdx: number, delta: -1 | 1) => {
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= revVolumes.length) return;
    setRevVolumes((prev) => {
      const next = ensureRowScanOrder(prev);
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return shelfScanSortMode === "scan"
        ? next.map((row, idx) => ({ ...row, scanOrder: idx }))
        : next;
    });
    setExpandedOverrides({});
  };

  return (
    <div className="md:col-span-2 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface-alt)] p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[var(--otzar-border-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-bold flex items-center gap-1.5">
            <BookCopy className="w-4 h-4 text-[var(--otzar-accent)]" />
            כרכים ועותקים שזוהו על המדף ({revVolumes.length} שורות)
          </span>
          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--otzar-text-muted)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={uncertainOrder}
              onChange={(e) => setUncertainOrder(e.target.checked)}
              className="rounded accent-[var(--otzar-accent)]"
            />
            <span>{t("catalog.uncertainOrderToggle")}</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)] text-[11px]">
            <button
              type="button"
              onClick={() => {
                setShelfScanSortMode("scan");
                setRevVolumes((prev) => sortRowsByScanOrder(prev));
                setExpandedOverrides({});
              }}
              className={`px-2 py-1 rounded cursor-pointer font-semibold ${
                shelfScanSortMode === "scan"
                  ? "bg-[var(--otzar-accent)] text-white"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
              }`}
            >
              סדר מדף
            </button>
            <button
              type="button"
              onClick={() => {
                setShelfScanSortMode("torah");
                setRevVolumes((prev) =>
                  ensureRowScanOrder(prev).sort((a, b) =>
                    compareSetBooks(
                      {
                        volume: a.volume,
                        sub_series: a.sub_series || revSubSeries,
                        set_global_number: a.set_global_number,
                        set_global_end: a.set_global_end,
                        title: a.title || a.sub_series || a.volume,
                      },
                      {
                        volume: b.volume,
                        sub_series: b.sub_series || revSubSeries,
                        set_global_number: b.set_global_number,
                        set_global_end: b.set_global_end,
                        title: b.title || b.sub_series || b.volume,
                      },
                      volumeNotationRules
                    )
                  )
                );
                setExpandedOverrides({});
              }}
              className={`px-2 py-1 rounded cursor-pointer font-semibold ${
                shelfScanSortMode === "torah"
                  ? "bg-[var(--otzar-accent)] text-white"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
              }`}
            >
              סדר כרכים תורני
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setRevVolumes((prev) => reverseShelfSetRows(prev));
              setExpandedOverrides({});
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface)] text-xs font-medium cursor-pointer"
            title="הפוך סדר שורות (ימין-שמאל)"
          >
            <ArrowLeftRight className="w-3 h-3 text-[var(--otzar-accent)]" />
            הפוך ימין ↔ שמאל
          </button>
          <button
            type="button"
            onClick={() => {
              const lastVol = revVolumes[revVolumes.length - 1]?.volume || "";
              const existingMaxGlobal = revVolumes.reduce((max, r) => {
                const gn = r.set_global_number != null ? Number(r.set_global_number) : 0;
                const gnEnd = r.set_global_end != null ? Number(r.set_global_end) : gn;
                const rowMax = Math.max(Number.isFinite(gn) ? Math.round(gn) : 0, Number.isFinite(gnEnd) ? Math.round(gnEnd) : 0);
                return rowMax > max ? rowMax : max;
              }, 0);
              const existingMaxScanOrder = revVolumes.reduce((max, r, idx) => {
                const so = typeof r.scanOrder === "number" && Number.isFinite(r.scanOrder) ? r.scanOrder : idx;
                return so > max ? so : max;
              }, -1);
              const usesGlobalWithSubSeriesOnly =
                existingMaxGlobal > 0 &&
                revVolumes.length > 0 &&
                revVolumes.every((r) => Boolean(String(r.sub_series || "").trim()) && !String(r.volume || "").trim());
              const nextVol =
                uncertainOrder || usesGlobalWithSubSeriesOnly
                  ? ""
                  : suggestNextVolume(lastVol) || `חלק ${revVolumes.length + 1}`;
              setRevVolumes((prev) => [
                ...ensureRowScanOrder(prev),
                {
                  title: "",
                  volume: nextVol,
                  sub_series: revSubSeries,
                  set_global_number: existingMaxGlobal > 0 ? existingMaxGlobal + 1 : null,
                  set_global_end: null,
                  copiesCount: 1,
                  notes: "",
                  scanOrder: existingMaxScanOrder + 1,
                },
              ]);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--otzar-accent)] text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            הוסף כרך
          </button>
        </div>
      </div>

      <div className="space-y-1">
        <div className={`${SHELF_ROW_GRID_COLS} px-1.5 pb-1 text-[11px] font-semibold text-[var(--otzar-text-muted)]`}>
          <span className="text-center truncate">{t("catalog.shelfSetColOrder")}</span>
          <span className="text-center truncate">{t("catalog.shelfSetColGlobalNumber")}</span>
          <span className="truncate">{t("catalog.shelfSetColSubSeries")}</span>
          <span className="truncate">{t("catalog.shelfSetColVolume")}</span>
          <span className="text-center truncate">{t("catalog.shelfSetColCopies")}</span>
          <span className="truncate">{t("catalog.shelfSetColCoverage")}</span>
          <span className="text-center truncate">{t("catalog.shelfSetColActions")}</span>
        </div>

          <div className="space-y-1 max-h-[460px] overflow-y-auto pl-0.5">
            {revVolumes.map((row, idx) => {
              const expanded = isRowExpanded(row, idx);
              const hasDetails = rowHasExtraDetails(row);
              const preview = rowPreviews[idx];
              const previewHeadline = preview?.title
                ? [
                    preview.parts.prefixParts.length > 0 ? preview.parts.prefixParts.join(" · ") : "",
                    preview.title,
                    preview.parts.headerParts.length > 0 ? preview.parts.headerParts.join(" · ") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "";
              const previewSub = preview?.parts.subtitleParts.length
                ? preview.parts.subtitleParts.join(" · ")
                : "";
              return (
                <div
                  key={idx}
                  className="px-1.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                >
                  <div className={SHELF_ROW_GRID_COLS}>
                    <div className="flex items-center justify-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveRow(idx, -1)}
                        title={t("catalog.moveRowUpTitle")}
                        className="p-0.5 rounded hover:bg-[var(--otzar-surface)] text-[var(--otzar-text-muted)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === revVolumes.length - 1}
                        onClick={() => moveRow(idx, 1)}
                        title={t("catalog.moveRowDownTitle")}
                        className="p-0.5 rounded hover:bg-[var(--otzar-surface)] text-[var(--otzar-text-muted)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <GlobalNumberCellInput
                      value={row.set_global_number}
                      endValue={row.set_global_end}
                      title={t("catalog.setGlobalNumberLabel")}
                      onCommit={(nextStart, nextEnd) =>
                        setRevVolumes((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, set_global_number: nextStart, set_global_end: nextEnd } : r))
                        )
                      }
                    />

                    <input
                      type="text"
                      value={row.sub_series || ""}
                      onChange={(e) =>
                        setRevVolumes((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, sub_series: e.target.value } : r))
                        )
                      }
                      placeholder="תת-סדרה / מסכת"
                      className="w-full min-w-0 px-1.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"
                    />

                    <input
                      type="text"
                      value={row.volume}
                      onChange={(e) =>
                        setRevVolumes((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, volume: e.target.value } : r))
                        )
                      }
                      placeholder="חלק א׳ / כרך ג׳"
                      className="w-full min-w-0 px-1.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs font-bold"
                    />

                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={row.copiesCount}
                      onChange={(e) =>
                        setRevVolumes((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, copiesCount: Math.max(1, Number(e.target.value) || 1) } : r
                          )
                        )
                      }
                      title="כמות עותקים"
                      className="w-full min-w-0 px-0.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs text-center tabular-nums font-bold"
                    />

                    <input
                      type="text"
                      value={row.coverage_range || ""}
                      onChange={(e) =>
                        setRevVolumes((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, coverage_range: e.target.value } : r))
                        )
                      }
                      placeholder="טווח סימנים / דפים"
                      className="w-full min-w-0 px-1.5 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"
                    />

                    <div className="flex items-center justify-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => toggleRowExpanded(row, idx)}
                        title={t("catalog.shelfSetExpandRowTooltip")}
                        className={`p-1 rounded cursor-pointer transition-colors ${
                          expanded
                            ? "bg-[var(--otzar-accent)]/15 text-[var(--otzar-accent)]"
                            : hasDetails
                            ? "text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface)]"
                            : "text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface)]"
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRevVolumes((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        title="הסר שורה"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {previewHeadline && (
                    <div
                      className="mt-1 px-1 text-[11px] text-[var(--otzar-text-muted)] truncate flex items-center gap-1"
                      title={previewSub ? `${previewHeadline} · ${previewSub}` : previewHeadline}
                    >
                      <span className="shrink-0 opacity-75">תצוגה סופית בחיפוש:</span>
                      <span className="font-medium text-[var(--otzar-text)] truncate">{previewHeadline}</span>
                      {previewSub && <span className="shrink-0 opacity-80">· {previewSub}</span>}
                    </div>
                  )}

                  {expanded && (
                    <div className="grid grid-cols-12 gap-1.5 items-center pt-1.5 mt-1.5 border-t border-dashed border-[var(--otzar-border-muted)]">
                      <input
                        type="text"
                        value={row.title || ""}
                        onChange={(e) =>
                          setRevVolumes((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                          )
                        }
                        placeholder={t("catalog.rowTitlePlaceholder")}
                        className="col-span-6 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs font-medium"
                      />
                      <input
                        type="text"
                        value={row.notes || ""}
                        onChange={(e) =>
                          setRevVolumes((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, notes: e.target.value } : r))
                          )
                        }
                        placeholder="הערה לשורה (אופציונלי)"
                        className="col-span-6 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"
                      />
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
};
