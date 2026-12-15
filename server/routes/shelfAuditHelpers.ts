import type { DbClient } from "../db/adapter.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox, newSyncId } from "../db/schema.ts";
import { resolveNextLocationUpdatedAt } from "../../shared/torah/measuredShelfStale.ts";

export interface AuditItemEntry {
  book_sync_id: string | null;
  barcode: string;
  temp_id?: string;
  title: string;
  volume?: string;
  publisher?: string;
  status_choice: "standing" | "lying_top" | "missing";
  seen_order?: number | null;
  added_from_mobile?: boolean;
  pending_catalog_creation?: boolean;
}

export interface CaliperAnchorEntry {
  book_sync_id: string | null;
  barcode: string;
  title: string;
  thickness_mm: number;
}

export interface MergedLiveShelfBook {
  sync_id: string | null;
  barcode: string;
  temp_id?: string;
  title: string;
  volume: string;
  publisher: string;
  author: string;
  set_name: string;
  set_global_number: number | null;
  set_global_end: number | null;
  format_size: string;
  thickness_mm: number | null;
  thickness_source: string;
  placement_orientation: "standing" | "lying_top" | string;
  status: string;
  added_from_mobile?: boolean;
  pending_catalog_creation?: boolean;
  pending_location_move?: boolean;
  previous_cabinet_code?: string | null;
  previous_shelf_number?: number | null;
}

export function safeParseJson<T>(raw: unknown, fallback: T): T {
  try {
    if (typeof raw !== "string" || !raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function resolveBookForAuditItem(
  db: DbClient,
  item: { book_sync_id?: string | null; barcode?: string | null }
): Record<string, any> | undefined {
  if (item.book_sync_id) {
    const bySync = db.get<Record<string, any>>(
      "SELECT * FROM books WHERE sync_id = ? AND deleted_at IS NULL",
      String(item.book_sync_id)
    );
    if (bySync) return bySync;
  }
  const cleanBarcode = String(item.barcode || "").trim();
  if (cleanBarcode) {
    return db.get<Record<string, any>>(
      "SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL",
      cleanBarcode
    );
  }
  return undefined;
}

/**
 * Queries SQLite books currently assigned to (cabinetId, shelfNumber) AND immediately merges
 * books added/moved from Mobile audit_items (including existing catalog books from other shelves
 * as well as uncataloged pending_catalog_creation entries) so CalibrationBooksTable displays them
 * right away before apply-diff is clicked.
 */
export function buildMergedLiveShelfBooks(
  db: DbClient,
  cabinetId: number | null,
  shelfNum: number,
  auditItems: ReadonlyArray<AuditItemEntry>
): MergedLiveShelfBook[] {
  const baseRows = cabinetId
    ? db.all<Record<string, any>>(
        `SELECT sync_id, barcode, title, volume, publisher, author, set_name, set_global_number, set_global_end,
                format_size, thickness_mm, thickness_source, placement_orientation, status
         FROM books
         WHERE cabinet_id = ? AND shelf_number = ? AND deleted_at IS NULL
         ORDER BY set_name ASC, COALESCE(set_global_number, 999999) ASC, COALESCE(set_global_end, 999999) ASC, title ASC, barcode ASC`,
        cabinetId,
        shelfNum
      )
    : [];

  const merged: MergedLiveShelfBook[] = baseRows.map((b) => ({
    sync_id: b.sync_id ? String(b.sync_id) : null,
    barcode: String(b.barcode || ""),
    title: String(b.title || ""),
    volume: String(b.volume || ""),
    publisher: String(b.publisher || ""),
    author: String(b.author || ""),
    set_name: String(b.set_name || ""),
    set_global_number: b.set_global_number != null ? Number(b.set_global_number) : null,
    set_global_end: b.set_global_end != null ? Number(b.set_global_end) : null,
    format_size: String(b.format_size || ""),
    thickness_mm: b.thickness_mm != null ? Number(b.thickness_mm) : null,
    thickness_source: String(b.thickness_source || ""),
    placement_orientation: String(b.placement_orientation || "standing"),
    status: String(b.status || "available"),
  }));

  const seenSyncIds = new Set(merged.map((m) => m.sync_id).filter(Boolean) as string[]);
  const seenBarcodes = new Set(merged.map((m) => m.barcode).filter(Boolean));
  const seenTempIds = new Set<string>();

  auditItems.forEach((item, idx) => {
    const itemSync = String(item.book_sync_id || "").trim();
    const itemBarcode = String(item.barcode || "").trim();
    const itemTempId = String(item.temp_id || "").trim();

    if (itemTempId && seenTempIds.has(itemTempId)) return;
    if (itemSync && seenSyncIds.has(itemSync)) {
      const existing = merged.find((m) => m.sync_id === itemSync);
      if (existing && item.added_from_mobile) existing.added_from_mobile = true;
      return;
    }
    if (itemBarcode && seenBarcodes.has(itemBarcode)) {
      const existing = merged.find((m) => m.barcode === itemBarcode);
      if (existing && item.added_from_mobile) existing.added_from_mobile = true;
      return;
    }

    const shouldMergeFromAudit =
      Boolean(item.added_from_mobile) ||
      Boolean(item.pending_catalog_creation) ||
      item.status_choice === "standing" ||
      item.status_choice === "lying_top";
    if (!shouldMergeFromAudit) return;

    const matchedBook = resolveBookForAuditItem(db, item);
    if (matchedBook) {
      const mSync = matchedBook.sync_id ? String(matchedBook.sync_id) : null;
      const mBarcode = String(matchedBook.barcode || "");
      if (mSync && seenSyncIds.has(mSync)) return;
      if (mBarcode && seenBarcodes.has(mBarcode)) return;
      if (mSync) seenSyncIds.add(mSync);
      if (mBarcode) seenBarcodes.add(mBarcode);

      let prevCabCode: string | null = null;
      if (matchedBook.cabinet_id != null) {
        prevCabCode =
          db.get<{ code: string }>(
            "SELECT code FROM cabinets WHERE id = ? AND deleted_at IS NULL",
            Number(matchedBook.cabinet_id)
          )?.code ?? null;
      }

      merged.push({
        sync_id: mSync,
        barcode: mBarcode,
        temp_id: itemTempId || undefined,
        title: String(matchedBook.title || item.title || ""),
        volume: String(matchedBook.volume || item.volume || ""),
        publisher: String(matchedBook.publisher || item.publisher || ""),
        author: String(matchedBook.author || ""),
        set_name: String(matchedBook.set_name || ""),
        set_global_number:
          matchedBook.set_global_number != null ? Number(matchedBook.set_global_number) : null,
        set_global_end:
          matchedBook.set_global_end != null ? Number(matchedBook.set_global_end) : null,
        format_size: String(matchedBook.format_size || ""),
        thickness_mm: matchedBook.thickness_mm != null ? Number(matchedBook.thickness_mm) : null,
        thickness_source: String(matchedBook.thickness_source || ""),
        placement_orientation:
          item.status_choice === "lying_top"
            ? "lying_top"
            : String(matchedBook.placement_orientation || "standing"),
        status: String(matchedBook.status || "available"),
        added_from_mobile: true,
        pending_location_move: true,
        previous_cabinet_code: prevCabCode,
        previous_shelf_number:
          matchedBook.shelf_number != null ? Number(matchedBook.shelf_number) : null,
      });
      return;
    }

    // Book does not exist yet in local SQLite (pending_catalog_creation or uncataloged)
    const fallbackTempId = itemTempId || `pending-${idx}`;
    seenTempIds.add(fallbackTempId);
    if (itemBarcode) seenBarcodes.add(itemBarcode);

    merged.push({
      sync_id: itemSync || null,
      barcode: itemBarcode,
      temp_id: fallbackTempId,
      title: String(item.title || itemBarcode || "ספר חדש מהמובייל"),
      volume: String(item.volume || ""),
      publisher: String(item.publisher || ""),
      author: "",
      set_name: "",
      set_global_number: null,
      set_global_end: null,
      format_size: "",
      thickness_mm: null,
      thickness_source: "",
      placement_orientation: item.status_choice === "lying_top" ? "lying_top" : "standing",
      status: "available",
      added_from_mobile: true,
      pending_catalog_creation: true,
    });
  });

  return merged;
}

export interface CreatedCatalogMapping {
  tempId?: string;
  prevBarcode?: string;
  barcode: string;
  syncId: string;
}

export function applyAuditItemsAndPendingCreationsTx(params: {
  db: DbClient;
  auditId: number;
  items: AuditItemEntry[];
  cabId: number | null;
  shelfNum: number;
  applyLocationMoves: boolean;
  applyLyingTopStates: boolean;
  appendMissingNote: boolean;
  now: string;
}): {
  movedCount: number;
  orientationUpdatedCount: number;
  createdCount: number;
  updatedItems: AuditItemEntry[];
  createdMappings: CreatedCatalogMapping[];
} {
  const {
    db,
    items,
    cabId,
    shelfNum,
    applyLocationMoves,
    applyLyingTopStates,
    appendMissingNote,
    now,
  } = params;
  const dateHe = now.slice(0, 10);

  let movedCount = 0;
  let orientationUpdatedCount = 0;
  let createdCount = 0;
  const createdMappings: CreatedCatalogMapping[] = [];

  const prefix = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'barcode_prefix'")?.value ?? "";
  let nextNum =
    Number.parseInt(
      db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'next_barcode'")?.value ?? "100001",
      10
    ) || 100001;
  let nextNumDirty = false;

  const updatedItems: AuditItemEntry[] = items.map((origItem) => {
    const item: AuditItemEntry = { ...origItem };
    let book = resolveBookForAuditItem(db, item);

    if (!book && (item.pending_catalog_creation || (item.added_from_mobile && item.status_choice !== "missing"))) {
      const explicitCode = String(item.barcode || "").trim();
      if (explicitCode) {
        book = db.get<Record<string, any>>(
          "SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL",
          explicitCode
        );
      }
      if (!book) {
        let code = explicitCode;
        if (!code) {
          while (db.get("SELECT barcode FROM books WHERE barcode = ?", prefix + String(nextNum))) {
            nextNum++;
          }
          code = prefix + String(nextNum);
          nextNum++;
          nextNumDirty = true;
        }
        const syncId = newSyncId();
        const title = String(item.title || code).trim();
        const volume = String(item.volume || "").trim();
        const publisher = String(item.publisher || "").trim();
        const orientation = item.status_choice === "lying_top" ? "lying_top" : "standing";
        const norm = buildNormalizedBookSearch([code, title, volume, publisher]);

        const newLocUpdatedAt = resolveNextLocationUpdatedAt({
          isNew: true,
          nextCabinetId: cabId,
          nextShelfNumber: cabId ? shelfNum : null,
          nowIso: now,
        });
        db.run(
          `INSERT INTO books (
             barcode, title, titles_json, set_name, sub_series, set_global_number, set_global_end,
             author, authors_json, volume, coverage_range, publisher, pub_year, edition,
             category, categories_json, tags, normalized_search, cabinet_id, shelf_number,
             notes, status, label_printed, created_at, format_size, thickness_mm,
             thickness_source, placement_orientation, pages_count, barcode_status, location_updated_at, sync_id, updated_at
           ) VALUES (?, ?, ?, '', '', NULL, NULL, '', '[]', ?, '', ?, '', '', '', '[]', '[]', ?, ?, ?, '', 'available', 0, ?, '', NULL, '', ?, NULL, 'assigned', ?, ?, ?)`,
          code,
          title,
          JSON.stringify([title]),
          volume,
          publisher,
          norm,
          cabId,
          cabId ? shelfNum : null,
          now,
          orientation,
          newLocUpdatedAt,
          syncId,
          now
        );
        enqueueSyncOutbox(db, "book", syncId, "upsert", { barcode: code });

        createdMappings.push({
          tempId: item.temp_id,
          prevBarcode: item.barcode,
          barcode: code,
          syncId,
        });
        item.book_sync_id = syncId;
        item.barcode = code;
        delete item.pending_catalog_creation;
        createdCount++;
        if (cabId) movedCount++;
        return item;
      }
    }

    if (!book) return item;

    // Ensure sync_id/barcode stay linked if matched via one field
    if (book.sync_id && !item.book_sync_id) item.book_sync_id = String(book.sync_id);
    if (book.barcode && !item.barcode) item.barcode = String(book.barcode);
    delete item.pending_catalog_creation;

    let nextCabId = book.cabinet_id != null ? Number(book.cabinet_id) : null;
    let nextShelf = book.shelf_number != null ? Number(book.shelf_number) : null;
    let nextOrientation =
      String(book.placement_orientation || "") === "lying_top" ? "lying_top" : "standing";
    let nextNotes = String(book.notes || "");
    let dirty = false;

    if (
      applyLocationMoves &&
      cabId &&
      (item.added_from_mobile || item.status_choice === "standing" || item.status_choice === "lying_top")
    ) {
      if (nextCabId !== cabId || nextShelf !== shelfNum) {
        nextCabId = cabId;
        nextShelf = shelfNum;
        nextOrientation = "standing";
        movedCount++;
        dirty = true;
      }
    }

    if (applyLyingTopStates && (item.status_choice === "lying_top" || item.status_choice === "standing")) {
      if (nextOrientation !== item.status_choice) {
        nextOrientation = item.status_choice;
        orientationUpdatedCount++;
        dirty = true;
      }
    }

    if (appendMissingNote && item.status_choice === "missing") {
      const marker = `[לא נמצא בבדיקת מדף ${dateHe}]`;
      if (!nextNotes.includes(marker)) {
        nextNotes = nextNotes ? `${nextNotes} · ${marker}` : marker;
        dirty = true;
      }
    }

    if (dirty) {
      const nextLocUpdatedAt = resolveNextLocationUpdatedAt({
        prevCabinetId: book.cabinet_id != null ? Number(book.cabinet_id) : null,
        prevShelfNumber: book.shelf_number != null ? Number(book.shelf_number) : null,
        prevLocationUpdatedAt: book.location_updated_at ? String(book.location_updated_at) : null,
        prevCreatedAt: book.created_at ? String(book.created_at) : null,
        prevUpdatedAt: book.updated_at ? String(book.updated_at) : null,
        nextCabinetId: nextCabId,
        nextShelfNumber: nextShelf,
        nowIso: now,
      });
      db.run(
        "UPDATE books SET cabinet_id = ?, shelf_number = ?, placement_orientation = ?, notes = ?, location_updated_at = ?, updated_at = ? WHERE barcode = ?",
        nextCabId,
        nextShelf,
        nextOrientation,
        nextNotes,
        nextLocUpdatedAt,
        now,
        book.barcode
      );
      if (book.sync_id) {
        enqueueSyncOutbox(db, "book", String(book.sync_id), "upsert", { barcode: book.barcode });
      }
    }
    return item;
  });

  if (nextNumDirty) {
    db.run(
      "INSERT INTO settings (key, value) VALUES ('next_barcode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      String(nextNum)
    );
  }

  return {
    movedCount,
    orientationUpdatedCount,
    createdCount,
    updatedItems,
    createdMappings,
  };
}
