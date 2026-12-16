import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import { scanCatalogHierarchyAndAuthors } from "../server/maintenance/catalogHierarchyScanner.ts";
import { applyPreviewWithSelections, undoLastCsvPatch } from "../server/routes/csvPatch.ts";
import { readPendingProposalsMap, writePendingProposalsMap } from "../server/routes/csvPendingProposalsStore.ts";

describe("Deterministic local catalog hierarchy & author scanner", () => {
  let tmpDir = "";
  let db: DbClient;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-hierarchy-scan-test-"));
    db = await openDatabase(path.join(tmpDir, "test-otzar.db"));
    initSchemaAndSeed(db);

    const insertBook = (args: {
      barcode: string;
      title: string;
      titles?: string[];
      setName?: string;
      subSeries?: string;
      volume?: string;
      setGlobal?: number | null;
      author: string;
      authors?: string[];
      aiStatus?: string | null;
      aiCheckedAt?: string | null;
    }) => {
      const titles = args.titles || [args.title];
      const authors = args.authors || [args.author];
      db.run(
        `INSERT INTO books (
          barcode, title, titles_json, set_name, sub_series, volume, set_global_number,
          author, authors_json, category, categories_json, tags, status,
          barcode_status, sync_id, ai_csv_status, ai_csv_checked_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args.barcode,
        args.title,
        JSON.stringify(titles),
        args.setName || "",
        args.subSeries || "",
        args.volume || "",
        args.setGlobal ?? null,
        args.author,
        JSON.stringify(authors),
        "הלכה",
        JSON.stringify(["הלכה"]),
        "[]",
        "available",
        "assigned",
        `sync-${args.barcode}`,
        args.aiStatus ?? "unchecked",
        args.aiCheckedAt ?? null,
        "2025-01-01T00:00:00.000Z",
        "2025-01-01T00:00:00.000Z"
      );
    };

    // Case (a): #101189 title swallowed by sub_series while set_name has real book/set name
    insertBook({
      barcode: "101189",
      title: "נשים, קדושה",
      setName: "אבי עזרי",
      subSeries: "נשים, קדושה",
      volume: "ב׳",
      setGlobal: 2,
      author: "הרב אלעזר מנחם מן שך",
      aiStatus: "unchecked",
    });

    // Case (b): title duplicates set_name - sub_series
    insertBook({
      barcode: "101190",
      title: "תורה שלמה - לך לך",
      setName: "תורה שלמה",
      subSeries: "לך לך",
      volume: "",
      setGlobal: 3,
      author: "הרב מנחם מנדל כשר",
      aiStatus: "checked",
      aiCheckedAt: "2025-02-01T00:00:00.000Z",
    });

    // Case (c): sub_series contains trailing volume/part qualifier
    insertBook({
      barcode: "101191",
      title: "הלכות חקלאות",
      setName: "הלכות חקלאות",
      subSeries: "זרעים חלק ג",
      volume: "ג׳",
      setGlobal: 3,
      author: "מחבר לדוגמה",
      aiStatus: "unchecked",
    });

    // Case (d) unambiguous parenthetical author vs bare author
    insertBook({
      barcode: "101192",
      title: "מנחת שלמה",
      author: "הרב שלמה זלמן אוירבך (הגרש״ז)",
      aiStatus: "checked",
      aiCheckedAt: "2025-02-01T00:00:00.000Z",
    });
    insertBook({
      barcode: "101193",
      title: "שולחן שלמה",
      author: "הרב שלמה זלמן אוירבך",
      aiStatus: "unchecked",
    });

    // Case (d) ambiguous base name with two distinct parenthetical forms -> must NOT merge
    insertBook({ barcode: "101194", title: "דרכי יוסף", author: "הרב יוסף כהן (חסידים)" });
    insertBook({ barcode: "101195", title: "שו״ת יוסף", author: "הרב יוסף כהן (ירושלים)" });
    insertBook({ barcode: "101196", title: "אמרי יוסף", author: "הרב יוסף כהן" });

    // Pre-existing pending proposal that must NOT be wiped by local scan apply
    writePendingProposalsMap(db, {
      "101193": { savedAt: "2025-03-01T00:00:00.000Z", cells: { publisher: "מכון לדוגמה" } },
    });
  });

  after(() => {
    try {
      db?.close();
    } catch {}
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("detects hierarchy & sub_series defects cleanly without author unification when toggle is off", () => {
    const totalBooks = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE deleted_at IS NULL")?.c ?? 0;
    const scan = scanCatalogHierarchyAndAuthors(db, { includeAuthorUnification: false });
    assert.equal(scan.scannedBooksCount, totalBooks);
    assert.equal(totalBooks >= 8, true);
    assert.equal(scan.includeAuthorUnification, false);

    const byBarcode = new Map(scan.rows.map((r) => [r.barcode, r]));
    assert.equal(byBarcode.get("101189")?.cells.title?.after, "אבי עזרי");
    assert.equal(byBarcode.get("101190")?.cells.title?.after, "תורה שלמה");
    assert.equal(byBarcode.get("101191")?.cells.sub_series?.after, "זרעים");
    assert.equal(byBarcode.get("101191")?.cells.volume?.after, "חלק ג׳");
    assert.equal(byBarcode.has("101193"), false);
    assert.equal(byBarcode.has("101196"), false);
  });

  it("unifies unambiguous parenthetical authors only when enabled and leaves ambiguous names untouched", () => {
    const scan = scanCatalogHierarchyAndAuthors(db, { includeAuthorUnification: true });
    const byBarcode = new Map(scan.rows.map((r) => [r.barcode, r]));

    assert.equal(byBarcode.get("101193")?.cells.author?.after, "הרב שלמה זלמן אוירבך (הגרש״ז)");
    assert.equal(byBarcode.has("101196"), false);
  });

  it("applies selected scan fixes with backup, sync_outbox, undo, and strictly preserves ai_csv_status", async () => {
    const scan = scanCatalogHierarchyAndAuthors(db, { includeAuthorUnification: true });
    const result = applyPreviewWithSelections(db, tmpDir, scan, {
      preserveAiStatus: true,
      allowOperationalFields: false,
    });

    assert.equal(result.ok, true);
    assert.equal(result.updatedBooksCount, 4);
    assert.equal(fs.existsSync(result.backupPath), true);

    const b189 = db.get<Record<string, any>>("SELECT title, ai_csv_status, ai_csv_checked_at FROM books WHERE barcode = ?", "101189");
    assert.equal(b189?.title, "אבי עזרי");
    assert.equal(b189?.ai_csv_status, "unchecked");
    assert.equal(b189?.ai_csv_checked_at, null);

    const b193 = db.get<Record<string, any>>("SELECT author, ai_csv_status FROM books WHERE barcode = ?", "101193");
    assert.equal(b193?.author, "הרב שלמה זלמן אוירבך (הגרש״ז)");
    assert.equal(b193?.ai_csv_status, "unchecked");

    // Existing pending_proposals map must remain untouched
    const pendingAfter = readPendingProposalsMap(db);
    assert.equal(pendingAfter["101193"]?.cells?.publisher, "מכון לדוגמה");

    // sync_outbox must have queued upsert rows for modified books
    const outboxCount = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM sync_outbox WHERE entity_type = ?", "book")?.c ?? 0;
    assert.equal(outboxCount >= 4, true);

    // Undo restores original values cleanly
    const undoRes = await undoLastCsvPatch(db);
    assert.equal(undoRes.ok, true);
    const b189Restored = db.get<Record<string, any>>("SELECT title, ai_csv_status FROM books WHERE barcode = ?", "101189");
    assert.equal(b189Restored?.title, "נשים, קדושה");
    assert.equal(b189Restored?.ai_csv_status, "unchecked");
  });
});
