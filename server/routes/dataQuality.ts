import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";

const IGNORED_DUPS_SETTING_KEY = "data_quality_ignored_dup_keys";

function readIgnoredDuplicateKeys(db: DbClient): string[] {
  const row = db.get<{ value: string }>(
    "SELECT value FROM settings WHERE key = ?",
    IGNORED_DUPS_SETTING_KEY
  );
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed.map((x) => String(x || "")).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function writeIgnoredDuplicateKeys(db: DbClient, keys: string[]): void {
  const unique = Array.from(new Set(keys.filter(Boolean)));
  db.run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    IGNORED_DUPS_SETTING_KEY,
    JSON.stringify(unique)
  );
}

export function buildDuplicateGroupKey(book: {
  title?: string | null;
  set_name?: string | null;
  sub_series?: string | null;
  volume?: string | null;
  set_global_number?: number | null;
  coverage_range?: string | null;
}): string {
  return [
    String(book.title || "").trim().toLowerCase(),
    String(book.set_name || "").trim().toLowerCase(),
    String(book.sub_series || "").trim().toLowerCase(),
    String(book.volume || "").trim().toLowerCase(),
    book.set_global_number != null && Number(book.set_global_number) > 0 ? String(Math.round(Number(book.set_global_number))) : "-1",
    String(book.coverage_range || "").trim().toLowerCase(),
  ].join("\u0001");
}

export function computeDataQualityReport(db: DbClient) {
  const ignoredSet = new Set(readIgnoredDuplicateKeys(db));

  const unassignedBooks = db.all<{
    barcode: string;
    title: string;
    set_name: string;
    sub_series: string;
    volume: string;
    created_at: string;
  }>(
    `SELECT barcode, title, set_name, sub_series, volume, created_at
       FROM books
      WHERE deleted_at IS NULL AND (cabinet_id IS NULL OR cabinet_id = 0)
      ORDER BY barcode ASC`
  );

  const activeBooks = db.all<{
    barcode: string;
    title: string;
    set_name: string;
    sub_series: string;
    volume: string;
    set_global_number: number | null;
    coverage_range: string;
    cabinet_id: number | null;
    cabinet_code: string | null;
    shelf_number: number | null;
    created_at: string;
    status: string;
  }>(
    `SELECT b.barcode, b.title, b.set_name, b.sub_series, b.volume,
            b.set_global_number, b.coverage_range, b.cabinet_id,
            c.code AS cabinet_code, b.shelf_number, b.created_at, b.status
       FROM books b
       LEFT JOIN cabinets c ON c.id = b.cabinet_id AND c.deleted_at IS NULL
      WHERE b.deleted_at IS NULL
      ORDER BY b.barcode ASC`
  );

  const byDupKey = new Map<string, typeof activeBooks>();
  const bySet = new Map<string, typeof activeBooks>();

  for (const b of activeBooks) {
    const dk = buildDuplicateGroupKey(b);
    let dl = byDupKey.get(dk);
    if (!dl) {
      dl = [];
      byDupKey.set(dk, dl);
    }
    dl.push(b);

    const sn = String(b.set_name || "").trim();
    if (sn) {
      let sl = bySet.get(sn);
      if (!sl) {
        sl = [];
        bySet.set(sn, sl);
      }
      sl.push(b);
    }
  }

  let ignoredDuplicateCount = 0;
  const duplicateGroups: Array<{
    groupKey: string;
    title: string;
    set_name: string;
    sub_series: string;
    volume: string;
    set_global_number: number | null;
    coverage_range: string;
    sameShelf: boolean;
    copies: Array<{
      barcode: string;
      cabinet_code: string | null;
      shelf_number: number | null;
      created_at: string;
      status: string;
    }>;
  }> = [];

  for (const [groupKey, list] of byDupKey.entries()) {
    if (list.length <= 1) continue;
    if (ignoredSet.has(groupKey)) {
      ignoredDuplicateCount++;
      continue;
    }
    const locSeen = new Set<string>();
    let sameShelf = false;
    for (const item of list) {
      if (item.cabinet_id != null && item.shelf_number != null) {
        const lk = `${item.cabinet_id}:${item.shelf_number}`;
        if (locSeen.has(lk)) sameShelf = true;
        locSeen.add(lk);
      }
    }
    const first = list[0];
    duplicateGroups.push({
      groupKey,
      title: first.title,
      set_name: first.set_name,
      sub_series: first.sub_series,
      volume: first.volume,
      set_global_number: first.set_global_number,
      coverage_range: first.coverage_range,
      sameShelf,
      copies: list.map((c) => ({
        barcode: c.barcode,
        cabinet_code: c.cabinet_code,
        shelf_number: c.shelf_number,
        created_at: c.created_at,
        status: c.status,
      })),
    });
  }

  duplicateGroups.sort((a, b) => {
    if (a.sameShelf !== b.sameShelf) return a.sameShelf ? -1 : 1;
    if (b.copies.length !== a.copies.length) return b.copies.length - a.copies.length;
    return a.title.localeCompare(b.title, "he");
  });

  const partialGlobalNumberSets: Array<{
    setName: string;
    total: number;
    withGlobalNumber: number;
    missingGlobalNumber: number;
    sampleMissingBarcodes: string[];
  }> = [];

  for (const [setName, list] of bySet.entries()) {
    const withGn = list.filter((b) => b.set_global_number != null && Number(b.set_global_number) > 0);
    const missing = list.filter((b) => b.set_global_number == null || Number(b.set_global_number) <= 0);
    if (withGn.length > 0 && missing.length > 0) {
      partialGlobalNumberSets.push({
        setName,
        total: list.length,
        withGlobalNumber: withGn.length,
        missingGlobalNumber: missing.length,
        sampleMissingBarcodes: missing.slice(0, 6).map((b) => b.barcode),
      });
    }
  }
  partialGlobalNumberSets.sort((a, b) => b.missingGlobalNumber - a.missingGlobalNumber);

  return {
    unassignedBooks,
    duplicateGroups,
    ignoredDuplicateCount,
    partialGlobalNumberSets,
  };
}

export function registerDataQualityRoutes(app: Express, db: DbClient): void {
  app.get("/api/maintenance/data-quality", requireAdmin, (_req, res) => {
    res.json(computeDataQualityReport(db));
  });

  app.post("/api/maintenance/data-quality/ignore-duplicate", requireAdmin, (req, res) => {
    const groupKey = String(req.body?.groupKey || "").trim();
    if (!groupKey) return res.status(400).json({ error: "מזהה קבוצה חסר" });
    const existing = readIgnoredDuplicateKeys(db);
    if (!existing.includes(groupKey)) {
      writeIgnoredDuplicateKeys(db, [...existing, groupKey]);
    }
    res.json({ ok: true, ignoredCount: existing.includes(groupKey) ? existing.length : existing.length + 1 });
  });

  app.post("/api/maintenance/data-quality/restore-ignored", requireAdmin, (_req, res) => {
    writeIgnoredDuplicateKeys(db, []);
    res.json({ ok: true });
  });
}
