import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { formatTemplate, getDefaultString } from "../shared/strings/engine.ts";

export interface UpdaterSplashStrings {
  windowTitle?: string;
  brandLine?: string;
  headline?: string;
  extractingMessage?: string;
  footerSafety?: string;
  stageWaitingOldExit?: string;
  stageRemovingOld?: string;
  stageExtracting?: string;
  stageStartingNew?: string;
  stageCompleted?: string;
  slowHint?: string;
}

export interface UpdaterSplashOptions {
  targetVersion: string;
  darkMode?: boolean;
  themePreset?: string;
  serverPort?: number;
  oldProcessId?: number;
  appRoot?: string;
  installDir?: string;
  strings?: UpdaterSplashStrings;
}

export type UpdaterStatusPhase =
  | "backup"
  | "installing"
  | "booting"
  | "db_init"
  | "server_listening"
  | "window_ready"
  | "error";

export interface UpdaterProgressStatus {
  phase: UpdaterStatusPhase;
  percent: number;
  message: string;
  stepLabel?: string;
  serverPort?: number;
  updatedAtUtcMs?: number;
}

export interface UpdaterHandoffInfo {
  splashPid: number;
  statusFilePath: string;
  configFilePath: string;
  targetVersion: string;
  startedAtUtcMs: number;
}

export interface UpdaterSplashLaunchResult {
  launched: boolean;
  splashPid?: number;
  statusFilePath: string;
  configFilePath: string;
  handoffFilePath: string;
}

interface PreInstallFileSnapshot {
  relPath: string;
  size: number;
  mtimeMs: number;
}

const HANDOFF_MAX_AGE_MS = 3 * 60 * 1000;

export function getUpdaterSplashPaths() {
  const tmpDir = os.tmpdir();
  return {
    splashTempDir: path.join(tmpDir, "otzar-updater-splash"),
    configFilePath: path.join(tmpDir, "otzar-updater-config.json"),
    statusFilePath: path.join(tmpDir, "otzar-updater-status.json"),
    handoffFilePath: path.join(tmpDir, "otzar-updater-handoff.json"),
  };
}

export function writeUpdaterProgressStatus(statusFilePath: string, payload: UpdaterProgressStatus): void {
  if (!statusFilePath) return;
  try {
    const body = JSON.stringify({
      ...payload,
      updatedAtUtcMs: payload.updatedAtUtcMs ?? Date.now(),
    });
    fs.writeFileSync(statusFilePath, body, "utf8");
  } catch (err) {
    console.warn("[UpdaterSplash] Failed to write status update:", err);
  }
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function readActiveUpdaterHandoff(): UpdaterHandoffInfo | null {
  const { handoffFilePath } = getUpdaterSplashPaths();
  try {
    if (!fs.existsSync(handoffFilePath)) return null;
    const raw = fs.readFileSync(handoffFilePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<UpdaterHandoffInfo>;
    if (!parsed || typeof parsed.splashPid !== "number" || !parsed.statusFilePath) {
      return null;
    }
    const ageMs = Date.now() - Number(parsed.startedAtUtcMs || 0);
    if (ageMs < 0 || ageMs > HANDOFF_MAX_AGE_MS || !isProcessAlive(parsed.splashPid)) {
      clearUpdaterHandoff();
      return null;
    }
    return {
      splashPid: parsed.splashPid,
      statusFilePath: parsed.statusFilePath,
      configFilePath: parsed.configFilePath || "",
      targetVersion: parsed.targetVersion || "",
      startedAtUtcMs: Number(parsed.startedAtUtcMs || 0),
    };
  } catch {
    return null;
  }
}

export function clearUpdaterHandoff(): void {
  const { handoffFilePath } = getUpdaterSplashPaths();
  try {
    if (fs.existsSync(handoffFilePath)) {
      fs.unlinkSync(handoffFilePath);
    }
  } catch {
    // Best-effort cleanup
  }
}

function resolveNativeSplashExeSource(appRoot?: string): string | null {
  const candidates = [
    path.join(process.resourcesPath || "", "OtzarUpdaterSplash.exe"),
    appRoot ? path.join(appRoot, "dist-electron", "OtzarUpdaterSplash.exe") : "",
    path.resolve(__dirname, "OtzarUpdaterSplash.exe"),
    path.resolve(__dirname, "..", "dist-electron", "OtzarUpdaterSplash.exe"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function prepareDetachedTempSplashExe(sourceExePath: string, tempDir: string): string {
  fs.mkdirSync(tempDir, { recursive: true });
  const targetExe = path.join(tempDir, "OtzarUpdaterSplash.exe");
  try {
    fs.copyFileSync(sourceExePath, targetExe);
    return targetExe;
  } catch {
    const fallbackExe = path.join(tempDir, `OtzarUpdaterSplash-${Date.now()}.exe`);
    fs.copyFileSync(sourceExePath, fallbackExe);
    return fallbackExe;
  }
}

function snapshotInstallDir(installDir: string): {
  files: PreInstallFileSnapshot[];
  totalBytes: number;
  fileCount: number;
} {
  const files: PreInstallFileSnapshot[] = [];
  let totalBytes = 0;
  let fileCount = 0;

  if (!installDir || !fs.existsSync(installDir)) {
    return { files, totalBytes, fileCount };
  }

  const walk = (dir: string, depth: number) => {
    if (depth > 2) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        try {
          const st = fs.statSync(fullPath);
          const relPath = path.relative(installDir, fullPath).replace(/\\/g, "/");
          totalBytes += st.size;
          fileCount++;
          files.push({
            relPath,
            size: st.size,
            mtimeMs: Math.round(st.mtimeMs),
          });
        } catch {
          // Ignore transient locked file
        }
      }
    }
  };

  walk(installDir, 0);
  return { files, totalBytes, fileCount };
}

export function launchStandaloneUpdaterSplash(opts: UpdaterSplashOptions): UpdaterSplashLaunchResult {
  const version = (opts.targetVersion || "").replace(/^v/i, "").trim();
  const isDark = Boolean(opts.darkMode);
  const theme = opts.themePreset || "default";
  const port = opts.serverPort || 4747;
  const oldPid = opts.oldProcessId || process.pid;
  const startedAtUtcMs = Date.now();
  const paths = getUpdaterSplashPaths();

  const defaultHeadline = version
    ? formatTemplate(getDefaultString("updater.splashHeadline"), { version })
    : getDefaultString("updater.splashHeadlineFallback");

  const resolvedInstallDir =
    opts.installDir ||
    (process.execPath && !/electron\.exe$/i.test(process.execPath) ? path.dirname(process.execPath) : "");

  const snapshot = snapshotInstallDir(resolvedInstallDir);

  writeUpdaterProgressStatus(paths.statusFilePath, {
    phase: "backup",
    percent: 8,
    message: opts.strings?.extractingMessage || getDefaultString("updater.splashExtractingMessage"),
    stepLabel: "שלב 1 מתוך 4 · גיבוי וסגירה בטוחה",
    serverPort: port,
    updatedAtUtcMs: startedAtUtcMs,
  });

  const splashConfig = {
    targetVersion: version,
    darkMode: isDark,
    themePreset: theme,
    serverPort: port,
    oldProcessId: oldPid,
    installDir: resolvedInstallDir,
    preInstallFileCount: snapshot.fileCount,
    preInstallTotalBytes: snapshot.totalBytes,
    preInstallFiles: snapshot.files,
    startedAtUtcMs,
    statusFilePath: paths.statusFilePath,
    handoffFilePath: paths.handoffFilePath,
    configFilePath: paths.configFilePath,
    strings: {
      windowTitle: opts.strings?.windowTitle || getDefaultString("updater.splashWindowTitle"),
      brandLine: opts.strings?.brandLine || getDefaultString("updater.splashBrandLine"),
      headline: opts.strings?.headline || defaultHeadline,
      extractingMessage: opts.strings?.extractingMessage || getDefaultString("updater.splashExtractingMessage"),
      footerSafety: opts.strings?.footerSafety || getDefaultString("updater.splashFooterSafety"),
      stageWaitingOldExit: opts.strings?.stageWaitingOldExit || getDefaultString("updater.splashStageWaitingOldExit"),
      stageRemovingOld: opts.strings?.stageRemovingOld || "מסיר את קבצי הגרסה הקודמת...",
      stageExtracting: opts.strings?.stageExtracting || getDefaultString("updater.splashStageExtracting"),
      stageStartingNew: opts.strings?.stageStartingNew || getDefaultString("updater.splashStageStartingNew"),
      stageCompleted: opts.strings?.stageCompleted || "העדכון הושלם בהצלחה!",
      slowHint: opts.strings?.slowHint || getDefaultString("updater.splashSlowHint"),
      stepBackup: "שלב 1 מתוך 4 · גיבוי וסגירה בטוחה",
      stepInstall: "שלב 2 מתוך 4 · התקנת קבצי המערכת",
      stepBoot: "שלב 3 מתוך 4 · הפעלת המערכת ומסד הנתונים",
      stepUi: "שלב 4 מתוך 4 · פתיחת ממשק הספרייה",
      stepDone: "התוכנה מוכנה לעבודה",
    },
  };

  fs.writeFileSync(paths.configFilePath, JSON.stringify(splashConfig, null, 2), "utf8");

  const sourceExe = resolveNativeSplashExeSource(opts.appRoot);
  if (!sourceExe) {
    console.warn("[UpdaterSplash] Native OtzarUpdaterSplash.exe was not found; continuing silent update.");
    return {
      launched: false,
      statusFilePath: paths.statusFilePath,
      configFilePath: paths.configFilePath,
      handoffFilePath: paths.handoffFilePath,
    };
  }

  try {
    const tempSplashExe = prepareDetachedTempSplashExe(sourceExe, paths.splashTempDir);
    const child = spawn(tempSplashExe, ["--config", paths.configFilePath], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();

    if (child.pid) {
      const handoff: UpdaterHandoffInfo = {
        splashPid: child.pid,
        statusFilePath: paths.statusFilePath,
        configFilePath: paths.configFilePath,
        targetVersion: version,
        startedAtUtcMs,
      };
      fs.writeFileSync(paths.handoffFilePath, JSON.stringify(handoff, null, 2), "utf8");
    }

    return {
      launched: true,
      splashPid: child.pid,
      statusFilePath: paths.statusFilePath,
      configFilePath: paths.configFilePath,
      handoffFilePath: paths.handoffFilePath,
    };
  } catch (err) {
    console.error("[UpdaterSplash] Failed to spawn native splash executable:", err);
    return {
      launched: false,
      statusFilePath: paths.statusFilePath,
      configFilePath: paths.configFilePath,
      handoffFilePath: paths.handoffFilePath,
    };
  }
}
