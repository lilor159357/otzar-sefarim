import React from "react";
import { CheckSquare, Layers, Printer, Send } from "lucide-react";
import type { CabinetRow } from "../../types.ts";

interface SearchBulkActionBarProps {
  selectedCount: number;
  onClearSelection: () => void;
  cabinets: CabinetRow[];
  quickShelfCabId: string;
  onQuickShelfCabIdChange: (cabId: string) => void;
  quickShelfNum: number;
  onQuickShelfNumChange: (shelfNum: number) => void;
  quickShelfMax: number;
  applyingBulk: boolean;
  onQuickAssignShelfBulk: () => void;
  onOpenBulkEditModal: () => void;
  onBulkSendToQueue: () => void;
  onOpenLabelsForShelf?: (cabinetCode: string, shelfNumber: number) => void;
}

export const SearchBulkActionBar: React.FC<SearchBulkActionBarProps> = ({
  selectedCount,
  onClearSelection,
  cabinets,
  quickShelfCabId,
  onQuickShelfCabIdChange,
  quickShelfNum,
  onQuickShelfNumChange,
  quickShelfMax,
  applyingBulk,
  onQuickAssignShelfBulk,
  onOpenBulkEditModal,
  onBulkSendToQueue,
  onOpenLabelsForShelf,
}) => {
  const quickShelfCab = cabinets.find((c) => String(c.id) === quickShelfCabId) || null;
  return (
    <div className="shrink-0 p-3 rounded-xl border border-[var(--otzar-accent)]/50 bg-[var(--otzar-surface)] flex flex-wrap items-center justify-between gap-3 text-xs">
      <div className="flex items-center gap-2 font-bold text-[var(--otzar-accent)] tabular-nums">
        <CheckSquare className="w-4 h-4 shrink-0" />
        <span>נבחרו {selectedCount} ספרים</span>
        <button
          type="button"
          onClick={onClearSelection}
          className="text-[11px] font-normal text-[var(--otzar-text-muted)] hover:underline cursor-pointer mr-1"
        >
          נקה בחירה
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* Quick Shelf Placement */}
        <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
          <span className="font-semibold text-[var(--otzar-text-muted)]">שבץ למדף:</span>
          <select
            value={quickShelfCabId}
            onChange={(e) => {
              onQuickShelfCabIdChange(e.target.value);
              onQuickShelfNumChange(1);
            }}
            className="bg-transparent border-none text-xs font-semibold focus:outline-none cursor-pointer"
          >
            {cabinets.map((c) => (
              <option key={c.id} value={String(c.id)}>
                ארון {c.code}
              </option>
            ))}
          </select>
          <select
            value={quickShelfNum}
            onChange={(e) => onQuickShelfNumChange(Number(e.target.value) || 1)}
            className="bg-transparent border-none text-xs font-semibold tabular-nums focus:outline-none cursor-pointer"
          >
            {Array.from({ length: quickShelfMax }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                מדף {n}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={applyingBulk || !quickShelfCabId}
            onClick={onQuickAssignShelfBulk}
            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-bold hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
          >
            {applyingBulk ? "משבץ..." : "החל מיקום"}
          </button>
          {onOpenLabelsForShelf && quickShelfCab?.code && (
            <button
              type="button"
              onClick={() => onOpenLabelsForShelf(quickShelfCab.code, quickShelfNum)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-[var(--otzar-text)] font-semibold hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
              title="פתח את מסך הדפסת המדבקות מסונן לארון ומדף זה"
            >
              <Printer className="w-3 h-3 text-[var(--otzar-accent)]" />
              <span>הדפס מדבקות למדף זה</span>
            </button>
          )}
        </div>

        {/* Full Selective Bulk Edit */}
        <button
          type="button"
          disabled={applyingBulk}
          onClick={onOpenBulkEditModal}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold bg-[var(--otzar-accent)] text-white hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
        >
          <Layers className="w-3.5 h-3.5" />
          <span>עריכה קבוצתית לכל השדות</span>
        </button>

        {/* Bulk Send Back to AI Queue */}
        <button
          type="button"
          disabled={applyingBulk}
          onClick={onBulkSendToQueue}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold border border-[var(--otzar-accent)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
          <span>שלח נבחרים לתור AI</span>
        </button>
      </div>
    </div>
  );
};