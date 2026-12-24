import express, { type Express, type NextFunction, type Request, type Response } from "express";
import fs from "fs";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";
import { openDatabase } from "./db/adapter.ts";
import { initSchemaAndSeed } from "./db/schema.ts";
import { runStartupMigrations } from "./db/startupMigrations.ts";
import { registerHealthAndSettingsRoutes } from "./routes/healthAndSettings.ts";
import { registerCabinetRoutes } from "./routes/cabinets.ts";
import { registerCabinetShelvesRoutes } from "./routes/cabinetShelves.ts";
import { registerBookSetRoutes } from "./routes/bookSets.ts";
import { registerBookRoutes } from "./routes/books.ts";
import { registerCirculationRoutes } from "./routes/circulation.ts";
import { registerCatalogAiRoutes } from "./routes/catalogAi.ts";
import { registerLabelsAndAdminRoutes } from "./routes/labelsAndAdmin.ts";
import { registerShelfAuditRoutes } from "./routes/shelfAudits.ts";
import { registerNormalizationRoutes } from "./routes/normalization.ts";
import { registerCategoryTaxonomyRoutes } from "./routes/categoryTaxonomy.ts";
import { registerCsvPatchRoutes } from "./routes/csvPatch.ts";
import { registerCsvPendingProposalRoutes } from "./routes/csvPendingProposals.ts";
import { registerDataQualityRoutes } from "./routes/dataQuality.ts";
import { registerLegacyImportRoutes } from "./routes/legacyImport.ts";
import { registerBugReportRoutes } from "./routes/bugReports.ts";
import { isDesktopNotifyEnabled, processPendingBugReports } from "./maintenance/bugReportOutbox.ts";
import { pruneBackupsDir, pruneSyncedOutbox } from "./maintenance/backupManager.ts";
import { registerSyncRoutes } from "./routes/sync.ts";
import { registerStringsRoutes } from "./routes/strings.ts";
import { DesktopStringsStore } from "./strings/stringsStore.ts";
import type { StringsTranslateFn } from "../shared/strings/engine.ts";
import type { UpdaterSplashStrings } from "../electron/updaterSplash.ts";
import { OtzarFirebaseSyncService } from "./sync/firebaseSync.ts";
import { loadWindowsRootCertificates } from "../electron/windowsCerts.ts";
import {
  createBackupFile,
  registerUpdaterRoutes,
  scheduleStartupAutoUpdateCheck,
  type DesktopUpdaterBridge,
  type UpdaterRestartHooks,
} from "./routes/updater.ts";
import { saveUiPrefs, type UiPrefsSnapshot } from "./sync/releaseNotes.ts";

export interface OtzarServerOptions {
  rootDir?: string;
  dataDir?: string;
  preferredPort?: number;
  isElectron?: boolean;
  appVersion?: string;
  migratedFrom?: string | null;
  certSummary?: { loadedCount: number; mode: string };
  desktopUpdater?: DesktopUpdaterBridge;
  onStartupProgress?: (stage: "db_opening" | "routes_ready" | "server_listening", port?: number) => void;
  onNewBugReport?: (report: {
    reportId: string;
    reportType: "bug" | "idea";
    title: string;
    platform: string;
    createdAt: string;
  }) => void;
}

export interface StartedOtzarServer {
  app: Express;
  port: number;
  url: string;
  dataDir: string;
  dbPath: string;
  t: StringsTranslateFn;
  getSplashStrings: (targetVersion: string) => UpdaterSplashStrings;
  getThemeSnapshot: () => UiPrefsSnapshot;
  prepareAndCloseForUpdate: () => { backupPath: string; themePreset: string; darkMode: boolean };
  close: () => void;
}

function resolveDefaultRootDir(): string {
  if (typeof __dirname !== "undefined" && __dirname) {
    return path.resolve(__dirname, "..");
  }
  try {
    const metaUrl = import.meta?.url;
    if (metaUrl) {
      return path.resolve(path.dirname(fileURLToPath(metaUrl)), "..");
    }
  } catch {}
  return process.cwd();
}

function readPackageVersion(rootDir: string): string {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
    return typeof raw?.version === "string" ? raw.version : "1.0.0";
  } catch {
    return "1.0.0";
  }
}

function findFreePort(startPort: number): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => resolve(findFreePort(startPort + 1)));
    server.listen(startPort, "127.0.0.1", () => {
      server.close(() => resolve(startPort));
    });
  });
}

export async function startOtzarServer(options: OtzarServerOptions = {}): Promise<StartedOtzarServer> {
  const ROOT_DIR = options.rootDir || resolveDefaultRootDir();
  const DATA_DIR = options.dataDir || process.env.OTZAR_DATA_DIR || path.join(ROOT_DIR, "data");
  const DB_PATH = path.join(DATA_DIR, "otzar.db");
  const appVersion = options.appVersion || readPackageVersion(ROOT_DIR);

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(path.join(DATA_DIR, "ai_images"), { recursive: true });
  fs.mkdirSync(path.join(DATA_DIR, "backups"), { recursive: true });
  if (!options.isElectron && process.platform === "win32") {
    loadWindowsRootCertificates(DATA_DIR);
  }

  const dbExistedBeforeOpen = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;
  options.onStartupProgress?.("db_opening");
  const db = await openDatabase(DB_PATH);
  initSchemaAndSeed(db);
  runStartupMigrations(db, dbExistedBeforeOpen, appVersion);

  const getThemeSnapshot = (): UiPrefsSnapshot => {
    const preset = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'theme_preset'")?.value || "default";
    const mode = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'theme_mode'")?.value || "light";
    return { themePreset: preset, darkMode: mode === "dark" };
  };
  saveUiPrefs(DATA_DIR, getThemeSnapshot());

  const stringsStore = new DesktopStringsStore(DATA_DIR);
  const app = express();
  app.use(express.json({ limit: "25mb" }));
  let syncService: OtzarFirebaseSyncService | null = null;
  const notifyLocalMutation = () => {
    syncService?.notifyLocalMutation();
  };
  app.use((req, res, next) => {
    if (req.method !== "GET" && /^\/api\/(books|cabinets|borrowers|loans|labels|ai-queue|ai\/reindex-embeddings|settings)/.test(req.path)) {
      res.on("finish", () => {
        if (res.statusCode < 400) {
          syncService?.notifyLocalMutation();
        }
      });
    }
    next();
  });

  // Health & Settings
  registerHealthAndSettingsRoutes(app, {
    db,
    dataDir: DATA_DIR,
    appVersion,
    isElectron: options.isElectron,
    migratedFrom: options.migratedFrom,
    certSummary: options.certSummary,
    getThemeSnapshot,
    getSyncService: () => syncService,
  });

  // Cabinets (/api/cabinets/layout/batch strictly before /api/cabinets/:id)
  registerCabinetRoutes(app, db, stringsStore.t);
  registerCabinetShelvesRoutes(app, db, notifyLocalMutation);

  // Specific /api/books/* set & bulk routes strictly BEFORE parameterized /api/books/:barcode
  registerBookSetRoutes(app, db, notifyLocalMutation, () => syncService);

  // Stage 3: Circulation, Borrowers & CSV/Excel Import
  registerCirculationRoutes(app, db, stringsStore.t);

  // Stage 4: Catalog AI Queue, Image Compression & 768d Embeddings
  const aiHooks = registerCatalogAiRoutes(app, db, DATA_DIR, notifyLocalMutation, stringsStore.t, () => syncService);

  // Parameterized /api/books/:barcode registered strictly AFTER all static /api/books/* routes
  registerBookRoutes(app, db, stringsStore.t, notifyLocalMutation);

  // Stage 5: A4 Barcode PDF Labels, Backup/Export & Admin PIN Auth
  registerLabelsAndAdminRoutes(app, db, DATA_DIR, stringsStore.t);
  registerShelfAuditRoutes(app, db, DATA_DIR, notifyLocalMutation);
  registerNormalizationRoutes(app, db, notifyLocalMutation);
  registerCategoryTaxonomyRoutes(app, db, DATA_DIR, notifyLocalMutation, () => syncService);
  registerCsvPatchRoutes(app, db, DATA_DIR, notifyLocalMutation, stringsStore.t);
  registerCsvPendingProposalRoutes(app, db, DATA_DIR, notifyLocalMutation);
  registerDataQualityRoutes(app, db);
  registerLegacyImportRoutes(app, db, ROOT_DIR, notifyLocalMutation, () => syncService, DATA_DIR);

  try { pruneBackupsDir(path.join(DATA_DIR, "backups")); } catch {}
  try { pruneSyncedOutbox(db, 30); } catch {}

  // Stage 6: Auto-Update & GitHub Sync
  const updaterHooks: UpdaterRestartHooks = {};
  registerUpdaterRoutes(app, db, ROOT_DIR, DATA_DIR, updaterHooks, options.desktopUpdater, appVersion, stringsStore.t);

  // Stage 7: Bidirectional Firebase Firestore Delta Sync & Mobile Relay Listener
  syncService = new OtzarFirebaseSyncService(
    db,
    DATA_DIR,
    () => aiHooks.triggerQueueProcessing(),
    stringsStore,
    appVersion,
    () => {
      void processPendingBugReports(db, syncService, { forceIgnoreSchedule: true }).catch(() => {});
    }
  );
  registerSyncRoutes(app, db, syncService, stringsStore.t);
  syncService.setOnNewBugReport((report) => {
    if (!isDesktopNotifyEnabled(db)) return;
    options.onNewBugReport?.({
      reportId: report.reportId,
      reportType: report.reportType,
      title: report.title,
      platform: report.platform,
      createdAt: report.createdAt,
    });
  });
  registerBugReportRoutes(app, db, syncService, appVersion);
  const bugOutboxTimer = setInterval(() => {
    void processPendingBugReports(db, syncService).catch(() => {});
  }, 60_000);
  bugOutboxTimer.unref?.();

  // Central Strings & Hot Overrides API
  registerStringsRoutes(app, stringsStore, syncService);
  void syncService.connect().catch(() => {});

  // Guarantee JSON errors and 404 responses for /api/* routes (never leak HTML error pages)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "נתיב השרת המבוקש לא נמצא" });
  });
  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (!req.path.startsWith("/api")) return next(err);
    if (err?.type === "entity.too.large" || err?.status === 413) {
      return res.status(413).json({ error: "התמונה או הבקשה גדולים מדי לשליחה — נסה תמונה קטנה יותר" });
    }
    if (err instanceof SyntaxError || err?.status === 400) {
      return res.status(400).json({ error: "מבנה הבקשה (JSON) אינו תקין" });
    }
    console.error(`[API Error] ${req.method} ${req.originalUrl}:`, err);
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
    return res.status(status).json({ error: String(err?.message || "שגיאה פנימית בשרת") });
  });

  const distDir = path.join(ROOT_DIR, "dist", "client");
  if (fs.existsSync(path.join(distDir, "index.html")) && process.env.VITE_DEV !== "1") {
    app.use(express.static(distDir));
    app.get("*", (_req, res) => res.sendFile(path.join(distDir, "index.html")));
  } else if (!options.isElectron || process.env.VITE_DEV === "1") {
    const vitePkgName = "vite";
    const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkgName);
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
      configFile: path.join(ROOT_DIR, "vite.config.ts"),
    });
    app.use(vite.middlewares);
  } else {
    app.get("*", (_req, res) => {
      res.status(503).send("Client build (dist/client/index.html) not found. Run npm run build first.");
    });
  }

  options.onStartupProgress?.("routes_ready");
  const preferredPort = options.preferredPort ?? Number(process.env.PORT || 4747);
  const port = await findFreePort(preferredPort);
  const url = `http://127.0.0.1:${port}`;
  const httpServer = await new Promise<ReturnType<Express["listen"]>>((resolve) => {
    const srv = app.listen(port, "127.0.0.1", () => {
      console.log(`OTZAR_SEFARIM_READY ${url} (SQLite driver: ${db.driverName})`);
      options.onStartupProgress?.("server_listening", port);
      resolve(srv);
    });
  });

  let serverClosed = false;

  const close = () => {
    if (serverClosed) return;
    serverClosed = true;
    try {
      updaterHooks.cancelStartupCheck?.();
    } catch {}
    void syncService?.stop().catch(() => {});
    try {
      (httpServer as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
      httpServer.close();
    } catch {}
    try {
      db.checkpoint();
    } catch {}
    try {
      db.close();
    } catch {}
  };

  const prepareAndCloseForUpdate = () => {
    const themeSnap = getThemeSnapshot();
    saveUiPrefs(DATA_DIR, themeSnap);
    if (serverClosed) {
      return { backupPath: "", ...themeSnap };
    }
    try {
      updaterHooks.cancelStartupCheck?.();
    } catch {}
    void syncService?.stop().catch(() => {});
    // 1. Synchronous WAL Checkpoint before backup
    db.checkpoint();
    // 2. Synchronous pre-update backup
    const backupPath = createBackupFile(db, DATA_DIR, "pre-update");
    if (!backupPath || !fs.existsSync(backupPath) || fs.statSync(backupPath).size === 0) {
      throw new Error(stringsStore.t("errors.backupFailed"));
    }
    // 3. Full synchronous teardown of Express & SQLite locks
    serverClosed = true;
    try {
      (httpServer as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
      httpServer.close();
    } catch {}
    db.close();
    return { backupPath, ...themeSnap };
  };

  updaterHooks.closeServer = close;
  scheduleStartupAutoUpdateCheck(db, ROOT_DIR, DATA_DIR, updaterHooks, options.desktopUpdater);

  const getSplashStrings = (targetVersion: string): UpdaterSplashStrings => {
    const cleanVer = (targetVersion || "").replace(/^v/i, "").trim();
    return {
      windowTitle: stringsStore.t("updater.splashWindowTitle"),
      brandLine: stringsStore.t("updater.splashBrandLine"),
      headline: cleanVer
        ? stringsStore.t("updater.splashHeadline", { version: cleanVer })
        : stringsStore.t("updater.splashHeadlineFallback"),
      extractingMessage: stringsStore.t("updater.splashExtractingMessage"),
      footerSafety: stringsStore.t("updater.splashFooterSafety"),
    };
  };

  return {
    app,
    port,
    url,
    dataDir: DATA_DIR,
    dbPath: db.dbPath,
    t: stringsStore.t,
    getSplashStrings,
    getThemeSnapshot,
    prepareAndCloseForUpdate,
    close,
  };
}

const entryArg = process.argv[1] ? path.resolve(process.argv[1]).toLowerCase() : "";
const isRunningAsServerCli =
  !process.versions.electron &&
  (process.env.OTZAR_STANDALONE_SERVER === "1" ||
    entryArg.endsWith(`${path.sep}server${path.sep}index.ts`) ||
    entryArg.endsWith(`${path.sep}server${path.sep}index.js`) ||
    entryArg.endsWith(`${path.sep}server${path.sep}index.cjs`));

if (isRunningAsServerCli) {
  startOtzarServer().catch((err) => {
    console.error("Failed to start Otzar Sefarim server:", err);
    process.exit(1);
  });
}
