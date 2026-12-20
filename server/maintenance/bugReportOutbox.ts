import crypto from "node:crypto";
import type { DbClient } from "../db/adapter.ts";
import {
  buildWebhookPayload,
  normalizeReportType,
  sanitizeErrorEntry,
  sanitizeScreenshotBase64,
  type BugReportDeliveryStatus,
  type BugReportTriageStatus,
  type BugReportType,
  type BugReportWebhookPayload,
} from "../../shared/torah/bugReportUtils.ts";

export const WEBHOOK_SETTING_URL = "bug_report_webhook_url";
export const WEBHOOK_SETTING_SECRET = "bug_report_webhook_secret";
export const WEBHOOK_SETTING_ENABLED = "bug_report_webhook_enabled";
export const SETTING_DESKTOP_NOTIFY_ENABLED = "bug_report_desktop_notify";
const MAX_OUTBOX_ATTEMPTS = 10;

export interface BugReportOutboxRow {
  report_id: string;
  report_type: BugReportType;
  title: string;
  category: string;
  description: string;
  context_text: string;
  diagnostics_json: string;
  screenshot_base64: string | null;
  platform: string;
  app_version: string;
  user_email: string;
  firestore_status: BugReportDeliveryStatus;
  email_status: BugReportDeliveryStatus;
  github_issue_url: string | null;
  triage_status?: BugReportTriageStatus;
  resolved_at?: string | null;
  attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WebhookConfig {
  enabled: boolean;
  url: string;
  secret: string;
}

export interface BugReportFirestoreAdapter {
  isConnected: () => boolean;
  submitBugReport: (params: {
    reportId?: string;
    reportType?: BugReportType;
    title: string;
    description: string;
    category: string;
    platform: string;
    appVersion: string;
    diagnostics?: string;
    contextText?: string;
    screenshotBase64?: string;
    userEmail?: string;
  }) => Promise<{ ok: boolean; reportId: string }>;
}

function getSetting(db: DbClient, key: string): string {
  const row = db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
  return row?.value ? String(row.value) : "";
}

function setSetting(db: DbClient, key: string, value: string): void {
  db.run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value
  );
}

export function getBugReportWebhookConfig(db: DbClient): WebhookConfig {
  return {
    enabled: getSetting(db, WEBHOOK_SETTING_ENABLED) === "1",
    url: getSetting(db, WEBHOOK_SETTING_URL).trim(),
    secret: getSetting(db, WEBHOOK_SETTING_SECRET),
  };
}

export function saveBugReportWebhookConfig(
  db: DbClient,
  input: { enabled?: boolean; url?: string; secret?: string; clearSecret?: boolean }
): WebhookConfig {
  if (typeof input.enabled === "boolean") {
    setSetting(db, WEBHOOK_SETTING_ENABLED, input.enabled ? "1" : "0");
  }
  if (typeof input.url === "string") {
    const trimmed = input.url.trim();
    if (trimmed && !/^https?:\/\//i.test(trimmed)) {
      throw new Error("כתובת ה-Webhook חייבת להתחיל ב-https://");
    }
    setSetting(db, WEBHOOK_SETTING_URL, trimmed);
  }
  if (input.clearSecret) {
    setSetting(db, WEBHOOK_SETTING_SECRET, "");
  } else if (typeof input.secret === "string" && input.secret.trim() !== "") {
    setSetting(db, WEBHOOK_SETTING_SECRET, input.secret.trim());
  }
  return getBugReportWebhookConfig(db);
}

export function isWebhookConfigured(cfg: WebhookConfig): boolean {
  return Boolean(cfg.enabled && cfg.url && cfg.secret);
}

export async function sendWebhookReport(
  cfg: WebhookConfig,
  payload: BugReportWebhookPayload,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; error?: string }> {
  if (!cfg.url) return { ok: false, error: "כתובת Webhook לא הוגדרה" };
  if (!cfg.secret) return { ok: false, error: "סוד (Secret) לא הוגדר" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetchImpl(cfg.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "follow",
      signal: ctrl.signal,
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}: ${sanitizeErrorEntry(text || res.statusText)}` };
    }
    if (text.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.ok === false) {
          return { ok: false, error: sanitizeErrorEntry(parsed.error || "ה-Webhook החזיר שגיאה") };
        }
      } catch {}
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: sanitizeErrorEntry(err?.message || "שגיאת רשת בשליחה ל-Webhook") };
  } finally {
    clearTimeout(timer);
  }
}

export function enqueueBugReport(
  db: DbClient,
  params: {
    reportType?: unknown;
    title: string;
    category?: string;
    description?: string;
    contextText?: string;
    diagnostics?: string;
    screenshotBase64?: string | null;
    platform?: string;
    appVersion: string;
    userEmail?: string;
  }
): { reportId: string; emailStatus: BugReportDeliveryStatus } {
  const reportId = `rep_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const nowIso = new Date().toISOString();
  const reportType = normalizeReportType(params.reportType);
  const safeScreenshot = sanitizeScreenshotBase64(params.screenshotBase64);
  const cfg = getBugReportWebhookConfig(db);
  const emailStatus: BugReportDeliveryStatus = isWebhookConfigured(cfg) ? "pending" : "disabled";

  db.run(
    `INSERT INTO bug_report_outbox (
      report_id, report_type, title, category, description, context_text, diagnostics_json,
      screenshot_base64, platform, app_version, user_email, firestore_status, email_status,
      attempts, last_error, next_retry_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 0, NULL, NULL, ?, ?)`,
    reportId,
    reportType,
    String(params.title || "").trim(),
    String(params.category || "כללי").trim(),
    String(params.description || "").trim(),
    String(params.contextText || "").trim(),
    typeof params.diagnostics === "string" ? params.diagnostics : JSON.stringify(params.diagnostics || {}),
    safeScreenshot,
    params.platform || "desktop",
    params.appVersion || "",
    params.userEmail || "desktop-user",
    emailStatus,
    nowIso,
    nowIso
  );

  return { reportId, emailStatus };
}

function computeNextRetryIso(attempts: number): string {
  const delaySec = Math.min(3600, 30 * Math.pow(2, Math.max(0, attempts - 1)));
  return new Date(Date.now() + delaySec * 1000).toISOString();
}

let flushInFlight: Promise<{ processed: number; sentFirestore: number; sentEmail: number }> | null = null;

export async function processPendingBugReports(
  db: DbClient,
  syncService: BugReportFirestoreAdapter | null,
  options?: { fetchImpl?: typeof fetch; forceIgnoreSchedule?: boolean }
): Promise<{ processed: number; sentFirestore: number; sentEmail: number }> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    const nowIso = new Date().toISOString();
    const cfg = getBugReportWebhookConfig(db);
    const webhookReady = isWebhookConfigured(cfg);

    // If user enabled webhook after enqueue, allow previously disabled rows to remain disabled unless manually retried;
    // process rows where either firestore or email still needs sending.
    const rows = db.all<BugReportOutboxRow>(
      `SELECT * FROM bug_report_outbox
       WHERE (firestore_status IN ('pending', 'failed') OR email_status IN ('pending', 'failed'))
         AND attempts < ?
         AND (? = 1 OR next_retry_at IS NULL OR next_retry_at <= ?)
       ORDER BY created_at ASC
       LIMIT 20`,
      MAX_OUTBOX_ATTEMPTS,
      options?.forceIgnoreSchedule ? 1 : 0,
      nowIso
    );

    let processed = 0;
    let sentFirestore = 0;
    let sentEmail = 0;

    for (const row of rows) {
      processed += 1;
      let nextFsStatus = row.firestore_status;
      let nextEmailStatus = row.email_status;
      const errors: string[] = [];
      let attemptedNetwork = false;

      if (nextFsStatus !== "sent" && syncService?.isConnected()) {
        attemptedNetwork = true;
        try {
          await syncService.submitBugReport({
            reportId: row.report_id,
            reportType: normalizeReportType(row.report_type),
            title: row.title,
            description: row.description,
            category: row.category,
            platform: row.platform === "mobile" ? "Mobile" : "Desktop",
            appVersion: row.app_version,
            diagnostics: row.diagnostics_json,
            contextText: row.context_text,
            screenshotBase64: row.screenshot_base64 || undefined,
            userEmail: row.user_email,
          });
          nextFsStatus = "sent";
          sentFirestore += 1;
        } catch (err: any) {
          nextFsStatus = "failed";
          errors.push(`Firestore: ${sanitizeErrorEntry(err?.message || "שגיאה")}`);
        }
      }

      if (nextEmailStatus === "pending" || nextEmailStatus === "failed") {
        if (!webhookReady) {
          nextEmailStatus = "disabled";
        } else {
          attemptedNetwork = true;
          const payload = buildWebhookPayload({
            secret: cfg.secret,
            reportType: normalizeReportType(row.report_type),
            platform: row.platform === "mobile" ? "mobile" : "desktop",
            title: row.title,
            category: row.category,
            description: row.description,
            contextText: row.context_text,
            screenshotBase64: row.screenshot_base64,
          });
          const res = await sendWebhookReport(cfg, payload, options?.fetchImpl);
          if (res.ok) {
            nextEmailStatus = "sent";
            sentEmail += 1;
          } else {
            nextEmailStatus = "failed";
            errors.push(`Email: ${res.error || "שגיאה"}`);
          }
        }
      }

      const nextAttempts = attemptedNetwork ? row.attempts + 1 : row.attempts;
      const hasRemainingFailure = nextFsStatus === "failed" || nextEmailStatus === "failed";
      const nextRetryAt = hasRemainingFailure ? computeNextRetryIso(nextAttempts) : null;
      const lastError = errors.length > 0 ? errors.join(" | ") : (hasRemainingFailure ? row.last_error : null);
      const updatedAt = new Date().toISOString();

      db.run(
        `UPDATE bug_report_outbox
         SET firestore_status = ?, email_status = ?, attempts = ?, last_error = ?, next_retry_at = ?, updated_at = ?
         WHERE report_id = ?`,
        nextFsStatus,
        nextEmailStatus,
        nextAttempts,
        lastError,
        nextRetryAt,
        updatedAt,
        row.report_id
      );
    }

    return { processed, sentFirestore, sentEmail };
  })();

  try {
    return await flushInFlight;
  } finally {
    flushInFlight = null;
  }
}

export function ensureBugReportOutboxColumns(db: DbClient): void {
  try {
    const cols = db.all<{ name: string }>("PRAGMA table_info(bug_report_outbox)");
    if (!Array.isArray(cols) || cols.length === 0) return;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has("triage_status")) {
      db.run("ALTER TABLE bug_report_outbox ADD COLUMN triage_status TEXT NOT NULL DEFAULT 'open'");
    }
    if (!names.has("resolved_at")) {
      db.run("ALTER TABLE bug_report_outbox ADD COLUMN resolved_at TEXT");
    }
  } catch {
    // Non-fatal for minimal test stubs or already-migrated schemas
  }
}

export function isDesktopNotifyEnabled(db: DbClient): boolean {
  const val = getSetting(db, SETTING_DESKTOP_NOTIFY_ENABLED);
  if (val === "") return true; // default: enabled
  return val === "1" || val === "true";
}

export function saveDesktopNotifyEnabled(db: DbClient, enabled: boolean): boolean {
  setSetting(db, SETTING_DESKTOP_NOTIFY_ENABLED, enabled ? "1" : "0");
  return isDesktopNotifyEnabled(db);
}

export function updateLocalBugReportTriage(
  db: DbClient,
  reportId: string,
  triageStatus: BugReportTriageStatus,
  resolvedAtIso: string | null = triageStatus === "resolved" ? new Date().toISOString() : null
): { updated: boolean; resolvedAt: string | null } {
  ensureBugReportOutboxColumns(db);
  const existing = db.get<{ report_id: string }>(
    "SELECT report_id FROM bug_report_outbox WHERE report_id = ?",
    reportId
  );
  if (!existing) return { updated: false, resolvedAt: resolvedAtIso };
  const nowIso = new Date().toISOString();
  const nextResolvedAt = triageStatus === "resolved" ? resolvedAtIso || nowIso : null;
  db.run(
    "UPDATE bug_report_outbox SET triage_status = ?, resolved_at = ?, updated_at = ? WHERE report_id = ?",
    triageStatus,
    nextResolvedAt,
    nowIso,
    reportId
  );
  return { updated: true, resolvedAt: nextResolvedAt };
}

export function listLocalBugReports(db: DbClient, maxItems = 50): BugReportOutboxRow[] {
  ensureBugReportOutboxColumns(db);
  return db.all<BugReportOutboxRow>(
    "SELECT * FROM bug_report_outbox ORDER BY created_at DESC LIMIT ?",
    maxItems
  );
}
