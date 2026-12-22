export interface LegacyGroupableItem {
  id: string;
  legacy_shelf: string;
  set_name: string;
  title: string;
  volume?: string;
  set_global_number?: number | null;
  copies?: number;
  verify_status: "pending" | "verified_to_books" | "missing_on_shelf" | "skipped" | string;
  candidates?: { author?: string[]; publisher?: string[] } | null;
}

export interface LegacySetGroupEntry<T extends LegacyGroupableItem> {
  kind: "set";
  key: string;
  legacy_shelf: string;
  set_name: string;
  items: T[];
  pendingCount: number;
  verifiedCount: number;
  missingCount: number;
  skippedCount: number;
  withCandidatesCount: number;
  totalCopies: number;
}

export interface LegacySingleEntry<T extends LegacyGroupableItem> {
  kind: "single";
  key: string;
  item: T;
}

export type LegacyGroupedDisplayEntry<T extends LegacyGroupableItem> =
  | LegacySetGroupEntry<T>
  | LegacySingleEntry<T>;

export function buildLegacySetGroupKey(legacyShelf: string, setName: string): string {
  const shelf = String(legacyShelf || "").trim();
  const set = String(setName || "").trim();
  return `${shelf}|||${set}`;
}

/**
 * Groups items sharing the same `(legacy_shelf, set_name)` into a collapsible set card
 * when `set_name` is non-empty and there are at least 2 items in that shelf+set bucket.
 * Singletons remain standalone cards. Preserves order of first appearance.
 */
export function groupLegacyItemsBySet<T extends LegacyGroupableItem>(
  items: T[]
): LegacyGroupedDisplayEntry<T>[] {
  const buckets = new Map<string, T[]>();
  const order: Array<{ type: "bucket"; key: string } | { type: "single"; item: T }> = [];

  for (const item of items) {
    const cleanSet = String(item.set_name || "").trim();
    const cleanShelf = String(item.legacy_shelf || "").trim();
    if (!cleanSet) {
      order.push({ type: "single", item });
      continue;
    }
    const key = buildLegacySetGroupKey(cleanShelf, cleanSet);
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
      order.push({ type: "bucket", key });
    }
    arr.push(item);
  }

  const out: LegacyGroupedDisplayEntry<T>[] = [];
  for (const entry of order) {
    if (entry.type === "single") {
      out.push({ kind: "single", key: `single:${entry.item.id}`, item: entry.item });
      continue;
    }
    const groupItems = buckets.get(entry.key) || [];
    if (groupItems.length < 2) {
      for (const item of groupItems) {
        out.push({ kind: "single", key: `single:${item.id}`, item });
      }
      continue;
    }
    let pendingCount = 0;
    let verifiedCount = 0;
    let missingCount = 0;
    let skippedCount = 0;
    let withCandidatesCount = 0;
    let totalCopies = 0;
    for (const it of groupItems) {
      if (it.verify_status === "verified_to_books") verifiedCount++;
      else if (it.verify_status === "missing_on_shelf") missingCount++;
      else if (it.verify_status === "skipped") skippedCount++;
      else pendingCount++;
      if (it.candidates && ((it.candidates.author?.length || 0) > 0 || (it.candidates.publisher?.length || 0) > 0)) {
        withCandidatesCount++;
      }
      totalCopies += Math.max(1, Number(it.copies) || 1);
    }
    out.push({
      kind: "set",
      key: entry.key,
      legacy_shelf: String(groupItems[0].legacy_shelf || "").trim(),
      set_name: String(groupItems[0].set_name || "").trim(),
      items: groupItems,
      pendingCount,
      verifiedCount,
      missingCount,
      skippedCount,
      withCandidatesCount,
      totalCopies,
    });
  }
  return out;
}
