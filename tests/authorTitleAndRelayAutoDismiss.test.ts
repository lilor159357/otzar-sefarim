import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  AUTHOR_TITLE_PERIOD_RULE,
  buildShelfSetSystemPrompt,
  buildSingleBookSystemPrompt,
  DEFAULT_SINGLE_BOOK_PROMPT,
} from "../server/ai/aiPrompts.ts";
import type { DbClient } from "../server/db/adapter.ts";

function createInMemorySettingsDb(): DbClient {
  const raw = new DatabaseSync(":memory:");
  raw.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)");
  return {
    prepare: (sql: string) => raw.prepare(sql) as unknown as ReturnType<DbClient["prepare"]>,
    exec: (sql: string) => raw.exec(sql),
    transaction: <T>(fn: () => T) => fn(),
  } as DbClient;
}

describe("Author title period guidance in AI prompts", () => {
  it("injects the הרב/רבי period rule into single-book, shelf-set (both modes), reanalyze, and enrich prompts without conflicting names", () => {
    const db = createInMemorySettingsDb();

    assert.ok(AUTHOR_TITLE_PERIOD_RULE.includes("מאה ה-20–21"));
    assert.ok(AUTHOR_TITLE_PERIOD_RULE.includes("'הרב'"));
    assert.ok(AUTHOR_TITLE_PERIOD_RULE.includes("'רבי'"));
    assert.ok(AUTHOR_TITLE_PERIOD_RULE.includes("בדיוק כפי שמופיע על השער"));
    assert.equal(DEFAULT_SINGLE_BOOK_PROMPT.includes("רבי משה פיינשטיין"), false);

    const singlePrompt = buildSingleBookSystemPrompt(db);
    assert.ok(singlePrompt.includes(AUTHOR_TITLE_PERIOD_RULE));

    const shelfWithTitle = buildShelfSetSystemPrompt(db, {
      totalImages: 3,
      titleImageCount: 1,
      spineImageCount: 2,
    });
    assert.ok(shelfWithTitle.includes(AUTHOR_TITLE_PERIOD_RULE));

    const shelfSpinesOnly = buildShelfSetSystemPrompt(db, {
      totalImages: 2,
      titleImageCount: 0,
      spineImageCount: 2,
      existingSetContext: { set_name: "אגרות משה" },
    });
    assert.ok(shelfSpinesOnly.includes(AUTHOR_TITLE_PERIOD_RULE));

    const geminiSrc = fs.readFileSync(path.resolve("server", "ai", "geminiService.ts"), "utf8");
    const matches = geminiSrc.match(/AUTHOR_TITLE_PERIOD_RULE/g) || [];
    // 1 import + 1 reanalyzeApprovedBook + 1 enrichBookWithGoogleSearch
    assert.ok(matches.length >= 3, `Expected AUTHOR_TITLE_PERIOD_RULE in reanalyze and enrich prompts, got ${matches.length}`);
  });
});

describe("Mobile relay upload queue sent auto-dismiss", () => {
  it("auto-dismisses only sent items after ~4.5s and never dismisses pending, sending, or failed items", async () => {
    const mobileQueuePath = path.resolve("..", "OtzarSefarimMobile", "src", "lib", "relayUploadQueue.ts");
    if (!fs.existsSync(mobileQueuePath)) return;

    const mod = await import(pathToFileURL(mobileQueuePath).href);
    const { getSentAutoDismissDelayMs, SENT_DISPLAY_TTL_MS } = mod;

    assert.ok(SENT_DISPLAY_TTL_MS >= 4000 && SENT_DISPLAY_TTL_MS <= 5000);

    const now = Date.parse("2026-12-27T12:00:10.000Z");

    // Non-sent statuses must NEVER receive an auto-dismiss delay
    assert.equal(getSentAutoDismissDelayMs({ status: "pending" }, now), null);
    assert.equal(getSentAutoDismissDelayMs({ status: "sending" }, now), null);
    assert.equal(getSentAutoDismissDelayMs({ status: "failed" }, now), null);

    // Sent 1s ago -> ~3.5s remaining
    assert.equal(
      getSentAutoDismissDelayMs({ status: "sent", sentAt: "2026-12-27T12:00:09.000Z" }, now),
      SENT_DISPLAY_TTL_MS - 1000
    );
    // Sent 6s ago -> 0ms (already expired)
    assert.equal(
      getSentAutoDismissDelayMs({ status: "sent", sentAt: "2026-12-27T12:00:04.000Z" }, now),
      0
    );

    // Status strip must clear timers on unmount
    const stripSrc = fs.readFileSync(
      path.resolve("..", "OtzarSefarimMobile", "src", "components", "relay", "RelayUploadStatusStrip.tsx"),
      "utf8"
    );
    assert.ok(stripSrc.includes("window.clearTimeout"));
    assert.ok(stripSrc.includes("getSentAutoDismissDelayMs"));
  });
});
