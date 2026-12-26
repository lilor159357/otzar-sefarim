import React, { Suspense, lazy, useEffect, useState } from "react";
import {
  Search,
  ArrowLeftRight,
  PlusSquare,
  Printer,
  Settings,
  Maximize2,
  Minimize2,
  Database,
  Lock,
  ShieldCheck,
  RefreshCw,
  Trash2,
  Bug,
  Map as MapIcon,
  Wrench,
} from "lucide-react";
import type { BookRow, CabinetRow, HealthData, ModuleKey, RoomDimensions, UnifiedShelfRow, VolumeNotationRule } from "./types.ts";
import { parseVolumeNotationRules, sanitizeBookDisplayLayoutConfig, type BookDisplayLayoutConfig } from "./lib/torahUtils.ts";
import type { SettingsSubTabKey } from "./components/settings/SettingsTab.tsx";
import { useStrings } from "./lib/stringsContext.tsx";
import { setBugContextBarcode, setBugContextSearch, setBugContextTab } from "./lib/bugReportContext.ts";
import { BugCaptureFloatingBar } from "./components/BugCaptureFloatingBar.tsx";
import {
  canNativeCaptureScreenshot,
  captureDesktopScreenshot,
  isPrivacySensitiveScreenActive,
  waitFramesForRepaint,
} from "./lib/desktopCapture.ts";
import {
  beginFloatingBarCapture,
  cancelNavigateCapture,
  finishFloatingBarCapture,
  INITIAL_BUG_CAPTURE_STATE,
  openBugModalState,
  startNavigateCapture,
  type BugCaptureModeState,
} from "../../shared/torah/screenshotCaptureUtils.ts";
import type { RecentUpdateInfo } from "./components/WhatsNewModal.tsx";
import type { LabelsInitialFilter } from "./components/LabelsModule.tsx";

const SearchModule = lazy(() =>
  import("./components/SearchModule.tsx").then((m) => ({ default: m.SearchModule }))
);
const MapAndCabinetsModule = lazy(() =>
  import("./components/map/MapAndCabinetsModule.tsx").then((m) => ({ default: m.MapAndCabinetsModule }))
);
const ToolsModule = lazy(() =>
  import("./components/tools/ToolsModule.tsx").then((m) => ({ default: m.ToolsModule }))
);
const CirculationModule = lazy(() =>
  import("./components/CirculationModule.tsx").then((m) => ({ default: m.CirculationModule }))
);
const CatalogModule = lazy(() =>
  import("./components/CatalogModule.tsx").then((m) => ({ default: m.CatalogModule }))
);
const SettingsTab = lazy(() =>
  import("./components/settings/SettingsTab.tsx").then((m) => ({ default: m.SettingsTab }))
);
const LabelsModule = lazy(() =>
  import("./components/LabelsModule.tsx").then((m) => ({ default: m.LabelsModule }))
);
const WhatsNewModal = lazy(() =>
  import("./components/WhatsNewModal.tsx").then((m) => ({ default: m.WhatsNewModal }))
);
const AdminPinModal = lazy(() =>
  import("./components/AdminPinModal.tsx").then((m) => ({ default: m.AdminPinModal }))
);
const BugReportModal = lazy(() =>
  import("./components/BugReportModal.tsx").then((m) => ({ default: m.BugReportModal }))
);
const LocationModal = lazy(() =>
  import("./components/LocationModal.tsx").then((m) => ({ default: m.LocationModal }))
);
import { installFetchAdminInterceptor, setAdminToken } from "./lib/adminSession.ts";

installFetchAdminInterceptor();

const NAV_ITEMS: Array<{ key: ModuleKey; labelKey: "nav.searchTab" | "nav.circulationTab" | "nav.catalogAiTab" | "nav.labelsTab" | "nav.toolsTab" | "nav.mapAndCabinetsTab" | "nav.settingsShortTab"; icon: React.ComponentType<{ className?: string }> }> = [
  { key: "search", labelKey: "nav.searchTab", icon: Search },
  { key: "circulation", labelKey: "nav.circulationTab", icon: ArrowLeftRight },
  { key: "catalog", labelKey: "nav.catalogAiTab", icon: PlusSquare },
  { key: "labels", labelKey: "nav.labelsTab", icon: Printer },
  { key: "tools", labelKey: "nav.toolsTab", icon: Wrench },
  { key: "map", labelKey: "nav.mapAndCabinetsTab", icon: MapIcon },
  { key: "settings", labelKey: "nav.settingsShortTab", icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ModuleKey>("search");
  const [visitedTabs, setVisitedTabs] = useState<Set<ModuleKey>>(() => new Set(["search"]));
  const [sessionResetKey, setSessionResetKey] = useState(0);
  const [catalogRefreshTick, setCatalogRefreshTick] = useState(0);
  const [quickEditBook, setQuickEditBook] = useState<{ book: BookRow; editMode: boolean } | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsSubTabKey>("general");
  const [labelsInitialFilter, setLabelsInitialFilter] = useState<LabelsInitialFilter | null>(null);
  const { overrides: activeStringOverrides, t } = useStrings();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [health, setHealth] = useState<HealthData | null>(null);
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [books, setBooks] = useState<BookRow[]>([]);
  const [cabinets, setCabinets] = useState<CabinetRow[]>([]);
  const [cabinetShelves, setCabinetShelves] = useState<UnifiedShelfRow[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [semanticMode, setSemanticMode] = useState(false);
  const [semanticNotice, setSemanticNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showPinModal, setShowPinModal] = useState(false);
  const [bugCaptureState, setBugCaptureState] = useState<BugCaptureModeState>(INITIAL_BUG_CAPTURE_STATE);
  const [pendingBugScreenshot, setPendingBugScreenshot] = useState<string | null>(null);
  const [bugScreenshotNonce, setBugScreenshotNonce] = useState(0);
  const [isCapturingBugShot, setIsCapturingBugShot] = useState(false);
  const openingBugModalRef = React.useRef(false);
  const showBugReportModal = bugCaptureState.modalOpen;
  const [bugModalInitialTab, setBugModalInitialTab] = useState<"compose" | "sent">("compose");
  const [bugModalFocusId, setBugModalFocusId] = useState<string | null>(null);
  const [bugReportToast, setBugReportToast] = useState<string | null>(null);
  const [updateBehindCount, setUpdateBehindCount] = useState(0);
  const [updateReadyToInstall, setUpdateReadyToInstall] = useState(false);
  const [updateAvailableVer, setUpdateAvailableVer] = useState<string | null>(null);
  const [installingBannerUpdate, setInstallingBannerUpdate] = useState(false);
  const [dismissUpdateBanner, setDismissUpdateBanner] = useState(false);
  const [recentUpdate, setRecentUpdate] = useState<RecentUpdateInfo | null>(null);
  const [smartCsvFilteredBarcodes, setSmartCsvFilteredBarcodes] = useState<string[] | null>(null);
  const [smartCsvFocusNonce, setSmartCsvFocusNonce] = useState(0);
  const [catalogBookRevision, setCatalogBookRevision] = useState(0);
  const loadAllReqIdRef = React.useRef(0);
  const loadAllAbortRef = React.useRef<AbortController | null>(null);
  const searchDebounceRef = React.useRef<number | null>(null);

  const roomDimensions: RoomDimensions | undefined = settings.room_dimensions;
  const volumeNotationRules: VolumeNotationRule[] = React.useMemo(() => {
    return parseVolumeNotationRules(settings.volume_notation_rules);
  }, [settings.volume_notation_rules]);
  const bookDisplayLayout: BookDisplayLayoutConfig = React.useMemo(() => {
    return sanitizeBookDisplayLayoutConfig(settings.book_display_layout);
  }, [settings.book_display_layout]);

  const applyTheme = (preset: string, mode: string) => {
    const root = document.documentElement;
    root.setAttribute("data-theme", preset);
    if (mode === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  };

  const applySemanticNoticeHeader = (sem: boolean, q: string, semHeader: string | null) => {
    if (sem && q.trim().length >= 2) {
      if (semHeader === "used") {
        setSemanticNotice("חיפוש מורחב לפי הקשר ומשמעות פעיל.");
      } else if (semHeader === "fallback:no_key") {
        setSemanticNotice("שירות החיפוש המורחב אינו מוגדר — מוצגות תוצאות החיפוש התורני המקומי.");
      } else if (semHeader === "fallback:no_vectors") {
        setSemanticNotice("טרם בוצע עדכון אינדקס חיפוש בהגדרות — מוצגות תוצאות החיפוש המקומי.");
      } else if (semHeader === "fallback:offline") {
        setSemanticNotice("אין חיבור רשת כעת — מוצגות תוצאות החיפוש המקומי.");
      } else {
        setSemanticNotice(null);
      }
    } else {
      setSemanticNotice(null);
    }
  };

  const loadBooksQueryOnly = async (q: string, sem: boolean) => {
    const reqId = ++loadAllReqIdRef.current;
    loadAllAbortRef.current?.abort();
    const controller = new AbortController();
    loadAllAbortRef.current = controller;
    try {
      setErrorMsg(null);
      const params = new URLSearchParams({ q, status: "all", category: "all" });
      if (sem && q.trim().length >= 2) {
        params.set("semantic", "1");
      }
      const bRes = await fetch("/api/books?" + params.toString(), { signal: controller.signal });
      if (!bRes.ok) throw new Error("שגיאה בטעינת נתונים מהשרת המקומי");
      const semHeader = bRes.headers.get("X-Semantic-Status");
      const bData = await bRes.json();
      if (reqId !== loadAllReqIdRef.current || controller.signal.aborted) return;
      applySemanticNoticeHeader(sem, q, semHeader);
      setBooks(bData);
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      setErrorMsg(err?.message || "כשל בחיבור למסד הנתונים המקומי");
    }
  };

  const loadAll = async (q = searchQuery, _st = statusFilter, _cat = categoryFilter, sem = semanticMode) => {
    const reqId = ++loadAllReqIdRef.current;
    loadAllAbortRef.current?.abort();
    const controller = new AbortController();
    loadAllAbortRef.current = controller;
    try {
      setErrorMsg(null);
      const params = new URLSearchParams({ q, status: "all", category: "all" });
      if (sem && q.trim().length >= 2) {
        params.set("semantic", "1");
      }
      const [hRes, sRes, bRes, cRes, csRes] = await Promise.all([
        fetch("/api/health", { signal: controller.signal }),
        fetch("/api/settings", { signal: controller.signal }),
        fetch("/api/books?" + params.toString(), { signal: controller.signal }),
        fetch("/api/cabinets", { signal: controller.signal }),
        fetch("/api/cabinet-shelves", { signal: controller.signal }),
      ]);
      if (!hRes.ok || !bRes.ok) throw new Error("שגיאה בטעינת נתונים מהשרת המקומי");
      const semHeader = bRes.headers.get("X-Semantic-Status");
      const [hData, sData, bData, cData, csData] = await Promise.all([
        hRes.json(),
        sRes.json(),
        bRes.json(),
        cRes.json(),
        csRes.ok ? csRes.json().catch(() => []) : Promise.resolve([]),
      ]);
      if (reqId !== loadAllReqIdRef.current || controller.signal.aborted) return;
      applySemanticNoticeHeader(sem, q, semHeader);
      setHealth(hData);
      setSettings(sData);
      setBooks(bData);
      setCabinets(cData);
      if (Array.isArray(csData)) {
        setCabinetShelves(csData);
      }
      setCatalogRefreshTick((tick) => tick + 1);
      applyTheme(sData.theme_preset || "otzar-orange", sData.theme_mode || "light");
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      setErrorMsg(err?.message || "כשל בחיבור למסד הנתונים המקומי");
    } finally {
      if (reqId === loadAllReqIdRef.current) {
        setLoading(false);
      }
    }
  };

  const refreshMapReload = async (codeChanged = true) => {
    if (codeChanged) {
      await loadAll(searchQuery, statusFilter, categoryFilter, semanticMode);
      return;
    }
    try {
      const [hRes, sRes, cRes, csRes] = await Promise.all([
        fetch("/api/health"),
        fetch("/api/settings"),
        fetch("/api/cabinets"),
        fetch("/api/cabinet-shelves"),
      ]);
      if (hRes.ok) {
        const nextH = await hRes.json();
        setHealth(nextH);
      }
      if (sRes.ok) {
        const nextS = await sRes.json();
        setSettings(nextS);
        applyTheme(nextS.theme_preset || "otzar-orange", nextS.theme_mode || "light");
      }
      if (cRes.ok) {
        const nextC = await cRes.json();
        setCabinets(nextC);
      }
      if (csRes.ok) {
        const nextCs = await csRes.json();
        if (Array.isArray(nextCs)) {
          setCabinetShelves(nextCs);
        }
      }
    } catch {}
  };

  const refreshCabinetShelves = async () => {
    try {
      const res = await fetch("/api/cabinet-shelves");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data)) {
        setCabinetShelves(data);
      }
    } catch {}
  };

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/admin/status");
        const data = await res.json();
        const adminActive = Boolean(data?.isAdmin);
        if (!adminActive) setAdminToken("");
        setIsAdmin(adminActive);
      } catch {
        setIsAdmin(false);
      } finally {
        await loadAll("", "all", "all");
      }
    })();
  }, []);

  const openBugReportWithAutoCapture = React.useCallback(
    async (opts?: { skipCapture?: boolean; tab?: "compose" | "sent"; focusId?: string | null }) => {
      if (opts?.tab === "sent") {
        setBugModalInitialTab("sent");
        setBugModalFocusId(opts.focusId || null);
        setBugCaptureState(openBugModalState());
        return;
      }
      if (bugCaptureState.navigating) {
        setBugCaptureState(cancelNavigateCapture);
        return;
      }
      if (openingBugModalRef.current || bugCaptureState.modalOpen) {
        return;
      }
      openingBugModalRef.current = true;
      try {
        const skipForPrivacy = isPrivacySensitiveScreenActive(showPinModal);
        if (!opts?.skipCapture && !skipForPrivacy && canNativeCaptureScreenshot()) {
          const shot = await captureDesktopScreenshot();
          if (shot) {
            setPendingBugScreenshot(shot);
            setBugScreenshotNonce((n) => n + 1);
          } else {
            setPendingBugScreenshot(null);
          }
        } else {
          setPendingBugScreenshot(null);
        }
        setBugModalInitialTab("compose");
        setBugModalFocusId(null);
        setBugCaptureState(openBugModalState());
      } finally {
        openingBugModalRef.current = false;
      }
    },
    [bugCaptureState.modalOpen, bugCaptureState.navigating, showPinModal]
  );

  const handleCaptureNowFromBar = React.useCallback(async () => {
    if (isCapturingBugShot) return;
    setIsCapturingBugShot(true);
    setBugCaptureState(beginFloatingBarCapture);
    try {
      await waitFramesForRepaint(85);
      const shot = await captureDesktopScreenshot();
      if (shot) {
        setPendingBugScreenshot(shot);
        setBugScreenshotNonce((n) => n + 1);
      }
    } finally {
      setIsCapturingBugShot(false);
      setBugCaptureState(finishFloatingBarCapture());
    }
  }, [isCapturingBugShot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === "KeyA" || e.key.toLowerCase() === "a")) {
        if (!isAdmin) {
          e.preventDefault();
          setShowPinModal(true);
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === "KeyB" || e.key.toLowerCase() === "b")) {
        e.preventDefault();
        void openBugReportWithAutoCapture();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAdmin, openBugReportWithAutoCapture]);

  useEffect(() => {
    fetch("/api/updater/recent-update", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: RecentUpdateInfo | null) => {
        if (d?.hasRecentUpdate) {
          setRecentUpdate(d);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      setUpdateBehindCount(0);
      setUpdateReadyToInstall(false);
      setUpdateAvailableVer(null);
      return;
    }
    fetch("/api/updater/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.lastCheck?.behindCount > 0) {
          setUpdateBehindCount(Number(d.lastCheck.behindCount) || 0);
        }
        setUpdateReadyToInstall(Boolean(d?.isElectron && d?.desktop?.downloaded));
        setUpdateAvailableVer(d?.desktop?.availableVersion || null);
      })
      .catch(() => {});
  }, [isAdmin]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        window.clearTimeout(searchDebounceRef.current);
      }
      loadAllAbortRef.current?.abort();
    };
  }, []);

  const refreshSettingsAndCabinetsIfChanged = async () => {
    try {
      const [sRes, cRes] = await Promise.all([fetch("/api/settings"), fetch("/api/cabinets")]);
      if (sRes.ok) {
        const nextS = await sRes.json();
        setSettings((prev) => (JSON.stringify(prev) === JSON.stringify(nextS) ? prev : nextS));
      }
      if (cRes.ok) {
        const nextC = await cRes.json();
        setCabinets((prev) => (JSON.stringify(prev) === JSON.stringify(nextC) ? prev : nextC));
      }
    } catch {}
  };

  useEffect(() => {
    const bootTimer = setTimeout(() => {
      void refreshSettingsAndCabinetsIfChanged();
    }, 4500);
    return () => clearTimeout(bootTimer);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {}
  };

  const updateThemeSetting = async (preset: string, mode: string) => {
    applyTheme(preset, mode);
    setSettings((prev) => ({ ...prev, theme_preset: preset, theme_mode: mode }));
    await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme_preset: preset, theme_mode: mode }),
    });
  };

  const visibleNavItems = isAdmin
    ? NAV_ITEMS
    : NAV_ITEMS.filter((n) => n.key === "search" || n.key === "circulation");

  const effectiveTab: ModuleKey =
    !isAdmin && activeTab !== "search" && activeTab !== "circulation"
      ? "search"
      : activeTab;

  const didMountTabRefresh = React.useRef(false);
  useEffect(() => {
    setBugContextBarcode(quickEditBook?.book?.barcode || null);
  }, [quickEditBook]);

  useEffect(() => {
    setBugContextSearch(searchQuery || null);
  }, [searchQuery]);

  useEffect(() => {
    if (!didMountTabRefresh.current) {
      didMountTabRefresh.current = true;
      return;
    }
    if (effectiveTab === "search" || effectiveTab === "map") {
      void refreshSettingsAndCabinetsIfChanged();
    }
  }, [effectiveTab]);

  // Open BugReportModal on "sent" tab when clicking a Windows real-time notification
  useEffect(() => {
    const desktop = (window as any)?.otzarDesktop;
    if (!desktop?.onOpenBugReports) return;
    return desktop.onOpenBugReports((payload: { reportId?: string }) => {
      setBugModalInitialTab("sent");
      setBugModalFocusId(payload?.reportId || null);
      setBugCaptureState(openBugModalState());
    });
  }, []);

  useEffect(() => {
    setBugContextTab(effectiveTab);
    setVisitedTabs((prev) => {
      if (prev.has(effectiveTab)) return prev;
      const next = new Set(prev);
      next.add(effectiveTab);
      return next;
    });
  }, [effectiveTab]);

  const handleOpenBookByBarcode = async (barcode: string, editMode = true) => {
    const clean = String(barcode || "").trim();
    if (!clean) return;
    const localFound = books.find((b) => b.barcode === clean);
    if (localFound) {
      setQuickEditBook({ book: localFound, editMode });
      return;
    }
    try {
      const res = await fetch(`/api/books?q=${encodeURIComponent(clean)}`);
      if (res.ok) {
        const list = (await res.json()) as BookRow[];
        const exact = Array.isArray(list) ? list.find((b) => b.barcode === clean) : undefined;
        if (exact) setQuickEditBook({ book: exact, editMode });
      }
    } catch {}
  };

  const activeNavItem = visibleNavItems.find((n) => n.key === effectiveTab);
  const activeNavLabel = activeNavItem ? t(activeNavItem.labelKey) : "";

  const handleAdminLogout = async () => {
    try {
      await fetch("/api/admin/logout", { method: "POST" });
    } catch {}
    setAdminToken("");
    setIsAdmin(false);
    setQuickEditBook(null);
    setSearchQuery("");
    setStatusFilter("all");
    setCategoryFilter("all");
    setSemanticMode(false);
    setSemanticNotice(null);
    try { localStorage.removeItem("otzar_desktop_search_sort_v1"); } catch {}
    setVisitedTabs(new Set(["search"]));
    setSessionResetKey((k) => k + 1);
    setActiveTab("search");
    await loadAll("", "all", "all", false);
  };

  return (
    <div className="h-screen overflow-hidden flex flex-col bg-[var(--otzar-bg)] text-[var(--otzar-text)]">
      {/* Top 3-zone header */}
      <header className="h-14 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-6 flex items-center justify-between gap-8 shrink-0">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <img src="/logo.png" alt="אוצר ספרים" className="w-8 h-8 rounded-lg object-contain shrink-0" />
          <span className="font-bold text-lg tracking-tight">
            {settings.library_name || t("common.appName")}
          </span>
        </div>

        <div className="text-sm font-medium text-[var(--otzar-text-muted)] whitespace-nowrap truncate">
          {activeNavLabel}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {isAdmin && (
            <>
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--otzar-surface)] text-[var(--otzar-accent)] border border-[var(--otzar-border)] whitespace-nowrap">
                <ShieldCheck className="w-3.5 h-3.5" />
                {t("nav.adminBadge")}
              </span>
              <button
                type="button"
                onClick={handleAdminLogout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] text-[var(--otzar-text)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                {t("nav.adminLogoutButton")}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void openBugReportWithAutoCapture()}
            title="דיווח על באג / תקלה"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-red-300 dark:border-red-900 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 hover:bg-red-100 transition-colors cursor-pointer shrink-0"
          >
            <Bug className="w-3.5 h-3.5" />
            <span>דווח תקלה</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {isFullscreen ? t("nav.exitFullscreen") : t("nav.enterFullscreen")}
          </button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        {/* RTL Sidebar */}
        <aside className="w-44 xl:w-48 border-l border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-2.5 xl:p-3 flex flex-col justify-between overflow-y-auto shrink-0">
          <nav className="space-y-1">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = effectiveTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? "bg-[var(--otzar-accent)] text-white"
                      : "text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)]"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t(item.labelKey)}</span>
                </button>
              );
            })}
          </nav>

          {/* Footer: DB Summary for Admin, Subtle Lock Button for Regular Users */}
          {isAdmin ? (
            <div className="border-t border-[var(--otzar-border-muted)] pt-4 space-y-2 text-xs text-[var(--otzar-text-muted)]">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium text-[var(--otzar-text)]">
                  <Database className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />
                  {t("nav.dbSummaryTitle")}
                </span>
                <span className="tabular-nums font-medium text-emerald-700 dark:text-emerald-400">{health?.ok ? t("nav.dbSummaryActive") : "..."}</span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span>{t("nav.dbSummaryBooks")}</span>
                <span className="font-semibold text-[var(--otzar-text)]">{health?.counts.books ?? 0}</span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span>{t("nav.dbSummaryCabinets")}</span>
                <span className="font-semibold text-[var(--otzar-text)]">{health?.counts.cabinets ?? 0}</span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span>{t("nav.dbSummaryBorrowed")}</span>
                <span className="font-semibold text-[var(--otzar-text)]">{health?.counts.activeLoans ?? 0}</span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span>{t("nav.dbSummaryPrintQueue")}</span>
                <span className="font-semibold text-[var(--otzar-accent)]">{health?.counts.printQueue ?? 0}</span>
              </div>
              {(health?.counts.recycleBin ?? 0) > 0 && (
                <div className="flex justify-between tabular-nums">
                  <span className="flex items-center gap-1 text-[var(--otzar-accent)] font-medium">
                    <Trash2 className="w-3 h-3" />
                    סל מחזור (30 יום)
                  </span>
                  <span className="font-bold text-[var(--otzar-accent)]">{health?.counts.recycleBin ?? 0}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="border-t border-[var(--otzar-border-muted)] pt-3">
              <button
                type="button"
                onClick={() => setShowPinModal(true)}
                title={t("nav.adminLoginTitle")}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{t("nav.adminLoginButton")}</span>
              </button>
            </div>
          )}
        </aside>

        {/* Main Workspace */}
        <main
          className={
            effectiveTab === "search"
              ? "flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden p-3 xl:p-4 gap-3"
              : "flex-1 min-w-0 overflow-y-auto p-4 xl:p-6 space-y-6"
          }
        >
          {errorMsg && (
            <div className="shrink-0 p-3.5 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm">
              {errorMsg}
            </div>
          )}

          {isAdmin && updateBehindCount > 0 && !dismissUpdateBanner && effectiveTab !== "settings" && (
            <div className="fixed bottom-4 left-4 z-40 max-w-md p-3 rounded-xl border border-[var(--otzar-accent)]/40 bg-[var(--otzar-surface)] shadow-lg flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex items-center gap-2 font-medium">
                <RefreshCw className="w-4 h-4 text-[var(--otzar-accent)] shrink-0" />
                <span>
                  {updateReadyToInstall
                    ? updateAvailableVer
                      ? t("updater.bannerReadyWithVersion", { version: updateAvailableVer })
                      : t("updater.bannerReadyNoVersion")
                    : updateAvailableVer
                    ? t("updater.bannerAvailableVersion", { version: updateAvailableVer })
                    : t("updater.bannerBehindCommits", { count: updateBehindCount })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {updateReadyToInstall ? (
                  <button
                    type="button"
                    disabled={installingBannerUpdate}
                    onClick={async () => {
                      setInstallingBannerUpdate(true);
                      try {
                        const r = await fetch("/api/updater/install-now", { method: "POST" });
                        if (!r.ok) setInstallingBannerUpdate(false);
                      } catch {
                        setInstallingBannerUpdate(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {installingBannerUpdate ? t("updater.bannerInstallingButton") : t("updater.bannerRestartInstallButton")}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("settings");
                      setSettingsTab("updates");
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {t("updater.bannerOpenUpdatesButton")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDismissUpdateBanner(true)}
                  className="px-2.5 py-1.5 rounded-lg text-xs text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-bg)] cursor-pointer whitespace-nowrap shrink-0"
                >
                  הסתר
                </button>
              </div>
            </div>
          )}

          <Suspense fallback={<div className="py-12 text-center text-sm text-[var(--otzar-text-muted)]">טוען...</div>}>
          {visitedTabs.has("search") && (
            <div
              key={`search-${sessionResetKey}`}
              className={effectiveTab === "search" ? "flex-1 min-h-0 flex flex-col" : "hidden"}
            >
              <SearchModule
                isActive={effectiveTab === "search"}
                books={books}
                cabinets={cabinets}
                cabinetShelves={cabinetShelves}
                onRefreshCabinetShelves={refreshCabinetShelves}
                entrance={settings.map_entrance}
                roomDimensions={roomDimensions}
                volumeNotationRules={volumeNotationRules}
                bookDisplayLayout={bookDisplayLayout}
                loading={loading}
                searchQuery={searchQuery}
                onSearchChange={(q) => {
                  setSearchQuery(q);
                  if (searchDebounceRef.current) {
                    window.clearTimeout(searchDebounceRef.current);
                    searchDebounceRef.current = null;
                  }
                  if (!q.trim()) {
                    void loadBooksQueryOnly("", semanticMode);
                    return;
                  }
                  searchDebounceRef.current = window.setTimeout(() => {
                    searchDebounceRef.current = null;
                    void loadBooksQueryOnly(q, semanticMode);
                  }, 210);
                }}
                statusFilter={statusFilter}
                onStatusFilterChange={(st) => {
                  setStatusFilter(st);
                }}
                categoryFilter={categoryFilter}
                onCategoryFilterChange={(cat) => {
                  setCategoryFilter(cat);
                }}
                semanticMode={semanticMode}
                onSemanticModeChange={(v) => {
                  setSemanticMode(v);
                  void loadAll(searchQuery, statusFilter, categoryFilter, v);
                }}
                semanticNotice={semanticNotice}
                isAdmin={isAdmin}
                onOpenSmartCsv={(barcodes) => {
                  setSmartCsvFilteredBarcodes(barcodes);
                  setSmartCsvFocusNonce((n) => n + 1);
                  setActiveTab("tools");
                }}
                onOpenLabelsForShelf={(cabinetCode, shelfNumber) => {
                  setLabelsInitialFilter({ cabinetCode, shelfNumber, nonce: Date.now() });
                  setActiveTab("labels");
                }}
                onReload={() => loadAll(searchQuery, statusFilter, categoryFilter, semanticMode)}
              />
            </div>
          )}

          {isAdmin && effectiveTab === "tools" && (
            <ToolsModule
              cabinets={cabinets}
              smartCsvFilteredBarcodes={smartCsvFilteredBarcodes}
              smartCsvFocusNonce={smartCsvFocusNonce}
              onOpenBookByBarcode={(bc, edit) => void handleOpenBookByBarcode(bc, Boolean(edit))}
              catalogBookRevision={catalogBookRevision}
              onCatalogUpdated={() => loadAll(searchQuery, statusFilter, categoryFilter, semanticMode)}
              onOpenLabelsForShelf={(cabinetCode, shelfNumber) => {
                setLabelsInitialFilter({ cabinetCode, shelfNumber, nonce: Date.now() });
                setActiveTab("labels");
              }}
            />
          )}

          {isAdmin && effectiveTab === "map" && (
            <MapAndCabinetsModule
              cabinets={cabinets}
              cabinetShelves={cabinetShelves}
              onRefreshCabinetShelves={refreshCabinetShelves}
              entrance={settings.map_entrance}
              roomDimensions={roomDimensions}
              thicknessDefaults={{
                default_wall_thickness_cm:
                  settings.default_wall_thickness_cm != null && String(settings.default_wall_thickness_cm).trim() !== ""
                    ? Number(settings.default_wall_thickness_cm)
                    : 2,
                default_shelf_thickness_cm:
                  settings.default_shelf_thickness_cm != null && String(settings.default_shelf_thickness_cm).trim() !== ""
                    ? Number(settings.default_shelf_thickness_cm)
                    : 2,
                default_cabinet_height_cm:
                  settings.default_cabinet_height_cm != null && String(settings.default_cabinet_height_cm).trim() !== ""
                    ? Number(settings.default_cabinet_height_cm)
                    : null,
              }}
              onReload={() => loadAll(searchQuery, statusFilter, categoryFilter)}
              onReloadMap={refreshMapReload}
            />
          )}

          {isAdmin && effectiveTab === "settings" && (
            <SettingsTab
              settingsTab={settingsTab}
              setSettingsTab={setSettingsTab}
              updateBehindCount={updateBehindCount}
              setUpdateBehindCount={setUpdateBehindCount}
              activeStringOverridesCount={Object.keys(activeStringOverrides).length}
              settings={settings}
              setSettings={setSettings}
              updateThemeSetting={updateThemeSetting}
              volumeNotationRules={volumeNotationRules}
              bookDisplayLayout={bookDisplayLayout}
              books={books}
              health={health}
              onOpenLabelsTab={() => setActiveTab("labels")}
              onRequireAdmin={() => setShowPinModal(true)}
              onReloadGeneral={() => loadAll(searchQuery, statusFilter, categoryFilter)}
              onReloadWithSemantic={() => loadAll(searchQuery, statusFilter, categoryFilter, semanticMode)}
              t={t}
            />
          )}

          {effectiveTab === "circulation" && (
            <CirculationModule
              defaultLoanDays={Number(settings.default_loan_days) || 14}
              isAdmin={isAdmin}
              onReload={() => loadAll(searchQuery, statusFilter, categoryFilter)}
            />
          )}

          {isAdmin && visitedTabs.has("catalog") && (
            <div
              key={`catalog-${sessionResetKey}`}
              className={effectiveTab === "catalog" ? undefined : "hidden"}
            >
              <CatalogModule
                isActive={effectiveTab === "catalog"}
                refreshTick={catalogRefreshTick}
                cabinets={cabinets}
                cabinetShelves={cabinetShelves}
                books={books}
                onRefreshCabinetShelves={refreshCabinetShelves}
                nextBarcode={String(settings.next_barcode || "100007")}
                barcodePrefix={String(settings.barcode_prefix || "")}
                aiModel={String(settings.ai_model || "gemini-4-hydrogen")}
                hasApiKey={Boolean(settings.ai_api_key || settings.has_api_key)}
                volumeNotationRules={volumeNotationRules}
                bookDisplayLayout={bookDisplayLayout}
                recycleBinCount={health?.counts.recycleBin ?? 0}
                onOpenBookByBarcode={(bc, edit) => void handleOpenBookByBarcode(bc, Boolean(edit))}
                onReload={() => loadAll(searchQuery, statusFilter, categoryFilter, semanticMode)}
              />
            </div>
          )}

          {isAdmin && effectiveTab === "labels" && (
            <LabelsModule
              books={books}
              cabinets={cabinets}
              settings={settings}
              initialFilter={labelsInitialFilter}
              onRefreshCabinetShelves={refreshCabinetShelves}
              onReload={() => loadAll(searchQuery, statusFilter, categoryFilter, semanticMode)}
            />
          )}
          </Suspense>
        </main>
      </div>

      {recentUpdate?.hasRecentUpdate && (
        <Suspense fallback={null}>
          <WhatsNewModal
            info={recentUpdate}
            onAcknowledge={async () => {
              try {
                await fetch("/api/updater/ack-release-notes", { method: "POST" });
              } catch {}
              setRecentUpdate(null);
            }}
          />
        </Suspense>
      )}
      {quickEditBook && (
        <Suspense fallback={null}>
          <LocationModal
            book={books.find((b) => b.barcode === quickEditBook.book.barcode) || quickEditBook.book}
            cabinets={cabinets}
            cabinetShelves={cabinetShelves}
            books={books}
            onRefreshCabinetShelves={refreshCabinetShelves}
            entrance={settings.map_entrance}
            roomDimensions={roomDimensions}
            volumeNotationRules={volumeNotationRules}
            bookDisplayLayout={bookDisplayLayout}
            isAdmin={isAdmin}
            initialEditMode={quickEditBook.editMode}
            onSelectBarcode={(bc, edit) => void handleOpenBookByBarcode(bc, Boolean(edit))}
            onBookUpdated={async () => {
              await loadAll(searchQuery, statusFilter, categoryFilter, semanticMode);
              setCatalogBookRevision((n) => n + 1);
            }}
            onClose={() => setQuickEditBook(null)}
          />
        </Suspense>
      )}
      {bugReportToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[110] rounded-xl bg-emerald-700 text-white px-4 py-2.5 text-sm font-bold shadow-lg"
        >
          {bugReportToast}
        </div>
      )}
      <BugCaptureFloatingBar
        visible={bugCaptureState.navigating && !bugCaptureState.floatingBarHidden}
        capturing={isCapturingBugShot}
        onCaptureNow={() => void handleCaptureNowFromBar()}
        onCancel={() => setBugCaptureState(cancelNavigateCapture)}
      />
      {showBugReportModal && (
        <Suspense fallback={null}>
          <BugReportModal
            isOpen={showBugReportModal}
            isHiddenForCapture={bugCaptureState.navigating}
            canNavigateCapture={canNativeCaptureScreenshot()}
            initialScreenshot={pendingBugScreenshot}
            capturedScreenshotNonce={bugScreenshotNonce}
            onRequestNavigateCapture={() => setBugCaptureState(startNavigateCapture)}
            initialTab={bugModalInitialTab}
            focusReportId={bugModalFocusId}
            onClose={() => {
              setBugCaptureState(INITIAL_BUG_CAPTURE_STATE);
              setPendingBugScreenshot(null);
              setBugModalInitialTab("compose");
              setBugModalFocusId(null);
            }}
            onSubmittedToast={(msg) => {
              setBugReportToast(msg);
              setTimeout(() => setBugReportToast(null), 3500);
            }}
            isAdmin={isAdmin}
            activeTab={effectiveTab}
            openBookBarcode={quickEditBook?.book?.barcode || null}
            lastSearchQuery={searchQuery || null}
            appVersion={
              health?.appVersion
                ? health.appVersion.startsWith("v")
                  ? health.appVersion
                  : `v${health.appVersion}`
                : ""
            }
            totalBooks={books.length}
            totalCabinets={cabinets.length}
          />
        </Suspense>
      )}
      {showPinModal && (
        <Suspense fallback={null}>
          <AdminPinModal
            onSuccess={async (token) => {
              setAdminToken(token);
              setIsAdmin(true);
              setShowPinModal(false);
              await loadAll(searchQuery, statusFilter, categoryFilter, semanticMode);
            }}
            onClose={() => setShowPinModal(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
