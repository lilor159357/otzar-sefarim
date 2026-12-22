export type ExpectedShelfCountState = "match" | "short" | "over";

export interface ExpectedShelfCountBookInput {
  cabinet_id?: number | null;
  shelf_number?: number | null;
  status?: string | null;
  deleted_at?: string | null;
}

export interface ExpectedShelfCountQueueInput {
  approval_status?: string | null;
  deleted_at?: string | null;
  default_cabinet_id?: number | null;
  default_shelf_number?: number | null;
  source_book_barcode?: string | null;
  legacy_item_id?: string | null;
  is_shelf_set?: number | boolean | null;
  extracted?: Record<string, any> | null;
}

export interface ExpectedShelfCountStatus {
  cabinetId: number;
  shelfNumber: number;
  expected: number;
  countedAt: string | null;
  inBooks: number;
  loanedCount: number;
  pendingAi: number;
  total: number;
  diff: number;
  state: ExpectedShelfCountState;
  label: string;
  loanedNote: string;
}

export function normalizeExpectedBookCount(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.max(0, Math.min(500, Math.round(n)));
}

function isQueueItemExistingBookUpdate(
  item: ExpectedShelfCountQueueInput,
  verifiedLegacyIdsInBooks?: Set<string>
): boolean {
  if (typeof item.source_book_barcode === "string" && item.source_book_barcode.trim().length > 0) {
    return true;
  }
  const legId = typeof item.legacy_item_id === "string" ? item.legacy_item_id.trim() : "";
  if (legId && verifiedLegacyIdsInBooks && verifiedLegacyIdsInBooks.has(legId)) {
    return true;
  }
  const ext = item.extracted;
  if (ext && typeof ext === "object") {
    if (ext.action === "update" || ext._is_existing_book_update === true) {
      return true;
    }
    if (typeof ext.existing_barcode === "string" && ext.existing_barcode.trim().length > 0) {
      return true;
    }
  }
  return false;
}

export function countPendingAiBooksForShelf(params: {
  cabinetId: number;
  shelfNumber: number;
  pendingQueueItems?: ExpectedShelfCountQueueInput[];
  verifiedLegacyIdsInBooks?: Set<string>;
}): number {
  const { cabinetId, shelfNumber, pendingQueueItems = [], verifiedLegacyIdsInBooks } = params;
  let pendingAi = 0;

  for (const item of pendingQueueItems) {
    if (item.deleted_at) continue;
    if (item.approval_status && item.approval_status !== "pending") continue;

    const ext = item.extracted && typeof item.extracted === "object" ? item.extracted : null;
    const itemCabId =
      ext && ext.cabinet_id != null && Number.isFinite(Number(ext.cabinet_id))
        ? Number(ext.cabinet_id)
        : item.default_cabinet_id != null && Number.isFinite(Number(item.default_cabinet_id))
        ? Number(item.default_cabinet_id)
        : null;
    const itemShelfNum =
      ext && ext.shelf_number != null && Number.isFinite(Number(ext.shelf_number))
        ? Number(ext.shelf_number)
        : item.default_shelf_number != null && Number.isFinite(Number(item.default_shelf_number))
        ? Number(item.default_shelf_number)
        : null;

    if (itemCabId !== cabinetId || itemShelfNum !== shelfNumber) continue;
    if (isQueueItemExistingBookUpdate(item, verifiedLegacyIdsInBooks)) continue;

    const isSet = Boolean(item.is_shelf_set) || Boolean(ext && Array.isArray(ext.volumes) && ext.volumes.length > 0);
    if (isSet && ext && Array.isArray(ext.volumes) && ext.volumes.length > 0) {
      for (const vol of ext.volumes) {
        if (!vol || typeof vol !== "object") continue;
        if (typeof vol.existing_barcode === "string" && vol.existing_barcode.trim().length > 0) {
          continue;
        }
        const vLegId = typeof vol.legacy_id === "string" ? vol.legacy_id.trim() : "";
        if (vLegId && verifiedLegacyIdsInBooks && verifiedLegacyIdsInBooks.has(vLegId)) {
          continue;
        }
        const copiesRaw = Number(vol.detected_copies ?? vol.copies ?? 1);
        pendingAi += Number.isFinite(copiesRaw) && copiesRaw > 0 ? Math.min(50, Math.round(copiesRaw)) : 1;
      }
      continue;
    }

    const copiesRaw = Number(ext?.copies ?? ext?.copies_count ?? 1);
    pendingAi += Number.isFinite(copiesRaw) && copiesRaw > 0 ? Math.min(50, Math.round(copiesRaw)) : 1;
  }

  return pendingAi;
}

export function computeExpectedShelfCountStatus(params: {
  expectedCount: number | null | undefined;
  countedAt?: string | null;
  cabinetId: number;
  shelfNumber: number;
  books: ExpectedShelfCountBookInput[];
  pendingQueueItems?: ExpectedShelfCountQueueInput[];
  verifiedLegacyIdsInBooks?: Set<string>;
}): ExpectedShelfCountStatus | null {
  const expected = normalizeExpectedBookCount(params.expectedCount);
  if (expected === null) return null;

  let inBooks = 0;
  let loanedCount = 0;
  for (const b of params.books) {
    if (b.deleted_at) continue;
    if (Number(b.cabinet_id) !== params.cabinetId) continue;
    if (Number(b.shelf_number) !== params.shelfNumber) continue;
    inBooks++;
    if (b.status === "borrowed" || b.status === "loaned") {
      loanedCount++;
    }
  }

  const pendingAi = countPendingAiBooksForShelf({
    cabinetId: params.cabinetId,
    shelfNumber: params.shelfNumber,
    pendingQueueItems: params.pendingQueueItems,
    verifiedLegacyIdsInBooks: params.verifiedLegacyIdsInBooks,
  });

  const total = inBooks + pendingAi;
  const diff = total - expected;
  const state: ExpectedShelfCountState = diff === 0 ? "match" : diff < 0 ? "short" : "over";
  const label =
    state === "match"
      ? `${total} / ${expected} ✓`
      : state === "short"
      ? `${total} / ${expected} · חסרים ${Math.abs(diff)}`
      : `${total} / ${expected} · עודף ${diff}`;
  const loanedNote = loanedCount > 0 ? `(מתוכם ${loanedCount} מושאלים)` : "";

  return {
    cabinetId: params.cabinetId,
    shelfNumber: params.shelfNumber,
    expected,
    countedAt: params.countedAt ? String(params.countedAt) : null,
    inBooks,
    loanedCount,
    pendingAi,
    total,
    diff,
    state,
    label,
    loanedNote,
  };
}