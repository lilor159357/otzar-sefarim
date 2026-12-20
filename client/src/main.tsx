import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { StringsProvider } from "./lib/stringsContext.tsx";
import "./index.css";
import { installBugReportContextCapture } from "./lib/bugReportContext.ts";

installBugReportContextCapture();

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[OtzarUI] Uncaught render error:", error, info.componentStack);
  }

  override render() {
    if (this.state.error) {
      return (
        <div dir="rtl" className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-900 p-6">
          <div className="max-w-lg w-full rounded-2xl border border-red-200 bg-white p-6 shadow-lg space-y-4">
            <h1 className="text-lg font-bold text-red-700">אירעה שגיאה בהצגת הממשק</h1>
            <p className="text-sm text-slate-600">
              נתוני הספרים והגיבויים שמורים בבטחה. ניתן לרענן את הממשק או לנקות העדפות תצוגה מקומיות.
            </p>
            <pre dir="ltr" className="text-xs bg-slate-100 border border-slate-200 rounded-lg p-3 overflow-auto max-h-40 text-red-800 whitespace-pre-wrap">
              {this.state.error.message || String(this.state.error)}
            </pre>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg text-sm font-semibold bg-orange-600 text-white hover:bg-orange-700 cursor-pointer"
              >
                רענן ממשק
              </button>
              <button
                type="button"
                onClick={() => {
                  try { window.localStorage.clear(); } catch {}
                  window.location.reload();
                }}
                className="px-4 py-2 rounded-lg text-sm font-medium border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                אפס הגדרות תצוגה ורענן
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <StringsProvider>
        <App />
      </StringsProvider>
    </AppErrorBoundary>
  </StrictMode>
);
