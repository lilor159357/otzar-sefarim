import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  Link2,
  Link2Off,
  Lock,
  RotateCcw,
  RotateCw,
  Ruler,
  Save,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from "lucide-react";
import type { CabinetRow } from "../../types.ts";
import {
  buildIdenticalCopyKey,
  computeStandingRowCalibration,
} from "../../lib/torahUtils.ts";

interface AuditItemEntry {
  book_sync_id: string | null;
  barcode: string;
  title: string;
  volume?: string;
  publisher?: string;
  status_choice: "standing" | "lying_top" | "missing";
  added_from_mobile?: boolean;
}

interface CaliperAnchorEntry {
  book_sync_id: string | null;
  barcode: string;
  title: string;
  thickness_mm: number;
}

interface LiveShelfBook {
  sync_id: string | null;
  barcode: string;
  title: string;
  volume: string;
  publisher: string;
  author: string;
  set_name: string;
  set_global_number: number | null;
  format_size: string;
  thickness_mm: number | null;
  thickness_source: string;
  placement_orientation: "standing" | "lying_top" | string;
  status: string;
}

interface ShelfAuditRecord {
  id: number;
  source_relay_id: string | null;
  cabinet_id: number | null;
  cabinet_code: string;
  cabinet_subject: string;
  shelves_count: number;
  shelf_number: number;
  reported_width_cm: number | null;
  approved_width_cm: number | null;
  current_effective_width_cm: number;
  is_width_measured: boolean;
  usable_shelf_height_cm: number | null;
  image_rotation: number;
  has_image: boolean;
  audit_items: AuditItemEntry[];
  caliper_anchors: CaliperAnchorEntry[];
  calibration: Record<string, any>;
  live_shelf_books: LiveShelfBook[];
  status: "pending" | "calibrated" | "archived" | string;
  diff_applied_at: string | null;
  created_at: string;
  updated_at: string;
}

interface DraftBookCalibrationRow {
  barcode: string;
  title: string;
  volume: string;
  publisher: string;
  set_name: string;
  copyKey: string;
  linked: boolean;
  placementOrientation: "standing" | "lying_top";
  thicknessMmText: string;
  thicknessSource: "" | "manual" | "photo" | "bulk";
  existingWasManual: boolean;
  forceOverwriteManual: boolean;
  selectedForGroup: boolean;
}

interface ShelfCalibrationModalProps {
  cabinets?: CabinetRow[];
  onClose: () => void;
  onApplied?: () => Promise<void> | void;
}

type MarkerTool = "walls" | "standing" | "caliper" | "lying_stack";
type ScaleSourceMode = "walls" | "caliper";

async function readJsonSafe(res: Response, fallbackError: string): Promise<any> {
  const raw = await res.text();
  if (!raw.trim()) {
    if (!res.ok) throw new Error(`${fallbackError} (קוד ${res.status})`);
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    const cleanSnippet = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    throw new Error(
      cleanSnippet && !/^<!doctype/i.test(raw.trim())
        ? `${fallbackError}: ${cleanSnippet}`
        : `${fallbackError} (תגובה לא תקינה מהשרת, קוד ${res.status})`
    );
  }
}

async function encodeAuditUploadImage(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const rd = new FileReader();
    rd.onload = () => resolve(String(rd.result || ""));
    rd.onerror = () => reject(new Error("קריאת הקובץ נכשלה"));
    rd.readAsDataURL(file);
  });
  if (file.size <= 4 * 1024 * 1024) return rawDataUrl;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode_failed"));
      el.src = rawDataUrl;
    });
    const maxDim = 2600;
    const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return rawDataUrl;
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.9);
  } catch {
    return rawDataUrl;
  }
}

export const ShelfCalibrationModal: React.FC<ShelfCalibrationModalProps> = ({
  cabinets: propCabinets,
  onClose,
  onApplied,
}) => {
  const [fetchedCabinets, setFetchedCabinets] = useState<CabinetRow[]>([]);
  const cabinets = propCabinets && propCabinets.length > 0 ? propCabinets : fetchedCabinets;

  useEffect(() => {
    if (propCabinets && propCabinets.length > 0) return;
    fetch("/api/cabinets")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.cabinets)) setFetchedCabinets(d.cabinets);
      })
      .catch(() => {});
  }, [propCabinets]);
  const [audits, setAudits] = useState<ShelfAuditRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<"pending" | "all">("pending");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // PC Photo Upload Drawer
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadCabId, setUploadCabId] = useState<string>("");
  const [uploadShelfNum, setUploadShelfNum] = useState<number>(1);
  const [uploadWidthCm, setUploadWidthCm] = useState<string>("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // Diff & Width approval controls
  const [approvedWidthText, setApprovedWidthText] = useState<string>("");
  const [applyLocationMoves, setApplyLocationMoves] = useState(true);
  const [applyLyingTopStates, setApplyLyingTopStates] = useState(true);
  const [appendMissingNote, setAppendMissingNote] = useState(false);
  const [applyingDiff, setApplyingDiff] = useState(false);

  // Canvas & Marker Geometry State (normalized 0..1)
  const [imageRotation, setImageRotation] = useState<number>(0);
  const [rotatedImgUrl, setRotatedImgUrl] = useState<string | null>(null);
  const [imgLoading, setImgLoading] = useState<boolean>(false);
  const [imgError, setImgError] = useState<string | null>(null);
  const [imgRetryNonce, setImgRetryNonce] = useState<number>(0);
  const [activeTool, setActiveTool] = useState<MarkerTool>("standing");
  const [direction, setDirection] = useState<"rtl" | "ltr">("rtl");
  const [wallLeftPct, setWallLeftPct] = useState<number>(0.04);
  const [wallRightPct, setWallRightPct] = useState<number>(0.96);
  const [rowStartPct, setRowStartPct] = useState<number>(0.92); // RTL default: right edge
  const [rowEndPct, setRowEndPct] = useState<number>(0.12); // RTL default: left edge
  const [anchorLeftPct, setAnchorLeftPct] = useState<number>(0.45);
  const [anchorRightPct, setAnchorRightPct] = useState<number>(0.49);
  const [caliperAnchorMmText, setCaliperAnchorMmText] = useState<string>("");
  const [lyingTopY1Pct, setLyingTopY1Pct] = useState<number>(0.12);
  const [lyingTopY2Pct, setLyingTopY2Pct] = useState<number>(0.24);
  const [scaleSource, setScaleSource] = useState<ScaleSourceMode>("walls");

  // Dragging handles
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);
  const dragTargetRef = useRef<
    | "wallLeft"
    | "wallRight"
    | "rowStart"
    | "rowEnd"
    | "anchorLeft"
    | "anchorRight"
    | "lyingY1"
    | "lyingY2"
    | null
  >(null);
  const clickStageRef = useRef<number>(0);

  // Draft calibration book rows
  const [draftRows, setDraftRows] = useState<DraftBookCalibrationRow[]>([]);
  const [groupSpanMmText, setGroupSpanMmText] = useState<string>("");
  const [savingCalibration, setSavingCalibration] = useState(false);

  const loadAudits = useCallback(async (preferredId?: number) => {
    setLoading(true);
    try {
      const res = await fetch("/api/shelf-audits");
      const data = await readJsonSafe(res, "טעינת בדיקות המדף נכשלה");
      if (!res.ok) throw new Error(data?.error || "טעינת בדיקות המדף נכשלה");
      const list: ShelfAuditRecord[] = Array.isArray(data.audits) ? data.audits : [];
      setAudits(list);
      setSelectedId((prev) => {
        if (preferredId && list.some((x) => x.id === preferredId)) return preferredId;
        if (prev && list.some((x) => x.id === prev)) return prev;
        const firstPending = list.find((x) => x.status === "pending");
        return firstPending?.id ?? list[0]?.id ?? null;
      });
    } catch (e: any) {
      setNotice({ kind: "err", text: e?.message || "שגיאה בטעינת תור בדיקות המדפים" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAudits();
  }, [loadAudits]);

  useEffect(() => {
    if (!uploadCabId && cabinets.length > 0) {
      setUploadCabId(String(cabinets[0].id));
      setUploadShelfNum(1);
    }
  }, [cabinets, uploadCabId]);

  const filteredAudits = useMemo(() => {
    if (statusFilter === "all") return audits;
    return audits.filter((a) => a.status === "pending");
  }, [audits, statusFilter]);

  const selectedAudit = useMemo(
    () => audits.find((a) => a.id === selectedId) || null,
    [audits, selectedId]
  );

  // Hydrate selected audit state
  useEffect(() => {
    if (!selectedAudit) {
      setDraftRows([]);
      setRotatedImgUrl(null);
      return;
    }

    const effWidth =
      selectedAudit.approved_width_cm ??
      selectedAudit.reported_width_cm ??
      selectedAudit.current_effective_width_cm;
    setApprovedWidthText(effWidth > 0 ? String(effWidth) : "");

    const cal = selectedAudit.calibration || {};
    setImageRotation(Number(selectedAudit.image_rotation || 0));
    setDirection(cal.direction === "ltr" ? "ltr" : "rtl");
    setWallLeftPct(typeof cal.wallLeftPct === "number" ? cal.wallLeftPct : 0.04);
    setWallRightPct(typeof cal.wallRightPct === "number" ? cal.wallRightPct : 0.96);
    setRowStartPct(
      typeof cal.rowStartPct === "number" ? cal.rowStartPct : cal.direction === "ltr" ? 0.08 : 0.92
    );
    setRowEndPct(
      typeof cal.rowEndPct === "number" ? cal.rowEndPct : cal.direction === "ltr" ? 0.88 : 0.12
    );
    setAnchorLeftPct(typeof cal.anchorLeftPct === "number" ? cal.anchorLeftPct : 0.45);
    setAnchorRightPct(typeof cal.anchorRightPct === "number" ? cal.anchorRightPct : 0.49);
    setLyingTopY1Pct(typeof cal.lyingTopY1Pct === "number" ? cal.lyingTopY1Pct : 0.1);
    setLyingTopY2Pct(typeof cal.lyingTopY2Pct === "number" ? cal.lyingTopY2Pct : 0.22);
    setScaleSource(cal.scaleSource === "caliper" ? "caliper" : "walls");

    const firstAnchorMm = selectedAudit.caliper_anchors?.[0]?.thickness_mm;
    setCaliperAnchorMmText(
      typeof cal.caliperAnchorMm === "number" && cal.caliperAnchorMm > 0
        ? String(cal.caliperAnchorMm)
        : firstAnchorMm && firstAnchorMm > 0
        ? String(firstAnchorMm)
        : ""
    );

    const anchorMap = new Map<string, number>();
    for (const anc of selectedAudit.caliper_anchors || []) {
      if (anc.barcode && anc.thickness_mm > 0) anchorMap.set(anc.barcode, anc.thickness_mm);
    }

    setDraftRows(
      (selectedAudit.live_shelf_books || []).map((b) => {
        const key = buildIdenticalCopyKey({
          title: b.title,
          volume: b.volume,
          publisher: b.publisher,
        });
        const ancThick = anchorMap.get(b.barcode);
        const existingSrc =
          b.thickness_source === "manual" || b.thickness_source === "photo" || b.thickness_source === "bulk"
            ? (b.thickness_source as "manual" | "photo" | "bulk")
            : "";
        const useThick = ancThick ?? (b.thickness_mm != null ? Number(b.thickness_mm) : null);
        return {
          barcode: b.barcode,
          title: b.title,
          volume: b.volume || "",
          publisher: b.publisher || "",
          set_name: b.set_name || "",
          copyKey: key,
          linked: Boolean(key),
          placementOrientation: b.placement_orientation === "lying_top" ? "lying_top" : "standing",
          thicknessMmText: useThick != null && useThick > 0 ? String(useThick) : "",
          thicknessSource: ancThick ? "manual" : existingSrc,
          existingWasManual: existingSrc === "manual",
          forceOverwriteManual: false,
          selectedForGroup: false,
        };
      })
    );
  }, [selectedAudit]);

  // Fetch authenticated shelf image (x-admin-token via fetch -> Blob URL) and apply imageRotation cleanly
  useEffect(() => {
    if (!selectedAudit || !selectedAudit.has_image) {
      setRotatedImgUrl(null);
      setImgLoading(false);
      setImgError(null);
      return;
    }
    let cancelled = false;
    let activeObjectUrl: string | null = null;
    const controller = new AbortController();
    const rawUrl = `/api/shelf-audits/${selectedAudit.id}/image?v=${encodeURIComponent(selectedAudit.updated_at || String(selectedAudit.id))}&r=${imgRetryNonce}`;

    setImgLoading(true);
    setImgError(null);
    setRotatedImgUrl(null);

    void (async () => {
      try {
        const res = await fetch(rawUrl, { signal: controller.signal });
        if (!res.ok) {
          const errBody = await readJsonSafe(res, "טעינת תמונת המדף נכשלה").catch(() => null);
          throw new Error(errBody?.error || `טעינת תמונת המדף נכשלה (קוד ${res.status})`);
        }
        const blob = await res.blob();
        if (!blob || blob.size === 0) {
          throw new Error("קובץ התמונה שהתקבל מהשרת ריק");
        }
        const objectUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        activeObjectUrl = objectUrl;

        const rot = ((Math.round(imageRotation / 90) * 90) % 360 + 360) % 360;
        if (rot === 0) {
          setRotatedImgUrl(objectUrl);
          setImgLoading(false);
          return;
        }

        const img = new Image();
        img.onload = () => {
          if (cancelled) return;
          const w = img.naturalWidth || img.width || 1;
          const h = img.naturalHeight || img.height || 1;
          const canvas = document.createElement("canvas");
          canvas.width = rot === 90 || rot === 270 ? h : w;
          canvas.height = rot === 90 || rot === 270 ? w : h;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            setRotatedImgUrl(objectUrl);
            setImgLoading(false);
            return;
          }
          if (rot === 90) {
            ctx.translate(canvas.width, 0);
            ctx.rotate(Math.PI / 2);
          } else if (rot === 180) {
            ctx.translate(canvas.width, canvas.height);
            ctx.rotate(Math.PI);
          } else if (rot === 270) {
            ctx.translate(0, canvas.height);
            ctx.rotate((3 * Math.PI) / 2);
          }
          ctx.drawImage(img, 0, 0, w, h);
          setRotatedImgUrl(canvas.toDataURL("image/jpeg", 0.92));
          setImgLoading(false);
          if (activeObjectUrl) {
            URL.revokeObjectURL(activeObjectUrl);
            activeObjectUrl = null;
          }
        };
        img.onerror = () => {
          if (cancelled) return;
          if (activeObjectUrl) {
            URL.revokeObjectURL(activeObjectUrl);
            activeObjectUrl = null;
          }
          setRotatedImgUrl(null);
          setImgError("לא ניתן לפענח את קובץ תמונת המדף בתצוגה");
          setImgLoading(false);
        };
        img.src = objectUrl;
      } catch (err: any) {
        if (cancelled || err?.name === "AbortError") return;
        setRotatedImgUrl(null);
        setImgError(err?.message || "שגיאה בטעינת תמונת המדף");
        setImgLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
      }
    };
  }, [selectedAudit, imageRotation, imgRetryNonce]);

  // Pointer drag handling on the calibration canvas
  const updateCoordFromPointer = useCallback((clientX: number, clientY: number, target: NonNullable<typeof dragTargetRef.current>) => {
    const el = canvasBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const xPct = Math.max(0.005, Math.min(0.995, (clientX - rect.left) / Math.max(1, rect.width)));
    const yPct = Math.max(0.005, Math.min(0.995, (clientY - rect.top) / Math.max(1, rect.height)));
    if (target === "wallLeft") setWallLeftPct(Math.min(xPct, wallRightPct - 0.02));
    else if (target === "wallRight") setWallRightPct(Math.max(xPct, wallLeftPct + 0.02));
    else if (target === "rowStart") setRowStartPct(xPct);
    else if (target === "rowEnd") setRowEndPct(xPct);
    else if (target === "anchorLeft") setAnchorLeftPct(Math.min(xPct, anchorRightPct - 0.005));
    else if (target === "anchorRight") setAnchorRightPct(Math.max(xPct, anchorLeftPct + 0.005));
    else if (target === "lyingY1") setLyingTopY1Pct(Math.min(yPct, lyingTopY2Pct - 0.01));
    else if (target === "lyingY2") setLyingTopY2Pct(Math.max(yPct, lyingTopY1Pct + 0.01));
  }, [wallLeftPct, wallRightPct, anchorLeftPct, anchorRightPct, lyingTopY1Pct, lyingTopY2Pct]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragTargetRef.current) return;
      updateCoordFromPointer(e.clientX, e.clientY, dragTargetRef.current);
    };
    const onUp = () => {
      dragTargetRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [updateCoordFromPointer]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragTargetRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const yPct = Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const step = clickStageRef.current % 2;
    clickStageRef.current += 1;

    if (activeTool === "walls") {
      if (step === 0) {
        setWallLeftPct(Math.min(xPct, wallRightPct - 0.02));
      } else {
        setWallRightPct(Math.max(xPct, wallLeftPct + 0.02));
      }
    } else if (activeTool === "standing") {
      if (step === 0) setRowStartPct(xPct);
      else setRowEndPct(xPct);
    } else if (activeTool === "caliper") {
      if (step === 0) setAnchorLeftPct(Math.min(xPct, anchorRightPct - 0.005));
      else setAnchorRightPct(Math.max(xPct, anchorLeftPct + 0.005));
    } else if (activeTool === "lying_stack") {
      if (step === 0) setLyingTopY1Pct(Math.min(yPct, lyingTopY2Pct - 0.01));
      else setLyingTopY2Pct(Math.max(yPct, lyingTopY1Pct + 0.01));
    }
  };

  // Scale & Standing Width Geometry Calculations
  const scaleMetrics = useMemo(() => {
    const approvedWidthCm = Number(approvedWidthText);
    const hasWalls = Number.isFinite(approvedWidthCm) && approvedWidthCm > 0 && wallRightPct > wallLeftPct;
    const wallSpanPct = Math.max(0.01, wallRightPct - wallLeftPct);
    const standingSpanPct = Math.max(0.005, Math.abs(rowStartPct - rowEndPct));
    const anchorSpanPct = Math.max(0.002, anchorRightPct - anchorLeftPct);

    const standingRowMmFromWalls = hasWalls
      ? Math.round((standingSpanPct / wallSpanPct) * (approvedWidthCm * 10) * 10) / 10
      : null;

    const caliperMm = Number(caliperAnchorMmText);
    const hasCaliper = Number.isFinite(caliperMm) && caliperMm > 0 && anchorRightPct > anchorLeftPct;
    const standingRowMmFromCaliper = hasCaliper
      ? Math.round((standingSpanPct / anchorSpanPct) * caliperMm * 10) / 10
      : null;

    const diffPercent =
      standingRowMmFromWalls && standingRowMmFromCaliper
        ? Math.round((Math.abs(standingRowMmFromWalls - standingRowMmFromCaliper) / standingRowMmFromWalls) * 1000) / 10
        : null;

    const activeStandingMm =
      scaleSource === "caliper" && standingRowMmFromCaliper != null
        ? standingRowMmFromCaliper
        : standingRowMmFromWalls ?? standingRowMmFromCaliper ?? 0;

    // Optional vertical lying-top stack measurement (in mm, using walls scale assuming square pixels on normalized image width/height)
    const lyingStackMm =
      hasWalls && lyingTopY2Pct > lyingTopY1Pct
        ? Math.round(((lyingTopY2Pct - lyingTopY1Pct) / wallSpanPct) * (approvedWidthCm * 10) * 10) / 10
        : null;

    return {
      approvedWidthCm: Number.isFinite(approvedWidthCm) ? approvedWidthCm : 0,
      standingRowMmFromWalls,
      standingRowMmFromCaliper,
      diffPercent,
      activeStandingMm,
      lyingStackMm,
    };
  }, [
    approvedWidthText,
    wallLeftPct,
    wallRightPct,
    rowStartPct,
    rowEndPct,
    anchorLeftPct,
    anchorRightPct,
    caliperAnchorMmText,
    scaleSource,
    lyingTopY1Pct,
    lyingTopY2Pct,
  ]);

  // Identical copy sibling counts on this shelf (among linked rows)
  const copyCountByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of draftRows) {
      if (!r.copyKey || !r.linked) continue;
      map.set(r.copyKey, (map.get(r.copyKey) || 0) + 1);
    }
    return map;
  }, [draftRows]);

  // Live Standing-Row Calibration summary (subtracts manual & linked identical copies first!)
  const liveCalibrationSummary = useMemo(() => {
    // Pass linked flag via synthetic copy identity: unlinked rows get unique title suffix so math treats them independently
    const mathInputs = draftRows.map((r) => ({
      barcode: r.barcode,
      title: r.linked ? r.title : `${r.title}__unlinked_${r.barcode}`,
      volume: r.volume,
      publisher: r.publisher,
      thickness_mm:
        r.thicknessMmText.trim() && Number(r.thicknessMmText) > 0 ? Number(r.thicknessMmText) : null,
      thickness_source: r.thicknessSource,
      placement_orientation: r.placementOrientation,
    }));
    return computeStandingRowCalibration(mathInputs, scaleMetrics.activeStandingMm);
  }, [draftRows, scaleMetrics.activeStandingMm]);

  const handleApplyStandingDivision = () => {
    if (scaleMetrics.activeStandingMm <= 0) {
      setNotice({ kind: "err", text: "קבע תחילה רוחב מדף תקין או עוגן קליבר וקווי טווח שורה." });
      return;
    }
    const est = liveCalibrationSummary.estimatedPerBookMm;
    if (est == null) {
      setNotice({ kind: "err", text: "סך העובי הידני כבר מכסה את כל רוחב השורה העומדת." });
      return;
    }

    const allocByBarcode = new Map(
      liveCalibrationSummary.allocations.map((a) => [a.barcode, a])
    );

    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.placementOrientation !== "standing") return row;
        if (row.thicknessSource === "manual" && !row.forceOverwriteManual) {
          return row;
        }
        const alloc = allocByBarcode.get(row.barcode);
        if (!alloc) return row;
        if (alloc.isManualLocked && !row.forceOverwriteManual) {
          return {
            ...row,
            thicknessMmText: alloc.thicknessMm != null ? String(alloc.thicknessMm) : row.thicknessMmText,
            thicknessSource: "manual",
          };
        }
        return {
          ...row,
          thicknessMmText: String(est),
          thicknessSource: "photo",
        };
      })
    );
    setNotice({
      kind: "ok",
      text: `חושב וחולק עובי של ${est} מ״מ לספרים העומדים הנותרים (לאחר קיזוז ${liveCalibrationSummary.manualOccupiedMm} מ״מ ידניים).`,
    });
  };

  const handleApplyGroupDivision = () => {
    const selected = draftRows.filter((r) => r.selectedForGroup && (!r.existingWasManual || r.forceOverwriteManual));
    const spanMm = Number(groupSpanMmText);
    if (selected.length === 0 || !Number.isFinite(spanMm) || spanMm <= 0) {
      setNotice({ kind: "err", text: "בחר ספרים מהרשימה והזן רוחב קבוצה במ״מ לחלוקה." });
      return;
    }
    const perBook = Math.round((spanMm / selected.length) * 10) / 10;
    const selectedSet = new Set(selected.map((s) => s.barcode));
    setDraftRows((prev) =>
      prev.map((row) =>
        selectedSet.has(row.barcode)
          ? { ...row, thicknessMmText: String(perBook), thicknessSource: "photo" }
          : row
      )
    );
    setNotice({ kind: "ok", text: `חולק ${perBook} מ״מ לכל אחד מ-${selected.length} הספרים שנבחרו.` });
  };

  // Manual row thickness edit (auto-syncs to linked identical copies!)
  const handleManualThicknessChange = (barcode: string, nextVal: string) => {
    setDraftRows((prev) => {
      const target = prev.find((r) => r.barcode === barcode);
      if (!target) return prev;
      const trimmed = nextVal.trim();
      const nextSource: "" | "manual" = trimmed ? "manual" : "";
      const syncKey = target.linked && target.copyKey ? target.copyKey : "";

      return prev.map((row) => {
        if (row.barcode === barcode) {
          return {
            ...row,
            thicknessMmText: nextVal,
            thicknessSource: nextSource,
            forceOverwriteManual: trimmed !== "",
          };
        }
        if (syncKey && row.linked && row.copyKey === syncKey) {
          return {
            ...row,
            thicknessMmText: nextVal,
            thicknessSource: nextSource,
            forceOverwriteManual: trimmed !== "",
          };
        }
        return row;
      });
    });
  };

  const handleApplyDiff = async () => {
    if (!selectedAudit) return;
    setApplyingDiff(true);
    setNotice(null);
    try {
      const widthVal = Number(approvedWidthText);
      const res = await fetch(`/api/shelf-audits/${selectedAudit.id}/apply-diff`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approvedWidthCm: Number.isFinite(widthVal) && widthVal > 0 ? widthVal : undefined,
          applyLocationMoves,
          applyLyingTopStates,
          appendMissingNote,
        }),
      });
      const data = await readJsonSafe(res, "החלת השינויים נכשלה");
      if (!res.ok) throw new Error(data?.error || "החלת השינויים נכשלה");
      setNotice({
        kind: "ok",
        text: `אושר בהצלחה: רוחב ${data.approvedWidthCm ?? "—"} ס״מ, הועברו ${data.movedCount} ספרים, עודכנו ${data.orientationUpdatedCount} מצבי הנחה ו-${data.anchorsAppliedCount} עוגני קליבר.`,
      });
      await loadAudits(selectedAudit.id);
      await onApplied?.();
    } catch (e: any) {
      setNotice({ kind: "err", text: e?.message || "שגיאה באישור המדף" });
    } finally {
      setApplyingDiff(false);
    }
  };

  const handleSaveCalibration = async () => {
    if (!selectedAudit) return;
    setSavingCalibration(true);
    setNotice(null);
    try {
      const approvedVal = Number(approvedWidthText);
      const calPayload = {
        imageRotation,
        direction,
        wallLeftPct,
        wallRightPct,
        rowStartPct,
        rowEndPct,
        anchorLeftPct,
        anchorRightPct,
        caliperAnchorMm: Number(caliperAnchorMmText) > 0 ? Number(caliperAnchorMmText) : null,
        lyingTopY1Pct,
        lyingTopY2Pct,
        lyingStackMm: scaleMetrics.lyingStackMm,
        scaleSource,
      };
      const updates = draftRows.map((r) => ({
        barcode: r.barcode,
        thicknessMm:
          r.thicknessMmText.trim() && Number(r.thicknessMmText) > 0 ? Number(r.thicknessMmText) : null,
        thicknessSource: r.thicknessSource || "photo",
        placementOrientation: r.placementOrientation,
        forceOverwriteManual: r.forceOverwriteManual || r.thicknessSource === "manual",
      }));

      const res = await fetch(`/api/shelf-audits/${selectedAudit.id}/calibrate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          calibration: calPayload,
          updates,
          approvedWidthCm: Number.isFinite(approvedVal) && approvedVal > 0 ? approvedVal : undefined,
          markCalibrated: true,
        }),
      });
      const data = await readJsonSafe(res, "שמירת הכיול נכשלה");
      if (!res.ok) throw new Error(data?.error || "שמירת הכיול נכשלה");

      setNotice({
        kind: "ok",
        text: `נשמר בהצלחה! עודכנו ${data.updatedBooks} ספרים${
          data.skippedManualBooks > 0 ? ` (${data.skippedManualBooks} נעולים ידנית נשמרו ללא דריסה)` : ""
        }.`,
      });
      await loadAudits(selectedAudit.id);
      await onApplied?.();
    } catch (e: any) {
      setNotice({ kind: "err", text: e?.message || "שגיאה בשמירת הכיול" });
    } finally {
      setSavingCalibration(false);
    }
  };

  const handlePcUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !uploadCabId) return;
    setUploadBusy(true);
    setNotice(null);
    try {
      const dataUrl = await encodeAuditUploadImage(file);
      const res = await fetch("/api/shelf-audits/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cabinetId: Number(uploadCabId),
          shelfNumber: uploadShelfNum,
          reportedWidthCm: uploadWidthCm.trim() ? Number(uploadWidthCm) : null,
          imageBase64: dataUrl,
        }),
      });
      const data = await readJsonSafe(res, "העלאת התמונה נכשלה");
      if (!res.ok) throw new Error(data?.error || "העלאת התמונה נכשלה");
      setUploadOpen(false);
      await loadAudits(Number(data.id));
      setNotice({ kind: "ok", text: "תמונת המדף הועלתה בהצלחה לתחנת הכיול." });
    } catch (err: any) {
      setNotice({ kind: "err", text: err?.message || "העלאת התמונה נכשלה" });
    } finally {
      setUploadBusy(false);
    }
  };

  const handleDeleteAudit = async (id: number) => {
    const res = await fetch(`/api/shelf-audits/${id}`, { method: "DELETE" });
    if (res.ok) {
      await loadAudits();
    }
  };

  const selectedUploadCab = cabinets.find((c) => String(c.id) === uploadCabId);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[var(--otzar-bg)] border border-[var(--otzar-border)] rounded-2xl shadow-2xl w-full max-w-[1440px] h-[92vh] flex flex-col overflow-hidden text-[var(--otzar-text)]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Ruler className="w-5 h-5 text-[var(--otzar-accent)]" />
            <div>
              <h2 className="text-lg font-bold">תחנת כיול מדפים ותפוסה מתמונה</h2>
              <p className="text-xs text-[var(--otzar-text-muted)]">
                קליטת בדיקות מדף מהמובייל, אישור מידת רוחב בפועל, הפרדת שוכבים מעל וכיול עובי מדויק
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handlePcUploadFile}
            />
            <button
              type="button"
              onClick={() => setUploadOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--otzar-accent)] text-[var(--otzar-accent)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-accent-soft)] text-xs font-semibold cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>העלה צילום מדף מהמחשב</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="סגור תחנת כיול"
              className="p-1.5 rounded-lg border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Upload From PC Drawer */}
        {uploadOpen && (
          <div className="px-5 py-3 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] flex flex-wrap items-end gap-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">ארון</label>
              <select
                value={uploadCabId}
                onChange={(e) => {
                  setUploadCabId(e.target.value);
                  setUploadShelfNum(1);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                {cabinets.map((c) => (
                  <option key={c.id} value={c.id}>
                    ארון {c.code} {c.main_subject ? `(${c.main_subject})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">מדף</label>
              <select
                value={uploadShelfNum}
                onChange={(e) => setUploadShelfNum(Number(e.target.value) || 1)}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
              >
                {Array.from({ length: Math.max(1, selectedUploadCab?.shelves_count || 5) }, (_, i) => i + 1).map(
                  (num) => (
                    <option key={num} value={num}>
                      מדף {num}
                    </option>
                  )
                )}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">רוחב מדף נטו (ס״מ, אופציונלי)</label>
              <input
                type="number"
                step="0.1"
                dir="ltr"
                value={uploadWidthCm}
                onChange={(e) => setUploadWidthCm(e.target.value)}
                placeholder="למשל 94.5"
                className="w-28 px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
              />
            </div>
            <button
              type="button"
              disabled={uploadBusy || !uploadCabId}
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              <Camera className="w-4 h-4" />
              <span>{uploadBusy ? "מעלה..." : "בחר תמונה והוסף לתור"}</span>
            </button>
          </div>
        )}

        {notice && (
          <div
            className={`mx-5 mt-3 px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${
              notice.kind === "ok"
                ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
                : "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
            }`}
          >
            {notice.kind === "ok" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Body Split */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left Queue Sidebar */}
          <aside className="lg:col-span-3 border-l border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] flex flex-col min-h-0">
            <div className="p-3 border-b border-[var(--otzar-border-muted)] flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setStatusFilter("pending")}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  statusFilter === "pending"
                    ? "bg-[var(--otzar-accent)] text-white"
                    : "bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]"
                }`}
              >
                ממתינים ({audits.filter((a) => a.status === "pending").length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  statusFilter === "all"
                    ? "bg-[var(--otzar-accent)] text-white"
                    : "bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]"
                }`}
              >
                הכל ({audits.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {loading ? (
                <div className="p-4 text-center text-xs text-[var(--otzar-text-muted)]">טוען בדיקות מדף...</div>
              ) : filteredAudits.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--otzar-text-muted)] space-y-1">
                  <p className="font-semibold">אין בדיקות מדף בתצוגה זו</p>
                  <p>שלח בדיקת מדף מהמובייל או העלה צילום מהמחשב.</p>
                </div>
              ) : (
                filteredAudits.map((a) => {
                  const active = a.id === selectedId;
                  return (
                    <div
                      key={a.id}
                      onClick={() => setSelectedId(a.id)}
                      className={`p-3 rounded-xl border cursor-pointer transition-all space-y-1 ${
                        active
                          ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent-soft)]/60 shadow-xs"
                          : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:border-[var(--otzar-accent)]/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm">
                          ארון {a.cabinet_code || "?"} · מדף {a.shelf_number}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            a.status === "calibrated"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {a.status === "calibrated" ? "כויל" : "ממתין"}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--otzar-text-muted)] flex flex-wrap gap-2 tabular-nums">
                        <span>רוחב מדווח: {a.reported_width_cm ?? "—"} ס״מ</span>
                        <span>· {a.live_shelf_books.length} ספרים</span>
                        {a.caliper_anchors.length > 0 && <span>· {a.caliper_anchors.length} עוגני קליבר</span>}
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-[var(--otzar-text-muted)] tabular-nums">
                          {new Date(a.created_at).toLocaleString("he-IL", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            void handleDeleteAudit(a.id);
                          }}
                          title="מחק בדיקה"
                          className="p-1 rounded text-[var(--otzar-text-muted)] hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* Main Workspace */}
          <main className="lg:col-span-9 overflow-y-auto p-4 space-y-4">
            {!selectedAudit ? (
              <div className="h-full flex items-center justify-center text-sm text-[var(--otzar-text-muted)]">
                בחר בדיקת מדף מהרשימה כדי להתחיל באימות וכיול
              </div>
            ) : (
              <>
                {/* 1. Mobile Diff & Net Width Approval Bar */}
                <section className="p-3.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold">
                        אישור רוחב מדף בפועל והבדלי מלאי מהמובייל (ארון {selectedAudit.cabinet_code} · מדף {selectedAudit.shelf_number})
                      </h3>
                      <p className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
                        במובייל דווחו: {selectedAudit.audit_items.filter((i) => i.status_choice === "standing").length} עומדים ·{" "}
                        {selectedAudit.audit_items.filter((i) => i.status_choice === "lying_top").length} שוכבים מעל ·{" "}
                        {selectedAudit.audit_items.filter((i) => i.status_choice === "missing").length} לא נמצאו ·{" "}
                        {selectedAudit.audit_items.filter((i) => i.added_from_mobile).length} נוספו בסריקה
                        {selectedAudit.diff_applied_at && " · ✓ אושר"}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="font-semibold">רוחב מדף נטו (ס״מ):</label>
                      <input
                        type="number"
                        step="0.1"
                        dir="ltr"
                        value={approvedWidthText}
                        onChange={(e) => setApprovedWidthText(e.target.value)}
                        className="w-24 px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-bold tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={applyingDiff}
                        onClick={() => void handleApplyDiff()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{applyingDiff ? "מחיל..." : "אשר שינויים ומידת רוחב"}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--otzar-text-muted)]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={applyLocationMoves}
                        onChange={(e) => setApplyLocationMoves(e.target.checked)}
                      />
                      <span>העבר ספרים שסומנו/נוספו למדף זה (מאפס שכיבה בעת מעבר)</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={applyLyingTopStates}
                        onChange={(e) => setApplyLyingTopStates(e.target.checked)}
                      />
                      <span>עדכן סימון &quot;שוכב מעל&quot; / &quot;עומד&quot;</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={appendMissingNote}
                        onChange={(e) => setAppendMissingNote(e.target.checked)}
                      />
                      <span>הוסף הערת &quot;לא נמצא בבדיקה&quot; לחסרים</span>
                    </label>
                  </div>
                </section>

                {/* 2. Interactive Photo Calibration Canvas & Scale Comparison */}
                <section className="p-3.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-bold ml-1">כלי סימון (לחץ פעמיים או גרור):</span>
                      {(
                        [
                          { id: "walls", label: "דפנות מדף (כחול)" },
                          { id: "standing", label: "שורה עומדת (ירוק)" },
                          { id: "caliper", label: "עוגן קליבר (סגול)" },
                          { id: "lying_stack", label: "גובה שוכבים (כתום)" },
                        ] as const
                      ).map((tool) => (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => setActiveTool(tool.id)}
                          className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                            activeTool === tool.id
                              ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)] text-white"
                              : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                          }`}
                        >
                          {tool.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setDirection((d) => (d === "rtl" ? "ltr" : "rtl"))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-semibold cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                        <span>כיוון שורה: {direction === "rtl" ? "מימין לשמאל (RTL)" : "משמאל לימין (LTR)"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setImageRotation((r) => (r + 270) % 360)}
                        className="p-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                        title="סובב 90° שמאלה"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setImageRotation((r) => (r + 90) % 360)}
                        className="p-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] cursor-pointer"
                        title="סובב 90° ימינה"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Canvas Container (LTR coordinates for exact 0..1 visual left-to-right %) */}
                  {!selectedAudit.has_image ? (
                    <div className="min-h-[260px] flex items-center justify-center p-8 text-center text-xs text-[var(--otzar-text-muted)] border border-dashed rounded-xl">
                      לא צורפה תמונה לבדיקה זו
                    </div>
                  ) : imgError ? (
                    <div className="min-h-[260px] flex flex-col items-center justify-center gap-3 p-8 text-center rounded-xl border border-rose-500/40 bg-rose-500/5 text-xs">
                      <AlertTriangle className="w-6 h-6 text-rose-500" />
                      <div className="font-bold text-rose-700 dark:text-rose-300">טעינת תמונת המדף נכשלה</div>
                      <div className="text-[var(--otzar-text-muted)] max-w-md">{imgError}</div>
                      <button
                        type="button"
                        onClick={() => setImgRetryNonce((n) => n + 1)}
                        className="px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white font-semibold cursor-pointer"
                      >
                        נסה לטעון שוב
                      </button>
                    </div>
                  ) : imgLoading || !rotatedImgUrl ? (
                    <div className="min-h-[260px] flex items-center justify-center p-8 text-center text-xs text-[var(--otzar-text-muted)] rounded-xl border border-[var(--otzar-border)] bg-slate-950/60">
                      טוען תמונת מדף לכיול...
                    </div>
                  ) : (
                    <div
                      ref={canvasBoxRef}
                      dir="ltr"
                      onClick={handleCanvasClick}
                      className="relative mx-auto w-full min-h-[260px] flex items-center justify-center overflow-hidden rounded-xl border border-[var(--otzar-border)] bg-slate-950 select-none cursor-crosshair"
                      style={{ maxHeight: "420px" }}
                    >
                      <img
                        src={rotatedImgUrl}
                        alt="צילום מדף לכיול"
                        draggable={false}
                        onError={() => {
                          setRotatedImgUrl(null);
                          setImgError("לא ניתן להציג את תמונת המדף בקנבס הכיול");
                        }}
                        className="block w-full max-h-[420px] object-contain mx-auto pointer-events-none"
                      />

                      {/* Cabinet Inner Walls Overlay */}
                      <div
                        className="absolute top-0 bottom-0 bg-sky-500/5 border-x-2 border-dashed border-sky-400 pointer-events-none"
                        style={{
                          left: `${wallLeftPct * 100}%`,
                          width: `${Math.max(0.5, (wallRightPct - wallLeftPct) * 100)}%`,
                        }}
                      />
                      {[
                        { key: "wallLeft" as const, x: wallLeftPct, label: "דופן שמאל" },
                        { key: "wallRight" as const, x: wallRightPct, label: "דופן ימין" },
                      ].map((h) => (
                        <div
                          key={h.key}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            dragTargetRef.current = h.key;
                          }}
                          className="absolute top-0 bottom-0 w-3 -ml-1.5 cursor-ew-resize group"
                          style={{ left: `${h.x * 100}%` }}
                        >
                          <div className="mx-auto h-full w-0.5 bg-sky-400" />
                          <span className="absolute top-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-sky-600 px-1 py-0.5 text-[10px] font-bold text-white shadow">
                            {h.label}
                          </span>
                        </div>
                      ))}

                      {/* Standing Row Overlay */}
                      <div
                        className="absolute top-6 bottom-6 bg-emerald-500/10 border-x-2 border-emerald-400 pointer-events-none"
                        style={{
                          left: `${Math.min(rowStartPct, rowEndPct) * 100}%`,
                          width: `${Math.max(0.5, Math.abs(rowStartPct - rowEndPct) * 100)}%`,
                        }}
                      />
                      {[
                        { key: "rowStart" as const, x: rowStartPct, label: "התחלת שורה" },
                        { key: "rowEnd" as const, x: rowEndPct, label: "סוף שורה" },
                      ].map((h) => (
                        <div
                          key={h.key}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            dragTargetRef.current = h.key;
                          }}
                          className="absolute top-6 bottom-6 w-3 -ml-1.5 cursor-ew-resize"
                          style={{ left: `${h.x * 100}%` }}
                        >
                          <div className="mx-auto h-full w-1 bg-emerald-400" />
                          <span className="absolute bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow">
                            {h.label}
                          </span>
                        </div>
                      ))}

                      {/* Caliper Anchor Overlay (when entered or active) */}
                      {(activeTool === "caliper" || Number(caliperAnchorMmText) > 0) && (
                        <>
                          <div
                            className="absolute top-12 bottom-12 bg-purple-500/15 border-x-2 border-purple-400 pointer-events-none"
                            style={{
                              left: `${anchorLeftPct * 100}%`,
                              width: `${Math.max(0.2, (anchorRightPct - anchorLeftPct) * 100)}%`,
                            }}
                          />
                          {[
                            { key: "anchorLeft" as const, x: anchorLeftPct },
                            { key: "anchorRight" as const, x: anchorRightPct },
                          ].map((h) => (
                            <div
                              key={h.key}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                dragTargetRef.current = h.key;
                              }}
                              className="absolute top-12 bottom-12 w-3 -ml-1.5 cursor-ew-resize"
                              style={{ left: `${h.x * 100}%` }}
                            >
                              <div className="mx-auto h-full w-0.5 bg-purple-400" />
                            </div>
                          ))}
                        </>
                      )}

                      {/* Lying-Top Vertical Stack Lines */}
                      {(activeTool === "lying_stack" || draftRows.some((r) => r.placementOrientation === "lying_top")) && (
                        <>
                          {[
                            { key: "lyingY1" as const, y: lyingTopY1Pct, label: "ראש ערימת שוכבים" },
                            { key: "lyingY2" as const, y: lyingTopY2Pct, label: "בסיס שוכבים" },
                          ].map((h) => (
                            <div
                              key={h.key}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                dragTargetRef.current = h.key;
                              }}
                              className="absolute left-0 right-0 h-3 -mt-1.5 cursor-ns-resize"
                              style={{ top: `${h.y * 100}%` }}
                            >
                              <div className="my-auto w-full h-0.5 bg-amber-400" />
                              <span className="absolute right-2 -top-4 whitespace-nowrap rounded bg-amber-600 px-1 py-0.5 text-[10px] font-bold text-white">
                                {h.label}
                              </span>
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                  )}

                  {/* Scale Comparison & Standing Division Controls */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    {/* Walls Scale Card */}
                    <button
                      type="button"
                      onClick={() => setScaleSource("walls")}
                      className={`p-3 rounded-xl border text-right transition-all cursor-pointer ${
                        scaleSource === "walls"
                          ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent-soft)]/50"
                          : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      }`}
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span>חישוב מרוחב המדף נטו</span>
                        {scaleSource === "walls" && <span className="text-[var(--otzar-accent)]">פעיל ✓</span>}
                      </div>
                      <div className="text-lg font-extrabold tabular-nums mt-1">
                        {scaleMetrics.standingRowMmFromWalls != null
                          ? `${scaleMetrics.standingRowMmFromWalls} מ״מ (${(scaleMetrics.standingRowMmFromWalls / 10).toFixed(1)} ס״מ)`
                          : "הזן רוחב מדף"}
                      </div>
                    </button>

                    {/* Caliper Anchor Scale Card */}
                    <div
                      onClick={() => {
                        if (scaleMetrics.standingRowMmFromCaliper != null) setScaleSource("caliper");
                      }}
                      className={`p-3 rounded-xl border text-right transition-all ${
                        scaleSource === "caliper"
                          ? "border-purple-500 bg-purple-50 dark:bg-purple-950/30"
                          : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                      } ${scaleMetrics.standingRowMmFromCaliper != null ? "cursor-pointer" : ""}`}
                    >
                      <div className="flex items-center justify-between font-bold gap-2">
                        <span>השוואה מעוגן קליבר (מ״מ)</span>
                        <input
                          type="number"
                          step="0.1"
                          dir="ltr"
                          value={caliperAnchorMmText}
                          onChange={(e) => setCaliperAnchorMmText(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          placeholder="מ״מ"
                          className="w-20 px-2 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] tabular-nums font-bold"
                        />
                      </div>
                      <div className="text-lg font-extrabold tabular-nums mt-1">
                        {scaleMetrics.standingRowMmFromCaliper != null
                          ? `${scaleMetrics.standingRowMmFromCaliper} מ״מ`
                          : "סמן עוגן סגול + מ״מ"}
                      </div>
                      {scaleMetrics.diffPercent != null && (
                        <div className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                          פער מול רוחב מדף: {scaleMetrics.diffPercent}%
                        </div>
                      )}
                    </div>

                    {/* Division Summary & Trigger */}
                    <div className="p-3 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] flex flex-col justify-between gap-2">
                      <div className="tabular-nums space-y-0.5">
                        <div>
                          עומדים: <strong>{liveCalibrationSummary.standingCount}</strong> · שוכבים מעל (מוחרגים):{" "}
                          <strong>{liveCalibrationSummary.lyingTopCount}</strong>
                        </div>
                        <div className="text-[11px] text-[var(--otzar-text-muted)]">
                          קוזזו ידניים ({liveCalibrationSummary.manualCount}):{" "}
                          <strong>{liveCalibrationSummary.manualOccupiedMm} מ״מ</strong> · יתרה לחלוקה:{" "}
                          <strong>{liveCalibrationSummary.remainingStandingMm} מ״מ</strong>
                        </div>
                        {scaleMetrics.lyingStackMm != null && selectedAudit.usable_shelf_height_cm != null && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-300">
                            גובה שוכבים משוער: {scaleMetrics.lyingStackMm} מ״מ / גובה תא {selectedAudit.usable_shelf_height_cm * 10} מ״מ
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyStandingDivision}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>
                          חלק עובי לשורה העומדת
                          {liveCalibrationSummary.estimatedPerBookMm != null
                            ? ` (~${liveCalibrationSummary.estimatedPerBookMm} מ״מ)`
                            : ""}
                        </span>
                      </button>
                    </div>
                  </div>
                </section>

                {/* 3. Results & Identical-Copy Table */}
                <section className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[var(--otzar-border-muted)] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="font-bold text-sm">
                      טבלת ספרים במדף וקישור עותקים זהים
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[var(--otzar-text-muted)]">חלוקה לקבוצה מסומנת:</span>
                      <input
                        type="number"
                        step="0.1"
                        dir="ltr"
                        value={groupSpanMmText}
                        onChange={(e) => setGroupSpanMmText(e.target.value)}
                        placeholder="סה״כ מ״מ"
                        className="w-24 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={handleApplyGroupDivision}
                        className="px-2.5 py-1 rounded border border-[var(--otzar-border)] bg-[var(--otzar-bg)] font-semibold hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                      >
                        חלק למסומנים
                      </button>
                    </div>
                  </div>

                  {draftRows.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[var(--otzar-text-muted)]">
                      אין ספרים משויכים עדיין למדף זה. אשר את השינויים מהמובייל או שייך ספרים למדף.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-right">
                        <thead className="bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)] border-b border-[var(--otzar-border-muted)]">
                          <tr>
                            <th className="py-2 px-3 w-8">בחר</th>
                            <th className="py-2 px-3">ספר / כרך</th>
                            <th className="py-2 px-3">הנחה</th>
                            <th className="py-2 px-3">קישור עותק זהה</th>
                            <th className="py-2 px-3">עובי (מ״מ)</th>
                            <th className="py-2 px-3">מקור והגנה</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--otzar-border-muted)]">
                          {draftRows.map((row) => {
                            const siblingCount = row.copyKey ? copyCountByKey.get(row.copyKey) || 1 : 1;
                            const isManualProtected = row.thicknessSource === "manual" && !row.forceOverwriteManual;
                            return (
                              <tr key={row.barcode} className="hover:bg-[var(--otzar-surface-alt)]/40">
                                <td className="py-2 px-3">
                                  <input
                                    type="checkbox"
                                    checked={row.selectedForGroup}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      setDraftRows((prev) =>
                                        prev.map((r) =>
                                          r.barcode === row.barcode ? { ...r, selectedForGroup: checked } : r
                                        )
                                      );
                                    }}
                                  />
                                </td>
                                <td className="py-2 px-3">
                                  <div className="font-bold text-[var(--otzar-text)]">
                                    {row.title}
                                    {row.volume ? ` · ${row.volume}` : ""}
                                  </div>
                                  <div className="text-[11px] text-[var(--otzar-text-muted)]">
                                    {row.barcode}
                                    {row.publisher ? ` · ${row.publisher}` : ""}
                                  </div>
                                </td>
                                <td className="py-2 px-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDraftRows((prev) =>
                                        prev.map((r) =>
                                          r.barcode === row.barcode
                                            ? {
                                                ...r,
                                                placementOrientation:
                                                  r.placementOrientation === "standing" ? "lying_top" : "standing",
                                              }
                                            : r
                                        )
                                      )
                                    }
                                    className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                                      row.placementOrientation === "standing"
                                        ? "bg-emerald-100 text-emerald-800"
                                        : "bg-amber-100 text-amber-800"
                                    }`}
                                  >
                                    {row.placementOrientation === "standing" ? "עומד" : "שוכב מעל"}
                                  </button>
                                </td>
                                <td className="py-2 px-3">
                                  {row.copyKey && (siblingCount > 1 || !row.linked) ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDraftRows((prev) =>
                                          prev.map((r) =>
                                            r.barcode === row.barcode ? { ...r, linked: !r.linked } : r
                                          )
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold cursor-pointer ${
                                        row.linked
                                          ? "bg-sky-100 text-sky-800"
                                          : "bg-slate-100 text-slate-600"
                                      }`}
                                      title={row.linked ? "לחץ לניתוק מקישור עותקים זהים" : "לחץ לחיבור מחדש לעותקים זהים"}
                                    >
                                      {row.linked ? <Link2 className="w-3 h-3" /> : <Link2Off className="w-3 h-3" />}
                                      <span>{row.linked ? "🔗 עותק זהה" : "מנותק"}</span>
                                    </button>
                                  ) : (
                                    <span className="text-[var(--otzar-text-muted)]">—</span>
                                  )}
                                </td>
                                <td className="py-2 px-3">
                                  <input
                                    type="number"
                                    step="0.1"
                                    dir="ltr"
                                    value={row.thicknessMmText}
                                    onChange={(e) => handleManualThicknessChange(row.barcode, e.target.value)}
                                    className="w-20 px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] font-bold tabular-nums"
                                  />
                                </td>
                                <td className="py-2 px-3">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-semibold">
                                      {row.thicknessSource === "manual"
                                        ? "ידני"
                                        : row.thicknessSource === "photo"
                                        ? "כיול מתמונה"
                                        : row.thicknessSource === "bulk"
                                        ? "עדכון גורף"
                                        : "לא נמדד"}
                                    </span>
                                    {row.existingWasManual && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setDraftRows((prev) =>
                                            prev.map((r) =>
                                              r.barcode === row.barcode
                                                ? { ...r, forceOverwriteManual: !r.forceOverwriteManual }
                                                : r
                                            )
                                          )
                                        }
                                        title={isManualProtected ? "נעול מדריסה אוטומטית — לחץ לשחרור" : "שוחרר לדריסה"}
                                        className="p-0.5 rounded hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                                      >
                                        {isManualProtected ? (
                                          <Lock className="w-3.5 h-3.5 text-amber-600" />
                                        ) : (
                                          <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="px-4 py-3 border-t border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] flex items-center justify-between gap-3">
                    <span className="text-xs text-[var(--otzar-text-muted)]">
                      שמירת הכיול מעדכנת את עובי הספרים ב-SQLite ומסנכרנת לענן ולדוחות התפוסה.
                    </span>
                    <button
                      type="button"
                      disabled={savingCalibration}
                      onClick={() => void handleSaveCalibration()}
                      className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] text-white text-sm font-bold cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-4 h-4" />
                      <span>{savingCalibration ? "שומר..." : "שמור כיול ועוביים למאגר"}</span>
                    </button>
                  </div>
                </section>
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
};

export default ShelfCalibrationModal;
