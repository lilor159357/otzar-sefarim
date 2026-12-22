import fs from "fs";
import path from "path";
import type { DbClient } from "../db/adapter.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox, newSyncId } from "../db/schema.ts";
import { resolvePreferredCoverageUnitForSet } from "../db/startupMigrations.ts";
import { parseTagsSafe } from "../../shared/torah/tags.ts";
import { resolveNextLocationUpdatedAt } from "../../shared/torah/measuredShelfStale.ts";
import {
  joinAuthorsDisplay,
  normalizeCategoriesList,
  normalizeCoverageRange,
  normalizeTitlesList,
  resolveBookAuthors,
  serializeAuthorsJson,
  serializeCategoriesJson,
  serializeTitlesJson,
} from "../../shared/torah/volumeAndCoverage.ts";

export type LegacyVerifyStatus = "pending" | "verified_to_books" | "missing_on_shelf" | "skipped";
export type LegacyVerifyAction = "verify" | "missing" | "skip" | "pending" | "update_fields";

export interface LegacyCandidates {
  author?: string[];
  publisher?: string[];
}

export interface LegacyImportItemRow {
  id: string;
  sheet_id: string;
  sheet_label: string;
  source_ref: string;
  legacy_shelf: string;
  raw_text: string;
  title: string;
  set_name: string;
  sub_series: string;
  volume: string;
  set_global_number: number | null;
  set_global_end: number | null;
  coverage_range: string;
  author: string;
  publisher: string;
  pub_year: string;
  category: string;
  notes: string;
  correction_note: string;
  copies: number;
  enrich_status: string;
  enrich_note: string;
  enrich_source: string;
  enrich_url: string;
  tags: string; // JSON array string
  candidates_json: string; // JSON object string
  verify_status: LegacyVerifyStatus;
  verified_copies: number;
  verified_barcodes_json: string;
  verified_at: string | null;
  cabinet_id: number | null;
  cabinet_code: string;
  shelf_number: number | null;
  human_override_json: string;
  updated_at: string;
}

export interface LegacyImportItemDto {
  id: string;
  sheet_id: string;
  sheet_label: string;
  source_ref: string;
  legacy_shelf: string;
  raw_text: string;
  title: string;
  set_name: string;
  sub_series: string;
  volume: string;
  set_global_number: number | null;
  set_global_end: number | null;
  coverage_range: string;
  author: string;
  publisher: string;
  pub_year: string;
  category: string;
  notes: string;
  correction_note: string;
  copies: number;
  enrich_status: string;
  enrich_note: string;
  enrich_source: string;
  enrich_url: string;
  tags: string[];
  candidates: LegacyCandidates | null;
  verify_status: LegacyVerifyStatus;
  verified_copies: number;
  verified_barcodes: string[];
  verified_at: string | null;
  cabinet_id: number | null;
  cabinet_code: string;
  shelf_number: number | null;
  human_override: Record<string, string>;
  updated_at: string;
}

export interface LegacyVerifyRequestPayload {
  request_id: string;
  item_id: string;
  action: LegacyVerifyAction;
  copies?: number;
  cabinet_id?: number | null;
  cabinet_sync_id?: string | null;
  cabinet_code?: string | null;
  shelf_number?: number | null;
  author?: string;
  publisher?: string;
  pub_year?: string;
  title?: string;
  notes_append?: string;
  apply_to_set?: boolean;
  created_at?: string;
  device_id?: string;
}

export interface LegacyImportStats {
  total: number;
  pending: number;
  verified_to_books: number;
  missing_on_shelf: number;
  skipped: number;
  with_candidates: number;
  verified_books_created: number;
}

export interface LegacyShelfSummary {
  legacy_shelf: string;
  sheet_label: string;
  total: number;
  pending: number;
  verified_to_books: number;
  missing_on_shelf: number;
  skipped: number;
}

export interface MergeLegacyResult {
  inserted: number;
  updated: number;
  skipped_verified_or_locked: number;
  preserved_override_fields: number;
  changedIds: string[];
  total: number;
}

export interface ProcessLegacyVerifyResult {
  ok: boolean;
  duplicate: boolean;
  request_id: string;
  item: LegacyImportItemDto | null;
  updatedItems: LegacyImportItemDto[];
  createdBarcodes: string[];
  error?: string;
}

const BIBLIOGRAPHIC_UPDATE_KEYS = [
  "sheet_id",
  "sheet_label",
  "source_ref",
  "legacy_shelf",
  "raw_text",
  "title",
  "set_name",
  "sub_series",
  "volume",
  "set_global_number",
  "set_global_end",
  "coverage_range",
  "author",
  "publisher",
  "pub_year",
  "category",
  "notes",
  "correction_note",
  "copies",
  "enrich_status",
  "enrich_note",
  "enrich_source",
  "enrich_url",
  "tags",
  "candidates_json",
] as const;

export function ensureLegacyImportSchema(db: DbClient): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS legacy_import_items (
      id TEXT PRIMARY KEY,
      sheet_id TEXT NOT NULL DEFAULT '',
      sheet_label TEXT NOT NULL DEFAULT '',
      source_ref TEXT NOT NULL DEFAULT '',
      legacy_shelf TEXT NOT NULL DEFAULT '',
      raw_text TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      set_name TEXT NOT NULL DEFAULT '',
      sub_series TEXT NOT NULL DEFAULT '',
      volume TEXT NOT NULL DEFAULT '',
      set_global_number INTEGER,
      set_global_end INTEGER,
      coverage_range TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '',
      publisher TEXT NOT NULL DEFAULT '',
      pub_year TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      correction_note TEXT NOT NULL DEFAULT '',
      copies INTEGER NOT NULL DEFAULT 1,
      enrich_status TEXT NOT NULL DEFAULT 'pending',
      enrich_note TEXT NOT NULL DEFAULT '',
      enrich_source TEXT NOT NULL DEFAULT '',
      enrich_url TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      candidates_json TEXT NOT NULL DEFAULT '{}',
      verify_status TEXT NOT NULL DEFAULT 'pending',
      verified_copies INTEGER NOT NULL DEFAULT 0,
      verified_barcodes_json TEXT NOT NULL DEFAULT '[]',
      verified_at TEXT,
      cabinet_id INTEGER,
      cabinet_code TEXT NOT NULL DEFAULT '',
      shelf_number INTEGER,
      human_override_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_legacy_items_shelf ON legacy_import_items(legacy_shelf, verify_status);
    CREATE INDEX IF NOT EXISTS idx_legacy_items_status ON legacy_import_items(verify_status, updated_at);
    CREATE INDEX IF NOT EXISTS idx_legacy_items_set ON legacy_import_items(set_name);

    CREATE TABLE IF NOT EXISTS processed_verify_request_ids (
      request_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT '',
      result_json TEXT NOT NULL DEFAULT '{}',
      processed_at TEXT NOT NULL DEFAULT ''
    );
  `);
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function normalizeLegacyCandidates(input: unknown): LegacyCandidates | null {
  if (!input || typeof input !== "object") return null;
  const obj = input as Record<string, unknown>;
  const cleanArr = (val: unknown): string[] | undefined => {
    if (!Array.isArray(val)) return undefined;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of val) {
      const s = String(item || "").trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
      if (out.length >= 4) break;
    }
    return out.length > 0 ? out : undefined;
  };
  const author = cleanArr(obj.author);
  const publisher = cleanArr(obj.publisher);
  if (!author && !publisher) return null;
  const res: LegacyCandidates = {};
  if (author) res.author = author;
  if (publisher) res.publisher = publisher;
  return res;
}

export function rowToLegacyDto(row: LegacyImportItemRow): LegacyImportItemDto {
  const tagsRaw = safeJsonParse<unknown>(row.tags, []);
  const tags = Array.isArray(tagsRaw) ? tagsRaw.map((t) => String(t || "").trim()).filter(Boolean) : [];
  const candRaw = safeJsonParse<unknown>(row.candidates_json, null);
  const candidates = normalizeLegacyCandidates(candRaw);
  const bcRaw = safeJsonParse<unknown>(row.verified_barcodes_json, []);
  const verified_barcodes = Array.isArray(bcRaw) ? bcRaw.map((b) => String(b || "").trim()).filter(Boolean) : [];
  const ovRaw = safeJsonParse<Record<string, unknown>>(row.human_override_json, {});
  const human_override: Record<string, string> = {};
  if (ovRaw && typeof ovRaw === "object") {
    for (const [k, v] of Object.entries(ovRaw)) {
      if (v != null && String(v).trim() !== "") human_override[k] = String(v);
    }
  }
  const vs: LegacyVerifyStatus =
    row.verify_status === "verified_to_books" ||
    row.verify_status === "missing_on_shelf" ||
    row.verify_status === "skipped"
      ? row.verify_status
      : "pending";
  return {
    id: String(row.id),
    sheet_id: String(row.sheet_id || ""),
    sheet_label: String(row.sheet_label || ""),
    source_ref: String(row.source_ref || ""),
    legacy_shelf: String(row.legacy_shelf || ""),
    raw_text: String(row.raw_text || ""),
    title: String(row.title || ""),
    set_name: String(row.set_name || ""),
    sub_series: String(row.sub_series || ""),
    volume: String(row.volume || ""),
    set_global_number: row.set_global_number != null ? Number(row.set_global_number) : null,
    set_global_end: row.set_global_end != null ? Number(row.set_global_end) : null,
    coverage_range: String(row.coverage_range || ""),
    author: String(row.author || ""),
    publisher: String(row.publisher || ""),
    pub_year: String(row.pub_year || ""),
    category: String(row.category || ""),
    notes: String(row.notes || ""),
    correction_note: String(row.correction_note || ""),
    copies: Math.max(1, Number(row.copies) || 1),
    enrich_status: String(row.enrich_status || "pending"),
    enrich_note: String(row.enrich_note || ""),
    enrich_source: String(row.enrich_source || ""),
    enrich_url: String(row.enrich_url || ""),
    tags,
    candidates,
    verify_status: vs,
    verified_copies: Math.max(0, Number(row.verified_copies) || 0),
    verified_barcodes,
    verified_at: row.verified_at || null,
    cabinet_id: row.cabinet_id != null ? Number(row.cabinet_id) : null,
    cabinet_code: String(row.cabinet_code || ""),
    shelf_number: row.shelf_number != null ? Number(row.shelf_number) : null,
    human_override,
    updated_at: String(row.updated_at || ""),
  };
}

export function serializeLegacyItemForFirestore(dto: LegacyImportItemDto): Record<string, unknown> {
  return {
    id: dto.id,
    sheet_id: dto.sheet_id,
    sheet_label: dto.sheet_label,
    source_ref: dto.source_ref,
    legacy_shelf: dto.legacy_shelf,
    raw_text: dto.raw_text,
    title: dto.title,
    set_name: dto.set_name,
    sub_series: dto.sub_series,
    volume: dto.volume,
    set_global_number: dto.set_global_number,
    set_global_end: dto.set_global_end,
    coverage_range: dto.coverage_range,
    author: dto.author,
    publisher: dto.publisher,
    pub_year: dto.pub_year,
    category: dto.category,
    notes: dto.notes,
    correction_note: dto.correction_note,
    copies: dto.copies,
    enrich_status: dto.enrich_status,
    enrich_note: dto.enrich_note,
    enrich_source: dto.enrich_source,
    enrich_url: dto.enrich_url,
    tags: dto.tags,
    candidates: dto.candidates || null,
    verify_status: dto.verify_status,
    verified_copies: dto.verified_copies,
    verified_barcodes: dto.verified_barcodes,
    verified_at: dto.verified_at,
    cabinet_id: dto.cabinet_id,
    cabinet_code: dto.cabinet_code,
    shelf_number: dto.shelf_number,
    human_override: dto.human_override,
    updated_at: dto.updated_at,
  };
}

/**
 * Safely parses `window.__LEGACY_IMPORT_DATA__ = {...};` OR raw JSON (`{ rows: [...] }` / `[...]`) without eval/vm.
 */
export function parseDataJsRows(rawContent: string): Array<Record<string, unknown>> {
  const trimmed = String(rawContent || "").replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    throw new Error("הקובץ ריק — לא נמצאו רשומות");
  }
  let jsonStr = trimmed;
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) {
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) {
      throw new Error("פורמט data.js / JSON לא תקין (חסר סימן '=' או JSON תקני)");
    }
    jsonStr = trimmed.slice(eqIdx + 1).trim();
    while (jsonStr.endsWith(";")) {
      jsonStr = jsonStr.slice(0, -1).trim();
    }
  }
  const parsed = JSON.parse(jsonStr);
  const rows = Array.isArray(parsed) ? parsed : parsed?.rows;
  if (!Array.isArray(rows)) {
    throw new Error("פורמט data.js / JSON לא תקין (לא נמצא מערך rows)");
  }
  return rows.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && x.id));
}

function normalizeIncomingRow(raw: Record<string, unknown>): Record<(typeof BIBLIOGRAPHIC_UPDATE_KEYS)[number] | "id", string | number | null> {
  const str = (k: string) => (raw[k] == null ? "" : String(raw[k]).trim());
  const numOrNull = (k: string) => {
    if (raw[k] == null || raw[k] === "") return null;
    const n = Number(raw[k]);
    return Number.isFinite(n) ? Math.round(n) : null;
  };
  const tagsArr = Array.isArray(raw.tags)
    ? raw.tags.map((x) => String(x || "").trim()).filter(Boolean)
    : parseTagsSafe(raw.tags);
  const cand = normalizeLegacyCandidates(raw.candidates);
  const copiesRaw = Number(raw.copies);
  return {
    id: str("id"),
    sheet_id: str("sheet_id"),
    sheet_label: str("sheet_label"),
    source_ref: str("source_ref"),
    legacy_shelf: str("legacy_shelf"),
    raw_text: str("raw_text"),
    title: str("title"),
    set_name: str("set_name"),
    sub_series: str("sub_series"),
    volume: str("volume"),
    set_global_number: numOrNull("set_global_number"),
    set_global_end: numOrNull("set_global_end"),
    coverage_range: str("coverage_range"),
    author: str("author"),
    publisher: str("publisher"),
    pub_year: str("pub_year"),
    category: str("category"),
    notes: str("notes"),
    correction_note: str("correction_note"),
    copies: Number.isFinite(copiesRaw) && copiesRaw > 0 ? Math.min(200, Math.round(copiesRaw)) : 1,
    enrich_status: str("enrich_status") || "pending",
    enrich_note: str("enrich_note"),
    enrich_source: str("enrich_source"),
    enrich_url: str("enrich_url"),
    tags: JSON.stringify(tagsArr),
    candidates_json: JSON.stringify(cand || {}),
  };
}

/**
 * Strict safe merge by `id`:
 * - Inserts missing rows as `pending`.
 * - Updates bibliographic fields ONLY when `verify_status === 'pending'`.
 * - NEVER overwrites any field listed in `human_override_json`.
 * - NEVER touches `verify_status`, `verified_barcodes_json`, `verified_copies`, `verified_at`, `cabinet_id`, `shelf_number`, or `human_override_json`.
 */
export function safeMergeLegacyRows(
  db: DbClient,
  rawRows: Array<Record<string, unknown>>,
  nowIso = new Date().toISOString()
): MergeLegacyResult {
  ensureLegacyImportSchema(db);
  let inserted = 0;
  let updated = 0;
  let skippedLocked = 0;
  let preservedOverrides = 0;
  const changedIds: string[] = [];

  db.transaction(() => {
    for (const raw of rawRows) {
      const n = normalizeIncomingRow(raw);
      const id = String(n.id || "").trim();
      if (!id) continue;

      const existing = db.get<LegacyImportItemRow>(
        "SELECT * FROM legacy_import_items WHERE id = ?",
        id
      );

      if (!existing) {
        db.run(
          `INSERT INTO legacy_import_items (
            id, sheet_id, sheet_label, source_ref, legacy_shelf, raw_text,
            title, set_name, sub_series, volume, set_global_number, set_global_end,
            coverage_range, author, publisher, pub_year, category, notes,
            correction_note, copies, enrich_status, enrich_note, enrich_source,
            enrich_url, tags, candidates_json, verify_status, verified_copies,
            verified_barcodes_json, verified_at, cabinet_id, cabinet_code,
            shelf_number, human_override_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, '[]', NULL, NULL, '', NULL, '{}', ?)`,
          id,
          n.sheet_id,
          n.sheet_label,
          n.source_ref,
          n.legacy_shelf,
          n.raw_text,
          n.title,
          n.set_name,
          n.sub_series,
          n.volume,
          n.set_global_number,
          n.set_global_end,
          n.coverage_range,
          n.author,
          n.publisher,
          n.pub_year,
          n.category,
          n.notes,
          n.correction_note,
          n.copies,
          n.enrich_status,
          n.enrich_note,
          n.enrich_source,
          n.enrich_url,
          n.tags,
          n.candidates_json,
          nowIso
        );
        inserted++;
        changedIds.push(id);
        continue;
      }

      // Locked rows: NEVER overwrite verified / missing / skipped items
      if (existing.verify_status !== "pending") {
        skippedLocked++;
        continue;
      }

      const overrides = safeJsonParse<Record<string, unknown>>(existing.human_override_json, {});
      const setClauses: string[] = [];
      const params: unknown[] = [];

      for (const col of BIBLIOGRAPHIC_UPDATE_KEYS) {
        if (overrides && Object.prototype.hasOwnProperty.call(overrides, col) && overrides[col] != null) {
          preservedOverrides++;
          continue;
        }
        const nextVal = n[col];
        const prevVal = (existing as unknown as Record<string, unknown>)[col];
        const same =
          (prevVal == null && nextVal == null) ||
          String(prevVal ?? "") === String(nextVal ?? "");
        if (!same) {
          setClauses.push(`${col} = ?`);
          params.push(nextVal);
        }
      }

      if (setClauses.length > 0) {
        setClauses.push("updated_at = ?");
        params.push(nowIso, id);
        db.run(
          `UPDATE legacy_import_items SET ${setClauses.join(", ")} WHERE id = ?`,
          ...params
        );
        updated++;
        changedIds.push(id);
      }
    }
  });

  const total = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM legacy_import_items")?.c ?? 0;
  return {
    inserted,
    updated,
    skipped_verified_or_locked: skippedLocked,
    preserved_override_fields: preservedOverrides,
    changedIds,
    total,
  };
}

export function resolveLegacyDataJsPath(
  rootDir: string,
  dataDir?: string,
  extraCandidates?: string[]
): string | null {
  const candidates: string[] = [
    path.join(rootDir, "tmp_legacy_import", "data.js"),
    ...(dataDir ? [path.join(dataDir, "tmp_legacy_import", "data.js")] : []),
    path.join(process.cwd(), "tmp_legacy_import", "data.js"),
    ...(extraCandidates || []),
    "C:\\OtzarSefarim\\tmp_legacy_import\\data.js",
  ];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate) continue;
    const normalized = path.normalize(candidate);
    const key = process.platform === "win32" ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (fs.existsSync(normalized) && fs.statSync(normalized).isFile()) {
        return normalized;
      }
    } catch {
      // Ignore inaccessible fallback path
    }
  }
  return null;
}

export function loadLegacyImportFromContent(db: DbClient, rawContent: string): MergeLegacyResult {
  const rows = parseDataJsRows(rawContent);
  return safeMergeLegacyRows(db, rows);
}

export function loadLegacyImportFromDataJs(db: DbClient, filePath: string): MergeLegacyResult {
  const raw = fs.readFileSync(filePath, "utf8");
  return loadLegacyImportFromContent(db, raw);
}

function resolveCabinetForVerify(
  db: DbClient,
  req: LegacyVerifyRequestPayload,
  fallbackItem: LegacyImportItemRow
): { cabinetId: number | null; cabinetCode: string } {
  if (req.cabinet_id != null && Number.isFinite(Number(req.cabinet_id))) {
    const cab = db.get<{ id: number; code: string }>(
      "SELECT id, code FROM cabinets WHERE id = ? AND deleted_at IS NULL",
      Number(req.cabinet_id)
    );
    if (cab) return { cabinetId: cab.id, cabinetCode: cab.code };
  }
  const syncId = String(req.cabinet_sync_id || "").trim();
  if (syncId) {
    const cab = db.get<{ id: number; code: string }>(
      "SELECT id, code FROM cabinets WHERE sync_id = ? AND deleted_at IS NULL",
      syncId
    );
    if (cab) return { cabinetId: cab.id, cabinetCode: cab.code };
  }
  const code = String(req.cabinet_code || "").trim();
  if (code) {
    const cab = db.get<{ id: number; code: string }>(
      "SELECT id, code FROM cabinets WHERE code = ? AND deleted_at IS NULL",
      code
    );
    if (cab) return { cabinetId: cab.id, cabinetCode: cab.code };
  }
  if (fallbackItem.cabinet_id != null) {
    const cab = db.get<{ id: number; code: string }>(
      "SELECT id, code FROM cabinets WHERE id = ? AND deleted_at IS NULL",
      fallbackItem.cabinet_id
    );
    if (cab) return { cabinetId: cab.id, cabinetCode: cab.code };
  }
  return { cabinetId: null, cabinetCode: code || fallbackItem.cabinet_code || "" };
}

function appendNoteValue(existing: string, addition: string): string {
  const cleanAdd = addition.trim();
  if (!cleanAdd) return existing;
  const cur = String(existing || "").trim();
  if (!cur) return cleanAdd;
  if (cur.includes(cleanAdd)) return cur;
  return `${cur}; ${cleanAdd}`;
}

/**
 * Processes a verify/missing/skip/pending/update_fields request atomically & idempotently.
 * Single barcode authority lives strictly here on Desktop!
 */
export function processLegacyVerifyRequest(
  db: DbClient,
  req: LegacyVerifyRequestPayload,
  nowIso = new Date().toISOString()
): ProcessLegacyVerifyResult {
  ensureLegacyImportSchema(db);
  const requestId = String(req.request_id || "").trim();
  const itemId = String(req.item_id || "").trim();
  if (!requestId) {
    return { ok: false, duplicate: false, request_id: "", item: null, updatedItems: [], createdBarcodes: [], error: "חסר מזהה בקשה (request_id)" };
  }
  if (!itemId) {
    return { ok: false, duplicate: false, request_id: requestId, item: null, updatedItems: [], createdBarcodes: [], error: "חסר מזהה פריט (item_id)" };
  }

  return db.transaction((): ProcessLegacyVerifyResult => {
    const prev = db.get<{ request_id: string; result_json: string }>(
      "SELECT request_id, result_json FROM processed_verify_request_ids WHERE request_id = ?",
      requestId
    );
    if (prev) {
      const cachedRow = db.get<LegacyImportItemRow>("SELECT * FROM legacy_import_items WHERE id = ?", itemId);
      const saved = safeJsonParse<{ createdBarcodes?: string[] }>(prev.result_json, {});
      return {
        ok: true,
        duplicate: true,
        request_id: requestId,
        item: cachedRow ? rowToLegacyDto(cachedRow) : null,
        updatedItems: [],
        createdBarcodes: Array.isArray(saved.createdBarcodes) ? saved.createdBarcodes : [],
      };
    }

    const row = db.get<LegacyImportItemRow>("SELECT * FROM legacy_import_items WHERE id = ?", itemId);
    if (!row) {
      db.run(
        "INSERT INTO processed_verify_request_ids (request_id, item_id, action, result_json, processed_at) VALUES (?, ?, ?, ?, ?)",
        requestId,
        itemId,
        req.action,
        JSON.stringify({ error: "not_found" }),
        nowIso
      );
      return {
        ok: false,
        duplicate: false,
        request_id: requestId,
        item: null,
        updatedItems: [],
        createdBarcodes: [],
        error: `פריט ${itemId} לא נמצא בטבלת legacy_import_items`,
      };
    }

    const overrides = safeJsonParse<Record<string, string>>(row.human_override_json, {});
    const nextOverrides: Record<string, string> = { ...overrides };
    let nextAuthor = row.author;
    let nextPublisher = row.publisher;
    let nextPubYear = row.pub_year;
    let nextTitle = row.title;
    let nextNotes = row.notes;
    const propagatedFields: Record<string, string> = {};

    if (typeof req.author === "string") {
      const v = req.author.trim();
      nextAuthor = v;
      nextOverrides.author = v;
      propagatedFields.author = v;
    }
    if (typeof req.publisher === "string") {
      const v = req.publisher.trim();
      nextPublisher = v;
      nextOverrides.publisher = v;
      propagatedFields.publisher = v;
    }
    if (typeof req.pub_year === "string") {
      const v = req.pub_year.trim();
      nextPubYear = v;
      nextOverrides.pub_year = v;
    }
    if (typeof req.title === "string" && req.title.trim()) {
      const v = req.title.trim();
      nextTitle = v;
      nextOverrides.title = v;
    }
    if (typeof req.notes_append === "string" && req.notes_append.trim()) {
      nextNotes = appendNoteValue(nextNotes, req.notes_append);
      nextOverrides.notes = nextNotes;
    }

    const updatedIds = new Set<string>();
    const createdBarcodes: string[] = [];

    if (req.action === "verify") {
      const existingBarcodes = safeJsonParse<string[]>(row.verified_barcodes_json, []);
      const resolved = resolveCabinetForVerify(db, req, row);
      const rawShelf = Number(req.shelf_number);
      const shelfNumber =
        Number.isFinite(rawShelf) && rawShelf > 0
          ? Math.round(rawShelf)
          : row.shelf_number != null && row.shelf_number > 0
          ? Number(row.shelf_number)
          : null;

      // Only mint new books if this item hasn't already been verified into books
      if (row.verify_status !== "verified_to_books" || existingBarcodes.length === 0) {
        const copiesCount = Math.max(1, Math.min(200, Math.round(Number(req.copies) || row.copies || 1)));
        const prefix = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'barcode_prefix'")?.value ?? "";
        let nextNum = Number.parseInt(db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'next_barcode'")?.value ?? "100001", 10) || 100001;
        // Inline reconcile against books to prevent barcode collision across concurrent desktops
        const existingBookBarcodes = db.all<{ barcode: string }>("SELECT barcode FROM books WHERE deleted_at IS NULL");
        let maxBookNum = 0;
        for (const br of existingBookBarcodes) {
          let rawBc = String(br.barcode || "").trim();
          if (prefix && rawBc.startsWith(prefix)) rawBc = rawBc.slice(prefix.length);
          if (/^\d+$/.test(rawBc)) {
            const parsedBc = Number.parseInt(rawBc, 10);
            if (Number.isFinite(parsedBc) && parsedBc > maxBookNum && parsedBc < 900000000) maxBookNum = parsedBc;
          }
        }
        if (maxBookNum >= nextNum) nextNum = maxBookNum + 1;

        const cleanSetName = String(row.set_name || "").trim();
        const cleanSubSeries = String(row.sub_series || "").trim();
        const preferredCovUnit = cleanSetName ? resolvePreferredCoverageUnitForSet(db, cleanSetName) : "any";
        const normalizedCov = normalizeCoverageRange(String(row.coverage_range || ""), preferredCovUnit);
        const finalTitles = normalizeTitlesList(nextTitle ? [nextTitle] : []);
        const primaryTitle = finalTitles[0] || nextTitle;
        const postTitlesJson = serializeTitlesJson(finalTitles);
        const postAuthors = resolveBookAuthors({ author: nextAuthor });
        const postAuthorsJson = serializeAuthorsJson(postAuthors);
        const postAuthorDisplay = joinAuthorsDisplay(postAuthors) || nextAuthor;
        const postCategories = normalizeCategoriesList(row.category ? [row.category] : []);
        const primaryCategory = postCategories[0] || row.category;
        const postCategoriesJson = serializeCategoriesJson(postCategories);
        const tagsArr = parseTagsSafe(row.tags);

        for (let i = 0; i < copiesCount; i++) {
          while (db.get("SELECT barcode FROM books WHERE barcode = ?", prefix + String(nextNum))) {
            nextNum++;
          }
          const code = prefix + String(nextNum);
          nextNum++;
          const syncId = newSyncId();
          const norm = buildNormalizedBookSearch([
            code,
            primaryTitle,
            ...finalTitles,
            cleanSetName,
            cleanSubSeries,
            postAuthorDisplay,
            ...postAuthors,
            row.volume,
            normalizedCov,
            nextPublisher,
            nextPubYear,
            primaryCategory,
            ...postCategories,
            tagsArr.join(" "),
            nextNotes,
          ]);
          const nextLocUpdatedAt = resolveNextLocationUpdatedAt({
            isNew: true,
            nextCabinetId: resolved.cabinetId,
            nextShelfNumber: shelfNumber,
            nowIso,
          });
          db.run(
            `INSERT INTO books (barcode, title, titles_json, set_name, sub_series, set_global_number, set_global_end, author, authors_json, volume, coverage_range, publisher, pub_year, edition, category, categories_json, tags, normalized_search, cabinet_id, shelf_number, notes, status, label_printed, created_at, format_size, thickness_mm, thickness_source, placement_orientation, pages_count, barcode_status, location_updated_at, sync_id, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, 'available', 0, ?, '', NULL, 'none', 'standing', NULL, 'assigned', ?, ?, ?)`,
            code,
            primaryTitle,
            postTitlesJson,
            cleanSetName,
            cleanSubSeries,
            row.set_global_number,
            row.set_global_end,
            postAuthorDisplay,
            postAuthorsJson,
            row.volume,
            normalizedCov,
            nextPublisher,
            nextPubYear,
            primaryCategory,
            postCategoriesJson,
            JSON.stringify(tagsArr),
            norm,
            resolved.cabinetId,
            shelfNumber,
            nextNotes,
            nowIso,
            nextLocUpdatedAt,
            syncId,
            nowIso
          );
          enqueueSyncOutbox(db, "book", syncId, "upsert", { barcode: code });
          createdBarcodes.push(code);
        }

        db.run(
          "INSERT INTO settings (key, value) VALUES ('next_barcode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          String(nextNum)
        );
      }

      const finalBarcodes = createdBarcodes.length > 0 ? createdBarcodes : existingBarcodes;
      db.run(
        `UPDATE legacy_import_items
         SET title = ?, author = ?, publisher = ?, pub_year = ?, notes = ?,
             verify_status = 'verified_to_books',
             verified_copies = ?,
             verified_barcodes_json = ?,
             verified_at = ?,
             cabinet_id = ?,
             cabinet_code = ?,
             shelf_number = ?,
             human_override_json = ?,
             updated_at = ?
         WHERE id = ?`,
        nextTitle,
        nextAuthor,
        nextPublisher,
        nextPubYear,
        nextNotes,
        finalBarcodes.length,
        JSON.stringify(finalBarcodes),
        row.verified_at || nowIso,
        resolved.cabinetId,
        resolved.cabinetCode,
        shelfNumber,
        JSON.stringify(nextOverrides),
        nowIso,
        itemId
      );
      updatedIds.add(itemId);
    } else if (req.action === "missing" || req.action === "skip" || req.action === "pending") {
      const targetStatus: LegacyVerifyStatus =
        req.action === "missing"
          ? "missing_on_shelf"
          : req.action === "skip"
          ? "skipped"
          : "pending";
      db.run(
        `UPDATE legacy_import_items
         SET title = ?, author = ?, publisher = ?, pub_year = ?, notes = ?,
             verify_status = ?,
             human_override_json = ?,
             updated_at = ?
         WHERE id = ?`,
        nextTitle,
        nextAuthor,
        nextPublisher,
        nextPubYear,
        nextNotes,
        targetStatus,
        JSON.stringify(nextOverrides),
        nowIso,
        itemId
      );
      updatedIds.add(itemId);
    } else if (req.action === "update_fields") {
      db.run(
        `UPDATE legacy_import_items
         SET title = ?, author = ?, publisher = ?, pub_year = ?, notes = ?,
             human_override_json = ?,
             updated_at = ?
         WHERE id = ?`,
        nextTitle,
        nextAuthor,
        nextPublisher,
        nextPubYear,
        nextNotes,
        JSON.stringify(nextOverrides),
        nowIso,
        itemId
      );
      updatedIds.add(itemId);
    } else {
      return {
        ok: false,
        duplicate: false,
        request_id: requestId,
        item: rowToLegacyDto(row),
        updatedItems: [],
        createdBarcodes: [],
        error: `פעולה לא נתמכת: ${String(req.action)}`,
      };
    }

    // Optional propagation of Quiz author/publisher choice to remaining pending volumes in the same set
    if (req.apply_to_set && Object.keys(propagatedFields).length > 0) {
      const setKey = String(row.set_name || "").trim();
      const titleKey = String(row.title || "").trim();
      const siblings = setKey
        ? db.all<LegacyImportItemRow>(
            "SELECT * FROM legacy_import_items WHERE id != ? AND verify_status = 'pending' AND set_name = ?",
            itemId,
            setKey
          )
        : titleKey
        ? db.all<LegacyImportItemRow>(
            "SELECT * FROM legacy_import_items WHERE id != ? AND verify_status = 'pending' AND set_name = '' AND title = ?",
            itemId,
            titleKey
          )
        : [];
      for (const sib of siblings) {
        const sibOv = safeJsonParse<Record<string, string>>(sib.human_override_json, {});
        const setCols: string[] = [];
        const params: unknown[] = [];
        if (Object.prototype.hasOwnProperty.call(propagatedFields, "author")) {
          setCols.push("author = ?");
          params.push(propagatedFields.author);
          sibOv.author = propagatedFields.author;
        }
        if (Object.prototype.hasOwnProperty.call(propagatedFields, "publisher")) {
          setCols.push("publisher = ?");
          params.push(propagatedFields.publisher);
          sibOv.publisher = propagatedFields.publisher;
        }
        if (setCols.length > 0) {
          setCols.push("human_override_json = ?", "updated_at = ?");
          params.push(JSON.stringify(sibOv), nowIso, sib.id);
          db.run(`UPDATE legacy_import_items SET ${setCols.join(", ")} WHERE id = ?`, ...params);
          updatedIds.add(sib.id);
        }
      }
    }

    db.run(
      "INSERT INTO processed_verify_request_ids (request_id, item_id, action, result_json, processed_at) VALUES (?, ?, ?, ?, ?)",
      requestId,
      itemId,
      req.action,
      JSON.stringify({ createdBarcodes, updatedCount: updatedIds.size }),
      nowIso
    );

    const updatedItems: LegacyImportItemDto[] = [];
    for (const uid of updatedIds) {
      const r = db.get<LegacyImportItemRow>("SELECT * FROM legacy_import_items WHERE id = ?", uid);
      if (r) updatedItems.push(rowToLegacyDto(r));
    }
    const primaryItem = updatedItems.find((x) => x.id === itemId) || null;
    return {
      ok: true,
      duplicate: false,
      request_id: requestId,
      item: primaryItem,
      updatedItems,
      createdBarcodes,
    };
  });
}

export function getLegacyImportStats(db: DbClient): LegacyImportStats {
  ensureLegacyImportSchema(db);
  const rows = db.all<{ verify_status: string; c: number; copies_sum: number }>(
    "SELECT verify_status, COUNT(*) AS c, COALESCE(SUM(verified_copies), 0) AS copies_sum FROM legacy_import_items GROUP BY verify_status"
  );
  const stats: LegacyImportStats = {
    total: 0,
    pending: 0,
    verified_to_books: 0,
    missing_on_shelf: 0,
    skipped: 0,
    with_candidates: 0,
    verified_books_created: 0,
  };
  for (const r of rows) {
    stats.total += r.c;
    if (r.verify_status === "verified_to_books") {
      stats.verified_to_books += r.c;
      stats.verified_books_created += r.copies_sum;
    } else if (r.verify_status === "missing_on_shelf") {
      stats.missing_on_shelf += r.c;
    } else if (r.verify_status === "skipped") {
      stats.skipped += r.c;
    } else {
      stats.pending += r.c;
    }
  }
  const withCand = db.get<{ c: number }>(
    "SELECT COUNT(*) AS c FROM legacy_import_items WHERE candidates_json IS NOT NULL AND candidates_json != '' AND candidates_json != '{}'"
  );
  stats.with_candidates = withCand?.c ?? 0;
  return stats;
}

export function listLegacyShelvesSummary(db: DbClient): LegacyShelfSummary[] {
  ensureLegacyImportSchema(db);
  const rows = db.all<{
    legacy_shelf: string;
    sheet_label: string;
    verify_status: string;
    c: number;
  }>(
    "SELECT legacy_shelf, MAX(sheet_label) AS sheet_label, verify_status, COUNT(*) AS c FROM legacy_import_items GROUP BY legacy_shelf, verify_status ORDER BY legacy_shelf ASC"
  );
  const byShelf = new Map<string, LegacyShelfSummary>();
  for (const r of rows) {
    const key = r.legacy_shelf || "(ללא מדף)";
    if (!byShelf.has(key)) {
      byShelf.set(key, {
        legacy_shelf: key,
        sheet_label: r.sheet_label || "",
        total: 0,
        pending: 0,
        verified_to_books: 0,
        missing_on_shelf: 0,
        skipped: 0,
      });
    }
    const g = byShelf.get(key)!;
    g.total += r.c;
    if (r.verify_status === "verified_to_books") g.verified_to_books += r.c;
    else if (r.verify_status === "missing_on_shelf") g.missing_on_shelf += r.c;
    else if (r.verify_status === "skipped") g.skipped += r.c;
    else g.pending += r.c;
  }
  return Array.from(byShelf.values());
}

export function listLegacyImportItems(
  db: DbClient,
  filter: {
    shelf?: string;
    status?: string;
    q?: string;
    onlyCandidates?: boolean;
    limit?: number;
    offset?: number;
  } = {}
): { items: LegacyImportItemDto[]; total: number } {
  ensureLegacyImportSchema(db);
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filter.shelf && filter.shelf !== "all") {
    clauses.push("legacy_shelf = ?");
    params.push(filter.shelf);
  }
  if (filter.status && filter.status !== "all") {
    clauses.push("verify_status = ?");
    params.push(filter.status);
  }
  if (filter.onlyCandidates) {
    clauses.push("candidates_json IS NOT NULL AND candidates_json != '' AND candidates_json != '{}'");
  }
  if (filter.q && filter.q.trim()) {
    const like = `%${filter.q.trim()}%`;
    clauses.push("(id LIKE ? OR title LIKE ? OR set_name LIKE ? OR author LIKE ? OR publisher LIKE ? OR raw_text LIKE ? OR legacy_shelf LIKE ?)");
    params.push(like, like, like, like, like, like, like);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = db.get<{ c: number }>(`SELECT COUNT(*) AS c FROM legacy_import_items ${where}`, ...params)?.c ?? 0;
  const limit = Math.max(1, Math.min(500, Number(filter.limit) || 100));
  const offset = Math.max(0, Number(filter.offset) || 0);
  const rows = db.all<LegacyImportItemRow>(
    `SELECT * FROM legacy_import_items ${where} ORDER BY id ASC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset
  );
  return { items: rows.map(rowToLegacyDto), total };
}

export function getLegacyImportItemsByIds(db: DbClient, ids: string[]): LegacyImportItemDto[] {
  if (!ids.length) return [];
  ensureLegacyImportSchema(db);
  const out: LegacyImportItemDto[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = db.all<LegacyImportItemRow>(
      `SELECT * FROM legacy_import_items WHERE id IN (${placeholders})`,
      ...chunk
    );
    for (const r of rows) out.push(rowToLegacyDto(r));
  }
  return out;
}

export function getAllLegacyImportItems(db: DbClient): LegacyImportItemDto[] {
  ensureLegacyImportSchema(db);
  const rows = db.all<LegacyImportItemRow>("SELECT * FROM legacy_import_items ORDER BY id ASC");
  return rows.map(rowToLegacyDto);
}