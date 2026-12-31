import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Layers, Trash2 } from "lucide-react";
import type { CabinetRow, ShelvingCabinetReport, UnifiedShelfRow } from "../../types.ts";
import {
  computeShelfIncomingCoverage,
  detectTopRowNeighborOnlyShift,
  evaluateOutgoingShelfAgainstIncoming,
  findIncomingShelfNumbers,
  findIncomingShelfOverlaps,
  formatOverflowOffsetFieldLabel,
  normalizeOverflowConfig,
  type OverflowSide,
} from "../../../../shared/torah/overflowShelfGeometry.ts";
import { OverflowShelfWallDiagram } from "../location/OverflowShelfWallDiagram.tsx";

interface ShelfOverflowConfigSectionProps {
  selectedCab: CabinetRow;
  draftCabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  cabinetReport?: ShelvingCabinetReport | null;
  onRefreshCabinetShelves?: () => Promise<void>;
}

export const ShelfOverflowConfigSection: React.FC<ShelfOverflowConfigSectionProps> = ({
  selectedCab,
  draftCabinets,
  cabinetShelves = [],
  cabinetReport = null,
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

  const incomingShelfNumbers = useMemo(
    () =>
      findIncomingShelfNumbers({
        targetCabinet: selectedCab,
        cabinets: draftCabinets,
        cabinetShelves,
      }),
    [selectedCab, draftCabinets, cabinetShelves]
  );

  const shelfOptions = useMemo(() => {
    const baseCount = Math.max(1, Number(selectedCab.shelves_count) || 5);
    const maxNum = Math.max(
      baseCount,
      ...configuredShelfNumbers,
      ...incomingShelfNumbers,
      ...existingForCab.map((s) => s.shelf_number)
    );
    return Array.from({ length: Math.min(30, maxNum) }, (_, i) => i + 1);
  }, [selectedCab.shelves_count, configuredShelfNumbers, incomingShelfNumbers, existingForCab]);

  const neighborCandidates = useMemo(
    () =>
      draftCabinets.filter(
        (c) =>
          c.id !== selectedCab.id &&
          Boolean(String(c.sync_id || "").trim())
      ),
    [draftCabinets, selectedCab.id]
  );

  const [expanded, setExpanded] = useState(
    configuredShelfNumbers.length > 0 || incomingShelfNumbers.length > 0
  );
  const [selectedShelfNum, setSelectedShelfNum] = useState<number>(
    configuredShelfNumbers[0] ?? incomingShelfNumbers[0] ?? 1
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
    const firstConfigured = configuredShelfNumbers[0] ?? incomingShelfNumbers[0];
    setSelectedShelfNum(firstConfigured ?? 1);
    setExpanded(configuredShelfNumbers.length > 0 || incomingShelfNumbers.length > 0);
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

  const incomingOverlaps = useMemo(
    () =>
      findIncomingShelfOverlaps({
        targetCabinet: selectedCab,
        shelfNumber: selectedShelfNum,
        cabinets: draftCabinets,
        cabinetShelves,
      }),
    [selectedCab, selectedShelfNum, draftCabinets, cabinetShelves]
  );

  const visibleIncomingOverlaps = useMemo(
    () => incomingOverlaps.filter((inc) => inc.intrusionCm > 0),
    [incomingOverlaps]
  );

  const selectedCabTopShift = useMemo(
    () =>
      detectTopRowNeighborOnlyShift({
        targetCabinet: selectedCab,
        cabinets: draftCabinets,
        cabinetShelves,
        shelvesCountOverride: selectedCab.shelves_count || 5,
      }),
    [selectedCab, draftCabinets, cabinetShelves]
  );

  const coveredShelvesWithBooks = useMemo(() => {
    if (!cabinetReport || incomingShelfNumbers.length === 0) return [];
    const out: Array<{ shelfNumber: number; booksCount: number }> = [];
    for (const shNum of incomingShelfNumbers) {
      if (configuredShelfNumbers.includes(shNum)) continue;
      const booksCount = cabinetReport.shelves.find((s) => s.shelfNumber === shNum)?.booksCount ?? 0;
      if (booksCount <= 0) continue;
      const inc = findIncomingShelfOverlaps({
        targetCabinet: selectedCab,
        shelfNumber: shNum,
        cabinets: draftCabinets,
        cabinetShelves,
      });
      const cov = computeShelfIncomingCoverage(selectedCab.width_cm, inc);
      if (cov.isFullyCovered) {
        out.push({ shelfNumber: shNum, booksCount });
      }
    }
    return out;
  }, [cabinetReport, incomingShelfNumbers, configuredShelfNumbers, selectedCab, draftCabinets, cabinetShelves]);

  useEffect(() => {
    if (activeOverflow) {
      setNeighborSyncId(activeOverflow.overflow_cabinet_sync_id);
      setOverflowSide(activeOverflow.overflow_side);
      setShelfWidthInput(String(activeOverflow.overflow_width_cm));
      setOffsetInput(String(activeOverflow.overflow_offset_cm));
      setLabelInput(activeOverflow.shelf_display_label || "");
    } else {
      setNeighborSyncId("");
      const defaultSide: OverflowSide =
        incomingOverlaps[0]?.occupiedSideOnPrimary === "right" ? "left" : "right";
      setOverflowSide(defaultSide);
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
  }, [selectedCab.id, selectedShelfNum, activeOverflow, activeShelfRow?.width_cm, selectedCab.width_cm]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedNeighbor = useMemo(
    () => neighborCandidates.find((c) => c.sync_id === neighborSyncId) ?? null,
    [neighborCandidates, neighborSyncId]
  );

  const selectedNeighborTopShift = useMemo(
    () =>
      selectedNeighbor
        ? detectTopRowNeighborOnlyShift({
            targetCabinet: selectedNeighbor,
            cabinets: draftCabinets,
            cabinetShelves,
            shelvesCountOverride: selectedNeighbor.shelves_count || 5,
          })
        : null,
    [selectedNeighbor, draftCabinets, cabinetShelves]
  );

  const selectedNeighborTopRowIncomingExclPrimary = useMemo(
    () =>
      selectedNeighborTopShift?.shouldShiftDown
        ? selectedNeighborTopShift.topRowIncoming.filter(
            (inc) => inc.sourceCabinetSyncId !== selectedCab.sync_id
          )
        : [],
    [selectedNeighborTopShift, selectedCab.sync_id]
  );

  const previewOverflowCfg = useMemo(() => {
    if (!selectedNeighbor) return null;
    const w = Number(shelfWidthInput);
    const off = Number(offsetInput);
    if (!Number.isFinite(w) || w <= 0) return null;
    return {
      overflow_cabinet_sync_id: selectedNeighbor.sync_id || "",
      overflow_side: overflowSide,
      overflow_width_cm: w,
      overflow_offset_cm: Number.isFinite(off) ? off : 0,
      shelf_display_label: labelInput.trim() || null,
    };
  }, [selectedNeighbor, overflowSide, shelfWidthInput, offsetInput, labelInput]);

  const outgoingEvaluation = useMemo(
    () =>
      evaluateOutgoingShelfAgainstIncoming({
        targetWidthCm: selectedCab.width_cm,
        outgoing: previewOverflowCfg,
        incomingOverlaps,
      }),
    [selectedCab.width_cm, previewOverflowCfg, incomingOverlaps]
  );

  const collidingSourceSyncIds = useMemo(
    () => outgoingEvaluation.collisions.map((c) => c.incoming.sourceCabinetSyncId),
    [outgoingEvaluation.collisions]
  );

  const oppositeSideSnap = useMemo(() => {
    if (outgoingEvaluation.suggestedSnapOffsetCm != null && outgoingEvaluation.snapSource) {
      return {
        offsetCm: outgoingEvaluation.suggestedSnapOffsetCm,
        source: outgoingEvaluation.snapSource,
      };
    }
    const candidates = visibleIncomingOverlaps.filter(
      (inc) =>
        inc.occupiedSideOnPrimary !== overflowSide &&
        (!selectedNeighbor || inc.sourceCabinetSyncId !== selectedNeighbor.sync_id)
    );
    if (candidates.length === 0) return null;
    const best = candidates.reduce((acc, cur) =>
      cur.edgeSnapOffsetCm > acc.edgeSnapOffsetCm ? cur : acc
    );
    return { offsetCm: best.edgeSnapOffsetCm, source: best };
  }, [outgoingEvaluation, visibleIncomingOverlaps, overflowSide, selectedNeighbor]);

  const offsetFieldLabel = formatOverflowOffsetFieldLabel(selectedCab.code, overflowSide);
  const offsetFieldHelp =
    overflowSide === "left"
      ? `מרחק התחלת המדף מהקצה הימני של ארון ${selectedCab.code} לכיוון שמאל (מותר 0 או ערך שלילי לבליטה)`
      : `מרחק התחלת המדף מהקצה השמאלי של ארון ${selectedCab.code} לכיוון ימין (מותר 0 או ערך שלילי לבליטה)`;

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
          {(configuredShelfNumbers.length > 0 || incomingShelfNumbers.length > 0) && (
            <span className="text-[10px] font-bold text-[var(--otzar-accent)] tabular-nums">
              ({configuredShelfNumbers.length > 0 ? configuredShelfNumbers.length : `נכנס: ${incomingShelfNumbers.length}`})
            </span>
          )}
          {coveredShelvesWithBooks.length > 0 && (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-label="קיימים ספרים על מדף מכוסה" />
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
                  const hasInc = incomingShelfNumbers.includes(n);
                  const isTopShelf = n === 1;
                  return (
                    <option key={n} value={n}>
                      מדף {n}{isTopShelf ? " (מדף עליון)" : ""}{hasOv ? " · מוגדר כחופף" : ""}{hasInc ? " · חפיפה נכנסת" : ""}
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

            <label className="space-y-0.5 col-span-2">
              <span className="block text-[10px] text-[var(--otzar-text-muted)]">{offsetFieldLabel}</span>
              <input
                type="number"
                min={-500}
                max={1000}
                step={0.5}
                value={offsetInput}
                onChange={(e) => setOffsetInput(e.target.value)}
                title={offsetFieldHelp}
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

          {coveredShelvesWithBooks.length > 0 && (
            <div className="p-2 rounded-lg border border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[11px] space-y-0.5">
              {coveredShelvesWithBooks.map((item) => (
                <div key={`cov-warn-${item.shelfNumber}`} className="flex items-center gap-1.5 font-semibold tabular-nums">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    מדף {item.shelfNumber} מכוסה לגמרי ע״י שכנים אך עדיין משויכים אליו {item.booksCount} ספרים.
                  </span>
                </div>
              ))}
            </div>
          )}

          {incomingOverlaps.length > 0 && (
            <div className="p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-100/80 dark:bg-slate-800/60 space-y-1.5 text-[11px] text-slate-700 dark:text-slate-200">
              <div className="font-semibold">גלישה נכנסת למדף {selectedShelfNum} מארון שכן:</div>
              {incomingOverlaps.map((inc) => (
                <div key={`info-${inc.sourceCabinetSyncId}`} className="tabular-nums">
                  ארון {inc.sourceCabinetCode} תופס {inc.intrusionCm} ס״מ מצד{" "}
                  {inc.occupiedSideOnPrimary === "right" ? "ימין" : "שמאל"} של ארון {selectedCab.code}.
                </div>
              ))}
              {oppositeSideSnap && (
                <button
                  type="button"
                  onClick={() => {
                    setOffsetInput(String(oppositeSideSnap.offsetCm));
                    setErrorMsg(null);
                  }}
                  className="w-full py-1 px-2 rounded border border-[var(--otzar-accent)]/50 bg-[var(--otzar-bg)] text-[var(--otzar-accent)] font-semibold hover:bg-[var(--otzar-accent)]/10 cursor-pointer tabular-nums"
                >
                  הצמד לקצה המדף הנכנס ({oppositeSideSnap.offsetCm} ס״מ)
                </button>
              )}
            </div>
          )}

          {outgoingEvaluation.hasCollision && (
            <div className="p-2 rounded-lg border border-red-400 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-200 text-[11px] space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>התראה: התנגשות בין מדפים חופפים</span>
              </div>
              {outgoingEvaluation.collisions.map((col) => (
                <div key={`col-${col.incoming.sourceCabinetSyncId}`} className="leading-snug tabular-nums">
                  {col.kind === "facing_each_other" ? (
                    <>
                      ארון {selectedCab.code} וארון {col.incoming.sourceCabinetCode} פונים זה לזה באותו מדף{" "}
                      {selectedShelfNum} (חפיפה כפולה של {col.overlapCm} ס״מ). שנה צד חפיפה או נקה אחד מהצדדים.
                    </>
                  ) : (
                    <>
                      חפיפה של {col.overlapCm} ס״מ עם המדף הנכנס מארון {col.incoming.sourceCabinetCode}. לחץ על
                      &quot;הצמד לקצה המדף הנכנס&quot; כדי למנוע התנגשות.
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {previewOverflowCfg && selectedNeighbor ? (
            <div className="space-y-1">
              <div className="text-[10px] text-[var(--otzar-text-muted)] text-center">
                תצוגה חזיתית חיה (מול הקיר)
              </div>
              <OverflowShelfWallDiagram
                primaryCode={selectedCab.code}
                primaryWidthCm={selectedCab.width_cm}
                primaryShelvesCount={selectedCab.shelves_count || 5}
                neighborCode={selectedNeighbor.code}
                neighborWidthCm={selectedNeighbor.width_cm}
                neighborShelvesCount={selectedNeighbor.shelves_count || 5}
                shelfNumber={selectedShelfNum}
                overflow={previewOverflowCfg}
                incomingOverlaps={incomingOverlaps}
                collidingSourceSyncIds={collidingSourceSyncIds}
                neighborShiftDown={Boolean(selectedNeighborTopShift?.shouldShiftDown)}
                neighborTopRowIncoming={selectedNeighborTopRowIncomingExclPrimary}
                compact
                showTargetBadge={false}
                showDimensionsCaption
              />
            </div>
          ) : visibleIncomingOverlaps.length > 0 ? (() => {
            const cabW = selectedCab.width_cm && selectedCab.width_cm > 0 ? selectedCab.width_cm : 120;
            const coverage = computeShelfIncomingCoverage(cabW, visibleIncomingOverlaps);
            return (
              <div className="space-y-1">
                <div className="text-[10px] text-[var(--otzar-text-muted)] text-center">
                  מצב נוכחי במדף {selectedShelfNum} בארון {selectedCab.code}
                </div>
                <div dir="ltr" className="p-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                  <div className="relative h-[30px] w-full">
                    {coverage.segments.map((seg) => (
                      <div
                        key={`ed-inc-${seg.incoming.sourceCabinetSyncId}`}
                        dir="rtl"
                        style={{
                          left: `${seg.rect.leftPct}%`,
                          width: `${seg.rect.widthPct}%`,
                        }}
                        title={`מדף ${seg.incoming.sourceShelfNumber} מארון ${seg.incoming.sourceCabinetCode} (${seg.incoming.intrusionCm} ס״מ)`}
                        className="absolute inset-y-0 px-[1px]"
                      >
                        <div className="h-full w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-200/85 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200 flex items-center justify-center px-1 text-[10px] font-medium overflow-hidden">
                          {seg.rect.widthPct >= 12 ? (
                            <span className="whitespace-nowrap truncate">{seg.incoming.sourceCabinetCode}</span>
                          ) : null}
                        </div>
                      </div>
                    ))}
                    {!coverage.isFullyCovered &&
                      !(selectedShelfNum === 1 && selectedCabTopShift.shouldShiftDown) &&
                      coverage.freeGapRect && (
                      <div
                        dir="rtl"
                        style={{
                          left: `${coverage.freeGapRect.leftPct}%`,
                          width: `${coverage.freeGapRect.widthPct}%`,
                        }}
                        className="absolute inset-y-0 px-[1px]"
                      >
                        <div className="h-full w-full rounded-lg border border-[var(--otzar-accent-hover)] bg-[var(--otzar-accent)]/15 text-[var(--otzar-text)] flex items-center justify-center px-1 text-[11px] font-semibold overflow-hidden">
                          <span className="whitespace-nowrap truncate">
                            {coverage.freeGapRect.widthPct >= 42 ? `פנוי בארון ${selectedCab.code}` : "פנוי"}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })() : null}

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
