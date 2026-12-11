import type { DbClient } from "./adapter.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox } from "./schema.ts";
import {
  extractVolumeNumberIndex,
  inferDominantCoverageUnit,
  normalizeCoverageRange,
  type CoverageUnit,
} from "../../shared/torah/volumeAndCoverage.ts";
import { parseTagsSafe } from "../../shared/torah/tags.ts";

export function resolvePreferredCoverageUnitForSet(db: DbClient, setName: string): CoverageUnit {
  const clean = String(setName || "").trim();
  if (!clean) return "any";
  const rows = db.all<{ coverage_range: string }>(
    "SELECT coverage_range FROM books WHERE LOWER(set_name) = LOWER(?) AND deleted_at IS NULL AND COALESCE(coverage_range, '') <> ''",
    clean
  );
  return inferDominantCoverageUnit(rows.map((r) => r.coverage_range));
}

export function runStartupMigrations(db: DbClient, dbExistedBeforeOpen: boolean, appVersion: string): void {
  // Automatic one-time and startup migration: normalize all existing coverage_range strings to ASCII hyphen and quotes
  try {
    const coverageMigrated = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'coverage_normalized_v1025'")?.value;
    if (!coverageMigrated) {
      const booksWithCoverage = db.all<{ barcode: string; set_name: string; sub_series: string; author: string; volume: string; coverage_range: string; publisher: string; pub_year: string; edition: string; category: string; tags: string; notes: string; sync_id: string }>(
        "SELECT barcode, set_name, sub_series, author, volume, coverage_range, publisher, pub_year, edition, category, tags, notes, sync_id FROM books WHERE coverage_range IS NOT NULL AND coverage_range <> '' AND deleted_at IS NULL"
      );
      const nowIso = new Date().toISOString();
      db.transaction(() => {
        for (const b of booksWithCoverage) {
          const cur = String(b.coverage_range || "").trim();
          if (!cur) continue;
          const sName = String(b.set_name || "").trim();
          const prefUnit = sName ? resolvePreferredCoverageUnitForSet(db, sName) : "any";
          const normalized = normalizeCoverageRange(cur, prefUnit);
          if (normalized && normalized !== cur) {
            const tagsArr = parseTagsSafe(b.tags);
            const norm = buildNormalizedBookSearch([
              String(b.barcode),
              String(b.set_name || ""),
              String(b.sub_series || ""),
              String(b.author || ""),
              String(b.volume || ""),
              normalized,
              String(b.publisher || ""),
              String(b.pub_year || ""),
              String(b.edition || ""),
              String(b.category || ""),
              tagsArr.join(" "),
              String(b.notes || ""),
            ]);
            db.run(
              "UPDATE books SET coverage_range = ?, normalized_search = ?, updated_at = ? WHERE barcode = ?",
              normalized,
              norm,
              nowIso,
              b.barcode
            );
            if (b.sync_id) {
              enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode: String(b.barcode) });
            }
          }
        }
        db.run("INSERT INTO settings (key, value) VALUES ('coverage_normalized_v1025', 'done') ON CONFLICT(key) DO UPDATE SET value = 'done'");
      });
    }
  } catch (err) {
    console.error("Failed running coverage_normalized_v1025 startup migration:", err);
  }


  // Automatic one-time migration: move volume index (חלק א'..ה') to set_global_number for consecutive single-book sub-series sets (e.g. Mikraot Gedolot)
  try {
    const singleSubMigrated = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'single_subseries_global_v1026'")?.value;
    if (!singleSubMigrated) {
      const allSetRows = db.all<{
        barcode: string;
        set_name: string;
        sub_series: string;
        author: string;
        volume: string;
        coverage_range: string;
        set_global_number: number | null;
        publisher: string;
        pub_year: string;
        edition: string;
        category: string;
        tags: string;
        notes: string;
        sync_id: string;
      }>(
        "SELECT barcode, set_name, sub_series, author, volume, coverage_range, set_global_number, publisher, pub_year, edition, category, tags, notes, sync_id FROM books WHERE set_name IS NOT NULL AND set_name <> '' AND deleted_at IS NULL"
      );
      const bySet = new Map<string, typeof allSetRows>();
      for (const row of allSetRows) {
        const key = String(row.set_name || "").trim().toLowerCase();
        if (!key) continue;
        const arr = bySet.get(key) || [];
        arr.push(row);
        bySet.set(key, arr);
      }
      const nowIso = new Date().toISOString();
      db.transaction(() => {
        for (const [, setList] of bySet.entries()) {
          const bySub = new Map<string, typeof allSetRows>();
          for (const b of setList) {
            const sub = String(b.sub_series || "").trim();
            if (!sub) continue;
            const arr = bySub.get(sub) || [];
            arr.push(b);
            bySub.set(sub, arr);
          }
          if (bySub.size < 2 || bySub.size !== setList.length) continue;
          const entries = Array.from(bySub.values()).map((l) => l[0]);
          const allSingleNoCov = entries.every(
            (b) => !String(b.coverage_range || "").trim() && (extractVolumeNumberIndex(b.volume, null) ?? 0) > 0
          );
          if (!allSingleNoCov) continue;
          const indices = entries.map((b) => extractVolumeNumberIndex(b.volume, null)!);
          if (new Set(indices).size !== entries.length) continue;
          const maxIdx = Math.max(...indices);
          if (maxIdx > entries.length + 3) continue;

          for (const b of entries) {
            const idx = extractVolumeNumberIndex(b.volume, null)!;
            const nextGlobal =
              b.set_global_number != null && Number(b.set_global_number) > 0
                ? Number(b.set_global_number)
                : idx;
            const tagsArr = parseTagsSafe(b.tags);
            const norm = buildNormalizedBookSearch([
              String(b.barcode),
              String(b.set_name || ""),
              String(b.sub_series || ""),
              String(b.author || ""),
              "",
              String(b.coverage_range || ""),
              String(b.publisher || ""),
              String(b.pub_year || ""),
              String(b.edition || ""),
              String(b.category || ""),
              tagsArr.join(" "),
              String(b.notes || ""),
            ]);
            db.run(
              "UPDATE books SET volume = '', set_global_number = ?, normalized_search = ?, updated_at = ? WHERE barcode = ?",
              nextGlobal,
              norm,
              nowIso,
              b.barcode
            );
            if (b.sync_id) {
              enqueueSyncOutbox(db, "book", String(b.sync_id), "upsert", { barcode: String(b.barcode) });
            }
          }
        }
        db.run("INSERT INTO settings (key, value) VALUES ('single_subseries_global_v1026', 'done') ON CONFLICT(key) DO UPDATE SET value = 'done'");
      });
    }
  } catch (err) {
    console.error("Failed running single_subseries_global_v1026 startup migration:", err);
  }
  try {
    const locUpdatedMigrated = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'location_updated_at_v1068'")?.value;
    if (!locUpdatedMigrated) {
      db.transaction(() => {
        db.run(
          "UPDATE books SET location_updated_at = COALESCE(NULLIF(created_at, ''), updated_at) WHERE (location_updated_at IS NULL OR TRIM(location_updated_at) = '') AND COALESCE(NULLIF(created_at, ''), updated_at) IS NOT NULL AND TRIM(COALESCE(NULLIF(created_at, ''), updated_at)) <> ''"
        );
        db.run("INSERT INTO settings (key, value) VALUES ('location_updated_at_v1068', 'done') ON CONFLICT(key) DO UPDATE SET value = 'done'");
      });
    }
  } catch (err) {
    console.error("Failed running location_updated_at_v1068 startup migration:", err);
  }
  if (!dbExistedBeforeOpen) {
    db.run(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('last_seen_app_version', ?)",
      appVersion
    );
  }
}
