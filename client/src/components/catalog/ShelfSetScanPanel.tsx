import React, { useState } from "react";
import { BookCopy, CheckCircle2, Crop, ImagePlus, Layers, Plus, X } from "lucide-react";
import type { CabinetRow } from "../../types.ts";
import { AutocompleteInput } from "../AutocompleteInput.tsx";
import { SearchableSelect } from "../SearchableSelect.tsx";
import { resolveContinueSetMetadataOnly } from "../../../../shared/torah/continueSetLocation.ts";
import type { CapturedFrame, ShelfExistingSetInfo } from "./catalogTypes.ts";
import { ImageCropModal } from "./ImageCropModal.tsx";

interface ShelfSetScanPanelProps {
  cabinets: CabinetRow[];
  uploadingAi: boolean;
  shelfTitleImages: CapturedFrame[];
  setShelfTitleImages: React.Dispatch<React.SetStateAction<CapturedFrame[]>>;
  shelfSpineImages: CapturedFrame[];
  setShelfSpineImages: React.Dispatch<React.SetStateAction<CapturedFrame[]>>;
  shelfCabId: string;
  setShelfCabId: React.Dispatch<React.SetStateAction<string>>;
  shelfNum: number;
  setShelfNum: React.Dispatch<React.SetStateAction<number>>;
  shelfPresetSetName: string;
  setShelfPresetSetName: React.Dispatch<React.SetStateAction<string>>;
  shelfExistingSet: ShelfExistingSetInfo | null;
  shelfTitleInputRef: React.RefObject<HTMLInputElement | null>;
  shelfSpineInputRef: React.RefObject<HTMLInputElement | null>;
  onPickShelfTitleFiles: (fileList: FileList | null) => Promise<void>;
  onPickShelfSpineFiles: (fileList: FileList | null) => Promise<void>;
  onSubmitShelfSet: () => Promise<void>;
}

export const ShelfSetScanPanel: React.FC<ShelfSetScanPanelProps> = ({
  cabinets,
  uploadingAi,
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
  shelfTitleInputRef,
  shelfSpineInputRef,
  onPickShelfTitleFiles,
  onPickShelfSpineFiles,
  onSubmitShelfSet,
}) => {
  const [cropTarget, setCropTarget] = useState<{ list: "title" | "spine"; index: number } | null>(null);
  const cropTargetFrame =
    cropTarget?.list === "title"
      ? shelfTitleImages[cropTarget.index]
      : cropTarget?.list === "spine"
      ? shelfSpineImages[cropTarget.index]
      : undefined;

  return (
    <div className="rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-base flex items-center gap-2">
            <BookCopy className="w-5 h-5 text-[var(--otzar-accent)]" />
            מצב סט מהמדף — זיהוי סדרה שלמה משערים ושדרות
          </h3>
          <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
            העלה 1) תמונת שער אחת או יותר (למשל שער ראשי + גב השער לשנה/מהדורה), ו-2) צילומי שדרות מהמדף. בהמשך לסט קיים מהמאגר ניתן לצלם שדרות בלבד!
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold">
              1. תמונות שער ופרטים ({shelfTitleImages.length}/4)
              {shelfExistingSet ? " · אופציונלי" : " *"}
            </span>
            <input
              ref={shelfTitleInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => onPickShelfTitleFiles(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingAi || shelfTitleImages.length >= 4}
              onClick={() => shelfTitleInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--otzar-accent)] text-white cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              הוסף שער / גב שער
            </button>
          </div>
          {shelfTitleImages.length > 0 ? (
            <div className="grid grid-cols-2 gap-2 max-h-44 overflow-y-auto p-1">
              {shelfTitleImages.map((tp, idx) => (
                <div key={idx} className="relative h-28 rounded-lg border border-[var(--otzar-border-muted)] bg-black/5 overflow-hidden flex items-center justify-center">
                  <img src={tp.dataUrl} alt={`שער ${idx + 1}`} className="max-h-full max-w-full object-contain" />
                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px]">
                    {idx === 0 ? "שער ראשי" : `פרטים ${idx + 1}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCropTarget({ list: "title", index: idx })}
                    className="absolute top-1 right-1 p-1 rounded-full bg-slate-900/80 hover:bg-slate-800 text-white cursor-pointer"
                    title="חתוך תמונה"
                  >
                    <Crop className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShelfTitleImages((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 left-1 p-0.5 rounded-full bg-red-600 text-white cursor-pointer"
                    title="הסר"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="h-44 rounded-lg border-2 border-dashed border-[var(--otzar-border-muted)] flex flex-col items-center justify-center text-xs text-[var(--otzar-text-muted)] text-center px-3">
              <ImagePlus className="w-7 h-7 mb-1.5 opacity-60" />
              {shelfExistingSet
                ? `נבחר סט קיים ("${shelfExistingSet.set_name}") — ניתן להוסיף תמונות שער או להמשיך עם שדרות בלבד`
                : 'לחץ על "הוסף שער / גב שער" (ניתן לבחור עד 4 תמונות להשלמת שנה, מהדורה והוצאה)'}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold">2. צילומי שדרות הסט על המדף ({shelfSpineImages.length})</span>
            <input
              ref={shelfSpineInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => onPickShelfSpineFiles(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingAi}
              onClick={() => shelfSpineInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--otzar-accent)] text-[var(--otzar-accent)] bg-[var(--otzar-bg)] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              הוסף צילומי שדרות
            </button>
          </div>
          {shelfSpineImages.length > 0 ? (
            <div className="grid grid-cols-3 gap-2 max-h-44 overflow-y-auto p-1">
              {shelfSpineImages.map((sp, idx) => (
                <div key={idx} className="relative h-24 rounded-lg border border-[var(--otzar-border-muted)] bg-black/5 overflow-hidden">
                  <img src={sp.dataUrl} alt={`שדרות ${idx + 1}`} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setCropTarget({ list: "spine", index: idx })}
                    className="absolute top-1 right-1 p-1 rounded-full bg-slate-900/80 hover:bg-slate-800 text-white cursor-pointer"
                    title="חתוך שדרות (השאר רק את הסט הרצוי)"
                  >
                    <Crop className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShelfSpineImages((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 left-1 p-0.5 rounded-full bg-red-600 text-white cursor-pointer"
                    title="הסר"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="h-44 rounded-lg border-2 border-dashed border-[var(--otzar-border-muted)] flex flex-col items-center justify-center text-xs text-[var(--otzar-text-muted)] text-center px-3">
              <Layers className="w-7 h-7 mb-1.5 opacity-60" />
              העלה תמונה אחת או יותר של שדרות הכרכים על המדף כדי שה-AI ימנה את כל הכרכים והעותקים
            </div>
          )}
          <p className="text-[11px] text-[var(--otzar-text-muted)]">
            טיפ: אם בתמונה מופיעים סטים נוספים סמוכים על המדף, לחץ על כפתור החיתוך (<Crop className="w-3 h-3 inline" />) שעל התמונה כדי להשאיר רק את הסט הרצוי.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-[var(--otzar-border-muted)] items-end text-sm">
        <div className="md:col-span-4">
          <AutocompleteInput
            label="שם הסט / המשך סט קיים מהמאגר"
            field="set_name"
            value={shelfPresetSetName}
            onChange={setShelfPresetSetName}
            placeholder="חפש סט קיים להמשך, או השאר ריק לזיהוי מהשער"
          />
        </div>
        <div className="md:col-span-3">
          <label htmlFor="cat-shelf-cab-id" className="block text-xs font-medium mb-1">ארון יעד</label>
          <SearchableSelect
            id="cat-shelf-cab-id"
            ariaLabel="ארון יעד"
            value={String(shelfCabId || "")}
            onChange={(val) => {
              setShelfCabId(val);
              setShelfNum(1);
            }}
            options={cabinets.map((c) => ({
              value: String(c.id),
              label: c.main_subject ? `ארון ${c.code} (${c.main_subject})` : `ארון ${c.code}`,
              keywords: `${c.code} ${c.main_subject || ""}`,
            }))}
          />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="cat-shelf-num" className="block text-xs font-medium mb-1">מדף</label>
          <input
            id="cat-shelf-num"
            type="number"
            min={1}
            max={cabinets.find((c) => String(c.id) === shelfCabId)?.shelves_count || 20}
            value={shelfNum}
            onChange={(e) => setShelfNum(Math.max(1, Number(e.target.value) || 1))}
            className="w-full px-3 py-2 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] tabular-nums"
          />
        </div>
        <div className="md:col-span-3 flex justify-end">
          <button
            type="button"
            disabled={
              uploadingAi ||
              (shelfTitleImages.length === 0 && (!shelfPresetSetName.trim() || shelfSpineImages.length === 0))
            }
            onClick={onSubmitShelfSet}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-bold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-40"
          >
            <CheckCircle2 className="w-4 h-4" />
            {uploadingAi ? "שולח..." : shelfTitleImages.length === 0 && shelfPresetSetName.trim() ? "שלח המשך סט לפענוח AI" : "שלח סט שלם לפענוח AI"}
          </button>
        </div>
      </div>

      {shelfExistingSet && (() => {
        const locCheck = resolveContinueSetMetadataOnly({
          currentCabinetId: shelfCabId || null,
          currentShelfNumber: shelfNum,
          existingSet: shelfExistingSet,
        });
        return (
          <div className="rounded-lg border border-emerald-400/50 bg-emerald-500/10 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-bold text-emerald-700 dark:text-emerald-300">
                סט קיים במאגר ({shelfExistingSet.count} כרכים)
              </span>
              {shelfExistingSet.author && <span className="mr-2">· {shelfExistingSet.author}</span>}
              {shelfExistingSet.cabinet_code && (
                <span className="mr-2">
                  · ארון {shelfExistingSet.cabinet_code} מדף {shelfExistingSet.shelf_number || 1}
                </span>
              )}
              {locCheck.locationDiffersFromActive && locCheck.previousLocationLabel && (
                <span className="mr-2 font-medium text-amber-700 dark:text-amber-300">
                  · המיקום הפעיל נשמר (השליחה לא תידרס ע״י {locCheck.previousLocationLabel})
                </span>
              )}
              <span className="mr-2 text-[var(--otzar-text-muted)]">
                — תמונות השער אופציונליות (ניתן לשלוח שדרות בלבד)
              </span>
            </div>
            {shelfExistingSet.cabinet_id && locCheck.locationDiffersFromActive && (
              <button
                type="button"
                onClick={() => {
                  if (shelfExistingSet.cabinet_id) setShelfCabId(String(shelfExistingSet.cabinet_id));
                  if (shelfExistingSet.shelf_number) setShelfNum(shelfExistingSet.shelf_number);
                }}
                className="px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
              >
                העבר ידנית למיקום הסט ({shelfExistingSet.cabinet_code} מדף {shelfExistingSet.shelf_number || 1})
              </button>
            )}
          </div>
        );
      })()}

      <ImageCropModal
        open={Boolean(cropTarget && cropTargetFrame)}
        imageSrc={cropTargetFrame?.dataUrl || ""}
        title={cropTarget?.list === "spine" ? "חיתוך צילום שדרות מהמדף" : "חיתוך תמונת שער"}
        subtitle="גרור את המסגרת כדי להשאיר רק את הספרים הרלוונטיים לסט זה"
        maxOutputDim={cropTarget?.list === "spine" ? 2800 : 2200}
        jpegQuality={0.92}
        confirmLabel="שמור חיתוך"
        onClose={() => setCropTarget(null)}
        onConfirm={(res) => {
          if (!cropTarget) return;
          const updated: CapturedFrame = { dataUrl: res.dataUrl, base64: res.base64, compKb: res.compKb };
          if (cropTarget.list === "title") {
            setShelfTitleImages((prev) => prev.map((item, i) => (i === cropTarget.index ? updated : item)));
          } else {
            setShelfSpineImages((prev) => prev.map((item, i) => (i === cropTarget.index ? updated : item)));
          }
          setCropTarget(null);
        }}
      />
    </div>
  );
};

