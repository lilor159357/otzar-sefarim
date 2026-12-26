import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openDatabase } from "../server/db/adapter.ts";
import {
  buildTaxonomyPromptBlock,
  classifyLegacyEmunaMusar,
  DEFAULT_CANONICAL_CATEGORIES,
  getDefaultCategoryTaxonomy,
  normalizeBookCategoriesWithTaxonomy,
  normalizeCategoryQuotes,
  resolveSingleCategory,
  sanitizeCategoryTaxonomy,
} from "../shared/torah/categoryTaxonomy.ts";
import {
  applyCategoryCleanup,
  buildCategoryCleanupPlan,
  mergeAndDeleteCanonicalCategory,
  renameCanonicalCategory,
  saveCategoryTaxonomy,
} from "../server/categories/categoryTaxonomyStore.ts";

test("normalizeCategoryQuotes unifies straight/curly quotes to Hebrew geresh/gershayim", () => {
  assert.equal(normalizeCategoryQuotes('שו"ת'), "שו״ת");
  assert.equal(normalizeCategoryQuotes('רמב"ם'), "רמב״ם");
  assert.equal(normalizeCategoryQuotes("ספרי חכמי תוניסיה וג'רבה"), "ספרי חכמי תוניסיה וג׳רבה");
  assert.equal(normalizeCategoryQuotes('  תנ"ך   ומפרשיו  '), "תנ״ך ומפרשיו");
});

test("default taxonomy has 19 canonical categories and resolves quote duplicates cleanly", () => {
  const cfg = getDefaultCategoryTaxonomy();
  assert.equal(cfg.categories.length, 19);
  assert.equal(DEFAULT_CANONICAL_CATEGORIES.length, 19);

  const pairs: Array<[string, string]> = [
    ['שו"ת', "שו״ת"],
    ['רמב"ם', "רמב״ם"],
    ['משנה תורה להרמב"ם', "רמב״ם"],
    ['ש"ס ופוסקים', "תלמוד בבלי"],
    ['תנ"ך', "מקרא ומפרשיו"],
    ['ספרות חז"ל', "מדרש ואגדה"],
    ['תנ"ך ומפרשיו', "מקרא ומפרשיו"],
    ['חז"ל', "מדרש ואגדה"],
  ];
  for (const [raw, expectedPrimary] of pairs) {
    const res = resolveSingleCategory(raw, cfg);
    assert.equal(res.matched, true, `Expected ${raw} to match`);
    assert.equal(res.targets[0], expectedPrimary, `Expected ${raw} -> ${expectedPrimary}`);
  }
});

test("splits combined categories cleanly and preserves sub-topics in tags without duplication", () => {
  const cfg = getDefaultCategoryTaxonomy();

  const shutHal = normalizeBookCategoriesWithTaxonomy(
    { category: "שו״ת והלכה", categories_json: JSON.stringify(["שו״ת והלכה"]), tags: "קיים" },
    cfg
  );
  assert.deepEqual(shutHal.categories, ["שו״ת", "הלכה"]);
  assert.equal(shutHal.primaryCategory, "שו״ת");

  const chasKab = normalizeBookCategoriesWithTaxonomy(
    { category: "חסידות וקבלה", categories_json: JSON.stringify(["חסידות וקבלה"]), tags: "" },
    cfg
  );
  assert.deepEqual(chasKab.categories, ["חסידות", "קבלה"]);

  const tanachTalmud = normalizeBookCategoriesWithTaxonomy(
    { category: 'תנ"ך ותלמוד', categories_json: JSON.stringify(['תנ"ך ותלמוד']), tags: "" },
    cfg
  );
  assert.deepEqual(tanachTalmud.categories, ["מקרא ומפרשיו", "תלמוד בבלי"]);

  const musar = normalizeBookCategoriesWithTaxonomy(
    { category: "מוסר ומחשבה", categories_json: JSON.stringify(["מוסר ומחשבה"]), tags: "" },
    cfg
  );
  assert.deepEqual(musar.categories, ["מוסר ומידות", "אמונה ומחשבה"]);

  // Preserve sub-topic tag without duplicating an existing tag
  const subTopic = normalizeBookCategoriesWithTaxonomy(
    {
      category: "הלכות ריבית",
      categories_json: JSON.stringify(["הלכות ריבית", "אורח חיים"]),
      tags: "הלכות ריבית, פוסקים",
    },
    cfg
  );
  assert.deepEqual(subTopic.categories, ["הלכה"]);
  assert.equal(subTopic.primaryCategory, "הלכה");
  assert.deepEqual(subTopic.tagsToAdd, ["אורח חיים"]);
  assert.deepEqual(subTopic.mergedTags, ["הלכות ריבית", "פוסקים", "אורח חיים"]);
});

test("handles mismatched category vs categories_json and typo review flags", () => {
  const cfg = getDefaultCategoryTaxonomy();

  const mismatched = normalizeBookCategoriesWithTaxonomy(
    { category: "חידושים ושו״ת", categories_json: "[]", tags: "" },
    cfg
  );
  assert.deepEqual(mismatched.categories, ["שו״ת", "תלמוד בבלי"]);
  assert.equal(mismatched.primaryCategory, mismatched.categories[0]);
  assert.deepEqual(mismatched.tagsToAdd, ["חידושים"]);

  const yerush = resolveSingleCategory("תלמוד ירושלים", cfg);
  assert.deepEqual(yerush.targets, ["תלמוד ירושלמי"]);

  const mishnaTypo = resolveSingleCategory("שש סדר משנה", cfg);
  assert.deepEqual(mishnaTypo.targets, ["משנה"]);
  assert.ok(mishnaTypo.tags.includes("ששה סדרי משנה"));

  const weird = resolveSingleCategory("ספרי חישול ומוסר", cfg);
  assert.equal(weird.needsReview, true);
  assert.ok(weird.reviewNote);

  const unrecognized = normalizeBookCategoriesWithTaxonomy(
    { category: "נושא חדש לגמרי", categories_json: JSON.stringify(["נושא חדש לגמרי"]), tags: "" },
    cfg
  );
  assert.deepEqual(unrecognized.unrecognized, ["נושא חדש לגמרי"]);
  assert.equal(unrecognized.primaryCategory, "נושא חדש לגמרי");
});

test("category cleanup dry-run, backup apply, rename and merge-delete guards", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-tax-test-"));
  const db = await openDatabase(path.join(tmpDir, "test.db"));
  try {
    db.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE sync_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL,
        sync_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        synced_at TEXT
      );
      CREATE TABLE books (
        barcode TEXT PRIMARY KEY,
        title TEXT,
        titles_json TEXT,
        author TEXT,
        authors_json TEXT,
        set_name TEXT,
        sub_series TEXT,
        publisher TEXT,
        category TEXT,
        categories_json TEXT,
        volume TEXT,
        tags TEXT,
        notes TEXT,
        normalized_search TEXT,
        embedding BLOB,
        sync_id TEXT,
        updated_at TEXT,
        deleted_at TEXT
      );
    `);

    db.run(
      `INSERT INTO books (barcode, title, author, set_name, sub_series, category, categories_json, tags, sync_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      "B-1",
      "שו״ת לדוגמה",
      "הרב ישראל ישראלי",
      "אגרות דוגמה",
      "אורח חיים",
      'שו"ת והלכה',
      JSON.stringify(['שו"ת והלכה']),
      "פוסקים",
      "sync-1"
    );
    db.run(
      `INSERT INTO books (barcode, title, category, categories_json, tags, sync_id) VALUES (?, ?, ?, ?, ?, ?)`,
      "B-2",
      "ספר הלכות שבת",
      "שבת",
      JSON.stringify(["שבת"]),
      "",
      "sync-2"
    );

    const preview = buildCategoryCleanupPlan(db);
    assert.equal(preview.totalBooks, 2);
    assert.equal(preview.changedBooks, 2);
    const b1Diff = preview.diffs.find((d) => d.barcode === "B-1");
    assert.equal(b1Diff?.author, "הרב ישראל ישראלי");
    assert.equal(b1Diff?.setName, "אגרות דוגמה");
    assert.equal(b1Diff?.subSeries, "אורח חיים");

    // Dry-run MUST NOT modify books
    const b1Before = db.get<{ category: string }>("SELECT category FROM books WHERE barcode = ?", "B-1");
    assert.equal(b1Before?.category, 'שו"ת והלכה');

    const applyRes = applyCategoryCleanup(db, tmpDir);
    assert.equal(applyRes.updatedBooks, 2);
    assert.ok(fs.existsSync(applyRes.backupPath));

    const b1After = db.get<{ category: string; categories_json: string }>(
      "SELECT category, categories_json FROM books WHERE barcode = ?",
      "B-1"
    );
    assert.equal(b1After?.category, "שו״ת");
    assert.deepEqual(JSON.parse(b1After?.categories_json || "[]"), ["שו״ת", "הלכה"]);

    const b2After = db.get<{ category: string; tags: string }>(
      "SELECT category, tags FROM books WHERE barcode = ?",
      "B-2"
    );
    assert.equal(b2After?.category, "הלכה");
    assert.ok((b2After?.tags || "").includes("שבת"));

    // Rename updates books
    const renamed = renameCanonicalCategory(db, tmpDir, {
      oldName: "שו״ת",
      newName: "שאלות ותשובות",
      updateBooks: true,
    });
    assert.equal(renamed.updatedBooks, 1);
    const b1Renamed = db.get<{ category: string }>("SELECT category FROM books WHERE barcode = ?", "B-1");
    assert.equal(b1Renamed?.category, "שאלות ותשובות");

    // Self-merge is forbidden
    assert.throws(() =>
      mergeAndDeleteCanonicalCategory(db, tmpDir, {
        sourceName: "הלכה",
        targetName: "הלכה",
      })
    );

    // Valid merge moves books cleanly & prevents empty category
    const merged = mergeAndDeleteCanonicalCategory(db, tmpDir, {
      sourceName: "שאלות ותשובות",
      targetName: "הלכה",
      preserveSourceAsAlias: true,
      preserveSourceAsTag: true,
      updateBooks: true,
    });
    assert.equal(merged.updatedBooks, 1);
    const b1Merged = db.get<{ category: string; categories_json: string; tags: string }>(
      "SELECT category, categories_json, tags FROM books WHERE barcode = ?",
      "B-1"
    );
    assert.equal(b1Merged?.category, "הלכה");
    assert.deepEqual(JSON.parse(b1Merged?.categories_json || "[]"), ["הלכה"]);
    assert.ok((b1Merged?.tags || "").includes("שאלות ותשובות"));

    // Prompt block reflects saved custom categories
    const customSaved = saveCategoryTaxonomy(db, sanitizeCategoryTaxonomy({
      version: 2,
      categories: [
        { id: "c1", name: "הלכה", order: 1 },
        { id: "c2", name: "מנהג", order: 2 },
      ],
      aliases: [],
    }));
    const promptBlock = buildTaxonomyPromptBlock(customSaved);
    assert.ok(promptBlock.includes("הלכה | מנהג"));
    assert.ok(promptBlock.includes("(2 קטגוריות תקניות)"));
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("classifyLegacyEmunaMusar detects emuna, musar and ambiguous titles", () => {
  assert.equal(classifyLegacyEmunaMusar({ title: "כוזרי המפורש" }).suggested, "אמונה ומחשבה");
  assert.equal(classifyLegacyEmunaMusar({ title: "מסילת ישרים" }).suggested, "מוסר ומידות");
  assert.equal(classifyLegacyEmunaMusar({ title: "ספר כללי" }).suggested, "both");
});
