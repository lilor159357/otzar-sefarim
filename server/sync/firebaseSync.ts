import fs from "fs";
import path from "path";
import crypto from "crypto";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { pruneSyncedOutbox } from "../maintenance/backupManager.ts";
import {
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import type { DbClient } from "../db/adapter.ts";
import { RelayChunkAssembler, type RelayAssemblyCompletion } from "./relayChunkAssembler.ts";
import { parseTagsSafe } from "../../shared/torah/tags.ts";
import { parseOverflowSide } from "../../shared/torah/overflowShelfGeometry.ts";
import {
  processLegacyVerifyRequest,
  serializeLegacyItemForFirestore,
  type LegacyImportItemDto,
  type LegacyVerifyAction,
} from "../legacyImport/legacyImportRepo.ts";
import { decideLegacyClaimAction } from "../../shared/torah/legacyDiffRules.ts";
import { mergePulledLegacyItemsFromFirestore, parseLegacySetIdsField } from "../legacyImport/legacyAiBridge.ts";
import {
  BugReportSnapshotTracker,
  normalizeTriageStatus,
  type BugReportTriageStatus,
  type RemoteBugReportLike,
} from "../../shared/torah/bugReportUtils.ts";
import { applyInitialRelayCopiesCount } from "../../shared/torah/relayCopies.ts";
import {
  applyInitialRelayShelfMeasuredMeta,
  parseIsoTimestampMs,
  resolveNextLocationUpdatedAt,
} from "../../shared/torah/measuredShelfStale.ts";
import { normalizeAiCsvStatus, resolveBookAiCsvStatus } from "../../shared/aiCsvStatus.ts";
import {
  joinAuthorsDisplay,
  normalizeAuthorsList,
  normalizeCategoriesList,
  normalizeGlobalNumberRange,
  normalizeTitlesList,
  parseSideWallMode,
  resolveBookAuthors,
  resolveBookCategories,
  resolveBookTitles,
  serializeAuthorsJson,
  serializeCategoriesJson,
  serializeTitlesJson,
} from "../../shared/torah/volumeAndCoverage.ts";
import {
  buildCabinetShelfSyncId,
  normalizeShelfNumber,
  parseShelfType,
} from "../../shared/torah/shelfModel.ts";
import type { DesktopStringsStore } from "../strings/stringsStore.ts";
import type { StringOverrideRecord } from "../../shared/strings/engine.ts";
import {
  buildNormalizedBookSearch,
  DEMO_BOOK_BARCODES,
  DEMO_BOOK_TITLES,
  DEMO_BORROWER_NAMES,
  DEMO_CABINET_CODES,
  enqueueSyncOutbox,
  newSyncId,
} from "../db/schema.ts";
import {
  readPendingProposalsMap,
  removePendingProposalsForBarcodes,
  renamePendingProposalBarcode,
} from "../routes/csvPendingProposalsStore.ts";
import {
  applyRemotePendingProposals,
  buildPendingProposalsFirestorePayload,
  isPendingProposalsDirty,
  markPendingProposalsClean,
  shouldPushPendingProposals,
} from "./pendingProposalsSync.ts";

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export interface SparkUsageStats {
  date: string;
  reads: number;
  writes: number;
  deletes: number;
  relayProcessed: number;
  limits: {
    reads: number;
    writes: number;
    deletes: number;
  };
}

export interface DemoCatalogStatus {
  demoBooksCount: number;
  duplicateDemoCount: number;
  isPureDemo: boolean;
}

export interface FirebaseSyncStatus {
  enabled: boolean;
  configured: boolean;
  connected: boolean;
  syncing: boolean;
  offline: boolean;
  projectId: string | null;
  email: string | null;
  uid: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  pendingOutboxCount: number;
  pendingRelayLocalCount: number;
  pendingBarcodeBooksCount: number;
  syncEmbeddings: boolean;
  initialSeedDone: boolean;
  deviceId: string;
  demoStatus: DemoCatalogStatus;
  spark: SparkUsageStats;
}

const DEMO_TITLE_SET = new Set<string>(DEMO_BOOK_TITLES);
const DEMO_BARCODE_SET = new Set<string>(DEMO_BOOK_BARCODES);
const AI_BACKUP_KEYS = [
  "ai_api_key",
  "ai_keys_pool",
  "ai_cover_model",
  "ai_model",
  "ai_fallback_model",
  "ai_auto_fallback",
  "ai_internet_enrichment",
  "ai_request_timeout_sec",
  "ai_key_cooldown_sec",
  "embedding_model",
  "ai_delay_ms",
] as const;

export function detectLocalDemoStatus(db: DbClient): DemoCatalogStatus {
  const activeBooks = db.all<{
    barcode: string;
    title: string;
    author: string;
    volume: string;
    barcode_status: string;
    sync_id: string | null;
  }>("SELECT barcode, title, author, volume, barcode_status, sync_id FROM books WHERE deleted_at IS NULL");

  const assignedBySig = new Set<string>();
  for (const b of activeBooks) {
    if (!String(b.barcode || "").startsWith("MOB-") && b.barcode_status !== "pending_barcode") {
      assignedBySig.add(`${String(b.title || "").trim()}|${String(b.author || "").trim()}|${String(b.volume || "").trim()}`);
    }
  }

  let demoBooksCount = 0;
  let duplicateDemoCount = 0;
  for (const b of activeBooks) {
    const barcode = String(b.barcode || "").trim();
    const title = String(b.title || "").trim();
    const sid = String(b.sync_id || "").trim();
    const isDemoTitle = DEMO_TITLE_SET.has(title);
    const isDemoBook =
      sid.startsWith("demo-book-") ||
      (isDemoTitle && (DEMO_BARCODE_SET.has(barcode) || barcode.startsWith("MOB-")));
    if (isDemoBook) demoBooksCount++;

    const sig = `${title}|${String(b.author || "").trim()}|${String(b.volume || "").trim()}`;
    if (barcode.startsWith("MOB-") && (isDemoTitle || assignedBySig.has(sig))) {
      duplicateDemoCount++;
    }
  }

  const activeLoansCount =
    db.get<{ c: number }>("SELECT COUNT(*) AS c FROM loans WHERE deleted_at IS NULL")?.c ?? 0;
  const isPureDemo =
    activeBooks.length > 0 &&
    activeBooks.length <= 6 &&
    demoBooksCount === activeBooks.length &&
    duplicateDemoCount === 0 &&
    activeLoansCount === 0;

  return { demoBooksCount, duplicateDemoCount, isPureDemo };
}

function countUniqueAiKeysFromMap(map: Record<string, string>): number {
  const seen = new Set<string>();
  const single = String(map.ai_api_key || "").trim();
  if (single) seen.add(single);
  try {
    const arr = JSON.parse(map.ai_keys_pool || "[]");
    if (Array.isArray(arr)) {
      for (const item of arr) {
        const k =
          typeof item === "string"
            ? item.trim()
            : String(item?.apiKey || item?.key || "").trim();
        if (k) seen.add(k);
      }
    }
  } catch {}
  return seen.size;
}

const SPARK_LIMITS = { reads: 50000, writes: 20000, deletes: 20000 };

export const FIRESTORE_RULES_TEMPLATE = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() {
      return request.auth != null && request.auth.token.email != null;
    }

    function isValidSyncDoc() {
      return request.resource.data.sync_id is string
        && request.resource.data.sync_id.size() > 0
        && request.resource.data.updated_at is string
        && request.resource.data.updated_at.size() > 0;
    }

    match /cabinets/{syncId} {
      allow read: if isSignedIn();
      allow create, update: if isSignedIn() && isValidSyncDoc();
      allow delete: if isSignedIn();
    }

    match /cabinet_shelves/{syncId} {
      allow read: if isSignedIn();
      allow create, update: if isSignedIn() && isValidSyncDoc();
      allow delete: if isSignedIn();
    }

    match /books/{syncId} {
      allow read: if isSignedIn();
      allow create, update: if isSignedIn() && isValidSyncDoc();
      allow delete: if isSignedIn();
    }

    match /borrowers/{syncId} {
      allow read: if isSignedIn();
      allow create, update: if isSignedIn() && isValidSyncDoc();
      allow delete: if isSignedIn();
    }

    match /loans/{syncId} {
      allow read: if isSignedIn();
      allow create, update: if isSignedIn() && isValidSyncDoc();
      allow delete: if isSignedIn();
    }

    match /library_meta/{docId} {
      allow read, write: if isSignedIn();
    }

    match /ui_strings/{stringKey} {
      allow read: if isSignedIn();
      allow create, update: if isSignedIn()
        && request.resource.data.key is string
        && request.resource.data.key == stringKey
        && request.resource.data.value is string
        && request.resource.data.value.size() > 0
        && request.resource.data.value.size() <= 1000
        && request.resource.data.updatedAt is string
        && request.resource.data.promoted_desktop is bool
        && request.resource.data.promoted_mobile is bool;
      allow delete: if isSignedIn();
    }

    match /ai_relay_queue/{relayId} {
      allow read, delete: if isSignedIn();
      allow create, update: if isSignedIn()
        && request.resource.data.relay_id is string
        && request.resource.data.image_base64 is string
        && request.resource.data.image_base64.size() > 0
        && request.resource.data.image_base64.size() <= 900000
        && request.resource.data.created_at is string;
    }

    match /legacy_import_items/{itemId} {
      allow read: if isSignedIn();
      allow create, update: if isSignedIn()
        && request.resource.data.id is string
        && request.resource.data.updated_at is string;
      allow delete: if isSignedIn();
    }

    match /legacy_verify_requests/{requestId} {
      allow read, delete: if isSignedIn();
      allow create, update: if isSignedIn()
        && request.resource.data.request_id is string
        && request.resource.data.item_id is string
        && request.resource.data.action is string
        && request.resource.data.created_at is string;
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}`;

export function parseFirebaseConfigInput(raw: unknown): FirebaseWebConfig | null {
  if (!raw) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") obj = parsed as Record<string, unknown>;
    } catch {
      // Allow pasting JS snippet from Firebase Console: const firebaseConfig = { apiKey: "...", ... };
      const braceStart = trimmed.indexOf("{");
      const braceEnd = trimmed.lastIndexOf("}");
      if (braceStart >= 0 && braceEnd > braceStart) {
        const snippet = trimmed
          .slice(braceStart, braceEnd + 1)
          .split("\n")
          .map((line) => {
            const idx = line.indexOf("//");
            return idx >= 0 ? line.slice(0, idx) : line;
          })
          .join("\n")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
          .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"')
          .replace(/,\s*([}\]])/g, "$1");
        try {
          const parsed = JSON.parse(snippet);
          if (parsed && typeof parsed === "object") obj = parsed as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  if (!obj) return null;
  const apiKey = String(obj.apiKey || "").trim();
  const projectId = String(obj.projectId || "").trim();
  const appId = String(obj.appId || "").trim();
  if (!apiKey || !projectId || !appId) return null;
  return {
    apiKey,
    authDomain: String(obj.authDomain || `${projectId}.firebaseapp.com`).trim(),
    projectId,
    storageBucket: obj.storageBucket ? String(obj.storageBucket).trim() : undefined,
    messagingSenderId: obj.messagingSenderId ? String(obj.messagingSenderId).trim() : undefined,
    appId,
  };
}

function getSyncStateVal(db: DbClient, key: string, fallback = ""): string {
  return db.get<{ value: string }>("SELECT value FROM sync_state WHERE key = ?", key)?.value ?? fallback;
}

function setSyncStateVal(db: DbClient, key: string, value: string): void {
  db.run(
    "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value
  );
}

function getSettingVal(db: DbClient, key: string, fallback = ""): string {
  return db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)?.value ?? fallback;
}

function setSettingVal(db: DbClient, key: string, value: string): void {
  db.run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value
  );
}

function formatFirebaseErrorHe(err: unknown): string {
  const msg = String((err as any)?.message || err || "שגיאת חיבור לענן");
  const code = String((err as any)?.code || "");
  const combined = `${code} ${msg}`.toLowerCase();
  if (combined.includes("auth/invalid-credential") || combined.includes("wrong-password") || combined.includes("invalid-login-credentials")) {
    return "אימייל או סיסמה שגויים במשתמש ה-Firebase";
  }
  if (combined.includes("auth/user-not-found")) {
    return "משתמש המנהל לא נמצא בפרויקט (ניתן ליצור אותו דרך כפתור 'צור משתמש מנהל')";
  }
  if (combined.includes("auth/email-already-in-use")) {
    return "האימייל הזה כבר רשום בפרויקט — לחץ על 'שמור והתחבר'";
  }
  if (combined.includes("auth/weak-password")) {
    return "הסיסמה חלשה מדי (Firebase דורש לפחות 6 תווים)";
  }
  if (combined.includes("auth/operation-not-allowed")) {
    return "יש להפעיל שיטת התחברות Email/Password תחת Authentication ב-Firebase Console";
  }
  if (combined.includes("auth/invalid-api-key") || combined.includes("api_key_invalid")) {
    return "מפתח apiKey של פרויקט ה-Firebase אינו תקין";
  }
  if (combined.includes("permission-denied") || combined.includes("missing or insufficient permissions")) {
    return "אין הרשאת גישה ל-Firestore — יש לעדכן את כללי האבטחה (firestore.rules) בלשונית Rules";
  }
  if (combined.includes("not-found") && combined.includes("database")) {
    return "מסד הנתונים Firestore עדיין לא הופעל בפרויקט (יש ליצור Firestore Database ב-Console)";
  }
  if (
    combined.includes("network-request-failed") ||
    combined.includes("enotfound") ||
    combined.includes("etimedout") ||
    combined.includes("econnrefused") ||
    combined.includes("unavailable") ||
    combined.includes("fetch failed")
  ) {
    return "אין חיבור לרשת או שהגישה ל-Firebase חסומה כרגע — השינויים נשמרים בתור המקומי ויסתנכרנו בהמשך";
  }
  return msg;
}

function isNetworkOfflineError(err: unknown): boolean {
  const combined = `${String((err as any)?.code || "")} ${String((err as any)?.message || err || "")}`.toLowerCase();
  return (
    combined.includes("network-request-failed") ||
    combined.includes("enotfound") ||
    combined.includes("etimedout") ||
    combined.includes("econnrefused") ||
    combined.includes("unavailable") ||
    combined.includes("fetch failed") ||
    combined.includes("offline")
  );
}

function parseTagsArray(raw: unknown): string[] {
  return parseTagsSafe(raw);
}

export function reconcileNextBarcodeFromBooks(db: DbClient, minimumNext = 100001): number {
  const prefix = getSettingVal(db, "barcode_prefix", "");
  const currentVal = Number.parseInt(getSettingVal(db, "next_barcode", "100001"), 10) || 100001;
  const rows = db.all<{ barcode: string }>("SELECT barcode FROM books WHERE deleted_at IS NULL");
  let maxNum = 0;
  for (const r of rows) {
    let raw = String(r.barcode || "").trim();
    if (prefix && raw.startsWith(prefix)) {
      raw = raw.slice(prefix.length);
    }
    if (/^\d+$/.test(raw)) {
      const n = Number.parseInt(raw, 10);
      if (Number.isFinite(n) && n > maxNum && n < 900000000) {
        maxNum = n;
      }
    }
  }
  const safeNext = Math.max(minimumNext, currentVal, maxNum > 0 ? maxNum + 1 : 100001, 100001);
  setSettingVal(db, "next_barcode", String(safeNext));
  return safeNext;
}

export class OtzarFirebaseSyncService {
  private db: DbClient;
  private dataDir: string;
  private onRelayArrived: () => void;
  private stringsStore: DesktopStringsStore | null = null;
  private app: FirebaseApp | null = null;
  private auth: Auth | null = null;
  private firestore: Firestore | null = null;
  private appSeq = 0;
  private unsubscribers: Unsubscribe[] = [];
  private relayProcessing = new Set<string>();
  private legacyVerifyProcessing = new Set<string>();
  private legacyPendingRequestCount = 0;
  private relayChunkAssembler = new RelayChunkAssembler({
    onLegacyTimeoutComplete: (completion) => {
      void this.finalizeAssembledRelay(completion);
    },
    onAbandonedExpired: (groupId, info) => {
      console.warn(`[Relay] Discarded abandoned incomplete ${info.mode} group ${groupId} after TTL (receivedParts=${info.receivedParts})`);
    },
  });
  private syncInFlight: Promise<{ pushed: number; pulled: number }> | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private periodicTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private connected = false;
  private offline = false;
  private uid: string | null = null;
  private lastError: string | null = null;
  private deviceId: string;
  private appVersion: string;
  private onConnected?: () => void;
  private onNewBugReport?: (report: RemoteBugReportLike) => void;
  private bugReportTracker = new BugReportSnapshotTracker<RemoteBugReportLike>();
  private stopped = false;

  constructor(db: DbClient, dataDir: string, onRelayArrived: () => void, stringsStore?: DesktopStringsStore, appVersion = "", onConnected?: () => void) {
    this.db = db;
    this.dataDir = dataDir;
    this.onRelayArrived = onRelayArrived;
    this.stringsStore = stringsStore ?? null;
    this.appVersion = appVersion;
    this.onConnected = onConnected;
    let devId = getSyncStateVal(db, "device_id", "");
    if (!devId) {
      devId = `desktop-${crypto.randomUUID().slice(0, 8)}`;
      setSyncStateVal(db, "device_id", devId);
    }
    this.deviceId = devId;
  }

  private todayUtc(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private ensureSparkDateCurrent(): void {
    const today = this.todayUtc();
    const curDate = getSyncStateVal(this.db, "spark_date", "");
    if (curDate !== today) {
      this.db.transaction(() => {
        setSyncStateVal(this.db, "spark_date", today);
        setSyncStateVal(this.db, "spark_reads", "0");
        setSyncStateVal(this.db, "spark_writes", "0");
        setSyncStateVal(this.db, "spark_deletes", "0");
      });
      try { pruneSyncedOutbox(this.db, 30); } catch {}
    }
  }

  private addSparkUsage(delta: { reads?: number; writes?: number; deletes?: number; relayProcessed?: number }): void {
    this.ensureSparkDateCurrent();
    const bump = (key: string, amount: number) => {
      if (!amount) return;
      const cur = Number.parseInt(getSyncStateVal(this.db, key, "0"), 10) || 0;
      setSyncStateVal(this.db, key, String(cur + amount));
    };
    bump("spark_reads", delta.reads || 0);
    bump("spark_writes", delta.writes || 0);
    bump("spark_deletes", delta.deletes || 0);
    bump("relay_processed_total", delta.relayProcessed || 0);
  }

  public getSparkStats(): SparkUsageStats {
    this.ensureSparkDateCurrent();
    return {
      date: getSyncStateVal(this.db, "spark_date", this.todayUtc()),
      reads: Number.parseInt(getSyncStateVal(this.db, "spark_reads", "0"), 10) || 0,
      writes: Number.parseInt(getSyncStateVal(this.db, "spark_writes", "0"), 10) || 0,
      deletes: Number.parseInt(getSyncStateVal(this.db, "spark_deletes", "0"), 10) || 0,
      relayProcessed: Number.parseInt(getSyncStateVal(this.db, "relay_processed_total", "0"), 10) || 0,
      limits: SPARK_LIMITS,
    };
  }

  private loadConfig(): {
    enabled: boolean;
    syncEmbeddings: boolean;
    config: FirebaseWebConfig | null;
    email: string;
    password: string;
  } {
    const enabled = getSettingVal(this.db, "firebase_enabled", "0") === "1";
    const syncEmbeddings = getSettingVal(this.db, "firebase_sync_embeddings", "1") !== "0";
    const config = parseFirebaseConfigInput(getSettingVal(this.db, "firebase_config", "{}"));
    const email = getSettingVal(this.db, "firebase_email", "").trim();
    const password = getSettingVal(this.db, "firebase_password", "");
    return { enabled, syncEmbeddings, config, email, password };
  }

  public getPublicConfig() {
    const cfg = this.loadConfig();
    return {
      enabled: cfg.enabled,
      syncEmbeddings: cfg.syncEmbeddings,
      config: cfg.config,
      email: cfg.email,
      hasPassword: Boolean(cfg.password),
    };
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public async verifyCredentials(
    configInput: unknown,
    emailInput: string,
    passwordInput: string
  ): Promise<{ config: FirebaseWebConfig; email: string; password: string }> {
    const parsedConfig = parseFirebaseConfigInput(configInput);
    if (!parsedConfig) {
      throw new Error("תצורת Firebase בחבילה אינה תקינה — נדרשים לפחות apiKey, projectId ו-appId");
    }
    const email = String(emailInput || "").trim();
    const password = String(passwordInput || "");
    if (!email || !password) {
      throw new Error("חסרים פרטי התחברות (אימייל/סיסמה) ל-Firebase");
    }
    const tempApp = initializeApp(parsedConfig, `otzar-preflight-${++this.appSeq}`);
    try {
      const tempAuth = getAuth(tempApp);
      const tempFs = initializeFirestore(tempApp, { experimentalForceLongPolling: true });
      await signInWithEmailAndPassword(tempAuth, email, password);
      await getDocs(query(collection(tempFs, "library_meta"), limit(1)));
      this.addSparkUsage({ reads: 1 });
      return { config: parsedConfig, email, password };
    } catch (err) {
      throw new Error(formatFirebaseErrorHe(err));
    } finally {
      try {
        await deleteApp(tempApp);
      } catch {}
    }
  }

  public async disconnect(): Promise<void> {
    await this.teardownClient();
  }

  public setOnNewBugReport(cb: (report: RemoteBugReportLike) => void): void {
    this.onNewBugReport = cb;
  }

  public getStatus(): FirebaseSyncStatus {
    const cfg = this.loadConfig();
    const configured = Boolean(cfg.config && cfg.email && cfg.password);
    const pendingOutboxCount =
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM sync_outbox WHERE synced_at IS NULL")?.c ?? 0;
    const pendingRelayLocalCount =
      this.db.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM ai_catalog_queue WHERE source_relay_id IS NOT NULL AND approval_status = 'pending'"
      )?.c ?? 0;
    const pendingBarcodeBooksCount =
      this.db.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM books WHERE barcode_status = 'pending_barcode' AND deleted_at IS NULL"
      )?.c ?? 0;
    return {
      enabled: cfg.enabled,
      configured,
      connected: this.connected,
      syncing: Boolean(this.syncInFlight),
      offline: this.offline,
      projectId: cfg.config?.projectId || null,
      email: cfg.email || null,
      uid: this.uid,
      lastSyncAt: getSyncStateVal(this.db, "last_sync_at", "") || null,
      lastError: this.lastError,
      pendingOutboxCount,
      pendingRelayLocalCount,
      pendingBarcodeBooksCount,
      syncEmbeddings: cfg.syncEmbeddings,
      initialSeedDone: getSyncStateVal(this.db, "initial_seed_done", "0") === "1",
      deviceId: this.deviceId,
      demoStatus: detectLocalDemoStatus(this.db),
      spark: this.getSparkStats(),
    };
  }

  private async teardownClient(): Promise<void> {
    for (const unsub of this.unsubscribers) {
      try {
        unsub();
      } catch {}
    }
    this.unsubscribers = [];
    this.relayChunkAssembler.clearAll();
    this.connected = false;
    this.uid = null;
    this.bugReportTracker.reset();
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.auth) {
      try {
        await signOut(this.auth);
      } catch {}
      this.auth = null;
    }
    this.firestore = null;
    if (this.app) {
      try {
        await deleteApp(this.app);
      } catch {}
      this.app = null;
    }
  }

  private scheduleReconnect(delayMs = 20000): void {
    if (this.stopped || this.reconnectTimer) return;
    const cfg = this.loadConfig();
    if (!cfg.enabled || !cfg.config || !cfg.email || !cfg.password) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) {
        void this.connect();
      }
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  public async connect(): Promise<{ ok: boolean; error?: string }> {
    if (this.stopped) return { ok: false, error: "stopped" };
    await this.teardownClient();
    try { pruneSyncedOutbox(this.db, 30); } catch {}
    const cfg = this.loadConfig();
    if (!cfg.enabled) {
      this.lastError = null;
      this.offline = false;
      return { ok: false, error: "הסנכרון כבוי בהגדרות" };
    }
    if (!cfg.config || !cfg.email || !cfg.password) {
      this.lastError = "חסרים פרטי פרויקט Firebase או פרטי התחברות מנהל";
      return { ok: false, error: this.lastError };
    }

    try {
      const appName = `otzar-sync-${++this.appSeq}`;
      const app = initializeApp(cfg.config, appName);
      const auth = getAuth(app);
      const fsClient = initializeFirestore(app, {
        experimentalForceLongPolling: true,
      });

      const cred = await signInWithEmailAndPassword(auth, cfg.email, cfg.password);
      this.app = app;
      this.auth = auth;
      this.firestore = fsClient;
      this.uid = cred.user.uid;
      this.connected = true;
      this.offline = false;
      this.lastError = null;

      this.onConnected?.();
      void this.syncUiStrings().catch(() => {});
      // Immediate delta sync / reconciliation BEFORE attaching incremental listeners so cursors are aligned
      await this.syncNow();
      this.startRealtimeListeners();
      // Background periodic delta sync + outbox safety sweep every 45s
      this.periodicTimer = setInterval(() => {
        if (this.connected && !this.syncInFlight) {
          void this.syncNow().catch(() => {});
        }
      }, 45000);
      this.periodicTimer.unref?.();
      return { ok: true };
    } catch (err) {
      this.connected = false;
      this.offline = isNetworkOfflineError(err);
      this.lastError = formatFirebaseErrorHe(err);
      if (this.offline) {
        this.scheduleReconnect(20000);
      }
      return { ok: false, error: this.lastError };
    }
  }

  public async testAndSaveConfig(params: {
    enabled: boolean;
    syncEmbeddings: boolean;
    configInput: unknown;
    email: string;
    password?: string;
    createUserIfMissing?: boolean;
    clearDemoData?: boolean;
  }): Promise<{ ok: boolean; clearedDemoData: boolean; message: string; status: FirebaseSyncStatus }> {
    const parsedConfig = parseFirebaseConfigInput(params.configInput);
    if (!parsedConfig) {
      throw new Error("תצורת Firebase אינה תקינה — נדרשים לפחות apiKey, projectId ו-appId");
    }
    const email = String(params.email || "").trim();
    const existingPassword = getSettingVal(this.db, "firebase_password", "");
    const password = params.password !== undefined && params.password !== "" ? params.password : existingPassword;
    if (!email || !password) {
      throw new Error("יש להזין אימייל וסיסמה של משתמש המנהל ב-Firebase");
    }

    let cloudHasLibraryData = false;
    // Test connection with a dedicated temporary Firebase app instance
    const tempApp = initializeApp(parsedConfig, `otzar-test-${++this.appSeq}`);
    try {
      const tempAuth = getAuth(tempApp);
      const tempFs = initializeFirestore(tempApp, { experimentalForceLongPolling: true });
      if (params.createUserIfMissing) {
        try {
          await createUserWithEmailAndPassword(tempAuth, email, password);
        } catch (createErr: any) {
          if (String(createErr?.code || "").includes("email-already-in-use")) {
            await signInWithEmailAndPassword(tempAuth, email, password);
          } else {
            throw createErr;
          }
        }
      } else {
        await signInWithEmailAndPassword(tempAuth, email, password);
      }

      // Verify Firestore access and check if cloud already has library data
      await getDocs(query(collection(tempFs, "library_meta"), limit(1)));
      const [cloudBooksSnap, cloudCabsSnap] = await Promise.all([
        getDocs(query(collection(tempFs, "books"), limit(1))),
        getDocs(query(collection(tempFs, "cabinets"), limit(1))),
      ]);
      cloudHasLibraryData = !cloudBooksSnap.empty || !cloudCabsSnap.empty;
      this.addSparkUsage({ reads: 3 });
    } catch (err) {
      throw new Error(formatFirebaseErrorHe(err));
    } finally {
      try {
        await deleteApp(tempApp);
      } catch {}
    }

    const demoStatus = detectLocalDemoStatus(this.db);
    const shouldClearDemo = Boolean(
      params.enabled && params.clearDemoData !== false && cloudHasLibraryData && demoStatus.isPureDemo
    );

    await this.teardownClient();

    this.db.transaction(() => {
      if (shouldClearDemo) {
        this.db.run("DELETE FROM loans");
        this.db.run("DELETE FROM books");
        this.db.run("DELETE FROM borrowers");
        this.db.run("DELETE FROM cabinets");
        this.db.run("DELETE FROM sync_outbox");
        this.db.run("DELETE FROM sync_state WHERE key LIKE 'cursor_%' OR key = 'initial_seed_done'");
      }
      setSettingVal(this.db, "firebase_config", JSON.stringify(parsedConfig));
      setSettingVal(this.db, "firebase_email", email);
      setSettingVal(this.db, "firebase_password", password);
      setSettingVal(this.db, "firebase_enabled", params.enabled ? "1" : "0");
      setSettingVal(this.db, "firebase_sync_embeddings", params.syncEmbeddings ? "1" : "0");
    });

    if (params.enabled) {
      const conn = await this.connect();
      return {
        ok: conn.ok,
        clearedDemoData: shouldClearDemo,
        message: conn.ok
          ? shouldClearDemo
            ? "החיבור אומת! נתוני הדמו המקומיים הוסרו אוטומטית והספרייה נמשכה מהענן."
            : "החיבור ל-Firebase Auth ו-Firestore אומת בהצלחה והסנכרון פעיל!"
          : conn.error || "הפרטים נשמרו אך החיבור נכשל",
        status: this.getStatus(),
      };
    } else {
      await this.teardownClient();
      return {
        ok: true,
        clearedDemoData: false,
        message: "הפרטים אומתו ונשמרו (הסנכרון האוטומטי כבוי כרגע).",
        status: this.getStatus(),
      };
    }
  }

  public async setEnabled(enabled: boolean, syncEmbeddings?: boolean): Promise<FirebaseSyncStatus> {
    setSettingVal(this.db, "firebase_enabled", enabled ? "1" : "0");
    if (syncEmbeddings !== undefined) {
      setSettingVal(this.db, "firebase_sync_embeddings", syncEmbeddings ? "1" : "0");
    }
    if (enabled) {
      await this.connect();
    } else {
      await this.teardownClient();
      this.lastError = null;
      this.offline = false;
    }
    return this.getStatus();
  }

  public notifyLocalMutation(): void {
    const cfg = this.loadConfig();
    if (!cfg.enabled || !this.connected) return;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.syncNow().catch(() => {});
    }, 1200);
    this.flushTimer.unref?.();
  }

  private startRealtimeListeners(): void {
    if (!this.firestore) return;
    const fsClient = this.firestore;

    // 1. Real-time listener on ai_relay_queue (compressed cover photos from Android APK)
    const relayQuery = query(collection(fsClient, "ai_relay_queue"), orderBy("created_at", "asc"), limit(50));
    const unsubRelay = onSnapshot(
      relayQuery,
      (snap) => {
        if (snap.empty) return;
        this.addSparkUsage({ reads: snap.docChanges().filter((c) => c.type === "added" || c.type === "modified").length || 1 });
        for (const d of snap.docs) {
          void this.processRelayDocument(d.id, d.data());
        }
      },
      (err) => {
        this.lastError = formatFirebaseErrorHe(err);
        if (isNetworkOfflineError(err)) {
          this.offline = true;
          this.connected = false;
          this.scheduleReconnect(20000);
        }
      }
    );
    this.unsubscribers.push(unsubRelay);

    // 1a. Real-time listener on legacy_verify_requests (Mobile -> Desktop shelf verification queue)
    const legacyVerifyQuery = query(collection(fsClient, "legacy_verify_requests"), orderBy("created_at", "asc"), limit(50));
    const unsubLegacyVerify = onSnapshot(
      legacyVerifyQuery,
      (snap) => {
        this.legacyPendingRequestCount = snap.size;
        if (snap.empty) return;
        this.addSparkUsage({ reads: snap.docChanges().filter((c) => c.type === "added" || c.type === "modified").length || 1 });
        for (const d of snap.docs) {
          void this.processLegacyVerifyDoc(d.id, d.data());
        }
      },
      (err) => {
        console.warn("[LegacyVerify] onSnapshot error:", formatFirebaseErrorHe(err));
      }
    );
    this.unsubscribers.push(unsubLegacyVerify);

    // 1b. Real-time listener on bug_reports (limit 25, newest first)
    this.bugReportTracker.reset(Date.now());
    const bugReportsQuery = query(
      collection(fsClient, "bug_reports"),
      orderBy("created_at", "desc"),
      limit(25)
    );
    const unsubBugReports = onSnapshot(
      bugReportsQuery,
      (snap) => {
        const docs: RemoteBugReportLike[] = snap.docs.map((d) => this.mapBugReportDoc(d.id, d.data()));
        const newlyCreated = this.bugReportTracker.ingestSnapshot(docs);
        if (newlyCreated.length > 0 && this.onNewBugReport) {
          for (const rep of newlyCreated) {
            try {
              this.onNewBugReport(rep);
            } catch {}
          }
        }
      },
      (err) => {
        console.warn("[BugReports] onSnapshot error:", formatFirebaseErrorHe(err));
      }
    );
    this.unsubscribers.push(unsubBugReports);

    // 2. Economical incremental listeners (only documents changed AFTER current cursor -> 0 idle reads)
    const entities: Array<{ col: string; entity: "cabinet" | "cabinet_shelf" | "book" | "borrower" | "loan" }> = [
      { col: "cabinets", entity: "cabinet" },
      { col: "cabinet_shelves", entity: "cabinet_shelf" },
      { col: "borrowers", entity: "borrower" },
      { col: "books", entity: "book" },
      { col: "loans", entity: "loan" },
    ];
    for (const { col, entity } of entities) {
      const cursor = getSyncStateVal(this.db, `cursor_${entity}`, "");
      const q = cursor
        ? query(collection(fsClient, col), where("updated_at", ">", cursor), orderBy("updated_at", "asc"), limit(100))
        : query(collection(fsClient, col), orderBy("updated_at", "asc"), limit(100));
      let isFirstSnapshot = true;
      const unsub = onSnapshot(
        q,
        (snap) => {
          if (isFirstSnapshot) {
            isFirstSnapshot = false;
            return; // Initial state is handled cleanly by pullDeltaChanges()
          }
          const changes = snap.docChanges().filter((c) => c.type === "added" || c.type === "modified");
          if (changes.length === 0) return;
          this.addSparkUsage({ reads: changes.length });
          const windowSaturated = snap.docs.length >= 100;
          let maxUpdatedAt = getSyncStateVal(this.db, `cursor_${entity}`, "");
          let applied = 0;
          this.db.transaction(() => {
            for (const ch of changes) {
              const data = ch.doc.data();
              if (data.source_device === this.deviceId) continue;
              if (this.applyRemoteDoc(entity, ch.doc.id, data)) applied++;
              const u = String(data.updated_at || "");
              if (u && u > maxUpdatedAt) maxUpdatedAt = u;
            }
            if (!windowSaturated && maxUpdatedAt) {
              setSyncStateVal(this.db, `cursor_${entity}`, maxUpdatedAt);
            }
          });
          if (applied > 0) {
            setSyncStateVal(this.db, "last_sync_at", new Date().toISOString());
          }
          if (windowSaturated) {
            void this.syncNow().catch(() => {});
          }
        },
        () => {
          // Non-fatal: periodic delta pull still covers recovery
        }
      );
      this.unsubscribers.push(unsub);
    }

    // 3. Non-blocking live UI/Updater strings queue listener
    let isFirstStringsSnap = true;
    const unsubStrings = onSnapshot(
      query(collection(fsClient, "ui_strings"), limit(500)),
      (snap) => {
        if (isFirstStringsSnap) {
          isFirstStringsSnap = false;
          return;
        }
        if (!this.stringsStore) return;
        const nextMap: Record<string, StringOverrideRecord> = {};
        for (const d of snap.docs) {
          const data = d.data();
          if (typeof data.value === "string") {
            nextMap[d.id] = {
              value: data.value,
              defaultValueSnapshot: typeof data.defaultValueSnapshot === "string" ? data.defaultValueSnapshot : undefined,
              updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : undefined,
              promoted_desktop: Boolean(data.promoted_desktop),
              promoted_mobile: Boolean(data.promoted_mobile),
            };
          }
        }
        this.stringsStore.replaceCloudCacheOverrides(nextMap);
      },
      () => {
        // Non-fatal; cached strings remain active offline
      }
    );
    this.unsubscribers.push(unsubStrings);

    // 4. Real-time library_meta/settings listener (room_dimensions, map_entrance, volume_notation_rules, etc.)
    let isFirstMetaSnap = true;
    const unsubMeta = onSnapshot(
      doc(fsClient, "library_meta", "settings"),
      (snap) => {
        if (isFirstMetaSnap) {
          isFirstMetaSnap = false;
          return;
        }
        if (!snap.exists()) return;
        this.addSparkUsage({ reads: 1 });
        if (this.applyRemoteLibraryMeta(snap.data() as Record<string, unknown>)) {
          setSyncStateVal(this.db, "last_sync_at", new Date().toISOString());
        }
      },
      () => {}
    );
    this.unsubscribers.push(unsubMeta);

    // 5. Real-time library_meta/ai_csv_pending listener (pending AI CSV proposals across Desktop PCs)
    let isFirstPendingSnap = true;
    const unsubPending = onSnapshot(
      doc(fsClient, "library_meta", "ai_csv_pending"),
      (snap) => {
        if (isFirstPendingSnap) {
          isFirstPendingSnap = false;
          return;
        }
        if (!snap.exists()) return;
        this.addSparkUsage({ reads: 1 });
        const { applied } = applyRemotePendingProposals(
          this.db,
          this.deviceId,
          snap.data() as Record<string, unknown>
        );
        if (applied) {
          setSyncStateVal(this.db, "last_sync_at", new Date().toISOString());
        }
      },
      () => {}
    );
    this.unsubscribers.push(unsubPending);
  }

  
  private insertShelfAuditFromRelay(relayId: string, data: Record<string, unknown>, savedImagePath: string): void {
    const auditsDir = path.join(this.dataDir, "shelf_audits");
    fs.mkdirSync(auditsDir, { recursive: true });
    let destImagePath = savedImagePath;
    try {
      const ext = path.extname(savedImagePath) || ".jpg";
      const targetName = `audit_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${ext}`;
      const targetPath = path.join(auditsDir, targetName);
      fs.renameSync(savedImagePath, targetPath);
      destImagePath = targetPath;
    } catch {
      // Keep original saved path if rename fails
    }

    let parsed: Record<string, any> = {};
    try {
      if (typeof data.shelf_audit_json === "string" && data.shelf_audit_json.trim()) {
        parsed = JSON.parse(data.shelf_audit_json);
      }
    } catch {
      parsed = {};
    }

    const cabSyncId = String(parsed.cabinet_sync_id || data.default_cabinet_sync_id || "").trim();
    const cabCode = String(parsed.cabinet_code || data.default_cabinet_code || "").trim();
    let cabId: number | null = null;
    if (cabSyncId) {
      cabId = this.db.get<{ id: number }>("SELECT id FROM cabinets WHERE sync_id = ? AND deleted_at IS NULL", cabSyncId)?.id ?? null;
    }
    if (!cabId && cabCode) {
      cabId = this.db.get<{ id: number }>("SELECT id FROM cabinets WHERE code = ? AND deleted_at IS NULL", cabCode)?.id ?? null;
    }

    const shelfNumber = Math.max(1, Math.round(Number(parsed.shelf_number ?? data.default_shelf_number ?? 1) || 1));
    const reportedWidthRaw = Number(parsed.reported_width_cm);
    const reportedWidthCm = Number.isFinite(reportedWidthRaw) && reportedWidthRaw > 0 ? Math.round(reportedWidthRaw * 10) / 10 : null;
    const imageRotation = ((Math.round((Number(parsed.image_rotation) || 0) / 90) * 90) % 360 + 360) % 360;
    const itemsJson = JSON.stringify(Array.isArray(parsed.items) ? parsed.items : []);
    const anchorsJson = JSON.stringify(Array.isArray(parsed.caliper_anchors) ? parsed.caliper_anchors : []);
    const createdAt = String(data.created_at || new Date().toISOString());

    this.db.run(
      `INSERT OR IGNORE INTO shelf_audits (
        source_relay_id, cabinet_id, cabinet_code, shelf_number, reported_width_cm, approved_width_cm,
        image_path, image_rotation, audit_items_json, caliper_anchors_json, calibration_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 'pending', ?, ?)`,
      relayId,
      cabId,
      cabCode,
      shelfNumber,
      reportedWidthCm,
      reportedWidthCm,
      destImagePath,
      imageRotation,
      itemsJson,
      anchorsJson,
      createdAt,
      createdAt
    );
    setSyncStateVal(this.db, "last_sync_at", new Date().toISOString());
    // ISOLATED: NEVER call onRelayArrived() (OCR pipeline) or touch ai_catalog_queue!
  }

  private saveRelayBase64ToDisk(rawInput: unknown, mimeInput: unknown): string | null {
    const raw = String(rawInput || "").trim();
    if (!raw) return null;
    const clean = raw.includes(",") ? raw.split(",")[1] : raw;
    const aiImagesDir = path.join(this.dataDir, "ai_images");
    fs.mkdirSync(aiImagesDir, { recursive: true });
    const mime = String(mimeInput || "image/jpeg").toLowerCase();
    const ext = mime.includes("webp") ? ".webp" : mime.includes("png") ? ".png" : ".jpg";
    const fileName = `relay_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${ext}`;
    const dest = path.join(aiImagesDir, fileName);
    fs.writeFileSync(dest, Buffer.from(clean, "base64"));
    return dest;
  }

  private async finalizeChunkedRelay(
    groupId: string,
    staging: { parts: Map<number, string>; total: number; meta: Record<string, unknown> }
  ): Promise<void> {
    const sortedIndices = Array.from(staging.parts.keys()).sort((a, b) => a - b);
    const savedPaths = sortedIndices.map((i) => staging.parts.get(i)!).filter(Boolean);
    await this.finalizeSavedRelayPaths(groupId, savedPaths, staging.meta);
  }

  private async finalizeAssembledRelay(completion: RelayAssemblyCompletion): Promise<void> {
    if (!this.firestore) return;
    const { groupId, images, meta: data } = completion;
    const savedPaths = images
      .map((img) => this.saveRelayBase64ToDisk(img.base64, img.mimeType))
      .filter((p): p is string => Boolean(p));
    await this.finalizeSavedRelayPaths(groupId, savedPaths, data);
  }

  private async finalizeSavedRelayPaths(
    groupId: string,
    savedPaths: string[],
    data: Record<string, unknown>
  ): Promise<void> {
    if (!this.firestore) return;
    if (savedPaths.length === 0) return;
    if (String(data.relay_type || "") === "shelf_audit") {
      this.insertShelfAuditFromRelay(groupId, data, savedPaths[0]);
      return;
    }
    let defaultCabId: number | null = null;
    const cabSyncId = String(data.default_cabinet_sync_id || "").trim();
    const cabCode = String(data.default_cabinet_code || "").trim();
    if (cabSyncId) {
      defaultCabId =
        this.db.get<{ id: number }>("SELECT id FROM cabinets WHERE sync_id = ? AND deleted_at IS NULL", cabSyncId)?.id ?? null;
    }
    if (!defaultCabId && cabCode) {
      defaultCabId =
        this.db.get<{ id: number }>("SELECT id FROM cabinets WHERE code = ? AND deleted_at IS NULL", cabCode)?.id ?? null;
    }
    const rawShelf = Number(data.default_shelf_number);
    const defaultShelf = Number.isFinite(rawShelf) && rawShelf > 0 ? Math.round(rawShelf) : null;
    const [firstPath, ...extraPaths] = savedPaths;
    const createdAt = String(data.created_at || new Date().toISOString());
    const setBatchId = data.set_batch_id ? String(data.set_batch_id).trim() : null;
    const isShelfSet = data.is_shelf_set ? 1 : 0;
    const presetSetName = data.preset_set_name ? String(data.preset_set_name).trim() : "";
    const initialMeta: Record<string, unknown> = {};
    if (presetSetName) initialMeta.set_name = presetSetName;
    if (isShelfSet === 1 && typeof data.title_images_count === "number" && Number.isFinite(data.title_images_count)) {
      initialMeta._title_images_count = Math.max(0, Math.round(data.title_images_count));
    }
    applyInitialRelayCopiesCount(initialMeta, data.copies_count);
    applyInitialRelayShelfMeasuredMeta(initialMeta, {
      resolvedCabId: defaultCabId,
      cabinetSyncId: cabSyncId || null,
      defaultShelfNumber: defaultShelf,
      rawMeasuredAt: data.shelf_measured_at,
    });
    const initialExtractedJson = Object.keys(initialMeta).length > 0 ? JSON.stringify(initialMeta) : "";

    const legacyItemId = data.legacy_item_id ? String(data.legacy_item_id).trim() || null : null;
    const legacySetIds = parseLegacySetIdsField(data.legacy_set_item_ids);
    const sourceBookBarcode = data.source_book_barcode ? String(data.source_book_barcode).trim() || null : null;
    if (legacyItemId) initialMeta._legacy_item_id = legacyItemId;
    if (legacySetIds.length > 0) initialMeta._legacy_set_item_ids = legacySetIds;
    const finalAssembledExtractedJson = Object.keys(initialMeta).length > 0 ? JSON.stringify(initialMeta) : "";

    this.db.run(
      `INSERT INTO ai_catalog_queue 
       (image_path, extra_images_json, default_cabinet_id, default_shelf_number, source_relay_id, source_book_barcode, legacy_item_id, legacy_set_item_ids_json, set_batch_id, is_shelf_set, extracted_json, processing_status, approval_status, created_at) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', ?)`,
      firstPath,
      JSON.stringify(extraPaths),
      defaultCabId,
      defaultShelf,
      groupId,
      sourceBookBarcode,
      legacyItemId,
      JSON.stringify(legacySetIds),
      setBatchId,
      isShelfSet,
      finalAssembledExtractedJson,
      createdAt
    );

    setSyncStateVal(this.db, "last_sync_at", new Date().toISOString());
    this.onRelayArrived();
  }

  public isConnected(): boolean {
    return Boolean(this.firestore && this.connected);
  }

  public getLegacyPendingRequestCount(): number {
    return this.legacyPendingRequestCount;
  }

  public async pushLegacyImportItems(items: LegacyImportItemDto[]): Promise<{ pushed: number }> {
    if (!this.firestore || !items.length) return { pushed: 0 };
    let pushed = 0;
    const chunkSize = 400;
    for (let i = 0; i < items.length; i += chunkSize) {
      const batch = writeBatch(this.firestore);
      const chunk = items.slice(i, i + chunkSize);
      for (const item of chunk) {
        batch.set(doc(this.firestore, "legacy_import_items", item.id), serializeLegacyItemForFirestore(item));
      }
      await batch.commit();
      pushed += chunk.length;
      this.addSparkUsage({ writes: chunk.length });
    }
    return { pushed };
  }

  public getDesktopDeviceId(): string {
    let id = getSettingVal(this.db, "desktop_device_id", "").trim();
    if (!id) {
      id = `desk_${crypto.randomUUID().slice(0, 12)}`;
      setSettingVal(this.db, "desktop_device_id", id);
    }
    return id;
  }

  public isLegacyVerifyProcessorEnabled(): boolean {
    const raw = getSettingVal(this.db, "legacy_verify_processor_enabled", "1");
    return raw !== "0" && raw !== "false";
  }

  public setLegacyVerifyProcessorEnabled(enabled: boolean): void {
    setSettingVal(this.db, "legacy_verify_processor_enabled", enabled ? "1" : "0");
  }

  public async pullLegacyImportItemsFromCloud(): Promise<{ pulled: number; inserted: number; updated: number; skipped: number }> {
    if (!this.firestore) return { pulled: 0, inserted: 0, updated: 0, skipped: 0 };
    const snap = await getDocs(collection(this.firestore, "legacy_import_items"));
    this.addSparkUsage({ reads: snap.size || 1 });
    const remoteItems = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
    const merged = mergePulledLegacyItemsFromFirestore(this.db, remoteItems);
    return { pulled: remoteItems.length, ...merged };
  }

  private async processLegacyVerifyDoc(docId: string, data: Record<string, unknown>): Promise<void> {
    if (!this.firestore) return;
    if (!this.isLegacyVerifyProcessorEnabled()) return;
    const requestId = String(data.request_id || docId).trim();
    if (!requestId || this.legacyVerifyProcessing.has(requestId)) return;
    this.legacyVerifyProcessing.add(requestId);
    try {
      const myDeviceId = this.getDesktopDeviceId();
      const reqRef = doc(this.firestore, "legacy_verify_requests", docId);
      // Atomic Firestore claim transaction prevents two concurrent desktops from minting duplicate barcodes
      const wonClaim = await runTransaction(this.firestore, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) return false;
        const existing = snap.data() as Record<string, unknown>;
        const decision = decideLegacyClaimAction({
          existing: {
            claimed_by: typeof existing.claimed_by === "string" ? existing.claimed_by : null,
            claimed_at: typeof existing.claimed_at === "string" ? existing.claimed_at : null,
          },
          myDeviceId,
          nowMs: Date.now(),
        });
        if (decision === "skip") return false;
        if (decision === "claim") {
          tx.update(reqRef, {
            claimed_by: myDeviceId,
            claimed_at: new Date().toISOString(),
          });
        }
        return true;
      });
      if (!wonClaim) return;
      reconcileNextBarcodeFromBooks(this.db);
      const action = String(data.action || "") as LegacyVerifyAction;
      const res = processLegacyVerifyRequest(this.db, {
        request_id: requestId,
        item_id: String(data.item_id || "").trim(),
        action,
        copies: data.copies != null ? Number(data.copies) : undefined,
        cabinet_id: data.cabinet_id != null && data.cabinet_id !== "" ? Number(data.cabinet_id) : undefined,
        cabinet_sync_id: typeof data.cabinet_sync_id === "string" ? data.cabinet_sync_id : undefined,
        cabinet_code: typeof data.cabinet_code === "string" ? data.cabinet_code : undefined,
        shelf_number: data.shelf_number != null && data.shelf_number !== "" ? Number(data.shelf_number) : undefined,
        author: typeof data.author === "string" ? data.author : undefined,
        publisher: typeof data.publisher === "string" ? data.publisher : undefined,
        pub_year: typeof data.pub_year === "string" ? data.pub_year : undefined,
        title: typeof data.title === "string" ? data.title : undefined,
        notes_append: typeof data.notes_append === "string" ? data.notes_append : undefined,
        apply_to_set: Boolean(data.apply_to_set),
        created_at: typeof data.created_at === "string" ? data.created_at : undefined,
        device_id: typeof data.device_id === "string" ? data.device_id : "mobile",
      });
      if (res.updatedItems.length > 0) {
        await this.pushLegacyImportItems(res.updatedItems);
      }
      if (res.createdBarcodes.length > 0) {
        this.notifyLocalMutation();
      }
      // Always delete processed request doc (including duplicate idempotent replay) to save Spark quota
      await deleteDoc(doc(this.firestore, "legacy_verify_requests", docId));
      this.addSparkUsage({ deletes: 1 });
    } catch (err) {
      this.lastError = formatFirebaseErrorHe(err);
      console.warn("[LegacyVerify] Failed processing request:", docId, formatFirebaseErrorHe(err));
    } finally {
      this.legacyVerifyProcessing.delete(requestId);
    }
  }

  public async submitBugReport(params: {
    reportId?: string;
    reportType?: "bug" | "idea";
    title: string;
    description: string;
    category: string;
    platform: string;
    appVersion: string;
    diagnostics?: string;
    contextText?: string;
    screenshotBase64?: string;
    userEmail?: string;
  }): Promise<{ ok: boolean; reportId: string }> {
    if (!this.firestore || !this.connected) {
      throw new Error("אין חיבור פעיל ל-Firestore לשליחת הדיווח");
    }
    const reportId = params.reportId?.trim() || `rep_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const nowIso = new Date().toISOString();
    const resolvedVersion = (params.appVersion || this.appVersion || "").trim();
    const formattedVersion = resolvedVersion
      ? (resolvedVersion.startsWith("v") ? resolvedVersion : `v${resolvedVersion}`)
      : "unknown";
    const safeShot = params.screenshotBase64 && params.screenshotBase64.length <= 420_000
      ? params.screenshotBase64
      : null;

    await setDoc(doc(this.firestore, "bug_reports", reportId), {
      report_id: reportId,
      report_type: params.reportType === "idea" ? "idea" : "bug",
      title: params.title,
      description: params.description,
      category: params.category || "כללי",
      platform: params.platform || "Desktop",
      app_version: formattedVersion,
      diagnostics: params.diagnostics || "{}",
      context_text: params.contextText || "",
      screenshot_base64: safeShot,
      user_email: params.userEmail || "desktop-user",
      status: "open",
      triage_status: "open",
      resolved_at: null,
      created_at: nowIso,
    });
    return { ok: true, reportId };
  }

  private mapBugReportDoc(docId: string, rawData: Record<string, unknown> | undefined): RemoteBugReportLike {
    const data = rawData || {};
    return {
      reportId: String(data.report_id || docId),
      reportType: String(data.report_type || "") === "idea" ? "idea" : "bug",
      title: String(data.title || ""),
      category: String(data.category || "כללי"),
      description: String(data.description || ""),
      contextText: String(data.context_text || ""),
      platform: String(data.platform || "Desktop"),
      appVersion: String(data.app_version || ""),
      screenshotBase64: typeof data.screenshot_base64 === "string" ? data.screenshot_base64 : null,
      status: String(data.status || "open"),
      triageStatus: normalizeTriageStatus(data.triage_status),
      resolvedAt: typeof data.resolved_at === "string" && data.resolved_at ? data.resolved_at : null,
      githubIssueUrl: typeof data.github_issue_url === "string" ? data.github_issue_url : null,
      createdAt: String(data.created_at || ""),
    };
  }

  public async listRecentBugReports(maxItems = 50, options?: { forceRefresh?: boolean }): Promise<RemoteBugReportLike[]> {
    if (!this.firestore || !this.connected) return [];
    // Prefer live onSnapshot cache to avoid duplicate Firestore reads
    if (!options?.forceRefresh && this.bugReportTracker.isInitialized()) {
      return this.bugReportTracker.getCached().slice(0, maxItems);
    }
    try {
      const q = query(collection(this.firestore, "bug_reports"), orderBy("created_at", "desc"), limit(maxItems));
      const snap = await getDocs(q);
      return snap.docs.map((d) => this.mapBugReportDoc(d.id, d.data()));
    } catch {
      return this.bugReportTracker.getCached().slice(0, maxItems);
    }
  }

  /**
   * Updates ONLY triage_status + resolved_at in Firestore without touching status
   * (which is owned by scripts/process-bug-reports.mjs).
   */
  public async updateBugReportTriage(
    reportId: string,
    triageStatus: BugReportTriageStatus,
    resolvedAtIso: string | null = triageStatus === "resolved" ? new Date().toISOString() : null
  ): Promise<{ ok: boolean; updatedFirestore: boolean; resolvedAt: string | null; error?: string }> {
    const nextResolvedAt = triageStatus === "resolved" ? resolvedAtIso || new Date().toISOString() : null;
    this.bugReportTracker.updateCachedTriage(reportId, triageStatus, nextResolvedAt);
    if (!this.firestore || !this.connected) {
      return { ok: true, updatedFirestore: false, resolvedAt: nextResolvedAt };
    }
    try {
      const ref = doc(this.firestore, "bug_reports", reportId);
      await updateDoc(ref, {
        triage_status: triageStatus,
        resolved_at: nextResolvedAt,
      });
      return { ok: true, updatedFirestore: true, resolvedAt: nextResolvedAt };
    } catch (err: any) {
      const code = String(err?.code || "");
      if (code === "not-found" || String(err?.message || "").includes("No document to update")) {
        return { ok: true, updatedFirestore: false, resolvedAt: nextResolvedAt };
      }
      return { ok: false, updatedFirestore: false, resolvedAt: nextResolvedAt, error: formatFirebaseErrorHe(err) };
    }
  }

  private async processRelayDocument(relayId: string, data: Record<string, unknown>): Promise<void> {
    if (!this.firestore) return;
    if (this.relayProcessing.has(relayId)) return;
    this.relayProcessing.add(relayId);
    try {
      // Multi-part chunked relay handling (<450KB each from mobile)
      // Idempotency check in SQLite (isolated across both queues)
      const isShelfAudit = String(data.relay_type || "") === "shelf_audit";
      const already = isShelfAudit
        ? this.db.get<{ id: number }>("SELECT id FROM shelf_audits WHERE source_relay_id = ?", relayId)
        : this.db.get<{ id: number }>("SELECT id FROM ai_catalog_queue WHERE source_relay_id = ?", relayId);
      if (already) {
        await deleteDoc(doc(this.firestore, "ai_relay_queue", relayId));
        this.addSparkUsage({ deletes: 1 });
        return;
      }

      const saveB64 = (rawInput: unknown, mimeInput: unknown): string | null =>
        this.saveRelayBase64ToDisk(rawInput, mimeInput);

      // Multi-part & byte-chunked relay handling (supports out-of-order byte chunks + legacy multi-part + 15m TTL cleanup)
      const chunkOutcome = this.relayChunkAssembler.ingest(data);
      if (chunkOutcome.handled) {
        await deleteDoc(doc(this.firestore, "ai_relay_queue", relayId));
        this.addSparkUsage({ deletes: 1, relayProcessed: 1 });
        if (chunkOutcome.completed) {
          await this.finalizeAssembledRelay(chunkOutcome.completed);
        }
        return;
      }

      const savedPaths: string[] = [];
      const mainPath = saveB64(data.image_base64, data.mime_type);
      if (mainPath) savedPaths.push(mainPath);
      if (Array.isArray(data.extra_images_base64)) {
        for (const extra of data.extra_images_base64) {
          const ep = saveB64(extra, data.mime_type);
          if (ep) savedPaths.push(ep);
        }
      }
      if (savedPaths.length === 0) {
        await deleteDoc(doc(this.firestore, "ai_relay_queue", relayId));
        this.addSparkUsage({ deletes: 1 });
        return;
      }
      if (isShelfAudit) {
        this.insertShelfAuditFromRelay(relayId, data, savedPaths[0]);
        await deleteDoc(doc(this.firestore, "ai_relay_queue", relayId));
        this.addSparkUsage({ deletes: 1, relayProcessed: 1 });
        return;
      }

      // Resolve optional default cabinet + shelf sent from mobile shooting session
      let defaultCabId: number | null = null;
      const cabSyncId = String(data.default_cabinet_sync_id || "").trim();
      const cabCode = String(data.default_cabinet_code || "").trim();
      if (cabSyncId) {
        defaultCabId =
          this.db.get<{ id: number }>("SELECT id FROM cabinets WHERE sync_id = ? AND deleted_at IS NULL", cabSyncId)?.id ?? null;
      }
      if (!defaultCabId && cabCode) {
        defaultCabId =
          this.db.get<{ id: number }>("SELECT id FROM cabinets WHERE code = ? AND deleted_at IS NULL", cabCode)?.id ?? null;
      }
      const rawShelf = Number(data.default_shelf_number);
      const defaultShelf = Number.isFinite(rawShelf) && rawShelf > 0 ? Math.round(rawShelf) : null;

      const [firstPath, ...extraPaths] = savedPaths;
      const createdAt = String(data.created_at || new Date().toISOString());
      const setBatchId = data.set_batch_id ? String(data.set_batch_id).trim() : null;
      const isShelfSet = data.is_shelf_set ? 1 : 0;
      const presetSetName = data.preset_set_name ? String(data.preset_set_name).trim() : "";
      const initialMeta: Record<string, unknown> = {};
      if (presetSetName) initialMeta.set_name = presetSetName;
      if (isShelfSet === 1 && typeof data.title_images_count === "number" && Number.isFinite(data.title_images_count)) {
        initialMeta._title_images_count = Math.max(0, Math.round(data.title_images_count));
      }
      applyInitialRelayCopiesCount(initialMeta, data.copies_count);
      applyInitialRelayShelfMeasuredMeta(initialMeta, {
        resolvedCabId: defaultCabId,
        cabinetSyncId: cabSyncId || null,
        defaultShelfNumber: defaultShelf,
        rawMeasuredAt: data.shelf_measured_at,
      });
      const initialExtractedJson = Object.keys(initialMeta).length > 0 ? JSON.stringify(initialMeta) : "";

      const legacyItemId = data.legacy_item_id ? String(data.legacy_item_id).trim() || null : null;
      const legacySetIds = parseLegacySetIdsField(data.legacy_set_item_ids);
      const sourceBookBarcode = data.source_book_barcode ? String(data.source_book_barcode).trim() || null : null;
      if (legacyItemId) initialMeta._legacy_item_id = legacyItemId;
      if (legacySetIds.length > 0) initialMeta._legacy_set_item_ids = legacySetIds;
      const finalRelayExtractedJson = Object.keys(initialMeta).length > 0 ? JSON.stringify(initialMeta) : "";

      this.db.run(
        `INSERT INTO ai_catalog_queue
         (image_path, extra_images_json, default_cabinet_id, default_shelf_number, source_relay_id, source_book_barcode, legacy_item_id, legacy_set_item_ids_json, set_batch_id, is_shelf_set, extracted_json, processing_status, approval_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', ?)`,
        firstPath,
        JSON.stringify(extraPaths),
        defaultCabId,
        defaultShelf,
        relayId,
        sourceBookBarcode,
        legacyItemId,
        JSON.stringify(legacySetIds),
        setBatchId,
        isShelfSet,
        finalRelayExtractedJson,
        createdAt
      );

      // Immediately delete temporary document from Firestore so Spark Plan stays clean
      await deleteDoc(doc(this.firestore, "ai_relay_queue", relayId));
      this.addSparkUsage({ deletes: 1, relayProcessed: 1 });
      setSyncStateVal(this.db, "last_sync_at", new Date().toISOString());
      this.onRelayArrived();
    } catch (err) {
      this.lastError = formatFirebaseErrorHe(err);
    } finally {
      this.relayProcessing.delete(relayId);
    }
  }

  public async seedAllToCloud(): Promise<{ queued: number; pushed: number; pulled: number }> {
    const cfg = this.loadConfig();
    if (!cfg.enabled || !this.connected) {
      const conn = await this.connect();
      if (!conn.ok) throw new Error(conn.error || "Firebase אינו מחובר");
    }

    const pendingSet = new Set(
      this.db
        .all<{ k: string }>("SELECT entity_type || ':' || sync_id AS k FROM sync_outbox WHERE synced_at IS NULL")
        .map((r) => r.k)
    );

    let queued = 0;
    this.db.transaction(() => {
      const cabs = this.db.all<{ id: number; sync_id: string }>(
        "SELECT id, sync_id FROM cabinets WHERE deleted_at IS NULL"
      );
      for (const c of cabs) {
        const sid = c.sync_id || newSyncId();
        if (!c.sync_id) this.db.run("UPDATE cabinets SET sync_id = ? WHERE id = ?", sid, c.id);
        if (!pendingSet.has(`cabinet:${sid}`)) {
          enqueueSyncOutbox(this.db, "cabinet", sid, "upsert", { id: c.id });
          queued++;
        }
      }

      const cabShelves = this.db.all<{ id: number; cabinet_id: number; shelf_number: number; sync_id: string }>(
        "SELECT cs.id, cs.cabinet_id, cs.shelf_number, cs.sync_id FROM cabinet_shelves cs WHERE cs.deleted_at IS NULL"
      );
      for (const cs of cabShelves) {
        let sid = String(cs.sync_id || "").trim();
        if (!sid) {
          const parentCab = this.db.get<{ sync_id: string }>("SELECT sync_id FROM cabinets WHERE id = ?", cs.cabinet_id);
          sid = buildCabinetShelfSyncId(String(parentCab?.sync_id || cs.cabinet_id), cs.shelf_number);
          this.db.run("UPDATE cabinet_shelves SET sync_id = ? WHERE id = ?", sid, cs.id);
        }
        if (!pendingSet.has(`cabinet_shelf:${sid}`)) {
          enqueueSyncOutbox(this.db, "cabinet_shelf", sid, "upsert", {
            cabinet_id: cs.cabinet_id,
            shelf_number: cs.shelf_number,
          });
          queued++;
        }
      }

      const borrowers = this.db.all<{ id: number; sync_id: string }>(
        "SELECT id, sync_id FROM borrowers WHERE deleted_at IS NULL"
      );
      for (const b of borrowers) {
        const sid = b.sync_id || newSyncId();
        if (!b.sync_id) this.db.run("UPDATE borrowers SET sync_id = ? WHERE id = ?", sid, b.id);
        if (!pendingSet.has(`borrower:${sid}`)) {
          enqueueSyncOutbox(this.db, "borrower", sid, "upsert", { id: b.id });
          queued++;
        }
      }

      const books = this.db.all<{ barcode: string; sync_id: string }>(
        "SELECT barcode, sync_id FROM books WHERE deleted_at IS NULL"
      );
      for (const bk of books) {
        const sid = bk.sync_id || newSyncId();
        if (!bk.sync_id) this.db.run("UPDATE books SET sync_id = ? WHERE barcode = ?", sid, bk.barcode);
        if (!pendingSet.has(`book:${sid}`)) {
          enqueueSyncOutbox(this.db, "book", sid, "upsert", { barcode: bk.barcode });
          queued++;
        }
      }

      const loans = this.db.all<{ id: number; sync_id: string }>(
        "SELECT id, sync_id FROM loans WHERE deleted_at IS NULL"
      );
      for (const l of loans) {
        const sid = l.sync_id || newSyncId();
        if (!l.sync_id) this.db.run("UPDATE loans SET sync_id = ? WHERE id = ?", sid, l.id);
        if (!pendingSet.has(`loan:${sid}`)) {
          enqueueSyncOutbox(this.db, "loan", sid, "upsert", { id: l.id });
          queued++;
        }
      }
    });

    await this.pushLibraryMeta(true);
    if (Object.keys(readPendingProposalsMap(this.db)).length > 0 || isPendingProposalsDirty(this.db)) {
      await this.pushPendingProposals(true).catch(() => {});
    }
    const res = await this.syncNow();
    setSyncStateVal(this.db, "initial_seed_done", "1");
    return { queued, ...res };
  }

  public markLibraryMetaDirty(): string {
    const nowIso = new Date().toISOString();
    setSyncStateVal(this.db, "meta_settings_updated_at", nowIso);
    setSyncStateVal(this.db, "meta_settings_dirty", "1");
    return nowIso;
  }

  private applyRemoteLibraryMeta(data: Record<string, unknown>): boolean {
    const remoteUpdated = String(data.updated_at || "");
    const sourceDevice = String(data.source_device || "");
    const localMetaUpdated = getSyncStateVal(this.db, "meta_settings_updated_at", "");
    const localDirty = getSyncStateVal(this.db, "meta_settings_dirty", "0") === "1";

    if (sourceDevice === this.deviceId) {
      if (!localMetaUpdated && remoteUpdated) {
        setSyncStateVal(this.db, "meta_settings_updated_at", remoteUpdated);
      }
      return false;
    }

    const shouldApply =
      (!localMetaUpdated && !localDirty) ||
      Boolean(remoteUpdated && (!localMetaUpdated || remoteUpdated > localMetaUpdated));
    if (!shouldApply) {
      // Safe backfill: if remoteUpdated <= localMetaUpdated (e.g. PC synced metadata before
      // category_taxonomy handling existed), fill ONLY a missing local category_taxonomy
      // when local metadata is clean (dirty = 0). Never overwrite existing or dirty local data.
      const remoteTax = data.category_taxonomy;
      const hasValidRemoteTax =
        Boolean(remoteTax && typeof remoteTax === "object" && !Array.isArray(remoteTax)) &&
        Array.isArray((remoteTax as Record<string, unknown>).categories) &&
        ((remoteTax as Record<string, unknown>).categories as unknown[]).length > 0;
      const localTaxRaw = getSettingVal(this.db, "category_taxonomy", "").trim();
      if (!localDirty && !localTaxRaw && hasValidRemoteTax) {
        setSettingVal(this.db, "category_taxonomy", JSON.stringify(remoteTax));
        return true;
      }
      return false;
    }

    let changed = false;
    this.db.transaction(() => {
      if (typeof data.library_name === "string" && data.library_name.trim()) {
        setSettingVal(this.db, "library_name", data.library_name.trim());
        changed = true;
      }
      if (data.default_loan_days != null && Number(data.default_loan_days) > 0) {
        setSettingVal(this.db, "default_loan_days", String(Math.round(Number(data.default_loan_days))));
        changed = true;
      }
      if (data.map_entrance && typeof data.map_entrance === "object") {
        setSettingVal(this.db, "map_entrance", JSON.stringify(data.map_entrance));
        changed = true;
      }
      if (data.room_dimensions && typeof data.room_dimensions === "object") {
        const rd = data.room_dimensions as Record<string, unknown>;
        if (Number(rd.width_m) > 0 || Number(rd.length_m) > 0) {
          setSettingVal(this.db, "room_dimensions", JSON.stringify(rd));
          changed = true;
        }
      }
      if (Array.isArray(data.volume_notation_rules)) {
        setSettingVal(this.db, "volume_notation_rules", JSON.stringify(data.volume_notation_rules));
        changed = true;
      }
      if (Array.isArray(data.ignored_missing_volumes)) {
        setSettingVal(this.db, "ignored_missing_volumes", JSON.stringify(data.ignored_missing_volumes));
        changed = true;
      }
      if (data.book_display_layout && typeof data.book_display_layout === "object" && !Array.isArray(data.book_display_layout)) {
        setSettingVal(this.db, "book_display_layout", JSON.stringify(data.book_display_layout));
        changed = true;
      }
      if (data.category_taxonomy && typeof data.category_taxonomy === "object" && !Array.isArray(data.category_taxonomy)) {
        setSettingVal(this.db, "category_taxonomy", JSON.stringify(data.category_taxonomy));
        changed = true;
      }
      if (data.default_wall_thickness_cm != null && Number.isFinite(Number(data.default_wall_thickness_cm)) && Number(data.default_wall_thickness_cm) >= 0) {
        setSettingVal(this.db, "default_wall_thickness_cm", String(Number(data.default_wall_thickness_cm)));
        changed = true;
      }
      if (data.default_shelf_thickness_cm != null && Number.isFinite(Number(data.default_shelf_thickness_cm)) && Number(data.default_shelf_thickness_cm) >= 0) {
        setSettingVal(this.db, "default_shelf_thickness_cm", String(Number(data.default_shelf_thickness_cm)));
        changed = true;
      }
      if ("default_cabinet_height_cm" in data) {
        const hRaw = data.default_cabinet_height_cm;
        const hVal = hRaw != null && String(hRaw).trim() !== "" && Number(hRaw) > 0 ? String(Number(hRaw)) : "";
        setSettingVal(this.db, "default_cabinet_height_cm", hVal);
        changed = true;
      }
      setSyncStateVal(this.db, "meta_settings_updated_at", remoteUpdated || new Date().toISOString());
      setSyncStateVal(this.db, "meta_settings_dirty", "0");
    });
    return changed;
  }

  public async pullLibraryMeta(): Promise<{ exists: boolean; updated: boolean }> {
    if (!this.firestore) return { exists: false, updated: false };
    const snap = await getDoc(doc(this.firestore, "library_meta", "settings"));
    this.addSparkUsage({ reads: 1 });
    if (!snap.exists()) return { exists: false, updated: false };
    const updated = this.applyRemoteLibraryMeta(snap.data() as Record<string, unknown>);
    return { exists: true, updated };
  }

  public async pushLibraryMeta(markDirty = false): Promise<void> {
    let ts = markDirty ? this.markLibraryMetaDirty() : getSyncStateVal(this.db, "meta_settings_updated_at", "");
    if (!ts) {
      ts = new Date().toISOString();
      setSyncStateVal(this.db, "meta_settings_updated_at", ts);
    }
    if (!this.firestore) return;
    const libraryName = getSettingVal(this.db, "library_name", "אוצר ספרים");
    const defaultLoanDays = Number.parseInt(getSettingVal(this.db, "default_loan_days", "14"), 10) || 14;
    let mapEntrance: unknown = { wall: "bottom", offset: 50 };
    try { mapEntrance = JSON.parse(getSettingVal(this.db, "map_entrance", "{}")); } catch {}
    let roomDimensions: unknown = { width_m: 8, length_m: 6 };
    try { roomDimensions = JSON.parse(getSettingVal(this.db, "room_dimensions", "{}")); } catch {}
    let volumeNotationRules: unknown = [];
    try { volumeNotationRules = JSON.parse(getSettingVal(this.db, "volume_notation_rules", "[]")); } catch {}
    let ignoredMissingVolumes: unknown = [];
    try { ignoredMissingVolumes = JSON.parse(getSettingVal(this.db, "ignored_missing_volumes", "[]")); } catch {}
    let bookDisplayLayout: unknown = undefined;
    try {
      const rawLayout = getSettingVal(this.db, "book_display_layout", "");
      if (rawLayout) bookDisplayLayout = JSON.parse(rawLayout);
    } catch {}
    let categoryTaxonomy: unknown = undefined;
    try {
      const rawTax = getSettingVal(this.db, "category_taxonomy", "");
      if (rawTax) categoryTaxonomy = JSON.parse(rawTax);
    } catch {}
    const defWallThickRaw = getSettingVal(this.db, "default_wall_thickness_cm", "2");
    const defShelfThickRaw = getSettingVal(this.db, "default_shelf_thickness_cm", "2");
    const defCabHeightRaw = getSettingVal(this.db, "default_cabinet_height_cm", "").trim();
    await setDoc(
      doc(this.firestore, "library_meta", "settings"),
      {
        library_name: libraryName,
        default_loan_days: defaultLoanDays,
        map_entrance: mapEntrance,
        room_dimensions: roomDimensions,
        volume_notation_rules: Array.isArray(volumeNotationRules) ? volumeNotationRules : [],
        ignored_missing_volumes: Array.isArray(ignoredMissingVolumes) ? ignoredMissingVolumes : [],
        ...(bookDisplayLayout && typeof bookDisplayLayout === "object" ? { book_display_layout: bookDisplayLayout } : {}),
        ...(categoryTaxonomy && typeof categoryTaxonomy === "object" ? { category_taxonomy: categoryTaxonomy } : {}),
        default_wall_thickness_cm: Number.isFinite(Number(defWallThickRaw)) && Number(defWallThickRaw) >= 0 ? Number(defWallThickRaw) : 2,
        default_shelf_thickness_cm: Number.isFinite(Number(defShelfThickRaw)) && Number(defShelfThickRaw) >= 0 ? Number(defShelfThickRaw) : 2,
        default_cabinet_height_cm: defCabHeightRaw !== "" && Number(defCabHeightRaw) > 0 ? Number(defCabHeightRaw) : null,
        updated_at: ts,
        source_device: this.deviceId,
      },
      { merge: true }
    );
    setSyncStateVal(this.db, "meta_settings_dirty", "0");
    this.addSparkUsage({ writes: 1 });
  }

  private async pullPendingProposals(): Promise<{
    exists: boolean;
    updated: boolean;
    preservedLocalNeedsPush: boolean;
  }> {
    if (!this.firestore) {
      return { exists: false, updated: false, preservedLocalNeedsPush: false };
    }
    const snap = await getDoc(doc(this.firestore, "library_meta", "ai_csv_pending"));
    this.addSparkUsage({ reads: 1 });
    if (!snap.exists()) {
      return { exists: false, updated: false, preservedLocalNeedsPush: false };
    }
    const res = applyRemotePendingProposals(
      this.db,
      this.deviceId,
      snap.data() as Record<string, unknown>
    );
    return {
      exists: true,
      updated: res.applied,
      preservedLocalNeedsPush: res.preservedLocalNeedsPush,
    };
  }

  public async pushPendingProposals(markDirty = false): Promise<void> {
    const { ts, payload } = buildPendingProposalsFirestorePayload(this.db, this.deviceId, markDirty);
    if (!this.firestore) return;
    // Write full document (without merge) so dismissed/resolved barcodes are removed from the remote map
    await setDoc(doc(this.firestore, "library_meta", "ai_csv_pending"), payload);
    markPendingProposalsClean(this.db, ts);
    this.addSparkUsage({ writes: 1 });
  }

  public async syncNow(options?: { fullReconcile?: boolean }): Promise<{ pushed: number; pulled: number }> {
    if (this.syncInFlight) return this.syncInFlight;
    this.syncInFlight = (async () => {
      const cfg = this.loadConfig();
      if (!cfg.enabled) return { pushed: 0, pulled: 0 };
      if (!this.connected || !this.firestore) {
        const conn = await this.connect();
        if (!conn.ok || !this.firestore) {
          return { pushed: 0, pulled: 0 };
        }
      }
      try {
        const metaPull = await this.pullLibraryMeta().catch(() => ({ exists: true, updated: false }));
        const metaDirty = getSyncStateVal(this.db, "meta_settings_dirty", "0") === "1";
        if (!metaPull.exists || metaDirty) {
          await this.pushLibraryMeta(false).catch(() => {});
        }
        const pendingPull = await this.pullPendingProposals().catch(() => ({
          exists: true,
          updated: false,
          preservedLocalNeedsPush: false,
        }));
        if (pendingPull.preservedLocalNeedsPush || shouldPushPendingProposals(this.db, pendingPull.exists)) {
          await this.pushPendingProposals(false).catch(() => {});
        }
        const pushed = await this.pushOutboxAll();
        const reconcileVer = getSyncStateVal(this.db, "full_reconcile_ver", "");
        const lastReconcileAt = getSyncStateVal(this.db, "last_full_reconcile_at", "");
        const lastReconcileMs = lastReconcileAt ? Date.parse(lastReconcileAt) : NaN;
        const reconcileDue =
          reconcileVer !== "1" ||
          !Number.isFinite(lastReconcileMs) ||
          Date.now() - lastReconcileMs >= 12 * 60 * 60 * 1000;
        const shouldFullReconcile = Boolean(options?.fullReconcile || reconcileDue);
        const pulled = await this.pullDeltaAll({ fullReconcile: shouldFullReconcile });
        if (shouldFullReconcile) {
          setSyncStateVal(this.db, "full_reconcile_ver", "1");
          setSyncStateVal(this.db, "last_full_reconcile_at", new Date().toISOString());
        }
        this.offline = false;
        this.lastError = null;
        setSyncStateVal(this.db, "last_sync_at", new Date().toISOString());
        return { pushed, pulled };
      } catch (err) {
        this.lastError = formatFirebaseErrorHe(err);
        if (isNetworkOfflineError(err)) {
          this.offline = true;
          this.connected = false;
          this.scheduleReconnect(20000);
        }
        throw new Error(this.lastError);
      } finally {
        this.syncInFlight = null;
      }
    })();
    return this.syncInFlight;
  }

  private async pushOutboxAll(): Promise<number> {
    if (!this.firestore) return 0;
    const cfg = this.loadConfig();
    let totalPushed = 0;

    for (let round = 0; round < 200; round++) {
      const rows = this.db.all<{
        id: number;
        entity_type: "book" | "cabinet" | "cabinet_shelf" | "borrower" | "loan";
        sync_id: string;
        operation: "upsert" | "delete";
        payload_json: string;
      }>("SELECT id, entity_type, sync_id, operation, payload_json FROM sync_outbox WHERE synced_at IS NULL ORDER BY id ASC LIMIT 250");

      if (rows.length === 0) break;

      // Collapse duplicate outbox events for the same entity in this batch
      const dedup = new Map<
        string,
        {
          entity_type: "book" | "cabinet" | "cabinet_shelf" | "borrower" | "loan";
          sync_id: string;
          operation: "upsert" | "delete";
          payload_json: string;
        }
      >();
      const allIds: number[] = [];
      for (const r of rows) {
        allIds.push(r.id);
        dedup.set(`${r.entity_type}:${r.sync_id}`, r);
      }

      const batch = writeBatch(this.firestore);
      let batchOps = 0;
      const nowIso = new Date().toISOString();

      for (const item of dedup.values()) {
        const colName =
          item.entity_type === "cabinet"
            ? "cabinets"
            : item.entity_type === "cabinet_shelf"
            ? "cabinet_shelves"
            : item.entity_type === "book"
            ? "books"
            : item.entity_type === "borrower"
            ? "borrowers"
            : "loans";
        const ref = doc(this.firestore, colName, item.sync_id);
        let payloadMeta: Record<string, unknown> = {};
        try {
          payloadMeta = JSON.parse(item.payload_json || "{}");
        } catch {}

        if (item.operation === "delete") {
          const delAt = String(payloadMeta.deleted_at || nowIso);
          batch.set(
            ref,
            {
              sync_id: item.sync_id,
              deleted_at: delAt,
              updated_at: delAt,
              source_device: this.deviceId,
            },
            { merge: true }
          );
          batchOps++;
          continue;
        }

        if (item.entity_type === "cabinet") {
          const cab = this.db.get<Record<string, unknown>>("SELECT * FROM cabinets WHERE sync_id = ?", item.sync_id);
          if (!cab || cab.deleted_at) {
            const delAt = String(cab?.deleted_at || nowIso);
            batch.set(ref, { sync_id: item.sync_id, deleted_at: delAt, updated_at: delAt, source_device: this.deviceId }, { merge: true });
          } else {
            batch.set(
              ref,
              {
                sync_id: item.sync_id,
                code: String(cab.code || ""),
                main_subject: String(cab.main_subject || ""),
                shelves_count: Number(cab.shelves_count) || 5,
                x: Number(cab.x) || 0,
                y: Number(cab.y) || 0,
                width: Number(cab.width) || 150,
                height: Number(cab.height) || 64,
                width_cm: cab.width_cm != null ? Number(cab.width_cm) : null,
                depth_cm: cab.depth_cm != null ? Number(cab.depth_cm) : null,
                height_cm: cab.height_cm != null ? Number(cab.height_cm) : null,
                wall_thickness_cm: cab.wall_thickness_cm != null ? Number(cab.wall_thickness_cm) : null,
                shelf_thickness_cm: cab.shelf_thickness_cm != null ? Number(cab.shelf_thickness_cm) : null,
                internal_dividers: cab.internal_dividers != null ? Math.max(0, Math.round(Number(cab.internal_dividers))) : 0,
                left_wall_mode: parseSideWallMode(cab.left_wall_mode),
                right_wall_mode: parseSideWallMode(cab.right_wall_mode),
                shelf_widths_json: String(cab.shelf_widths_json || "{}"),
                rotation: Number(cab.rotation) || 0,
                lock_position: cab.lock_position === true || Number(cab.lock_position) === 1 ? 1 : 0,
                lock_dimensions: cab.lock_dimensions === true || Number(cab.lock_dimensions) === 1 ? 1 : 0,
                updated_at: String(cab.updated_at || nowIso),
                deleted_at: null,
                source_device: this.deviceId,
              },
              { merge: true }
            );
          }
          batchOps++;
        } else if (item.entity_type === "cabinet_shelf") {
          const cs = this.db.get<Record<string, unknown>>(
            `SELECT cs.*, c.sync_id AS cabinet_sync_id, c.code AS cabinet_code
             FROM cabinet_shelves cs
             LEFT JOIN cabinets c ON cs.cabinet_id = c.id
             WHERE cs.sync_id = ?`,
            item.sync_id
          );
          if (!cs || cs.deleted_at) {
            const delAt = String(cs?.deleted_at || nowIso);
            batch.set(
              ref,
              {
                sync_id: item.sync_id,
                deleted_at: delAt,
                updated_at: delAt,
                source_device: this.deviceId,
              },
              { merge: true }
            );
          } else {
            const cabSid = String(cs.cabinet_sync_id || "").trim();
            batch.set(
              ref,
              {
                sync_id: item.sync_id,
                cabinet_sync_id: cabSid,
                cabinet_code: String(cs.cabinet_code || ""),
                shelf_number: normalizeShelfNumber(cs.shelf_number),
                shelf_type: parseShelfType(cs.shelf_type),
                width_cm: Math.max(1, Number(cs.width_cm) || 80),
                standing_cm: Math.max(0, Number(cs.standing_cm) || 0),
                lying_cm: Math.max(0, Number(cs.lying_cm) || 0),
                measured_at: cs.measured_at ? String(cs.measured_at) : null,
                expected_book_count:
                  cs.expected_book_count != null && Number.isFinite(Number(cs.expected_book_count))
                    ? Math.max(0, Math.round(Number(cs.expected_book_count)))
                    : null,
                expected_book_counted_at: cs.expected_book_counted_at ? String(cs.expected_book_counted_at) : null,
                overflow_cabinet_sync_id: cs.overflow_cabinet_sync_id ? String(cs.overflow_cabinet_sync_id) : null,
                overflow_side: cs.overflow_side ? parseOverflowSide(cs.overflow_side) : null,
                overflow_width_cm: cs.overflow_width_cm != null && Number.isFinite(Number(cs.overflow_width_cm)) ? Number(cs.overflow_width_cm) : null,
                overflow_offset_cm: cs.overflow_offset_cm != null && Number.isFinite(Number(cs.overflow_offset_cm)) ? Number(cs.overflow_offset_cm) : null,
                shelf_display_label: cs.shelf_display_label ? String(cs.shelf_display_label) : null,
                updated_at: String(cs.updated_at || nowIso),
                deleted_at: null,
                source_device: this.deviceId,
              },
              { merge: true }
            );
          }
          batchOps++;
        } else if (item.entity_type === "borrower") {
          const br = this.db.get<Record<string, unknown>>("SELECT * FROM borrowers WHERE sync_id = ?", item.sync_id);
          if (!br || br.deleted_at) {
            const delAt = String(br?.deleted_at || nowIso);
            batch.set(ref, { sync_id: item.sync_id, deleted_at: delAt, updated_at: delAt, source_device: this.deviceId }, { merge: true });
          } else {
            batch.set(
              ref,
              {
                sync_id: item.sync_id,
                full_name: String(br.full_name || ""),
                shiur_group: String(br.shiur_group || ""),
                phone: String(br.phone || ""),
                notes: String(br.notes || ""),
                created_at: String(br.created_at || nowIso),
                updated_at: String(br.updated_at || nowIso),
                deleted_at: null,
                source_device: this.deviceId,
              },
              { merge: true }
            );
          }
          batchOps++;
        } else if (item.entity_type === "book") {
          const bk = this.db.get<Record<string, unknown>>(
            `SELECT b.*, c.sync_id AS cabinet_sync_id, c.code AS cabinet_code
             FROM books b
             LEFT JOIN cabinets c ON b.cabinet_id = c.id AND c.deleted_at IS NULL
             WHERE b.sync_id = ?`,
            item.sync_id
          );
          if (!bk || bk.deleted_at) {
            const delAt = String(bk?.deleted_at || nowIso);
            batch.set(
              ref,
              {
                sync_id: item.sync_id,
                barcode: String(bk?.barcode || payloadMeta.barcode || ""),
                deleted_at: delAt,
                updated_at: delAt,
                source_device: this.deviceId,
              },
              { merge: true }
            );
          } else {
            const docPayload: Record<string, unknown> = {
              sync_id: item.sync_id,
              barcode: String(bk.barcode || ""),
              barcode_status: String(bk.barcode_status || "assigned"),
              title: String(bk.title || ""),
              titles_json: serializeTitlesJson(resolveBookTitles({ title: String(bk.title || ""), titles_json: String(bk.titles_json || "[]") })), 
              set_name: String(bk.set_name || ""),
              sub_series: String(bk.sub_series || ""),
              set_global_number: bk.set_global_number != null ? Number(bk.set_global_number) : null,
              set_global_end: bk.set_global_end != null ? Number(bk.set_global_end) : null,
              author: String(bk.author || ""),
              authors_json: serializeAuthorsJson(resolveBookAuthors({ author: String(bk.author || ""), authors_json: String(bk.authors_json || "[]") })),
              volume: String(bk.volume || ""),
              coverage_range: String(bk.coverage_range || ""),
              publisher: String(bk.publisher || ""),
              pub_year: String(bk.pub_year || ""),
              edition: String(bk.edition || ""),
              category: String(bk.category || ""),
              categories_json: serializeCategoriesJson(resolveBookCategories({ category: String(bk.category || ""), categories_json: String(bk.categories_json || "[]") })),
              tags: parseTagsArray(bk.tags),
              format_size: String(bk.format_size || ""),
              thickness_mm: bk.thickness_mm != null ? Number(bk.thickness_mm) : null,
              thickness_source: String(bk.thickness_source || ""),
              placement_orientation: String(bk.placement_orientation || "") === "lying_top" ? "lying_top" : "standing",
              pages_count: bk.pages_count != null ? Number(bk.pages_count) : null,
              cabinet_sync_id: bk.cabinet_sync_id ? String(bk.cabinet_sync_id) : null,
              cabinet_code: bk.cabinet_code ? String(bk.cabinet_code) : null,
              shelf_number: bk.shelf_number != null ? Number(bk.shelf_number) : null,
              notes: String(bk.notes || ""),
              status: String(bk.status || "available"),
              label_printed: Number(bk.label_printed) ? 1 : 0,
              created_at: String(bk.created_at || nowIso),
              location_updated_at: String(bk.location_updated_at || bk.created_at || bk.updated_at || nowIso),
              updated_at: String(bk.updated_at || nowIso),
              ai_csv_status: resolveBookAiCsvStatus(bk),
              ai_csv_checked_at: bk.ai_csv_checked_at ? String(bk.ai_csv_checked_at) : null,
              deleted_at: null,
              source_device: this.deviceId,
            };
            if (cfg.syncEmbeddings && bk.embedding) {
              const rawBuf = bk.embedding instanceof Uint8Array ? Buffer.from(bk.embedding) : Buffer.from(bk.embedding as ArrayBuffer);
              if (rawBuf.length > 0) {
                docPayload.embedding_b64 = rawBuf.toString("base64");
              }
            }
            batch.set(ref, docPayload, { merge: true });
          }
          batchOps++;
        } else if (item.entity_type === "loan") {
          const ln = this.db.get<Record<string, unknown>>(
            `SELECT l.*, b.sync_id AS book_sync_id, br.sync_id AS borrower_sync_id
             FROM loans l
             LEFT JOIN books b ON l.book_barcode = b.barcode
             LEFT JOIN borrowers br ON l.borrower_id = br.id
             WHERE l.sync_id = ?`,
            item.sync_id
          );
          if (!ln || ln.deleted_at) {
            const delAt = String(ln?.deleted_at || nowIso);
            batch.set(ref, { sync_id: item.sync_id, deleted_at: delAt, updated_at: delAt, source_device: this.deviceId }, { merge: true });
          } else {
            batch.set(
              ref,
              {
                sync_id: item.sync_id,
                book_sync_id: ln.book_sync_id ? String(ln.book_sync_id) : null,
                book_barcode: String(ln.book_barcode || ""),
                borrower_sync_id: ln.borrower_sync_id ? String(ln.borrower_sync_id) : null,
                loan_date: String(ln.loan_date || nowIso),
                due_date: String(ln.due_date || nowIso),
                return_date: ln.return_date ? String(ln.return_date) : null,
                updated_at: String(ln.updated_at || nowIso),
                deleted_at: null,
                source_device: this.deviceId,
              },
              { merge: true }
            );
          }
          batchOps++;
        }
      }

      if (batchOps > 0) {
        await batch.commit();
        this.addSparkUsage({ writes: batchOps });
        totalPushed += batchOps;
      }

      const placeholders = allIds.map(() => "?").join(",");
      this.db.run(`UPDATE sync_outbox SET synced_at = ? WHERE id IN (${placeholders})`, nowIso, ...allIds);
    }

    return totalPushed;
  }

  private async pullDeltaAll(options?: { fullReconcile?: boolean }): Promise<number> {
    if (!this.firestore) return 0;
    let totalPulled = 0;
    const fullReconcile = Boolean(options?.fullReconcile);
    const order: Array<{ col: string; entity: "cabinet" | "cabinet_shelf" | "borrower" | "book" | "loan" }> = [
      { col: "cabinets", entity: "cabinet" },
      { col: "cabinet_shelves", entity: "cabinet_shelf" },
      { col: "borrowers", entity: "borrower" },
      { col: "books", entity: "book" },
      { col: "loans", entity: "loan" },
    ];

    for (const { col, entity } of order) {
      const storedCursor = getSyncStateVal(this.db, `cursor_${entity}`, "");
      const initialCursor = fullReconcile ? "" : storedCursor;
      let maxCursor = storedCursor;
      let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
      for (let page = 0; page < 100; page++) {
        const constraints: QueryConstraint[] = [];
        if (initialCursor) {
          constraints.push(where("updated_at", ">", initialCursor));
        }
        constraints.push(orderBy("updated_at", "asc"));
        if (lastDoc) {
          constraints.push(startAfter(lastDoc));
        }
        constraints.push(limit(200));
        const q = query(collection(this.firestore, col), ...constraints);

        const snap: QuerySnapshot<DocumentData> = await getDocs(q);
        if (snap.empty) break;
        this.addSparkUsage({ reads: snap.size });

        this.db.transaction(() => {
          for (const d of snap.docs) {
            const data = d.data();
            const u = String(data.updated_at || "");
            if (u && u > maxCursor) maxCursor = u;
            if (!fullReconcile && data.source_device === this.deviceId) continue;
            if (this.applyRemoteDoc(entity, d.id, data)) {
              totalPulled++;
            }
          }
        });
        lastDoc = snap.docs[snap.docs.length - 1] ?? null;
        if (snap.size < 200) break;
      }
      if (maxCursor && maxCursor !== storedCursor) {
        setSyncStateVal(this.db, `cursor_${entity}`, maxCursor);
      }
    }

    if (totalPulled > 0) {
      reconcileNextBarcodeFromBooks(this.db);
    }

    return totalPulled;
  }

  private applyRemoteDoc(
    entity: "cabinet" | "cabinet_shelf" | "borrower" | "book" | "loan",
    docId: string,
    data: Record<string, unknown>
  ): boolean {
    const syncId = String(data.sync_id || docId).trim();
    const remoteUpdated = String(data.updated_at || "");
    if (!syncId || !remoteUpdated) return false;
    const deletedAt = data.deleted_at ? String(data.deleted_at) : null;

    if (entity === "cabinet") {
      const code = String(data.code || "").trim();
      let existing = this.db.get<Record<string, unknown>>(
        "SELECT * FROM cabinets WHERE sync_id = ?",
        syncId
      );

      if (!existing && code) {
        existing = this.db.get<Record<string, unknown>>(
          "SELECT * FROM cabinets WHERE code = ? ORDER BY (CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END), id DESC LIMIT 1",
          code
        );
      }

      if (existing && String(existing.updated_at || "") >= remoteUpdated) {
        return false;
      }

      if (deletedAt) {
        if (existing) {
          this.db.run(
            "UPDATE cabinets SET deleted_at = ?, updated_at = ?, sync_id = COALESCE(sync_id, ?) WHERE id = ?",
            deletedAt,
            remoteUpdated,
            syncId,
            existing.id as number
          );
          return true;
        }
        return false;
      }

      if (!code) return false;

      // Collision guard: if another row in cabinets already uses this code, free soft-deleted or disambiguate
      const collision = this.db.get<{ id: number; sync_id: string | null; deleted_at: string | null }>(
        "SELECT id, sync_id, deleted_at FROM cabinets WHERE code = ? AND id != ?",
        code,
        existing ? (existing.id as number) : -1
      );

      if (collision) {
        if (collision.deleted_at) {
          this.db.run(
            "UPDATE books SET cabinet_id = ? WHERE cabinet_id = ?",
            existing ? (existing.id as number) : null,
            collision.id
          );
          this.db.run("DELETE FROM cabinets WHERE id = ?", collision.id);
        } else if (!existing) {
          existing = this.db.get<Record<string, unknown>>("SELECT * FROM cabinets WHERE id = ?", collision.id);
        } else {
          this.db.run(
            "UPDATE cabinets SET code = ? || '-' || id WHERE id = ?",
            code,
            collision.id
          );
        }
      }

      const rWidthCm = data.width_cm != null && Number(data.width_cm) > 0 ? Number(data.width_cm) : null;
      const rDepthCm = data.depth_cm != null && Number(data.depth_cm) > 0 ? Number(data.depth_cm) : null;
      const hasHeightCm = "height_cm" in data;
      const rHeightCm = hasHeightCm ? (data.height_cm != null && Number(data.height_cm) > 0 ? Number(data.height_cm) : null) : (existing?.height_cm != null ? Number(existing.height_cm) : null);
      const hasWallThick = "wall_thickness_cm" in data;
      const rWallThick = hasWallThick ? (data.wall_thickness_cm != null && Number(data.wall_thickness_cm) >= 0 ? Number(data.wall_thickness_cm) : null) : (existing?.wall_thickness_cm != null ? Number(existing.wall_thickness_cm) : null);
      const hasShelfThick = "shelf_thickness_cm" in data;
      const rShelfThick = hasShelfThick ? (data.shelf_thickness_cm != null && Number(data.shelf_thickness_cm) >= 0 ? Number(data.shelf_thickness_cm) : null) : (existing?.shelf_thickness_cm != null ? Number(existing.shelf_thickness_cm) : null);
      const hasDividers = "internal_dividers" in data;
      const rDividers = hasDividers ? (data.internal_dividers != null && Number(data.internal_dividers) >= 0 ? Math.min(20, Math.round(Number(data.internal_dividers))) : 0) : (existing?.internal_dividers != null ? Math.round(Number(existing.internal_dividers)) : 0);
      const rLeftWallMode = "left_wall_mode" in data ? parseSideWallMode(data.left_wall_mode) : parseSideWallMode(existing?.left_wall_mode);
      const rRightWallMode = "right_wall_mode" in data ? parseSideWallMode(data.right_wall_mode) : parseSideWallMode(existing?.right_wall_mode);
      const hasShelfWidths = "shelf_widths_json" in data && typeof data.shelf_widths_json === "string";
      const rShelfWidthsJson = hasShelfWidths ? String(data.shelf_widths_json || "{}") : String(existing?.shelf_widths_json || "{}");
      const hasLockPos = "lock_position" in data;
      const rLockPos = hasLockPos ? (data.lock_position === true || data.lock_position === "true" || Number(data.lock_position) === 1 ? 1 : 0) : (Number(existing?.lock_position) === 1 ? 1 : 0);
      const hasLockDim = "lock_dimensions" in data;
      const rLockDim = hasLockDim ? (data.lock_dimensions === true || data.lock_dimensions === "true" || Number(data.lock_dimensions) === 1 ? 1 : 0) : (Number(existing?.lock_dimensions) === 1 ? 1 : 0);

      if (existing) {
        this.db.run(
          `UPDATE cabinets
           SET code = ?, main_subject = ?, shelves_count = ?, x = ?, y = ?, width = ?, height = ?, width_cm = COALESCE(?, width_cm), depth_cm = COALESCE(?, depth_cm), height_cm = ?, wall_thickness_cm = ?, shelf_thickness_cm = ?, internal_dividers = ?, left_wall_mode = ?, right_wall_mode = ?, shelf_widths_json = ?, rotation = ?, lock_position = ?, lock_dimensions = ?, sync_id = ?, updated_at = ?, deleted_at = NULL
           WHERE id = ?`,
          code,
          String(data.main_subject || ""),
          Math.max(1, Number(data.shelves_count) || 5),
          Number(data.x) || 40,
          Number(data.y) || 40,
          Math.max(8, Number(data.width) || 150),
          Math.max(8, Number(data.height) || 64),
          rWidthCm,
          rDepthCm,
          rHeightCm,
          rWallThick,
          rShelfThick,
          rDividers,
          rLeftWallMode,
          rRightWallMode,
          rShelfWidthsJson,
          Number(data.rotation) || 0,
          rLockPos,
          rLockDim,
          syncId,
          remoteUpdated,
          existing.id as number
        );
      } else {
        this.db.run(
          `INSERT INTO cabinets (code, main_subject, shelves_count, x, y, width, height, width_cm, depth_cm, height_cm, wall_thickness_cm, shelf_thickness_cm, internal_dividers, left_wall_mode, right_wall_mode, shelf_widths_json, rotation, lock_position, lock_dimensions, sync_id, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          code,
          String(data.main_subject || ""),
          Math.max(1, Number(data.shelves_count) || 5),
          Number(data.x) || 40,
          Number(data.y) || 40,
          Math.max(8, Number(data.width) || 150),
          Math.max(8, Number(data.height) || 64),
          rWidthCm,
          rDepthCm,
          rHeightCm,
          rWallThick,
          rShelfThick,
          rDividers,
          rLeftWallMode,
          rRightWallMode,
          rShelfWidthsJson,
          Number(data.rotation) || 0,
          rLockPos,
          rLockDim,
          syncId,
          remoteUpdated
        );
      }
      return true;
    }

    if (entity === "cabinet_shelf") {
      let cabRow: { id: number; sync_id: string | null } | undefined;
      const cabSyncId = String(data.cabinet_sync_id || "").trim();
      const cabCode = String(data.cabinet_code || "").trim();
      if (cabSyncId) {
        cabRow = this.db.get<{ id: number; sync_id: string | null }>(
          "SELECT id, sync_id FROM cabinets WHERE sync_id = ? AND deleted_at IS NULL",
          cabSyncId
        );
      }
      if (!cabRow && cabCode) {
        cabRow = this.db.get<{ id: number; sync_id: string | null }>(
          "SELECT id, sync_id FROM cabinets WHERE code = ? AND deleted_at IS NULL LIMIT 1",
          cabCode
        );
      }
      const shelfNum = normalizeShelfNumber(data.shelf_number);
      let existing = this.db.get<Record<string, unknown>>(
        "SELECT * FROM cabinet_shelves WHERE sync_id = ?",
        syncId
      );
      if (!existing && cabRow) {
        existing = this.db.get<Record<string, unknown>>(
          "SELECT * FROM cabinet_shelves WHERE cabinet_id = ? AND shelf_number = ?",
          cabRow.id,
          shelfNum
        );
      }
      const remoteHasMissingExpected =
        existing &&
        existing.expected_book_count == null &&
        Object.prototype.hasOwnProperty.call(data, "expected_book_count") &&
        data.expected_book_count != null &&
        data.expected_book_count !== "";
      const remoteHasMissingOverflow =
        existing &&
        !existing.overflow_cabinet_sync_id &&
        Object.prototype.hasOwnProperty.call(data, "overflow_cabinet_sync_id") &&
        Boolean(data.overflow_cabinet_sync_id);
      const isSameTsBackfill =
        Boolean(existing) &&
        String(existing!.updated_at || "") === remoteUpdated &&
        (remoteHasMissingExpected || remoteHasMissingOverflow);
      if (existing && String(existing.updated_at || "") >= remoteUpdated && !isSameTsBackfill) {
        return false;
      }
      if (deletedAt) {
        if (existing) {
          this.db.run(
            "UPDATE cabinet_shelves SET deleted_at = ?, updated_at = ?, sync_id = ? WHERE id = ?",
            deletedAt,
            remoteUpdated,
            syncId,
            existing.id as number
          );
          return true;
        }
        return false;
      }
      if (!cabRow) return false;
      const shelfType = parseShelfType(data.shelf_type);
      const widthCm = Math.max(1, Number(data.width_cm) || 80);
      const standingCm = Math.max(0, Number(data.standing_cm) || 0);
      const lyingCm = Math.max(0, Number(data.lying_cm) || 0);
      const measuredAt = data.measured_at ? String(data.measured_at) : null;
      const hasExpectedCount = Object.prototype.hasOwnProperty.call(data, "expected_book_count");
      const expectedBookCount = hasExpectedCount
        ? data.expected_book_count == null || data.expected_book_count === ""
          ? null
          : Number.isFinite(Number(data.expected_book_count))
          ? Math.max(0, Math.min(500, Math.round(Number(data.expected_book_count))))
          : null
        : existing && existing.expected_book_count != null
        ? Number(existing.expected_book_count)
        : null;
      const hasExpectedCountedAt = Object.prototype.hasOwnProperty.call(data, "expected_book_counted_at");
      const expectedBookCountedAt = hasExpectedCountedAt
        ? data.expected_book_counted_at
          ? String(data.expected_book_counted_at)
          : null
        : hasExpectedCount && expectedBookCount == null
        ? null
        : existing?.expected_book_counted_at
        ? String(existing.expected_book_counted_at)
        : null;
      const hasOvCab = Object.prototype.hasOwnProperty.call(data, "overflow_cabinet_sync_id");
      const overflowCabSyncId = hasOvCab
        ? data.overflow_cabinet_sync_id
          ? String(data.overflow_cabinet_sync_id).trim() || null
          : null
        : existing?.overflow_cabinet_sync_id
        ? String(existing.overflow_cabinet_sync_id)
        : null;
      const hasOvSide = Object.prototype.hasOwnProperty.call(data, "overflow_side");
      const overflowSide = hasOvSide
        ? parseOverflowSide(data.overflow_side)
        : hasOvCab && !overflowCabSyncId
        ? null
        : existing?.overflow_side
        ? parseOverflowSide(existing.overflow_side)
        : null;
      const hasOvWidth = Object.prototype.hasOwnProperty.call(data, "overflow_width_cm");
      const overflowWidthCm = hasOvWidth
        ? data.overflow_width_cm != null && data.overflow_width_cm !== "" && Number.isFinite(Number(data.overflow_width_cm))
          ? Number(data.overflow_width_cm)
          : null
        : hasOvCab && !overflowCabSyncId
        ? null
        : existing?.overflow_width_cm != null
        ? Number(existing.overflow_width_cm)
        : null;
      const hasOvOffset = Object.prototype.hasOwnProperty.call(data, "overflow_offset_cm");
      const overflowOffsetCm = hasOvOffset
        ? data.overflow_offset_cm != null && data.overflow_offset_cm !== "" && Number.isFinite(Number(data.overflow_offset_cm))
          ? Number(data.overflow_offset_cm)
          : null
        : hasOvCab && !overflowCabSyncId
        ? null
        : existing?.overflow_offset_cm != null
        ? Number(existing.overflow_offset_cm)
        : null;
      const hasOvLabel = Object.prototype.hasOwnProperty.call(data, "shelf_display_label");
      const shelfDisplayLabel = hasOvLabel
        ? data.shelf_display_label != null
          ? String(data.shelf_display_label).trim().slice(0, 40) || null
          : null
        : hasOvCab && !overflowCabSyncId
        ? null
        : existing?.shelf_display_label
        ? String(existing.shelf_display_label)
        : null;
      this.db.run(
        `INSERT INTO cabinet_shelves (
          cabinet_id, shelf_number, shelf_type, width_cm, standing_cm, lying_cm, measured_at,
          expected_book_count, expected_book_counted_at,
          overflow_cabinet_sync_id, overflow_side, overflow_width_cm, overflow_offset_cm, shelf_display_label,
          sync_id, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(cabinet_id, shelf_number) DO UPDATE SET
          shelf_type = excluded.shelf_type,
          width_cm = excluded.width_cm,
          standing_cm = excluded.standing_cm,
          lying_cm = excluded.lying_cm,
          measured_at = excluded.measured_at,
          expected_book_count = excluded.expected_book_count,
          expected_book_counted_at = excluded.expected_book_counted_at,
          overflow_cabinet_sync_id = excluded.overflow_cabinet_sync_id,
          overflow_side = excluded.overflow_side,
          overflow_width_cm = excluded.overflow_width_cm,
          overflow_offset_cm = excluded.overflow_offset_cm,
          shelf_display_label = excluded.shelf_display_label,
          sync_id = excluded.sync_id,
          updated_at = excluded.updated_at,
          deleted_at = NULL`,
        cabRow.id,
        shelfNum,
        shelfType,
        widthCm,
        standingCm,
        lyingCm,
        measuredAt,
        expectedBookCount,
        expectedBookCountedAt,
        overflowCabSyncId,
        overflowSide,
        overflowWidthCm,
        overflowOffsetCm,
        shelfDisplayLabel,
        syncId,
        remoteUpdated
      );
      return true;
    }

    if (entity === "borrower") {
      const existing = this.db.get<Record<string, unknown>>("SELECT * FROM borrowers WHERE sync_id = ?", syncId);
      if (existing && String(existing.updated_at || "") >= remoteUpdated) return false;
      if (deletedAt) {
        if (existing) {
          this.db.run("UPDATE borrowers SET deleted_at = ?, updated_at = ? WHERE id = ?", deletedAt, remoteUpdated, existing.id as number);
          return true;
        }
        return false;
      }
      const fullName = String(data.full_name || "").trim();
      if (!fullName) return false;
      if (existing) {
        this.db.run(
          `UPDATE borrowers SET full_name = ?, shiur_group = ?, phone = ?, notes = ?, updated_at = ?, deleted_at = NULL WHERE id = ?`,
          fullName,
          String(data.shiur_group || ""),
          String(data.phone || ""),
          String(data.notes || ""),
          remoteUpdated,
          existing.id as number
        );
      } else {
        this.db.run(
          `INSERT INTO borrowers (full_name, shiur_group, phone, notes, created_at, sync_id, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
          fullName,
          String(data.shiur_group || ""),
          String(data.phone || ""),
          String(data.notes || ""),
          String(data.created_at || remoteUpdated),
          syncId,
          remoteUpdated
        );
      }
      return true;
    }

    if (entity === "book") {
      const existing = this.db.get<Record<string, unknown>>("SELECT * FROM books WHERE sync_id = ?", syncId);
      if (existing && String(existing.updated_at || "") >= remoteUpdated) return false;

      if (deletedAt) {
        if (existing) {
          this.db.run("UPDATE books SET deleted_at = ?, updated_at = ? WHERE sync_id = ?", deletedAt, remoteUpdated, syncId);
          removePendingProposalsForBarcodes(this.db, [String(existing.barcode || "").trim()], { skipDirty: true });
          return true;
        }
        return false;
      }

      const title = String(data.title || "").trim();
      if (!title) return false;

      const cabSyncId = data.cabinet_sync_id ? String(data.cabinet_sync_id).trim() : "";
      const cabCode = data.cabinet_code ? String(data.cabinet_code).trim() : "";
      let cabId: number | null = null;
      if (cabSyncId) {
        cabId = this.db.get<{ id: number }>("SELECT id FROM cabinets WHERE sync_id = ? AND deleted_at IS NULL", cabSyncId)?.id ?? null;
      }
      if (!cabId && cabCode) {
        cabId = this.db.get<{ id: number }>("SELECT id FROM cabinets WHERE code = ? AND deleted_at IS NULL", cabCode)?.id ?? null;
      }

      const tagsArr = parseTagsArray(data.tags);
      let targetBarcode = String(data.barcode || "").trim();
      let barcodeStatus = String(data.barcode_status || "assigned") === "pending_barcode" ? "pending_barcode" : "assigned";
      if (!targetBarcode) {
        targetBarcode = `MOB-${syncId.slice(0, 8).toUpperCase()}`;
        barcodeStatus = "pending_barcode";
      }

      // Guard against rare barcode collision across offline devices (free stale soft-deleted or untouched demo rows first)
      const collision = this.db.get<{ sync_id: string; deleted_at: string | null; title: string }>(
        "SELECT sync_id, deleted_at, title FROM books WHERE barcode = ?",
        targetBarcode
      );
      if (collision && collision.sync_id !== syncId) {
        if (collision.deleted_at) {
          this.db.run("DELETE FROM loans WHERE book_barcode = ?", targetBarcode);
          this.db.run("DELETE FROM books WHERE sync_id = ? AND deleted_at IS NOT NULL", collision.sync_id);
        } else {
          const isUntouchedDemoCollision =
            String(collision.sync_id || "").startsWith("demo-book-") ||
            (DEMO_BARCODE_SET.has(targetBarcode) && DEMO_TITLE_SET.has(String(collision.title || "").trim()));
          const colLoans =
            this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM loans WHERE book_barcode = ? AND deleted_at IS NULL", targetBarcode)?.c ?? 0;
          if (isUntouchedDemoCollision && colLoans === 0) {
            this.db.run("DELETE FROM loans WHERE book_barcode = ?", targetBarcode);
            this.db.run("DELETE FROM books WHERE sync_id = ?", collision.sync_id);
          } else {
            targetBarcode = `MOB-${syncId.slice(0, 8).toUpperCase()}`;
            barcodeStatus = "pending_barcode";
          }
        }
      }

      const rTitles = resolveBookTitles({
        title,
        titles_json: typeof data.titles_json === "string" ? data.titles_json : Array.isArray(data.titles) ? serializeTitlesJson(normalizeTitlesList(data.titles)) : undefined,
      });
      const rTitlesJson = serializeTitlesJson(rTitles, title);
      const rTitlePrimary = rTitles[0] || title;

      const rAuthors = resolveBookAuthors({
        author: String(data.author || ""),
        authors_json: typeof data.authors_json === "string" ? data.authors_json : Array.isArray(data.authors) ? serializeAuthorsJson(normalizeAuthorsList(data.authors)) : undefined,
      });
      const rAuthorsJson = serializeAuthorsJson(rAuthors);
      const rAuthorDisplay = String(data.author || "").trim() || joinAuthorsDisplay(rAuthors);

      const rCategories = resolveBookCategories({
        category: String(data.category || ""),
        categories_json: typeof data.categories_json === "string" ? data.categories_json : Array.isArray(data.categories) ? serializeCategoriesJson(normalizeCategoriesList(data.categories)) : undefined,
      });
      const rCategoriesJson = serializeCategoriesJson(rCategories);
      const rCategoryPrimary = rCategories[0] || String(data.category || "");

      const norm = buildNormalizedBookSearch([
        targetBarcode,
        rTitlePrimary,
        ...rTitles,
        String(data.set_name || ""),
        String(data.sub_series || ""),
        rAuthorDisplay,
        ...rAuthors,
        String(data.volume || ""),
        String(data.coverage_range || ""),
        String(data.publisher || ""),
        String(data.pub_year || ""),
        String(data.edition || ""),
        rCategoryPrimary,
        ...rCategories,
        tagsArr.join(" "),
        String(data.notes || ""),
      ]);

      let embBlob: Uint8Array | null | undefined = undefined;
      if (typeof data.embedding_b64 === "string" && data.embedding_b64.length > 0) {
        embBlob = Buffer.from(data.embedding_b64, "base64");
      }

      if (existing) {
        const oldBarcode = String(existing.barcode);
        const hasRemoteAiCsvCheckedAt = Object.prototype.hasOwnProperty.call(data, "ai_csv_checked_at") && data.ai_csv_checked_at !== undefined;
        const hasRemoteAiCsvStatus = Object.prototype.hasOwnProperty.call(data, "ai_csv_status") && data.ai_csv_status !== undefined;
        const hasRemoteThickSrc = Object.prototype.hasOwnProperty.call(data, "thickness_source") && data.thickness_source !== undefined;
        const nextThickSource = hasRemoteThickSrc ? String(data.thickness_source || "") : String(existing.thickness_source || "");
        const hasRemoteOrient = Object.prototype.hasOwnProperty.call(data, "placement_orientation") && data.placement_orientation !== undefined;
        const nextOrientation = hasRemoteOrient
          ? (String(data.placement_orientation || "") === "lying_top" ? "lying_top" : "standing")
          : (String(existing.placement_orientation || "") === "lying_top" ? "lying_top" : "standing");
        const nextAiCsvCheckedAt = hasRemoteAiCsvCheckedAt
          ? (data.ai_csv_checked_at ? String(data.ai_csv_checked_at) : null)
          : (existing.ai_csv_checked_at ? String(existing.ai_csv_checked_at) : null);
        const nextAiCsvStatus = hasRemoteAiCsvStatus
          ? normalizeAiCsvStatus(data.ai_csv_status, nextAiCsvCheckedAt)
          : hasRemoteAiCsvCheckedAt
          ? (data.ai_csv_checked_at ? "checked" : (String(existing.ai_csv_status || "") === "pending" ? "pending" : "unchecked"))
          : resolveBookAiCsvStatus(existing);
        if (oldBarcode !== targetBarcode) {
          this.db.exec("PRAGMA defer_foreign_keys = ON;");
          this.db.run("UPDATE loans SET book_barcode = ? WHERE book_barcode = ?", targetBarcode, oldBarcode);
        }
        const nextShelfNumRemote = data.shelf_number != null ? Number(data.shelf_number) : null;
        const remoteLocMs = parseIsoTimestampMs(data.location_updated_at);
        const nextLocationUpdatedAt =
          remoteLocMs !== null
            ? String(data.location_updated_at).trim()
            : resolveNextLocationUpdatedAt({
                prevCabinetId: existing.cabinet_id != null ? Number(existing.cabinet_id) : null,
                prevShelfNumber: existing.shelf_number != null ? Number(existing.shelf_number) : null,
                prevLocationUpdatedAt: existing.location_updated_at ? String(existing.location_updated_at) : null,
                prevCreatedAt: existing.created_at ? String(existing.created_at) : null,
                prevUpdatedAt: existing.updated_at ? String(existing.updated_at) : null,
                nextCabinetId: cabId,
                nextShelfNumber: nextShelfNumRemote,
                nowIso: remoteUpdated,
              });
        const remoteGlobalRange = normalizeGlobalNumberRange(data.set_global_number, data.set_global_end);
        this.db.run(
          `UPDATE books
           SET barcode = ?, title = ?, titles_json = ?, set_name = ?, sub_series = ?, set_global_number = ?, set_global_end = ?, author = ?, authors_json = ?, volume = ?, coverage_range = ?, publisher = ?, pub_year = ?, edition = ?, category = ?, categories_json = ?,
               tags = ?, normalized_search = ?, cabinet_id = ?, shelf_number = ?, notes = ?, status = ?, label_printed = ?,
               format_size = ?, thickness_mm = ?, thickness_source = ?, placement_orientation = ?, pages_count = ?, barcode_status = ?, ai_csv_status = ?, ai_csv_checked_at = ?, location_updated_at = ?, updated_at = ?, deleted_at = NULL
               ${embBlob !== undefined ? ", embedding = ?" : ""}
           WHERE sync_id = ?`,
          targetBarcode,
          rTitlePrimary,
          rTitlesJson,
          String(data.set_name || ""),
          String(data.sub_series || ""),
          remoteGlobalRange?.start ?? null,
          remoteGlobalRange?.end ?? null,
          rAuthorDisplay,
          rAuthorsJson,
          String(data.volume || ""),
          String(data.coverage_range || ""),
          String(data.publisher || ""),
          String(data.pub_year || ""),
          String(data.edition || ""),
          rCategoryPrimary,
          rCategoriesJson,
          JSON.stringify(tagsArr),
          norm,
          cabId,
          nextShelfNumRemote,
          String(data.notes || ""),
          String(data.status || "available"),
          Number(data.label_printed) ? 1 : 0,
          String(data.format_size || ""),
          data.thickness_mm != null ? Number(data.thickness_mm) : null,
          nextThickSource,
          nextOrientation,
          data.pages_count != null ? Number(data.pages_count) : null,
          barcodeStatus,
          nextAiCsvStatus,
          nextAiCsvCheckedAt,
          nextLocationUpdatedAt,
          remoteUpdated,
          ...(embBlob !== undefined ? [embBlob] : []),
          syncId
        );
        if (nextAiCsvStatus !== "pending") {
          removePendingProposalsForBarcodes(this.db, [oldBarcode, targetBarcode], { skipDirty: true });
        } else if (oldBarcode !== targetBarcode) {
          renamePendingProposalBarcode(this.db, oldBarcode, targetBarcode, { skipDirty: true });
        }
      } else {
        const insertLocMs = parseIsoTimestampMs(data.location_updated_at);
        const insertLocationUpdatedAt =
          insertLocMs !== null ? String(data.location_updated_at).trim() : String(data.created_at || remoteUpdated);
        const insertGlobalRange = normalizeGlobalNumberRange(data.set_global_number, data.set_global_end);
        this.db.run(
          `INSERT INTO books
           (barcode, title, titles_json, set_name, sub_series, set_global_number, set_global_end, author, authors_json, volume, coverage_range, publisher, pub_year, edition, category, categories_json, tags, normalized_search, embedding,
            cabinet_id, shelf_number, notes, status, label_printed, created_at, format_size, thickness_mm, thickness_source, placement_orientation, pages_count,
            barcode_status, ai_csv_status, ai_csv_checked_at, location_updated_at, sync_id, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          targetBarcode,
          rTitlePrimary,
          rTitlesJson,
          String(data.set_name || ""),
          String(data.sub_series || ""),
          insertGlobalRange?.start ?? null,
          insertGlobalRange?.end ?? null,
          rAuthorDisplay,
          rAuthorsJson,
          String(data.volume || ""),
          String(data.coverage_range || ""),
          String(data.publisher || ""),
          String(data.pub_year || ""),
          String(data.edition || ""),
          rCategoryPrimary,
          rCategoriesJson,
          JSON.stringify(tagsArr),
          norm,
          embBlob ?? null,
          cabId,
          data.shelf_number != null ? Number(data.shelf_number) : null,
          String(data.notes || ""),
          String(data.status || "available"),
          Number(data.label_printed) ? 1 : 0,
          String(data.created_at || remoteUpdated),
          String(data.format_size || ""),
          data.thickness_mm != null ? Number(data.thickness_mm) : null,
          String(data.thickness_source || ""),
          String(data.placement_orientation || "") === "lying_top" ? "lying_top" : "standing",
          data.pages_count != null ? Number(data.pages_count) : null,
          barcodeStatus,
          normalizeAiCsvStatus(data.ai_csv_status, data.ai_csv_checked_at),
          data.ai_csv_checked_at ? String(data.ai_csv_checked_at) : null,
          insertLocationUpdatedAt,
          syncId,
          remoteUpdated
        );
        if (normalizeAiCsvStatus(data.ai_csv_status, data.ai_csv_checked_at) !== "pending") {
          removePendingProposalsForBarcodes(this.db, [targetBarcode], { skipDirty: true });
        }
      }
      return true;
    }

    if (entity === "loan") {
      const existing = this.db.get<Record<string, unknown>>("SELECT * FROM loans WHERE sync_id = ?", syncId);
      if (existing && String(existing.updated_at || "") >= remoteUpdated) return false;
      if (deletedAt) {
        if (existing) {
          this.db.run("UPDATE loans SET deleted_at = ?, updated_at = ? WHERE id = ?", deletedAt, remoteUpdated, existing.id as number);
          return true;
        }
        return false;
      }

      const bookSyncId = data.book_sync_id ? String(data.book_sync_id).trim() : "";
      const borrowerSyncId = data.borrower_sync_id ? String(data.borrower_sync_id).trim() : "";
      const bookRow =
        (bookSyncId ? this.db.get<{ barcode: string }>("SELECT barcode FROM books WHERE sync_id = ?", bookSyncId) : undefined) ||
        (data.book_barcode ? this.db.get<{ barcode: string }>("SELECT barcode FROM books WHERE barcode = ?", String(data.book_barcode)) : undefined);
      const borrowerRow = borrowerSyncId
        ? this.db.get<{ id: number }>("SELECT id FROM borrowers WHERE sync_id = ?", borrowerSyncId)
        : undefined;

      if (!bookRow || !borrowerRow) return false;

      const returnDate = data.return_date ? String(data.return_date) : null;
      if (existing) {
        this.db.run(
          "UPDATE loans SET book_barcode = ?, borrower_id = ?, loan_date = ?, due_date = ?, return_date = ?, updated_at = ?, deleted_at = NULL WHERE id = ?",
          bookRow.barcode,
          borrowerRow.id,
          String(data.loan_date || remoteUpdated),
          String(data.due_date || remoteUpdated),
          returnDate,
          remoteUpdated,
          existing.id as number
        );
      } else {
        this.db.run(
          "INSERT INTO loans (book_barcode, borrower_id, loan_date, due_date, return_date, sync_id, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
          bookRow.barcode,
          borrowerRow.id,
          String(data.loan_date || remoteUpdated),
          String(data.due_date || remoteUpdated),
          returnDate,
          syncId,
          remoteUpdated
        );
      }
      return true;
    }

    return false;
  }

  public async runRelayTest(): Promise<{ ok: boolean; relayId: string; localQueueId: number; deletedFromCloud: boolean }> {
    if (!this.connected || !this.firestore) {
      const conn = await this.connect();
      if (!conn.ok || !this.firestore) {
        throw new Error(conn.error || "Firebase אינו מחובר");
      }
    }
    const relayId = `test-relay-${Date.now()}`;
    // Valid 1x1 JPEG base64 test payload simulating compressed mobile capture
    const sampleJpegB64 =
      "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
    const firstCab = this.db.get<{ id: number; sync_id: string; code: string }>(
      "SELECT id, sync_id, code FROM cabinets WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1"
    );

    await setDoc(doc(this.firestore, "ai_relay_queue", relayId), {
      relay_id: relayId,
      image_base64: sampleJpegB64,
      mime_type: "image/jpeg",
      default_cabinet_sync_id: firstCab?.sync_id || null,
      default_cabinet_code: firstCab?.code || null,
      default_shelf_number: 2,
      created_at: new Date().toISOString(),
      device_id: "mobile-test-sim",
    });
    this.addSparkUsage({ writes: 1 });

    // Wait up to 12 seconds for real-time listener to ingest locally & delete from Firestore
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const localRow = this.db.get<{ id: number }>(
        "SELECT id FROM ai_catalog_queue WHERE source_relay_id = ?",
        relayId
      );
      if (localRow) {
        const cloudSnap = await getDoc(doc(this.firestore, "ai_relay_queue", relayId));
        this.addSparkUsage({ reads: 1 });
        if (!cloudSnap.exists()) {
          return {
            ok: true,
            relayId,
            localQueueId: localRow.id,
            deletedFromCloud: true,
          };
        }
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    throw new Error("מסמך הניסוי עלה לענן אך לא נקלט/נמחק תוך 12 שניות");
  }

  public async cleanupDemoAndDuplicates(): Promise<{
    ok: boolean;
    deletedDemoBooks: number;
    deletedDuplicateBooks: number;
    deletedDemoBorrowers: number;
    deletedDemoCabinets: number;
    skippedWithLoans: number;
    status: FirebaseSyncStatus;
  }> {
    const allBooks = this.db.all<{
      barcode: string;
      title: string;
      author: string;
      volume: string;
      barcode_status: string;
      sync_id: string | null;
    }>("SELECT barcode, title, author, volume, barcode_status, sync_id FROM books WHERE deleted_at IS NULL");

    const assignedBySig = new Set<string>();
    for (const b of allBooks) {
      if (!String(b.barcode || "").startsWith("MOB-") && b.barcode_status !== "pending_barcode") {
        assignedBySig.add(`${String(b.title || "").trim()}|${String(b.author || "").trim()}|${String(b.volume || "").trim()}`);
      }
    }

    const demoCabSet = new Set<string>(DEMO_CABINET_CODES);
    const demoBorrowerSet = new Set<string>(DEMO_BORROWER_NAMES);
    const nowIso = new Date().toISOString();
    const cfg = this.loadConfig();

    let deletedDemoBooks = 0;
    let deletedDuplicateBooks = 0;
    let deletedDemoBorrowers = 0;
    let deletedDemoCabinets = 0;
    let skippedWithLoans = 0;

    this.db.transaction(() => {
      for (const b of allBooks) {
        const barcode = String(b.barcode || "").trim();
        const title = String(b.title || "").trim();
        const sid = String(b.sync_id || "").trim() || newSyncId();
        const isDemo =
          sid.startsWith("demo-book-") ||
          (DEMO_TITLE_SET.has(title) && (DEMO_BARCODE_SET.has(barcode) || barcode.startsWith("MOB-")));
        const sig = `${title}|${String(b.author || "").trim()}|${String(b.volume || "").trim()}`;
        const isMobDuplicate = barcode.startsWith("MOB-") && assignedBySig.has(sig);

        if (!isDemo && !isMobDuplicate) continue;

        const activeLoans =
          this.db.get<{ c: number }>(
            "SELECT COUNT(*) AS c FROM loans WHERE book_barcode = ? AND return_date IS NULL AND deleted_at IS NULL",
            barcode
          )?.c ?? 0;
        if (activeLoans > 0) {
          skippedWithLoans++;
          continue;
        }

        const loanRows = this.db.all<{ id: number; sync_id: string | null }>(
          "SELECT id, sync_id FROM loans WHERE book_barcode = ? AND deleted_at IS NULL",
          barcode
        );
        for (const lr of loanRows) {
          this.db.run("UPDATE loans SET deleted_at = ?, updated_at = ? WHERE id = ?", nowIso, nowIso, lr.id);
          if (cfg.enabled && lr.sync_id) {
            enqueueSyncOutbox(this.db, "loan", lr.sync_id, "delete", { deleted_at: nowIso });
          }
        }

        this.db.run(
          "UPDATE books SET deleted_at = ?, updated_at = ?, sync_id = COALESCE(sync_id, ?) WHERE barcode = ?",
          nowIso,
          nowIso,
          sid,
          barcode
        );
        if (cfg.enabled) {
          enqueueSyncOutbox(this.db, "book", sid, "delete", { barcode, deleted_at: nowIso });
        }
        if (isMobDuplicate && !isDemo) {
          deletedDuplicateBooks++;
        } else {
          deletedDemoBooks++;
        }
      }

      // Remove untouched demo borrowers with 0 loans
      const borrowers = this.db.all<{ id: number; full_name: string; sync_id: string | null }>(
        "SELECT id, full_name, sync_id FROM borrowers WHERE deleted_at IS NULL"
      );
      for (const br of borrowers) {
        const sid = String(br.sync_id || "").trim();
        if (!sid.startsWith("demo-borrower-") && !demoBorrowerSet.has(String(br.full_name || "").trim())) continue;
        const loanCount =
          this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM loans WHERE borrower_id = ? AND deleted_at IS NULL", br.id)?.c ?? 0;
        if (loanCount > 0) continue;
        this.db.run("UPDATE borrowers SET deleted_at = ?, updated_at = ? WHERE id = ?", nowIso, nowIso, br.id);
        if (cfg.enabled && sid) {
          enqueueSyncOutbox(this.db, "borrower", sid, "delete", { deleted_at: nowIso });
        }
        deletedDemoBorrowers++;
      }

      // Remove empty demo cabinets only if no active books remain in them
      const cabinets = this.db.all<{ id: number; code: string; sync_id: string | null }>(
        "SELECT id, code, sync_id FROM cabinets WHERE deleted_at IS NULL"
      );
      for (const cab of cabinets) {
        const sid = String(cab.sync_id || "").trim();
        if (!sid.startsWith("demo-cabinet-") && !demoCabSet.has(String(cab.code || "").trim())) continue;
        const booksInCab =
          this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE cabinet_id = ? AND deleted_at IS NULL", cab.id)?.c ?? 0;
        if (booksInCab > 0) continue;
        this.db.run("UPDATE cabinets SET deleted_at = ?, updated_at = ? WHERE id = ?", nowIso, nowIso, cab.id);
        if (cfg.enabled && sid) {
          enqueueSyncOutbox(this.db, "cabinet", sid, "delete", { deleted_at: nowIso });
        }
        deletedDemoCabinets++;
      }

      const remainingBooks =
        this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM books WHERE deleted_at IS NULL")?.c ?? 0;
      if (remainingBooks === 0) {
        setSettingVal(this.db, "next_barcode", "100001");
      } else {
        reconcileNextBarcodeFromBooks(this.db);
      }
    });

    if (cfg.enabled && this.connected) {
      try {
        await this.syncNow();
      } catch {}
    }

    return {
      ok: true,
      deletedDemoBooks,
      deletedDuplicateBooks,
      deletedDemoBorrowers,
      deletedDemoCabinets,
      skippedWithLoans,
      status: this.getStatus(),
    };
  }

  public async getAiKeysBackupStatus(): Promise<{
    connected: boolean;
    exists: boolean;
    keysCount: number;
    updatedAt: string | null;
    aiModel: string | null;
  }> {
    if (!this.connected || !this.firestore) {
      return { connected: false, exists: false, keysCount: 0, updatedAt: null, aiModel: null };
    }
    const snap = await getDoc(doc(this.firestore, "library_meta", "ai_keys_backup"));
    this.addSparkUsage({ reads: 1 });
    if (!snap.exists()) {
      return { connected: true, exists: false, keysCount: 0, updatedAt: null, aiModel: null };
    }
    const d = snap.data() || {};
    return {
      connected: true,
      exists: true,
      keysCount: Number(d.keys_count) || 0,
      updatedAt: d.updated_at ? String(d.updated_at) : null,
      aiModel: d.ai_model ? String(d.ai_model) : null,
    };
  }

  public async backupAiKeysToCloud(passcodeRaw: string): Promise<{
    ok: boolean;
    keysCount: number;
    updatedAt: string;
  }> {
    const passcode = String(passcodeRaw || "").trim();
    if (passcode.length < 4) {
      throw new Error("יש להזין סיסמת הצפנה בת 4 תווים לפחות לגיבוי המפתחות");
    }
    if (!this.connected || !this.firestore) {
      const conn = await this.connect();
      if (!conn.ok || !this.firestore) {
        throw new Error(conn.error || "Firebase אינו מחובר");
      }
    }
    const settingsMap: Record<string, string> = {};
    for (const k of AI_BACKUP_KEYS) {
      const val = getSettingVal(this.db, k, "");
      if (val !== "") settingsMap[k] = val;
    }
    const keysCount = countUniqueAiKeysFromMap(settingsMap);
    if (keysCount === 0) {
      throw new Error("לא נמצאו מפתחות Gemini מוגדרים במחשב זה לגיבוי");
    }
    const updatedAt = new Date().toISOString();
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const iterations = 100000;
    const encKey = crypto.pbkdf2Sync(passcode, salt, iterations, 32, "sha256");
    const cipher = crypto.createCipheriv("aes-256-gcm", encKey, iv);
    const plaintext = Buffer.from(JSON.stringify({ version: 1, settings: settingsMap, updatedAt }), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    await setDoc(doc(this.firestore, "library_meta", "ai_keys_backup"), {
      format: "otzar-ai-keys-v1",
      cipher: "aes-256-gcm",
      kdf: "pbkdf2-sha256",
      iterations,
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      auth_tag: authTag.toString("base64"),
      ciphertext: ciphertext.toString("base64"),
      keys_count: keysCount,
      ai_model: settingsMap.ai_model || "gemini-4-hydrogen",
      updated_at: updatedAt,
      source_device: this.deviceId,
    });
    this.addSparkUsage({ writes: 1 });
    return { ok: true, keysCount, updatedAt };
  }

  public async restoreAiKeysFromCloud(passcodeRaw: string): Promise<{
    ok: boolean;
    keysCount: number;
    aiModel: string;
    updatedAt: string | null;
  }> {
    const passcode = String(passcodeRaw || "").trim();
    if (!passcode) {
      throw new Error("יש להזין את סיסמת הפענוח לשחזור המפתחות");
    }
    if (!this.connected || !this.firestore) {
      const conn = await this.connect();
      if (!conn.ok || !this.firestore) {
        throw new Error(conn.error || "Firebase אינו מחובר");
      }
    }
    const snap = await getDoc(doc(this.firestore, "library_meta", "ai_keys_backup"));
    this.addSparkUsage({ reads: 1 });
    if (!snap.exists()) {
      throw new Error("לא נמצא גיבוי מוצפן של מפתחות Gemini בענן");
    }
    const docData = snap.data() || {};
    if (
      docData.format !== "otzar-ai-keys-v1" ||
      !docData.salt ||
      !docData.iv ||
      !docData.auth_tag ||
      !docData.ciphertext
    ) {
      throw new Error("מבנה גיבוי המפתחות בענן אינו תקין");
    }
    let parsed: { version: number; settings: Record<string, string>; updatedAt?: string };
    try {
      const salt = Buffer.from(String(docData.salt), "base64");
      const iv = Buffer.from(String(docData.iv), "base64");
      const authTag = Buffer.from(String(docData.auth_tag), "base64");
      const ciphertext = Buffer.from(String(docData.ciphertext), "base64");
      const iterations = Math.min(500000, Math.max(10000, Number(docData.iterations) || 100000));
      const decKey = crypto.pbkdf2Sync(passcode, salt, iterations, 32, "sha256");
      const decipher = crypto.createDecipheriv("aes-256-gcm", decKey, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      parsed = JSON.parse(decrypted);
      if (!parsed || typeof parsed.settings !== "object") {
        throw new Error("invalid");
      }
    } catch {
      throw new Error("סיסמת הפענוח שגויה או שגיבוי המפתחות פגום");
    }

    this.db.transaction(() => {
      for (const k of AI_BACKUP_KEYS) {
        if (Object.prototype.hasOwnProperty.call(parsed.settings, k)) {
          setSettingVal(this.db, k, String(parsed.settings[k] ?? ""));
        }
      }
    });
    const keysCount = countUniqueAiKeysFromMap(parsed.settings);
    return {
      ok: true,
      keysCount,
      aiModel: parsed.settings.ai_model || "gemini-4-hydrogen",
      updatedAt: docData.updated_at ? String(docData.updated_at) : null,
    };
  }

  public isCloudConnected(): boolean {
    return this.connected && Boolean(this.firestore);
  }

  public async syncUiStrings(): Promise<void> {
    if (!this.firestore || !this.stringsStore) return;
    const fsClient = this.firestore;
    const snap = await getDocs(query(collection(fsClient, "ui_strings"), limit(500)));
    const cloudMap: Record<string, StringOverrideRecord> = {};
    for (const d of snap.docs) {
      const data = d.data();
      if (typeof data.value === "string") {
        cloudMap[d.id] = {
          value: data.value,
          defaultValueSnapshot: typeof data.defaultValueSnapshot === "string" ? data.defaultValueSnapshot : undefined,
          updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : undefined,
          promoted_desktop: Boolean(data.promoted_desktop),
          promoted_mobile: Boolean(data.promoted_mobile),
        };
      }
    }
    const localMap = this.stringsStore.getLocalOverrides();
    for (const [key, localRec] of Object.entries(localMap)) {
      const cloudRec = cloudMap[key];
      const localTs = localRec.updatedAt || "";
      const cloudTs = cloudRec?.updatedAt || "";
      if (!cloudRec || (localTs && localTs > cloudTs)) {
        const payload = {
          key,
          value: localRec.value,
          defaultValueSnapshot: localRec.defaultValueSnapshot || "",
          updatedAt: localRec.updatedAt || new Date().toISOString(),
          promoted_desktop: false,
          promoted_mobile: false,
        };
        await setDoc(doc(fsClient, "ui_strings", key), payload);
        cloudMap[key] = payload;
      }
    }
    this.stringsStore.replaceCloudCacheOverrides(cloudMap);
  }

  public async pushUiStringOverride(key: string, record: StringOverrideRecord): Promise<{ synced: boolean; error?: string }> {
    if (!this.firestore || !this.connected) {
      return { synced: false, error: "offline" };
    }
    try {
      const payload = {
        key,
        value: record.value,
        defaultValueSnapshot: record.defaultValueSnapshot || "",
        updatedAt: record.updatedAt || new Date().toISOString(),
        promoted_desktop: false,
        promoted_mobile: false,
      };
      await setDoc(doc(this.firestore, "ui_strings", key), payload);
      this.stringsStore?.upsertCloudCacheEntry(key, payload);
      return { synced: true };
    } catch (err) {
      return { synced: false, error: formatFirebaseErrorHe(err) };
    }
  }

  public async deleteUiStringOverride(key: string): Promise<{ synced: boolean; error?: string }> {
    if (!this.firestore || !this.connected) {
      return { synced: false, error: "offline" };
    }
    try {
      await deleteDoc(doc(this.firestore, "ui_strings", key));
      this.stringsStore?.removeCloudCacheEntry(key);
      return { synced: true };
    } catch (err) {
      return { synced: false, error: formatFirebaseErrorHe(err) };
    }
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    await this.teardownClient();
  }
}