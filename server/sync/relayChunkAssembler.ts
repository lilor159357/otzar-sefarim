export const DEFAULT_BYTE_CHUNK_TTL_MS = 15 * 60 * 1000;
export const DEFAULT_LEGACY_PART_TTL_MS = 5 * 60 * 1000;

export interface AssembledRelayImage {
  base64: string;
  mimeType: string;
}

export interface RelayAssemblyCompletion {
  groupId: string;
  mode: "byte_v1" | "legacy_part";
  images: AssembledRelayImage[];
  meta: Record<string, unknown>;
}

interface ByteImageBucket {
  byteTotalChunks: number;
  mimeType: string;
  chunks: Map<number, string>;
}

interface StagingGroupEntry {
  groupId: string;
  mode: "byte_v1" | "legacy_part";
  totalImages: number;
  totalLegacyParts: number;
  images: Map<number, ByteImageBucket>;
  legacyParts: Map<number, AssembledRelayImage>;
  meta: Record<string, unknown>;
  lastActivityAt: number;
  ttlMs: number;
  timer: NodeJS.Timeout | null;
}

export interface RelayChunkAssemblerOptions {
  byteChunkTtlMs?: number;
  legacyPartTtlMs?: number;
  now?: () => number;
  onLegacyTimeoutComplete?: (completion: RelayAssemblyCompletion) => void | Promise<void>;
  onAbandonedExpired?: (groupId: string, info: { mode: "byte_v1" | "legacy_part"; receivedParts: number }) => void;
}

function stripBase64Prefix(rawInput: unknown): string {
  const raw = String(rawInput || "").trim();
  if (!raw) return "";
  return raw.includes(",") ? raw.split(",")[1] : raw;
}

function mergeRelayMeta(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  isPrimaryChunk: boolean
): Record<string, unknown> {
  if (isPrimaryChunk) {
    return { ...existing, ...incoming };
  }
  const next = { ...existing };
  for (const [k, v] of Object.entries(incoming)) {
    if (next[k] == null || next[k] === "") {
      if (v != null && v !== "") next[k] = v;
    }
  }
  return next;
}

export function isChunkedRelayPayload(data: Record<string, unknown>): boolean {
  if (typeof data.group_id !== "string" || !data.group_id.trim()) return false;
  if (data.chunk_mode === "byte_v1") return true;
  if (typeof data.byte_total_chunks === "number" && Number.isFinite(data.byte_total_chunks) && data.byte_total_chunks >= 1) {
    return true;
  }
  return typeof data.total_parts === "number" && Number.isFinite(data.total_parts) && data.total_parts > 1;
}

export class RelayChunkAssembler {
  private readonly groups = new Map<string, StagingGroupEntry>();
  private readonly byteChunkTtlMs: number;
  private readonly legacyPartTtlMs: number;
  private readonly now: () => number;
  private readonly onLegacyTimeoutComplete?: (completion: RelayAssemblyCompletion) => void | Promise<void>;
  private readonly onAbandonedExpired?: (
    groupId: string,
    info: { mode: "byte_v1" | "legacy_part"; receivedParts: number }
  ) => void;

  constructor(options?: RelayChunkAssemblerOptions) {
    this.byteChunkTtlMs = Math.max(1_000, options?.byteChunkTtlMs ?? DEFAULT_BYTE_CHUNK_TTL_MS);
    this.legacyPartTtlMs = Math.max(1_000, options?.legacyPartTtlMs ?? DEFAULT_LEGACY_PART_TTL_MS);
    this.now = options?.now ?? (() => Date.now());
    this.onLegacyTimeoutComplete = options?.onLegacyTimeoutComplete;
    this.onAbandonedExpired = options?.onAbandonedExpired;
  }

  public getPendingCount(): number {
    return this.groups.size;
  }

  public hasGroup(groupId: string): boolean {
    return this.groups.has(groupId);
  }

  public clearAll(): void {
    for (const entry of this.groups.values()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
    }
    this.groups.clear();
  }

  public purgeExpired(currentNowMs = this.now()): string[] {
    const removed: string[] = [];
    for (const [groupId, entry] of this.groups.entries()) {
      if (currentNowMs - entry.lastActivityAt >= entry.ttlMs) {
        this.handleGroupExpiry(groupId, entry);
        removed.push(groupId);
      }
    }
    return removed;
  }

  private handleGroupExpiry(groupId: string, entry: StagingGroupEntry): void {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.groups.delete(groupId);

    if (entry.mode === "legacy_part" && entry.legacyParts.size > 0 && this.onLegacyTimeoutComplete) {
      const sorted = Array.from(entry.legacyParts.keys()).sort((a, b) => a - b);
      const images = sorted.map((idx) => entry.legacyParts.get(idx)!).filter((img) => Boolean(img?.base64));
      if (images.length > 0) {
        void this.onLegacyTimeoutComplete({
          groupId,
          mode: "legacy_part",
          images,
          meta: entry.meta,
        });
        return;
      }
    }

    const receivedParts =
      entry.mode === "byte_v1"
        ? Array.from(entry.images.values()).reduce((sum, b) => sum + b.chunks.size, 0)
        : entry.legacyParts.size;
    this.onAbandonedExpired?.(groupId, { mode: entry.mode, receivedParts });
  }

  private scheduleTimer(entry: StagingGroupEntry): void {
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    entry.timer = setTimeout(() => {
      const current = this.groups.get(entry.groupId);
      if (current === entry) {
        this.handleGroupExpiry(entry.groupId, current);
      }
    }, entry.ttlMs);
    if (typeof entry.timer.unref === "function") {
      entry.timer.unref();
    }
  }

  public ingest(data: Record<string, unknown>): {
    handled: boolean;
    completed: RelayAssemblyCompletion | null;
  } {
    if (!isChunkedRelayPayload(data)) {
      return { handled: false, completed: null };
    }

    const groupId = String(data.group_id).trim();
    const isByteMode =
      data.chunk_mode === "byte_v1" ||
      (typeof data.byte_total_chunks === "number" && Number.isFinite(data.byte_total_chunks));

    const mimeType = String(data.mime_type || "image/jpeg");

    if (isByteMode) {
      const imageIndex = Math.max(0, Math.floor(Number(data.image_index) || 0));
      const totalImages = Math.max(1, Math.floor(Number(data.total_images) || 1));
      const byteChunkIndex = Math.max(0, Math.floor(Number(data.byte_chunk_index) || 0));
      const byteTotalChunks = Math.max(1, Math.floor(Number(data.byte_total_chunks) || 1));

      let entry = this.groups.get(groupId);
      if (!entry) {
        entry = {
          groupId,
          mode: "byte_v1",
          totalImages,
          totalLegacyParts: 0,
          images: new Map(),
          legacyParts: new Map(),
          meta: { ...data },
          lastActivityAt: this.now(),
          ttlMs: this.byteChunkTtlMs,
          timer: null,
        };
        this.groups.set(groupId, entry);
      } else {
        entry.totalImages = Math.max(entry.totalImages, totalImages);
        entry.lastActivityAt = this.now();
        entry.meta = mergeRelayMeta(entry.meta, data, imageIndex === 0 && byteChunkIndex === 0);
      }

      const rawSlice = String(data.image_base64 || "");
      const cleanSlice = byteChunkIndex === 0 ? stripBase64Prefix(rawSlice) : rawSlice.trim();
      if (cleanSlice) {
        let bucket = entry.images.get(imageIndex);
        if (!bucket) {
          bucket = {
            byteTotalChunks,
            mimeType,
            chunks: new Map(),
          };
          entry.images.set(imageIndex, bucket);
        } else {
          bucket.byteTotalChunks = Math.max(bucket.byteTotalChunks, byteTotalChunks);
        }
        bucket.chunks.set(byteChunkIndex, cleanSlice);
      }

      this.scheduleTimer(entry);

      if (this.isByteGroupComplete(entry)) {
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        this.groups.delete(groupId);
        const images: AssembledRelayImage[] = [];
        for (let imgIdx = 0; imgIdx < entry.totalImages; imgIdx++) {
          const bucket = entry.images.get(imgIdx)!;
          const parts: string[] = [];
          for (let c = 0; c < bucket.byteTotalChunks; c++) {
            parts.push(bucket.chunks.get(c)!);
          }
          const fullBase64 = stripBase64Prefix(parts.join(""));
          if (fullBase64) {
            images.push({ base64: fullBase64, mimeType: bucket.mimeType || mimeType });
          }
        }
        return {
          handled: true,
          completed: {
            groupId,
            mode: "byte_v1",
            images,
            meta: entry.meta,
          },
        };
      }

      return { handled: true, completed: null };
    }

    // Legacy whole-image multi-part group (`mobgrp-..._p0`, `_p1`, ...)
    const totalParts = Math.max(1, Math.floor(Number(data.total_parts) || 1));
    const partIndex = Math.max(0, Math.floor(Number(data.part_index) || 0));

    let entry = this.groups.get(groupId);
    if (!entry) {
      entry = {
        groupId,
        mode: "legacy_part",
        totalImages: totalParts,
        totalLegacyParts: totalParts,
        images: new Map(),
        legacyParts: new Map(),
        meta: { ...data },
        lastActivityAt: this.now(),
        ttlMs: this.legacyPartTtlMs,
        timer: null,
      };
      this.groups.set(groupId, entry);
    } else {
      entry.totalLegacyParts = Math.max(entry.totalLegacyParts, totalParts);
      entry.lastActivityAt = this.now();
      entry.meta = mergeRelayMeta(entry.meta, data, partIndex === 0);
    }

    const cleanB64 = stripBase64Prefix(data.image_base64);
    if (cleanB64) {
      entry.legacyParts.set(partIndex, { base64: cleanB64, mimeType });
    }

    this.scheduleTimer(entry);

    if (entry.legacyParts.size >= entry.totalLegacyParts) {
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      this.groups.delete(groupId);
      const sorted = Array.from(entry.legacyParts.keys()).sort((a, b) => a - b);
      const images = sorted.map((idx) => entry.legacyParts.get(idx)!).filter((img) => Boolean(img?.base64));
      return {
        handled: true,
        completed: {
          groupId,
          mode: "legacy_part",
          images,
          meta: entry.meta,
        },
      };
    }

    return { handled: true, completed: null };
  }

  private isByteGroupComplete(entry: StagingGroupEntry): boolean {
    if (entry.images.size < entry.totalImages) return false;
    for (let imgIdx = 0; imgIdx < entry.totalImages; imgIdx++) {
      const bucket = entry.images.get(imgIdx);
      if (!bucket) return false;
      if (bucket.chunks.size < bucket.byteTotalChunks) return false;
      for (let c = 0; c < bucket.byteTotalChunks; c++) {
        if (!bucket.chunks.has(c)) return false;
      }
    }
    return true;
  }
}
