import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  BugReportSnapshotTracker,
  mergeBugReportsList,
  normalizeTriageStatus,
  type LocalBugReportRowLike,
  type RemoteBugReportLike,
} from "../shared/torah/bugReportUtils.ts";
import {
  isDesktopNotifyEnabled,
  saveDesktopNotifyEnabled,
  updateLocalBugReportTriage,
} from "../server/maintenance/bugReportOutbox.ts";

function makeRemote(overrides: Partial<RemoteBugReportLike>): RemoteBugReportLike {
  return {
    reportId: "r1",
    reportType: "bug",
    title: "בדיקה",
    category: "כללי",
    description: "תיאור",
    contextText: "",
    platform: "Mobile",
    appVersion: "v1.0.53",
    screenshotBase64: null,
    status: "open",
    triageStatus: "open",
    resolvedAt: null,
    githubIssueUrl: null,
    createdAt: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

function makeLocal(overrides: Partial<LocalBugReportRowLike>): LocalBugReportRowLike {
  return {
    report_id: "l1",
    report_type: "bug",
    title: "מקומי",
    category: "כללי",
    description: "",
    context_text: "",
    platform: "desktop",
    app_version: "1.0.89",
    screenshot_base64: null,
    firestore_status: "pending",
    email_status: "disabled",
    github_issue_url: null,
    attempts: 0,
    last_error: null,
    created_at: "2026-12-20T10:05:00.000Z",
    triage_status: "open",
    resolved_at: null,
    ...overrides,
  };
}

test("BugReportSnapshotTracker suppresses alerts on initial load and emits only truly new reports", () => {
  const startedAt = Date.parse("2026-12-20T10:00:00.000Z");
  const tracker = new BugReportSnapshotTracker<RemoteBugReportLike>(startedAt);

  // Initial load: even reports after startedAt are suppressed during initial seed
  const initialEmit = tracker.ingestSnapshot([
    makeRemote({ reportId: "old_1", createdAt: "2026-12-19T08:00:00.000Z" }),
    makeRemote({ reportId: "old_2", createdAt: "2026-12-20T09:59:59.000Z" }),
  ]);
  assert.equal(initialEmit.length, 0);
  assert.equal(tracker.isInitialized(), true);
  assert.equal(tracker.getCached().length, 2);

  // Subsequent snapshot containing an unseen old doc + a genuinely new doc
  const secondEmit = tracker.ingestSnapshot([
    makeRemote({ reportId: "brand_new", createdAt: "2026-12-20T10:00:05.000Z", title: "באג חדש" }),
    makeRemote({ reportId: "unseen_older", createdAt: "2026-12-18T00:00:00.000Z" }),
    makeRemote({ reportId: "old_2", createdAt: "2026-12-20T09:59:59.000Z" }),
    makeRemote({ reportId: "old_1", createdAt: "2026-12-19T08:00:00.000Z" }),
  ]);
  assert.deepEqual(secondEmit.map((r) => r.reportId), ["brand_new"]);

  // Re-emitting the same snapshot must NOT alert again
  const thirdEmit = tracker.ingestSnapshot([
    makeRemote({ reportId: "brand_new", createdAt: "2026-12-20T10:00:05.000Z", triageStatus: "resolved" }),
  ]);
  assert.equal(thirdEmit.length, 0);

  // Updating cached triage reflects immediately
  tracker.updateCachedTriage("brand_new", "resolved", "2026-12-20T10:01:00.000Z");
  assert.equal(tracker.getCached()[0].triageStatus, "resolved");
  assert.equal(tracker.getCached()[0].resolvedAt, "2026-12-20T10:01:00.000Z");
});

test("mergeBugReportsList computes openCount accurately and defaults missing triage_status to open", () => {
  const localRows: LocalBugReportRowLike[] = [
    makeLocal({ report_id: "only_local_open", triage_status: undefined }),
    makeLocal({ report_id: "merged_resolved", triage_status: "open" }),
    makeLocal({ report_id: "only_local_resolved", triage_status: "resolved", resolved_at: "2026-12-20T10:06:00.000Z" }),
  ];
  const remoteRows: RemoteBugReportLike[] = [
    makeRemote({ reportId: "merged_resolved", status: "processed", triageStatus: "resolved", resolvedAt: "2026-12-20T10:07:00.000Z" }),
    makeRemote({ reportId: "only_remote_open", status: "processed", triageStatus: undefined }),
    makeRemote({ reportId: "only_remote_resolved", status: "open", triageStatus: "resolved", resolvedAt: "2026-12-20T10:08:00.000Z" }),
  ];

  const { reports, openCount } = mergeBugReportsList(localRows, remoteRows);
  assert.equal(reports.length, 5);
  // Open: only_local_open + only_remote_open (even though status is "processed", triage is open!)
  assert.equal(openCount, 2);
  const merged = reports.find((r) => r.reportId === "merged_resolved");
  assert.equal(merged?.source, "merged");
  assert.equal(merged?.firestoreStatus, "processed");
  assert.equal(merged?.triageStatus, "resolved");
  assert.equal(merged?.resolvedAt, "2026-12-20T10:07:00.000Z");
  assert.equal(normalizeTriageStatus(undefined), "open");
  assert.equal(normalizeTriageStatus("resolved"), "resolved");
});

test("updateLocalBugReportTriage and firebaseSync update triage_status without touching status", () => {
  const sqlCalls: string[] = [];
  const rows = new Map<string, { report_id: string; triage_status: string; resolved_at: string | null }>();
  const settings = new Map<string, string>();
  rows.set("rep_1", { report_id: "rep_1", triage_status: "open", resolved_at: null });

  const fakeDb = {
    all: () => [],
    get: (sql: string, id: string) => {
      if (sql.includes("FROM settings")) {
        const v = settings.get(id);
        return v !== undefined ? { value: v } : undefined;
      }
      return rows.get(id);
    },
    run: (sql: string, ...args: any[]) => {
      sqlCalls.push(sql);
      if (sql.includes("INSERT INTO settings")) {
        settings.set(String(args[0]), String(args[1]));
      } else if (sql.includes("UPDATE bug_report_outbox")) {
        const row = rows.get(String(args[3]));
        if (row) {
          row.triage_status = String(args[0]);
          row.resolved_at = args[1] ?? null;
        }
      }
    },
  };

  assert.equal(isDesktopNotifyEnabled(fakeDb as any), true);
  assert.equal(saveDesktopNotifyEnabled(fakeDb as any, false), false);
  assert.equal(isDesktopNotifyEnabled(fakeDb as any), false);

  const res = updateLocalBugReportTriage(fakeDb as any, "rep_1", "resolved", "2026-12-20T11:00:00.000Z");
  assert.equal(res.updated, true);
  assert.equal(rows.get("rep_1")?.triage_status, "resolved");
  assert.equal(rows.get("rep_1")?.resolved_at, "2026-12-20T11:00:00.000Z");
  assert.ok(sqlCalls.some((s) => s.includes("SET triage_status = ?, resolved_at = ?")));

  // Guardrail: firebaseSync.updateBugReportTriage never writes the GitHub Action "status" field
  const fsSource = fs.readFileSync(path.join(process.cwd(), "server", "sync", "firebaseSync.ts"), "utf8");
  const idx = fsSource.indexOf("public async updateBugReportTriage(");
  assert.ok(idx > 0);
  const methodBody = fsSource.slice(idx, idx + 1100);
  assert.match(methodBody, /triage_status:\s*triageStatus/);
  assert.match(methodBody, /resolved_at:\s*nextResolvedAt/);
  assert.doesNotMatch(methodBody, /\bstatus:\s*/);
});
