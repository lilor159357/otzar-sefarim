import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const mobileLibDir = path.resolve(process.cwd(), "..", "OtzarSefarimMobile", "src", "lib");
const hasSiblingMobile = fs.existsSync(path.join(mobileLibDir, "relayUploadQueue.ts"));

describe("Mobile relay chunking idempotency & non-blocking background upload queue", () => {
  it("keeps clientRelayId deterministic across retries for single_doc, legacy_multi_part, and byte_chunked", async () => {
    if (!hasSiblingMobile) return;
    const {
      buildRelaySendPlan,
      sanitizeClientRelayId,
      SINGLE_DOC_TOTAL_LIMIT_CHARS,
      SINGLE_IMAGE_WHOLE_DOC_LIMIT_CHARS,
    } = await import("../../OtzarSefarimMobile/src/lib/relayChunking.ts");

    assert.equal(sanitizeClientRelayId("mob-123/abc!"), "mob-123abc");

    const smallImg = "a".repeat(1000);
    const fixedId = "mob-fixed-retry-42";
    const s1 = buildRelaySendPlan([smallImg], 1, "x", fixedId);
    const s2 = buildRelaySendPlan([smallImg], 9999, "z", fixedId);
    assert.equal(s1.mode, "single_doc");
    assert.deepEqual(s1, s2);
    if (s1.mode === "single_doc") assert.equal(s1.relayId, fixedId);

    const medImg = "b".repeat(Math.floor(SINGLE_DOC_TOTAL_LIMIT_CHARS / 2) + 50_000);
    const m1 = buildRelaySendPlan([medImg, medImg], 1, "a", fixedId);
    const m2 = buildRelaySendPlan([medImg, medImg], 2, "b", fixedId);
    assert.equal(m1.mode, "legacy_multi_part");
    assert.deepEqual(m1, m2);
    if (m1.mode === "legacy_multi_part") assert.equal(m1.groupId, `${fixedId}-grp`);

    const bigImg = "c".repeat(SINGLE_IMAGE_WHOLE_DOC_LIMIT_CHARS + 120_000);
    const b1 = buildRelaySendPlan([bigImg], 1, "a", fixedId);
    const b2 = buildRelaySendPlan([bigImg], 2, "b", fixedId);
    assert.equal(b1.mode, "byte_chunked");
    assert.deepEqual(b1, b2);
    if (b1.mode === "byte_chunked") assert.equal(b1.groupId, `${fixedId}-byte`);
  });

  it("preserves snapshots, recovers stuck sending->pending, enforces limits, deletes only on success, and retries idempotently", async () => {
    if (!hasSiblingMobile) return;
    const {
      createRelayUploadQueueManager,
      payloadKeyFor,
      RELAY_QUEUE_INDEX_KEY,
    } = await import("../../OtzarSefarimMobile/src/lib/relayUploadQueue.ts");

    const store = new Map<string, unknown>();
    const sawSkipFallback: boolean[] = [];
    const adapter = {
      async get<T>(key: string, opts?: { skipMemoryFallback?: boolean }): Promise<T | null> {
        sawSkipFallback.push(Boolean(opts?.skipMemoryFallback));
        return (store.get(key) as T) ?? null;
      },
      async set<T>(key: string, value: T, opts?: { skipMemoryFallback?: boolean }): Promise<void> {
        sawSkipFallback.push(Boolean(opts?.skipMemoryFallback));
        store.set(key, value);
      },
      async remove(key: string, opts?: { skipMemoryFallback?: boolean }): Promise<void> {
        sawSkipFallback.push(Boolean(opts?.skipMemoryFallback));
        store.delete(key);
      },
    };

    // Seed a stuck "sending" item as if the app was killed mid-upload
    const stuckId = "mob-stuck-1";
    store.set(payloadKeyFor(stuckId), { mainBase64: "STUCK_IMG", extraBase64s: [] });
    store.set(RELAY_QUEUE_INDEX_KEY, [
      {
        id: stuckId,
        createdAt: "2026-12-26T00:00:00.000Z",
        status: "sending",
        attempts: 1,
        lastError: null,
        payloadChars: 9,
        photoCount: 1,
        cabinetSyncId: "cab-sync-1",
        cabinetCode: "א-1",
        shelfNumber: 2,
        setBatchId: "batch-1",
        isShelfSet: false,
        presetSetName: "ש״ס",
        copiesCount: 2,
        shelfMeasuredAt: "2026-12-25T10:00:00.000Z",
        legacyItemId: "leg-99",
        legacySetItemIds: ["leg-99", "leg-100"],
        sourceBookBarcode: "123456",
      },
    ]);

    const mgr = createRelayUploadQueueManager(adapter, { maxBatches: 2, maxChars: 100 });
    const recovered = await mgr.hydrate();
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].status, "pending");
    assert.ok(sawSkipFallback.every(Boolean), "All queue IDB operations must use skipMemoryFallback: true");

    // Enqueue second item (fills maxBatches=2)
    const second = await mgr.enqueue({
      clientRelayId: "mob-second-2",
      mainBase64: "SECOND_IMG",
      extraBase64s: ["EXTRA_1"],
      photoCount: 2,
      cabinetSyncId: "cab-sync-2",
      cabinetCode: "ב-3",
      shelfNumber: 4,
      isShelfSet: true,
      presetSetName: "משנה ברורה",
      titleImagesCount: 1,
      copiesCount: 1,
    });
    assert.equal(second.cabinetCode, "ב-3");
    assert.equal(second.shelfNumber, 4);
    assert.equal(second.isShelfSet, true);
    assert.equal(second.titleImagesCount, 1);

    // Capacity limit refuses 3rd item without deleting existing queued payloads
    await assert.rejects(() =>
      mgr.enqueue({
        mainBase64: "THIRD_IMG",
        extraBase64s: [],
        photoCount: 1,
        cabinetSyncId: null,
        cabinetCode: null,
        shelfNumber: null,
      })
    );
    assert.ok(store.has(payloadKeyFor(stuckId)));
    assert.ok(store.has(payloadKeyFor("mob-second-2")));

    // First flush fails -> keeps payload safely in IDB, stops serial loop
    const seenIds: string[] = [];
    let shouldFail = true;
    const sentEvents: string[] = [];
    const resFail = await mgr.flush({
      isConnected: () => true,
      async sendRelayPhotos(params) {
        seenIds.push(params.clientRelayId);
        assert.equal(params.legacyItemId, "leg-99");
        assert.deepEqual(params.legacySetItemIds, ["leg-99", "leg-100"]);
        assert.equal(params.sourceBookBarcode, "123456");
        if (shouldFail) throw new Error("network timeout");
        return params.clientRelayId;
      },
      onItemSent: (_item, id) => sentEvents.push(id),
    });
    assert.equal(resFail.failed, 1);
    assert.equal(resFail.sent, 0);
    assert.ok(store.has(payloadKeyFor(stuckId)), "Payload must NOT be deleted on failed send");
    assert.equal(mgr.getSnapshot().find((x) => x.id === stuckId)?.status, "failed");

    // Manual retry reuses the EXACT same clientRelayId and deletes payload ONLY after success
    shouldFail = false;
    assert.equal(await mgr.retryItem(stuckId), true);
    const resOk = await mgr.flush({
      isConnected: () => true,
      async sendRelayPhotos(params) {
        seenIds.push(params.clientRelayId);
        return params.clientRelayId;
      },
      onItemSent: (_item, id) => sentEvents.push(id),
    });
    assert.equal(resOk.sent, 2);
    assert.equal(resOk.failed, 0);
    assert.deepEqual(seenIds, [stuckId, stuckId, "mob-second-2"]);
    assert.deepEqual(sentEvents, [stuckId, "mob-second-2"]);
    assert.equal(store.has(payloadKeyFor(stuckId)), false);
    assert.equal(store.has(payloadKeyFor("mob-second-2")), false);
  });
});

describe("Shelf filter disabled/reset guard when no cabinet is selected", () => {
  it("keeps shelf selects disabled with 'בחר ארון קודם' when no cabinet is selected across Desktop, Labels, and Mobile", () => {
    const sidebar = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/components/search/SearchFilterSidebar.tsx"),
      "utf8"
    );
    assert.ok(sidebar.includes("disabled={!activeCabinet || facets.shelfOptions.length === 0}"));
    assert.ok(sidebar.includes("בחר ארון קודם"));

    const labels = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/components/LabelsModule.tsx"),
      "utf8"
    );
    assert.ok(labels.includes('disabled={filterCabinet === "all" || filterCabinet === "__unassigned__" || shelfOptions.length === 0}'));
    assert.ok(labels.includes("בחר ארון קודם"));

    const searchMod = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/components/SearchModule.tsx"),
      "utf8"
    );
    assert.ok(searchMod.includes('if ((cabinetFilter === "all" || cabinetFilter === "unassigned") && shelfFilter !== "all")'));

    if (hasSiblingMobile) {
      const mobileSearch = fs.readFileSync(
        path.resolve(process.cwd(), "..", "OtzarSefarimMobile", "src", "components", "SearchAndMapTab.tsx"),
        "utf8"
      );
      assert.ok(mobileSearch.includes("disabled={!selectedCabinet || facets.shelfOptions.length === 0}"));
      assert.ok(mobileSearch.includes("בחר ארון קודם"));
    }
  });
});
