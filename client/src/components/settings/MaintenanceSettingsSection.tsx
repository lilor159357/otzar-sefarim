import React, { Suspense, lazy, useState } from "react";
import { Database, Download, FileSpreadsheet, HardDrive, Ruler } from "lucide-react";

const ShelfCalibrationModal = lazy(() => import("../shelfAudit/ShelfCalibrationModal.tsx"));
import type { HealthData } from "../../types.ts";
const SmartCsvPatchPanel = lazy(() =>
  import("../SmartCsvPatchPanel.tsx").then((m) => ({ default: m.SmartCsvPatchPanel }))
);
const NormalizationCenterPanel = lazy(() =>
  import("../NormalizationCenterPanel.tsx").then((m) => ({ default: m.NormalizationCenterPanel }))
);
const SetupTransferPanel = lazy(() =>
  import("../SetupTransferPanel.tsx").then((m) => ({ default: m.SetupTransferPanel }))
);

interface MaintenanceSettingsSectionProps {
  health: HealthData | null;
  smartCsvFilteredBarcodes: string[] | null;
  smartCsvFocusNonce: number;
  onReloadWithSemantic: () => Promise<void>;
}

export const MaintenanceSettingsSection: React.FC<MaintenanceSettingsSectionProps> = ({
  health,
  smartCsvFilteredBarcodes,
  smartCsvFocusNonce,
  onReloadWithSemantic,
}) => {
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [calibrationOpen, setCalibrationOpen] = useState(false);

  const downloadWithAuth = async (url: string, fallbackName: string) => {
    try {
      setBackupMsg(null);
      const res = await fetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "שגיאה בהורדת הקובץ");
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
    } catch (e: any) {
      setBackupMsg(e?.message || "שגיאה בייצוא הנתונים");
    }
  };

  return (
    <div className="space-y-5 max-w-5xl">
      <Suspense fallback={<div className="py-4 text-sm text-[var(--otzar-text-muted)]">טוען...</div>}>
        <SmartCsvPatchPanel
          initialFilteredBarcodes={smartCsvFilteredBarcodes}
          focusNonce={smartCsvFocusNonce}
          onCatalogUpdated={onReloadWithSemantic}
        />
        <NormalizationCenterPanel
          onCatalogUpdated={onReloadWithSemantic}
        />
      </Suspense>
      <div className="max-w-3xl p-4 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-semibold text-sm flex items-center gap-2">
            <Ruler className="w-4 h-4 text-[var(--otzar-accent)]" />
            <span>תחנת כיול מדפים ותפוסה מתמונה</span>
          </div>
          <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
            קליטת צילומי בדיקת מדף מהמובייל, אישור מידת רוחב בפועל וכיול עובי מדויק לספרים.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCalibrationOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] cursor-pointer"
        >
          <Ruler className="w-4 h-4" />
          <span>פתח תחנת כיול מדפים</span>
        </button>
      </div>
      <div className="max-w-3xl space-y-5">
        <Suspense fallback={null}>
          <SetupTransferPanel
            section="reset"
            onReload={onReloadWithSemantic}
          />
        </Suspense>

        {/* Export & Local SQLite Backup */}
        <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] space-y-3">
          <div className="flex items-center gap-2 font-semibold text-base">
            <HardDrive className="w-4 h-4 text-[var(--otzar-accent)]" />
            <span>גיבוי וייצוא נתונים</span>
          </div>
          <div className="flex flex-wrap gap-2.5 text-sm">
            <button
              type="button"
              onClick={() => downloadWithAuth("/api/export/books.xlsx", "otzar-sefarim-catalog.xlsx")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] font-medium cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-[var(--otzar-accent)]" />
              ייצוא קטלוג ל-Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => downloadWithAuth("/api/export/books.csv", "otzar-sefarim-catalog.csv")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] font-medium cursor-pointer"
            >
              <Download className="w-4 h-4 text-[var(--otzar-accent)]" />
              ייצוא קטלוג ל-CSV (עברית)
            </button>
            <button
              type="button"
              onClick={() => downloadWithAuth("/api/backup/download", "otzar-backup.db")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface)] font-medium cursor-pointer"
            >
              <Database className="w-4 h-4 text-[var(--otzar-accent)]" />
              הורד גיבוי מסד נתונים (.db)
            </button>
            <button
              type="button"
              onClick={async () => {
                setBackupMsg(null);
                const res = await fetch("/api/backup/save-local", { method: "POST" });
                const d = await res.json().catch(() => ({}));
                if (!res.ok) {
                  setBackupMsg(d.error || "שגיאה בשמירת גיבוי מקומי");
                } else {
                  setBackupMsg("הגיבוי נשמר בהצלחה בנתיב: " + d.path);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-white bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] font-semibold cursor-pointer"
            >
              <HardDrive className="w-4 h-4" />
              שמור גיבוי מקומי בתיקיית data/backups
            </button>
          </div>
          {backupMsg && <div className="text-xs text-[var(--otzar-accent)] font-medium" dir="auto">{backupMsg}</div>}
        </div>

        <div className="p-5 rounded-xl border border-[var(--otzar-border-muted)] text-sm space-y-1.5">
          <div className="font-semibold">פרטי מסד הנתונים והסביבה המקומית</div>
          <div className="text-[var(--otzar-text-muted)]">
            סביבת הרצה:{" "}
            <span className="text-[var(--otzar-text)]">
              {health?.isElectron ? "תוכנת שולחן עבודה עצמאית (Desktop)" : "שרת מקומי בדפדפן"}
            </span>
            {health?.appVersion && (
              <>
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span className="font-mono tabular-nums text-[var(--otzar-text)]">v{health.appVersion}</span>
              </>
            )}
          </div>
          <div className="text-[var(--otzar-text-muted)]">דרייבר SQLite: <span className="font-mono text-[var(--otzar-text)]">{health?.driver}</span></div>
          {health?.dataDir && (
            <div className="text-[var(--otzar-text-muted)]">תיקיית נתונים: <span className="font-mono text-[var(--otzar-text)]" dir="ltr">{health.dataDir}</span></div>
          )}
          <div className="text-[var(--otzar-text-muted)]">נתיב קובץ מסד: <span className="font-mono text-[var(--otzar-text)]" dir="ltr">{health?.dbPath}</span></div>
          {health?.migratedFrom && (
            <div className="text-[var(--otzar-text-muted)]">
              הועתקו נתונים קיימים מ: <span className="font-mono text-[var(--otzar-text)]" dir="ltr">{health.migratedFrom}</span>
            </div>
          )}
          {health?.certSummary && health.certSummary.loadedCount > 0 && (
            <div className="text-[var(--otzar-text-muted)]">
              תעודות שורש Windows (תמיכת אתרוג/סינון):{" "}
              <span className="tabular-nums text-[var(--otzar-text)]">{health.certSummary.loadedCount} נטענו</span>
            </div>
          )}
        </div>
      </div>
      {calibrationOpen && (
        <Suspense fallback={null}>
          <ShelfCalibrationModal
            onClose={() => setCalibrationOpen(false)}
            onApplied={onReloadWithSemantic}
          />
        </Suspense>
      )}
    </div>
  );
};
