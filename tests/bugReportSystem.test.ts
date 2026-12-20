import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildWebhookPayload,
  formatReportContextText,
  formatReportFixPrompt,
  MAX_SCREENSHOT_BASE64_LENGTH,
  sanitizeErrorEntry,
  sanitizeScreenshotBase64,
} from "../shared/torah/bugReportUtils.ts";
import {
  enqueueBugReport,
  processPendingBugReports,
  saveBugReportWebhookConfig,
  sendWebhookReport,
  type BugReportOutboxRow,
} from "../server/maintenance/bugReportOutbox.ts";
import { OtzarFirebaseSyncService } from "../server/sync/firebaseSync.ts";

function createFakeOutboxDb() {
  const settings = new Map<string, string>();
  const rows = new Map<string, BugReportOutboxRow>();
  return {
    settings,
    rows,
    get(sql: string, ...params: any[]) {
      if (sql.includes("FROM settings WHERE key = ?")) {
        const val = settings.get(String(params[0]));
        return val !== undefined ? { value: val } : undefined;
      }
      return undefined;
    },
    all(sql: string, ...params: any[]) {
      if (sql.includes("FROM bug_report_outbox")) {
        const maxAttempts = Number(params[0] ?? 10);
        const force = Number(params[1] ?? 0) === 1;
        const nowIso = String(params[2] || "");
        return Array.from(rows.values()).filter((r) => {
          const needs = ["pending", "failed"].includes(r.firestore_status) || ["pending", "failed"].includes(r.email_status);
          const due = force || !r.next_retry_at || r.next_retry_at <= nowIso;
          return needs && r.attempts < maxAttempts && due;
        });
      }
      return [];
    },
    run(sql: string, ...params: any[]) {
      if (sql.includes("INSERT INTO settings")) {
        settings.set(String(params[0]), String(params[1]));
        return { changes: 1 };
      }
      if (sql.includes("INSERT INTO bug_report_outbox")) {
        const [
          report_id, report_type, title, category, description, context_text, diagnostics_json,
          screenshot_base64, platform, app_version, user_email, email_status, created_at, updated_at,
        ] = params;
        rows.set(String(report_id), {
          report_id, report_type, title, category, description, context_text, diagnostics_json,
          screenshot_base64, platform, app_version, user_email,
          firestore_status: "pending",
          email_status,
          github_issue_url: null,
          attempts: 0,
          last_error: null,
          next_retry_at: null,
          created_at,
          updated_at,
        });
        return { changes: 1 };
      }
      if (sql.includes("UPDATE bug_report_outbox")) {
        const [fsSt, emSt, attempts, lastError, nextRetryAt, updatedAt, reportId] = params;
        const existing = rows.get(String(reportId));
        if (existing) {
          existing.firestore_status = fsSt;
          existing.email_status = emSt;
          existing.attempts = attempts;
          existing.last_error = lastError;
          existing.next_retry_at = nextRetryAt;
          existing.updated_at = updatedAt;
        }
        return { changes: existing ? 1 : 0 };
      }
      return { changes: 0 };
    },
  };
}

test("buildWebhookPayload produces exact schema and sendWebhookReport uses text/plain", async () => {
  const validImg = "data:image/jpeg;base64," + "A".repeat(120);
  const payload = buildWebhookPayload({
    secret: "my-secret",
    reportType: "idea",
    platform: "mobile",
    title: " רעיון חדש ",
    category: " חיפוש ",
    description: " פירוט ",
    contextText: "גרסה: v1.0.53",
    screenshotBase64: validImg,
  });
  assert.deepEqual(Object.keys(payload).sort(), [
    "category", "contextText", "description", "platform", "reportType", "screenshotBase64", "secret", "title",
  ]);
  assert.equal(payload.reportType, "idea");
  assert.equal(payload.platform, "mobile");
  assert.equal(payload.screenshotBase64, validImg);

  let seenContentType = "";
  let seenBody = "";
  const mockFetch = async (_url: any, init: any) => {
    seenContentType = String(init?.headers?.["Content-Type"] || "");
    seenBody = String(init?.body || "");
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const res = await sendWebhookReport(
    { enabled: true, url: "https://script.google.com/macros/s/test/exec", secret: "my-secret" },
    payload,
    mockFetch as any
  );
  assert.equal(res.ok, true);
  assert.equal(seenContentType, "text/plain;charset=utf-8");
  assert.deepEqual(JSON.parse(seenBody), payload);
});

test("sanitizeScreenshotBase64 enforces 420KB limit and image data URL format", () => {
  const ok = "data:image/jpeg;base64," + "B".repeat(200);
  assert.equal(sanitizeScreenshotBase64(ok), ok);
  const tooBig = "data:image/jpeg;base64," + "B".repeat(MAX_SCREENSHOT_BASE64_LENGTH);
  assert.equal(sanitizeScreenshotBase64(tooBig), null);
  assert.equal(sanitizeScreenshotBase64("https://example.com/image.png"), null);
  assert.equal(sanitizeScreenshotBase64("data:text/html;base64,PGh0bWw+"), null);
});

test("sanitizeErrorEntry redacts API keys, tokens, secrets, emails, and phones", () => {
  const raw = "Failed AIzaSyDummyTestKey1234567890abcd Bearer eyJhbGciOiJIUzI1NiJ9 secret=topSecret99 admin_pin: 1234 user@example.com 050-123-4567";
  const cleaned = sanitizeErrorEntry(raw);
  assert.doesNotMatch(cleaned, /AIzaSyDummy/);
  assert.doesNotMatch(cleaned, /eyJhbGci/);
  assert.doesNotMatch(cleaned, /topSecret99/);
  assert.doesNotMatch(cleaned, /user@example.com/);
  assert.doesNotMatch(cleaned, /050-123-4567/);
  assert.match(cleaned, /API_KEY_REDACTED/);
  assert.match(cleaned, /EMAIL_REDACTED/);
  assert.match(cleaned, /PHONE_REDACTED/);

  const ctx = formatReportContextText({ appVersion: "v1.0.88", errors: [raw] });
  assert.doesNotMatch(ctx, /topSecret99/);
  const prompt = formatReportFixPrompt({
    reportType: "bug",
    title: "שגיאה",
    category: "כללי",
    description: "תיאור",
    contextText: ctx,
    platform: "desktop",
    appVersion: "v1.0.88",
    githubIssueUrl: null,
  });
  assert.match(prompt, /תקלה \/ באג לטיפול/);
});

test("firebaseSync.submitBugReport throws when disconnected instead of fake ok:true", async () => {
  const fakeDb = createFakeOutboxDb();
  const svc = new OtzarFirebaseSyncService(fakeDb as any, "C:\\temp", () => {}, undefined, "1.0.88");
  assert.equal(svc.isConnected(), false);
  await assert.rejects(
    () =>
      svc.submitBugReport({
        title: "offline test",
        description: "desc",
        category: "כללי",
        platform: "Desktop",
        appVersion: "1.0.88",
      }),
    /אין חיבור פעיל/
  );
});

test("local outbox saves while offline and never double-sends email once sent", async () => {
  const fakeDb = createFakeOutboxDb();
  saveBugReportWebhookConfig(fakeDb as any, {
    enabled: true,
    url: "https://script.google.com/macros/s/test/exec",
    secret: "s3cr3t",
  });
  const enq = enqueueBugReport(fakeDb as any, {
    reportType: "bug",
    title: "בדיקת תור מקומי",
    category: "כללי",
    description: "נשמר באופליין",
    appVersion: "v1.0.88",
  });
  assert.equal(enq.emailStatus, "pending");

  let emailCalls = 0;
  let fsCalls = 0;
  const mockFetch = async () => {
    emailCalls += 1;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  // First pass: Firestore offline, Email succeeds
  await processPendingBugReports(fakeDb as any, {
    isConnected: () => false,
    submitBugReport: async () => {
      fsCalls += 1;
      return { ok: true, reportId: enq.reportId };
    },
  }, { fetchImpl: mockFetch as any, forceIgnoreSchedule: true });
  assert.equal(emailCalls, 1);
  assert.equal(fsCalls, 0);
  assert.equal(fakeDb.rows.get(enq.reportId)?.email_status, "sent");
  assert.equal(fakeDb.rows.get(enq.reportId)?.firestore_status, "pending");

  // Second pass: Firestore comes online -> only Firestore sends, Email NOT duplicated
  await processPendingBugReports(fakeDb as any, {
    isConnected: () => true,
    submitBugReport: async () => {
      fsCalls += 1;
      return { ok: true, reportId: enq.reportId };
    },
  }, { fetchImpl: mockFetch as any, forceIgnoreSchedule: true });
  assert.equal(emailCalls, 1);
  assert.equal(fsCalls, 1);
  assert.equal(fakeDb.rows.get(enq.reportId)?.firestore_status, "sent");
});
