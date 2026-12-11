import React from "react";
import { ArrowLeftRight, BookCopy, ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import type { VolumeNotationRule } from "../../types.ts";
import { compareSetBooks, suggestNextVolume } from "../../lib/torahUtils.ts";
import { useStrings } from "../../lib/stringsContext.tsx";
import type { RevVolumeRow } from "./catalogTypes.ts";

interface ShelfSetVolumesEditorProps {
  revVolumes: RevVolumeRow[];
  setRevVolumes: React.Dispatch<React.SetStateAction<RevVolumeRow[]>>;
  revSubSeries: string;
  shelfScanSortMode: "scan" | "torah";
  setShelfScanSortMode: React.Dispatch<React.SetStateAction<"scan" | "torah">>;
  uncertainOrder?: boolean;
  setUncertainOrder?: React.Dispatch<React.SetStateAction<boolean>>;
  volumeNotationRules?: VolumeNotationRule[];
}

export const ShelfSetVolumesEditor: React.FC<ShelfSetVolumesEditorProps> = ({
  revVolumes,
  setRevVolumes,
  revSubSeries,
  shelfScanSortMode,
  setShelfScanSortMode,
  uncertainOrder: controlledUncertainOrder,
  setUncertainOrder: controlledSetUncertainOrder,
  volumeNotationRules,
}) => {
  const { t } = useStrings();
  const [localUncertainOrder, setLocalUncertainOrder] = React.useState(false);
  const uncertainOrder = controlledUncertainOrder ?? localUncertainOrder;
  const setUncertainOrder = controlledSetUncertainOrder ?? setLocalUncertainOrder;

  const moveRow = (fromIdx: number, delta: -1 | 1) => {
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= revVolumes.length) return;
    setRevVolumes((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  return (
    <div className="md:col-span-2 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface-alt)] p-3 space-y-2.5">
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
              onClick={() => setShelfScanSortMode("scan")}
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
                  [...prev].sort((a, b) =>
                    compareSetBooks(
                      {
                        volume: a.volume,
                        sub_series: a.sub_series || revSubSeries,
                        set_global_number: a.set_global_number,
                        title: a.title || a.sub_series || a.volume,
                      },
                      {
                        volume: b.volume,
                        sub_series: b.sub_series || revSubSeries,
                        set_global_number: b.set_global_number,
                        title: b.title || b.sub_series || b.volume,
                      },
                      volumeNotationRules
                    )
                  )
                );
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
            onClick={() => setRevVolumes((prev) => [...prev].reverse())}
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
              const nextVol = uncertainOrder
                ? ""
                : suggestNextVolume(lastVol) || `חלק ${revVolumes.length + 1}`;
              setRevVolumes((prev) => [
                ...prev,
                {
                  title: "",
                  volume: nextVol,
                  sub_series: revSubSeries,
                  copiesCount: 1,
                  notes: "",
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

      <div className="space-y-1.5 max-h-72 overflow-y-auto">
        {revVolumes.map((row, idx) => (
          <div key={idx} className="p-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] space-y-1.5">
            <div className="grid grid-cols-12 gap-1.5 items-center">
              <div className="col-span-1 flex items-center justify-center gap-0.5">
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
              <input
                type="text"
                value={row.title || ""}
                onChange={(e) =>
                  setRevVolumes((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                  )
                }
                placeholder={t("catalog.rowTitlePlaceholder")}
                className="col-span-4 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs font-medium"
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
                className="col-span-3 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs"
              />
              <input
                type="text"
                value={row.volume}
                onChange={(e) =>
                  setRevVolumes((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, volume: e.target.value } : r))
                  )
                }
                placeholder="כרך / סימון (אופציונלי)"
                className="col-span-2 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs font-bold"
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
                className="col-span-1 px-1 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs text-center tabular-nums font-bold"
              />
              <div className="col-span-1 flex justify-center">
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

            <div className="grid grid-cols-12 gap-1.5 items-center pr-6">
              <input
                type="text"
                value={row.coverage_range || ""}
                onChange={(e) =>
                  setRevVolumes((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, coverage_range: e.target.value } : r))
                  )
                }
                placeholder="טווח סימנים / דפים"
                className="col-span-5 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[11px]"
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
                className="col-span-7 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[11px]"
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
