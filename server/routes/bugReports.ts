import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import type { OtzarFirebaseSyncService } from "../sync/firebaseSync.ts";
import {
  enqueueBugReport,
  getBugReportWebhookConfig,
  isDesktopNotifyEnabled,
  listLocalBugReports,
  processPendingBugReports,
  saveBugReportWebhookConfig,
  saveDesktopNotifyEnabled,
  sendWebhookReport,
  updateLocalBugReportTriage,
} from "../maintenance/bugReportOutbox.ts";
import {
  buildWebhookPayload,
  mergeBugReportsList,
  type BugReportTriageStatus,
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

  // Admin-only: unified view of local outbox + live Firestore cache
  app.get("/api/bug-reports", requireAdmin, async (_req, res) => {
    try {
      const localRows = listLocalBugReports(db, 60);
      const remoteRows = await syncService.listRecentBugReports(60).catch(() => []);
      const { reports, openCount } = mergeBugReportsList(localRows, remoteRows);
      res.json({ ok: true, reports, openCount });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "שגיאה בטעינת הדיווחים" });
    }
  });

  // Lightweight summary for extension badge polling (no base64 screenshots)
  app.get("/api/bug-reports/summary", requireAdmin, async (_req, res) => {
    try {
      const localRows = listLocalBugReports(db, 60);
      const remoteRows = await syncService.listRecentBugReports(60).catch(() => []);
      const { reports, openCount } = mergeBugReportsList(localRows, remoteRows);
      res.json({ ok: true, openCount, totalCount: reports.length });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "שגיאה בטעינת סיכום הדיווחים" });
    }
  });

  // Shared triage status update (updates triage_status + resolved_at only; NEVER touches status)
  app.patch("/api/bug-reports/:id/triage", requireAdmin, async (req, res) => {
    try {
      const reportId = String(req.params.id || "").trim();
      if (!reportId) {
        return res.status(400).json({ error: "מזהה דיווח חסר" });
      }
      const rawStatus = String(req.body?.triageStatus || "").trim().toLowerCase();
      if (rawStatus !== "open" && rawStatus !== "resolved") {
        return res.status(400).json({ error: "ערך triageStatus לא תקין (חובה open או resolved)" });
      }
      const triageStatus: BugReportTriageStatus = rawStatus;
      const resolvedAt = triageStatus === "resolved" ? new Date().toISOString() : null;

      const localRes = updateLocalBugReportTriage(db, reportId, triageStatus, resolvedAt);
      const remoteRes = await syncService.updateBugReportTriage(reportId, triageStatus, resolvedAt);
      if (!remoteRes.ok && !localRes.updated) {
        return res.status(502).json({ ok: false, error: remoteRes.error || "שגיאה בעדכון סטטוס הדיווח" });
      }

      const localRows = listLocalBugReports(db, 60);
      const remoteRows = await syncService.listRecentBugReports(60).catch(() => []);
      const { openCount } = mergeBugReportsList(localRows, remoteRows);

      res.json({
        ok: true,
        reportId,
        triageStatus,
        resolvedAt: remoteRes.resolvedAt ?? localRes.resolvedAt,
        updatedLocal: localRes.updated,
        updatedFirestore: remoteRes.updatedFirestore,
        openCount,
        warning: remoteRes.ok ? undefined : remoteRes.error,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "שגיאה בעדכון סטטוס הדיווח" });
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
      desktopNotifyEnabled: isDesktopNotifyEnabled(db),
    });
  });

  app.put("/api/bug-reports/webhook-config", requireAdmin, (req, res) => {
    try {
      const { enabled, url, secret, clearSecret, desktopNotifyEnabled } = req.body || {};
      const next = saveBugReportWebhookConfig(db, {
        enabled: typeof enabled === "boolean" ? enabled : undefined,
        url: typeof url === "string" ? url : undefined,
        secret: typeof secret === "string" ? secret : undefined,
        clearSecret: Boolean(clearSecret),
      });
      const notifyEnabled =
        typeof desktopNotifyEnabled === "boolean"
          ? saveDesktopNotifyEnabled(db, desktopNotifyEnabled)
          : isDesktopNotifyEnabled(db);
      res.json({
        ok: true,
        enabled: next.enabled,
        url: next.url,
        hasSecret: Boolean(next.secret),
        desktopNotifyEnabled: notifyEnabled,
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
