import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Layers, Trash2 } from "lucide-react";
import type { CabinetRow, UnifiedShelfRow } from "../../types.ts";
import {
  computeOverflowShelfGeometry,
  formatOverflowShelfSummary,
  normalizeOverflowConfig,
  type OverflowSide,
} from "../../../../shared/torah/overflowShelfGeometry.ts";

interface ShelfOverflowConfigSectionProps {
  selectedCab: CabinetRow;
  draftCabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
}

export const ShelfOverflowConfigSection: React.FC<ShelfOverflowConfigSectionProps> = ({
  selectedCab,
  draftCabinets,
  cabinetShelves = [],
  onRefreshCabinetShelves,
}) => {
  const existingForCab = useMemo(
    () =>
      cabinetShelves.filter(
        (s) =>
          s.cabinet_id === selectedCab.id ||
          (selectedCab.sync_id && s.cabinet_sync_id === selectedCab.sync_id)
      ),
    [cabinetShelves, selectedCab.id, selectedCab.sync_id]
  );

  const configuredShelfNumbers = useMemo(
    () =>
      existingForCab
        .filter((s) => Boolean(normalizeOverflowConfig(s)))
        .map((s) => s.shelf_number)
        .sort((a, b) => a - b),
    [existingForCab]
  );

  const shelfOptions = useMemo(() => {
    const baseCount = Math.max(1, Number(selectedCab.shelves_count) || 5);
    const maxNum = Math.max(baseCount + 1, ...configuredShelfNumbers, ...existingForCab.map((s) => s.shelf_number));
    return Array.from({ length: Math.min(30, maxNum) }, (_, i) => i + 1);
  }, [selectedCab.shelves_count, configuredShelfNumbers, existingForCab]);

  const neighborCandidates = useMemo(
    () =>
      draftCabinets.filter(
        (c) =>
          c.id !== selectedCab.id &&
          Boolean(String(c.sync_id || "").trim())
      ),
    [draftCabinets, selectedCab.id]
  );

  const [expanded, setExpanded] = useState(configuredShelfNumbers.length > 0);
  const [selectedShelfNum, setSelectedShelfNum] = useState<number>(
    configuredShelfNumbers[0] ?? Math.max(1, (Number(selectedCab.shelves_count) || 5) + 1)
  );
  const [neighborSyncId, setNeighborSyncId] = useState<string>("");
  const [overflowSide, setOverflowSide] = useState<OverflowSide>("right");
  const [shelfWidthInput, setShelfWidthInput] = useState<string>("100");
  const [offsetInput, setOffsetInput] = useState<string>("0");
  const [labelInput, setLabelInput] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const firstConfigured = configuredShelfNumbers[0];
    setSelectedShelfNum(firstConfigured ?? Math.max(1, (Number(selectedCab.shelves_count) || 5) + 1));
    setExpanded(configuredShelfNumbers.length > 0);
    setNotice(null);
    setErrorMsg(null);
    // Reset only when switching selected cabinet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCab.id]);

  const activeShelfRow = useMemo(
    () => existingForCab.find((s) => s.shelf_number === selectedShelfNum) ?? null,
    [existingForCab, selectedShelfNum]
  );

  const activeOverflow = useMemo(
    () => normalizeOverflowConfig(activeShelfRow),
    [activeShelfRow]
  );

  useEffect(() => {
    if (activeOverflow) {
      setNeighborSyncId(activeOverflow.overflow_cabinet_sync_id);
      setOverflowSide(activeOverflow.overflow_side);
      setShelfWidthInput(String(activeOverflow.overflow_width_cm));
      setOffsetInput(String(activeOverflow.overflow_offset_cm));
      setLabelInput(activeOverflow.shelf_display_label || "");
    } else {
      setNeighborSyncId("");
      setOverflowSide("right");
      const fallbackW =
        activeShelfRow?.width_cm && activeShelfRow.width_cm > 0
          ? activeShelfRow.width_cm
          : selectedCab.width_cm && selectedCab.width_cm > 0
          ? selectedCab.width_cm
          : 100;
      setShelfWidthInput(String(fallbackW));
      setOffsetInput("0");
      setLabelInput("");
    }
    setNotice(null);
    setErrorMsg(null);
  }, [selectedCab.id, selectedShelfNum, activeOverflow, activeShelfRow?.width_cm, selectedCab.width_cm]);

  const selectedNeighbor = useMemo(
    () => neighborCandidates.find((c) => c.sync_id === neighborSyncId) ?? null,
    [neighborCandidates, neighborSyncId]
  );

  const previewGeom = useMemo(() => {
    if (!selectedNeighbor) return null;
    const w = Number(shelfWidthInput);
    const off = Number(offsetInput);
    if (!Number.isFinite(w) || w <= 0) return null;
    return computeOverflowShelfGeometry({
      primaryWidthCm: selectedCab.width_cm,
      neighborWidthCm: selectedNeighbor.width_cm,
      overflowSide,
      shelfWidthCm: w,
      offsetFromPrimaryOuterCm: Number.isFinite(off) ? off : 0,
    });
  }, [selectedCab.width_cm, selectedNeighbor, overflowSide, shelfWidthInput, offsetInput]);

  const handleSave = async () => {
    setErrorMsg(null);
    setNotice(null);
    if (!neighborSyncId) {
      setErrorMsg("בחר ארון שכן חופף");
      return;
    }
    const w = Number(shelfWidthInput);
    const off = offsetInput.trim() === "" ? 0 : Number(offsetInput);
    if (!Number.isFinite(w) || w <= 0 || w > 1000) {
      setErrorMsg("רוחב המדף חייב להיות מספר בין 1 ל-1000 ס״מ");
      return;
    }
    if (!Number.isFinite(off) || Math.abs(off) > 1000) {
      setErrorMsg("מרחק ההתחלה אינו תקין");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(
        `/api/cabinets/${selectedCab.id}/shelves/${selectedShelfNum}/overflow`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            overflow_cabinet_sync_id: neighborSyncId,
            overflow_side: overflowSide,
            overflow_width_cm: w,
            overflow_offset_cm: off,
            shelf_display_label: labelInput.trim() || null,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בשמירת מדף חופף");
      await onRefreshCabinetShelves?.();
      setNotice("הגדרת המדף החופף נשמרה");
    } catch (err: any) {
      setErrorMsg(err?.message || "שגיאה בשמירה");
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setErrorMsg(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await fetch(
        `/api/cabinets/${selectedCab.id}/shelves/${selectedShelfNum}/overflow`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            overflow_cabinet_sync_id: null,
            overflow_side: null,
            overflow_width_cm: null,
            overflow_offset_cm: null,
            shelf_display_label: null,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "שגיאה בניקוי מדף חופף");
      await onRefreshCabinetShelves?.();
      setNotice("הגדרת החפיפה נוקתה");
    } catch (err: any) {
      setErrorMsg(err?.message || "שגיאה בניקוי");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pt-2.5 border-t border-[var(--otzar-border-muted)] text-xs space-y-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 font-semibold hover:text-[var(--otzar-accent)] cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
          <span>מדף חופף / תוספת עליונה</span>
          {configuredShelfNumbers.length > 0 && (
            <span className="text-[10px] font-bold text-[var(--otzar-accent)] tabular-nums">
              ({configuredShelfNumbers.length})
            </span>
          )}
        </span>
        {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {expanded && (
        <div className="p-2.5 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <label className="space-y-0.5 col-span-2">
              <span className="block text-[10px] text-[var(--otzar-text-muted)]">מדף בארון {selectedCab.code}</span>
              <select
                value={selectedShelfNum}
                onChange={(e) => setSelectedShelfNum(Number(e.target.value) || 1)}
                className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              >
                {shelfOptions.map((n) => {
                  const hasOv = configuredShelfNumbers.includes(n);
                  const isTopAdd = n > (Number(selectedCab.shelves_count) || 5);
                  return (
                    <option key={n} value={n}>
                      מדף {n}{isTopAdd ? " (תוספת עליונה)" : ""}{hasOv ? " · מוגדר כחופף" : ""}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="space-y-0.5 col-span-2">
              <span className="block text-[10px] text-[var(--otzar-text-muted)]">ארון שכן חופף</span>
              <select
                value={neighborSyncId}
                onChange={(e) => setNeighborSyncId(e.target.value)}
                className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                <option value="">— ללא חפיפה —</option>
                {neighborCandidates.map((c) => (
                  <option key={c.sync_id} value={c.sync_id || ""}>
                    ארון {c.code}{c.width_cm ? ` (${c.width_cm} ס״מ)` : ""}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-0.5 col-span-2">
              <span className="block text-[10px] text-[var(--otzar-text-muted)]">צד השכן במבט מול הארון</span>
              <select
                value={overflowSide}
                onChange={(e) => setOverflowSide(e.target.value === "left" ? "left" : "right")}
                className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                <option value="right">מימין לארון {selectedCab.code}</option>
                <option value="left">משמאל לארון {selectedCab.code}</option>
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="block text-[10px] text-[var(--otzar-text-muted)]">רוחב המדף (ס״מ)</span>
              <input
                type="number"
                min={1}
                max={1000}
                step={0.5}
                value={shelfWidthInput}
                onChange={(e) => setShelfWidthInput(e.target.value)}
                className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </label>

            <label className="space-y-0.5">
              <span className="block text-[10px] text-[var(--otzar-text-muted)]">מרחק מהקצה החיצוני (ס״מ)</span>
              <input
                type="number"
                min={-500}
                max={1000}
                step={0.5}
                value={offsetInput}
                onChange={(e) => setOffsetInput(e.target.value)}
                title="מרחק התחלת המדף מהקצה החיצוני של הארון הראשי לכיוון השכן (מותר 0 או ערך שלילי לבליטה)"
                className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </label>

            <label className="space-y-0.5 col-span-2">
              <span className="block text-[10px] text-[var(--otzar-text-muted)]">תווית מדף (אופציונלי)</span>
              <input
                type="text"
                maxLength={40}
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="למשל: תוספת עליונה"
                className="w-full px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              />
            </label>
          </div>

          {previewGeom && selectedNeighbor && (
            <div className="p-2 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] space-y-1.5">
              <div className="text-[10px] text-[var(--otzar-text-muted)] text-center">
                תצוגה חזיתית חיה (מול הקיר)
              </div>
              <div dir="ltr" className="relative w-full h-14">
                {/* Top overlapping shelf */}
                <div
                  className="absolute top-1 h-4 rounded-sm overflow-hidden border border-orange-600/80 bg-amber-100/70 dark:bg-amber-900/30"
                  style={{
                    left: `${previewGeom.shelfRect.leftPct}%`,
                    width: `${previewGeom.shelfRect.widthPct}%`,
                  }}
                >
                  {previewGeom.shelfPrimarySegRect && previewGeom.shelfRect.widthPct > 0 && (
                    <div
                      className="absolute top-0 bottom-0 bg-[var(--otzar-accent)]"
                      style={{
                        left: `${((previewGeom.shelfPrimarySegRect.leftPct - previewGeom.shelfRect.leftPct) / previewGeom.shelfRect.widthPct) * 100}%`,
                        width: `${(previewGeom.shelfPrimarySegRect.widthPct / previewGeom.shelfRect.widthPct) * 100}%`,
                      }}
                    />
                  )}
                  {previewGeom.shelfNeighborSegRect && previewGeom.shelfRect.widthPct > 0 && (
                    <div
                      className="absolute top-0 bottom-0 bg-orange-300/70 dark:bg-orange-400/35 border-l border-dashed border-orange-600"
                      style={{
                        left: `${((previewGeom.shelfNeighborSegRect.leftPct - previewGeom.shelfRect.leftPct) / previewGeom.shelfRect.widthPct) * 100}%`,
                        width: `${(previewGeom.shelfNeighborSegRect.widthPct / previewGeom.shelfRect.widthPct) * 100}%`,
                      }}
                    />
                  )}
                </div>
                {/* Primary cabinet base */}
                <div
                  dir="rtl"
                  className="absolute top-6 bottom-0 rounded-sm border border-[var(--otzar-accent)] bg-[var(--otzar-surface)] flex items-center justify-center text-[10px] font-bold truncate px-1"
                  style={{
                    left: `${previewGeom.primaryRect.leftPct}%`,
                    width: `${previewGeom.primaryRect.widthPct}%`,
                  }}
                >
                  {selectedCab.code}
                </div>
                {/* Neighbor cabinet base */}
                <div
                  dir="rtl"
                  className="absolute top-6 bottom-0 rounded-sm border border-dashed border-[var(--otzar-text-muted)] bg-[var(--otzar-surface-alt)] opacity-75 flex items-center justify-center text-[10px] truncate px-1"
                  style={{
                    left: `${previewGeom.neighborRect.leftPct}%`,
                    width: `${previewGeom.neighborRect.widthPct}%`,
                  }}
                >
                  {selectedNeighbor.code}
                </div>
              </div>
              <div className="text-[10px] text-center text-[var(--otzar-text)] font-medium tabular-nums">
                {formatOverflowShelfSummary(previewGeom, selectedCab.code, selectedNeighbor.code)}
              </div>
            </div>
          )}

          {errorMsg && <div className="text-[11px] text-red-600 font-medium">{errorMsg}</div>}
          {notice && <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">{notice}</div>}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={saving || !neighborSyncId}
              onClick={handleSave}
              className="flex-1 py-1.5 rounded bg-[var(--otzar-accent)] text-white font-semibold hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
            >
              {saving ? "שומר..." : "שמור חפיפה"}
            </button>
            {(activeOverflow || neighborSyncId) && (
              <button
                type="button"
                disabled={saving}
                onClick={handleClear}
                title="נקה הגדרת חפיפה"
                className="px-2 py-1.5 rounded border border-[var(--otzar-border-muted)] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" />
                <span>נקה</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
