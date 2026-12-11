import crypto from "crypto";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type { DbClient } from "../db/adapter.ts";
import { parseTagsSafe } from "../../shared/torah/tags.ts";
import {
  dedupeRedundantTitles,
  joinAuthorsDisplay,
  normalizeAuthorsList,
  normalizeCategoriesList,
  normalizeCoverageRange,
  normalizeTitlesList,
  stripOverlappingVolumeFromTitle,
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
  shouldSuppressSingleVolumeLabel,
  type CoverageUnit,
} from "../../shared/torah/volumeAndCoverage.ts";

export interface ExtractedBookMetadata {
  title: string;
  titles?: string[];
  set_name?: string;
  sub_series?: string;
  set_global_number?: number | null;
  coverage_range?: string;
  format_size?: string;
  author: string;
  authors?: string[];
  volume: string;
  publisher: string;
  pub_year: string;
  edition: string;
  category: string;
  categories?: string[];
  notes: string;
  tags: string[];
  canonical_author?: string;
  authority_suggestion?: { field: string; suggestion: string; confidence: number };
  authority_unified?: { field: string; original: string; matched: string };
}

export interface ExtractedShelfSetVolume {
  title?: string;
  volume: string;
  sub_series?: string;
  set_global_number?: number | null;
  coverage_range?: string;
  format_size?: string;
  pub_year?: string;
  copiesCount: number;
  notes?: string;
}

export interface ExtractedShelfSet {
  set_name: string;
  author: string;
  authors?: string[];
  publisher: string;
  pub_year: string;
  edition: string;
  category: string;
  categories?: string[];
  notes: string;
  tags: string[];
  volumes: ExtractedShelfSetVolume[];
}

export interface AiKeyEntry {
  id: string;
  label: string;
  apiKey: string;
  enabled: boolean;
}

export interface AiPoolKeyPublicStatus {
  id: string;
  label: string;
  maskedKey: string;
  enabled: boolean;
  status: "ready" | "cooldown" | "invalid" | "disabled";
  cooldownRemainingSec: number;
  callsLast60s: number;
  activeInFlight: number;
  totalRequests: number;
  lastUsedAt: string | null;
  lastError: string | null;
}

export interface AiRuntimeConfig {
  apiKey: string;
  hasAnyKey: boolean;
  coverModel: string;
  aiModel: string;
  fallbackModel: string;
  autoFallback: boolean;
  embeddingModel: string;
  delayMs: number;
  requestTimeoutMs: number;
  keyCooldownMs: number;
}

export const DEFAULT_VISION_FALLBACK_MODELS = [
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
];

function normalizeModelId(raw: string, fallback: string): string {
  const cleaned = String(raw || "").replace(/^models\//, "").trim();
  if (!cleaned || cleaned === "gemini-3.5-flash") return fallback;
  return cleaned;
}

function isFlashLiteModel(modelName: string): boolean {
  return modelName.toLowerCase().includes("flash-lite");
}

interface KeyRuntimeState {
  activeInFlight: number;
  recentTimestamps: number[];
  lastUsedAt: number;
  cooldownUntil: number;
  disabledInvalid: boolean;
  totalRequests: number;
  totalErrors: number;
  lastError: string | null;
}

const keyRuntimeMap = new Map<string, KeyRuntimeState>();

function getRuntimeKeyFingerprint(apiKey: string): string {
  return crypto.createHash("sha256").update(apiKey.trim()).digest("hex").slice(0, 16);
}

function getRuntimeState(apiKey: string): KeyRuntimeState {
  const fp = getRuntimeKeyFingerprint(apiKey);
  let st = keyRuntimeMap.get(fp);
  if (!st) {
    st = {
      activeInFlight: 0,
      recentTimestamps: [],
      lastUsedAt: 0,
      cooldownUntil: 0,
      disabledInvalid: false,
      totalRequests: 0,
      totalErrors: 0,
      lastError: null,
    };
    keyRuntimeMap.set(fp, st);
  }
  const cutoff = Date.now() - 60_000;
  if (st.recentTimestamps.length > 0) {
    st.recentTimestamps = st.recentTimestamps.filter((t) => t > cutoff);
  }
  return st;
}

export function maskApiKey(raw: string): string {
  const k = raw.trim();
  if (k.length <= 8) return k ? "••••" : "";
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

function getSetting(db: DbClient, key: string, fallback = ""): string {
  return db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)?.value ?? fallback;
}

export function getAiKeyPoolEntries(db: DbClient): AiKeyEntry[] {
  const rawPool = getSetting(db, "ai_keys_pool", "[]");
  const out: AiKeyEntry[] = [];
  try {
    const parsed = JSON.parse(rawPool);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const apiKey = String(item?.apiKey || "").trim();
        if (!apiKey) continue;
        out.push({
          id: String(item?.id || crypto.randomUUID()),
          label: String(item?.label || "").trim() || `חשבון ${out.length + 1}`,
          apiKey,
          enabled: item?.enabled !== false,
        });
      }
    }
  } catch {}

  if (out.length === 0) {
    const legacyKey = getSetting(db, "ai_api_key", "").trim();
    if (legacyKey) {
      out.push({ id: "legacy-local", label: "מפתח 1", apiKey: legacyKey, enabled: true });
    } else if (process.env.GEMINI_API_KEY?.trim()) {
      out.push({ id: "env-key", label: "מפתח מערכת", apiKey: process.env.GEMINI_API_KEY.trim(), enabled: true });
    }
  }
  return out;
}

export function hasConfiguredAiKeys(db: DbClient): boolean {
  return getAiKeyPoolEntries(db).some((k) => k.enabled && Boolean(k.apiKey));
}

export function saveAiKeyPool(
  db: DbClient,
  incoming: Array<{ id?: string; label?: string; apiKey?: string; enabled?: boolean }>
): AiKeyEntry[] {
  const existing = getAiKeyPoolEntries(db);
  const existingById = new Map(existing.map((e) => [e.id, e]));
  const saved: AiKeyEntry[] = [];
  const seenKeys = new Set<string>();

  for (const raw of incoming) {
    const id = String(raw?.id || "").trim() || crypto.randomUUID();
    const prev = existingById.get(id);
    const providedKey = typeof raw?.apiKey === "string" ? raw.apiKey.trim() : "";
    const resolvedKey = providedKey && !providedKey.includes("••••") ? providedKey : prev?.apiKey || "";
    if (!resolvedKey || seenKeys.has(resolvedKey)) continue;
    seenKeys.add(resolvedKey);

    // If user explicitly updated a key value, clear any prior invalid flag on it
    if (providedKey && !providedKey.includes("••••")) {
      const st = getRuntimeState(resolvedKey);
      st.disabledInvalid = false;
      st.cooldownUntil = 0;
      st.lastError = null;
    }

    saved.push({
      id,
      label: String(raw?.label || "").trim() || `חשבון ${saved.length + 1}`,
      apiKey: resolvedKey,
      enabled: raw?.enabled !== false,
    });
  }

  db.transaction(() => {
    db.run(
      "INSERT INTO settings (key, value) VALUES ('ai_keys_pool', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      JSON.stringify(saved)
    );
    // Keep ai_api_key synced with first enabled key only as legacy indicator (empty if none)
    const firstActive = saved.find((k) => k.enabled)?.apiKey || "";
    db.run(
      "INSERT INTO settings (key, value) VALUES ('ai_api_key', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      firstActive
    );
  });

  return saved;
}

export function getAiKeyPoolPublicStatus(db: DbClient): AiPoolKeyPublicStatus[] {
  const entries = getAiKeyPoolEntries(db);
  const now = Date.now();
  return entries.map((entry) => {
    const st = getRuntimeState(entry.apiKey);
    const cooldownRemainingSec = st.cooldownUntil > now ? Math.ceil((st.cooldownUntil - now) / 1000) : 0;
    let status: AiPoolKeyPublicStatus["status"] = "ready";
    if (!entry.enabled) status = "disabled";
    else if (st.disabledInvalid) status = "invalid";
    else if (cooldownRemainingSec > 0) status = "cooldown";

    return {
      id: entry.id,
      label: entry.label,
      maskedKey: maskApiKey(entry.apiKey),
      enabled: entry.enabled,
      status,
      cooldownRemainingSec,
      callsLast60s: st.recentTimestamps.length,
      activeInFlight: st.activeInFlight,
      totalRequests: st.totalRequests,
      lastUsedAt: st.lastUsedAt > 0 ? new Date(st.lastUsedAt).toISOString() : null,
      lastError: st.lastError,
    };
  });
}

export function getAiConfig(db: DbClient): AiRuntimeConfig {
  const entries = getAiKeyPoolEntries(db).filter((k) => k.enabled);
  const envKey = (process.env.GEMINI_API_KEY || "").trim();
  const primaryCandidate = entries[0]?.apiKey || envKey;
  const timeoutSec = Math.min(300, Math.max(15, Number(getSetting(db, "ai_request_timeout_sec", "60")) || 60));
  const cooldownSec = Math.min(300, Math.max(5, Number(getSetting(db, "ai_key_cooldown_sec", "45")) || 45));

  return {
    apiKey: primaryCandidate,
    hasAnyKey: entries.length > 0 || Boolean(envKey),
    coverModel: normalizeModelId(getSetting(db, "ai_cover_model", "gemini-3.5-flash-lite"), "gemini-3.5-flash-lite"),
    aiModel: normalizeModelId(getSetting(db, "ai_model", "gemini-3.8-flash"), "gemini-3.8-flash"),
    fallbackModel: normalizeModelId(getSetting(db, "ai_fallback_model", "gemini-4-hydrogen"), "gemini-4-hydrogen"),
    autoFallback: getSetting(db, "ai_auto_fallback", "true").trim() !== "false",
    embeddingModel: getSetting(db, "embedding_model", "gemini-embedding-001").trim() || "gemini-embedding-001",
    delayMs: Math.max(500, Number(getSetting(db, "ai_delay_ms", "4200")) || 4200),
    requestTimeoutMs: timeoutSec * 1000,
    keyCooldownMs: cooldownSec * 1000,
  };
}

function createClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

export type GeminiErrorKind = "quota" | "overloaded" | "invalid_key" | "network" | "model" | "timeout" | "other";

export function classifyGeminiError(err: unknown): GeminiErrorKind {
  const msg = String((err as { message?: string })?.message || err || "").toLowerCase();
  if (
    msg.includes("fetch failed") ||
    msg.includes("enotfound") ||
    msg.includes("econnrefused") ||
    msg.includes("etimedout") ||
    msg.includes("certificate") ||
    msg.includes("self-signed") ||
    msg.includes("network")
  ) {
    return "network";
  }
  if (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("try again later") ||
    msg.includes("500") ||
    msg.includes("internal error") ||
    msg.includes("deadline_exceeded")
  ) {
    return "overloaded";
  }
  if (msg.includes("429") || msg.includes("resource_exhausted") || msg.includes("quota") || msg.includes("rate limit")) {
    return "quota";
  }
  if (
    msg.includes("403") ||
    msg.includes("permission_denied") ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("401")
  ) {
    return "invalid_key";
  }
  if (msg.includes("404") || msg.includes("not_found")) {
    return "model";
  }
  if (msg.includes("timeout") || msg.includes("timed out") || msg.includes("aborted") || msg.includes("aborterror")) {
    return "timeout";
  }
  return "other";
}

export function markApiKeySlowCooldown(apiKey: string, durationMs = 25_000, reason = "השהיה זמנית עקב חשיבה ארוכה / החלפה ידנית"): void {
  if (!apiKey) return;
  const st = getRuntimeState(apiKey);
  st.cooldownUntil = Math.max(st.cooldownUntil, Date.now() + durationMs);
  st.lastError = reason;
}

export function formatGeminiError(err: unknown): string {
  const msg = String((err as { message?: string })?.message || err || "");
  const kind = classifyGeminiError(err);
  if (kind === "timeout") {
    return "פג זמן ההמתנה לפענוח (Timeout) — ניתן לנסות שוב או להחליף מפתח בלחצן הרענון.";
  }
  if (kind === "invalid_key") {
    return "מפתח ה-API אינו תקין או שנדחתה ההרשאה (403). בדוק את המפתחות ברולטה בהגדרות.";
  }
  if (kind === "overloaded") {
    return "עומס זמני בשרתי המודל (503). המערכת ניסתה אוטומטית גם מפתחות ומודלי גיבוי — לחץ \"נסה שנית\" בעוד מספר רגעים.";
  }
  if (kind === "quota") {
    return "חריגה ממגבלת הבקשות הזמנית (429). המפתחות בהשהיה זמנית — המתן מעט או הוסף מפתח נוסף מחשבון אחר.";
  }
  if (kind === "model") {
    return "שם המודל שהוגדר אינו זמין (404). ניתן לבחור מודל פעיל או לטעון מודלים חיים בהגדרות (למשל gemini-3.5-flash-lite או gemini-3.8-flash).";
  }
  if (kind === "network") {
    return "אין חיבור זמין לשרתי Gemini (מצב אופליין או חסימת/תעודת סינון רשת כמו אתרוג).";
  }
  return msg || "שגיאה לא צפויה בפנייה ל-Gemini";
}

function selectLeastLoadedKey(entries: AiKeyEntry[], excludedKeys: Set<string>): AiKeyEntry | null {
  const now = Date.now();
  const candidates = entries.filter((e) => {
    if (!e.enabled || excludedKeys.has(e.apiKey)) return false;
    const st = getRuntimeState(e.apiKey);
    if (st.disabledInvalid) return false;
    if (st.cooldownUntil > now) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  // Pure Least-Recently-Used & Lowest-Recent-Load selection (no fixed primary key!)
  candidates.sort((a, b) => {
    const sa = getRuntimeState(a.apiKey);
    const sb = getRuntimeState(b.apiKey);
    if (sa.activeInFlight !== sb.activeInFlight) return sa.activeInFlight - sb.activeInFlight;
    if (sa.recentTimestamps.length !== sb.recentTimestamps.length) {
      return sa.recentTimestamps.length - sb.recentTimestamps.length;
    }
    return sa.lastUsedAt - sb.lastUsedAt;
  });

  return candidates[0];
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function executeWithKeyRoulette<T>(
  db: DbClient,
  task: (apiKey: string, entry: AiKeyEntry, signal: AbortSignal) => Promise<T>,
  options?: {
    maxOverloadRetries?: number;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    onKeyPicked?: (entry: AiKeyEntry) => void;
  }
): Promise<{ result: T; usedEntry: AiKeyEntry }> {
  const cfg = getAiConfig(db);
  const effectiveTimeoutMs = options?.timeoutMs !== undefined ? options.timeoutMs : cfg.requestTimeoutMs;
  const entries = getAiKeyPoolEntries(db).filter((k) => k.enabled);
  if (entries.length === 0) {
    throw new Error("לא הוגדרו מפתחות Gemini API פעילים בהגדרות המערכת");
  }
  if (options?.abortSignal?.aborted) {
    throw new Error("aborted");
  }

  const tried = new Set<string>();
  let lastErr: unknown = null;
  let overloadAttempts = 0;
  const maxOverloadRetries = options?.maxOverloadRetries ?? 2;

  while (tried.size < entries.length) {
    if (options?.abortSignal?.aborted) {
      throw new Error("aborted");
    }
    const picked = selectLeastLoadedKey(entries, tried);
    if (!picked) break;

    tried.add(picked.apiKey);
    options?.onKeyPicked?.(picked);
    const st = getRuntimeState(picked.apiKey);
    const now = Date.now();
    st.activeInFlight += 1;
    st.recentTimestamps.push(now);
    st.lastUsedAt = now;
    st.totalRequests += 1;

    const attemptController = new AbortController();
    let timedOut = false;
    let userAborted = false;

    const onExternalAbort = () => {
      userAborted = true;
      attemptController.abort(new Error("aborted"));
    };
    if (options?.abortSignal) {
      options.abortSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    const timer =
      effectiveTimeoutMs && effectiveTimeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            attemptController.abort(new Error("timeout"));
          }, effectiveTimeoutMs)
        : null;

    try {
      const taskPromise = task(picked.apiKey, picked, attemptController.signal);
      const racePromise =
        effectiveTimeoutMs && effectiveTimeoutMs > 0
          ? Promise.race([
              taskPromise,
              new Promise<T>((_, reject) => {
                attemptController.signal.addEventListener(
                  "abort",
                  () => reject(new Error(userAborted ? "aborted" : "timeout")),
                  { once: true }
                );
              }),
            ])
          : taskPromise;

      const result = await racePromise;
      st.lastError = null;
      st.disabledInvalid = false;
      return { result, usedEntry: picked };
    } catch (err) {
      lastErr = err;
      st.totalErrors += 1;
      if (userAborted || options?.abortSignal?.aborted) {
        st.cooldownUntil = Math.max(st.cooldownUntil, Date.now() + 20_000);
        st.lastError = "הופסק ידנית לצורך רענון והחלפת מפתח";
        throw err;
      }
      const kind = timedOut ? "timeout" : classifyGeminiError(err);
      const cooldownSecLabel = Math.round(cfg.keyCooldownMs / 1000);
      if (kind === "timeout") {
        st.cooldownUntil = Date.now() + cfg.keyCooldownMs;
        st.lastError = `חשיבה ארוכה מדי (Timeout) — המפתח הועבר להשהיה של ${cooldownSecLabel} שניות`;
        if (tried.size < entries.length) {
          continue; // Rotate immediately to next healthy key!
        }
        throw new Error("timeout: פג זמן ההמתנה לפענוח ב-Gemini");
      }
      if (kind === "quota") {
        st.cooldownUntil = Date.now() + cfg.keyCooldownMs;
        st.lastError = `השהיה זמנית (${cooldownSecLabel} שניות) עקב חריגת מכסה (429)`;
        continue; // Try next least-loaded healthy key in the roulette
      }
      if (kind === "invalid_key") {
        st.disabledInvalid = true;
        st.lastError = "מפתח לא תקין או חסר הרשאה (403)";
        continue; // Try next key in the roulette
      }
      if (kind === "overloaded") {
        overloadAttempts += 1;
        st.cooldownUntil = Date.now() + Math.min(cfg.keyCooldownMs, 25_000);
        st.lastError = "עומס רגעי בשרת המודל (503)";
        if (overloadAttempts < maxOverloadRetries && tried.size < entries.length) {
          await waitMs(650 + crypto.randomInt(0, 551));
          continue;
        }
        throw err;
      }
      if (kind === "network" || kind === "model") {
        st.lastError = formatGeminiError(err);
        throw err;
      }
      st.lastError = formatGeminiError(err);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
      if (options?.abortSignal) {
        options.abortSignal.removeEventListener("abort", onExternalAbort);
      }
      st.activeInFlight = Math.max(0, st.activeInFlight - 1);
    }
  }

  // If all keys were exhausted/cooled down, surface clear explanation
  if (lastErr) throw lastErr;

  const now = Date.now();
  const cooldownLeft = entries
    .map((e) => getRuntimeState(e.apiKey))
    .filter((s) => !s.disabledInvalid && s.cooldownUntil > now)
    .map((s) => Math.ceil((s.cooldownUntil - now) / 1000));

  if (cooldownLeft.length > 0) {
    const minSec = Math.min(...cooldownLeft);
    throw new Error(`כל מפתחות ה-API בהשהיית מכסה זמנית (המפתח הבא יתפנה בעוד ${minSec} שניות).`);
  }
  throw new Error("אין מפתח API תקין זמין ברולטה כרגע. בדוק את תקינות המפתחות בהגדרות.");
}

export async function executeWithModelAndKeyFallback<T>(
  db: DbClient,
  primaryModel: string,
  allowFallback: boolean,
  task: (apiKey: string, modelName: string, entry: AiKeyEntry, signal: AbortSignal) => Promise<T>,
  options?: { abortSignal?: AbortSignal; timeoutMs?: number; existingSetContext?: ExistingSetContext; onKeyPicked?: (entry: AiKeyEntry) => void }
): Promise<{ result: T; usedEntry: AiKeyEntry; usedModel: string; usedFallback: boolean }> {
  const cfg = getAiConfig(db);
  const cleanPrimary = normalizeModelId(primaryModel, cfg.aiModel || "gemini-3.8-flash");
  const fallbackModelsOrdered = Array.from(
    new Set([cfg.fallbackModel, ...DEFAULT_VISION_FALLBACK_MODELS].filter((m) => m && m !== cleanPrimary))
  );
  const modelChain = allowFallback
    ? [cleanPrimary, ...fallbackModelsOrdered]
    : [cleanPrimary];

  let lastErr: unknown = null;
  for (let i = 0; i < modelChain.length; i++) {
    if (options?.abortSignal?.aborted) {
      throw new Error("aborted");
    }
    const modelName = modelChain[i];
    const hasNext = i < modelChain.length - 1;
    try {
      const { result, usedEntry } = await executeWithKeyRoulette(
        db,
        (apiKey, entry, signal) => task(apiKey, modelName, entry, signal),
        {
          maxOverloadRetries: hasNext ? 1 : 2,
          abortSignal: options?.abortSignal,
          timeoutMs: options?.timeoutMs,
          onKeyPicked: options?.onKeyPicked,
        }
      );
      return {
        result,
        usedEntry,
        usedModel: modelName,
        usedFallback: modelName !== cleanPrimary,
      };
    } catch (err) {
      if (options?.abortSignal?.aborted) {
        throw err;
      }
      lastErr = err;
      const kind = classifyGeminiError(err);
      if (allowFallback && hasNext && (kind === "overloaded" || kind === "model" || kind === "timeout")) {
        console.warn(`[AI] Model ${modelName} failed (${kind}); failing over to ${modelChain[i + 1]}`);
        await waitMs(350);
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error("שגיאה בפנייה למודל ה-AI");
}

export async function testSinglePoolKey(
  db: DbClient,
  idOrRawKey: string
): Promise<{ ok: boolean; model: string; latencyMs: number; message: string }> {
  const cfg = getAiConfig(db);
  const entries = getAiKeyPoolEntries(db);
  const found = entries.find((e) => e.id === idOrRawKey || e.apiKey === idOrRawKey);
  const keyToTest = found?.apiKey || (idOrRawKey.startsWith("AIza") ? idOrRawKey : "");
  if (!keyToTest) {
    return { ok: false, model: cfg.aiModel, latencyMs: 0, message: "המפתח לא נמצא לבדיקה" };
  }
  const t0 = Date.now();
  const st = getRuntimeState(keyToTest);
  const modelsToTry = cfg.autoFallback
    ? [cfg.aiModel, ...DEFAULT_VISION_FALLBACK_MODELS.filter((m) => m !== cfg.aiModel).slice(0, 2)]
    : [cfg.aiModel];

  let lastErr: unknown = null;
  for (let i = 0; i < modelsToTry.length; i++) {
    const modelName = modelsToTry[i];
    try {
      const ai = createClient(keyToTest);
      const resp = await ai.models.generateContent({
        model: modelName,
        contents: "השב במילה אחת בעברית: תקין",
      });
      const reply = (resp.text || "").trim();
      st.disabledInvalid = false;
      st.cooldownUntil = 0;
      st.lastError = null;
      st.lastUsedAt = Date.now();
      st.totalRequests += 1;
      const fallbackNote = modelName !== cfg.aiModel ? ` (נבדק דרך מודל גיבוי ${modelName} עקב עומס ב-${cfg.aiModel})` : "";
      return {
        ok: true,
        model: modelName,
        latencyMs: Date.now() - t0,
        message: `${found?.label || "המפתח"} תקין ומחובר${fallbackNote} (תגובה: ${reply || "OK"})`,
      };
    } catch (err) {
      lastErr = err;
      const kind = classifyGeminiError(err);
      if (i < modelsToTry.length - 1 && (kind === "overloaded" || kind === "model")) {
        continue;
      }
      break;
    }
  }

  const kind = classifyGeminiError(lastErr);
  const msg = formatGeminiError(lastErr);
  if (kind === "invalid_key") st.disabledInvalid = true;
  if (kind === "quota") st.cooldownUntil = Date.now() + 60_000;
  st.lastError = msg;
  return { ok: false, model: cfg.aiModel, latencyMs: Date.now() - t0, message: msg };
}

export async function testGeminiConnection(
  db: DbClient
): Promise<{ ok: boolean; model: string; latencyMs: number; message: string; usedLabel?: string }> {
  const cfg = getAiConfig(db);
  if (!cfg.hasAnyKey) {
    return {
      ok: false,
      model: cfg.aiModel,
      latencyMs: 0,
      message: "לא הוגדר אף מפתח Gemini API בהגדרות.",
    };
  }
  const t0 = Date.now();
  try {
    const { result, usedEntry, usedModel, usedFallback } = await executeWithModelAndKeyFallback(
      db,
      cfg.aiModel,
      cfg.autoFallback,
      async (apiKey, modelName) => {
        const ai = createClient(apiKey);
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: "השב במילה אחת בעברית: תקין",
        });
        return (resp.text || "").trim();
      }
    );
    const fallbackNote = usedFallback ? ` · מודל גיבוי: ${usedModel}` : "";
    return {
      ok: true,
      model: usedModel,
      latencyMs: Date.now() - t0,
      usedLabel: usedEntry.label,
      message: `החיבור תקין דרך ${usedEntry.label}${fallbackNote} (תגובה: ${result || "OK"})`,
    };
  } catch (err) {
    return {
      ok: false,
      model: cfg.aiModel,
      latencyMs: Date.now() - t0,
      message: formatGeminiError(err),
    };
  }
}

export interface DiscoveredGeminiModel {
  id: string;
  displayName: string;
  description: string;
  supportsGenerate: boolean;
  supportsEmbed: boolean;
}

export async function listSupportedGeminiModels(db: DbClient): Promise<{
  generateModels: DiscoveredGeminiModel[];
  embeddingModels: DiscoveredGeminiModel[];
  usedLabel: string;
}> {
  const cfg = getAiConfig(db);
  if (!cfg.hasAnyKey) {
    throw new Error("לא הוגדרו מפתחות Gemini API פעילים בהגדרות המערכת");
  }
  const { result, usedEntry } = await executeWithKeyRoulette(
    db,
    async (apiKey) => {
      const ai = createClient(apiKey);
      const pager = await ai.models.list({ config: { pageSize: 100 } });
      const rawList: any[] = [];
      if (pager && typeof (pager as any)[Symbol.asyncIterator] === "function") {
        for await (const m of pager as any) {
          rawList.push(m);
        }
      } else if (Array.isArray((pager as any)?.page)) {
        rawList.push(...(pager as any).page);
      } else if (Array.isArray((pager as any)?.models)) {
        rawList.push(...(pager as any).models);
      }
      return rawList;
    },
    { timeoutMs: 20_000 }
  );

  const seen = new Set<string>();
  const generateModels: DiscoveredGeminiModel[] = [];
  const embeddingModels: DiscoveredGeminiModel[] = [];

  for (const m of result) {
    const id = String(m?.name || "").replace(/^models\//, "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const actions: string[] = Array.isArray(m?.supportedActions)
      ? m.supportedActions
      : Array.isArray(m?.supportedGenerationMethods)
      ? m.supportedGenerationMethods
      : [];
    const actionsLower = actions.map((a) => String(a).toLowerCase());
    const idLower = id.toLowerCase();
    const isEmbed = actionsLower.includes("embedcontent") || idLower.includes("embedding");
    const isGen =
      actionsLower.includes("generatecontent") ||
      (actionsLower.length === 0 &&
        idLower.includes("gemini") &&
        !isEmbed &&
        !idLower.includes("imagen") &&
        !idLower.includes("veo"));

    const item: DiscoveredGeminiModel = {
      id,
      displayName: String(m?.displayName || id).trim(),
      description: String(m?.description || "").trim(),
      supportsGenerate: isGen,
      supportsEmbed: isEmbed,
    };
    if (isGen) generateModels.push(item);
    if (isEmbed) embeddingModels.push(item);
  }

  generateModels.sort((a, b) => a.id.localeCompare(b.id));
  embeddingModels.sort((a, b) => a.id.localeCompare(b.id));

  return {
    generateModels,
    embeddingModels,
    usedLabel: usedEntry.label,
  };
}

export async function testGeminiModel(
  db: DbClient,
  modelName: string,
  mode: "generate" | "embed" = "generate"
): Promise<{ ok: boolean; model: string; latencyMs: number; message: string; usedLabel?: string }> {
  const cfg = getAiConfig(db);
  const targetModel = String(modelName || "").replace(/^models\//, "").trim();
  if (!targetModel) {
    return { ok: false, model: "", latencyMs: 0, message: "לא הוזן שם מודל לבדיקה." };
  }
  if (!cfg.hasAnyKey) {
    return { ok: false, model: targetModel, latencyMs: 0, message: "לא הוגדרו מפתחות Gemini API בהגדרות." };
  }
  const t0 = Date.now();
  try {
    const { result, usedEntry } = await executeWithKeyRoulette(
      db,
      async (apiKey, _entry, signal) => {
        const ai = createClient(apiKey);
        if (mode === "embed") {
          const emb = await ai.models.embedContent({
            model: targetModel,
            contents: "בדיקה",
            config: { outputDimensionality: 768 },
          });
          const len = emb.embeddings?.[0]?.values?.length || 0;
          if (len === 0) throw new Error("לא התקבל וקטור מהמודל");
          return `${len} ממדים`;
        }
        const resp = await ai.models.generateContent({
          model: targetModel,
          contents: "Reply with a single word: OK",
          config: { abortSignal: signal },
        });
        return (resp.text || "").trim() || "OK";
      },
      { timeoutMs: 18_000, maxOverloadRetries: 1 }
    );
    return {
      ok: true,
      model: targetModel,
      latencyMs: Date.now() - t0,
      usedLabel: usedEntry.label,
      message: `OK — המודל ${targetModel} זמין ומגיב דרך ${usedEntry.label} (${result})`,
    };
  } catch (err) {
    return {
      ok: false,
      model: targetModel,
      latencyMs: Date.now() - t0,
      message: formatGeminiError(err),
    };
  }
}

export interface CoverImagePart {
  buffer: Buffer;
  mimeType?: string;
}

export async function analyzeBookCoverImage(
  db: DbClient,
  imageInput: Buffer | CoverImagePart[],
  mimeType = "image/jpeg",
  options?: { abortSignal?: AbortSignal; timeoutMs?: number; customPrompt?: string; useStrongModel?: boolean; existingSetContext?: ExistingSetContext; onKeyPicked?: (entry: AiKeyEntry) => void }
): Promise<ExtractedBookMetadata> {
  const cfg = getAiConfig(db);
  if (!cfg.hasAnyKey) {
    throw new Error("לא הוגדר מפתח Gemini API בהגדרות המערכת");
  }
  const images = Array.isArray(imageInput)
    ? imageInput
    : [{ buffer: imageInput, mimeType }];
  if (images.length === 0) {
    throw new Error("לא סופקו תמונות לפענוח");
  }

  const systemPrompt =
    "אתה ספרן תורני מומחה בישיבה. תפקידך לפענח צילומי שערי ספרים תורניים (כולל אותיות מרובעות, כתב רש״י וראשי תיבות תורניים כמו שו״ע, רמב״ם, משנ״ב, ש״ס, שו״ת). אם מצורפות מספר תמונות, כולן דפים שונים של אותו ספר (למשל שער ראשי, גב שער עם שנת הוצאה ומהדורה, כריכה, שדרה או תוכן עניינים) — מזג את הפרטים מכל התמונות לרשומה אחת מלאה ומדויקת. הפרד בין שם הסט הגדול (set_name), תת-הסדרה/חלק ראשי/מסכת בתוך הסט אם יש היררכיה (sub_series, כגון 'מסכת שבת' או 'אורח חיים'), סימון הכרך המדויק כפי שמופיע על הספר גם אם בכוכביות/ספרות רומיות/אותיות (volume, למשל 'חלק א׳', '**', 'II'), המספר הכללי של הכרך בסדרה הגדולה אם צוין (set_global_number, מספר שלם או 0 אם לא ידוע), וטווח הסימנים/דפים/פרקים שהכרך מכסה אם מופיע על השער או בתוכן (coverage_range, כגון 'סימנים א׳–קנ״ב' או 'דפים ב׳–ל״ו'). בנוסף החזר במערך authors את שמות המחברים/המפרשים העיקריים כפריטים נפרדים (פריט אחד לכל מחבר, למשל [\"רבי יוסף קארו\", \"רבי משה איסרליש\"]), יש לשמור על התארים הבסיסיים 'הרב' או 'רבי' כשהם מתאימים או מופיעים על השער (למשל 'הרב עובדיה יוסף', 'רבי משה פיינשטיין'), ולהשמיט רק תארי הפלגה מנופחים (ללא הרה״ג, מוהר״ר, כ״ק אדמו״ר) ותארי סיום מיותרים (ללא זצ״ל, שליט״א, נ״י, ע״ה, תנצב״ה). כללי שמות ספרים והפרדת כרכים: אל תכלול ציון חלק או כרך בסוף title כאשר הוא מופיע בשדה volume (למשל title: 'יביע אומר' ו-volume: 'חלק א׳'). במערך titles החזר יותר מכותרת אחת אך ורק אם בכרך כרוכים יחד חיבורים עצמאיים ומובחנים; אל תחזור על אותו ספר בגרסה מקוצרת ומורחבת או בתוספת חלק/תת-סדרה. כללי דיוק מחייבים לסטים ולמקראות גדולות: (1) אם לכרך יש שם תוכן מפורש (כגון בראשית, שמות, ויקרא, במדבר, דברים, יהושע, ישעיהו, תהלים, סדר מועד, מסכת ברכות, או שם פירוש/חטיבה) — אסור לקצר אותו לאות סתמית (א׳, ב׳) בלבד; חובה לשבץ את השם המפורש בשדה volume או sub_series (למשל sub_series: 'בראשית' או volume: 'בראשית / חלק א׳'). (2) חלץ תמיד גם גודל/פורמט ספר (format_size: כיס / רגיל / גדול / מוגדל), שנת הוצאה (pub_year) וטווח סימנים/דפים/פרשות (coverage_range) כשניתן לזהותם. (3) בידול מהדורות בסטים: כאשר זהו סט/ספר קלאסי ממהדורות מרובות (כגון מקראות גדולות, משנה ברורה, שולחן ערוך, תלמוד בבלי, רמב״ם, זוהר, טור) ומופיע על השער או השדרה שם מהדורה או הוצאה/מכון מובהק (כגון 'המאור', 'וזאת התורה', 'דרשו', 'וגשל', 'עוז והדר', 'פרידמן'), שלב את שם המהדורה/ההוצאה בסוגריים בתוך set_name (למשל 'מקראות גדולות (המאור)', 'משנה ברורה (דרשו)'). (4) עקביות מבנית בש״ס ובסטים מרובי תתי-סדרות: בש״ס/משנה כתוב תמיד את שם המסכת באופן אחיד ב-sub_series (כגון 'מסכת שבת', 'מסכת עירובין', ולא לערבב 'סדר מועד' או 'סדר מועד - מסכת מגילה'). אל תחזור על שם המסכת בתוך volume כאשר הוא כבר ב-sub_series (למשל כתוב volume: 'כרך ב׳' ולא 'מסכת יומא - כרך ב׳'). השתמש בגרש עברי אחיד (כרך א׳, חלק ב׳). (5) כלל כרך יחיד ללא דפים/סימנים: אם מסכת, חומש או יחידה בתוך סט (כגון מסכת תענית/ביצה בש״ס או חומש בודד במקראות גדולות) עומדת בכרך אחד בלבד ללא חלוקת דפים/סימנים (coverage_range ריק), השאר את volume ריק ('') ואל תכתוב 'כרך א׳', 'חלק א׳', 'חלק ב׳' או 'כרך מסכת...'; ציין sub_series ואת set_global_number למיקום בסדרה (כגון 1 לבראשית). (6) נרמל coverage_range לפורמט אחיד כגון 'סימנים א׳–ל״ד' או 'דפים ב׳–ל״ו'. החזר JSON מדויק בלבד בעברית." + buildExistingSetConsistencyPrompt(options?.existingSetContext);

  const baseUserPrompt =
    "פענח את דפי הספר המצולמים וחלץ: title, titles (אם מופיעים על השער יותר מחיבור או שם ספר אחד, הפרד כל חיבור כפריט משלו במערך titles), set_name, sub_series, set_global_number, volume, coverage_range, authors (מערך של מחברים נפרדים ללא תארי סיום), publisher, pub_year, edition, category, categories (מערך של 1-3 קטגוריות רלוונטיות כשמתאים), notes, ו-5 עד 10 tags. אם שדה לא מופיע באף תמונה השאר מחרוזת ריקה (או 0 עבור set_global_number, או [] עבור מערכים).";
  const userPrompt = options?.customPrompt?.trim()
    ? `${baseUserPrompt}\nהנחיית עריכה מיוחדת מהמשתמש: ${options.customPrompt.trim()}`
    : baseUserPrompt;

  const imageParts = images.map((img) => ({
    inlineData: {
      mimeType: img.mimeType || "image/jpeg",
      data: img.buffer.toString("base64"),
    },
  }));

  const preferredCoverModel = options?.useStrongModel ? cfg.aiModel : cfg.coverModel;
  const { result: response } = await executeWithModelAndKeyFallback(
    db,
    preferredCoverModel,
    cfg.autoFallback,
    async (apiKey, activeModel, _entry, signal) => {
      const ai = createClient(apiKey);
      return ai.models.generateContent({
        model: activeModel,
        contents: {
          parts: [
            ...imageParts,
            { text: userPrompt },
          ],
        },
        config: {
          abortSignal: signal,
          ...(isFlashLiteModel(activeModel) ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } } : {}),
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: "שם הספר הראשי המלא" },
              titles: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "מערך שמות נפרדים אך ורק אם הכרך מאגד יותר מחיבור עצמאי אחד (הראשי ראשון; לא לחזור על אותו כותר עם תוספת חלק או תת-כותרת)",
              },
              set_name: { type: Type.STRING, description: "שם הסט או הסדרה הראשית אם הספר שייך לסט רב-כרכי, ריק אם ספר בודד" },
              sub_series: { type: Type.STRING, description: "תת-סדרה, מסכת או חטיבה בתוך הסט (כגון 'מסכת שבת' או 'אורח חיים'), ריק אם אין" },
              set_global_number: { type: Type.INTEGER, description: "מספר הכרך הכללי בסדרה הגדולה (מספר שלם בלבד, או 0 אם לא ידוע)" },
              volume: { type: Type.STRING, description: "סימון הכרך/חלק המדויק כפי שמופיע בספר (*, **, II, חלק א׳, כרך ב׳ וכו׳)" },
              coverage_range: { type: Type.STRING, description: "טווח סימנים, דפים, פרקים או עמודים (כגון 'סימנים א׳–קנ״ב' או 'דפים ב׳–ס״ד'), ריק אם אין" },
              authors: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "רשימת שמות המחברים או המפרשים כפריטים נפרדים (יש לשמר תואר בסיסי הרב/רבי כשמתאים, ללא תארי סיום כגון זצ״ל/שליט״א וללא קידומות מנופחות כגון הרה״ג/מוהר״ר)",
              },
              author: { type: Type.STRING, description: "שם המחבר הראשי או המפרש" },
              publisher: { type: Type.STRING, description: "הוצאה לאור או מכון" },
              pub_year: { type: Type.STRING, description: "שנת הוצאה (עברי או לועזי) אם מופיעה בשער" },
              edition: { type: Type.STRING, description: "מהדורה אם מופיעה בשער" },
              format_size: { type: Type.STRING, description: "פורמט/גודל הספר אם ניתן לזהות (כיס / רגיל / גדול / מוגדל)" },
              category: { type: Type.STRING, description: "קטגוריה ראשית באוצר הספרים" },
              categories: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "רשימת קטגוריות רלוונטיות באוצר הספרים (הראשית ראשונה)",
              },
              notes: { type: Type.STRING, description: "פרטי מהדורה או מפרשים עיקריים" },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "5 עד 10 תגיות נושא, כינויים וראשי תיבות לחיפוש",
              },
            },
            required: ["title", "authors", "volume", "publisher", "pub_year", "edition", "category", "notes", "tags"],
          },
        },
      });
    },
    { abortSignal: options?.abortSignal, timeoutMs: options?.timeoutMs ?? cfg.requestTimeoutMs, onKeyPicked: options?.onKeyPicked }
  );

  const rawText = (response.text || "{}").trim();
  const parsed = JSON.parse(rawText) as Partial<ExtractedBookMetadata>;
  const rawGlobalNum = Number(parsed.set_global_number);
  const normalizedAuthors = normalizeAuthorsList(
    Array.isArray(parsed.authors) && parsed.authors.length > 0
      ? parsed.authors
      : parsed.author
      ? [String(parsed.author)]
      : []
  );
  const joinedAuthor = joinAuthorsDisplay(normalizedAuthors) || String(parsed.author || "").trim();
  const parsedVolume = String(parsed.volume || "").trim();
  const parsedSetName = String(parsed.set_name || "").trim();
  const parsedSubSeries = String(parsed.sub_series || "").trim();
  const rawPrimaryTitle = String(parsed.title || "").trim();
  const strippedPrimaryTitle = parsedVolume
    ? stripOverlappingVolumeFromTitle(rawPrimaryTitle, parsedVolume).cleanedTitle
    : rawPrimaryTitle;
  const rawOtherTitles = Array.isArray(parsed.titles)
    ? parsed.titles.map((t) => (parsedVolume ? stripOverlappingVolumeFromTitle(String(t || ""), parsedVolume).cleanedTitle : String(t || "")))
    : [];
  const normalizedTitles = dedupeRedundantTitles(
    [...(strippedPrimaryTitle ? [strippedPrimaryTitle] : []), ...rawOtherTitles],
    { volume: parsedVolume, sub_series: parsedSubSeries, set_name: parsedSetName }
  );
  const primaryTitle = normalizedTitles[0] || strippedPrimaryTitle;
  const normalizedCategories = normalizeCategoriesList([
    ...(parsed.category ? [String(parsed.category)] : []),
    ...(Array.isArray(parsed.categories) ? parsed.categories : []),
  ]);
  const primaryCategory = normalizedCategories[0] || String(parsed.category || "").trim() || "כללי";

  return {
    title: primaryTitle,
    titles: normalizedTitles.length > 0 ? normalizedTitles : (primaryTitle ? [primaryTitle] : []),
    set_name: parsedSetName,
    sub_series: parsedSubSeries,
    set_global_number: Number.isFinite(rawGlobalNum) && rawGlobalNum > 0 ? Math.round(rawGlobalNum) : null,
    coverage_range: normalizeCoverageRange(String(parsed.coverage_range || "").trim(), options?.existingSetContext?.dominantCoverageUnit || "any"),
    author: joinedAuthor,
    authors: normalizedAuthors,
    volume: parsedVolume,
    publisher: String(parsed.publisher || "").trim(),
    pub_year: String(parsed.pub_year || "").trim(),
    edition: String(parsed.edition || "").trim(),
    format_size: String((parsed as any).format_size || "").trim() || undefined,
    category: primaryCategory,
    categories: normalizedCategories.length > 0 ? normalizedCategories : [primaryCategory],
    notes: String(parsed.notes || "").trim(),
    tags: parseTagsSafe(parsed.tags).slice(0, 12),
  };
}


export interface ExistingSetSample {
  title: string;
  sub_series: string;
  volume: string;
}

export interface ExistingSetContext {
  set_name: string;
  author?: string;
  authors?: string[];
  publisher?: string;
  pub_year?: string;
  edition?: string;
  category?: string;
  categories?: string[];
  tags?: string[];
  cabinet_id?: number | null;
  shelf_number?: number | null;
  dominantCoverageUnit?: CoverageUnit;
  existingBooksSnapshot?: Array<{ sub_series?: string; volume?: string; coverage_range?: string; set_global_number?: number | null }>;
  missingSlots?: Array<{ subSeries: string; suggestedVolume: string; suggestedGlobalNumber: number | null; index: number }>;
  samplePatterns?: Array<{ title?: string; sub_series?: string; volume?: string; coverage_range?: string }>;
}

function buildExistingSetConsistencyPrompt(ctx?: ExistingSetContext): string {
  if (!ctx?.set_name) return "";
  const lines: string[] = [];
  lines.push(`\n\nהקשר סט קיים במאגר ("${ctx.set_name}"):`);
  const ctxAuthorStr = ctx.authors?.length ? joinAuthorsDisplay(ctx.authors) : ctx.author;
  if (ctxAuthorStr) lines.push(`- מחבר קיים: ${ctxAuthorStr}`);
  if (ctx.publisher) lines.push(`- הוצאה קיימת: ${ctx.publisher}`);
  if (ctx.edition) lines.push(`- מהדורה קיימת: ${ctx.edition}`);
  if (ctx.dominantCoverageUnit && ctx.dominantCoverageUnit !== "any") {
    const uName = ctx.dominantCoverageUnit === "siman" ? "סימנים א׳–ל״ד" : ctx.dominantCoverageUnit === "daf" ? "דפים ב׳–ל״ו" : ctx.dominantCoverageUnit === "perek" ? "פרקים א׳–י׳" : ctx.dominantCoverageUnit === "kerech" ? "כרכים א׳–ד׳" : "עמודים א׳–כ׳";
    lines.push(`- פורמט טווח קיים בסט (חובה לשמור עליו בכל הספרים): ${uName} (אותיות עבריות עם גרש/גרשיים ומקף –).`);
  }
  if (Array.isArray(ctx.missingSlots) && ctx.missingSlots.length > 0) {
    lines.push("- כרכים חסרים שזוהו בסדרה (חורים ריקים להשלמה בסריקה זו — אם הספר הנסרק תואם לאחד מהם, התאם במדויק את sub_series, volume ו-set_global_number):");
    for (const ms of ctx.missingSlots.slice(0, 14)) {
      lines.push(`  • חסר: sub_series="${ms.subSeries}" | volume="${ms.suggestedVolume}"${ms.suggestedGlobalNumber ? ` | set_global_number=${ms.suggestedGlobalNumber}` : ""}`);
    }
  }
  if (Array.isArray(ctx.samplePatterns) && ctx.samplePatterns.length > 0) {
    lines.push("- דוגמאות קיימות מתוך הסט במאגר (חובה לשמור על מוסכמת שמות זהה לחלוטין ב-title, sub_series ו-volume):");
    for (const s of ctx.samplePatterns.slice(0, 5)) {
      lines.push(`  • title: "${s.title || ""}" | sub_series: "${s.sub_series || ""}" | volume: "${s.volume || ""}"${s.coverage_range ? ` | coverage_range: "${s.coverage_range}"` : ""}`);
    }
    lines.push("- אל תחליף פורמט קיים (למשל אם הקיים הוא sub_series: 'מסכת שבת' ו-volume: 'כרך א׳', שמור בדיוק על אותה תבנית ואל תכניס שם סדר או כפילות שם מסכת ב-volume).");
  }
  return lines.join("\n");
}

export async function analyzeShelfSetImages(
  db: DbClient,
  titlePageInput: CoverImagePart | CoverImagePart[],
  spineImageParts: CoverImagePart[],
  existingSetContext?: ExistingSetContext,
  options?: { abortSignal?: AbortSignal; timeoutMs?: number; customPrompt?: string; onKeyPicked?: (entry: AiKeyEntry) => void }
): Promise<ExtractedShelfSet> {
  const cfg = getAiConfig(db);
  if (!cfg.hasAnyKey) {
    throw new Error("לא הוגדר מפתח Gemini API בהגדרות המערכת");
  }

  const titleParts = Array.isArray(titlePageInput)
    ? titlePageInput
    : titlePageInput
    ? [titlePageInput]
    : [];
  const allParts = [
    ...titleParts.map((p) => ({
      inlineData: {
        mimeType: p.mimeType || "image/jpeg",
        data: p.buffer.toString("base64"),
      },
    })),
    ...spineImageParts.map((p) => ({
      inlineData: {
        mimeType: p.mimeType || "image/jpeg",
        data: p.buffer.toString("base64"),
      },
    })),
  ];
  if (allParts.length === 0) {
    throw new Error("לא סופקו תמונות לפענוח הסט");
  }
  const systemPrompt =
    titleParts.length === 0 && existingSetContext?.set_name
      ? `אתה ספרן תורני מומחה בישיבה. לפניך ${spineImageParts.length} תמונות של שדרות כרכים נוספים מהסט הקיים "${existingSetContext.set_name}" (מחבר: ${existingSetContext.author || "לא צוין"}, הוצאה: ${existingSetContext.publisher || "לא צוינה"}). פרטי הסט הכלליים כבר שמורים במאגר ואין תמונת שער מצורפת.\nתפקידך:\n1. השאר את פרטי הסט הכלליים כפי שסופקו (או השלם קטגוריה ותגיות אם חסר).\n2. זהה בעיון מתוך שדרות הספרים שעל המדף לפי הסדר מהמדף את רשימת כל הכרכים והחלקים המופיעים בתמונות אלו (volumes). לכל כרך ציין: volume (הסימון על השדרה גם אם *, **, II, א׳-1, ברכות), sub_series (אם יש תת-סדרה/מסכת, כגון 'מסכת שבת' או 'אורח חיים'), set_global_number (מספר סידורי כללי בסדרה אם מופיע על השדרה, אחרת 0), ו-coverage_range (טווח סימנים/דפים/פרקים אם נראה על השדרה). אם כרך מופיע פעמיים, ציין copiesCount: 2.\n3. איסור קיצור שמות תוכן מפורשים (מקראות גדולות/ש״ס): אם לכרכים יש שמות תוכן מפורשים (בראשית, שמות, ויקרא, במדבר, דברים, מסכת ברכות, שבת וכו׳), אסור לקצרם לאותיות סתמיות (א׳, ב׳) בלבד — חובה לשבץ את השם המפורש בשדה volume או sub_series (למשל sub_series: 'בראשית', volume: 'בראשית / חלק א׳'). לכל כרך השלם גם format_size (גדול/רגיל/כיס/מוגדל) ו-pub_year אם נראה.\n4. בידול מהדורות בסטים: בסטים קלאסיים מרובי מהדורות (משנה ברורה, מקראות גדולות, שו״ע, רמב״ם, ש״ס וכו׳) שלב את שם המהדורה/ההוצאה בסוגריים בתוך set_name (למשל 'משנה ברורה (דרשו)') כשניתן לזהותו.\n5. עקביות מבנית: שמור על מוסכמה אחידה ל-sub_series (כגון 'מסכת שבת' ולא ערבוב עם 'סדר מועד - מסכת ...') ואל תכפיל את שם תת-הסדרה בתוך volume. (6) השמטה גורפת לספר יחיד ללא חלוקת דפים/סימנים: אם מסכת או חומש (כגון מסכת תענית/מגילה/ביצה או חומש בראשית/שמות במקראות גדולות) מגיעה בכרך אחד בלבד ללא טווח דפים/סימנים (coverage_range ריק), השאר את volume ריק ("") — אל תכתוב "כרך א׳", "חלק א׳", "חלק ב׳" או "כרך מסכת...", והשתמש ב-sub_series + set_global_number למיון. (7) נרמל coverage_range לפורמט אחיד (כגון "סימנים א׳–ל״ד" או "דפים ב׳–ל״ו"). (8) סדרה נושאית או שדרה ללא מספר כרך ברור: אם הספרים מזוהים לפי שם/נושא נפרד על השדרה (כגון 'הלכות שבת', 'ימים נוראים', 'פרשת בראשית') או שמספר הכרך מטושטש/חסר, השאר את volume ריק ("") ומלא title (או sub_series) בכותרת/נושא המדויק של השדרה — אל תמציא "כרך א׳"/"חלק א׳".` + buildExistingSetConsistencyPrompt(existingSetContext)
      : `אתה ספרן תורני מומחה בישיבה. לפניך ${allParts.length} צילומים של סט ספרים: ${titleParts.length === 1 ? "התמונה הראשונה היא עמוד שער מייצג של הסט" : `${titleParts.length} התמונות הראשונות הן צילומי השער ופרטי המהדורה/ההוצאה של הסט (כגון עמוד שער ראשי, גב השער, דף הסכמות)`}, ושאר ${spineImageParts.length} התמונות הן צילום שדרות כרכי הסט העומדים על המדף בספרייה.\nתפקידך:\n1. מזג את המידע מכל תמונות השער והפרטים וחלץ את פרטי הסט הכלליים: שם הסט (set_name), רשימת שמות המחברים/המפרשים הנפרדים (authors — מערך שכל איבר בו הוא מחבר יחיד תוך שימור התואר הבסיסי "הרב" או "רבי" כשמתאים, וללא זצ״ל/שליט״א או קידומות מנופחות), הוצאה/מכון (publisher), שנת הוצאה (pub_year), מהדורה (edition), קטגוריה ראשית (category), הערות (notes) ותגיות (tags).\n2. זהה בעיון מתוך שדרות הספרים שעל המדף את רשימת כל הכרכים המופיעים לפי סדר עמידתם על המדף (volumes). לכל כרך חלץ גם sub_series (תת-סדרה/מסכת אם קיימת), set_global_number (מספר כרך כללי אם מצוין על השדרה, אחרת 0), ו-coverage_range (טווח סימנים/דפים אם כתוב על השדרה). אם כרך מסוים מופיע פעמיים על המדף, ציין copiesCount: 2.\n3. איסור קיצור שמות תוכן מפורשים (מקראות גדולות/ש״ס): אם לכרכים יש שמות תוכן מפורשים (בראשית, שמות, ויקרא, במדבר, דברים, מסכת ברכות, שבת וכו׳), אסור לקצרם לאותיות סתמיות (א׳, ב׳) בלבד — חובה לשבץ את השם המפורש בשדה volume או sub_series (למשל sub_series: 'בראשית', volume: 'בראשית / חלק א׳'). לכל כרך השלם גם format_size (גדול/רגיל/כיס/מוגדל) ו-pub_year אם נראה.\n4. בידול מהדורות בסטים: בסטים קלאסיים מרובי מהדורות (משנה ברורה, מקראות גדולות, שו״ע, רמב״ם, ש״ס וכו׳) שלב את שם המהדורה/ההוצאה בסוגריים בתוך set_name (למשל 'משנה ברורה (דרשו)') כשניתן לזהותו.\n5. עקביות מבנית: שמור על מוסכמה אחידה ל-sub_series (כגון 'מסכת שבת' ולא ערבוב עם 'סדר מועד - מסכת ...') ואל תכפיל את שם תת-הסדרה בתוך volume. (6) השמטה גורפת לספר יחיד ללא חלוקת דפים/סימנים: אם מסכת או חומש (כגון מסכת תענית/מגילה/ביצה או חומש בראשית/שמות במקראות גדולות) מגיעה בכרך אחד בלבד ללא טווח דפים/סימנים (coverage_range ריק), השאר את volume ריק ("") — אל תכתוב "כרך א׳", "חלק א׳", "חלק ב׳" או "כרך מסכת...", והשתמש ב-sub_series + set_global_number למיון. (7) נרמל coverage_range לפורמט אחיד (כגון "סימנים א׳–ל״ד" או "דפים ב׳–ל״ו"). (8) סדרה נושאית או שדרה ללא מספר כרך ברור: אם הספרים מזוהים לפי שם/נושא נפרד על השדרה (כגון 'הלכות שבת', 'ימים נוראים', 'פרשת בראשית') או שמספר הכרך מטושטש/חסר, השאר את volume ריק ("") ומלא title (או sub_series) בכותרת/נושא המדויק של השדרה — אל תמציא "כרך א׳"/"חלק א׳".` + buildExistingSetConsistencyPrompt(existingSetContext);
  const baseShelfPrompt =
    titleParts.length === 0 && existingSetContext?.set_name
      ? `פענח את תמונות השדרות של הסט הקיים "${existingSetContext.set_name}" וחלץ את רשימת כל הכרכים והעותקים שעל המדף בפורמט JSON מדויק.`
      : "פענח את צילומי השער והפרטים ואת צילומי השדרות של הסט, וחלץ את פרטי הסט ורשימת כל הכרכים שעל המדף בפורמט JSON מדויק.";
  const userPrompt = options?.customPrompt?.trim()
    ? `${baseShelfPrompt}\nהנחיית עריכה מיוחדת מהמשתמש: ${options.customPrompt.trim()}`
    : baseShelfPrompt;
  const { result: response } = await executeWithModelAndKeyFallback(
    db,
    cfg.aiModel,
    cfg.autoFallback,
    async (apiKey, activeModel, _entry, signal) => {
      const ai = createClient(apiKey);
      return ai.models.generateContent({
        model: activeModel,
        contents: {
          parts: [...allParts, { text: userPrompt }],
        },
        config: {
          abortSignal: signal,
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              set_name: { type: Type.STRING, description: "שם הסט או הסדרה" },
              authors: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "מערך שמות המחברים/המפרשים הנפרדים (פריט לכל מחבר תוך שימור הרב/רבי כשמתאים, ללא זצ״ל/שליט״א וללא קידומות מנופחות)",
              },
              author: { type: Type.STRING, description: "שם המחבר או המפרש הראשי" },
              publisher: { type: Type.STRING, description: "הוצאה לאור או מכון" },
              pub_year: { type: Type.STRING, description: "שנת הוצאה אם מופיעה בשער" },
              edition: { type: Type.STRING, description: "מהדורה" },
              category: { type: Type.STRING, description: "קטגוריה ראשית" },
              categories: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "רשימת קטגוריות רלוונטיות לסט (הראשית ראשונה)",
              },
              notes: { type: Type.STRING, description: "הערות" },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "5 עד 10 תגיות חיפוש",
              },
              volumes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING, description: "כותרת פרטנית או נושא ייחודי שעל השדרה (במיוחד בסדרה נושאית ללא מספר כרך)" },
                    volume: { type: Type.STRING, description: "סימון הכרך או החלק כפי שמופיע בשדרה (*, **, II, א׳, כרך ג׳ וכו׳) — השאר ריק בספרים נושאיים ללא מיספור" },
                    sub_series: { type: Type.STRING, description: "תת-סדרה, מסכת או חטיבה בתוך הסט אם קיימת" },
                    set_global_number: { type: Type.INTEGER, description: "מספר כרך כללי בסדרה הגדולה (מספר שלם או 0 אם אין)" },
                    coverage_range: { type: Type.STRING, description: "טווח סימנים, דפים, פרשות או פרקים אם נראה על השדרה" },
                    format_size: { type: Type.STRING, description: "גודל/פורמט הכרך (כיס / רגיל / גדול / מוגדל)" },
                    pub_year: { type: Type.STRING, description: "שנת הוצאה אם מופיעה" },
                    copiesCount: { type: Type.INTEGER, description: "מספר העותקים של כרך זה שנראים על המדף (ברירת מחדל 1)" },
                    notes: { type: Type.STRING, description: "הערה על הכרך במידה ויש" },
                  },
                  required: [],
                },
                description: "רשימת הכרכים שעל המדף לפי סדר הופעתם על המדף",
              },
            },
            required: ["set_name", "authors", "publisher", "category", "volumes"],
          },
        },
      });
    },
    { abortSignal: options?.abortSignal, timeoutMs: options?.timeoutMs ?? cfg.requestTimeoutMs, onKeyPicked: options?.onKeyPicked }
  );

  const rawText = (response.text || "{}").trim();
  const parsed = JSON.parse(rawText) as Partial<ExtractedShelfSet>;
  const rawVolumes = Array.isArray(parsed.volumes) ? parsed.volumes : [];
  const prefUnit: CoverageUnit = existingSetContext?.dominantCoverageUnit || "any";
  const mappedVolumes = rawVolumes.map((v) => {
    const gn = Number(v.set_global_number);
    return {
      title: v.title ? String(v.title).trim() : undefined,
      volume: String(v.volume || "").trim(),
      sub_series: v.sub_series ? String(v.sub_series).trim() : "",
      set_global_number: Number.isFinite(gn) && gn > 0 ? Math.round(gn) : null,
      coverage_range: normalizeCoverageRange(v.coverage_range ? String(v.coverage_range).trim() : "", prefUnit),
      format_size: v.format_size ? String(v.format_size).trim() : undefined,
      pub_year: v.pub_year ? String(v.pub_year).trim() : undefined,
      copiesCount: Math.max(1, Number(v.copiesCount) || 1),
      notes: v.notes ? String(v.notes).trim() : undefined,
    };
  });
  const combinedSiblings = [
    ...mappedVolumes,
    ...(existingSetContext?.existingBooksSnapshot || []),
  ];
  const setAuthors = normalizeAuthorsList(
    Array.isArray(parsed.authors) && parsed.authors.length > 0
      ? parsed.authors
      : parsed.author
      ? [String(parsed.author)]
      : existingSetContext?.authors?.length
      ? existingSetContext.authors
      : existingSetContext?.author
      ? [existingSetContext.author]
      : []
  );
  const setCategories = normalizeCategoriesList([
    ...(parsed.category ? [String(parsed.category)] : []),
    ...(Array.isArray(parsed.categories) ? parsed.categories : []),
  ]);
  const primarySetCategory = setCategories[0] || String(parsed.category || "").trim() || "כללי";
  return {
    set_name: String(parsed.set_name || existingSetContext?.set_name || "").trim(),
    author: joinAuthorsDisplay(setAuthors) || String(parsed.author || existingSetContext?.author || "").trim(),
    authors: setAuthors,
    publisher: String(parsed.publisher || existingSetContext?.publisher || "").trim(),
    pub_year: String(parsed.pub_year || existingSetContext?.pub_year || "").trim(),
    edition: String(parsed.edition || existingSetContext?.edition || "").trim(),
    category: primarySetCategory,
    categories: setCategories.length > 0 ? setCategories : [primarySetCategory],
    notes: String(parsed.notes || "").trim(),
    tags: parseTagsSafe(parsed.tags),
    volumes: mappedVolumes.map((v) => ({
      ...v,
      volume: shouldSuppressSingleVolumeLabel(v, combinedSiblings) ? "" : v.volume,
    })),
  };
}

export async function generateTextEmbedding(db: DbClient, text: string): Promise<Float32Array> {
  const cfg = getAiConfig(db);
  if (!cfg.hasAnyKey) {
    throw new Error("לא הוגדר מפתח Gemini API");
  }
  const cleanText = String(text || "").trim();
  if (!cleanText) {
    throw new Error("טקסט ריק לאינדוקס");
  }

  const { result } = await executeWithKeyRoulette(db, async (apiKey) => {
    const ai = createClient(apiKey);
    return ai.models.embedContent({
      model: cfg.embeddingModel || "gemini-embedding-001",
      contents: cleanText,
      config: {
        outputDimensionality: 768,
      },
    });
  });

  const values = result.embeddings?.[0]?.values;
  if (!values || values.length === 0) {
    throw new Error("לא התקבל וקטור ממודל ה-Embeddings");
  }
  return Float32Array.from(values);
}

export function float32ToBlob(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function blobToFloat32(raw: unknown): Float32Array | null {
  if (!raw) return null;
  try {
    if (raw instanceof Float32Array) return raw;
    if (Buffer.isBuffer(raw)) {
      if (raw.byteLength < 4 || raw.byteLength % 4 !== 0) return null;
      const copy = Buffer.from(raw);
      return new Float32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4);
    }
    if (raw instanceof Uint8Array) {
      if (raw.byteLength < 4 || raw.byteLength % 4 !== 0) return null;
      const copy = Uint8Array.from(raw);
      return new Float32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4);
    }
    if (raw instanceof ArrayBuffer) {
      if (raw.byteLength < 4 || raw.byteLength % 4 !== 0) return null;
      return new Float32Array(raw);
    }
  } catch {
    return null;
  }
  return null;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export async function reanalyzeApprovedBook(
  db: DbClient,
  existingBook: {
    title?: string;
    titles?: string[];
    titles_json?: string;
    set_name?: string;
    sub_series?: string;
    set_global_number?: number | null;
    coverage_range?: string;
    author?: string;
    authors?: string[];
    authors_json?: string;
    volume?: string;
    publisher?: string;
    pub_year?: string;
    edition?: string;
    category?: string;
    categories?: string[];
    categories_json?: string;
    notes?: string;
    tags?: string[];
  },
  images: CoverImagePart[],
  customPrompt?: string,
  options?: { abortSignal?: AbortSignal; timeoutMs?: number; existingSetContext?: ExistingSetContext; onKeyPicked?: (entry: AiKeyEntry) => void }
): Promise<ExtractedBookMetadata> {
  const cfg = getAiConfig(db);
  if (!cfg.hasAnyKey) {
    throw new Error("לא הוגדר מפתח Gemini API בהגדרות המערכת");
  }
  const existingSnapshot = JSON.stringify({
    title: existingBook.title || "",
    titles: resolveBookTitles({ title: existingBook.title, titles_json: existingBook.titles_json, titles: existingBook.titles }),
    set_name: existingBook.set_name || "",
    sub_series: existingBook.sub_series || "",
    set_global_number: existingBook.set_global_number ?? null,
    volume: existingBook.volume || "",
    coverage_range: existingBook.coverage_range || "",
    author: existingBook.author || "",
    authors: resolveBookAuthors({ author: existingBook.author, authors_json: existingBook.authors_json, authors: existingBook.authors }),
    publisher: existingBook.publisher || "",
    pub_year: existingBook.pub_year || "",
    edition: existingBook.edition || "",
    category: existingBook.category || "",
    categories: resolveBookCategories({ category: existingBook.category, categories_json: existingBook.categories_json, categories: existingBook.categories }),
    notes: existingBook.notes || "",
    tags: existingBook.tags || [],
  });

  const systemPrompt =
    "אתה ספרן תורני מומחה בישיבה שמבצע טיוב ותיקון נתונים של ספר שכבר מאושר בקטלוג. לפניך הנתונים הקיימים של הספר, ובמידה וצורפו תמונות שמורות או חדשות של השער/שדרה — העזר בהן. הקפד במיוחד על חילוץ והפרדה של סט (set_name), תת-סדרה/מסכת (sub_series), מספר כרך כללי (set_global_number), סימון כרך מדויק (volume), טווח סימנים/דפים (coverage_range), ותיקון שגיאות כתיב/מהדורה/מחבר. כללי דיוק מחייבים לסטים ולמקראות גדולות: (1) אם לכרך יש שם תוכן מפורש (כגון בראשית, שמות, ויקרא, במדבר, דברים, יהושע, ישעיהו, תהלים, סדר מועד, מסכת ברכות, או שם פירוש/חטיבה) — אסור לקצר אותו לאות סתמית (א׳, ב׳) בלבד; חובה לשבץ את השם המפורש בשדה volume או sub_series (למשל sub_series: 'בראשית' או volume: 'בראשית / חלק א׳'). (2) חלץ תמיד גם גודל/פורמט ספר (format_size: כיס / רגיל / גדול / מוגדל), שנת הוצאה (pub_year) וטווח סימנים/דפים/פרשות (coverage_range) כשניתן לזהותם. (3) בידול מהדורות בסטים: כאשר זהו סט/ספר קלאסי ממהדורות מרובות (כגון מקראות גדולות, משנה ברורה, שולחן ערוך, תלמוד בבלי, רמב״ם, זוהר, טור) ומופיע על השער או השדרה שם מהדורה או הוצאה/מכון מובהק (כגון 'המאור', 'וזאת התורה', 'דרשו', 'וגשל', 'עוז והדר', 'פרידמן'), שלב את שם המהדורה/ההוצאה בסוגריים בתוך set_name (למשל 'מקראות גדולות (המאור)', 'משנה ברורה (דרשו)'). הקפד על עקביות sub_series ו-volume ללא כפילות שם המסכת ב-volume וללא ערבוב שמות סדרים; אם ליחידה בסט אין חלוקת דפים/סימנים (כרך בודד למסכת/חומש ללא טווח), השאר volume ריק (''), ודאג שפורמט coverage_range יהיה אחיד (סימנים/דפים X׳–Y׳), אל תכלול ציון חלק/כרך בסוף title כאשר הוא כבר מופיע ב-volume, והחזר ב-titles יותר מכותרת אחת רק אם הכרך מאגד חיבורים עצמאיים מובחנים. החזר את המחברים כמערך authors נפרד תוך שימור התואר הבסיסי 'הרב'/'רבי' כשמתאים (ללא זצ״ל/שליט״א וללא קידומות מנופחות). החזר JSON מדויק בלבד בעברית." + buildExistingSetConsistencyPrompt(options?.existingSetContext);
  const userPrompt = `נתוני הספר הנוכחיים בקטלוג:
${existingSnapshot}
${customPrompt?.trim() ? `\nבקשת העריכה של הספרן: ${customPrompt.trim()}` : "\nבצע בדיקה, דיוק והשלמה של כל שדות הספר (במיוחד כותר, סט, תת-סדרה, טווח סימנים/דפים, שנת הוצאה, מהדורה ותגיות)."}
החזר את כל השדות המעודכנים בפורמט JSON מלא.`;

  const imageParts = images.map((img) => ({
    inlineData: {
      mimeType: img.mimeType || "image/jpeg",
      data: img.buffer.toString("base64"),
    },
  }));

  const { result: response } = await executeWithModelAndKeyFallback(
    db,
    cfg.aiModel,
    cfg.autoFallback,
    async (apiKey, activeModel, _entry, signal) => {
      const ai = createClient(apiKey);
      return ai.models.generateContent({
        model: activeModel,
        contents: {
          parts: [...imageParts, { text: userPrompt }],
        },
        config: {
          abortSignal: signal,
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              titles: { type: Type.ARRAY, items: { type: Type.STRING } },
              set_name: { type: Type.STRING },
              sub_series: { type: Type.STRING },
              set_global_number: { type: Type.INTEGER },
              volume: { type: Type.STRING },
              coverage_range: { type: Type.STRING },
              authors: { type: Type.ARRAY, items: { type: Type.STRING } },
              author: { type: Type.STRING },
              publisher: { type: Type.STRING },
              pub_year: { type: Type.STRING },
              edition: { type: Type.STRING },
              format_size: { type: Type.STRING },
              category: { type: Type.STRING },
              categories: { type: Type.ARRAY, items: { type: Type.STRING } },
              notes: { type: Type.STRING },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ["title", "authors", "volume", "publisher", "pub_year", "edition", "category", "notes", "tags"],
          },
        },
      });
    },
    { abortSignal: options?.abortSignal, timeoutMs: options?.timeoutMs ?? cfg.requestTimeoutMs, onKeyPicked: options?.onKeyPicked }
  );

  const rawText = (response.text || "{}").trim();
  const parsed = JSON.parse(rawText) as Partial<ExtractedBookMetadata>;
  const rawGlobalNum = Number(parsed.set_global_number);
  const reAuthors = normalizeAuthorsList(
    Array.isArray(parsed.authors) && parsed.authors.length > 0
      ? parsed.authors
      : parsed.author
      ? [String(parsed.author)]
      : []
  );
  const reJoinedAuthor = joinAuthorsDisplay(reAuthors) || String(parsed.author || "").trim();
  const reVolume = String(parsed.volume || "").trim();
  const reSetName = String(parsed.set_name || "").trim();
  const reSubSeries = String(parsed.sub_series || "").trim();
  const reRawTitle = String(parsed.title || "").trim();
  const reStrippedTitle = reVolume
    ? stripOverlappingVolumeFromTitle(reRawTitle, reVolume).cleanedTitle
    : reRawTitle;
  const reOtherTitles = Array.isArray(parsed.titles)
    ? parsed.titles.map((t) => (reVolume ? stripOverlappingVolumeFromTitle(String(t || ""), reVolume).cleanedTitle : String(t || "")))
    : [];
  const reTitles = dedupeRedundantTitles(
    [...(reStrippedTitle ? [reStrippedTitle] : []), ...reOtherTitles],
    { volume: reVolume, sub_series: reSubSeries, set_name: reSetName }
  );
  const rePrimaryTitle = reTitles[0] || reStrippedTitle;
  const reCategories = normalizeCategoriesList([
    ...(parsed.category ? [String(parsed.category)] : []),
    ...(Array.isArray(parsed.categories) ? parsed.categories : []),
  ]);
  const rePrimaryCategory = reCategories[0] || String(parsed.category || "").trim() || "כללי";

  return {
    title: rePrimaryTitle,
    titles: reTitles.length > 0 ? reTitles : (rePrimaryTitle ? [rePrimaryTitle] : []),
    set_name: reSetName,
    sub_series: reSubSeries,
    set_global_number: Number.isFinite(rawGlobalNum) && rawGlobalNum > 0 ? Math.round(rawGlobalNum) : null,
    coverage_range: normalizeCoverageRange(String(parsed.coverage_range || "").trim(), options?.existingSetContext?.dominantCoverageUnit || "any"),
    author: reJoinedAuthor,
    authors: reAuthors,
    volume: reVolume,
    publisher: String(parsed.publisher || "").trim(),
    pub_year: String(parsed.pub_year || "").trim(),
    edition: String(parsed.edition || "").trim(),
    format_size: String((parsed as any).format_size || "").trim() || undefined,
    category: rePrimaryCategory,
    categories: reCategories.length > 0 ? reCategories : [rePrimaryCategory],
    notes: String(parsed.notes || "").trim(),
    tags: parseTagsSafe(parsed.tags).slice(0, 12),
  };
}

export async function generateSmartShelfPlanWithAi(
  db: DbClient,
  librarySummaryJson: string,
  options?: { abortSignal?: AbortSignal; timeoutMs?: number }
): Promise<{
  summary: string;
  moves: Array<{
    title: string;
    description: string;
    reason: string;
    severity: "info" | "warning" | "high";
    fromCabinetCode?: string;
    fromShelf?: number;
    toCabinetCode?: string;
    toShelf?: number;
    setName?: string;
    barcodes?: string[];
  }>;
}> {
  const cfg = getAiConfig(db);
  if (!cfg.hasAnyKey) {
    throw new Error("לא הוגדר מפתח Gemini API");
  }
  const systemPrompt =
    "אתה יועץ ארגון וסדר תורני של אוצר ספרים בישיבה. לפניך תמונת מצב מספרית של החדר, הארונות (כולל רוחב מדפים בס״מ ונושא ראשי), אחוזי תפוסה של כל מדף, סטים מפוצלים וספרים לא משויכים. הצע מהלכי סידור קונקרטיים וריאליים לפי ס״מ פנויים ונושא ארון, רק עבור ארונות ומדפים שבאמת קיימים בסיכום. החזר JSON בעברית בלבד.";

  const { result: response } = await executeWithModelAndKeyFallback(
    db,
    cfg.aiModel,
    cfg.autoFallback,
    async (apiKey, activeModel, _entry, signal) => {
      const ai = createClient(apiKey);
      return ai.models.generateContent({
        model: activeModel,
        contents: `להלן נתוני המדפים והספרים של אוצר הספרים:\n${librarySummaryJson}\nהפק עד 8 המלצות סידור והעברת מדפים חכמות (עם קוד ארון ומספר מדף מקור ויעד מדויקים כשניתן ליישום אוטומטי).`,
        config: {
          abortSignal: signal,
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING, description: "סיכום קצר של מצב הספרייה" },
              moves: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    reason: { type: Type.STRING },
                    severity: { type: Type.STRING },
                    fromCabinetCode: { type: Type.STRING },
                    fromShelf: { type: Type.INTEGER },
                    toCabinetCode: { type: Type.STRING },
                    toShelf: { type: Type.INTEGER },
                    setName: { type: Type.STRING },
                    barcodes: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ["title", "description", "reason", "severity"],
                },
              },
            },
            required: ["summary", "moves"],
          },
        },
      });
    },
    { abortSignal: options?.abortSignal, timeoutMs: options?.timeoutMs ?? 45_000 }
  );

  const rawText = (response.text || "{}").trim();
  const parsed = JSON.parse(rawText) as { summary?: string; moves?: Array<Record<string, unknown>> };
  const moves = Array.isArray(parsed.moves)
    ? parsed.moves.map((m) => ({
        title: String(m.title || "המלצת סידור").trim(),
        description: String(m.description || "").trim(),
        reason: String(m.reason || "").trim(),
        severity: (m.severity === "high" || m.severity === "warning" ? m.severity : "info") as "info" | "warning" | "high",
        fromCabinetCode: m.fromCabinetCode ? String(m.fromCabinetCode).trim() : undefined,
        fromShelf: Number(m.fromShelf) > 0 ? Number(m.fromShelf) : undefined,
        toCabinetCode: m.toCabinetCode ? String(m.toCabinetCode).trim() : undefined,
        toShelf: Number(m.toShelf) > 0 ? Number(m.toShelf) : undefined,
        setName: m.setName ? String(m.setName).trim() : undefined,
        barcodes: Array.isArray(m.barcodes) ? m.barcodes.map((b) => String(b).trim()).filter(Boolean) : undefined,
      }))
    : [];
  return {
    summary: String(parsed.summary || "").trim(),
    moves,
  };
}

export function buildBookEmbeddingText(book: {
  title?: string;
  titles?: string[];
  titles_json?: string;
  set_name?: string;
  sub_series?: string;
  coverage_range?: string;
  author?: string;
  authors?: string[];
  authors_json?: string;
  volume?: string;
  publisher?: string;
  pub_year?: string;
  edition?: string;
  category?: string;
  categories?: string[];
  categories_json?: string;
  tags?: string | string[];
  notes?: string;
}): string {
  const tagsStr = Array.isArray(book.tags)
    ? book.tags.join(", ")
    : (() => {
        try {
          const p = JSON.parse(String(book.tags || "[]"));
          return Array.isArray(p) ? p.join(", ") : String(book.tags || "");
        } catch {
          return String(book.tags || "");
        }
      })();
  const embTitles = resolveBookTitles({ title: book.title, titles_json: book.titles_json, titles: book.titles });
  const embTitleDisplay = embTitles.join(" · ") || String(book.title || "").trim();
  const embAuthors = resolveBookAuthors({ author: book.author, authors_json: book.authors_json, authors: book.authors });
  const embAuthorDisplay = joinAuthorsDisplay(embAuthors) || String(book.author || "").trim();
  const embCategories = resolveBookCategories({ category: book.category, categories_json: book.categories_json, categories: book.categories });
  const embCategoryDisplay = embCategories.join(", ") || String(book.category || "").trim();
  return [
    embTitleDisplay ? `ספר: ${embTitleDisplay}` : "",
    book.set_name ? `סט/סדרה: ${book.set_name}` : "",
    book.sub_series ? `תת-סדרה: ${book.sub_series}` : "",
    embAuthorDisplay ? `מחבר: ${embAuthorDisplay}` : "",
    book.volume ? `כרך: ${book.volume}` : "",
    book.coverage_range ? `טווח סימנים/דפים: ${book.coverage_range}` : "",
    embCategoryDisplay ? `קטגוריה: ${embCategoryDisplay}` : "",
    tagsStr ? `נושאים ותגיות: ${tagsStr}` : "",
    book.publisher ? `הוצאה: ${book.publisher}` : "",
    book.edition ? `מהדורה: ${book.edition}` : "",
    book.pub_year ? `שנת הוצאה: ${book.pub_year}` : "",
    book.notes ? `הערות: ${book.notes}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

export async function enrichBookWithGoogleSearch(
  db: DbClient,
  bookInfo: { title: string; author?: string; authors?: string[]; publisher?: string; set_name?: string }
): Promise<{
  standard_title?: string;
  author?: string;
  authors?: string[];
  publisher?: string;
  pub_year?: string;
  description?: string;
  category?: string;
  tags?: string[];
} | null> {
  const cfg = getAiConfig(db);
  if (!cfg.hasAnyKey) return null;

  try {
    const { result: response } = await executeWithModelAndKeyFallback(
      db,
      "gemini-flash-lite-latest",
      false,
      async (apiKey, activeModel, _entry, signal) => {
        const ai = createClient(apiKey);
        return ai.models.generateContent({
          model: activeModel,
          contents: `חפש מידע ביבליוגרפי על הספר התורני הבא: "${bookInfo.title}" ${bookInfo.author ? `מאת ${bookInfo.author}` : ""} ${bookInfo.publisher ? `הוצאת ${bookInfo.publisher}` : ""}.
החזר אך ורק אובייקט JSON תקין עם השדות:
{
  "standard_title": "שם הספר התקני והמלא",
  "authors": ["שם מחבר 1 (עם תואר הרב/רבי כשמתאים, ללא זצ״ל/שליט״א)"],
  "author": "שם המחבר המקובל",
  "publisher": "הוצאה לאור מוכרת",
  "pub_year": "שנת הדפסה עברית או לועזית",
  "description": "תיאור תמציתי ומדויק של תוכן הספר ונושאיו (2-3 משפטים)",
  "category": "קטגוריה תורנית ראשית",
  "tags": ["תגית 1", "תגית 2", "תגית 3"]
}`,
          config: {
            abortSignal: signal,
            tools: [{ googleSearch: {} }],
            responseMimeType: "application/json",
          },
        });
      },
      { timeoutMs: 12_000 }
    );

    const raw = (response.text || "{}").trim();
    const parsed = JSON.parse(raw);
    const enrichedAuthors = normalizeAuthorsList(
      Array.isArray(parsed.authors) && parsed.authors.length > 0
        ? parsed.authors
        : parsed.author
        ? [String(parsed.author)]
        : []
    );
    return {
      standard_title: parsed.standard_title ? String(parsed.standard_title).trim() : undefined,
      authors: enrichedAuthors.length > 0 ? enrichedAuthors : undefined,
      author: enrichedAuthors.length > 0 ? joinAuthorsDisplay(enrichedAuthors) : (parsed.author ? String(parsed.author).trim() : undefined),
      publisher: parsed.publisher ? String(parsed.publisher).trim() : undefined,
      pub_year: parsed.pub_year ? String(parsed.pub_year).trim() : undefined,
      description: parsed.description ? String(parsed.description).trim() : undefined,
      category: parsed.category ? String(parsed.category).trim() : undefined,
      tags: Array.isArray(parsed.tags) ? parseTagsSafe(parsed.tags).slice(0, 8) : undefined,
    };
  } catch (err: any) {
    console.warn("[enrichBookWithGoogleSearch] Google search enrichment skipped safely:", err?.message || err);
    return null;
  }
}
