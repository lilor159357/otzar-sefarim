import { useEffect, useRef, useState } from "react";
import type { CabinetRow } from "../../types.ts";
import { compressImageToJpeg, type CapturedFrame, type ShelfExistingSetInfo } from "./catalogTypes.ts";

interface UseAiScanAndWebcamParams {
  cabinets: CabinetRow[];
  hasApiKey: boolean;
  loadQueue: () => Promise<void>;
  onReload: () => Promise<void>;
  setUploadingAi: React.Dispatch<React.SetStateAction<boolean>>;
  setAiError: React.Dispatch<React.SetStateAction<string | null>>;
  setCompressionStats: React.Dispatch<React.SetStateAction<string | null>>;
}

export function useAiScanAndWebcam({
  cabinets,
  hasApiKey,
  loadQueue,
  onReload,
  setUploadingAi,
  setAiError,
  setCompressionStats,
}: UseAiScanAndWebcamParams) {
  const [uploadMode, setUploadMode] = useState<"single_book" | "batch_books">("single_book");
  const [scanMode, setScanMode] = useState<"standard" | "shelf-set">("standard");
  const [stickySetEnabled, setStickySetEnabled] = useState<boolean>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("otzar_desktop_sticky_set_v1") || "null");
      return Boolean(saved?.enabled);
    } catch {
      return false;
    }
  });
  const [stickyBatchId, setStickyBatchId] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("otzar_desktop_sticky_set_v1") || "null");
      return saved?.batchId ? String(saved.batchId) : `batch_${Date.now()}`;
    } catch {
      return `batch_${Date.now()}`;
    }
  });
  const [stickyPresetSetName, setStickyPresetSetName] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("otzar_desktop_sticky_set_v1") || "null");
      return saved?.presetSetName ? String(saved.presetSetName) : "";
    } catch {
      return "";
    }
  });

  const [shelfTitleImages, setShelfTitleImages] = useState<CapturedFrame[]>([]);
  const [shelfSpineImages, setShelfSpineImages] = useState<CapturedFrame[]>([]);
  const [shelfCabId, setShelfCabId] = useState<string>(() => (cabinets[0] ? String(cabinets[0].id) : ""));
  const [shelfNum, setShelfNum] = useState<number>(1);
  const [shelfPresetSetName, setShelfPresetSetName] = useState("");
  const [shelfExistingSet, setShelfExistingSet] = useState<ShelfExistingSetInfo | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraErr, setCameraErr] = useState<string | null>(null);
  const [stagedFrames, setStagedFrames] = useState<CapturedFrame[]>([]);
  const [reviewingShot, setReviewingShot] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const shelfTitleInputRef = useRef<HTMLInputElement>(null);
  const shelfSpineInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!shelfCabId && cabinets[0]) setShelfCabId(String(cabinets[0].id));
  }, [cabinets]);

  useEffect(() => {
    try {
      localStorage.setItem(
        "otzar_desktop_sticky_set_v1",
        JSON.stringify({
          enabled: stickySetEnabled,
          batchId: stickyBatchId,
          presetSetName: stickyPresetSetName,
        })
      );
    } catch {}
  }, [stickySetEnabled, stickyBatchId, stickyPresetSetName]);

  useEffect(() => {
    const q = shelfPresetSetName.trim();
    if (!q) {
      setShelfExistingSet(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/books/set/${encodeURIComponent(q)}`);
        if (!res.ok) return;
        const data = await res.json();
        const books = Array.isArray(data.books) ? data.books : [];
        if (books.length > 0) {
          const sample = books[books.length - 1];
          const foundCabId = sample.cabinet_id ? Number(sample.cabinet_id) : null;
          const foundShelf = sample.shelf_number ? Number(sample.shelf_number) : null;
          if (foundCabId) setShelfCabId(String(foundCabId));
          if (foundShelf) setShelfNum(foundShelf);
          setShelfExistingSet({
            set_name: q,
            count: books.length,
            author: String(sample.author || ""),
            publisher: String(sample.publisher || ""),
            cabinet_id: foundCabId,
            cabinet_code: String(sample.cabinet_code || ""),
            shelf_number: foundShelf,
          });
        } else {
          setShelfExistingSet(null);
        }
      } catch {
        setShelfExistingSet(null);
      }
    }, 260);
    return () => clearTimeout(t);
  }, [shelfPresetSetName]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) {
      setAiError("לא נבחרו קבצי תמונה תקינים");
      return;
    }
    setUploadingAi(true);
    setAiError(null);
    setCompressionStats(null);

    try {
      let totalOrig = 0;
      let totalComp = 0;
      const compressedItems: Array<{ filename: string; imageBase64: string; mimeType: string }> = [];

      for (const file of files) {
        const res = await compressImageToJpeg(file, 1400, 0.82);
        totalOrig += res.origKb;
        totalComp += res.compKb;
        compressedItems.push({
          filename: file.name,
          imageBase64: res.base64,
          mimeType: "image/jpeg",
        });
      }

      const payloadItems =
        uploadMode === "single_book" && compressedItems.length > 1
          ? [
              {
                images: compressedItems.map((c) => ({
                  imageBase64: c.imageBase64,
                  mimeType: c.mimeType,
                })),
              },
            ]
          : compressedItems;
      const resp = await fetch("/api/ai-queue/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: payloadItems,
          autoProcess: hasApiKey,
          set_batch_id: stickySetEnabled ? stickyBatchId : null,
          preset_set_name: stickySetEnabled ? stickyPresetSetName.trim() : "",
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "שגיאה בהעלאה");

      setCompressionStats(
        `נקלטו ${data.count} תמונות ונדחסו מ-${totalOrig} KB ל-${totalComp} KB (חיסכון של ${Math.max(
          0,
          Math.round((1 - totalComp / Math.max(1, totalOrig)) * 100)
        )}%)`
      );
      await Promise.all([loadQueue(), onReload()]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בדחיסה או בהעלאה");
    } finally {
      setUploadingAi(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (folderInputRef.current) folderInputRef.current.value = "";
    }
  };

  const startWebcam = async () => {
    setCameraErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setCameraErr(
        "לא ניתן לגשת למצלמה. אם דחית בטעות הרשאת מצלמה: לחץ על תפריט ⋯ בפינת החלון ← הגדרות/הרשאות אתר ← מצלמה ← אפשר (או פתח http://127.0.0.1:4747 בדפדפן רגיל ואשר ליד שורת הכתובת)."
      );
    }
  };

  const stopWebcam = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setStagedFrames([]);
    setReviewingShot(false);
    setCameraOpen(false);
  };

  const captureFrameToStage = async () => {
    if (!videoRef.current) return;
    setAiError(null);
    try {
      const { base64, compKb } = await compressImageToJpeg(videoRef.current, 1400, 0.84);
      const dataUrl = `data:image/jpeg;base64,${base64}`;
      setStagedFrames((prev) => [...prev, { dataUrl, base64, compKb }]);
      setReviewingShot(true);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בצילום מהמצלמה");
    }
  };

  const retakeLastStagedFrame = () => {
    setStagedFrames((prev) => prev.slice(0, -1));
    setReviewingShot(false);
  };

  const confirmStagedBookToQueue = async () => {
    if (stagedFrames.length === 0) return;
    setUploadingAi(true);
    setAiError(null);
    try {
      const totalKb = stagedFrames.reduce((sum, f) => sum + f.compKb, 0);
      const count = stagedFrames.length;
      const res = await fetch("/api/ai-queue/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [
            {
              images: stagedFrames.map((f) => ({
                imageBase64: f.base64,
                mimeType: "image/jpeg",
              })),
            },
          ],
          autoProcess: hasApiKey,
          set_batch_id: stickySetEnabled ? stickyBatchId : null,
          preset_set_name: stickySetEnabled ? stickyPresetSetName.trim() : "",
        }),
      });
      if (!res.ok) throw new Error("שגיאה בשליחת הצילומים לתור");
      setCompressionStats(
        count > 1
          ? `נקלט ספר עם ${count} דפים (${totalKb} KB) ונשלח לתור הפענוח`
          : `תמונת השער צולמה, נדחסה ל-${totalKb} KB ונשלחה לתור הפענוח`
      );
      setStagedFrames([]);
      setReviewingShot(false);
      await Promise.all([loadQueue(), onReload()]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בשליחה לתור הפענוח");
    } finally {
      setUploadingAi(false);
    }
  };

  const handlePickShelfTitleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = Math.max(0, 4 - shelfTitleImages.length);
    if (remaining === 0) {
      setAiError("ניתן לצרף עד 4 תמונות שער ופרטים לכל היותר");
      return;
    }
    const files = Array.from(fileList)
      .filter((f) => f.type.startsWith("image/"))
      .slice(0, remaining);
    if (files.length === 0) return;
    setUploadingAi(true);
    setAiError(null);
    try {
      const next: CapturedFrame[] = [];
      for (const f of files) {
        const res = await compressImageToJpeg(f, 1400, 0.82);
        next.push({ dataUrl: `data:image/jpeg;base64,${res.base64}`, base64: res.base64, compKb: res.compKb });
      }
      setShelfTitleImages((prev) => [...prev, ...next].slice(0, 4));
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בטעינת תמונות השער");
    } finally {
      setUploadingAi(false);
      if (shelfTitleInputRef.current) shelfTitleInputRef.current.value = "";
    }
  };

  const handlePickShelfSpineFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    setUploadingAi(true);
    setAiError(null);
    try {
      const next: CapturedFrame[] = [];
      for (const f of files) {
        const res = await compressImageToJpeg(f, 1400, 0.82);
        next.push({ dataUrl: `data:image/jpeg;base64,${res.base64}`, base64: res.base64, compKb: res.compKb });
      }
      setShelfSpineImages((prev) => [...prev, ...next]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בטעינת תמונות השדרות");
    } finally {
      setUploadingAi(false);
      if (shelfSpineInputRef.current) shelfSpineInputRef.current.value = "";
    }
  };

  const handleSubmitShelfSet = async () => {
    const hasPreset = shelfPresetSetName.trim().length > 0;
    if (shelfTitleImages.length === 0 && !hasPreset) {
      setAiError("יש לצרף לפחות תמונת שער אחת, או לבחור שם סט קיים להמשך");
      return;
    }
    if (shelfTitleImages.length === 0 && shelfSpineImages.length === 0) {
      setAiError("בהמשך סט קיים ללא שער יש לצרף לפחות תמונת שדרות אחת");
      return;
    }
    setUploadingAi(true);
    setAiError(null);
    setCompressionStats(null);
    try {
      const res = await fetch("/api/ai-queue/upload-shelf-set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titleImages: shelfTitleImages.map((t) => ({ imageBase64: t.base64, mimeType: "image/jpeg" })),
          spineImages: shelfSpineImages.map((sp) => ({ imageBase64: sp.base64, mimeType: "image/jpeg" })),
          default_cabinet_id: shelfCabId ? Number(shelfCabId) : null,
          default_shelf_number: shelfNum,
          set_batch_id: stickySetEnabled ? stickyBatchId : null,
          preset_set_name: shelfPresetSetName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בשליחת הסט לתור");
      setCompressionStats(
        `סט מהמדף נשלח לפענוח (${shelfTitleImages.length} שער/פרטים + ${shelfSpineImages.length} תמונות שדרות)`
      );
      setShelfTitleImages([]);
      setShelfSpineImages([]);
      setShelfPresetSetName("");
      await Promise.all([loadQueue(), onReload()]);
    } catch (err: any) {
      setAiError(err?.message || "שגיאה בשליחת הסט מהמדף");
    } finally {
      setUploadingAi(false);
    }
  };

  return {
    uploadMode,
    setUploadMode,
    scanMode,
    setScanMode,
    stickySetEnabled,
    setStickySetEnabled,
    stickyBatchId,
    setStickyBatchId,
    stickyPresetSetName,
    setStickyPresetSetName,
    shelfTitleImages,
    setShelfTitleImages,
    shelfSpineImages,
    setShelfSpineImages,
    shelfCabId,
    setShelfCabId,
    shelfNum,
    setShelfNum,
    shelfPresetSetName,
    setShelfPresetSetName,
    shelfExistingSet,
    cameraOpen,
    cameraErr,
    stagedFrames,
    setStagedFrames,
    reviewingShot,
    setReviewingShot,
    videoRef,
    fileInputRef,
    folderInputRef,
    shelfTitleInputRef,
    shelfSpineInputRef,
    handleUploadFiles,
    startWebcam,
    stopWebcam,
    captureFrameToStage,
    retakeLastStagedFrame,
    confirmStagedBookToQueue,
    handlePickShelfTitleFiles,
    handlePickShelfSpineFiles,
    handleSubmitShelfSet,
  };
}

