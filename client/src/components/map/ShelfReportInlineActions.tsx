import React, { useState } from "react";
import { Check, Pencil, RotateCcw, X } from "lucide-react";
import { computeFreeCmFromStandingCm, type ShelfType } from "../../../../shared/torah/shelfModel.ts";

interface ShelfReportInlineActionsProps {
  cabinetId: number;
  shelfNumber: number;
  shelfType: ShelfType;
  widthCm: number;
  standingCm: number;
  lyingCm: number;
  isMeasured: boolean;
  needsRemeasure?: boolean;
  staleAdditionsCount?: number;
  onChanged: () => void;
}

export const ShelfReportInlineActions: React.FC<ShelfReportInlineActionsProps> = ({
  cabinetId,
  shelfNumber,
  shelfType,
  widthCm,
  standingCm,
  lyingCm,
  isMeasured,
  needsRemeasure = false,
  staleAdditionsCount = 0,
  onChanged,
}) => {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draftType, setDraftType] = useState<ShelfType>(shelfType);
  const [draftWidth, setDraftWidth] = useState(String(widthCm || 116));
  const [draftFree, setDraftFree] = useState(
    String(computeFreeCmFromStandingCm(widthCm || 116, standingCm || 0))
  );
  const [draftStanding, setDraftStanding] = useState(String(standingCm || 0));
  const [draftLying, setDraftLying] = useState(String(lyingCm || 0));

  const openEditor = () => {
    const safeW = widthCm > 0 ? widthCm : 116;
    setDraftType(shelfType);
    setDraftWidth(String(safeW));
    setDraftFree(String(isMeasured ? computeFreeCmFromStandingCm(safeW, standingCm || 0) : ""));
    setDraftStanding(String(isMeasured ? standingCm || 0 : 0));
    setDraftLying(String(isMeasured ? lyingCm || 0 : 0));
    setErr(null);
    setEditing(true);
  };

  const handleSave = async () => {
    const w = Number(draftWidth);
    if (!Number.isFinite(w) || w <= 0) {
      setErr("רוחב חייב להיות גדול מ-0");
      return;
    }
    const lying = draftLying.trim() === "" ? 0 : Math.max(0, Number(draftLying) || 0);
    const body: Record<string, unknown> = {
      shelfType: draftType,
      widthCm: w,
      lyingCm: lying,
    };
    if (draftType === "standard") {
      const f = draftFree.trim() === "" ? 0 : Number(draftFree);
      if (!Number.isFinite(f) || f < 0) {
        setErr("שטח פנוי חייב להיות 0 ומעלה");
        return;
      }
      body.freeCm = f;
    } else {
      const st = draftStanding.trim() === "" ? 0 : Number(draftStanding);
      if (!Number.isFinite(st) || st < 0) {
        setErr("אורך ספרים חייב להיות 0 ומעלה");
        return;
      }
      body.standingCm = st;
    }

    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/cabinets/${cabinetId}/shelves/${shelfNumber}/measure`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "שמירה נכשלה");
      }
      setEditing(false);
      onChanged();
    } catch (e: any) {
      setErr(e?.message || "שמירה נכשלה");
    } finally {
      setBusy(false);
    }
  };

  const handleMarkFull = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/cabinets/${cabinetId}/shelves/${shelfNumber}/mark-full`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(widthCm > 0 ? { widthCm } : {}),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "סימון המדף כמלא נכשל");
      }
      setEditing(false);
      onChanged();
    } catch (e: any) {
      setErr(e?.message || "סימון המדף כמלא נכשל");
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/cabinets/${cabinetId}/shelves/${shelfNumber}/reset`, {
        method: "POST",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "איפוס נכשל");
      }
      setEditing(false);
      onChanged();
    } catch (e: any) {
      setErr(e?.message || "איפוס נכשל");
    } finally {
      setBusy(false);
    }
  };

  if (shelfNumber <= 0) return <span className="text-[var(--otzar-text-muted)]">—</span>;

  if (!editing) {
    return (
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={openEditor}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] text-[11px] font-medium cursor-pointer"
        >
          <Pencil className="w-3 h-3" />
          <span>ערוך</span>
        </button>
        {isMeasured && needsRemeasure && shelfType === "standard" && (
          <button
            type="button"
            disabled={busy}
            onClick={handleMarkFull}
            title={
              staleAdditionsCount > 0
                ? `סמן מדף זה כמלא (0 פנוי) ושמור שוכבים — נוספו ${staleAdditionsCount} ספרים`
                : "סמן מדף זה כמלא (0 פנוי) ושמור שוכבים"
            }
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
          >
            <Check className="w-3 h-3" />
            <span>סמן כמלא (0 פנוי)</span>
          </button>
        )}
        {isMeasured && (
          <button
            type="button"
            disabled={busy}
            onClick={handleReset}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 text-[11px] font-medium cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3 h-3" />
            <span>אפס מדידה</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="p-2 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] space-y-1.5 min-w-[230px]">
      <div className="flex items-center gap-1.5">
        <select
          value={draftType}
          onChange={(e) => setDraftType(e.target.value as ShelfType)}
          className="px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[11px]"
        >
          <option value="standard">תקני</option>
          <option value="overflow">גג / מאולתר</option>
        </select>
        <label className="inline-flex items-center gap-1 text-[11px]">
          <span>רוחב:</span>
          <input
            type="number"
            min={1}
            step="0.5"
            value={draftWidth}
            onChange={(e) => setDraftWidth(e.target.value)}
            className="w-14 px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {draftType === "standard" ? (
          <label className="inline-flex items-center gap-1">
            <span>פנוי:</span>
            <input
              type="number"
              min={0}
              step="0.5"
              placeholder="0 למלא"
              value={draftFree}
              onChange={(e) => setDraftFree(e.target.value)}
              className="w-16 px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
            />
          </label>
        ) : (
          <label className="inline-flex items-center gap-1">
            <span>אורך ספרים:</span>
            <input
              type="number"
              min={0}
              step="0.5"
              placeholder="0"
              value={draftStanding}
              onChange={(e) => setDraftStanding(e.target.value)}
              className="w-16 px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
            />
          </label>
        )}
        <label className="inline-flex items-center gap-1">
          <span>שוכבים:</span>
          <input
            type="number"
            min={0}
            step="0.5"
            value={draftLying}
            onChange={(e) => setDraftLying(e.target.value)}
            className="w-14 px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </label>
      </div>
      {err && <div className="text-[11px] text-red-600">{err}</div>}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={handleSave}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--otzar-accent)] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
        >
          <Check className="w-3 h-3" />
          <span>{busy ? "שומר..." : "שמור"}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setEditing(false)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border-muted)] text-[11px] cursor-pointer"
        >
          <X className="w-3 h-3" />
          <span>ביטול</span>
        </button>
      </div>
    </div>
  );
};
