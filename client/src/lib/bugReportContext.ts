import {
  MAX_ERROR_BUFFER_SIZE,
  sanitizeErrorEntry,
} from "../../../shared/torah/bugReportUtils.ts";

interface BugContextState {
  activeTab: string;
  openBookBarcode: string | null;
  lastSearchQuery: string | null;
  errors: string[];
}

const state: BugContextState = {
  activeTab: "search",
  openBookBarcode: null,
  lastSearchQuery: null,
  errors: [],
};

let installed = false;

export function pushBugContextError(raw: unknown): void {
  const cleaned = sanitizeErrorEntry(raw);
  if (!cleaned) return;
  const ts = new Date().toISOString().slice(11, 19);
  state.errors.push(`[${ts}] ${cleaned}`);
  if (state.errors.length > MAX_ERROR_BUFFER_SIZE) {
    state.errors.splice(0, state.errors.length - MAX_ERROR_BUFFER_SIZE);
  }
}

export function setBugContextTab(tab: string): void {
  state.activeTab = tab || "";
}

export function setBugContextBarcode(barcode: string | null | undefined): void {
  state.openBookBarcode = barcode ? String(barcode).trim() : null;
}

export function setBugContextSearch(query: string | null | undefined): void {
  const trimmed = query ? String(query).trim() : "";
  state.lastSearchQuery = trimmed ? trimmed.slice(0, 80) : null;
}

export function getBugContextSnapshot(): {
  activeTab: string;
  openBookBarcode: string | null;
  lastSearchQuery: string | null;
  errors: string[];
} {
  return {
    activeTab: state.activeTab,
    openBookBarcode: state.openBookBarcode,
    lastSearchQuery: state.lastSearchQuery,
    errors: [...state.errors],
  };
}

export function installBugReportContextCapture(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const joined = args
        .map((a) => {
          if (a instanceof Error) return a.message || a.name;
          if (typeof a === "string") return a;
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        })
        .join(" ");
      pushBugContextError(`console.error: ${joined}`);
    } catch {}
    origError(...args);
  };

  window.addEventListener("error", (ev) => {
    try {
      const msg = ev.error instanceof Error ? ev.error.message : ev.message;
      const loc = ev.filename ? ` (${ev.filename.split("/").pop()}:${ev.lineno || 0})` : "";
      pushBugContextError(`window.onerror: ${msg}${loc}`);
    } catch {}
  });

  window.addEventListener("unhandledrejection", (ev) => {
    try {
      const reason = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || "rejection");
      pushBugContextError(`unhandledrejection: ${reason}`);
    } catch {}
  });

  // Capture failed API HTTP responses without logging request bodies or auth headers
  if (typeof window.fetch === "function") {
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === "string"
        ? input
        : input instanceof URL
        ? input.toString()
        : input?.url || "";
      const method = (init?.method || (typeof input !== "string" && !(input instanceof URL) ? input.method : "GET") || "GET").toUpperCase();
      try {
        const res = await origFetch(input, init);
        if (!res.ok && urlStr.startsWith("/api/") && !urlStr.includes("/api/bug-report")) {
          const cleanPath = urlStr.split("?")[0];
          pushBugContextError(`API ${res.status} ${method} ${cleanPath}`);
        }
        return res;
      } catch (err: any) {
        if (urlStr.startsWith("/api/") && !urlStr.includes("/api/bug-report")) {
          const cleanPath = urlStr.split("?")[0];
          pushBugContextError(`API NET_ERR ${method} ${cleanPath}: ${err?.message || "fetch failed"}`);
        }
        throw err;
      }
    };
  }
}
