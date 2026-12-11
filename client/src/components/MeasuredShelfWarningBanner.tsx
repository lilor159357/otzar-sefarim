import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { BookRow, UnifiedShelfRow } from "../types.ts";
import { useStrings } from "../lib/stringsContext.tsx";
import { computeFreeCmFromStandingCm, parseShelfType } from "../../../shared/torah/shelfModel.ts";
import {
  buildShelfLocationKey,
  computeStaleShelfStatuses,
  normalizeLocationRef,
  normalizeLocationShelf,
  parseIsoTimestampMs,
  type SessionMeasuredTargetMeta,
} from "../../../shared/torah/measuredShelfStale.ts";

export interface MeasuredShelfWarningBannerProps {
  cabinetId: string | number | null | undefined;
  shelfNumber: number | null | undefined;
  cabinetShelves?: UnifiedShelfRow[];
  books?: BookRow[];
  sessionMeasuredTarget?: SessionMeasuredTargetMeta | null;
  unchangedLocation?: boolean;
  compact?: boolean;
  className?: string;
  onMarkedFull?: () => Promise<void> | void;
}

export const MeasuredShelfWarningBanner: React.FC<MeasuredShelfWarningBannerProps> = ({
  cabinetId,
  shelfNumber,
  cabinetShelves,
  books,
  sessionMeasuredTarget,
  unchangedLocation = false,
  compact = false,
  className = "",
  onMarkedFull,
}) => {
  const { t } = useStrings();
  const [markingFull, setMarkingFull] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [markedOk, setMarkedOk] = useState(false);

  const info = useMemo(() => {
    const cabNum = Number(cabinetId);
    const shelfNum = Number(shelfNumber);
    if (!Number.isFinite(cabNum) || cabNum <= 0 || !Number.isFinite(shelfNum) || shelfNum <= 0) {
      return null;
    }
    if (!cabinetShelves || cabinetShelves.length === 0) return null;
    const row = cabinetShelves.find(
      (s) => Number(s.cabinet_id) === Math.round(cabNum) && Number(s.shelf_number) === Math.round(shelfNum)
    );
    if (!row || parseIsoTimestampMs(row.measured_at) === null) return null;

    const shelfType = parseShelfType(row.shelf_type);
    const widthCm = Math.max(0, Math.round((Number(row.width_cm) || 0) * 10) / 10);
    const standingCm = Math.max(0, Math.round((Number(row.standing_cm) || 0) * 10) / 10);
    const lyingCm = Math.max(0, Math.round((Number(row.lying_cm) || 0) * 10) / 10);
    const freeCm = shelfType === "standard" && widthCm > 0 ? computeFreeCmFromStandingCm(widthCm, standingCm) : 0;

    let needsRemeasure = Boolean(row.needs_remeasure);
    let staleCount = Math.max(0, Number(row.stale_additions_count) || 0);

    if (books && books.length > 0) {
      const live = computeStaleShelfStatuses(
        [
          {
            cabinetRef: row.cabinet_id,
            shelfNumber: row.shelf_number,
            measuredAt: row.measured_at ?? null,
            shelfType,
            widthCm,
            standingCm,
            lyingCm,
          },
        ],
        books.map((b) => ({
          cabinetRef: b.cabinet_id,
          shelfNumber: b.shelf_number,
          location_updated_at: b.location_updated_at || b.created_at || b.updated_at || null,
        }))
      );
      const key = buildShelfLocationKey(row.cabinet_id, row.shelf_number);
      const entry = key ? live.byKey.get(key) : undefined;
      if (entry) {
        needsRemeasure = entry.needsRemeasure;
        staleCount = entry.addedBooksCount;
      }
    }

    const nextCabRef = normalizeLocationRef(cabNum);
    const nextShelfRef = normalizeLocationShelf(shelfNum, nextCabRef !== null);
    const sessCabRef = normalizeLocationRef(sessionMeasuredTarget?.cabinetId ?? sessionMeasuredTarget?.cabinetSyncId);
    const sessShelfRef = normalizeLocationShelf(sessionMeasuredTarget?.shelfNumber, sessCabRef !== null);
    const sessionProtected = Boolean(
      sessionMeasuredTarget &&
        parseIsoTimestampMs(sessionMeasuredTarget.measuredAt) !== null &&
        nextCabRef !== null &&
        nextShelfRef !== null &&
        sessCabRef === nextCabRef &&
        sessShelfRef === nextShelfRef
    );

    return {
      cabId: Math.round(cabNum),
      shelfNumber: Math.round(shelfNum),
      shelfType,
      widthCm,
      freeCm,
      lyingCm,
      needsRemeasure,
      staleCount,
      sessionProtected,
    };
  }, [cabinetId, shelfNumber, cabinetShelves, books, sessionMeasuredTarget]);

  if (!info) return null;

  // Editing metadata on a book already resting on a clean measured shelf will not trigger stale detection
  if (unchangedLocation && !info.needsRemeasure) {
    return null;
  }

  // Same Step 2 -> Step 3 measurement session and no external books added later
  if (info.sessionProtected && !info.needsRemeasure) {
    return (
      <div
        className={`rounded-lg border border-emerald-300 bg-emerald-50/80 dark:border-emerald-800 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 flex items-center gap-2 ${
          compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-xs"
        } ${className}`}
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span>{t("map.staleShelfSessionProtectedHint")}</span>
      </div>
    );
  }

  const handleMarkFull = async () => {
    setMarkingFull(true);
    setActionError(null);
    setMarkedOk(false);
    try {
      const res = await fetch(`/api/cabinets/${info.cabId}/shelves/${info.shelfNumber}/mark-full`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(info.widthCm > 0 ? { widthCm: info.widthCm } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "סימון המדף נכשל");
      }
      setMarkedOk(true);
      if (onMarkedFull) await onMarkedFull();
    } catch (err: any) {
      setActionError(err?.message || "סימון המדף נכשל");
    } finally {
      setMarkingFull(false);
    }
  };

  const canMarkFull = info.shelfType === "standard" && info.shelfNumber > 0;
  const staleMsg =
    info.staleCount === 1
      ? t("map.staleShelfSingleBookAddedLabel")
      : t("map.staleShelfBooksAddedLabel", { count: info.staleCount });

  return (
    <div
      className={`rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/35 text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2 ${
        compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-xs"
      } ${className}`}
    >
      <div className="flex items-start gap-1.5 min-w-0 flex-1">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div className="space-y-0.5">
          <div className="font-semibold">
            {info.needsRemeasure
              ? `${t("map.staleShelvesSectionTitle")}: ${staleMsg}`
              : t("map.staleShelfAlreadyMeasuredHint", {
                  freeCm: info.freeCm,
                  lyingCm: info.lyingCm,
                })}
          </div>
          {actionError && <div className="text-red-600 dark:text-red-300 font-medium">{actionError}</div>}
          {markedOk && (
            <div className="text-emerald-700 dark:text-emerald-300 font-medium">
              המדף סומן כמלא (0 ס״מ פנוי) תוך שמירת שוכבים ({info.lyingCm} ס״מ).
            </div>
          )}
        </div>
      </div>

      {canMarkFull && (
        <button
          type="button"
          disabled={markingFull}
          onClick={() => void handleMarkFull()}
          className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50 shrink-0 text-[11px]"
        >
          {markingFull ? t("common.saving") : t("map.staleShelfMarkFullBtn")}
        </button>
      )}
    </div>
  );
};
