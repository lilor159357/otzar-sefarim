export type AuditStatusChoice = "standing" | "lying_top" | "missing";

export type Step2VerificationStatus = "unverified" | AuditStatusChoice;

export interface AuditOrderItemBase {
  book_sync_id: string | null;
  barcode: string;
  verification_status: Step2VerificationStatus;
  seen_order: number | null;
}

export interface AuditRelayItemInput {
  book_sync_id?: string | null;
  barcode?: string | null;
  status_choice?: AuditStatusChoice | string;
  seen_order?: number | null;
  added_from_mobile?: boolean;
}

export function isBorrowedBookStatus(status: string | null | undefined): boolean {
  const s = String(status || "").trim().toLowerCase();
  return s === "loaned" || s === "borrowed";
}

export function isPresentAuditStatus(
  status: Step2VerificationStatus | string | null | undefined
): status is "standing" | "lying_top" {
  return status === "standing" || status === "lying_top";
}

export function normalizeSeenOrder(
  rawOrder: unknown,
  status?: Step2VerificationStatus | AuditStatusChoice | string | null
): number | null {
  if (status === "missing" || status === "unverified") {
    return null;
  }
  const n = Number(rawOrder);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

export function getNextSeenOrder(
  items: ReadonlyArray<{ seen_order?: number | null; verification_status?: Step2VerificationStatus }>
): number {
  let maxOrder = 0;
  for (const item of items) {
    if (item.verification_status === "missing" || item.verification_status === "unverified") continue;
    const n = Number(item.seen_order);
    if (Number.isFinite(n) && n > maxOrder) {
      maxOrder = Math.round(n);
    }
  }
  return maxOrder + 1;
}

export function matchesAuditBookIdentity(
  item: { book_sync_id: string | null; barcode: string },
  target: { book_sync_id: string | null; barcode: string }
): boolean {
  if (target.book_sync_id && item.book_sync_id) {
    return item.book_sync_id === target.book_sync_id;
  }
  const b1 = String(item.barcode || "").trim();
  const b2 = String(target.barcode || "").trim();
  if (b1 && b2) {
    return b1 === b2;
  }
  return item.book_sync_id === target.book_sync_id && item.barcode === target.barcode;
}

/**
 * Updates a single item's Step 2 verification status while enforcing:
 * - Physical presence ("standing" | "lying_top") gets next incremental seen_order if unset (or keeps existing one).
 * - "missing" or "unverified" ALWAYS clears seen_order to null.
 */
export function applyItemVerificationChange<T extends AuditOrderItemBase>(
  items: ReadonlyArray<T>,
  target: { book_sync_id: string | null; barcode: string },
  nextStatus: Step2VerificationStatus
): T[] {
  const nextOrder = getNextSeenOrder(items);
  return items.map((item) => {
    if (!matchesAuditBookIdentity(item, target)) return item;
    if (isPresentAuditStatus(nextStatus)) {
      const existingOrder =
        typeof item.seen_order === "number" && Number.isFinite(item.seen_order) && item.seen_order > 0
          ? Math.round(item.seen_order)
          : null;
      return {
        ...item,
        verification_status: nextStatus,
        seen_order: existingOrder ?? nextOrder,
      };
    }
    return {
      ...item,
      verification_status: nextStatus,
      seen_order: null,
    };
  });
}

/**
 * Bulk-marks all currently "unverified" items as either "standing" (assigning sequential seen_order)
 * or "missing" (leaving seen_order as null). Already-checked items are untouched.
 */
export function markAllUnverifiedItems<T extends AuditOrderItemBase>(
  items: ReadonlyArray<T>,
  targetStatus: "standing" | "missing"
): T[] {
  let cursor = getNextSeenOrder(items);
  return items.map((item) => {
    if (item.verification_status !== "unverified") return item;
    if (targetStatus === "standing") {
      const assigned = cursor++;
      return {
        ...item,
        verification_status: "standing",
        seen_order: assigned,
      };
    }
    return {
      ...item,
      verification_status: "missing",
      seen_order: null,
    };
  });
}

/**
 * Appends or upgrades an added/scanned book to "standing" with a valid seen_order.
 */
export function appendPresentBookToAudit<
  T extends AuditOrderItemBase & { added_from_mobile?: boolean },
>(
  items: ReadonlyArray<T>,
  newItemFactory: () => Omit<T, "verification_status" | "seen_order" | "added_from_mobile">
): T[] {
  const candidate = newItemFactory();
  const existing = items.find((x) =>
    matchesAuditBookIdentity(x, { book_sync_id: candidate.book_sync_id, barcode: candidate.barcode })
  );
  if (existing) {
    return applyItemVerificationChange(
      items,
      { book_sync_id: existing.book_sync_id, barcode: existing.barcode },
      "standing"
    );
  }
  const nextOrder = getNextSeenOrder(items);
  return [
    ...items,
    {
      ...candidate,
      verification_status: "standing",
      seen_order: nextOrder,
      added_from_mobile: true,
    } as T,
  ];
}

export function serializeStep2ItemsForRelay<
  T extends {
    book_sync_id: string | null;
    barcode: string;
    title: string;
    volume?: string;
    publisher?: string;
    verification_status: Step2VerificationStatus;
    seen_order: number | null;
    added_from_mobile?: boolean;
  },
>(items: ReadonlyArray<T>): Array<{
  book_sync_id: string | null;
  barcode: string;
  title: string;
  volume?: string;
  publisher?: string;
  status_choice: AuditStatusChoice;
  seen_order: number | null;
  added_from_mobile?: boolean;
}> {
  return items.map((item) => {
    const statusChoice: AuditStatusChoice =
      item.verification_status === "unverified" ? "missing" : item.verification_status;
    return {
      book_sync_id: item.book_sync_id,
      barcode: item.barcode,
      title: item.title,
      volume: item.volume || undefined,
      publisher: item.publisher || undefined,
      status_choice: statusChoice,
      seen_order: isPresentAuditStatus(statusChoice) ? normalizeSeenOrder(item.seen_order, statusChoice) : null,
      added_from_mobile: item.added_from_mobile || undefined,
    };
  });
}

export function resolveBookAuditMetadata(
  book: { sync_id?: string | null; barcode?: string | null },
  auditItems: ReadonlyArray<AuditRelayItemInput>
): { auditStatusChoice: AuditStatusChoice | null; seenOrder: number | null } {
  const syncId = String(book.sync_id || "").trim();
  const barcode = String(book.barcode || "").trim();
  let matched: AuditRelayItemInput | undefined;
  if (syncId) {
    matched = auditItems.find((it) => String(it.book_sync_id || "").trim() === syncId);
  }
  if (!matched && barcode) {
    matched = auditItems.find((it) => String(it.barcode || "").trim() === barcode);
  }
  if (!matched) {
    return { auditStatusChoice: null, seenOrder: null };
  }
  const choice =
    matched.status_choice === "standing" ||
    matched.status_choice === "lying_top" ||
    matched.status_choice === "missing"
      ? matched.status_choice
      : null;
  return {
    auditStatusChoice: choice,
    seenOrder: normalizeSeenOrder(matched.seen_order, choice),
  };
}

export function hasAnySeenOrderData(auditItems: ReadonlyArray<AuditRelayItemInput>): boolean {
  return auditItems.some((it) => normalizeSeenOrder(it.seen_order, it.status_choice ?? null) !== null);
}

/**
 * Desktop calibration sorting by Mobile seen_order:
 * 1) Physically present books with valid seen_order ascending (1, 2, 3...)
 * 2) Unchecked/other non-missing books in catalog order
 * 3) Books marked "missing" ("לא כאן") ALWAYS placed at the end after physically found books.
 */
export function sortCalibrationRowsBySeenOrder<
  T extends { seenOrder?: number | null; auditStatusChoice?: AuditStatusChoice | null },
>(rows: ReadonlyArray<T>): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const aMissing = a.row.auditStatusChoice === "missing";
      const bMissing = b.row.auditStatusChoice === "missing";
      if (aMissing !== bMissing) return aMissing ? 1 : -1;

      const aOrder = !aMissing ? normalizeSeenOrder(a.row.seenOrder, a.row.auditStatusChoice ?? null) : null;
      const bOrder = !bMissing ? normalizeSeenOrder(b.row.seenOrder, b.row.auditStatusChoice ?? null) : null;

      if (aOrder !== null && bOrder !== null) {
        if (aOrder !== bOrder) return aOrder - bOrder;
        return a.index - b.index;
      }
      if (aOrder !== null) return -1;
      if (bOrder !== null) return 1;
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}
