import { PartMediaResolutionLevel, type Part } from "@google/genai";

export type MediaResolutionTier = "ultra_high" | "high" | "none";

const TIER_RANK: Record<MediaResolutionTier, number> = {
  none: 0,
  high: 1,
  ultra_high: 2,
};

const RANK_TO_TIER: MediaResolutionTier[] = ["none", "high", "ultra_high"];

export function toPartMediaResolutionLevel(
  tier: MediaResolutionTier
): PartMediaResolutionLevel | undefined {
  if (tier === "ultra_high") return PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH;
  if (tier === "high") return PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH;
  return undefined;
}

export function clampResolutionTier(
  desired: MediaResolutionTier,
  cap: MediaResolutionTier
): MediaResolutionTier {
  const rank = Math.min(TIER_RANK[desired], TIER_RANK[cap]);
  return RANK_TO_TIER[rank] ?? "none";
}

export function stepDownResolutionTier(current: MediaResolutionTier): MediaResolutionTier | null {
  if (current === "ultra_high") return "high";
  if (current === "high") return "none";
  return null;
}

export function buildImagePartWithResolution(
  img: { buffer: Buffer; mimeType?: string },
  tier: MediaResolutionTier
): Part {
  const level = toPartMediaResolutionLevel(tier);
  return {
    inlineData: {
      mimeType: img.mimeType || "image/jpeg",
      data: img.buffer.toString("base64"),
    },
    ...(level ? { mediaResolution: { level } } : {}),
  };
}

export function isMediaResolutionRejectionError(err: unknown): boolean {
  const anyErr = err as { status?: number; code?: number | string; message?: string } | null;
  const msg = String(anyErr?.message || err || "").toLowerCase();
  if (!msg) return false;

  // Never hijack quota, auth, timeout, abort, or network failures
  if (
    msg.includes("429") ||
    msg.includes("quota") ||
    msg.includes("resource_exhausted") ||
    msg.includes("api_key") ||
    msg.includes("api key") ||
    msg.includes("permission_denied") ||
    msg.includes("unauthorized") ||
    msg.includes("aborted") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("fetch failed")
  ) {
    return false;
  }

  const mentionsMediaRes =
    msg.includes("media_resolution") ||
    msg.includes("mediaresolution") ||
    msg.includes("ultra_high") ||
    msg.includes("part.media_resolution");
  if (mentionsMediaRes) return true;

  const isBadArg =
    anyErr?.status === 400 ||
    msg.includes("invalid_argument") ||
    msg.includes("bad request") ||
    msg.includes("unknown name") ||
    msg.includes("cannot find field");
  if (isBadArg && (msg.includes("resolution") || msg.includes("unsupported"))) {
    return true;
  }
  return false;
}

const unsupportedTiersByModel = new Map<string, Set<MediaResolutionTier>>();
const loggedActiveModelTiers = new Set<string>();
const loggedFallbackModelTiers = new Set<string>();

export function resetMediaResolutionCachesForTests(): void {
  unsupportedTiersByModel.clear();
  loggedActiveModelTiers.clear();
  loggedFallbackModelTiers.clear();
}

export function getInitialCapTierForModel(
  modelName: string,
  maxDesiredTier: MediaResolutionTier
): MediaResolutionTier {
  const unsupported = unsupportedTiersByModel.get(modelName);
  let tier: MediaResolutionTier = maxDesiredTier;
  while (tier !== "none" && unsupported?.has(tier)) {
    const next = stepDownResolutionTier(tier);
    if (!next) return "none";
    tier = next;
  }
  return tier;
}

export async function runWithMediaResolutionFallback<T>(params: {
  modelName: string;
  maxDesiredTier: MediaResolutionTier;
  execute: (capTier: MediaResolutionTier) => Promise<T>;
}): Promise<{ response: T; usedTier: MediaResolutionTier }> {
  let activeCap = getInitialCapTierForModel(params.modelName, params.maxDesiredTier);

  while (true) {
    try {
      const response = await params.execute(activeCap);
      if (activeCap !== "none") {
        const logKey = `${params.modelName}:${activeCap}`;
        if (!loggedActiveModelTiers.has(logKey)) {
          loggedActiveModelTiers.add(logKey);
          const levelName = toPartMediaResolutionLevel(activeCap) ?? activeCap;
          console.info(`[AI] mediaResolution=${levelName} active on model ${params.modelName}`);
        }
      }
      return { response, usedTier: activeCap };
    } catch (err) {
      const nextTier = stepDownResolutionTier(activeCap);
      if (activeCap !== "none" && nextTier !== null && isMediaResolutionRejectionError(err)) {
        let set = unsupportedTiersByModel.get(params.modelName);
        if (!set) {
          set = new Set<MediaResolutionTier>();
          unsupportedTiersByModel.set(params.modelName, set);
        }
        set.add(activeCap);
        const fbKey = `${params.modelName}:${activeCap}->${nextTier}`;
        if (!loggedFallbackModelTiers.has(fbKey)) {
          loggedFallbackModelTiers.add(fbKey);
          console.warn(
            `[AI] Model ${params.modelName} rejected mediaResolution=${activeCap}; falling back quietly to ${nextTier}`
          );
        }
        activeCap = getInitialCapTierForModel(params.modelName, nextTier);
        continue;
      }
      throw err;
    }
  }
}
