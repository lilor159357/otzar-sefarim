import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { openDatabase } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import {
  ensureLegacyImportSchema,
  listLegacyImportItems,
  processLegacyVerifyRequest,
  safeMergeLegacyRows,
} from "../server/legacyImport/legacyImportRepo.ts";
import { groupLegacyItemsBySet } from "../shared/torah/legacySetGrouping.ts";
import {
  areLegacyConflictsResolved,
  buildCopiesGapNotice,
  buildLegacyDiffFields,
  canPropagateFieldToSibling,
  decideLegacyClaimAction,
  DEFAULT_LEGACY_PROPAGATE_SELECTION,
  shouldOverwriteLocalLegacyItemFromRemote,
} from "../shared/torah/legacyDiffRules.ts";
import {
  applyLegacyEnrichmentAfterQueueApprove,
  buildLegacySetAiContextPrompt,
  mergePulledLegacyItemsFromFirestore,
} from "../server/legacyImport/legacyAiBridge.ts";

async function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-legacy-set-test-"));
  const db = await openDatabase(path.join(dir, "test.db"));
  initSchemaAndSeed(db);
  ensureLegacyImportSchema(db);
  return {
    db,
    cleanup: () => {
      try { db.close(); } catch {}
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

test("groupLegacyItemsBySet groups >= 2 items sharing (legacy_shelf, set_name) and keeps singletons standalone", () => {
  const grouped = groupLegacyItemsBySet([
    { id: "L-1", legacy_shelf: "א-1", set_name: "תפילה למשה", title: "תפילה למשה", volume: "א", copies: 2, verify_status: "pending" },
    { id: "L-2", legacy_shelf: "א-1", set_name: "תפילה למשה", title: "תפילה למשה", volume: "ב", copies: 1, verify_status: "verified_to_books" },
    { id: "L-3", legacy_shelf: "ב-2", set_name: "תפילה למשה", title: "תפילה למשה", volume: "ג", copies: 1, verify_status: "pending" },
    { id: "L-4", legacy_shelf: "א-1", set_name: "", title: "ספר בודד", copies: 1, verify_status: "pending" },
  ]);
  assert.equal(grouped.length, 3);
  assert.equal(grouped[0].kind, "set");
  if (grouped[0].kind === "set") {
    assert.equal(grouped[0].items.length, 2);
    assert.equal(grouped[0].pendingCount, 1);
    assert.equal(grouped[0].verifiedCount, 1);
    assert.equal(grouped[0].totalCopies, 3);
  }
  assert.equal(grouped[1].kind, "single");
  assert.equal(grouped[2].kind, "single");
});

test("buildLegacyDiffFields protects human_override, warns on verified author/title conflicts, and never auto-reduces copies", () => {
  const rows = buildLegacyDiffFields({
    existing: {
      title: "אוצר התפלות",
      author: "הרב פרומקין",
      publisher: "מכון ישן",
      pub_year: "",
      edition: "ישנה",
      enrich_status: "verified",
      human_override: { publisher: "מכון ישן" },
    },
    extracted: {
      title: "אוצר התפלות",
      author: "מחבר אחר מהצילום",
      publisher: "מכון חדש מהצילום",
      pub_year: "תשפ״ד",
      edition: "מהדורה מורחבת",
    },
    defaultConfidence: "high",
  });

  const authorRow = rows.find((r) => r.field === "author")!;
  assert.equal(authorRow.severity, "conflict_warning");
  assert.equal(authorRow.defaultChoice, "keep_existing");
  assert.equal(authorRow.requiresExplicitDecision, true);

  const pubRow = rows.find((r) => r.field === "publisher")!;
  assert.equal(pubRow.locked, true);
  assert.equal(pubRow.defaultChoice, "keep_existing");

  const yearRow = rows.find((r) => r.field === "pub_year")!;
  assert.equal(yearRow.severity, "fill_missing");
  assert.equal(yearRow.defaultChoice, "use_photo");

  const edRow = rows.find((r) => r.field === "edition")!;
  assert.equal(edRow.severity, "suggest_replace");
  assert.equal(edRow.defaultChoice, "use_photo");

  assert.equal(areLegacyConflictsResolved(rows, {}), false);
  assert.equal(areLegacyConflictsResolved(rows, { author: true }), true);

  const gap = buildCopiesGapNotice(3, 1);
  assert.equal(gap.hasGap, true);
  assert.equal(gap.autoReduced, false);
  assert.match(gap.message, /1.*3/);
});

test("controlled propagation defaults pub_year OFF and never touches forbidden or locked/verified siblings", async () => {
  assert.equal(DEFAULT_LEGACY_PROPAGATE_SELECTION.pub_year, false);
  assert.equal(canPropagateFieldToSibling({ verify_status: "verified_to_books" }, "publisher"), false);
  assert.equal(canPropagateFieldToSibling({ verify_status: "pending", human_override: { author: "ידני" } }, "author"), false);
  assert.equal(canPropagateFieldToSibling({ verify_status: "pending" }, "copies"), false);
  assert.equal(canPropagateFieldToSibling({ verify_status: "pending" }, "volume"), false);
  assert.equal(canPropagateFieldToSibling({ verify_status: "pending" }, "publisher"), true);

  const { db, cleanup } = await makeTempDb();
  try {
    safeMergeLegacyRows(db, [
      { id: "L-10", legacy_shelf: "א-1", set_name: "מנחת אשר", title: "מנחת אשר", volume: "א", copies: 2, author: "מקורי", publisher: "" },
      { id: "L-11", legacy_shelf: "א-1", set_name: "מנחת אשר", title: "מנחת אשר", volume: "ב", copies: 1, author: "", publisher: "" },
      { id: "L-12", legacy_shelf: "א-1", set_name: "מנחת אשר", title: "מנחת אשר", volume: "ג", copies: 1, author: "", publisher: "" },
      { id: "L-13", legacy_shelf: "א-1", set_name: "מנחת אשר", title: "מנחת אשר", volume: "ד", copies: 1, author: "", publisher: "" },
    ]);
    // Lock L-12 publisher via human override, verify L-13 to books
    processLegacyVerifyRequest(db, { request_id: "r_ov", item_id: "L-12", action: "update_fields", publisher: "נעול ידנית" });
    const cab = db.get<{ id: number; code: string }>("SELECT id, code FROM cabinets ORDER BY id ASC LIMIT 1")!;
    processLegacyVerifyRequest(db, { request_id: "r_v", item_id: "L-13", action: "verify", cabinet_id: cab.id, shelf_number: 1, copies: 1 });

    // Set approval matching ONLY L-10 (L-11 stays pending, never deleted!)
    const res = applyLegacyEnrichmentAfterQueueApprove(db, {
      legacySetItemIds: ["L-10", "L-11", "L-12"],
      resolvedFields: { publisher: "מכון חדש", author: "הרב אשר וייס", pub_year: "תשפ״ג" },
      propagateFields: { publisher: true, author: true, category: false, pub_year: false },
      matchedSetItems: [{ legacy_id: "L-10", detected_copies: 1, approved: true }],
      cabinet_id: cab.id,
      cabinet_code: cab.code,
      shelf_number: 2,
    });

    assert.ok(res.updatedLegacyItems.length >= 2);
    const all = listLegacyImportItems(db, { status: "all" }).items;
    const l10 = all.find((x) => x.id === "L-10")!;
    const l11 = all.find((x) => x.id === "L-11")!;
    const l12 = all.find((x) => x.id === "L-12")!;
    const l13 = all.find((x) => x.id === "L-13")!;

    assert.equal(l10.verify_status, "verified_to_books");
    assert.equal(l10.verified_copies, 2); // NEVER auto-reduced from 2 to 1!
    assert.equal(l11.verify_status, "pending"); // unseen remains pending
    assert.equal(l11.publisher, "מכון חדש");
    assert.equal(l11.author, "הרב אשר וייס");
    assert.equal(l11.pub_year, ""); // pub_year off by default
    assert.equal(l12.publisher, "נעול ידנית"); // human_override preserved!
    assert.equal(l12.author, "הרב אשר וייס"); // unlocked field updated
    assert.equal(l13.publisher, ""); // already verified_to_books untouched!

    const prompt = buildLegacySetAiContextPrompt([l11, l12], "מנחת אשר");
    assert.match(prompt, /id=L-11/);
    assert.match(prompt, /שדות_נעולים=\[publisher,author\]/);
  } finally {
    cleanup();
  }
});

test("decideLegacyClaimAction enforces atomic lease ownership & multi-desktop pull merge never downgrades verified", async () => {
  const now = Date.parse("2026-12-22T12:00:00.000Z");
  assert.equal(decideLegacyClaimAction({ existing: {}, myDeviceId: "desk_A", nowMs: now }), "claim");
  assert.equal(
    decideLegacyClaimAction({ existing: { claimed_by: "desk_A", claimed_at: "2026-12-22T11:59:30.000Z" }, myDeviceId: "desk_A", nowMs: now }),
    "proceed"
  );
  assert.equal(
    decideLegacyClaimAction({ existing: { claimed_by: "desk_B", claimed_at: "2026-12-22T11:59:30.000Z" }, myDeviceId: "desk_A", nowMs: now }),
    "skip"
  );
  assert.equal(
    decideLegacyClaimAction({ existing: { claimed_by: "desk_B", claimed_at: "2026-12-22T11:57:00.000Z" }, myDeviceId: "desk_A", nowMs: now }),
    "claim"
  );

  assert.equal(
    shouldOverwriteLocalLegacyItemFromRemote(
      { verify_status: "verified_to_books", updated_at: "2026-12-22T10:00:00.000Z" },
      { verify_status: "pending", updated_at: "2026-12-22T12:00:00.000Z" }
    ),
    false
  );
  assert.equal(
    shouldOverwriteLocalLegacyItemFromRemote(
      { verify_status: "pending", updated_at: "2026-12-22T10:00:00.000Z" },
      { verify_status: "pending", updated_at: "2026-12-22T12:00:00.000Z" }
    ),
    true
  );

  const { db, cleanup } = await makeTempDb();
  try {
    safeMergeLegacyRows(db, [{ id: "L-99", legacy_shelf: "ג-1", title: "מקור מקומי", copies: 1 }], "2026-12-22T10:00:00.000Z");
    const m = mergePulledLegacyItemsFromFirestore(db, [
      { id: "L-99", legacy_shelf: "ג-1", title: "עדכון מרוחק חדש", copies: 1, verify_status: "pending", updated_at: "2026-12-22T12:00:00.000Z" },
      { id: "L-100", legacy_shelf: "ג-1", title: "רשומה חדשה מדסקטופ 1", copies: 2, verify_status: "pending", updated_at: "2026-12-22T12:00:00.000Z" },
    ]);
    assert.equal(m.updated, 1);
    assert.equal(m.inserted, 1);
  } finally {
    cleanup();
  }
});