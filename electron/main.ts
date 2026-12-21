import { app, BrowserWindow, dialog, Menu, Notification, shell } from "electron";
import { autoUpdater } from "electron-updater";
import fs from "fs";
import path from "path";
import { migrateLegacyDataIfNeeded } from "./dataMigration.ts";
import { loadWindowsRootCertificates } from "./windowsCerts.ts";
import { registerScreenshotCaptureIpc } from "./screenshotCapture.ts";
import {
  clearUpdaterHandoff,
  launchStandaloneUpdaterSplash,
  readActiveUpdaterHandoff,
  writeUpdaterProgressStatus,
  type UpdaterHandoffInfo,
} from "./updaterSplash.ts";
import { startOtzarServer, type StartedOtzarServer } from "../server/index.ts";
import type { DesktopUpdaterBridge, DesktopUpdaterSnapshot } from "../server/routes/updater.ts";
import {
  cleanReleaseNotes,
  compareSemver,
  readPendingUpdateNotes,
  readUiPrefs,
} from "../server/sync/releaseNotes.ts";

let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let serverHandle: StartedOtzarServer | null = null;
let isQuittingForUpdate = false;

function createDesktopUpdaterBridge(): DesktopUpdaterBridge {
  const snapshot: DesktopUpdaterSnapshot = {
    isElectron: true,
    isPackaged: app.isPackaged,
    currentVersion: app.getVersion(),
    availableVersion: null,
    releaseNotes: null,
    releaseHighlights: [],
    checking: false,
    downloading: false,
    downloadPercent: 0,
    transferredBytes: 0,
    totalBytes: 0,
    bytesPerSecond: 0,
    downloaded: false,
    hasUpdate: false,
    checkedAt: null,
    error: null,
  };

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on("checking-for-update", () => {
    snapshot.checking = true;
    snapshot.error = null;
  });

  autoUpdater.on("update-available", (info) => {
    snapshot.checking = false;
    snapshot.hasUpdate = true;
    const ver = String(info?.version || "");
    const cleaned = cleanReleaseNotes(info?.releaseNotes, ver);
    snapshot.availableVersion = ver;
    snapshot.releaseNotes = cleaned.summary || null;
    snapshot.releaseHighlights = cleaned.highlights;
    snapshot.checkedAt = new Date().toISOString();
    snapshot.error = null;
  });

  autoUpdater.on("update-not-available", () => {
    snapshot.checking = false;
    snapshot.hasUpdate = false;
    snapshot.availableVersion = null;
    snapshot.checkedAt = new Date().toISOString();
    snapshot.error = null;
  });

  autoUpdater.on("download-progress", (p) => {
    snapshot.downloading = true;
    snapshot.downloadPercent = Math.round(p?.percent || 0);
    snapshot.transferredBytes = Number(p?.transferred || 0);
    snapshot.totalBytes = Number(p?.total || 0);
    snapshot.bytesPerSecond = Number(p?.bytesPerSecond || 0);
  });

  autoUpdater.on("update-downloaded", (info) => {
    snapshot.downloading = false;
    snapshot.downloadPercent = 100;
    if (snapshot.totalBytes > 0) snapshot.transferredBytes = snapshot.totalBytes;
    snapshot.bytesPerSecond = 0;
    snapshot.downloaded = true;
    snapshot.hasUpdate = true;
    const ver = String(info?.version || snapshot.availableVersion || "");
    snapshot.availableVersion = ver;
    if (info?.releaseNotes) {
      const cleaned = cleanReleaseNotes(info.releaseNotes, ver);
      if (cleaned.summary) snapshot.releaseNotes = cleaned.summary;
      if (cleaned.highlights.length > 0) snapshot.releaseHighlights = cleaned.highlights;
    }
    snapshot.error = null;
  });

  function formatUpdaterError(err: unknown): string {
    const raw = String((err as any)?.message || err || "שגיאה בבדיקת עדכון");
    if (raw.includes("404") || raw.includes("No published versions")) {
      return "לא נמצאה גישה לעדכונים ב-GitHub (404) — אם המאגר פרטי, הזן טוקן קריאה (ghp_...) למעלה או הפוך את המאגר לציבורי.";
    }
    if (raw.includes("401") || raw.includes("403")) {
      return "המאגר פרטי (401/403) — הזן טוקן קריאה (ghp_...) בהגדרות העדכון או הפוך את המאגר לציבורי.";
    }
    const headersIdx = raw.indexOf("Headers:");
    const compact = (headersIdx >= 0 && /^\s*\{/.test(raw.slice(headersIdx + 8)) ? raw.slice(0, headersIdx) : raw).trim();
    return (compact || "שגיאה בבדיקת עדכונים מול GitHub").slice(0, 260);
  }

  autoUpdater.on("error", (err) => {
    snapshot.checking = false;
    snapshot.downloading = false;
    snapshot.bytesPerSecond = 0;
    snapshot.error = formatUpdaterError(err);
  });

  function applyFeedConfig(token?: string) {
    if (token && token.trim()) {
      process.env.GH_TOKEN = token.trim();
      autoUpdater.setFeedURL({
        provider: "github",
        owner: "lilor159357",
        repo: "otzar-sefarim",
        private: true,
        token: token.trim(),
      });
    } else {
      delete process.env.GH_TOKEN;
      autoUpdater.setFeedURL({
        provider: "github",
        owner: "lilor159357",
        repo: "otzar-sefarim",
      });
    }
  }

  return {
    getSnapshot: () => ({ ...snapshot }),
    async checkForUpdates(token?: string) {
      snapshot.checkedAt = new Date().toISOString();
      if (!app.isPackaged) {
        snapshot.error = "במצב הרצה מתוך קוד המקור (לפני בניית Setup.exe), העדכון האוטומטי פעיל לאחר התקנת הקובץ המוכן.";
        return { ...snapshot };
      }
      snapshot.checking = true;
      snapshot.error = null;
      try {
        applyFeedConfig(token);
        await autoUpdater.checkForUpdates();
      } catch (err: any) {
        snapshot.error = formatUpdaterError(err);
      } finally {
        snapshot.checking = false;
      }
      return { ...snapshot };
    },
    async downloadAndInstall(backupBeforeUpdate: () => string, token?: string) {
      if (!app.isPackaged) {
        throw new Error("הורדת Setup אוטומטית פעילה בגרסה המותקנת (Setup.exe)");
      }
      const backupPath = backupBeforeUpdate();
      if (snapshot.downloaded) {
        return { ok: true, downloaded: true, installing: true, backupPath, message: "העדכון כבר ירד ומוכן להתקנה" };
      }
      applyFeedConfig(token);
      snapshot.downloading = true;
      snapshot.downloadPercent = 0;
      snapshot.transferredBytes = 0;
      snapshot.totalBytes = 0;
      snapshot.bytesPerSecond = 0;
      if (!snapshot.hasUpdate) {
        await autoUpdater.checkForUpdates();
      }
      if (!snapshot.hasUpdate) {
        snapshot.downloading = false;
        return { ok: true, downloaded: false, installing: false, backupPath, message: "התוכנה כבר בגרסה העדכנית ביותר" };
      }
      await autoUpdater.downloadUpdate();
      return {
        ok: true,
        downloaded: true,
        installing: false,
        backupPath,
        message: "הגרסה החדשה ירדה ומוכנה להתקנה.",
      };
    },
    quitAndInstall() {
      if (isQuittingForUpdate) return;
      isQuittingForUpdate = true;
      const appRoot = app.getAppPath();
      const dataDir = serverHandle?.dataDir || path.join(app.getPath("appData"), "OtzarSefarim", "data");
      const themeSnap = serverHandle?.getThemeSnapshot() || readUiPrefs(dataDir);
      const targetVersion = snapshot.availableVersion || app.getVersion();

      void (async () => {
        try {
          const splashStrings = serverHandle?.getSplashStrings(targetVersion);
          const serverPort = serverHandle?.port || Number(process.env.PORT || 4747);
          // Launch detached native GUI updater splash from %TEMP% before tearing down
          // This persists on-screen throughout NSIS extraction/install with zero file locks
          const splashLaunch = launchStandaloneUpdaterSplash({
            targetVersion,
            darkMode: themeSnap.darkMode,
            themePreset: themeSnap.themePreset,
            serverPort,
            oldProcessId: process.pid,
            appRoot,
            strings: splashStrings,
          });

          // Allow native splash window to appear before tearing down main window
          await new Promise((resolve) => setTimeout(resolve, 350));
          writeUpdaterProgressStatus(splashLaunch.statusFilePath, {
            phase: "backup",
            percent: 12,
            message: "מבצע גיבוי בטיחותי למסד הנתונים...",
            stepLabel: "שלב 1 מתוך 4 · גיבוי וסגירה בטוחה",
            serverPort,
          });

          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.destroy();
            mainWindow = null;
          }

          // Mandatory synchronous sequence: WAL Checkpoint -> pre-update backup -> close Express & SQLite
          serverHandle?.prepareAndCloseForUpdate();
          serverHandle = null;

          writeUpdaterProgressStatus(splashLaunch.statusFilePath, {
            phase: "installing",
            percent: 20,
            message: "הגיבוי הושלם. מפעיל את תוכנית ההתקנה...",
            stepLabel: "שלב 1 מתוך 4 · גיבוי וסגירה בטוחה",
            serverPort,
          });

          // Destroy internal splash if any existed
          destroySplashWindow();

          autoUpdater.quitAndInstall(true, true);
        } catch (err: any) {
          isQuittingForUpdate = false;
          destroySplashWindow();
          dialog.showErrorBox(
            serverHandle?.t("updater.applyErrorDialogTitle") || "שגיאה בהחלת העדכון",
            String(err?.message || serverHandle?.t("updater.applyErrorDialogFallback") || "אירעה שגיאה לפני הפעלת המתקין השקט. הנתונים שלך נשמרו ובטוחים.")
          );
          app.quit();
        }
      })();
    },
  };
}

function resolveAppIconPath(appRoot: string): string | undefined {
  const candidates = [
    path.join(appRoot, "build", "icon.ico"),
    path.join(appRoot, "build", "icon.png"),
    path.join(process.resourcesPath || "", "icon.ico"),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

function resolveSplashHtmlPath(appRoot: string): string | undefined {
  const candidates = [
    path.join(appRoot, "build", "splash.html"),
    path.join(path.resolve(__dirname, ".."), "build", "splash.html"),
    path.join(process.resourcesPath || "", "splash.html"),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

function destroySplashWindow() {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.removeAllListeners("close");
    splashWindow.destroy();
  }
  splashWindow = null;
}

async function createSplashWindow(
  appRoot: string,
  opts: {
    mode: "boot" | "updating";
    version?: string;
    themePreset?: string;
    darkMode?: boolean;
    upgraded?: boolean;
  }
) {
  const splashPath = resolveSplashHtmlPath(appRoot);
  if (!splashPath) return;
  destroySplashWindow();

  const iconPath = resolveAppIconPath(appRoot);
  splashWindow = new BrowserWindow({
    width: 480,
    height: 310,
    resizable: false,
    minimizable: false,
    maximizable: false,
    frame: false,
    center: true,
    alwaysOnTop: false,
    skipTaskbar: opts.mode === "boot",
    backgroundColor: opts.darkMode ? "#0f172a" : "#ffffff",
    icon: iconPath,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  splashWindow.once("ready-to-show", () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.show();
    }
  });

  splashWindow.on("closed", () => {
    splashWindow = null;
  });

  await splashWindow.loadFile(splashPath, {
    query: {
      mode: opts.mode,
      version: opts.version || "",
      theme: opts.themePreset || "default",
      dark: opts.darkMode ? "1" : "0",
      upgraded: opts.upgraded ? "1" : "0",
    },
  });
}

async function createMainWindow(url: string, appRoot: string, darkMode = false, activeHandoff: UpdaterHandoffInfo | null = null, serverPort = 4747) {
  Menu.setApplicationMenu(null);

  const iconPath = resolveAppIconPath(appRoot);
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 680,
    title: "אוצר ספרים - ניהול ספרייה תורנית",
    icon: iconPath,
    backgroundColor: darkMode ? "#0f172a" : "#ffffff",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    destroySplashWindow();
    if (activeHandoff) {
      writeUpdaterProgressStatus(activeHandoff.statusFilePath, {
        phase: "window_ready",
        percent: 100,
        message: "העדכון הושלם בהצלחה!",
        stepLabel: "התוכנה מוכנה לעבודה",
        serverPort,
      });
      clearUpdaterHandoff();
    }
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription) => {
    console.error(`[OtzarDesktop] did-fail-load (${errorCode}): ${errorDescription}`);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      destroySplashWindow();
      const safeErr = String(errorDescription || errorCode).replace(/[<>&"]/g, "");
      const html = `<html dir="rtl"><body style="font-family:Segoe UI,Arial,sans-serif;padding:40px;background:#fff;color:#1e293b;"><h2 style="color:#b91c1c;">שגיאה בטעינת ממשק אוצר ספרים</h2><p>${safeErr}</p><button onclick="location.href=${JSON.stringify(url)}" style="padding:10px 18px;background:#ea580c;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:14px;">נסה לטעון שוב</button></body></html>`;
      void mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    }
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("[OtzarDesktop] render-process-gone:", details);
    if (details.reason !== "clean-exit" && mainWindow && !mainWindow.isDestroyed()) {
      void mainWindow.loadURL(url);
    }
  });

  // Allow local PDF/blob preview windows, send external https links to default browser
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith("blob:") || targetUrl.startsWith("http://127.0.0.1:")) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1000,
          height: 780,
          autoHideMenuBar: true,
          title: "תצוגה מקדימה להדפסה",
          icon: iconPath,
        },
      };
    }
    if (targetUrl.startsWith("https://") || targetUrl.startsWith("http://")) {
      void shell.openExternal(targetUrl);
    }
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      const appRoot = app.getAppPath();
      const targetDataDir = path.join(app.getPath("appData"), "OtzarSefarim", "data");
      const bootPrefs = readUiPrefs(targetDataDir);
      const pendingNotes = readPendingUpdateNotes(targetDataDir);
      const bootUpgraded = Boolean(pendingNotes && compareSemver(app.getVersion(), pendingNotes.targetVersion) >= 0);
      const activeHandoff = readActiveUpdaterHandoff();

      if (activeHandoff) {
        writeUpdaterProgressStatus(activeHandoff.statusFilePath, {
          phase: "booting",
          percent: 82,
          message: `מפעיל את הגרסה החדשה (v${app.getVersion()})...`,
          stepLabel: "שלב 3 מתוך 4 · הפעלת המערכת ומסד הנתונים",
        });
      } else {
        // Show instant branded boot splash from packaged local HTML while server & DB initialize
        await createSplashWindow(appRoot, {
          mode: "boot",
          version: app.getVersion(),
          themePreset: bootPrefs.themePreset,
          darkMode: bootPrefs.darkMode,
          upgraded: bootUpgraded,
        });
      }

      // 1. One-time safe copy-only migration from C:\OtzarSefarim\data -> %AppData%\OtzarSefarim\data
      const extraLegacyCandidates = app.isPackaged ? [] : [path.join(path.resolve(__dirname, ".."), "data")];
      const migration = migrateLegacyDataIfNeeded(targetDataDir, extraLegacyCandidates);

      if (activeHandoff) {
        writeUpdaterProgressStatus(activeHandoff.statusFilePath, {
          phase: "booting",
          percent: 86,
          message: "מאמת אישורי אבטחה והגדרות מערכת...",
          stepLabel: "שלב 3 מתוך 4 · הפעלת המערכת ומסד הנתונים",
        });
      }

      // 2. Load Windows Root CAs (Etrog / Rimon / Hadran SSL support)
      const certSummary = loadWindowsRootCertificates(targetDataDir);
      console.log(
        `[OtzarDesktop] Data dir: ${targetDataDir} | Migration: ${migration.migrated ? migration.sourceDir : "skipped"} | Certs: ${certSummary.loadedCount} (${certSummary.mode})`
      );

      // 3. Start local Express + node:sqlite backend in-process
      const desktopUpdater = createDesktopUpdaterBridge();
      serverHandle = await startOtzarServer({
        rootDir: appRoot,
        dataDir: targetDataDir,
        preferredPort: Number(process.env.PORT || 4747),
        isElectron: true,
        appVersion: app.getVersion(),
        migratedFrom: migration.sourceDir,
        certSummary,
        desktopUpdater,
        onNewBugReport: (report) => {
          try {
            if (!Notification.isSupported()) return;
            const kindLabel = report.reportType === "idea" ? "רעיון חדש" : "באג חדש";
            const platRaw = String(report.platform || "").toLowerCase();
            const platLabel = platRaw.includes("mobile") || platRaw.includes("android") ? "מובייל" : "מחשב";
            const iconPath = resolveAppIconPath(appRoot);
            const notif = new Notification({
              title: `${kindLabel} (${platLabel})`,
              body: report.title || "התקבל דיווח חדש במערכת אוצר ספרים",
              icon: iconPath,
            });
            notif.on("click", () => {
              if (mainWindow && !mainWindow.isDestroyed()) {
                if (mainWindow.isMinimized()) mainWindow.restore();
                mainWindow.show();
                mainWindow.focus();
                mainWindow.webContents.send("otzar:open-bug-reports", { reportId: report.reportId });
              }
            });
            notif.show();
          } catch (err) {
            console.warn("[OtzarDesktop] Failed to show bug report notification:", err);
          }
        },
        onStartupProgress: (stage, port) => {
          if (!activeHandoff) return;
          if (stage === "db_opening") {
            writeUpdaterProgressStatus(activeHandoff.statusFilePath, {
              phase: "db_init",
              percent: 90,
              message: "טוען את מסד הנתונים המקומי...",
              stepLabel: "שלב 3 מתוך 4 · הפעלת המערכת ומסד הנתונים",
            });
          } else if (stage === "routes_ready") {
            writeUpdaterProgressStatus(activeHandoff.statusFilePath, {
              phase: "db_init",
              percent: 93,
              message: "מאתחל שירותי חיפוש והשאלה...",
              stepLabel: "שלב 4 מתוך 4 · פתיחת ממשק הספרייה",
            });
          } else if (stage === "server_listening") {
            writeUpdaterProgressStatus(activeHandoff.statusFilePath, {
              phase: "server_listening",
              percent: 96,
              message: "השרת המקומי פעיל — פותח את ממשק הספרייה...",
              stepLabel: "שלב 4 מתוך 4 · פתיחת ממשק הספרייה",
              serverPort: port,
            });
          }
        },
      });

      // 3b. Register native Electron screenshot capture IPC for BugReportModal
      registerScreenshotCaptureIpc(() => mainWindow);

      // 4. Open normal desktop window
      await createMainWindow(serverHandle.url, appRoot, bootPrefs.darkMode, activeHandoff, serverHandle.port);
    } catch (err) {
      destroySplashWindow();
      console.error("[OtzarDesktop] Fatal startup error:", err);
      app.quit();
    }
  });

  app.on("window-all-closed", () => {
    if (isQuittingForUpdate) return;
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("will-quit", () => {
    try {
      serverHandle?.close();
    } catch {}
  });
}
