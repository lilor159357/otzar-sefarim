import React, { Suspense, lazy } from "react";
import { Bot, Cloud, RefreshCw, ShieldCheck, SlidersHorizontal, Type } from "lucide-react";
import type { StringsTranslateFn } from "../../../../shared/strings/engine.ts";
import type { BookRow, HealthData, VolumeNotationRule } from "../../types.ts";
import type { BookDisplayLayoutConfig } from "../../lib/torahUtils.ts";
import { GeneralSettingsSection } from "./GeneralSettingsSection.tsx";
import { BugReportWebhookSettings } from "./BugReportWebhookSettings.tsx";

const AiSettingsPanel = lazy(() =>
  import("../AiSettingsPanel.tsx").then((m) => ({ default: m.AiSettingsPanel }))
);
const FirebaseSyncPanel = lazy(() =>
  import("../FirebaseSyncPanel.tsx").then((m) => ({ default: m.FirebaseSyncPanel }))
);
const UpdaterPanel = lazy(() =>
  import("../UpdaterPanel.tsx").then((m) => ({ default: m.UpdaterPanel }))
);
const StringsEditorPanel = lazy(() =>
  import("../StringsEditorPanel.tsx").then((m) => ({ default: m.StringsEditorPanel }))
);
const MaintenanceSettingsSection = lazy(() =>
  import("./MaintenanceSettingsSection.tsx").then((m) => ({ default: m.MaintenanceSettingsSection }))
);

export type SettingsSubTabKey = "general" | "ai" | "cloud" | "updates" | "strings" | "backup";

interface SettingsTabProps {
  settingsTab: SettingsSubTabKey;
  setSettingsTab: (tab: SettingsSubTabKey) => void;
  updateBehindCount: number;
  setUpdateBehindCount: (count: number) => void;
  activeStringOverridesCount: number;
  settings: Record<string, any>;
  setSettings: React.Dispatch<React.SetStateAction<Record<string, any>>>;
  updateThemeSetting: (preset: string, mode: string) => Promise<void>;
  volumeNotationRules: VolumeNotationRule[];
  bookDisplayLayout: BookDisplayLayoutConfig;
  books: BookRow[];
  health: HealthData | null;
  onOpenLabelsTab: () => void;
  onRequireAdmin: () => void;
  onReloadGeneral: () => Promise<void>;
  onReloadWithSemantic: () => Promise<void>;
  t: StringsTranslateFn;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  settingsTab,
  setSettingsTab,
  updateBehindCount,
  setUpdateBehindCount,
  activeStringOverridesCount,
  settings,
  setSettings,
  updateThemeSetting,
  volumeNotationRules,
  bookDisplayLayout,
  books,
  health,
  onOpenLabelsTab,
  onRequireAdmin,
  onReloadGeneral,
  onReloadWithSemantic,
  t,
}) => {
  return (
    <div className="space-y-5 max-w-4xl">
      {/* 6 Horizontal Sub-Tabs for Display & System Settings */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)]">
        {[
          { id: "general", label: t("settings.generalTab"), icon: SlidersHorizontal },
          { id: "ai", label: t("settings.aiTab"), icon: Bot },
          { id: "cloud", label: t("settings.syncTab"), icon: Cloud },
          { id: "updates", label: t("settings.updaterTab"), icon: RefreshCw, badge: updateBehindCount > 0 ? updateBehindCount : 0 },
          { id: "strings", label: t("settings.stringsTab"), icon: Type, badge: activeStringOverridesCount || 0 },
          { id: "backup", label: t("settings.backupTab"), icon: ShieldCheck },
        ].map((tabItem) => {
          const TabIcon = tabItem.icon;
          const active = settingsTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setSettingsTab(tabItem.id as SettingsSubTabKey)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-medium cursor-pointer transition-colors whitespace-nowrap ${
                active
                  ? "bg-[var(--otzar-accent)] text-white shadow-xs"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] hover:bg-[var(--otzar-bg)]"
              }`}
            >
              <TabIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{tabItem.label}</span>
              {tabItem.badge ? (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${active ? "bg-white/25 text-white" : "bg-[var(--otzar-accent)] text-white"}`}>
                  {tabItem.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* TAB 1: GENERAL & LIBRARY */}
      {settingsTab === "general" && (
        <div className="space-y-5">
          <GeneralSettingsSection
            settings={settings}
            setSettings={setSettings}
            updateThemeSetting={updateThemeSetting}
            volumeNotationRules={volumeNotationRules}
            bookDisplayLayout={bookDisplayLayout}
            books={books}
            onOpenLabelsTab={onOpenLabelsTab}
            onReloadGeneral={onReloadGeneral}
            onReloadWithSemantic={onReloadWithSemantic}
          />
          <BugReportWebhookSettings />
        </div>
      )}

      <Suspense fallback={<div className="py-6 text-sm text-[var(--otzar-text-muted)]">טוען...</div>}>
        {/* TAB 2: AI */}
        {settingsTab === "ai" && (
          <div className="max-w-3xl">
            <AiSettingsPanel
              settings={settings}
              setSettings={setSettings}
              onReload={onReloadWithSemantic}
            />
          </div>
        )}

        {/* TAB 3: CLOUD FIREBASE */}
        {settingsTab === "cloud" && (
          <div className="max-w-3xl">
            <FirebaseSyncPanel
              onReload={onReloadWithSemantic}
            />
          </div>
        )}

        {/* TAB 4: SOFTWARE UPDATES */}
        {settingsTab === "updates" && (
          <div className="max-w-3xl">
            <UpdaterPanel onUpdateStatusChange={setUpdateBehindCount} />
          </div>
        )}

        {/* TAB 4.5: LIVE STRINGS EDITOR */}
        {settingsTab === "strings" && (
          <div className="max-w-3xl">
            <StringsEditorPanel onRequireAdmin={onRequireAdmin} />
          </div>
        )}

        {/* TAB 6: UNIFIED BACKUP, RESTORE & TRANSFER */}
        {settingsTab === "backup" && (
          <MaintenanceSettingsSection
            health={health}
            onReloadWithSemantic={onReloadWithSemantic}
          />
        )}
      </Suspense>
    </div>
  );
};
