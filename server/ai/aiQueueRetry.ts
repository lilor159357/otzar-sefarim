export const DEFAULT_MAX_QUOTA_RETRIES = 5;

const TRANSIENT_QUOTA_RE =
  /השהיית מכסה זמנית|RESOURCE_EXHAUSTED|\b429\b|too many requests|rate[- ]?limit|quota exceeded|resource exhausted|מכסה/i;

export function isTransientQuotaCooldownError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return TRANSIENT_QUOTA_RE.test(msg);
}

export function extractCooldownWaitMs(message: string, defaultMs = 20_000, maxMs = 90_000): number {
  const heMatch = message.match(/בעוד\s+(\d{1,4})\s*שני/);
  if (heMatch) {
    const sec = Number(heMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(maxMs, Math.max(5_000, (sec + 2) * 1000));
    }
  }
  const enMatch = message.match(/retry\s+(?:in|after)\s+(\d{1,4})\s*s/i);
  if (enMatch) {
    const sec = Number(enMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(maxMs, Math.max(5_000, (sec + 2) * 1000));
    }
  }
  return Math.min(maxMs, Math.max(5_000, defaultMs));
}

export interface QueueRetryDecision {
  shouldRetry: boolean;
  nextAttempts: number;
  waitMs: number;
}

export function resolveQueueRetryDecision(
  err: unknown,
  currentAttempts: number,
  maxAttempts = DEFAULT_MAX_QUOTA_RETRIES
): QueueRetryDecision {
  const safeCurrent = Number.isFinite(currentAttempts) && currentAttempts >= 0 ? Math.floor(currentAttempts) : 0;
  if (!isTransientQuotaCooldownError(err)) {
    return { shouldRetry: false, nextAttempts: safeCurrent, waitMs: 0 };
  }
  const nextAttempts = safeCurrent + 1;
  if (nextAttempts > maxAttempts) {
    return { shouldRetry: false, nextAttempts, waitMs: 0 };
  }
  const msg = err instanceof Error ? err.message : String(err || "");
  return {
    shouldRetry: true,
    nextAttempts,
    waitMs: extractCooldownWaitMs(msg),
  };
}
