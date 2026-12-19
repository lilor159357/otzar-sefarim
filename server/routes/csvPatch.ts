import type { Express } from "express";
import fs from "fs";
import os from "os";
import path from "path";
import { openDatabase, type DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox } from "../db/schema.ts";
import { createBackupFile } from "./updater.ts";
import { buildBookEmbeddingText, float32ToBlob, generateTextEmbedding, getAiConfig } from "../ai/geminiService.ts";
import { fallbackT, type StringsTranslateFn } from "../../shared/strings/engine.ts";
import {
  inferDominantCoverageUnit,
  joinAuthorsDisplay,
  normalizeAuthorsList,
  normalizeCategoriesList,
  normalizeCoverageRange,
  normalizeGlobalNumberRange,
  normalizeTitlesList,
  parseGlobalNumberRangeInput,
  normalizeSetOverrideKey,
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
  serializeAuthorsJson,
  serializeCategoriesJson,
  serializeTitlesJson,
} from "../../shared/torah/volumeAndCoverage.ts";
import { joinTagsDisplay, parseTagsSafe } from "../../shared/torah/tags.ts";
import { normalizeFormatSize } from "../../shared/torah/formatSize.ts";
import { normalizeAiCsvStatus, resolveBookAiCsvStatus, type AiCsvStatus } from "../../shared/aiCsvStatus.ts";
import { resolveNextLocationUpdatedAt } from "../../shared/torah/measuredShelfStale.ts";
import {
  pruneStalePendingProposals,
  readPendingProposalsMap,
  writePendingProposalsMap,
  type PendingProposalsMap,
} from "./csvPendingProposalsStore.ts";
import { scanCatalogHierarchyAndAuthors } from "../maintenance/catalogHierarchyScanner.ts";

export interface CsvColumnDef {
  key: string;
  label: string;
  group: "key" | "catalog" | "set" | "operational";
  defaultExport: boolean;
  lockedOperational: boolean;
  multiPipe?: boolean;
}

export const CSV_PATCH_COLUMNS: CsvColumnDef[] = [
  { key: "barcode", label: "ברקוד (מזהה ראשי)", group: "key", defaultExport: true, lockedOperational: false },
  { key: "title", label: "שם הספר (מרובים ב- | )", group: "catalog", defaultExport: true, lockedOperational: false, multiPipe: true },
  { key: "set_name", label: "שם הסט", group: "set", defaultExport: true, lockedOperational: false },
  { key: "sub_series", label: "תת-סדרה / מסכת", group: "set", defaultExport: true, lockedOperational: false },
  { key: "set_global_number", label: "מספר כרך בסט", group: "set", defaultExport: true, lockedOperational: false },
  { key: "volume", label: "כרך / חלק", group: "set", defaultExport: true, lockedOperational: false },
  { key: "coverage_range", label: "טווח סימנים / דפים", group: "set", defaultExport: true, lockedOperational: false },
  { key: "author", label: "מחבר (מרובים ב- | )", group: "catalog", defaultExport: true, lockedOperational: false, multiPipe: true },
  { key: "publisher", label: "הוצאה לאור", group: "catalog", defaultExport: true, lockedOperational: false },
  { key: "pub_year", label: "שנת הוצאה", group: "catalog", defaultExport: true, lockedOperational: false },
  { key: "edition", label: "מהדורה", group: "catalog", defaultExport: true, lockedOperational: false },
  { key: "category", label: "קטגוריה (מרובות ב- | )", group: "catalog", defaultExport: true, lockedOperational: false, multiPipe: true },
  { key: "tags", label: "תגיות", group: "catalog", defaultExport: true, lockedOperational: false },
  { key: "format_size", label: "גודל / פורמט", group: "catalog", defaultExport: true, lockedOperational: false },
  { key: "notes", label: "הערות", group: "catalog", defaultExport: true, lockedOperational: false },
  // Operational columns (excluded by default, locked on import unless unlocked)
  { key: "cabinet_code", label: "ארון", group: "operational", defaultExport: false, lockedOperational: true },
  { key: "shelf_number", label: "מדף", group: "operational", defaultExport: false, lockedOperational: true },
  { key: "status", label: "סטטוס השאלה", group: "operational", defaultExport: false, lockedOperational: true },
  { key: "barcode_status", label: "סטטוס ברקוד", group: "operational", defaultExport: false, lockedOperational: true },
  { key: "thickness_mm", label: "עובי (מ״מ)", group: "operational", defaultExport: false, lockedOperational: true },
  { key: "pages_count", label: "מספר עמודים", group: "operational", defaultExport: false, lockedOperational: true },
];

const COL_BY_KEY = new Map(CSV_PATCH_COLUMNS.map((c) => [c.key, c]));

const HEADER_ALIAS_MAP = new Map<string, string>([
  ["barcode", "barcode"],
  ["ברקוד", "barcode"],

  ["title", "title"],
  ["titles", "title"],
  ["titles_json", "title"],
  ["שם הספר", "title"],
  ["שמות הספר", "title"],

  ["set_name", "set_name"],
  ["שם הסט", "set_name"],
  ["סט", "set_name"],

  ["sub_series", "sub_series"],
  ["תת-סדרה", "sub_series"],
  ["תת סדרה", "sub_series"],

  ["set_global_number", "set_global_number"],
  ["מספר כרך בסט", "set_global_number"],
  ["מספר כללי בסט", "set_global_number"],

  ["volume", "volume"],
  ["כרך", "volume"],
  ["כרך / חלק", "volume"],

  ["coverage_range", "coverage_range"],
  ["טווח סימנים/דפים", "coverage_range"],
  ["טווח סימנים / דפים", "coverage_range"],
  ["טווח", "coverage_range"],

  ["author", "author"],
  ["authors", "author"],
  ["authors_json", "author"],
  ["מחבר", "author"],
  ["מחברים", "author"],

  ["publisher", "publisher"],
  ["הוצאה", "publisher"],
  ["הוצאה לאור", "publisher"],

  ["pub_year", "pub_year"],
  ["שנת הוצאה", "pub_year"],

  ["edition", "edition"],
  ["מהדורה", "edition"],

  ["category", "category"],
  ["categories", "category"],
  ["categories_json", "category"],
  ["קטגוריה", "category"],
  ["קטגוריות", "category"],

  ["tags", "tags"],
  ["תגיות", "tags"],

  ["format_size", "format_size"],
  ["גודל/פורמט", "format_size"],
  ["גודל / פורמט", "format_size"],
  ["פורמט", "format_size"],

  ["notes", "notes"],
  ["הערות", "notes"],

  ["cabinet_code", "cabinet_code"],
  ["cabinet_id", "cabinet_code"],
  ["cabinet", "cabinet_code"],
  ["ארון", "cabinet_code"],

  ["shelf_number", "shelf_number"],
  ["shelf", "shelf_number"],
  ["מדף", "shelf_number"],

  ["status", "status"],
  ["סטטוס", "status"],
  ["סטטוס השאלה", "status"],

  ["barcode_status", "barcode_status"],
  ["סטטוס ברקוד", "barcode_status"],

  ["thickness_mm", "thickness_mm"],
  ["עובי (מ״מ)", "thickness_mm"],
  ["עובי", "thickness_mm"],

  ["pages_count", "pages_count"],
  ["עמודים", "pages_count"],
  ["מספר עמודים", "pages_count"],
]);

const READONLY_IGNORED_HEADERS = new Set<string>([
  "created_at",
  "תאריך הוספה",
  "updated_at",
  "deleted_at",
  "label_printed",
  "sync_id",
  "ai_csv_status",
  "סטטוס בדיקת ai csv",
  "ai_csv_checked_at",
  "נבדק ב-ai csv",
  "תאריך בדיקת ai csv",
  "id",
]);

export function joinPipeValues(items: string[]): string {
  const clean = items.map((s) => String(s || "").trim()).filter(Boolean);
  if (clean.length === 0) return "";
  if (clean.length === 1) return clean[0];
  return clean.join(" | ");
}

export function splitPipeValues(raw: string): string[] {
  const s = String(raw || "").trim();
  if (!s) return [];
  if (!s.includes("|")) return [s];
  return s
    .split(/\s*\|\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function stripMarkdownCodeFence(rawText: string): string {
  const trimmed = String(rawText || "").trim();
  if (!trimmed.startsWith("```")) return trimmed;
  const lines = trimmed.split(/\r?\n/);
  if (lines.length >= 2 && lines[0].startsWith("```") && lines[lines.length - 1].trim() === "```") {
    return lines.slice(1, -1).join("\n").trim();
  }
  return trimmed;
}

export function parseCsvRfc4180(rawInput: string): string[][] {
  let text = stripMarkdownCodeFence(rawInput);
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  if (!text.trim()) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"' && field.length === 0) {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") i++;
        row.push(field);
        field = "";
        if (row.some((cell) => cell.trim() !== "")) {
          rows.push(row);
        }
        row = [];
      } else if (ch === "\n") {
        row.push(field);
        field = "";
        if (row.some((cell) => cell.trim() !== "")) {
          rows.push(row);
        }
        row = [];
      } else {
        field += ch;
      }
    }
  }

  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) {
    rows.push(row);
  }
  return rows;
}

function escapeCsvCell(v: unknown): string {
  const s = String(v ?? "").replace(/"/g, '""');
  return `"${s}"`;
}

function normalizeSetGroupKey(setName: unknown): string {
  return normalizeSetOverrideKey(String(setName || "")).toLowerCase();
}

function compareBarcodesNatural(a: unknown, b: unknown): number {
  return String(a || "").localeCompare(String(b || ""), "en", { numeric: true });
}

export interface SmartExportOptions {
  scope?: "all" | "filtered" | "cabinet" | "set";
  barcodes?: string[];
  cabinetId?: number | null;
  setName?: string;
  columns?: string[];
  checkedFilter?: "unchecked_only" | "all";
  batchSize?: number | null;
  overflowTolerance?: number;
}

export interface SmartExportPlanSummary {
  totalMatchingBooks: number;
  totalMatchingUnits: number;
  exportCount: number;
  exportedUnitsCount: number;
  exportedSetsCount: number;
  remainingBooksCount: number;
  batchSize: number | null;
  overflowTolerance: number;
  overflowUsed: number;
  overflowSetName: string | null;
  giantSetExceeded: boolean;
  giantSetName: string | null;
  firstBarcode: string | null;
  lastBarcode: string | null;
}

interface ExportUnit {
  isSet: boolean;
  displaySetName: string;
  minBarcode: string;
  books: Record<string, any>[];
}

export function planSmartExportRows(
  db: DbClient,
  options: SmartExportOptions = {}
): { rows: Record<string, any>[]; preview: SmartExportPlanSummary; scope: "all" | "filtered" | "cabinet" | "set"; checkedFilter: "unchecked_only" | "all" } {
  let sql = `SELECT b.*, c.code AS cabinet_code
    FROM books b
    LEFT JOIN cabinets c ON b.cabinet_id = c.id AND c.deleted_at IS NULL
    WHERE b.deleted_at IS NULL`;
  const params: unknown[] = [];

  const scope: "all" | "filtered" | "cabinet" | "set" =
    options.scope === "filtered" || options.scope === "cabinet" || options.scope === "set" ? options.scope : "all";
  const checkedFilter: "unchecked_only" | "all" =
    options.checkedFilter === "all" ? "all" : "unchecked_only";

  if (scope === "cabinet" && options.cabinetId) {
    sql += " AND b.cabinet_id = ?";
    params.push(Number(options.cabinetId));
  }

  sql += " ORDER BY b.barcode ASC";
  let rows = db.all<Record<string, any>>(sql, ...params);

  if (scope === "set") {
    const targetSetKey = normalizeSetGroupKey(options.setName);
    rows = targetSetKey ? rows.filter((r) => normalizeSetGroupKey(r.set_name) === targetSetKey) : [];
  } else if (scope === "filtered") {
    const allowedSet = new Set(
      (Array.isArray(options.barcodes) ? options.barcodes : [])
        .map((x) => String(x || "").trim())
        .filter(Boolean)
    );
    rows = rows.filter((r) => allowedSet.has(String(r.barcode || "").trim()));
  }

  if (checkedFilter === "unchecked_only") {
    rows = rows.filter((r) => resolveBookAiCsvStatus(r) === "unchecked");
  }

  // Group books into atomic set units (normalized via shared/torah) and single-book units
  const setGroups = new Map<string, Record<string, any>[]>();
  const units: ExportUnit[] = [];

  for (const r of rows) {
    const setKey = normalizeSetGroupKey(r.set_name);
    if (setKey) {
      const list = setGroups.get(setKey) || [];
      list.push(r);
      setGroups.set(setKey, list);
    } else {
      const bc = String(r.barcode || "").trim();
      units.push({
        isSet: false,
        displaySetName: "",
        minBarcode: bc,
        books: [r],
      });
    }
  }

  for (const booksInSet of setGroups.values()) {
    booksInSet.sort((a, b) => {
      const ga = a.set_global_number != null && Number(a.set_global_number) > 0 ? Number(a.set_global_number) : Number.MAX_SAFE_INTEGER;
      const gb = b.set_global_number != null && Number(b.set_global_number) > 0 ? Number(b.set_global_number) : Number.MAX_SAFE_INTEGER;
      if (ga !== gb) return ga - gb;
      const ea = a.set_global_end != null && Number(a.set_global_end) > ga ? Number(a.set_global_end) : ga;
      const eb = b.set_global_end != null && Number(b.set_global_end) > gb ? Number(b.set_global_end) : gb;
      if (ea !== eb) return ea - eb;
      return compareBarcodesNatural(a.barcode, b.barcode);
    });
    let minBc = String(booksInSet[0]?.barcode || "").trim();
    for (const bk of booksInSet) {
      const bc = String(bk.barcode || "").trim();
      if (compareBarcodesNatural(bc, minBc) < 0) minBc = bc;
    }
    const displaySetName = String(booksInSet.find((bk) => String(bk.set_name || "").trim())?.set_name || "").trim();
    units.push({
      isSet: true,
      displaySetName,
      minBarcode: minBc,
      books: booksInSet,
    });
  }

  units.sort((a, b) => compareBarcodesNatural(a.minBarcode, b.minBarcode));

  const rawBatch = options.batchSize != null ? Number(options.batchSize) : null;
  const batchSize = rawBatch != null && Number.isFinite(rawBatch) && rawBatch > 0 ? Math.round(rawBatch) : null;
  const rawTol = options.overflowTolerance != null ? Number(options.overflowTolerance) : 30;
  const overflowTolerance = Number.isFinite(rawTol) ? Math.max(0, Math.round(rawTol)) : 30;

  let selectedUnits: ExportUnit[] = [];
  let overflowUsed = 0;
  let overflowSetName: string | null = null;
  let giantSetExceeded = false;

  if (!batchSize) {
    selectedUnits = units;
  } else {
    const maxCap = batchSize + overflowTolerance;
    let count = 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const uLen = u.books.length;
      if (i === 0 && uLen > maxCap) {
        selectedUnits.push(u);
        count += uLen;
        giantSetExceeded = true;
        overflowUsed = uLen - batchSize;
        overflowSetName = u.displaySetName || null;
        break;
      }
      if (count + uLen <= batchSize) {
        selectedUnits.push(u);
        count += uLen;
        if (count === batchSize) break;
      } else if (count + uLen <= maxCap) {
        selectedUnits.push(u);
        count += uLen;
        overflowUsed = count - batchSize;
        overflowSetName = u.displaySetName || null;
        break;
      } else {
        break;
      }
    }
  }

  const selectedRows = selectedUnits.flatMap((u) => u.books);
  const preview: SmartExportPlanSummary = {
    totalMatchingBooks: rows.length,
    totalMatchingUnits: units.length,
    exportCount: selectedRows.length,
    exportedUnitsCount: selectedUnits.length,
    exportedSetsCount: selectedUnits.filter((u) => u.isSet).length,
    remainingBooksCount: Math.max(0, rows.length - selectedRows.length),
    batchSize,
    overflowTolerance,
    overflowUsed,
    overflowSetName,
    giantSetExceeded,
    giantSetName: giantSetExceeded ? (selectedUnits[0]?.displaySetName || null) : null,
    firstBarcode: selectedRows.length > 0 ? String(selectedRows[0].barcode || "").trim() : null,
    lastBarcode: selectedRows.length > 0 ? String(selectedRows[selectedRows.length - 1].barcode || "").trim() : null,
  };

  return { rows: selectedRows, preview, scope, checkedFilter };
}

export function buildSmartExportCsv(
  db: DbClient,
  options: SmartExportOptions = {}
): {
  csv: string;
  rowCount: number;
  columns: string[];
  barcodes: string[];
  preview: SmartExportPlanSummary;
  scope: "all" | "filtered" | "cabinet" | "set";
  checkedFilter: "unchecked_only" | "all";
} {
  const validCols = new Set(CSV_PATCH_COLUMNS.map((c) => c.key));
  const requestedCols = Array.isArray(options.columns) && options.columns.length > 0
    ? options.columns.map((c) => String(c).trim()).filter((c) => c !== "barcode" && validCols.has(c))
    : CSV_PATCH_COLUMNS.filter((c) => c.defaultExport && c.key !== "barcode").map((c) => c.key);
  const finalCols = ["barcode", ...Array.from(new Set(requestedCols))];

  const plan = planSmartExportRows(db, options);
  const rows = plan.rows;
  const barcodes = rows.map((r) => String(r.barcode || "").trim()).filter(Boolean);

  const lines: string[] = [finalCols.map(escapeCsvCell).join(",")];
  for (const r of rows) {
    const cells = finalCols.map((col) => {
      switch (col) {
        case "barcode":
          return String(r.barcode || "");
        case "title":
          return joinPipeValues(resolveBookTitles({ title: String(r.title || ""), titles_json: String(r.titles_json || "[]") }));
        case "author":
          return joinPipeValues(resolveBookAuthors({ author: String(r.author || ""), authors_json: String(r.authors_json || "[]") }));
        case "category":
          return joinPipeValues(resolveBookCategories({ category: String(r.category || ""), categories_json: String(r.categories_json || "[]") }));
        case "tags":
          return joinTagsDisplay(r.tags);
        case "format_size":
          return normalizeFormatSize(r.format_size);
        case "set_global_number": {
          const normR = normalizeGlobalNumberRange(r.set_global_number, r.set_global_end);
          if (!normR) return "";
          return normR.end != null
            ? `${normR.start}-${normR.end}`
            : String(normR.start);
        }
        case "thickness_mm":
          return r.thickness_mm != null ? String(r.thickness_mm) : "";
        case "pages_count":
          return r.pages_count != null ? String(r.pages_count) : "";
        case "shelf_number":
          return r.shelf_number != null ? String(r.shelf_number) : "";
        case "cabinet_code":
          return String(r.cabinet_code || "");
        default:
          return String(r[col] ?? "");
      }
    });
    lines.push(cells.map(escapeCsvCell).join(","));
  }

  return {
    csv: "\uFEFF" + lines.join("\r\n"),
    rowCount: rows.length,
    columns: finalCols,
    barcodes,
    preview: plan.preview,
    scope: plan.scope,
    checkedFilter: plan.checkedFilter,
  };
}
export interface CellWarning {
  code: "multi_to_single_collapse" | "placeholder_not_specified" | "replacement_char" | "mangled_foreign_script" | "broken_tag_fragment" | "invalid_value";
  message: string;
}

export interface DiffCellPreview {
  column: string;
  before: string;
  after: string;
  isClearingToEmpty: boolean;
  warnings: CellWarning[];
}

export interface DiffBookPreview {
  barcode: string;
  bookTitle: string;
  aiCsvStatus?: AiCsvStatus;
  cells: Record<string, DiffCellPreview>;
  zeroRemainingDiff?: boolean;
  lockedOnlyDiff?: boolean;
}

export interface ColumnStatsPreview {
  key: string;
  label: string;
  locked: boolean;
  changedRowsCount: number;
  nonEmptyChangeCount: number;
  protectedEmptyCount: number;
  warningCount: number;
}

export interface CsvPatchPreviewResult {
  summary: {
    totalCsvRows: number;
    matchedBooksCount: number;
    booksWithChangesCount: number;
    unchangedCount: number;
    notFoundCount: number;
    notFoundBarcodes: string[];
    duplicateSkippedRowsCount: number;
    duplicateBarcodes: string[];
    emptyBarcodeRowsCount: number;
    ignoredHeaders: string[];
    lockedColumnsPresent: string[];
    allowOperationalFields: boolean;
  };
  columns: ColumnStatsPreview[];
  rows: DiffBookPreview[];
}

function mapStatusInput(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return "";
  if (s === "available" || s === "זמין") return "available";
  if (s === "borrowed" || s === "מושאל") return "borrowed";
  if (s === "reference_only" || s === "לעיון" || s === "לעיון בלבד") return "reference_only";
  if (s === "lost" || s === "אבד") return "lost";
  return null;
}

function getBookCurrentDisplayValue(
  book: Record<string, any>,
  col: string,
  cabinetCodeById: Map<number, string>
): string {
  switch (col) {
    case "title":
      return joinPipeValues(resolveBookTitles({ title: String(book.title || ""), titles_json: String(book.titles_json || "[]") }));
    case "author":
      return joinPipeValues(resolveBookAuthors({ author: String(book.author || ""), authors_json: String(book.authors_json || "[]") }));
    case "category":
      return joinPipeValues(resolveBookCategories({ category: String(book.category || ""), categories_json: String(book.categories_json || "[]") }));
    case "tags":
      return joinTagsDisplay(book.tags);
    case "format_size":
      return normalizeFormatSize(book.format_size);
    case "cabinet_code":
      return book.cabinet_id != null ? (cabinetCodeById.get(Number(book.cabinet_id)) || "") : "";
    case "set_global_number": {
      const normB = normalizeGlobalNumberRange(book.set_global_number, book.set_global_end);
      if (!normB) return "";
      return normB.end != null
        ? `${normB.start}-${normB.end}`
        : String(normB.start);
    }
    case "thickness_mm":
      return book.thickness_mm != null ? String(book.thickness_mm) : "";
    case "pages_count":
      return book.pages_count != null ? String(book.pages_count) : "";
    case "shelf_number":
      return book.shelf_number != null ? String(book.shelf_number) : "";
    default:
      return String(book[col] ?? "").trim();
  }
}

function normalizeIncomingCell(
  col: string,
  rawVal: string,
  prefCoverageUnit: ReturnType<typeof inferDominantCoverageUnit>,
  cabinetIdByCode: Map<string, number>
): { display: string; invalidMsg?: string; brokenTagFragment?: boolean } {
  const trimmed = String(rawVal ?? "").trim();
  if (!trimmed) return { display: "" };

  switch (col) {
    case "title": {
      const arr = normalizeTitlesList(splitPipeValues(trimmed));
      return { display: joinPipeValues(arr) };
    }
    case "author": {
      const arr = normalizeAuthorsList(splitPipeValues(trimmed));
      return { display: joinPipeValues(arr) };
    }
    case "category": {
      const arr = normalizeCategoriesList(splitPipeValues(trimmed));
      return { display: joinPipeValues(arr) };
    }
    case "tags": {
      const rawParts = trimmed.split(/[,;\n\r]+/).map((x) => x.trim()).filter(Boolean);
      const parsed = parseTagsSafe(trimmed);
      const hadBrokenFragment = rawParts.some((p) => {
        const stripped = p.replace(/^["'\[\]]+|["'\[\]]+$/g, "").trim();
        return stripped.length === 1 || p.includes("[") || p.includes("]");
      });
      return { display: parsed.join(", "), brokenTagFragment: hadBrokenFragment };
    }
    case "format_size":
      return { display: normalizeFormatSize(trimmed) };
    case "coverage_range":
      return { display: normalizeCoverageRange(trimmed, prefCoverageUnit) };
    case "set_global_number": {
      const parsed = parseGlobalNumberRangeInput(trimmed);
      if (!parsed) {
        return { display: trimmed, invalidMsg: "מספר כרך בסט חייב להיות מספר חיובי או טווח רציף (למשל ג׳, 4, ד-ה, 4-5)" };
      }
      return {
        display:
          parsed.end != null
            ? `${parsed.start}-${parsed.end}`
            : String(parsed.start),
      };
    }
    case "thickness_mm": {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) return { display: trimmed, invalidMsg: "עובי חייב להיות מספר חיובי" };
      return { display: String(Math.round(n * 10) / 10) };
    }
    case "pages_count": {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) return { display: trimmed, invalidMsg: "מספר עמודים חייב להיות חיובי" };
      return { display: String(Math.round(n)) };
    }
    case "shelf_number": {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 1) return { display: trimmed, invalidMsg: "מדף חייב להיות 1 ומעלה" };
      return { display: String(Math.round(n)) };
    }
    case "cabinet_code": {
      const id = cabinetIdByCode.get(trimmed.toLowerCase());
      if (!id) return { display: trimmed, invalidMsg: `ארון "${trimmed}" לא קיים במערכת` };
      return { display: trimmed };
    }
    case "status": {
      const mapped = mapStatusInput(trimmed);
      if (!mapped) return { display: trimmed, invalidMsg: `סטטוס "${trimmed}" אינו חוקי` };
      return { display: mapped };
    }
    case "barcode_status": {
      if (trimmed !== "assigned" && trimmed !== "pending_print") {
        return { display: trimmed, invalidMsg: "סטטוס ברקוד חייב להיות assigned או pending_print" };
      }
      return { display: trimmed };
    }
    default:
      return { display: trimmed };
  }
}

function runSanityGuardOnChangedCell(
  col: string,
  beforeVal: string,
  afterVal: string,
  book: Record<string, any>,
  extra?: { invalidMsg?: string; brokenTagFragment?: boolean }
): CellWarning[] {
  const warnings: CellWarning[] = [];
  if (extra?.invalidMsg) {
    warnings.push({ code: "invalid_value", message: extra.invalidMsg });
  }
  if (extra?.brokenTagFragment) {
    warnings.push({ code: "broken_tag_fragment", message: "שברי תגיות (תו בודד/גרשיים שבורים) סוננו אוטומטית" });
  }
  if (!afterVal) return warnings;

  if (afterVal.includes("\uFFFD") || /(?:Ã—|ï»¿|×[\u0080-\u00BF])/.test(afterVal)) {
    warnings.push({ code: "replacement_char", message: "זוהו תווי קידוד פגומים או שיבוש ג'יבריש" });
  }

  if (/(?:לא צוין|לא ידוע|לא מוגדר|^n\/?a$|^unknown$|^null$|^undefined$)/i.test(afterVal.trim())) {
    warnings.push({ code: "placeholder_not_specified", message: "ערך ברירת מחדל חשוד מ-AI (\"לא צוין\" / חסר)" });
  }

  // Multi-to-single collapse check strictly when book originally had >= 2 values and new non-empty value collapsed to 1
  if (col === "title" || col === "author" || col === "category") {
    const existingCount =
      col === "title"
        ? resolveBookTitles({ title: String(book.title || ""), titles_json: String(book.titles_json || "[]") }).length
        : col === "author"
        ? resolveBookAuthors({ author: String(book.author || ""), authors_json: String(book.authors_json || "[]") }).length
        : resolveBookCategories({ category: String(book.category || ""), categories_json: String(book.categories_json || "[]") }).length;
    const incomingCount = splitPipeValues(afterVal).length;
    if (existingCount >= 2 && incomingCount <= 1 && !afterVal.includes("|")) {
      warnings.push({
        code: "multi_to_single_collapse",
        message: `צמצום ${existingCount} ערכים לערך יחיד — ודא שלא הושמט המפריד " | "`,
      });
    }
  }

  // Mangled foreign script check on Hebrew text fields
  if (["title", "set_name", "sub_series", "author", "publisher", "category"].includes(col)) {
    const hasForeignScript = /[\u0400-\u04FF\u0600-\u06FF\u4E00-\u9FFF]/.test(afterVal);
    const beforeHadHebrew = /[\u0590-\u05FF]/.test(beforeVal);
    const afterHasHebrew = /[\u0590-\u05FF]/.test(afterVal);
    if (hasForeignScript || (beforeHadHebrew && !afterHasHebrew && /[a-zA-Z]{4,}/.test(afterVal))) {
      warnings.push({
        code: "mangled_foreign_script",
        message: "תווים זרים או החלפת עברית בטקסט לועזי חשוד",
      });
    }
  }

  return warnings;
}

export interface IncomingDiffEntry {
  barcode: string;
  values: Record<string, string>;
}

export function buildDiffPreviewFromIncomingEntries(
  db: DbClient,
  incomingEntries: IncomingDiffEntry[],
  activeColDefs: Array<{ key: string; locked: boolean }>,
  meta: {
    allowOperationalFields: boolean;
    includeZeroDiffRows?: boolean;
    totalCsvRows?: number;
    duplicateSkippedRowsCount?: number;
    duplicateBarcodes?: string[];
    emptyBarcodeRowsCount?: number;
    ignoredHeaders?: string[];
  }
): CsvPatchPreviewResult {
  const lockedColumnsPresent = activeColDefs.filter((c) => c.locked).map((c) => c.key);

  const allBooks = db.all<Record<string, any>>("SELECT * FROM books WHERE deleted_at IS NULL");
  const booksByBarcode = new Map<string, Record<string, any>>();
  const coverageBySet = new Map<string, string[]>();
  for (const b of allBooks) {
    booksByBarcode.set(String(b.barcode || "").trim(), b);
    const sn = String(b.set_name || "").trim().toLowerCase();
    if (sn && b.coverage_range) {
      const list = coverageBySet.get(sn) || [];
      list.push(String(b.coverage_range));
      coverageBySet.set(sn, list);
    }
  }

  const cabinets = db.all<{ id: number; code: string }>("SELECT id, code FROM cabinets WHERE deleted_at IS NULL");
  const cabinetCodeById = new Map<number, string>();
  const cabinetIdByCode = new Map<string, number>();
  for (const c of cabinets) {
    cabinetCodeById.set(Number(c.id), String(c.code));
    cabinetIdByCode.set(String(c.code).trim().toLowerCase(), Number(c.id));
  }

  const notFoundBarcodes: string[] = [];
  let matchedBooksCount = 0;
  let unchangedCount = 0;
  const diffRows: DiffBookPreview[] = [];

  const colStatsMap = new Map<string, ColumnStatsPreview>();
  for (const colInfo of activeColDefs) {
    const def = COL_BY_KEY.get(colInfo.key)!;
    colStatsMap.set(colInfo.key, {
      key: colInfo.key,
      label: def.label,
      locked: colInfo.locked,
      changedRowsCount: 0,
      nonEmptyChangeCount: 0,
      protectedEmptyCount: 0,
      warningCount: 0,
    });
  }

  for (const entry of incomingEntries) {
    const bc = String(entry.barcode || "").trim();
    if (!bc) continue;

    const book = booksByBarcode.get(bc);
    if (!book) {
      notFoundBarcodes.push(bc);
      continue;
    }

    matchedBooksCount++;
    const effSetName = (() => {
      const setCol = activeColDefs.find((c) => c.key === "set_name" && !c.locked);
      const rawSet = setCol && "set_name" in entry.values ? String(entry.values.set_name || "").trim() : "";
      return (rawSet || String(book.set_name || "").trim()).toLowerCase();
    })();
    const prefUnit = effSetName ? inferDominantCoverageUnit(coverageBySet.get(effSetName) || []) : "any";

    const cells: Record<string, DiffCellPreview> = {};

    for (const colInfo of activeColDefs) {
      if (colInfo.locked) continue;
      const col = colInfo.key;
      if (!(col in entry.values)) continue;
      const before = getBookCurrentDisplayValue(book, col, cabinetCodeById);
      const rawIncoming = String(entry.values[col] ?? "");
      const norm = normalizeIncomingCell(col, rawIncoming, prefUnit, cabinetIdByCode);
      const after = norm.display;

      // Protect borrowed books from status change unless explicitly same
      if (col === "status" && String(book.status || "") === "borrowed" && after && after !== "borrowed") {
        continue;
      }

      if (before === after) continue;

      const isClearingToEmpty = after === "" && before !== "";
      const warnings = isClearingToEmpty
        ? []
        : runSanityGuardOnChangedCell(col, before, after, book, {
            invalidMsg: norm.invalidMsg,
            brokenTagFragment: norm.brokenTagFragment,
          });

      cells[col] = {
        column: col,
        before,
        after,
        isClearingToEmpty,
        warnings,
      };

      const st = colStatsMap.get(col)!;
      st.changedRowsCount += 1;
      if (isClearingToEmpty) st.protectedEmptyCount += 1;
      else st.nonEmptyChangeCount += 1;
      if (warnings.length > 0) st.warningCount += 1;
    }

    if (Object.keys(cells).length > 0) {
      diffRows.push({
        barcode: bc,
        bookTitle: String(book.title || ""),
        aiCsvStatus: resolveBookAiCsvStatus(book),
        cells,
      });
    } else if (meta.includeZeroDiffRows) {
      let hasLockedOnlyDiff = false;
      for (const colInfo of activeColDefs) {
        if (!colInfo.locked) continue;
        const col = colInfo.key;
        if (!(col in entry.values)) continue;
        const before = getBookCurrentDisplayValue(book, col, cabinetCodeById);
        const rawIncoming = String(entry.values[col] ?? "");
        const norm = normalizeIncomingCell(col, rawIncoming, prefUnit, cabinetIdByCode);
        const after = norm.display;
        if (col === "status" && String(book.status || "") === "borrowed" && after && after !== "borrowed") {
          continue;
        }
        if (before !== after) {
          hasLockedOnlyDiff = true;
          break;
        }
      }
      if (!hasLockedOnlyDiff) {
        unchangedCount++;
      }
      diffRows.push({
        barcode: bc,
        bookTitle: String(book.title || ""),
        aiCsvStatus: resolveBookAiCsvStatus(book),
        cells: {},
        zeroRemainingDiff: !hasLockedOnlyDiff,
        lockedOnlyDiff: hasLockedOnlyDiff,
      });
    } else {
      unchangedCount++;
    }
  }

  return {
    summary: {
      totalCsvRows: meta.totalCsvRows ?? incomingEntries.length,
      matchedBooksCount,
      booksWithChangesCount: diffRows.filter((r) => Object.keys(r.cells).length > 0).length,
      unchangedCount,
      notFoundCount: notFoundBarcodes.length,
      notFoundBarcodes,
      duplicateSkippedRowsCount: meta.duplicateSkippedRowsCount ?? 0,
      duplicateBarcodes: meta.duplicateBarcodes ?? [],
      emptyBarcodeRowsCount: meta.emptyBarcodeRowsCount ?? 0,
      ignoredHeaders: meta.ignoredHeaders ?? [],
      lockedColumnsPresent,
      allowOperationalFields: meta.allowOperationalFields,
    },
    columns: activeColDefs.map((c) => colStatsMap.get(c.key)!),
    rows: diffRows,
  };
}

export function previewCsvPatch(
  db: DbClient,
  csvText: string,
  options: { allowOperationalFields?: boolean } = {}
): CsvPatchPreviewResult {
  const allowOperationalFields = Boolean(options.allowOperationalFields);
  const table = parseCsvRfc4180(csvText);
  if (table.length < 2) {
    throw new Error("לא נמצאו שורות נתונים תקינות בקובץ ה-CSV");
  }

  const rawHeaders = table[0].map((h) => String(h || "").trim());
  const mappedHeaders: Array<string | null> = rawHeaders.map((h) => {
    const key = HEADER_ALIAS_MAP.get(h.toLowerCase()) || HEADER_ALIAS_MAP.get(h);
    return key || null;
  });

  const barcodeColIdx = mappedHeaders.indexOf("barcode");
  if (barcodeColIdx < 0) {
    throw new Error("חובה לכלול עמודת ברקוד (barcode / ברקוד) בקובץ ה-CSV");
  }

  const ignoredHeaders: string[] = [];
  const activeColIndices: Array<{ idx: number; key: string; locked: boolean }> = [];
  const seenCols = new Set<string>();

  for (let i = 0; i < rawHeaders.length; i++) {
    if (i === barcodeColIdx) continue;
    const mapped = mappedHeaders[i];
    if (!mapped || seenCols.has(mapped)) {
      if (rawHeaders[i] && !READONLY_IGNORED_HEADERS.has(rawHeaders[i].toLowerCase())) {
        ignoredHeaders.push(rawHeaders[i]);
      } else if (rawHeaders[i]) {
        ignoredHeaders.push(rawHeaders[i]);
      }
      continue;
    }
    seenCols.add(mapped);
    const def = COL_BY_KEY.get(mapped)!;
    const locked = def.lockedOperational && !allowOperationalFields;
    activeColIndices.push({ idx: i, key: mapped, locked });
  }

  const dataRows = table.slice(1);
  const barcodeCounts = new Map<string, number>();
  let emptyBarcodeRowsCount = 0;

  for (const r of dataRows) {
    const bc = String(r[barcodeColIdx] || "").trim();
    if (!bc) {
      emptyBarcodeRowsCount++;
      continue;
    }
    barcodeCounts.set(bc, (barcodeCounts.get(bc) || 0) + 1);
  }

  const duplicateBarcodes = Array.from(barcodeCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([bc]) => bc);
  const duplicateSet = new Set(duplicateBarcodes);
  let duplicateSkippedRowsCount = 0;

  const incomingEntries: IncomingDiffEntry[] = [];
  for (const r of dataRows) {
    const bc = String(r[barcodeColIdx] || "").trim();
    if (!bc) continue;
    if (duplicateSet.has(bc)) {
      duplicateSkippedRowsCount++;
      continue;
    }
    const values: Record<string, string> = {};
    for (const colInfo of activeColIndices) {
      values[colInfo.key] = colInfo.idx < r.length ? String(r[colInfo.idx] ?? "") : "";
    }
    incomingEntries.push({ barcode: bc, values });
  }

  return buildDiffPreviewFromIncomingEntries(
    db,
    incomingEntries,
    activeColIndices.map((c) => ({ key: c.key, locked: c.locked })),
    {
      allowOperationalFields,
      totalCsvRows: dataRows.length,
      duplicateSkippedRowsCount,
      duplicateBarcodes,
      emptyBarcodeRowsCount,
      ignoredHeaders,
    }
  );
}

export function previewPendingProposals(
  db: DbClient,
  options: { allowOperationalFields?: boolean } = {}
): CsvPatchPreviewResult & { pendingBarcodesCount: number } {
  const allowOperationalFields = Boolean(options.allowOperationalFields);
  const pendingMap = readPendingProposalsMap(db);
  const barcodes = Object.keys(pendingMap);
  if (barcodes.length === 0) {
    return {
      summary: {
        totalCsvRows: 0,
        matchedBooksCount: 0,
        booksWithChangesCount: 0,
        unchangedCount: 0,
        notFoundCount: 0,
        notFoundBarcodes: [],
        duplicateSkippedRowsCount: 0,
        duplicateBarcodes: [],
        emptyBarcodeRowsCount: 0,
        ignoredHeaders: [],
        lockedColumnsPresent: [],
        allowOperationalFields,
      },
      columns: [],
      rows: [],
      pendingBarcodesCount: 0,
    };
  }

  const activeStatusByBarcode = new Map<string, AiCsvStatus>();
  for (let i = 0; i < barcodes.length; i += 200) {
    const chunk = barcodes.slice(i, i + 200);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = db.all<{ barcode: string; ai_csv_status: string | null; ai_csv_checked_at: string | null }>(
      `SELECT barcode, ai_csv_status, ai_csv_checked_at FROM books WHERE deleted_at IS NULL AND barcode IN (${placeholders})`,
      ...chunk
    );
    for (const r of rows) {
      activeStatusByBarcode.set(String(r.barcode).trim(), resolveBookAiCsvStatus(r));
    }
  }

  const incomingEntries: IncomingDiffEntry[] = [];
  const presentCols = new Set<string>();
  for (const bc of barcodes) {
    if (activeStatusByBarcode.get(bc) !== "pending") continue;
    const entry = pendingMap[bc];
    if (!entry || !entry.cells) continue;
    const values: Record<string, string> = {};
    for (const [col, val] of Object.entries(entry.cells)) {
      if (!COL_BY_KEY.has(col) || col === "barcode") continue;
      values[col] = val;
      presentCols.add(col);
    }
    if (Object.keys(values).length > 0) {
      incomingEntries.push({ barcode: bc, values });
    }
  }

  const activeColDefs = CSV_PATCH_COLUMNS
    .filter((c) => c.key !== "barcode" && presentCols.has(c.key))
    .map((c) => ({
      key: c.key,
      locked: c.lockedOperational && !allowOperationalFields,
    }));

  const preview = buildDiffPreviewFromIncomingEntries(db, incomingEntries, activeColDefs, {
    allowOperationalFields,
    includeZeroDiffRows: true,
    totalCsvRows: incomingEntries.length,
  });

  return {
    ...preview,
    pendingBarcodesCount: incomingEntries.length,
  };
}

export interface ApplyCsvPatchOptions {
  selectedBarcodes?: string[];
  selectedColumns?: string[];
  selectedCellsByBarcode?: Record<string, string[]>;
  approvedZeroDiffBarcodes?: string[];
  pendingReviewByBarcode?: Record<string, boolean>;
  protectEmptyByColumn?: Record<string, boolean>;
  allowOperationalFields?: boolean;
  preserveAiStatus?: boolean;
  onCatalogMutated?: () => void;
}

export function applyPreviewWithSelections(
  db: DbClient,
  dataDir: string,
  preview: CsvPatchPreviewResult,
  options: ApplyCsvPatchOptions = {}
): {
  ok: boolean;
  updatedBooksCount: number;
  approvedZeroDiffCount: number;
  pendingMarkedCount: number;
  updatedColumns: string[];
  backupPath: string;
  appliedAt: string;
} {
  const allowOperationalFields = Boolean(options.allowOperationalFields);
  const preserveAiStatus = Boolean(options.preserveAiStatus);
  const usePerCell = options.selectedCellsByBarcode !== undefined;

  const selectedBarcodeSet = Array.isArray(options.selectedBarcodes)
    ? new Set(options.selectedBarcodes.map((x) => String(x || "").trim()).filter(Boolean))
    : new Set(preview.rows.map((r) => r.barcode));
  const approvedZeroDiffSet = new Set(
    Array.isArray(options.approvedZeroDiffBarcodes)
      ? options.approvedZeroDiffBarcodes.map((x) => String(x || "").trim()).filter(Boolean)
      : []
  );

  const allowedColSet = new Set(
    (Array.isArray(options.selectedColumns) && options.selectedColumns.length > 0
      ? options.selectedColumns
      : preview.columns.filter((c) => !c.locked).map((c) => c.key)
    ).filter((k) => {
      const def = COL_BY_KEY.get(k);
      return Boolean(def && k !== "barcode" && (!def.lockedOperational || allowOperationalFields));
    })
  );

  const protectEmptyByCol = options.protectEmptyByColumn || {};
  const isProtectEmpty = (col: string): boolean => {
    if (col in protectEmptyByCol) return Boolean(protectEmptyByCol[col]);
    return true; // Safe default: ON
  };

  const pendingReviewByBarcode = options.pendingReviewByBarcode || {};

  interface PlannedBookAction {
    barcode: string;
    patchCols: Record<string, string>;
    nextAiStatus: "checked" | "pending" | null;
    rejectedCellsForPending: Record<string, string>;
  }

  const plannedActions: PlannedBookAction[] = [];
  const actuallyUpdatedCols = new Set<string>();

  for (const row of preview.rows) {
    const patchCols: Record<string, string> = {};
    const approvedColSet = usePerCell
      ? new Set(
          Array.isArray(options.selectedCellsByBarcode?.[row.barcode])
            ? options.selectedCellsByBarcode![row.barcode].map((c) => String(c || "").trim())
            : []
        )
      : null;

    const selectableCols: Record<string, string> = {};
    for (const [col, cell] of Object.entries(row.cells)) {
      const def = COL_BY_KEY.get(col);
      if (!def || col === "barcode" || (def.lockedOperational && !allowOperationalFields)) continue;
      if (cell.isClearingToEmpty && isProtectEmpty(col)) continue;
      if (cell.warnings.some((w) => w.code === "invalid_value")) continue;
      selectableCols[col] = cell.after;

      const isApproved = approvedColSet
        ? approvedColSet.has(col)
        : selectedBarcodeSet.has(row.barcode) && allowedColSet.has(col);
      if (isApproved) {
        patchCols[col] = cell.after;
        actuallyUpdatedCols.add(col);
      }
    }

    const rejectedCellsForPending: Record<string, string> = {};
    for (const [col, val] of Object.entries(selectableCols)) {
      if (!(col in patchCols)) {
        rejectedCellsForPending[col] = val;
      }
    }

    const wantPending = !preserveAiStatus && Boolean(pendingReviewByBarcode[row.barcode]) && Object.keys(rejectedCellsForPending).length > 0;
    const hasApproved = Object.keys(patchCols).length > 0;
    const isZeroDiffRow = Boolean(row.zeroRemainingDiff || row.lockedOnlyDiff || Object.keys(row.cells).length === 0);
    const approveZeroDiff =
      !preserveAiStatus &&
      !hasApproved &&
      !wantPending &&
      isZeroDiffRow &&
      (approvedZeroDiffSet.has(row.barcode) ||
        (!usePerCell && options.approvedZeroDiffBarcodes === undefined && selectedBarcodeSet.has(row.barcode)));

    if (!hasApproved && !wantPending && !approveZeroDiff) continue;

    plannedActions.push({
      barcode: row.barcode,
      patchCols,
      nextAiStatus: preserveAiStatus ? null : wantPending ? "pending" : "checked",
      rejectedCellsForPending,
    });
  }

  if (plannedActions.length === 0) {
    throw new Error("לא נבחרו עדכונים תקינים להחלה");
  }

  const prevPendingProposals = readPendingProposalsMap(db);
  const nextPendingProposals: PendingProposalsMap = { ...prevPendingProposals };

  // Step A: Local SQLite pre-patch backup before modifying any row
  db.checkpoint();
  const backupPath = createBackupFile(db, dataDir, "pre-csv-patch");
  const appliedAt = new Date().toISOString();

  const cabinets = db.all<{ id: number; code: string }>("SELECT id, code FROM cabinets WHERE deleted_at IS NULL");
  const cabinetIdByCode = new Map<string, number>();
  for (const c of cabinets) {
    cabinetIdByCode.set(String(c.code).trim().toLowerCase(), Number(c.id));
  }

  const updatedBarcodes: string[] = [];
  let updatedBooksWithFieldsCount = 0;
  let approvedZeroDiffCount = 0;
  let pendingMarkedCount = 0;

  // Step B: Single atomic DB transaction + sync_outbox enqueue
  db.transaction(() => {
    for (const item of plannedActions) {
      const existing = db.get<Record<string, any>>(
        "SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL",
        item.barcode
      );
      if (!existing) continue;

      const p = item.patchCols;
      const hasFieldPatch = Object.keys(p).length > 0;
      const nextAiCsvStatus = preserveAiStatus
        ? (existing.ai_csv_status != null ? String(existing.ai_csv_status) : null)
        : item.nextAiStatus;
      const nextCheckedAt = preserveAiStatus
        ? (existing.ai_csv_checked_at != null ? String(existing.ai_csv_checked_at) : null)
        : item.nextAiStatus === "checked"
        ? appliedAt
        : null;

      if (hasFieldPatch) {
        const nextTitlesArr = "title" in p
          ? normalizeTitlesList(splitPipeValues(p.title))
          : resolveBookTitles({ title: String(existing.title || ""), titles_json: String(existing.titles_json || "[]") });
        const nextTitlesJson = serializeTitlesJson(nextTitlesArr);
        const nextTitle = "title" in p ? (nextTitlesArr[0] || "") : String(existing.title || "");

        const nextSetName = "set_name" in p ? p.set_name : String(existing.set_name || "");
        const nextSubSeries = "sub_series" in p ? p.sub_series : String(existing.sub_series || "");
        const nextGlobalRange = "set_global_number" in p
          ? (p.set_global_number ? parseGlobalNumberRangeInput(p.set_global_number) : null)
          : normalizeGlobalNumberRange(existing.set_global_number, existing.set_global_end);
        const nextSetGlobalNum = nextGlobalRange?.start ?? null;
        const nextSetGlobalEnd = nextGlobalRange?.end ?? null;
        const nextVolume = "volume" in p ? p.volume : String(existing.volume || "");
        const nextCoverage = "coverage_range" in p ? p.coverage_range : String(existing.coverage_range || "");

        const nextAuthorsArr = "author" in p
          ? normalizeAuthorsList(splitPipeValues(p.author))
          : resolveBookAuthors({ author: String(existing.author || ""), authors_json: String(existing.authors_json || "[]") });
        const nextAuthorsJson = serializeAuthorsJson(nextAuthorsArr);
        const nextAuthor = "author" in p ? joinAuthorsDisplay(nextAuthorsArr) : String(existing.author || "");

        const nextPublisher = "publisher" in p ? p.publisher : String(existing.publisher || "");
        const nextPubYear = "pub_year" in p ? p.pub_year : String(existing.pub_year || "");
        const nextEdition = "edition" in p ? p.edition : String(existing.edition || "");

        const nextCategoriesArr = "category" in p
          ? normalizeCategoriesList(splitPipeValues(p.category))
          : resolveBookCategories({ category: String(existing.category || ""), categories_json: String(existing.categories_json || "[]") });
        const nextCategoriesJson = serializeCategoriesJson(nextCategoriesArr);
        const nextCategory = "category" in p ? (nextCategoriesArr[0] || "") : String(existing.category || "");

        const nextTagsArr = "tags" in p ? parseTagsSafe(p.tags) : parseTagsSafe(existing.tags);
        const nextTagsJson = JSON.stringify(nextTagsArr);

        const nextFormatSize = "format_size" in p ? normalizeFormatSize(p.format_size) : String(existing.format_size || "");
        const nextNotes = "notes" in p ? p.notes : String(existing.notes || "");

        const nextCabinetId = "cabinet_code" in p
          ? (p.cabinet_code ? (cabinetIdByCode.get(p.cabinet_code.toLowerCase()) ?? existing.cabinet_id) : null)
          : (existing.cabinet_id != null ? Number(existing.cabinet_id) : null);
        const nextShelfNum = "shelf_number" in p
          ? (p.shelf_number ? Math.round(Number(p.shelf_number)) : null)
          : (existing.shelf_number != null ? Number(existing.shelf_number) : null);
        const nextStatus = "status" in p && String(existing.status || "") !== "borrowed"
          ? (p.status || "available")
          : String(existing.status || "available");
        const nextBarcodeStatus = "barcode_status" in p
          ? (p.barcode_status || "assigned")
          : String(existing.barcode_status || "assigned");
        const nextThickness = "thickness_mm" in p
          ? (p.thickness_mm ? Number(p.thickness_mm) : null)
          : (existing.thickness_mm != null ? Number(existing.thickness_mm) : null);
        const nextPages = "pages_count" in p
          ? (p.pages_count ? Math.round(Number(p.pages_count)) : null)
          : (existing.pages_count != null ? Number(existing.pages_count) : null);

        const norm = buildNormalizedBookSearch([
          item.barcode,
          nextTitle,
          ...nextTitlesArr,
          nextSetName,
          nextSubSeries,
          nextAuthor,
          ...nextAuthorsArr,
          nextVolume,
          nextCoverage,
          nextPublisher,
          nextPubYear,
          nextEdition,
          nextCategory,
          ...nextCategoriesArr,
          nextTagsArr.join(" "),
          nextNotes,
        ]);

        const nextLocationUpdatedAt = resolveNextLocationUpdatedAt({
          prevCabinetId: existing.cabinet_id != null ? Number(existing.cabinet_id) : null,
          prevShelfNumber: existing.shelf_number != null ? Number(existing.shelf_number) : null,
          prevLocationUpdatedAt: existing.location_updated_at ? String(existing.location_updated_at) : null,
          prevCreatedAt: existing.created_at ? String(existing.created_at) : null,
          prevUpdatedAt: existing.updated_at ? String(existing.updated_at) : null,
          nextCabinetId,
          nextShelfNumber: nextShelfNum,
          nowIso: appliedAt,
        });
        db.run(
          `UPDATE books SET
            title = ?, titles_json = ?, set_name = ?, sub_series = ?, set_global_number = ?, set_global_end = ?,
            volume = ?, coverage_range = ?, author = ?, authors_json = ?,
            publisher = ?, pub_year = ?, edition = ?, category = ?, categories_json = ?,
            tags = ?, format_size = ?, notes = ?,
            cabinet_id = ?, shelf_number = ?, status = ?, barcode_status = ?,
            thickness_mm = ?, pages_count = ?,
            normalized_search = ?, ai_csv_status = ?, ai_csv_checked_at = ?, location_updated_at = ?, updated_at = ?
           WHERE barcode = ?`,
          nextTitle,
          nextTitlesJson,
          nextSetName,
          nextSubSeries,
          nextSetGlobalNum,
          nextSetGlobalEnd,
          nextVolume,
          nextCoverage,
          nextAuthor,
          nextAuthorsJson,
          nextPublisher,
          nextPubYear,
          nextEdition,
          nextCategory,
          nextCategoriesJson,
          nextTagsJson,
          nextFormatSize,
          nextNotes,
          nextCabinetId,
          nextShelfNum,
          nextStatus,
          nextBarcodeStatus,
          nextThickness,
          nextPages,
          norm,
          nextAiCsvStatus,
          nextCheckedAt,
          nextLocationUpdatedAt,
          appliedAt,
          item.barcode
        );
        updatedBooksWithFieldsCount++;
      } else if (!preserveAiStatus) {
        db.run(
          `UPDATE books SET ai_csv_status = ?, ai_csv_checked_at = ?, updated_at = ? WHERE barcode = ?`,
          nextAiCsvStatus,
          nextCheckedAt,
          appliedAt,
          item.barcode
        );
        if (item.nextAiStatus === "checked") {
          approvedZeroDiffCount++;
        }
      }

      if (!preserveAiStatus) {
        if (item.nextAiStatus === "pending") {
          nextPendingProposals[item.barcode] = {
            savedAt: appliedAt,
            cells: item.rejectedCellsForPending,
          };
          pendingMarkedCount++;
        } else {
          delete nextPendingProposals[item.barcode];
        }
      }

      if (existing.sync_id) {
        enqueueSyncOutbox(db, "book", String(existing.sync_id), "upsert", { barcode: item.barcode });
      }
      updatedBarcodes.push(item.barcode);
    }

    if (!preserveAiStatus) {
      writePendingProposalsMap(db, nextPendingProposals);
    }

    const meta = {
      backupPath,
      appliedAt,
      updatedBarcodes,
      updatedColumns: Array.from(actuallyUpdatedCols),
      updatedCount: updatedBarcodes.length,
      pendingMarkedCount,
      prevPendingProposals,
      undoneAt: null,
    };
    db.run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      "last_csv_patch_meta",
      JSON.stringify(meta)
    );
  });

  options.onCatalogMutated?.();

  // Trigger non-blocking background embedding refresh when searchable identity fields changed
  const EMB_TRIGGER_COLS = new Set(["title", "author", "tags", "sub_series", "set_name"]);
  const needsEmbRefresh = Array.from(actuallyUpdatedCols).some((c) => EMB_TRIGGER_COLS.has(c));
  if (needsEmbRefresh && updatedBarcodes.length > 0 && getAiConfig(db).hasAnyKey) {
    const targets = updatedBarcodes.slice();
    void (async () => {
      for (const bc of targets) {
        try {
          const row = db.get<Record<string, any>>("SELECT * FROM books WHERE barcode = ? AND deleted_at IS NULL", bc);
          if (!row) continue;
          const embText = buildBookEmbeddingText({
            title: String(row.title || ""),
            titles: resolveBookTitles({ title: String(row.title || ""), titles_json: String(row.titles_json || "[]") }),
            set_name: String(row.set_name || ""),
            sub_series: String(row.sub_series || ""),
            coverage_range: String(row.coverage_range || ""),
            author: String(row.author || ""),
            authors: resolveBookAuthors({ author: String(row.author || ""), authors_json: String(row.authors_json || "[]") }),
            volume: String(row.volume || ""),
            publisher: String(row.publisher || ""),
            pub_year: String(row.pub_year || ""),
            edition: String(row.edition || ""),
            category: String(row.category || ""),
            categories: resolveBookCategories({ category: String(row.category || ""), categories_json: String(row.categories_json || "[]") }),
            tags: parseTagsSafe(row.tags),
            notes: String(row.notes || ""),
          });
          const vec = await generateTextEmbedding(db, embText);
          const embNow = new Date().toISOString();
          db.run("UPDATE books SET embedding = ?, updated_at = ? WHERE barcode = ?", float32ToBlob(vec), embNow, bc);
          if (row.sync_id) enqueueSyncOutbox(db, "book", String(row.sync_id), "upsert", { barcode: bc });
        } catch {
          // Preserve existing embedding on failure
        }
      }
      options.onCatalogMutated?.();
    })();
  }

  return {
    ok: true,
    updatedBooksCount: updatedBooksWithFieldsCount,
    approvedZeroDiffCount,
    pendingMarkedCount,
    updatedColumns: Array.from(actuallyUpdatedCols),
    backupPath,
    appliedAt,
  };
}

export function applyCsvPatch(
  db: DbClient,
  dataDir: string,
  csvText: string,
  options: ApplyCsvPatchOptions = {}
) {
  const allowOperationalFields = Boolean(options.allowOperationalFields);
  const preview = previewCsvPatch(db, csvText, { allowOperationalFields });
  return applyPreviewWithSelections(db, dataDir, preview, options);
}

export function applyPendingProposals(
  db: DbClient,
  dataDir: string,
  options: ApplyCsvPatchOptions = {}
) {
  const allowOperationalFields = Boolean(options.allowOperationalFields);
  const preview = previewPendingProposals(db, { allowOperationalFields });
  return applyPreviewWithSelections(db, dataDir, preview, options);
}

export interface CsvPatchUndoStatus {
  available: boolean;
  appliedAt: string | null;
  updatedCount: number;
  updatedColumns: string[];
  backupPath: string | null;
  backupExists: boolean;
  undoneAt: string | null;
}

export function getCsvPatchUndoStatus(db: DbClient): CsvPatchUndoStatus {
  const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", "last_csv_patch_meta")?.value;
  if (!raw) {
    return {
      available: false,
      appliedAt: null,
      updatedCount: 0,
      updatedColumns: [],
      backupPath: null,
      backupExists: false,
      undoneAt: null,
    };
  }
  try {
    const meta = JSON.parse(raw);
    const backupPath = meta?.backupPath ? String(meta.backupPath) : null;
    const backupExists = Boolean(backupPath && fs.existsSync(backupPath));
    const undoneAt = meta?.undoneAt ? String(meta.undoneAt) : null;
    const updatedCount = Number(meta?.updatedCount || 0);
    return {
      available: Boolean(backupExists && !undoneAt && updatedCount > 0),
      appliedAt: meta?.appliedAt ? String(meta.appliedAt) : null,
      updatedCount,
      updatedColumns: Array.isArray(meta?.updatedColumns) ? meta.updatedColumns.map(String) : [],
      backupPath,
      backupExists,
      undoneAt,
    };
  } catch {
    return {
      available: false,
      appliedAt: null,
      updatedCount: 0,
      updatedColumns: [],
      backupPath: null,
      backupExists: false,
      undoneAt: null,
    };
  }
}

// Delta-Safe Undo: restores pre-patch row values from backup SQLite into active DB with a FRESH updated_at + sync_outbox
export async function undoLastCsvPatch(
  db: DbClient,
  onCatalogMutated?: () => void
): Promise<{ ok: boolean; restoredCount: number; restoredAt: string }> {
  const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", "last_csv_patch_meta")?.value;
  if (!raw) {
    throw new Error("לא נמצא גיבוי של ייבוא CSV קודם לשחזור");
  }
  const meta = JSON.parse(raw);
  if (meta?.undoneAt) {
    throw new Error("ייבוא ה-CSV האחרון כבר שוחזר קודם לכן");
  }
  const backupPath = String(meta?.backupPath || "");
  if (!backupPath || !fs.existsSync(backupPath)) {
    throw new Error("קובץ הגיבוי של ייבוא ה-CSV האחרון אינו נמצא בדיסק");
  }
  const targetBarcodes: string[] = Array.isArray(meta?.updatedBarcodes)
    ? meta.updatedBarcodes.map((x: unknown) => String(x || "").trim()).filter(Boolean)
    : [];
  if (targetBarcodes.length === 0) {
    throw new Error("לא נמצאו ספרים לשחזור בייבוא ה-CSV האחרון");
  }

  // Copy backup file to OS temp dir so opening it never mutates or locks the original archive
  const tempReadPath = path.join(os.tmpdir(), `otzar-undo-read-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`);
  const backedUpRows: Record<string, any>[] = [];

  try {
    fs.copyFileSync(backupPath, tempReadPath);
    const backupDb = await openDatabase(tempReadPath);
    try {
      for (let i = 0; i < targetBarcodes.length; i += 200) {
        const chunk = targetBarcodes.slice(i, i + 200);
        const placeholders = chunk.map(() => "?").join(",");
        const rows = backupDb.all<Record<string, any>>(
          `SELECT * FROM books WHERE barcode IN (${placeholders}) AND deleted_at IS NULL`,
          ...chunk
        );
        backedUpRows.push(...rows);
      }
    } finally {
      backupDb.close();
    }
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        if (fs.existsSync(tempReadPath + suffix)) fs.unlinkSync(tempReadPath + suffix);
      } catch {}
    }
  }

  if (backedUpRows.length === 0) {
    throw new Error("לא נמצאו רשומות תואמות בקובץ הגיבוי");
  }

  const restoredAt = new Date().toISOString();
  let restoredCount = 0;

  db.transaction(() => {
    for (const prev of backedUpRows) {
      const bc = String(prev.barcode || "").trim();
      const active = db.get<{
        barcode: string;
        sync_id: string | null;
        cabinet_id: number | null;
        shelf_number: number | null;
        location_updated_at: string | null;
        created_at: string | null;
        updated_at: string | null;
      }>(
        "SELECT barcode, sync_id, cabinet_id, shelf_number, location_updated_at, created_at, updated_at FROM books WHERE barcode = ? AND deleted_at IS NULL",
        bc
      );
      if (!active) continue;

      const prevTitlesArr = resolveBookTitles({ title: String(prev.title || ""), titles_json: String(prev.titles_json || "[]") });
      const prevAuthorsArr = resolveBookAuthors({ author: String(prev.author || ""), authors_json: String(prev.authors_json || "[]") });
      const prevCatsArr = resolveBookCategories({ category: String(prev.category || ""), categories_json: String(prev.categories_json || "[]") });
      const prevTagsArr = parseTagsSafe(prev.tags);

      const norm = buildNormalizedBookSearch([
        bc,
        String(prev.title || ""),
        ...prevTitlesArr,
        String(prev.set_name || ""),
        String(prev.sub_series || ""),
        String(prev.author || ""),
        ...prevAuthorsArr,
        String(prev.volume || ""),
        String(prev.coverage_range || ""),
        String(prev.publisher || ""),
        String(prev.pub_year || ""),
        String(prev.edition || ""),
        String(prev.category || ""),
        ...prevCatsArr,
        prevTagsArr.join(" "),
        String(prev.notes || ""),
      ]);

      const restoredLocationUpdatedAt = resolveNextLocationUpdatedAt({
        prevCabinetId: active.cabinet_id,
        prevShelfNumber: active.shelf_number,
        prevLocationUpdatedAt: prev.location_updated_at ? String(prev.location_updated_at) : active.location_updated_at,
        prevCreatedAt: prev.created_at ? String(prev.created_at) : active.created_at,
        prevUpdatedAt: prev.updated_at ? String(prev.updated_at) : active.updated_at,
        nextCabinetId: prev.cabinet_id != null ? Number(prev.cabinet_id) : null,
        nextShelfNumber: prev.shelf_number != null ? Number(prev.shelf_number) : null,
        nowIso: restoredAt,
      });
      db.run(
        `UPDATE books SET
          title = ?, titles_json = ?, set_name = ?, sub_series = ?, set_global_number = ?, set_global_end = ?,
          volume = ?, coverage_range = ?, author = ?, authors_json = ?,
          publisher = ?, pub_year = ?, edition = ?, category = ?, categories_json = ?,
          tags = ?, format_size = ?, thickness_mm = ?, pages_count = ?,
          notes = ?, cabinet_id = ?, shelf_number = ?, status = ?, barcode_status = ?,
          normalized_search = ?, ai_csv_status = ?, ai_csv_checked_at = ?, location_updated_at = ?, updated_at = ?
         WHERE barcode = ?`,
        String(prev.title || ""),
        String(prev.titles_json || "[]"),
        String(prev.set_name || ""),
        String(prev.sub_series || ""),
        prev.set_global_number ?? null,
        prev.set_global_end ?? null,
        String(prev.volume || ""),
        String(prev.coverage_range || ""),
        String(prev.author || ""),
        String(prev.authors_json || "[]"),
        String(prev.publisher || ""),
        String(prev.pub_year || ""),
        String(prev.edition || ""),
        String(prev.category || ""),
        String(prev.categories_json || "[]"),
        JSON.stringify(prevTagsArr),
        String(prev.format_size || ""),
        prev.thickness_mm ?? null,
        prev.pages_count ?? null,
        String(prev.notes || ""),
        prev.cabinet_id ?? null,
        prev.shelf_number ?? null,
        String(prev.status || "available"),
        String(prev.barcode_status || "assigned"),
        norm,
        prev.ai_csv_status ? normalizeAiCsvStatus(prev.ai_csv_status, prev.ai_csv_checked_at) : (prev.ai_csv_checked_at ? "checked" : "unchecked"),
        prev.ai_csv_checked_at ? String(prev.ai_csv_checked_at) : null,
        restoredLocationUpdatedAt,
        restoredAt,
        bc
      );

      if (active.sync_id) {
        enqueueSyncOutbox(db, "book", String(active.sync_id), "upsert", { barcode: bc });
      }
      restoredCount++;
    }

    if ("prevPendingProposals" in meta && meta.prevPendingProposals && typeof meta.prevPendingProposals === "object") {
      writePendingProposalsMap(db, meta.prevPendingProposals as PendingProposalsMap);
      pruneStalePendingProposals(db);
    }

    const updatedMeta = { ...meta, undoneAt: restoredAt };
    db.run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      "last_csv_patch_meta",
      JSON.stringify(updatedMeta)
    );
  });

  onCatalogMutated?.();

  return {
    ok: true,
    restoredCount,
    restoredAt,
  };
}

export interface LastAiCsvExportBatchRecord {
  barcodes: string[];
  exportedAt: string;
  scope: "all" | "filtered" | "cabinet" | "set";
  checkedFilter: "unchecked_only" | "all";
  batchSize: number | null;
  overflowTolerance: number;
}

export function getLastAiCsvExportBatchStatus(db: DbClient): {
  available: boolean;
  exportedAt: string | null;
  scope: string | null;
  checkedFilter: string | null;
  batchSize: number | null;
  overflowTolerance: number;
  totalBarcodes: number;
  uncheckedCount: number;
  pendingCount: number;
  checkedCount: number;
  items: Array<{ barcode: string; title: string; setName: string; isChecked: boolean; aiCsvStatus: AiCsvStatus }>;
} {
  const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", "last_ai_csv_export_batch")?.value;
  if (!raw) {
    return {
      available: false,
      exportedAt: null,
      scope: null,
      checkedFilter: null,
      batchSize: null,
      overflowTolerance: 30,
      totalBarcodes: 0,
      uncheckedCount: 0,
      pendingCount: 0,
      checkedCount: 0,
      items: [],
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<LastAiCsvExportBatchRecord>;
    const barcodes = Array.isArray(parsed.barcodes)
      ? parsed.barcodes.map((x) => String(x || "").trim()).filter(Boolean)
      : [];
    if (barcodes.length === 0) {
      return {
        available: false,
        exportedAt: parsed.exportedAt ? String(parsed.exportedAt) : null,
        scope: parsed.scope ? String(parsed.scope) : null,
        checkedFilter: parsed.checkedFilter ? String(parsed.checkedFilter) : null,
        batchSize: parsed.batchSize != null ? Number(parsed.batchSize) : null,
        overflowTolerance: parsed.overflowTolerance != null ? Number(parsed.overflowTolerance) : 30,
        totalBarcodes: 0,
        uncheckedCount: 0,
        pendingCount: 0,
        checkedCount: 0,
        items: [],
      };
    }

    const placeholders = barcodes.map(() => "?").join(",");
    const activeRows = db.all<{ barcode: string; title: string; set_name: string; ai_csv_status: string | null; ai_csv_checked_at: string | null }>(
      `SELECT barcode, title, set_name, ai_csv_status, ai_csv_checked_at FROM books WHERE deleted_at IS NULL AND barcode IN (${placeholders})`,
      ...barcodes
    );
    const rowMap = new Map<string, { title: string; setName: string; isChecked: boolean; aiCsvStatus: AiCsvStatus }>();
    for (const r of activeRows) {
      const aiCsvStatus = resolveBookAiCsvStatus(r);
      rowMap.set(String(r.barcode).trim(), {
        title: String(r.title || ""),
        setName: String(r.set_name || ""),
        isChecked: aiCsvStatus === "checked",
        aiCsvStatus,
      });
    }

    const items: Array<{ barcode: string; title: string; setName: string; isChecked: boolean; aiCsvStatus: AiCsvStatus }> = [];
    let uncheckedCount = 0;
    let pendingCount = 0;
    let checkedCount = 0;
    for (const bc of barcodes) {
      const info = rowMap.get(bc);
      if (!info) continue;
      items.push({ barcode: bc, ...info });
      if (info.aiCsvStatus === "checked") checkedCount++;
      else if (info.aiCsvStatus === "pending") pendingCount++;
      else uncheckedCount++;
    }

    return {
      available: items.length > 0,
      exportedAt: parsed.exportedAt ? String(parsed.exportedAt) : null,
      scope: parsed.scope ? String(parsed.scope) : null,
      checkedFilter: parsed.checkedFilter ? String(parsed.checkedFilter) : null,
      batchSize: parsed.batchSize != null ? Number(parsed.batchSize) : null,
      overflowTolerance: parsed.overflowTolerance != null ? Number(parsed.overflowTolerance) : 30,
      totalBarcodes: items.length,
      uncheckedCount,
      pendingCount,
      checkedCount,
      items,
    };
  } catch {
    return {
      available: false,
      exportedAt: null,
      scope: null,
      checkedFilter: null,
      batchSize: null,
      overflowTolerance: 30,
      totalBarcodes: 0,
      uncheckedCount: 0,
      pendingCount: 0,
      checkedCount: 0,
      items: [],
    };
  }
}

export function markCleanBooksFromLastExportBatch(
  db: DbClient,
  options: { mode: "all" | "up_to_barcode"; upToBarcode?: string; dryRun?: boolean; onCatalogMutated?: () => void }
): {
  ok: boolean;
  dryRun: boolean;
  sliceCount: number;
  toMarkCount: number;
  markedCount: number;
  alreadyCheckedCount: number;
  checkedAt: string | null;
} {
  const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", "last_ai_csv_export_batch")?.value;
  if (!raw) {
    throw new Error("לא נמצאה חבילת ייצוא אחרונה לסימון");
  }
  let parsed: Partial<LastAiCsvExportBatchRecord>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("נתוני חבילת הייצוא האחרונה אינם תקינים");
  }
  const orderedBarcodes = Array.isArray(parsed.barcodes)
    ? parsed.barcodes.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  if (orderedBarcodes.length === 0) {
    throw new Error("לא נמצאו ברקודים בחבילת הייצוא האחרונה");
  }

  let targetSlice: string[];
  if (options.mode === "up_to_barcode") {
    const bc = String(options.upToBarcode || "").trim();
    if (!bc) {
      throw new Error("יש לבחור ברקוד מתוך חבילת הייצוא האחרונה");
    }
    const idx = orderedBarcodes.indexOf(bc);
    if (idx < 0) {
      throw new Error("הברקוד שנבחר אינו שייך לחבילת הייצוא האחרונה");
    }
    // Slice strictly by array index position in the exported batch (inclusive)
    targetSlice = orderedBarcodes.slice(0, idx + 1);
  } else {
    targetSlice = orderedBarcodes;
  }

  const placeholders = targetSlice.map(() => "?").join(",");
  const activeRows = db.all<{ barcode: string; sync_id: string | null; ai_csv_status: string | null; ai_csv_checked_at: string | null }>(
    `SELECT barcode, sync_id, ai_csv_status, ai_csv_checked_at FROM books WHERE deleted_at IS NULL AND barcode IN (${placeholders})`,
    ...targetSlice
  );
  const activeByBarcode = new Map(activeRows.map((r) => [String(r.barcode).trim(), r]));

  const toMarkRows: Array<{ barcode: string; sync_id: string | null }> = [];
  let alreadyCheckedCount = 0;
  for (const bc of targetSlice) {
    const row = activeByBarcode.get(bc);
    if (!row) continue;
    if (resolveBookAiCsvStatus(row) !== "unchecked") {
      alreadyCheckedCount++;
    } else {
      toMarkRows.push({ barcode: bc, sync_id: row.sync_id ? String(row.sync_id) : null });
    }
  }

  if (options.dryRun) {
    return {
      ok: true,
      dryRun: true,
      sliceCount: toMarkRows.length + alreadyCheckedCount,
      toMarkCount: toMarkRows.length,
      markedCount: 0,
      alreadyCheckedCount,
      checkedAt: null,
    };
  }

  const nowIso = new Date().toISOString();
  let markedCount = 0;
  if (toMarkRows.length > 0) {
    db.transaction(() => {
      for (const item of toMarkRows) {
        const upd = db.run(
          "UPDATE books SET ai_csv_status = ?, ai_csv_checked_at = ?, updated_at = ? WHERE barcode = ? AND deleted_at IS NULL AND ai_csv_checked_at IS NULL AND COALESCE(ai_csv_status, ? ) = ?",
          "checked",
          nowIso,
          nowIso,
          item.barcode,
          "unchecked",
          "unchecked"
        );
        if (upd.changes > 0) {
          markedCount++;
          if (item.sync_id) {
            enqueueSyncOutbox(db, "book", item.sync_id, "upsert", { barcode: item.barcode });
          }
        }
      }
    });
    if (markedCount > 0) {
      options.onCatalogMutated?.();
    }
  }

  return {
    ok: true,
    dryRun: false,
    sliceCount: toMarkRows.length + alreadyCheckedCount,
    toMarkCount: toMarkRows.length,
    markedCount,
    alreadyCheckedCount,
    checkedAt: nowIso,
  };
}

export function registerCsvPatchRoutes(
  app: Express,
  db: DbClient,
  dataDir: string,
  onCatalogMutated?: () => void,
  t: StringsTranslateFn = fallbackT
): void {
  app.get("/api/export/smart-meta", requireAdmin, (_req, res) => {
    const rawCabinets = db.all<{ id: number; code: string; main_subject: string }>(
      "SELECT id, code, main_subject FROM cabinets WHERE deleted_at IS NULL ORDER BY code ASC"
    );
    const cabCountsRows = db.all<{ cabinet_id: number | null; cnt: number }>(
      "SELECT cabinet_id, COUNT(*) AS cnt FROM books WHERE deleted_at IS NULL AND cabinet_id IS NOT NULL GROUP BY cabinet_id"
    );
    const cabCountMap = new Map<number, number>();
    for (const r of cabCountsRows) {
      if (r.cabinet_id != null) cabCountMap.set(Number(r.cabinet_id), Number(r.cnt || 0));
    }
    const cabinets = rawCabinets.map((c) => ({
      ...c,
      count: cabCountMap.get(Number(c.id)) || 0,
    }));

    const setRows = db.all<{ set_name: string; cabinet_id: number | null }>(
      "SELECT set_name, cabinet_id FROM books WHERE deleted_at IS NULL AND TRIM(COALESCE(set_name, '')) != ''"
    );
    const groupedSets = new Map<
      string,
      { set_name: string; count: number; cabinetSet: Set<number>; countsByCabinet: Record<string, number> }
    >();
    for (const r of setRows) {
      const rawName = String(r.set_name || "").trim();
      const key = normalizeSetGroupKey(rawName);
      if (!key) continue;
      let existing = groupedSets.get(key);
      if (!existing) {
        existing = { set_name: rawName, count: 0, cabinetSet: new Set<number>(), countsByCabinet: {} };
        groupedSets.set(key, existing);
      }
      existing.count += 1;
      if (r.cabinet_id != null) {
        const cabId = Number(r.cabinet_id);
        existing.cabinetSet.add(cabId);
        const ck = String(cabId);
        existing.countsByCabinet[ck] = (existing.countsByCabinet[ck] || 0) + 1;
      }
    }
    const sets = Array.from(groupedSets.values())
      .map(({ cabinetSet, ...rest }) => ({
        ...rest,
        cabinetIds: Array.from(cabinetSet.values()),
      }))
      .sort((a, b) => a.set_name.localeCompare(b.set_name, "he"));
    res.json({
      columns: CSV_PATCH_COLUMNS,
      cabinets,
      sets,
    });
  });

  app.post("/api/export/books-smart-preview", requireAdmin, (req, res) => {
    try {
      const { scope, barcodes, cabinetId, setName, checkedFilter, batchSize, overflowTolerance } = req.body || {};
      const plan = planSmartExportRows(db, {
        scope: scope === "filtered" || scope === "cabinet" || scope === "set" ? scope : "all",
        barcodes: Array.isArray(barcodes) ? barcodes : undefined,
        cabinetId: cabinetId ? Number(cabinetId) : null,
        setName: typeof setName === "string" ? setName : undefined,
        checkedFilter: checkedFilter === "all" ? "all" : "unchecked_only",
        batchSize: batchSize != null && Number(batchSize) > 0 ? Number(batchSize) : null,
        overflowTolerance: overflowTolerance != null ? Number(overflowTolerance) : 30,
      });
      res.json(plan.preview);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בחישוב תצוגה מקדימה לייצוא" });
    }
  });

  app.post("/api/export/books-smart.csv", requireAdmin, (req, res) => {
    try {
      const { scope, barcodes, cabinetId, setName, columns, checkedFilter, batchSize, overflowTolerance } = req.body || {};
      const result = buildSmartExportCsv(db, {
        scope: scope === "filtered" || scope === "cabinet" || scope === "set" ? scope : "all",
        barcodes: Array.isArray(barcodes) ? barcodes : undefined,
        cabinetId: cabinetId ? Number(cabinetId) : null,
        setName: typeof setName === "string" ? setName : undefined,
        columns: Array.isArray(columns) ? columns : undefined,
        checkedFilter: checkedFilter === "all" ? "all" : "unchecked_only",
        batchSize: batchSize != null && Number(batchSize) > 0 ? Number(batchSize) : null,
        overflowTolerance: overflowTolerance != null ? Number(overflowTolerance) : 30,
      });

      // Save local export batch record only when at least 1 book is exported (never pushed to Firestore)
      if (result.barcodes.length > 0) {
        const batchRecord: LastAiCsvExportBatchRecord = {
          barcodes: result.barcodes,
          exportedAt: new Date().toISOString(),
          scope: result.scope,
          checkedFilter: result.checkedFilter,
          batchSize: result.preview.batchSize,
          overflowTolerance: result.preview.overflowTolerance,
        };
        db.run(
          "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          "last_ai_csv_export_batch",
          JSON.stringify(batchRecord)
        );
      }

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="otzar-ai-export.csv"');
      res.setHeader("X-Export-Row-Count", String(result.rowCount));
      res.send(result.csv);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בייצוא קובץ ה-CSV" });
    }
  });

  app.get("/api/maintenance/csv-patch/last-export-batch", requireAdmin, (_req, res) => {
    res.json(getLastAiCsvExportBatchStatus(db));
  });

  app.post("/api/maintenance/csv-patch/mark-clean-batch", requireAdmin, (req, res) => {
    try {
      const { mode, upToBarcode, dryRun } = req.body || {};
      const result = markCleanBooksFromLastExportBatch(db, {
        mode: mode === "up_to_barcode" ? "up_to_barcode" : "all",
        upToBarcode: typeof upToBarcode === "string" ? upToBarcode : undefined,
        dryRun: Boolean(dryRun),
        onCatalogMutated,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בסימון ספרים נקיים מחבילת הייצוא" });
    }
  });

  app.post("/api/maintenance/csv-patch/local-scan/preview", requireAdmin, (req, res) => {
    try {
      const { includeAuthorUnification } = req.body || {};
      const result = scanCatalogHierarchyAndAuthors(db, {
        includeAuthorUnification: Boolean(includeAuthorUnification),
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בסריקת ליקויי היררכיה במאגר" });
    }
  });

  app.post("/api/maintenance/csv-patch/local-scan/apply", requireAdmin, (req, res) => {
    try {
      const {
        includeAuthorUnification,
        selectedBarcodes,
        selectedColumns,
        selectedCellsByBarcode,
        protectEmptyByColumn,
      } = req.body || {};
      const scanPreview = scanCatalogHierarchyAndAuthors(db, {
        includeAuthorUnification: Boolean(includeAuthorUnification),
      });
      const result = applyPreviewWithSelections(db, dataDir, scanPreview, {
        selectedBarcodes: Array.isArray(selectedBarcodes) ? selectedBarcodes : undefined,
        selectedColumns: Array.isArray(selectedColumns) ? selectedColumns : undefined,
        selectedCellsByBarcode:
          selectedCellsByBarcode && typeof selectedCellsByBarcode === "object" && !Array.isArray(selectedCellsByBarcode)
            ? selectedCellsByBarcode
            : undefined,
        protectEmptyByColumn:
          protectEmptyByColumn && typeof protectEmptyByColumn === "object" ? protectEmptyByColumn : undefined,
        allowOperationalFields: false,
        preserveAiStatus: true,
        onCatalogMutated,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בהחלת תיקוני הסריקה המקומית" });
    }
  });

  app.post("/api/maintenance/csv-patch/preview", requireAdmin, (req, res) => {
    try {
      const { csvText, allowOperationalFields } = req.body || {};
      if (typeof csvText !== "string" || !csvText.trim()) {
        return res.status(400).json({ error: t("errors.csvPatchEmpty") });
      }
      const result = previewCsvPatch(db, csvText, {
        allowOperationalFields: Boolean(allowOperationalFields),
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || t("errors.csvPatchEmpty") });
    }
  });

  app.post("/api/maintenance/csv-patch/apply", requireAdmin, (req, res) => {
    try {
      const {
        csvText,
        selectedBarcodes,
        selectedColumns,
        selectedCellsByBarcode,
        approvedZeroDiffBarcodes,
        pendingReviewByBarcode,
        protectEmptyByColumn,
        allowOperationalFields,
      } = req.body || {};
      if (typeof csvText !== "string" || !csvText.trim()) {
        return res.status(400).json({ error: t("errors.csvPatchEmpty") });
      }
      const result = applyCsvPatch(db, dataDir, csvText, {
        selectedBarcodes: Array.isArray(selectedBarcodes) ? selectedBarcodes : undefined,
        selectedColumns: Array.isArray(selectedColumns) ? selectedColumns : undefined,
        selectedCellsByBarcode:
          selectedCellsByBarcode && typeof selectedCellsByBarcode === "object" && !Array.isArray(selectedCellsByBarcode)
            ? selectedCellsByBarcode
            : undefined,
        approvedZeroDiffBarcodes: Array.isArray(approvedZeroDiffBarcodes) ? approvedZeroDiffBarcodes : undefined,
        pendingReviewByBarcode:
          pendingReviewByBarcode && typeof pendingReviewByBarcode === "object" && !Array.isArray(pendingReviewByBarcode)
            ? pendingReviewByBarcode
            : undefined,
        protectEmptyByColumn: protectEmptyByColumn && typeof protectEmptyByColumn === "object" ? protectEmptyByColumn : undefined,
        allowOperationalFields: Boolean(allowOperationalFields),
        onCatalogMutated,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בהחלת עדכוני ה-CSV" });
    }
  });

  app.get("/api/maintenance/csv-patch/undo-status", requireAdmin, (_req, res) => {
    res.json(getCsvPatchUndoStatus(db));
  });

  app.post("/api/maintenance/csv-patch/undo", requireAdmin, async (_req, res) => {
    try {
      const result = await undoLastCsvPatch(db, onCatalogMutated);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || t("errors.csvPatchNoBackupFound") });
    }
  });
}
