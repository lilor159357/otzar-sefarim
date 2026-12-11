import type { BookRow, CabinetRow, MapEntrance, RoomDimensions, UnifiedShelfRow, VolumeNotationRule } from "../../types.ts";
import type { BookDisplayLayoutConfig } from "../../lib/torahUtils.ts";

export interface LocationModalProps {
  book: BookRow;
  cabinets: CabinetRow[];
  cabinetShelves?: UnifiedShelfRow[];
  books?: BookRow[];
  onRefreshCabinetShelves?: () => Promise<void>;
  entrance?: MapEntrance;
  roomDimensions?: RoomDimensions;
  volumeNotationRules?: VolumeNotationRule[];
  bookDisplayLayout?: BookDisplayLayoutConfig | null;
  isAdmin?: boolean;
  initialEditMode?: boolean;
  initialCloneMode?: boolean;
  onBookUpdated?: () => Promise<void>;
  onSelectBarcode?: (barcode: string, editMode?: boolean) => void;
  onClose: () => void;
}

export interface ProposedDiffItem {
  field: string;
  label: string;
  currentVal: string;
  proposedVal: string;
  proposedTitles?: string[];
  proposedAuthors?: string[];
  proposedCategories?: string[];
  selected: boolean;
}

export const SYNC_STORAGE_KEY = "otzar_edit_set_sync_fields_v1";

export const ALLOWED_SYNC_KEYS = [
  "sub_series", "coverage_range", "author", "category", "publisher",
  "edition", "pub_year", "format_size", "thickness_mm", "pages_count",
  "tags", "location", "status", "notes",
] as const;

export function sanitizeSyncFields(input: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!input || typeof input !== "object") return out;
  const src = input as Record<string, unknown>;
  for (const key of ALLOWED_SYNC_KEYS) {
    if (src[key] === true) out[key] = true;
    else if (src[key] === false) out[key] = false;
  }
  return out;
}
