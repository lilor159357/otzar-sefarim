export type BugReportType = "bug" | "idea";
export type BugReportPlatform = "desktop" | "mobile";
export type BugReportDeliveryStatus = "pending" | "sent" | "failed" | "disabled";
export type BugReportTriageStatus = "open" | "resolved";

export const MAX_SCREENSHOT_BASE64_LENGTH = 420_000;
export const MAX_ERROR_BUFFER_SIZE = 10;

export interface BugReportWebhookPayload {
  secret: string;
  reportType: BugReportType;
  platform: BugReportPlatform;
  title: string;
  category: string;
  description: string;
  contextText: string;
  screenshotBase64: string;
}

export interface BugReportListItem {
  reportId: string;
  reportType: BugReportType;
  title: string;
  category: string;
  description: string;
  contextText: string;
  platform: string;
  appVersion: string;
  screenshotBase64: string | null;
  firestoreStatus: BugReportDeliveryStatus | "processed" | "open";
  emailStatus: BugReportDeliveryStatus;
  githubIssueUrl: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  triageStatus: BugReportTriageStatus;
  resolvedAt: string | null;
  source: "local" | "firestore" | "merged";
}

export interface LocalBugReportRowLike {
  report_id: string;
  report_type: string;
  title: string;
  category: string;
  description: string;
  context_text: string;
  platform: string;
  app_version: string;
  screenshot_base64: string | null;
  firestore_status: BugReportDeliveryStatus;
  email_status: BugReportDeliveryStatus;
  github_issue_url: string | null;
  attempts: number;
  last_error: string | null;
  created_at: string;
  triage_status?: string | null;
  resolved_at?: string | null;
}

export interface RemoteBugReportLike {
  reportId: string;
  reportType: BugReportType;
  title: string;
  category: string;
  description: string;
  contextText: string;
  platform: string;
  appVersion: string;
  screenshotBase64: string | null;
  status: string;
  triageStatus?: string | null;
  resolvedAt?: string | null;
  githubIssueUrl: string | null;
  createdAt: string;
}

export function normalizeTriageStatus(raw: unknown): BugReportTriageStatus {
  return String(raw || "").trim().toLowerCase() === "resolved" ? "resolved" : "open";
}

export function mergeBugReportsList(
  localRows: LocalBugReportRowLike[],
  remoteRows: RemoteBugReportLike[]
): { reports: BugReportListItem[]; openCount: number } {
  const byId = new Map<string, BugReportListItem>();
  for (const row of localRows) {
    byId.set(row.report_id, {
      reportId: row.report_id,
      reportType: normalizeReportType(row.report_type),
      title: row.title,
      category: row.category,
      description: row.description,
      contextText: row.context_text,
      platform: row.platform,
      appVersion: row.app_version,
      screenshotBase64: row.screenshot_base64,
      firestoreStatus: row.firestore_status,
      emailStatus: row.email_status,
      githubIssueUrl: row.github_issue_url,
      attempts: row.attempts,
      lastError: row.last_error,
      createdAt: row.created_at,
      triageStatus: normalizeTriageStatus(row.triage_status),
      resolvedAt: row.resolved_at || null,
      source: "local",
    });
  }
  for (const r of remoteRows) {
    const remoteTriage = normalizeTriageStatus(r.triageStatus);
    const remoteResolvedAt = r.resolvedAt || null;
    const existing = byId.get(r.reportId);
    if (existing) {
      existing.source = "merged";
      existing.firestoreStatus = r.status === "processed" ? "processed" : "sent";
      if (r.githubIssueUrl) existing.githubIssueUrl = r.githubIssueUrl;
      if (!existing.screenshotBase64 && r.screenshotBase64) existing.screenshotBase64 = r.screenshotBase64;
      // Remote Firestore triage is the shared source of truth once synced
      if (r.triageStatus === "resolved" || r.triageStatus === "open") {
        existing.triageStatus = remoteTriage;
        existing.resolvedAt = remoteTriage === "resolved" ? (remoteResolvedAt || existing.resolvedAt) : null;
      }
    } else {
      byId.set(r.reportId, {
        reportId: r.reportId,
        reportType: normalizeReportType(r.reportType),
        title: r.title,
        category: r.category,
        description: r.description,
        contextText: r.contextText,
        platform: r.platform,
        appVersion: r.appVersion,
        screenshotBase64: r.screenshotBase64,
        firestoreStatus: r.status === "processed" ? "processed" : "open",
        emailStatus: "disabled",
        githubIssueUrl: r.githubIssueUrl,
        attempts: 0,
        lastError: null,
        createdAt: r.createdAt,
        triageStatus: remoteTriage,
        resolvedAt: remoteTriage === "resolved" ? remoteResolvedAt : null,
        source: "firestore",
      });
    }
  }
  const reports = Array.from(byId.values()).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );
  const openCount = reports.filter((r) => r.triageStatus !== "resolved").length;
  return { reports, openCount };
}

/**
 * Tracks real-time Firestore bug_reports snapshots without firing notification
 * storms on initial load. Emits ONLY reports not seen before whose createdAt
 * is at or after listenerStartedAt.
 */
export class BugReportSnapshotTracker<T extends { reportId: string; createdAt: string; triageStatus?: string | null; resolvedAt?: string | null }> {
  private listenerStartedAtMs: number;
  private initialized = false;
  private seenIds = new Set<string>();
  private cache: T[] = [];

  constructor(listenerStartedAtMs: number = Date.now()) {
    this.listenerStartedAtMs = listenerStartedAtMs;
  }

  public reset(listenerStartedAtMs: number = Date.now()): void {
    this.listenerStartedAtMs = listenerStartedAtMs;
    this.initialized = false;
    this.seenIds.clear();
    this.cache = [];
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  public getCached(): T[] {
    return this.cache.slice();
  }

  public getListenerStartedAtMs(): number {
    return this.listenerStartedAtMs;
  }

  public updateCachedTriage(reportId: string, triageStatus: BugReportTriageStatus, resolvedAt: string | null): void {
    this.cache = this.cache.map((item) =>
      item.reportId === reportId
        ? { ...item, triageStatus, resolvedAt: triageStatus === "resolved" ? resolvedAt : null }
        : item
    );
  }

  public ingestSnapshot(items: T[]): T[] {
    this.cache = items.slice();
    if (!this.initialized) {
      for (const item of items) {
        if (item.reportId) this.seenIds.add(item.reportId);
      }
      this.initialized = true;
      return [];
    }
    const newlyCreated: T[] = [];
    for (const item of items) {
      if (!item.reportId || this.seenIds.has(item.reportId)) continue;
      this.seenIds.add(item.reportId);
      const createdMs = Date.parse(item.createdAt || "");
      if (Number.isFinite(createdMs) && createdMs >= this.listenerStartedAtMs) {
        newlyCreated.push(item);
      }
    }
    return newlyCreated;
  }
}

export function normalizeReportType(raw: unknown): BugReportType {
  return String(raw || "").trim().toLowerCase() === "idea" ? "idea" : "bug";
}

export function sanitizeScreenshotBase64(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_SCREENSHOT_BASE64_LENGTH) return null;
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return null;
  }
  return trimmed.replace(/\s+/g, "");
}

export function sanitizeErrorEntry(raw: unknown): string {
  let s = String(raw || "").replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return "";
  // Redact Google / Gemini API keys
  s = s.replace(/AIza[0-9A-Za-z_-]{16,}/g, "[API_KEY_REDACTED]");
  // Redact bearer / authorization tokens
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]");
  // Redact explicit secrets, passwords, tokens, PINs in key=value or JSON format
  s = s.replace(
    /("?(?:secret|password|passwd|pwd|token|api[_-]?key|apikey|admin[_-]?pin|pin|webhook[_-]?secret|authorization|x-admin-token)"?\s*[:=]\s*["']?)([^"',\s}&]{1,200})/gi,
    "$1[REDACTED]"
  );
  // Redact email addresses
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL_REDACTED]");
  // Redact phone numbers (Israeli & international patterns)
  s = s.replace(/(?:\+?972[-\s]?|0)(?:5\d|[2-489])[-\s]?\d{3}[-\s]?\d{4}/g, "[PHONE_REDACTED]");
  if (s.length > 320) {
    s = s.slice(0, 317) + "...";
  }
  return s;
}

export function buildWebhookPayload(params: {
  secret: string;
  reportType: BugReportType;
  platform: BugReportPlatform;
  title: string;
  category: string;
  description: string;
  contextText: string;
  screenshotBase64?: string | null;
}): BugReportWebhookPayload {
  const safeScreenshot = sanitizeScreenshotBase64(params.screenshotBase64) || "";
  return {
    secret: String(params.secret || ""),
    reportType: normalizeReportType(params.reportType),
    platform: params.platform === "mobile" ? "mobile" : "desktop",
    title: String(params.title || "").trim(),
    category: String(params.category || "כללי").trim(),
    description: String(params.description || "").trim(),
    contextText: String(params.contextText || "").trim(),
    screenshotBase64: safeScreenshot,
  };
}

export function formatReportContextText(info: {
  appVersion?: string;
  platform?: string;
  activeTab?: string;
  openBookBarcode?: string | null;
  lastSearchQuery?: string | null;
  screen?: string;
  counts?: string;
  errors?: string[];
  extra?: string;
}): string {
  const lines: string[] = [];
  if (info.appVersion) lines.push(`גרסה: ${info.appVersion}`);
  if (info.platform) lines.push(`פלטפורמה: ${info.platform}`);
  if (info.activeTab) lines.push(`טאב פעיל: ${info.activeTab}`);
  if (info.openBookBarcode) lines.push(`ברקוד ספר פתוח: ${info.openBookBarcode}`);
  if (info.lastSearchQuery) lines.push(`חיפוש אחרון: ${info.lastSearchQuery}`);
  if (info.screen) lines.push(`מסך: ${info.screen}`);
  if (info.counts) lines.push(`מאגר: ${info.counts}`);
  if (info.extra) lines.push(info.extra);
  if (Array.isArray(info.errors) && info.errors.length > 0) {
    lines.push("שגיאות אחרונות:");
    for (const err of info.errors.slice(-MAX_ERROR_BUFFER_SIZE)) {
      const cleaned = sanitizeErrorEntry(err);
      if (cleaned) lines.push(`- ${cleaned}`);
    }
  }
  return lines.join("\n");
}

export function formatReportFixPrompt(report: Pick<
  BugReportListItem,
  "reportType" | "title" | "category" | "description" | "contextText" | "platform" | "appVersion" | "githubIssueUrl"
>): string {
  const header = report.reportType === "idea" ? "בקשת שיפור / רעיון" : "תקלה / באג לטיפול";
  const parts = [
    `אנא בדוק וטפל ב${header} הבאה במערכת אוצר ספרים:`,
    `כותרת: ${report.title}`,
    `פלטפורמה: ${report.platform}${report.appVersion ? ` (${report.appVersion})` : ""}`,
    `קטגוריה: ${report.category}`,
  ];
  if (report.githubIssueUrl) parts.push(`קישור GitHub Issue: ${report.githubIssueUrl}`);
  if (report.description.trim()) parts.push(`\nתיאור:\n${report.description.trim()}`);
  if (report.contextText.trim()) parts.push(`\nהקשר ושגיאות:\n${report.contextText.trim()}`);
  return parts.join("\n");
}
