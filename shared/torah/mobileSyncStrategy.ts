export type MobileSyncEntity = "cabinet" | "cabinet_shelf" | "borrower" | "book" | "loan";

export const SMALL_ENTITY_RECONCILE_INTERVAL_MS = 12 * 60 * 60 * 1000;

export interface SyncCursorState {
  cursors: Partial<Record<MobileSyncEntity, string>>;
  lastSyncAt: string | null;
  lastSmallReconcileAt?: string | null;
  hasCachedCabinets?: boolean;
  hasCachedCabinetShelves?: boolean;
  hasCachedBooks?: boolean;
  hasCachedBorrowers?: boolean;
  hasCachedLoans?: boolean;
}

export interface EntitySyncPlan {
  fullScan: boolean;
  cursor: string;
}

export function isSmallEntityReconcileDue(
  lastSmallReconcileAt: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!lastSmallReconcileAt) return true;
  const parsed = Date.parse(lastSmallReconcileAt);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed >= SMALL_ENTITY_RECONCILE_INTERVAL_MS;
}

function hasCachedEntries(entity: MobileSyncEntity, state: SyncCursorState): boolean {
  if (entity === "cabinet") return Boolean(state.hasCachedCabinets);
  if (entity === "cabinet_shelf") return Boolean(state.hasCachedCabinetShelves);
  if (entity === "book") return Boolean(state.hasCachedBooks);
  if (entity === "borrower") return Boolean(state.hasCachedBorrowers);
  return Boolean(state.hasCachedLoans);
}

export function resolveListenerCursor(
  entity: MobileSyncEntity,
  state: SyncCursorState
): string {
  const explicit = String(state.cursors?.[entity] || "").trim();
  if (explicit) return explicit;
  if (hasCachedEntries(entity, state) && state.lastSyncAt) {
    return String(state.lastSyncAt).trim();
  }
  return "";
}

/**
 * Computes whether an entity needs a full scan or pure Delta Sync (updated_at > cursor):
 * - Explicit fullReconcile: full scan for all entities.
 * - "book" / "borrower" / "loan": strict Delta Sync whenever a cursor exists (NEVER forced-reset every 12h,
 *   since Desktop syncs deletions via soft-delete deleted_at + updated_at).
 * - "cabinet" (small collection of dozens of docs): light 12h reconcile allowed cleanly without touching "books".
 */
export function resolveEntitySyncPlan(
  entity: MobileSyncEntity,
  state: SyncCursorState,
  options?: { fullReconcile?: boolean; nowMs?: number }
): EntitySyncPlan {
  if (options?.fullReconcile) {
    return { fullScan: true, cursor: "" };
  }

  const cursor = resolveListenerCursor(entity, state);
  if (!cursor) {
    return { fullScan: true, cursor: "" };
  }

  if ((entity === "cabinet" || entity === "cabinet_shelf") && isSmallEntityReconcileDue(state.lastSmallReconcileAt, options?.nowMs)) {
    return { fullScan: true, cursor: "" };
  }

  return { fullScan: false, cursor };
}

/**
 * Single-flight, idempotent hydration gate preventing startup races between
 * async IndexedDB loading and Firebase connect / delta pull / onSnapshot listeners.
 */
export function createSingleFlightHydrator<T>(
  loadFn: () => Promise<T | null>,
  applyFn: (data: T) => void
): {
  ensureHydrated: () => Promise<void>;
  markSuperseded: () => void;
  isHydrated: () => boolean;
} {
  let hydrated = false;
  let superseded = false;
  let inFlight: Promise<void> | null = null;

  const ensureHydrated = (): Promise<void> => {
    if (hydrated) return Promise.resolve();
    if (!inFlight) {
      inFlight = (async () => {
        try {
          const data = await loadFn();
          if (data !== null && !superseded) {
            applyFn(data);
          }
        } catch {
          // Non-fatal: empty cache remains safe fallback
        } finally {
          hydrated = true;
        }
      })();
    }
    return inFlight;
  };

  const markSuperseded = (): void => {
    superseded = true;
    hydrated = true;
    inFlight = Promise.resolve();
  };

  const isHydrated = (): boolean => hydrated;

  return { ensureHydrated, markSuperseded, isHydrated };
}
