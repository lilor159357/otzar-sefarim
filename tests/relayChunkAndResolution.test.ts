import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PartMediaResolutionLevel } from "@google/genai";
import {
  DEFAULT_BYTE_CHUNK_TTL_MS,
  RelayChunkAssembler,
  type RelayAssemblyCompletion,
} from "../server/sync/relayChunkAssembler.ts";
import {
  buildImagePartWithResolution,
  resetMediaResolutionCachesForTests,
  runWithMediaResolutionFallback,
} from "../server/ai/mediaResolution.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, "..");
const mobileRoot = path.resolve(desktopRoot, "..", "OtzarSefarimMobile");

describe("RelayChunkAssembler (byte_v1 + legacy compatibility + 15m TTL)", () => {
  it("passes non-chunked single-doc payloads through untouched (handled = false)", () => {
    const assembler = new RelayChunkAssembler();
    const res = assembler.ingest({
      relay_id: "mob-123",
      image_base64: "AAAA",
      created_at: "2026-12-14T00:00:00Z",
    });
    assert.equal(res.handled, false);
    assert.equal(res.completed, null);
    assert.equal(assembler.getPendingCount(), 0);
  });

  it("reassembles out-of-order byte_v1 chunks across multiple images and preserves metadata", () => {
    let nowMs = 1_000_000;
    const assembler = new RelayChunkAssembler({ now: () => nowMs });

    const img0 = "A".repeat(120) + "B".repeat(120) + "C".repeat(60);
    const img1 = "X".repeat(100) + "Y".repeat(100);
    const groupId = "mobbyte-test-outoforder";

    const packets: Array<Record<string, unknown>> = [
      // Image 1 chunk 1 arrives first!
      {
        relay_id: `${groupId}_i1_c1`,
        group_id: groupId,
        chunk_mode: "byte_v1",
        image_index: 1,
        total_images: 2,
        byte_chunk_index: 1,
        byte_total_chunks: 2,
        part_index: 4,
        total_parts: 5,
        image_base64: img1.slice(100),
        mime_type: "image/jpeg",
      },
      // Image 0 chunk 2 arrives next
      {
        relay_id: `${groupId}_i0_c2`,
        group_id: groupId,
        chunk_mode: "byte_v1",
        image_index: 0,
        total_images: 2,
        byte_chunk_index: 2,
        byte_total_chunks: 3,
        part_index: 2,
        total_parts: 5,
        image_base64: img0.slice(240),
        mime_type: "image/jpeg",
      },
      // Image 1 chunk 0 arrives
      {
        relay_id: `${groupId}_i1_c0`,
        group_id: groupId,
        chunk_mode: "byte_v1",
        image_index: 1,
        total_images: 2,
        byte_chunk_index: 0,
        byte_total_chunks: 2,
        part_index: 3,
        total_parts: 5,
        image_base64: img1.slice(0, 100),
        mime_type: "image/jpeg",
      },
      // Image 0 chunk 1 arrives
      {
        relay_id: `${groupId}_i0_c1`,
        group_id: groupId,
        chunk_mode: "byte_v1",
        image_index: 0,
        total_images: 2,
        byte_chunk_index: 1,
        byte_total_chunks: 3,
        part_index: 1,
        total_parts: 5,
        image_base64: img0.slice(120, 240),
        mime_type: "image/jpeg",
      },
      // Primary chunk (0,0) arrives LAST with rich metadata
      {
        relay_id: `${groupId}_i0_c0`,
        group_id: groupId,
        chunk_mode: "byte_v1",
        image_index: 0,
        total_images: 2,
        byte_chunk_index: 0,
        byte_total_chunks: 3,
        part_index: 0,
        total_parts: 5,
        image_base64: "data:image/jpeg;base64," + img0.slice(0, 120),
        mime_type: "image/jpeg",
        preset_set_name: "ש״ס וילנא",
        copies_count: 3,
        is_shelf_set: true,
        title_images_count: 1,
      },
    ];

    for (let i = 0; i < packets.length - 1; i++) {
      const r = assembler.ingest(packets[i]);
      assert.equal(r.handled, true);
      assert.equal(r.completed, null);
    }

    const finalRes = assembler.ingest(packets[packets.length - 1]);
    assert.equal(finalRes.handled, true);
    assert.ok(finalRes.completed, "Expected completion after final out-of-order chunk");
    assert.equal(finalRes.completed.mode, "byte_v1");
    assert.equal(finalRes.completed.images.length, 2);
    assert.equal(finalRes.completed.images[0].base64, img0);
    assert.equal(finalRes.completed.images[1].base64, img1);
    assert.equal(finalRes.completed.meta.preset_set_name, "ש״ס וילנא");
    assert.equal(finalRes.completed.meta.copies_count, 3);
    assert.equal(assembler.getPendingCount(), 0);
    assembler.clearAll();
  });

  it("maintains full backwards compatibility for legacy whole-image mobgrp parts", () => {
    const assembler = new RelayChunkAssembler();
    const r1 = assembler.ingest({
      relay_id: "mobgrp-1_p1",
      group_id: "mobgrp-1",
      part_index: 1,
      total_parts: 2,
      image_base64: "SPINE_IMG_FULL",
      mime_type: "image/jpeg",
    });
    assert.equal(r1.handled, true);
    assert.equal(r1.completed, null);

    const r0 = assembler.ingest({
      relay_id: "mobgrp-1_p0",
      group_id: "mobgrp-1",
      part_index: 0,
      total_parts: 2,
      image_base64: "TITLE_IMG_FULL",
      mime_type: "image/jpeg",
      copies_count: 2,
    });
    assert.equal(r0.handled, true);
    assert.ok(r0.completed);
    assert.equal(r0.completed.mode, "legacy_part");
    assert.deepEqual(
      r0.completed.images.map((x) => x.base64),
      ["TITLE_IMG_FULL", "SPINE_IMG_FULL"]
    );
    assert.equal(r0.completed.meta.copies_count, 2);
    assert.equal(assembler.getPendingCount(), 0);
    assembler.clearAll();
  });

  it("discards abandoned incomplete byte_v1 groups after 15-minute TTL without emitting partial bytes", () => {
    let nowMs = 5_000_000;
    const abandoned: Array<{ groupId: string; receivedParts: number }> = [];
    const legacyFallbacks: RelayAssemblyCompletion[] = [];
    const assembler = new RelayChunkAssembler({
      now: () => nowMs,
      byteChunkTtlMs: DEFAULT_BYTE_CHUNK_TTL_MS,
      onAbandonedExpired: (groupId, info) => {
        abandoned.push({ groupId, receivedParts: info.receivedParts });
      },
      onLegacyTimeoutComplete: (c) => {
        legacyFallbacks.push(c);
      },
    });

    assert.equal(DEFAULT_BYTE_CHUNK_TTL_MS, 15 * 60 * 1000);

    assembler.ingest({
      relay_id: "mobbyte-drop_i0_c0",
      group_id: "mobbyte-drop",
      chunk_mode: "byte_v1",
      image_index: 0,
      total_images: 1,
      byte_chunk_index: 0,
      byte_total_chunks: 3,
      image_base64: "PART_0",
    });

    // At 14m 59s, still waiting
    nowMs += 14 * 60 * 1000 + 59_000;
    assert.deepEqual(assembler.purgeExpired(nowMs), []);
    assert.equal(assembler.getPendingCount(), 1);

    // Activity refreshes TTL
    assembler.ingest({
      relay_id: "mobbyte-drop_i0_c1",
      group_id: "mobbyte-drop",
      chunk_mode: "byte_v1",
      image_index: 0,
      total_images: 1,
      byte_chunk_index: 1,
      byte_total_chunks: 3,
      image_base64: "PART_1",
    });
    nowMs += 10 * 60 * 1000;
    assert.deepEqual(assembler.purgeExpired(nowMs), []);
    assert.equal(assembler.getPendingCount(), 1);

    // After 15m of inactivity since chunk 1, purge cleanly
    nowMs += 5 * 60 * 1000;
    const purged = assembler.purgeExpired(nowMs);
    assert.deepEqual(purged, ["mobbyte-drop"]);
    assert.equal(assembler.getPendingCount(), 0);
    assert.deepEqual(abandoned, [{ groupId: "mobbyte-drop", receivedParts: 2 }]);
    assert.equal(legacyFallbacks.length, 0);
    assembler.clearAll();
  });
});

describe("mediaResolution helper & silent fallback", () => {
  beforeEach(() => {
    resetMediaResolutionCachesForTests();
  });

  it("attaches PartMediaResolutionLevel cleanly per tier", () => {
    const buf = Buffer.from("jpegbytes");
    const ultra = buildImagePartWithResolution({ buffer: buf }, "ultra_high");
    const high = buildImagePartWithResolution({ buffer: buf }, "high");
    const none = buildImagePartWithResolution({ buffer: buf }, "none");

    assert.equal(ultra.mediaResolution?.level, PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH);
    assert.equal(high.mediaResolution?.level, PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH);
    assert.equal(none.mediaResolution, undefined);
  });

  it("falls back silently from ultra_high -> high -> none on unsupported model errors and caches per model", async () => {
    const seenTiers: string[] = [];
    const { response, usedTier } = await runWithMediaResolutionFallback({
      modelName: "gemini-test-lite",
      maxDesiredTier: "ultra_high",
      execute: async (capTier) => {
        seenTiers.push(capTier);
        if (capTier === "ultra_high") {
          throw new Error("400 INVALID_ARGUMENT: MEDIA_RESOLUTION_ULTRA_HIGH not supported on this model");
        }
        if (capTier === "high") {
          throw new Error("400 INVALID_ARGUMENT: Unknown name media_resolution on Part");
        }
        return { ok: true };
      },
    });

    assert.deepEqual(seenTiers, ["ultra_high", "high", "none"]);
    assert.equal(usedTier, "none");
    assert.deepEqual(response, { ok: true });

    // Second call on the same model goes straight to "none" without wasted retries
    const secondSeen: string[] = [];
    await runWithMediaResolutionFallback({
      modelName: "gemini-test-lite",
      maxDesiredTier: "ultra_high",
      execute: async (capTier) => {
        secondSeen.push(capTier);
        return { ok: true };
      },
    });
    assert.deepEqual(secondSeen, ["none"]);
  });

  it("does not swallow quota (429) or timeout errors as mediaResolution rejections", async () => {
    await assert.rejects(
      () =>
        runWithMediaResolutionFallback({
          modelName: "gemini-3.8-flash",
          maxDesiredTier: "ultra_high",
          execute: async () => {
            throw new Error("429 RESOURCE_EXHAUSTED: Quota exceeded");
          },
        }),
      /RESOURCE_EXHAUSTED/
    );
  });
});

if (fs.existsSync(path.join(mobileRoot, "src", "lib", "relayChunking.ts"))) {
  describe("Mobile <-> Desktop round-trip chunking & rotated shelf-spine highResHorizontal parity", () => {
    it("splits >760K images via buildRelaySendPlan and reassembles byte-identically on Desktop", async () => {
      const modUrl = pathToFileURL(path.join(mobileRoot, "src", "lib", "relayChunking.ts")).href;
      const { buildRelaySendPlan, BYTE_CHUNK_SIZE_CHARS } = await import(modUrl);

      const titleImg = "T".repeat(420_000);
      const hugeSpineImg = "S".repeat(1_850_000);
      const plan = buildRelaySendPlan([titleImg, hugeSpineImg], 1700000000000, "rnd01");
      assert.equal(plan.mode, "byte_chunked");
      assert.equal(plan.docs.length, 4); // 1 chunk for title, 3 chunks for 1.85M spine
      for (const doc of plan.docs) {
        assert.ok(doc.imageBase64Slice.length > 0);
        assert.ok(doc.imageBase64Slice.length <= BYTE_CHUNK_SIZE_CHARS);
        assert.ok(doc.imageBase64Slice.length <= 900_000);
      }

      // Shuffle delivery order and feed to Desktop RelayChunkAssembler
      const shuffled = [...plan.docs].reverse();
      const assembler = new RelayChunkAssembler();
      let completed: RelayAssemblyCompletion | null = null;
      for (const spec of shuffled) {
        const res = assembler.ingest({
          relay_id: spec.docId,
          group_id: spec.groupId,
          chunk_mode: spec.chunkMode,
          image_index: spec.imageIndex,
          total_images: spec.totalImages,
          byte_chunk_index: spec.byteChunkIndex,
          byte_total_chunks: spec.byteTotalChunks,
          part_index: spec.partIndex,
          total_parts: spec.totalParts,
          image_base64: spec.imageBase64Slice,
          mime_type: "image/jpeg",
          is_shelf_set: true,
          title_images_count: 1,
        });
        if (res.completed) completed = res.completed;
      }

      assert.ok(completed);
      assert.equal(completed.images.length, 2);
      assert.equal(completed.images[0].base64, titleImg);
      assert.equal(completed.images[1].base64, hugeSpineImg);
      assembler.clearAll();
    });

    it("preserves highResHorizontal=true and high-res spine budget for shelf-spine items (even when rotated)", async () => {
      const icUrl = pathToFileURL(path.join(mobileRoot, "src", "lib", "imageCompress.ts")).href;
      const { resolveBatchItemCompressionPlan } = await import(icUrl);

      // Case 1: explicit shelf-spine slot (e.g. rotated item sent in shelf-set)
      const spinePlan = resolveBatchItemCompressionPlan({
        item: { slot: "shelf-spine", highResHorizontal: true },
        index: 1,
        safeTitleCount: 1,
        isShelfSet: true,
        profile: "auto_smart",
      });
      assert.equal(spinePlan.slot, "shelf-spine");
      assert.equal(spinePlan.highResHorizontal, true);
      assert.ok(spinePlan.steps[0].maxDim >= 3000);
      assert.ok(spinePlan.maxBytesB64 >= 2_000_000);

      // Case 2: legacy item without slot metadata at spine index in shelf-set
      const inferredSpinePlan = resolveBatchItemCompressionPlan({
        item: {},
        index: 2,
        safeTitleCount: 1,
        isShelfSet: true,
        profile: "ultra_sharp",
      });
      assert.equal(inferredSpinePlan.slot, "shelf-spine");
      assert.equal(inferredSpinePlan.highResHorizontal, true);
      assert.equal(inferredSpinePlan.steps[0].maxDim, 3200);

      // Case 3: title page keeps standard cover sharpness
      const titlePlan = resolveBatchItemCompressionPlan({
        item: { slot: "shelf-title", highResHorizontal: false },
        index: 0,
        safeTitleCount: 1,
        isShelfSet: true,
        profile: "auto_smart",
      });
      assert.equal(titlePlan.slot, "shelf-title");
      assert.equal(titlePlan.highResHorizontal, false);
      assert.equal(titlePlan.steps[0].maxDim, 2000);
    });
  });
}
