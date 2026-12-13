import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import {
  AI_PROMPT_SETTING_KEYS,
  DEFAULT_SHELF_SET_PROMPT,
  DEFAULT_SINGLE_BOOK_PROMPT,
  buildShelfSetSystemPrompt,
  buildSingleBookSystemPrompt,
  getAiPromptsConfig,
  saveAiPromptsConfig,
} from "../server/ai/aiPrompts.ts";
import { findAuthorityMatch, getAuthoritySuggestions } from "../server/search/torahAuthority.ts";
import { shouldSuppressSingleVolumeLabel } from "../shared/torah/coverageInference.ts";
import {
  decomposeAuthorParentheses,
  pickPreferredUnifiedAuthorLabel,
} from "../shared/torah/multiFieldNormalizers.ts";

describe("Shelf-set volume letter preservation", () => {
  it("preserves explicit volume letters alongside topic sub_series or title", () => {
    const thematicVolumes = [
      { set_name: "אורות ההלכה", sub_series: "הלכות שבת", volume: "א׳", title: "הלכות שבת" },
      { set_name: "אורות ההלכה", sub_series: "הלכות פסח", volume: "ב׳", title: "הלכות פסח" },
    ];
    assert.equal(shouldSuppressSingleVolumeLabel(thematicVolumes[0], thematicVolumes), false);
    assert.equal(shouldSuppressSingleVolumeLabel(thematicVolumes[1], thematicVolumes), false);

    // Even a single scanned volume with a non-canonical thematic sub_series keeps explicit volume letter א׳
    const singleThematic = [
      { set_name: "שיעורי תורה", sub_series: "הלכות מועד", volume: "א׳", title: "הלכות מועד" },
    ];
    assert.equal(shouldSuppressSingleVolumeLabel(singleThematic[0], singleThematic), false);
  });

  it("keeps empty volume on purely thematic series without numbers and suppresses misplaced tractates", () => {
    assert.equal(
      shouldSuppressSingleVolumeLabel({ set_name: "סדרה נושאית", title: "הלכות שבת", volume: "" }, []),
      false
    );
    assert.equal(
      shouldSuppressSingleVolumeLabel({ set_name: "ש״ס", sub_series: "מסכת מכות", volume: "מסכת מכות" }, []),
      true
    );
  });
});

describe("Editable AI prompts with schema protection & smart DB storage", () => {
  let tmpDir = "";
  let db: DbClient;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-prompts-test-"));
    db = await openDatabase(path.join(tmpDir, "test.db"));
    initSchemaAndSeed(db);
  });

  after(() => {
    try { db?.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it("stores custom prompts only when changed from default and deletes row on restore/match", () => {
    const initial = getAiPromptsConfig(db);
    assert.equal(initial.isSingleBookCustom, false);
    assert.equal(initial.isShelfSetCustom, false);
    assert.equal(initial.singleBookPrompt, DEFAULT_SINGLE_BOOK_PROMPT.trim());
    assert.equal(initial.shelfSetPrompt, DEFAULT_SHELF_SET_PROMPT.trim());

    // Saving exact default with CRLF/whitespace should NOT create DB rows
    const savedSame = saveAiPromptsConfig(db, {
      singleBookPrompt: "  " + DEFAULT_SINGLE_BOOK_PROMPT.replace(/\n/g, "\r\n") + "  ",
      shelfSetPrompt: DEFAULT_SHELF_SET_PROMPT + "\n",
    });
    assert.equal(savedSame.isSingleBookCustom, false);
    assert.equal(savedSame.isShelfSetCustom, false);
    const rowSingle0 = db.get("SELECT key FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.singleBook);
    const rowShelf0 = db.get("SELECT key FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.shelfSet);
    assert.equal(rowSingle0, undefined);
    assert.equal(rowShelf0, undefined);

    // Saving genuine custom prompt writes to settings
    const savedCustom = saveAiPromptsConfig(db, {
      singleBookPrompt: "הנחיה מותאמת לספר בודד",
      shelfSetPrompt: "הנחיה מותאמת לסט מדף",
    });
    assert.equal(savedCustom.isSingleBookCustom, true);
    assert.equal(savedCustom.isShelfSetCustom, true);
    assert.equal(
      db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.singleBook)?.value,
      "הנחיה מותאמת לספר בודד"
    );
    assert.equal(
      db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.shelfSet)?.value,
      "הנחיה מותאמת לסט מדף"
    );

    // Restoring default (via null or empty) deletes settings row
    const restored = saveAiPromptsConfig(db, { singleBookPrompt: null, shelfSetPrompt: "   " });
    assert.equal(restored.isSingleBookCustom, false);
    assert.equal(restored.isShelfSetCustom, false);
    assert.equal(db.get("SELECT key FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.singleBook), undefined);
    assert.equal(db.get("SELECT key FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.shelfSet), undefined);
  });

  it("preserves protected schema lock and dynamic framing in both shelf-set branches and single book", () => {
    saveAiPromptsConfig(db, {
      singleBookPrompt: "הוראה פרטית ספר בודד",
      shelfSetPrompt: "הוראה פרטית סט מהמדף",
    });

    const singleSys = buildSingleBookSystemPrompt(db, "\nהקשר סט קיים");
    assert.ok(singleSys.includes("הוראה פרטית ספר בודד"));
    assert.ok(singleSys.includes("הגנת מבנה מערכת"));
    assert.ok(singleSys.includes("הקשר סט קיים"));

    const shelfWithTitleSys = buildShelfSetSystemPrompt(db, {
      totalImages: 4,
      titleImageCount: 1,
      spineImageCount: 3,
      consistencySuffix: "\nהקשר סט לדוגמה",
    });
    assert.ok(shelfWithTitleSys.includes("4 צילומים"));
    assert.ok(shelfWithTitleSys.includes("הוראה פרטית סט מהמדף"));
    assert.ok(shelfWithTitleSys.includes("הגנת מבנה מערכת"));
    assert.ok(shelfWithTitleSys.includes("הקשר סט לדוגמה"));

    const shelfSpinesOnlySys = buildShelfSetSystemPrompt(db, {
      totalImages: 3,
      titleImageCount: 0,
      spineImageCount: 3,
      existingSetContext: { set_name: "משנה ברורה", author: "הרב ישראל מאיר הכהן" },
      consistencySuffix: "\nדוגמאות סט",
    });
    assert.ok(shelfSpinesOnlySys.includes("3 תמונות של שדרות כרכים נוספים"));
    assert.ok(shelfSpinesOnlySys.includes("משנה ברורה"));
    assert.ok(shelfSpinesOnlySys.includes("הוראה פרטית סט מהמדף"));
    assert.ok(shelfSpinesOnlySys.includes("הגנת מבנה מערכת"));
    assert.ok(shelfSpinesOnlySys.includes("דוגמאות סט"));
    assert.ok(shelfSpinesOnlySys.includes("ללא מיון מחדש לפי א-ב"));

    saveAiPromptsConfig(db, { singleBookPrompt: null, shelfSetPrompt: null });
    const defaultShelfSys = buildShelfSetSystemPrompt(db, {
      totalImages: 2,
      titleImageCount: 1,
      spineImageCount: 1,
    });
    assert.ok(defaultShelfSys.includes("סדר עמידתם הפיזי על המדף"));
    assert.ok(defaultShelfSys.includes("חל איסור מוחלט למיין מחדש את רשימת volumes לפי א-ב"));
    assert.ok(!defaultShelfSys.includes("למיון;"));
    assert.ok(defaultShelfSys.includes("נושאי כלים"));
    const defaultSingleSys = buildSingleBookSystemPrompt(db);
    assert.ok(defaultSingleSys.includes("חל איסור להכניס ל-authors עשרות מפרשים משניים"));
  });
});

describe("Parenthetical author matching & autocomplete ranking", () => {
  let tmpDir = "";
  let db: DbClient;

  function insertAuthorBook(barcode: string, title: string, author: string) {
    db.run(
      `INSERT INTO books (barcode, title, normalized_search, author, authors_json, cabinet_id, shelf_number, status, label_printed, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, 'available', 0, ?)`,
      barcode,
      title,
      title + " " + author,
      author,
      JSON.stringify([author]),
      new Date().toISOString()
    );
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-auth-test-"));
    db = await openDatabase(path.join(tmpDir, "test.db"));
    initSchemaAndSeed(db);
    // Clear seeded demo books to isolate author authority scenarios
    db.run("DELETE FROM books");

    // 1. Both bare and parenthetical version for same base (must NOT be treated as ambiguous)
    insertAuthorBook("900001", "משנה תורה - מדע", "רבי משה בן מימון");
    insertAuthorBook("900002", "משנה תורה - אהבה", "רבי משה בן מימון (הרמב״ם)");
    insertAuthorBook("900003", "משנה תורה - זמנים", "רבי משה בן מימון (הרמב״ם)");

    // 2. Single canonical author with multi-word parenthetical alias
    insertAuthorBook("900004", "משנה ברורה א", "הרב ישראל מאיר הכהן מראדין (החפץ חיים)");

    // 3. True ambiguity on base name: two different parenthetical disambiguations
    insertAuthorBook("900005", "שו״ת א", "הרב משה כהן (ירושלים)");
    insertAuthorBook("900006", "שו״ת ב", "הרב משה כהן (בני ברק)");

    // 4. True ambiguity on parenthetical alias: two distinct authors sharing the same alias
    insertAuthorBook("900007", "חיבור א", "רבי אברהם לוי (המחבר)");
    insertAuthorBook("900008", "חיבור ב", "רבי יצחק דוד (המחבר)");
  });

  after(() => {
    try { db?.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it("decomposes parentheses and prefers parenthetical label in pickPreferredUnifiedAuthorLabel", () => {
    const info = decomposeAuthorParentheses("רבי משה בן מימון (הרמב״ם)");
    assert.equal(info.hasParentheses, true);
    assert.equal(info.baseKey, "משה בנ מימונ");
    assert.deepEqual(info.parenAltKeys, ["רמבמ"]);

    const picked = pickPreferredUnifiedAuthorLabel([
      ["רבי משה בן מימון", 10],
      ["רבי משה בן מימון (הרמב״ם)", 2],
    ]);
    assert.equal(picked, "רבי משה בן מימון (הרמב״ם)");
  });

  it("auto-upgrades base and alias to parenthetical canonical name when unambiguous, even if bare version exists in DB", () => {
    const byBareBase = findAuthorityMatch(db, "author", "משה בן מימון");
    assert.ok(byBareBase);
    assert.equal(byBareBase.confidence, "high");
    assert.equal(byBareBase.match, "רבי משה בן מימון (הרמב״ם)");

    const byHonorificBare = findAuthorityMatch(db, "author", "רבי משה בן מימון");
    assert.ok(byHonorificBare);
    assert.equal(byHonorificBare.confidence, "high");
    assert.equal(byHonorificBare.match, "רבי משה בן מימון (הרמב״ם)");

    const byAlias = findAuthorityMatch(db, "author", "רמב״ם");
    assert.ok(byAlias);
    assert.equal(byAlias.confidence, "high");
    assert.equal(byAlias.match, "רבי משה בן מימון (הרמב״ם)");

    const byAliasHe = findAuthorityMatch(db, "author", "החפץ חיים");
    assert.ok(byAliasHe);
    assert.equal(byAliasHe.confidence, "high");
    assert.equal(byAliasHe.match, "הרב ישראל מאיר הכהן מראדין (החפץ חיים)");

    const byNormalizedParens = findAuthorityMatch(db, "author", "משה בן מימון (רמבם)");
    assert.ok(byNormalizedParens);
    assert.equal(byNormalizedParens.confidence, "high");
    assert.equal(byNormalizedParens.match, "רבי משה בן מימון (הרמב״ם)");
  });

  it("blocks auto-upgrade when true ambiguity exists (multiple distinct parenthetical authors or conflicting parens)", () => {
    assert.equal(findAuthorityMatch(db, "author", "הרב משה כהן"), null);
    assert.equal(findAuthorityMatch(db, "author", "משה כהן"), null);
    assert.equal(findAuthorityMatch(db, "author", "המחבר"), null);
    assert.equal(findAuthorityMatch(db, "author", "הרב משה כהן (חיפה)"), null);
    assert.equal(findAuthorityMatch(db, "author", "רבי משה בן מימון (הרמב״ם)"), null);
  });

  it("ranks parenthetical canonical suggestions first in getAuthoritySuggestions", () => {
    const sugByBase = getAuthoritySuggestions(db, "author", "משה בן מימון", 10);
    assert.ok(sugByBase.length >= 2);
    assert.equal(sugByBase[0].value, "רבי משה בן מימון (הרמב״ם)");

    const sugByAlias = getAuthoritySuggestions(db, "author", "חפץ חיים", 10);
    assert.equal(sugByAlias[0]?.value, "הרב ישראל מאיר הכהן מראדין (החפץ חיים)");
  });
});
