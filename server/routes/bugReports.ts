import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import type { OtzarFirebaseSyncService } from "../sync/firebaseSync.ts";
import {
  enqueueBugReport,
  getBugReportWebhookConfig,
  listLocalBugReports,
  processPendingBugReports,
  saveBugReportWebhookConfig,
  sendWebhookReport,
} from "../maintenance/bugReportOutbox.ts";
import {
  buildWebhookPayload,
  normalizeReportType,
  type BugReportListItem,
} from "../../shared/torah/bugReportUtils.ts";

export function registerBugReportRoutes(
  app: Express,
  db: DbClient,
  syncService: OtzarFirebaseSyncService,
  appVersion: string
): void {
  // Instant local save + non-blocking background delivery (open to all users)
  app.post("/api/bug-report", (req, res) => {
    try {
      const {
        title,
        description,
        category,
        diagnostics,
        contextText,
        screenshotBase64,
        reportType,
      } = req.body || {};

      if (!title || typeof title !== "string" || !title.trim()) {
        return res.status(400).json({ error: "כותרת הדיווח היא שדה חובה" });
      }

      const diagStr = typeof diagnostics === "string" ? diagnostics : JSON.stringify(diagnostics || {});
      const { reportId, emailStatus } = enqueueBugReport(db, {
        reportType,
        title: title.trim(),
        description: String(description || "").trim(),
        category: String(category || "כללי").trim(),
        contextText: String(contextText || "").trim(),
        diagnostics: diagStr,
        screenshotBase64: typeof screenshotBase64 === "string" ? screenshotBase64 : null,
        platform: "desktop",
        appVersion,
        userEmail: "desktop-user",
      });

      // Kick background worker without blocking response
      setImmediate(() => {
        void processPendingBugReports(db, syncService, { forceIgnoreSchedule: true }).catch(() => {});
      });

      res.json({ ok: true, reportId, queued: true, emailStatus });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "שגיאה בשמירת הדיווח המקומי" });
    }
  });

  // Admin-only: unified view of local outbox + recent Firestore reports
  app.get("/api/bug-reports", requireAdmin, async (_req, res) => {
    try {
      const localRows = listLocalBugReports(db, 60);
      const remoteRows = await syncService.listRecentBugReports(60).catch(() => []);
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
          source: "local",
        });
      }

      for (const r of remoteRows) {
        const existing = byId.get(r.reportId);
        if (existing) {
          existing.source = "merged";
          existing.firestoreStatus = r.status === "processed" ? "processed" : "sent";
          if (r.githubIssueUrl) existing.githubIssueUrl = r.githubIssueUrl;
          if (!existing.screenshotBase64 && r.screenshotBase64) existing.screenshotBase64 = r.screenshotBase64;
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
            source: "firestore",
          });
        }
      }

      const reports = Array.from(byId.values()).sort((a, b) =>
        (b.createdAt || "").localeCompare(a.createdAt || "")
      );
      res.json({ ok: true, reports });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "שגיאה בטעינת הדיווחים" });
    }
  });

  app.post("/api/bug-reports/flush", requireAdmin, async (_req, res) => {
    try {
      const result = await processPendingBugReports(db, syncService, { forceIgnoreSchedule: true });
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "שגיאה בשליחת הדיווחים הממתינים" });
    }
  });

  app.get("/api/bug-reports/webhook-config", requireAdmin, (_req, res) => {
    const cfg = getBugReportWebhookConfig(db);
    res.json({
      enabled: cfg.enabled,
      url: cfg.url,
      hasSecret: Boolean(cfg.secret),
    });
  });

  app.put("/api/bug-reports/webhook-config", requireAdmin, (req, res) => {
    try {
      const { enabled, url, secret, clearSecret } = req.body || {};
      const next = saveBugReportWebhookConfig(db, {
        enabled: typeof enabled === "boolean" ? enabled : undefined,
        url: typeof url === "string" ? url : undefined,
        secret: typeof secret === "string" ? secret : undefined,
        clearSecret: Boolean(clearSecret),
      });
      res.json({
        ok: true,
        enabled: next.enabled,
        url: next.url,
        hasSecret: Boolean(next.secret),
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בשמירת הגדרות Webhook" });
    }
  });

  app.post("/api/bug-reports/webhook-test", requireAdmin, async (req, res) => {
    try {
      const saved = getBugReportWebhookConfig(db);
      const url = typeof req.body?.url === "string" && req.body.url.trim()
        ? req.body.url.trim()
        : saved.url;
      const secret = typeof req.body?.secret === "string" && req.body.secret.trim()
        ? req.body.secret.trim()
        : saved.secret;

      const payload = buildWebhookPayload({
        secret,
        reportType: "idea",
        platform: "desktop",
        title: "מייל בדיקה — אוצר ספרים (Desktop)",
        category: "בדיקת מערכת",
        description: "זוהי הודעת בדיקה מהגדרות התראות הדיווחים והרעיונות למייל.",
        contextText: `גרסה: v${appVersion}\nפלטפורמה: desktop\nזמן: ${new Date().toISOString()}`,
        screenshotBase64: "",
      });

      const outcome = await sendWebhookReport({ enabled: true, url, secret }, payload);
      if (!outcome.ok) {
        return res.status(502).json({ ok: false, error: outcome.error || "שליחת מייל הבדיקה נכשלה" });
      }
      res.json({ ok: true, message: "מייל הבדיקה נשלח בהצלחה!" });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || "שגיאה בשליחת מייל הבדיקה" });
    }
  });
}
