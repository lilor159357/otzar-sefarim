import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { openDatabase, type DbClient } from "../server/db/adapter.ts";
import { initSchemaAndSeed } from "../server/db/schema.ts";
import { issueAdminToken, revokeAdminToken } from "../server/auth/adminAuth.ts";
import { registerCatalogAiRoutes } from "../server/routes/catalogAi.ts";
import { registerCsvPatchRoutes } from "../server/routes/csvPatch.ts";
import { fallbackT } from "../shared/strings/engine.ts";
import {
  DEFAULT_CASCADING_FILTER_STATE,
  computeCascadingFacets,
  matchesSearchableSelectOption,
  normalizeSearchableSelectQuery,
  reconcileCascadingFilterChange,
  type FacetBookItem,
  type FacetCabinetDef,
} from "../shared/torah/cascadingFilters.ts";
import {
  hasShelfSetRowContent,
  normalizeShelfSetVolumeRow,
  resolveShelfSetBookTitle,
  selectApprovableShelfSetRows,
} from "../shared/torah/shelfSetRows.ts";

describe("SearchableSelect Hebrew normalization", () => {
  it("matches across gershayim, geresh, niqqud, hyphens, and maqqef", () => {
    assert.equal(normalizeSearchableSelectQuery('רש״י'), "רשי");
    assert.equal(matchesSearchableSelectOption("רש״י", "רשי"), true);
    assert.equal(matchesSearchableSelectOption("שו״ת יביע אומר", 'שו"ת יביע'), true);
    assert.equal(matchesSearchableSelectOption("שו״ת יביע אומר", "שות יביע"), true);
    assert.equal(matchesSearchableSelectOption("שֻׁלְחָן עָרוּךְ", "שולחן ערוך"), true);
    assert.equal(matchesSearchableSelectOption("בית־הבחירה למאירי", "בית הבחירה"), true);
    assert.equal(matchesSearchableSelectOption("ארון א1 · הלכה ופוסקים", "הלכה", "א1"), true);
    assert.equal(matchesSearchableSelectOption("משנה ברורה", "גמרא"), false);
  });
});

describe("Leave-One-Out Cascading Faceted Filters & Auto-Reset", () => {
  const cabinets: FacetCabinetDef[] = [
    { key: "cab1", code: "א1", mainSubject: "הלכה", shelvesCount: 4 },
    { key: "cab2", code: "ב1", mainSubject: "אמונה ומחשבה", shelvesCount: 4 },
  ];

  const items: FacetBookItem<{ id: number }>[] = [
    {
      raw: { id: 1 },
      cabinetKey: "cab1",
      shelfKey: "1",
      setName: "פניני הלכה",
      hasSet: true,
      hasMissingVolumes: true,
      authors: [{ key: "מלמד", label: "הרב אליעזר מלמד" }],
      isMultiAuthor: false,
      publisher: "הר ברכה",
      format: "רגיל",
      categories: ["הלכה"],
      status: "available",
      aiCsvStatus: "checked",
    },
    {
      raw: { id: 2 },
      cabinetKey: "cab1",
      shelfKey: "2",
      setName: "פניני הלכה",
      hasSet: true,
      hasMissingVolumes: true,
      authors: [{ key: "מלמד", label: "הרב אליעזר מלמד" }],
      isMultiAuthor: false,
      publisher: "הר ברכה",
      format: "רגיל",
      categories: ["הלכה"],
      status: "borrowed",
      aiCsvStatus: "unchecked",
    },
    {
      raw: { id: 3 },
      cabinetKey: "cab2",
      shelfKey: "1",
      setName: "אורות",
      hasSet: true,
      hasMissingVolumes: false,
      authors: [{ key: "קוק", label: "הראי״ה קוק" }],
      isMultiAuthor: false,
      publisher: "מוסד הרב קוק",
      format: "רגיל",
      categories: ["מחשבה"],
      status: "available",
      aiCsvStatus: "checked",
    },
    {
      raw: { id: 4 },
      cabinetKey: "cab2",
      shelfKey: "3",
      setName: "",
      hasSet: false,
      hasMissingVolumes: false,
      authors: [{ key: "קוק", label: "הראי״ה קוק" }],
      isMultiAuthor: false,
      publisher: "מוסד הרב קוק",
      format: "כיס",
      categories: ["הלכה", "מחשבה"],
      status: "available",
      aiCsvStatus: "unchecked",
    },
  ];

  it("computes Leave-One-Out counts and shelf options scoped to selected cabinet", () => {
    const state = {
      ...DEFAULT_CASCADING_FILTER_STATE,
      cabinet: "cab1",
    };
    const res = computeCascadingFacets(items, state, cabinets);

    // Filtered items -> only cab1 (2 books)
    assert.equal(res.filteredItems.length, 2);
    // Cabinet options omit cabinet filter -> both cab1 (2) and cab2 (2) stay selectable!
    assert.equal(res.cabinetOptions.length, 2);
    assert.equal(res.cabinetOptions.find((c) => c.value === "cab1")?.count, 2);
    assert.equal(res.cabinetOptions.find((c) => c.value === "cab2")?.count, 2);
    // Shelf options scoped to cab1 include full 1..shelvesCount with (0) on empty shelves
    assert.deepEqual(
      res.shelfOptions.map((s) => ({ value: s.value, count: s.count })),
      [
        { value: "1", count: 1 },
        { value: "2", count: 1 },
        { value: "3", count: 0 },
        { value: "4", count: 0 },
      ]
    );
    // Specific sets narrowed to cab1 only
    assert.deepEqual(
      res.specificSetOptions.map((s) => ({ value: s.value, count: s.count })),
      [{ value: "פניני הלכה", count: 2 }]
    );
    // Authors narrowed to cab1 only
    assert.deepEqual(
      res.authorOptions.opts.map((a) => ({ value: a.value, count: a.count })),
      [{ value: "מלמד", count: 2 }]
    );
  });

  it("auto-resets invalid filters with labels while keeping compatible ones", () => {
    const startState = {
      ...DEFAULT_CASCADING_FILTER_STATE,
      cabinet: "cab1",
      shelf: "2",
      specificSet: "פניני הלכה",
      author: "מלמד",
      category: "הלכה", // also exists in cab2 (item 4)!
    };

    const { nextState, resetDimensions, resetLabels } = reconcileCascadingFilterChange(
      items,
      startState,
      "cabinet",
      "cab2",
      {
        shelf: "מדף",
        specificSet: "סט ספציפי",
        author: "מחבר",
        category: "קטגוריה",
      }
    );

    assert.equal(nextState.cabinet, "cab2");
    assert.equal(nextState.shelf, "all");
    assert.equal(nextState.specificSet, "all");
    assert.equal(nextState.author, "all");
    // Category "הלכה" is STILL valid in cab2 (item 4) so it stays intact!
    assert.equal(nextState.category, "הלכה");
    assert.ok(resetDimensions.includes("shelf"));
    assert.ok(resetDimensions.includes("specificSet"));
    assert.ok(resetDimensions.includes("author"));
    assert.ok(resetLabels.includes("מדף"));
    assert.ok(resetLabels.includes("סט ספציפי"));
    assert.ok(resetLabels.includes("מחבר"));
  });

  it("keeps empty cabinets (count=0) ordered after populated ones and exposes all 1..N shelves + extra roof shelves", () => {
    const extCabinets: FacetCabinetDef[] = [
      { key: "emptyA", code: "א0", mainSubject: "ריק ראשון" }, // default shelvesCount -> 5
      ...cabinets,
      { key: "emptyB", code: "ג1", mainSubject: "ריק אחרון", shelvesCount: 3 },
    ];
    const withRoofItems: FacetBookItem<{ id: number }>[] = [
      ...items,
      {
        raw: { id: 5 },
        cabinetKey: "cab1",
        shelfKey: "5", // roof shelf above cab1.shelvesCount (4)
        setName: "",
        hasSet: false,
        hasMissingVolumes: false,
        authors: [],
        isMultiAuthor: false,
        publisher: "",
        format: "",
        categories: [],
        status: "available",
        aiCsvStatus: "unchecked",
      },
    ];

    const res = computeCascadingFacets(
      withRoofItems,
      { ...DEFAULT_CASCADING_FILTER_STATE, cabinet: "cab1" },
      extCabinets
    );

    // Populated cabinets first in original order (cab1, cab2), then empty cabinets in original order (emptyA, emptyB)
    assert.deepEqual(
      res.cabinetOptions.map((c) => ({ value: c.value, count: c.count })),
      [
        { value: "cab1", count: 3 },
        { value: "cab2", count: 2 },
        { value: "emptyA", count: 0 },
        { value: "emptyB", count: 0 },
      ]
    );

    // Shelves include 1..4 plus roof shelf 5
    assert.deepEqual(
      res.shelfOptions.map((s) => ({ value: s.value, count: s.count })),
      [
        { value: "1", count: 1 },
        { value: "2", count: 1 },
        { value: "3", count: 0 },
        { value: "4", count: 0 },
        { value: "5", count: 1 },
      ]
    );

    // Selecting emptyA shows default 5 empty shelves and keeps emptyA selected with 0 filtered items
    const afterEmptyCab = reconcileCascadingFilterChange(
      withRoofItems,
      DEFAULT_CASCADING_FILTER_STATE,
      "cabinet",
      "emptyA"
    );
    assert.equal(afterEmptyCab.nextState.cabinet, "emptyA");
    const emptyCabRes = computeCascadingFacets(withRoofItems, afterEmptyCab.nextState, extCabinets);
    assert.equal(emptyCabRes.filteredItems.length, 0);
    assert.deepEqual(
      emptyCabRes.shelfOptions.map((s) => ({ value: s.value, count: s.count })),
      [
        { value: "1", count: 0 },
        { value: "2", count: 0 },
        { value: "3", count: 0 },
        { value: "4", count: 0 },
        { value: "5", count: 0 },
      ]
    );

    // Selecting an empty shelf inside cab1 keeps BOTH cabinet="cab1" AND shelf="3" selected
    const afterEmptyShelf = reconcileCascadingFilterChange(
      withRoofItems,
      { ...DEFAULT_CASCADING_FILTER_STATE, cabinet: "cab1" },
      "shelf",
      "3"
    );
    assert.equal(afterEmptyShelf.nextState.cabinet, "cab1");
    assert.equal(afterEmptyShelf.nextState.shelf, "3");
    const emptyShelfRes = computeCascadingFacets(withRoofItems, afterEmptyShelf.nextState, extCabinets);
    assert.equal(emptyShelfRes.filteredItems.length, 0);
  });

  it("exposes shelf options when cabinet is all and filters/narrows cleanly", () => {
    const allCabState = { ...DEFAULT_CASCADING_FILTER_STATE, shelf: "1" };
    const res = computeCascadingFacets(items, allCabState, cabinets);
    // Books 1 (cab1 shelf 1) and 3 (cab2 shelf 1) match
    assert.equal(res.filteredItems.length, 2);
    assert.deepEqual(
      res.shelfOptions.map((s) => ({ value: s.value, count: s.count })),
      [
        { value: "1", count: 2 },
        { value: "2", count: 1 },
        { value: "3", count: 1 },
        { value: "4", count: 0 },
        { value: "5", count: 0 },
      ]
    );

    // Narrowing from all+shelf="1" to cab1 keeps shelf="1" because cab1 has shelf 1 books
    const narrowedMatch = reconcileCascadingFilterChange(items, allCabState, "cabinet", "cab1", {
      shelf: "מדף",
    });
    assert.equal(narrowedMatch.nextState.cabinet, "cab1");
    assert.equal(narrowedMatch.nextState.shelf, "1");

    // Narrowing from all+shelf="2" to cab2 resets shelf because cab2 only has shelves 1 and 3
    const narrowedMismatch = reconcileCascadingFilterChange(
      items,
      { ...DEFAULT_CASCADING_FILTER_STATE, shelf: "2" },
      "cabinet",
      "cab2",
      { shelf: "מדף" }
    );
    assert.equal(narrowedMismatch.nextState.cabinet, "cab2");
    assert.equal(narrowedMismatch.nextState.shelf, "all");
    assert.ok(narrowedMismatch.resetDimensions.includes("shelf"));

    // Unassigned cabinet exposes no shelf options
    const unassignedRes = computeCascadingFacets(
      items,
      { ...DEFAULT_CASCADING_FILTER_STATE, cabinet: "unassigned" },
      cabinets
    );
    assert.deepEqual(unassignedRes.shelfOptions, []);
  });
});

describe("Volume-optional shelf-set row validation & clean title builder", () => {
  it("accepts rows without volume when title, sub_series, coverage_range, or notes exist", () => {
    assert.equal(hasShelfSetRowContent({ volume: "" }), false);
    assert.equal(hasShelfSetRowContent({ volume: "", title: "שבת ומועדים" }), true);
    assert.equal(hasShelfSetRowContent({ volume: "", sub_series: "בראשית" }), true);
    assert.equal(hasShelfSetRowContent({ volume: "", coverage_range: "סימנים א׳–ל׳" }), true);
    assert.equal(hasShelfSetRowContent({ volume: "", notes: "כרך מבוא" }), true);

    const rows = [
      { title: "ספר השבת", volume: "" },
      { title: "", volume: "" },
      { title: "", sub_series: "חגי ישראל", volume: "" },
    ];
    assert.equal(selectApprovableShelfSetRows(rows, "סדרת מועדים").length, 2);
  });

  it("builds distinct clean titles without trailing dashes or empty parentheses", () => {
    assert.equal(
      resolveShelfSetBookTitle({
        rowTitle: "הלכות שבת",
        setName: "פניני הלכה",
        baseTitle: "פניני הלכה",
        volume: "",
      }),
      "הלכות שבת"
    );

    assert.equal(
      resolveShelfSetBookTitle({
        rowTitle: "",
        setName: "תלמוד בבלי",
        baseTitle: "תלמוד בבלי",
        subSeries: "מסכת ביצה",
        volume: "",
      }),
      "תלמוד בבלי - מסכת ביצה"
    );

    assert.equal(
      resolveShelfSetBookTitle({
        rowTitle: "",
        setName: "שו״ת",
        baseTitle: "שו״ת",
        coverageRange: "סימנים א׳–ל׳",
        volume: "",
      }),
      "שו״ת - סימנים א׳–ל׳"
    );

    assert.equal(
      resolveShelfSetBookTitle({
        rowTitle: "",
        setName: "הגות",
        baseTitle: "הגות",
        notes: "דרשות",
        volume: "",
      }),
      "הגות - דרשות"
    );
  });

  it("cleans duplicate row title === sub_series/set_name and strips leading sub_series from volume", () => {
    const dupSub = normalizeShelfSetVolumeRow(
      {
        title: "נשים נזיקין",
        sub_series: "נשים נזיקין",
        volume: "",
        set_global_number: 5,
      },
      { setName: "משנה מבוארת", baseTitle: "משנה מבוארת" }
    );
    assert.equal(dupSub.title, "");
    assert.equal(dupSub.sub_series, "נשים נזיקין");
    assert.equal(dupSub.set_global_number, 5);
    assert.equal(
      resolveShelfSetBookTitle({
        rowTitle: "נשים נזיקין",
        subSeries: "נשים נזיקין",
        setName: "משנה מבוארת",
        baseTitle: "משנה מבוארת",
        volume: "",
      }),
      "משנה מבוארת - נשים נזיקין"
    );

    const prefixedVol = normalizeShelfSetVolumeRow(
      {
        title: "מועד חלק א׳",
        sub_series: "מועד",
        volume: "מועד חלק א׳",
        set_global_number: 3,
      },
      { setName: "משנה מבוארת", baseTitle: "משנה מבוארת" }
    );
    assert.equal(prefixedVol.title, "");
    assert.equal(prefixedVol.sub_series, "מועד");
    assert.equal(prefixedVol.volume, "חלק א׳");
    assert.equal(prefixedVol.set_global_number, 3);
    assert.equal(
      resolveShelfSetBookTitle({
        rowTitle: prefixedVol.title,
        subSeries: prefixedVol.sub_series,
        setName: "משנה מבוארת",
        baseTitle: "משנה מבוארת",
        volume: prefixedVol.volume,
      }),
      "משנה מבוארת - מועד (חלק א׳)"
    );

    const dupSetName = normalizeShelfSetVolumeRow(
      {
        title: "משנה מבוארת",
        sub_series: "זרעים",
        volume: "חלק א׳",
        set_global_number: 0,
      },
      { setName: "משנה מבוארת" }
    );
    assert.equal(dupSetName.title, "");
    assert.equal(dupSetName.set_global_number, null);
  });
});

describe("Shelf-set approval & smart-meta integration with empty volumes", () => {
  let tmpDir = "";
  let db: DbClient;
  let server: ReturnType<express.Express["listen"]>;
  let baseUrl = "";
  let adminToken = "";
  let cabId = 0;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "otzar-cascading-shelf-"));
    db = await openDatabase(path.join(tmpDir, "test.db"));
    initSchemaAndSeed(db);
    adminToken = issueAdminToken();

    const app = express();
    app.use(express.json({ limit: "5mb" }));
    registerCatalogAiRoutes(app, db, tmpDir, () => {}, fallbackT);
    registerCsvPatchRoutes(app, db, tmpDir, () => {}, fallbackT);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const cab = db.get<{ id: number }>("SELECT id FROM cabinets WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1");
    assert.ok(cab);
    cabId = cab.id;
  });

  after(async () => {
    revokeAdminToken(adminToken);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("saves multiple rows in the same set with empty volume as separate independent books", async () => {
    const imgPath = path.join(tmpDir, "dummy.jpg");
    fs.writeFileSync(imgPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const now = new Date().toISOString();
    const ins = db.run(
      `INSERT INTO ai_catalog_queue (image_path, extra_images_json, is_shelf_set, processing_status, approval_status, created_at)
       VALUES (?, '[]', 1, 'done', 'pending', ?)`,
      imgPath,
      now
    );
    const queueId = Number(ins.lastInsertRowid);

    const res = await fetch(`${baseUrl}/api/ai-queue/${queueId}/approve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-token": adminToken,
      },
      body: JSON.stringify({
        // Simulates useAiReviewQueue sending top-level title = set_name fallback
        title: "סדרת המחשבה",
        titles: ["סדרת המחשבה"],
        set_name: "סדרת המחשבה",
        authors: ["הרב דוגמא"],
        author: "הרב דוגמא",
        publisher: "מכון המחשבה",
        category: "מחשבה",
        categories: ["מחשבה"],
        cabinet_id: cabId,
        shelf_number: 2,
        status: "available",
        volumes: [
          { title: "שמחה בעבודה", volume: "", copiesCount: 1 },
          { title: "", sub_series: "האמונה והביטחון", volume: "", copiesCount: 1 },
          { title: "", sub_series: "", coverage_range: "סימנים א׳–ל׳", volume: "", copiesCount: 2 },
          { title: "", sub_series: "", coverage_range: "", volume: "", notes: "מוסר יומי", copiesCount: 1 },
        ],
      }),
    });
    assert.equal(res.ok, true);
    const body = (await res.json()) as { ok: boolean; barcodes: string[] };
    assert.equal(body.ok, true);
    // 1 + 1 + 2 + 1 = 5 independent books saved (zero merged, zero skipped)
    assert.equal(body.barcodes.length, 5);

    const saved = db.all<{
      barcode: string;
      title: string;
      set_name: string;
      sub_series: string;
      volume: string;
      coverage_range: string;
      notes: string;
    }>(
      `SELECT barcode, title, set_name, sub_series, volume, coverage_range, notes
       FROM books WHERE deleted_at IS NULL AND set_name = 'סדרת המחשבה' ORDER BY barcode ASC`
    );
    assert.equal(saved.length, 5);
    assert.ok(saved.every((b) => b.volume === ""));
    assert.deepEqual(
      saved.map((b) => b.title),
      [
        "שמחה בעבודה",
        "סדרת המחשבה - האמונה והביטחון",
        "סדרת המחשבה - סימנים א'-ל'",
        "סדרת המחשבה - סימנים א'-ל'",
        "סדרת המחשבה - מוסר יומי",
      ]
    );

    // Verify /api/export/smart-meta returns per-cabinet counts & cabinetIds on sets
    const metaRes = await fetch(`${baseUrl}/api/export/smart-meta`, {
      headers: { "x-admin-token": adminToken },
    });
    assert.equal(metaRes.ok, true);
    const meta = (await metaRes.json()) as {
      cabinets: Array<{ id: number; count?: number }>;
      sets: Array<{ set_name: string; count: number; cabinetIds?: number[]; countsByCabinet?: Record<string, number> }>;
    };
    const foundSet = meta.sets.find((s) => s.set_name === "סדרת המחשבה");
    assert.ok(foundSet);
    assert.equal(foundSet.count, 5);
    assert.ok(foundSet.cabinetIds?.includes(cabId));
    assert.equal(foundSet.countsByCabinet?.[String(cabId)], 5);
  });

  it("strips unreadable spine placeholders like 'לא ידוע' or 'שדרה קרועה' from volume into notes", async () => {
    const { normalizeShelfSetVolumeRow, resolveShelfSetBookTitle } = await import("../shared/torah/shelfSetRows.ts");

    const rowGeneric = normalizeShelfSetVolumeRow({
      title: "",
      sub_series: "נשים",
      volume: "לא ידוע",
      notes: "",
    });
    assert.equal(rowGeneric.volume, "");
    assert.equal(rowGeneric.notes, "השדרה אינה קריאה / חסרה");

    const rowWithExistingNote = normalizeShelfSetVolumeRow({
      title: "",
      sub_series: "נשים",
      volume: "לא ידוע",
      notes: "השדרה קרועה וחסרה",
    });
    assert.equal(rowWithExistingNote.volume, "");
    assert.equal(rowWithExistingNote.notes, "השדרה קרועה וחסרה");

    const rowPhysicalInVolume = normalizeShelfSetVolumeRow({
      title: "",
      sub_series: "",
      volume: "השדרה קרועה וחסרה",
      notes: "",
    });
    assert.equal(rowPhysicalInVolume.volume, "");
    assert.equal(rowPhysicalInVolume.notes, "השדרה קרועה וחסרה");

    const rowQuestionMark = normalizeShelfSetVolumeRow({
      title: "לא ידוע",
      sub_series: "",
      volume: "?",
      notes: "",
    });
    assert.equal(rowQuestionMark.title, "");
    assert.equal(rowQuestionMark.volume, "");
    assert.equal(rowQuestionMark.notes, "השדרה אינה קריאה / חסרה");

    const resolvedTitle = resolveShelfSetBookTitle({
      setName: "סט בדיקה",
      subSeries: "",
      volume: "לא ידוע",
      notes: "השדרה קרועה וחסרה",
    });
    assert.equal(resolvedTitle, "סט בדיקה - השדרה קרועה וחסרה");
  });
});
