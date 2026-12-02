import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import {
  dedupeTagsList,
  parseTagsSafe,
  sanitizeTagToken,
} from "../shared/torah/tags.ts";
import {
  formatSizeEquals,
  normalizeFormatSize,
} from "../shared/torah/formatSize.ts";
import {
  buildDiffPreviewFromIncomingEntries,
  joinPipeValues,
  parseCsvRfc4180,
  previewCsvPatch,
  splitPipeValues,
} from "../server/routes/csvPatch.ts";

describe("Tags parsing, gershayim preservation & format_size normalization", () => {
  it("preserves Hebrew gershayim/geresh while filtering 1-char junk tags", () => {
    assert.deepEqual(
      parseTagsSafe('ש"ס, רש"י, שו"ת, משנ"ב, ש, א'),
      ['ש"ס', 'רש"י', 'שו"ת', 'משנ"ב']
    );
    assert.equal(sanitizeTagToken("ש"), "");
    assert.equal(sanitizeTagToken("null"), "");
    assert.equal(sanitizeTagToken(`"חלק א'"`), "חלק א'");
    assert.deepEqual(
      parseTagsSafe(JSON.stringify(['ש"ס', "ש", "הלכה"])),
      ['ש"ס', "הלכה"]
    );
    assert.deepEqual(
      dedupeTagsList(["הלכה", "הלכה", "מוסר", "א"]),
      ["הלכה", "מוסר"]
    );
  });

  it("round-trips pipe-delimited multi-values and normalizes format_size bidirectionally", () => {
    assert.equal(joinPipeValues(["שולחן ערוך", "בית יוסף"]), "שולחן ערוך | בית יוסף");
    assert.deepEqual(splitPipeValues("שולחן ערוך | בית יוסף"), ["שולחן ערוך", "בית יוסף"]);

    assert.equal(normalizeFormatSize("pocket"), "קטן (כיס)");
    assert.equal(normalizeFormatSize("קטן"), "קטן (כיס)");
    assert.equal(normalizeFormatSize("medium"), "בינוני");
    assert.equal(normalizeFormatSize("standard"), "רגיל");
    assert.equal(normalizeFormatSize("folio"), "גדול (פוליו)");
    assert.equal(normalizeFormatSize("גדול"), "גדול (פוליו)");
    assert.equal(formatSizeEquals("folio", "גדול / פוליו"), true);
  });

  it("parses RFC-4180 CSV with BOM, code fence, quoted commas, and escaped quotes", () => {
    const raw = '\uFEFF```csv\nbarcode,title\n"100001","ש""ס, מהדורת א\'"\n```';
    const rows = parseCsvRfc4180(raw);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], ["barcode", "title"]);
    assert.deepEqual(rows[1], ["100001", `ש"ס, מהדורת א'`]);
  });
});

describe("CSV Patch diff preview on isolated temporary SQLite DB", () => {
  let tmpDir = "";
  let db: DbClient;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-stage5-test-"));
    db = await openDatabase(path.join(tmpDir, "test-otzar.db"));
    initSchemaAndSeed(db);

    db.run(
      `INSERT INTO books (barcode, title, titles_json, author, authors_json, category, categories_json, tags, format_size, status, created_at, barcode_status, sync_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'assigned', ?, ?)`,
      "900001",
      "ספר מרובה",
      JSON.stringify(["ספר מרובה", "פירוש שני"]),
      "מחבר א",
      JSON.stringify(["מחבר א", "מחבר ב"]),
      "הלכה",
      JSON.stringify(["הלכה"]),
      JSON.stringify(["הלכה", 'רש"י']),
      "גדול (פוליו)",
      "borrowed",
      "2025-01-01T00:00:00.000Z",
      "test-sync-900001",
      "2025-01-01T00:00:00.000Z"
    );
  });

  after(() => {
    try {
      db?.close();
    } catch {}
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("detects format equivalence, locks operational cols by default, flags tag & collapse warnings", () => {
    const csv = [
      "ברקוד,שם הספר,מחבר,גודל,תגיות,ארון,סטטוס השאלה",
      '"900001","ספר מרובה | פירוש שני","מחבר יחיד","folio","ש""ס, ש","ב-1","זמין"',
      '"999999","לא קיים","א","pocket","הלכה","א-1","זמין"',
    ].join("\r\n");

    const preview = previewCsvPatch(db, csv, { allowOperationalFields: false });
    assert.equal(preview.summary.matchedBooksCount, 1);
    assert.equal(preview.summary.notFoundCount, 1);
    assert.deepEqual(preview.summary.notFoundBarcodes, ["999999"]);
    assert.deepEqual(preview.summary.lockedColumnsPresent, ["cabinet_code", "status"]);

    const row = preview.rows[0];
    assert.equal(row.barcode, "900001");
    assert.equal("title" in row.cells, false);
    assert.equal("format_size" in row.cells, false);
    assert.equal("cabinet_code" in row.cells, false);

    assert.equal(row.cells.tags.after, 'ש"ס');
    assert.equal(row.cells.tags.warnings.some((w) => w.code === "broken_tag_fragment"), true);
    assert.equal(row.cells.author.warnings.some((w) => w.code === "multi_to_single_collapse"), true);
  });

  it("protects borrowed status even when operational fields are unlocked and detects clearing-to-empty", () => {
    const diff = buildDiffPreviewFromIncomingEntries(
      db,
      [{ barcode: "900001", values: { status: "available", tags: "", format_size: "pocket" } }],
      [
        { key: "status", locked: false },
        { key: "tags", locked: false },
        { key: "format_size", locked: false },
      ],
      { allowOperationalFields: true }
    );
    const cells = diff.rows[0].cells;
    assert.equal("status" in cells, false);
    assert.equal(cells.tags.isClearingToEmpty, true);
    assert.equal(cells.format_size.after, "קטן (כיס)");
  });
});
