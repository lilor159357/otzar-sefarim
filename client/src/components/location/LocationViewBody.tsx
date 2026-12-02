import React from "react";
import { BookOpen, Layers, MapPin } from "lucide-react";
import type {
  BookRow,
  CabinetRow,
  MapEntrance,
  MissingVolumeSlotDto,
  RoomDimensions,
  VolumeNotationRule,
} from "../../types.ts";
import type { BookDisplayLayoutConfig } from "../../lib/torahUtils.ts";
import { LibraryMap2D } from "../LibraryMap2D.tsx";
import type { PatternTargetField } from "../SetPatternBuilderModal.tsx";
import { LocationSetSection } from "./LocationSetSection.tsx";

interface LocationViewBodyProps {
  book: BookRow;
  cabinets: CabinetRow[];
  cabinet: CabinetRow | null;
  shelves: number[];
  entrance?: MapEntrance;
  roomDimensions?: RoomDimensions;
  setName: string;
  setBooks: BookRow[];
  missingSlots: MissingVolumeSlotDto[];
  loadingSet: boolean;
  expandedVol: string | null;
  onToggleExpandedVol: (volLabel: string) => void;
  showIgnoredMissing: boolean;
  onToggleShowIgnoredMissing: () => void;
  isAdmin: boolean;
  assigningSetLoc: boolean;
  normalizingCoverage: boolean;
  cleaningSingleVols: boolean;
  volumeNotationRules?: VolumeNotationRule[];
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  onAssignUnassignedSetLocation: (cabinetId: number, shelfNumber: number) => void;
  onOpenPatternBuilder: (field: PatternTargetField) => void;
  onOpenDisplayLayoutModal: () => void;
  onNormalizeSetCoverage: () => void;
  onCleanSingleVolumes: () => void;
  onToggleIgnoreMissing: (slot: MissingVolumeSlotDto, ignore: boolean) => void;
  onSelectBarcode?: (barcode: string, editMode?: boolean) => void;
}

export const LocationViewBody: React.FC<LocationViewBodyProps> = ({
  book,
  cabinets,
  cabinet,
  shelves,
  entrance,
  roomDimensions,
  setName,
  setBooks,
  missingSlots,
  loadingSet,
  expandedVol,
  onToggleExpandedVol,
  showIgnoredMissing,
  onToggleShowIgnoredMissing,
  isAdmin,
  assigningSetLoc,
  normalizingCoverage,
  cleaningSingleVols,
  volumeNotationRules,
  bookDisplayLayout,
  onAssignUnassignedSetLocation,
  onOpenPatternBuilder,
  onOpenDisplayLayoutModal,
  onNormalizeSetCoverage,
  onCleanSingleVolumes,
  onToggleIgnoreMissing,
  onSelectBarcode,
}) => {
  return (
    <>
      {/* Primary Location Banner */}
      <div className="p-4 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <MapPin className="w-6 h-6 text-[var(--otzar-accent)] shrink-0" />
          <div>
            <div className="text-xs text-[var(--otzar-text-muted)]">מיקום הספר באוצר הספרים</div>
            <div className="text-lg font-bold tabular-nums">
              {cabinet
                ? `אזור: ${cabinet.main_subject || "ראשי"}  |  ארון ${cabinet.code}  |  מדף ${book.shelf_number ?? "לא הוגדר"}`
                : "הספר עדיין לא שויך לארון במפה"}
            </div>
          </div>
        </div>
        {book.notes && (
          <div className="text-xs text-[var(--otzar-text-muted)] max-w-sm">
            הערה: {book.notes}
          </div>
        )}
      </div>

      {/* 2D Map + Vertical Shelf Diagram */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
        <div className="lg:col-span-2 space-y-2">
          <div className="flex items-center justify-between text-sm font-semibold">
            <span className="flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-[var(--otzar-accent)]" />
              מיקום הארון במפת הספרייה
            </span>
            {cabinet && (
              <span className="text-xs text-[var(--otzar-accent)] font-semibold">
                מודגש בכתום: ארון {cabinet.code}
              </span>
            )}
          </div>
          <LibraryMap2D
            cabinets={cabinets}
            highlightedCabinetId={cabinet?.id ?? null}
            entrance={entrance}
            roomDimensions={roomDimensions}
          />
        </div>

        {/* Vertical Shelf Diagram (Top to Bottom) */}
        <div className="space-y-2 flex flex-col">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <Layers className="w-4 h-4 text-[var(--otzar-accent)]" />
            תרשים מדפים בארון {cabinet?.code || "—"} (מלמעלה למטה)
          </div>
          <div className="flex-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3 flex flex-col justify-center gap-2">
            {!cabinet ? (
              <div className="text-center text-sm text-[var(--otzar-text-muted)] py-8">
                לא הוגדר ארון לספר זה
              </div>
            ) : (
              shelves.map((shelfNum) => {
                const isTarget = book.shelf_number === shelfNum;
                return (
                  <div
                    key={shelfNum}
                    className={`px-3.5 py-2.5 rounded-lg border flex items-center justify-between text-sm tabular-nums transition-colors ${
                      isTarget
                        ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent-hover)] text-white font-bold"
                        : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text-muted)]"
                    }`}
                  >
                    <span>מדף {shelfNum}</span>
                    {isTarget && <span className="text-xs">הספר נמצא כאן</span>}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Set / Multi-Volume Section */}
      <LocationSetSection
        book={book}
        cabinets={cabinets}
        cabinet={cabinet}
        setName={setName}
        setBooks={setBooks}
        missingSlots={missingSlots}
        loadingSet={loadingSet}
        expandedVol={expandedVol}
        onToggleExpandedVol={onToggleExpandedVol}
        showIgnoredMissing={showIgnoredMissing}
        onToggleShowIgnoredMissing={onToggleShowIgnoredMissing}
        isAdmin={isAdmin}
        assigningSetLoc={assigningSetLoc}
        normalizingCoverage={normalizingCoverage}
        cleaningSingleVols={cleaningSingleVols}
        volumeNotationRules={volumeNotationRules}
        bookDisplayLayout={bookDisplayLayout}
        onAssignUnassignedSetLocation={onAssignUnassignedSetLocation}
        onOpenPatternBuilder={onOpenPatternBuilder}
        onOpenDisplayLayoutModal={onOpenDisplayLayoutModal}
        onNormalizeSetCoverage={onNormalizeSetCoverage}
        onCleanSingleVolumes={onCleanSingleVolumes}
        onToggleIgnoreMissing={onToggleIgnoreMissing}
        onSelectBarcode={onSelectBarcode}
      />

      {book.tagsList?.length > 0 && (
        <div className="text-xs text-[var(--otzar-text-muted)] border-t border-[var(--otzar-border-muted)] pt-3">
          <span className="font-semibold text-[var(--otzar-text)]">נושאים ותגיות חיפוש: </span>
          {book.tagsList.join(" · ")}
        </div>
      )}
    </>
  );
};
