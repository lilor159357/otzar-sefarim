import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("otzarDesktop", {
  isElectron: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node,
  },
  onOpenBugReports: (callback: (payload: { reportId?: string }) => void) => {
    const listener = (_event: unknown, payload: { reportId?: string }) => {
      try {
        callback(payload || {});
      } catch {}
    };
    ipcRenderer.on("otzar:open-bug-reports", listener);
    return () => {
      ipcRenderer.removeListener("otzar:open-bug-reports", listener);
    };
  },
  captureScreenshot: async (): Promise<string | null> => {
    try {
      const res = await ipcRenderer.invoke("app:capture-screenshot");
      return res && res.ok && typeof res.dataUrl === "string" ? res.dataUrl : null;
    } catch {
      return null;
    }
  },
});
