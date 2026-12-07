import React from "react";
import { Lock } from "lucide-react";
import { parseSideWallMode, type SideWallMode } from "../../../../shared/torah/cabinetCapacity.ts";
import type { StringsTranslateFn } from "../../../../shared/strings/engine.ts";

interface SideWallModeSelectorProps {
  leftWallMode?: SideWallMode | string | null;
  rightWallMode?: SideWallMode | string | null;
  netInternalWidthCm: number;
  disabled?: boolean;
  onChangeLeft: (mode: SideWallMode) => void;
  onChangeRight: (mode: SideWallMode) => void;
  t: StringsTranslateFn;
}

type WallModeLabelKey = "map.wallModeFull" | "map.wallModeShared" | "map.wallModeNone";

const MODES: Array<{ value: SideWallMode; labelKey: WallModeLabelKey }> = [
  { value: "full", labelKey: "map.wallModeFull" },
  { value: "shared", labelKey: "map.wallModeShared" },
  { value: "none", labelKey: "map.wallModeNone" },
];

export const SideWallModeSelector: React.FC<SideWallModeSelectorProps> = ({
  leftWallMode,
  rightWallMode,
  netInternalWidthCm,
  disabled = false,
  onChangeLeft,
  onChangeRight,
  t,
}) => {
  const left = parseSideWallMode(leftWallMode);
  const right = parseSideWallMode(rightWallMode);

  const renderGroup = (
    title: string,
    activeMode: SideWallMode,
    onSelect: (m: SideWallMode) => void,
    accentClass: string
  ) => (
    <div className="space-y-1">
      <div className="text-[11px] font-medium text-[var(--otzar-text-muted)]">{title}</div>
      <div className="grid grid-cols-3 gap-1">
        {MODES.map((m) => {
          const isActive = activeMode === m.value;
          return (
            <button
              key={m.value}
              type="button"
              disabled={disabled}
              aria-pressed={isActive}
              title={m.value === "shared" ? t("map.wallModeSharedHint") : undefined}
              onClick={() => onSelect(m.value)}
              className={`px-1.5 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                isActive
                  ? accentClass
                  : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)]"
              }`}
            >
              {t(m.labelKey)}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="pt-2.5 border-t border-[var(--otzar-border-muted)] space-y-2">
      <div className="flex items-center justify-between text-xs font-semibold text-[var(--otzar-text)]">
        <span>{t("map.sideWallsSectionTitle")}</span>
        {disabled && <Lock className="w-3 h-3 text-[var(--otzar-text-muted)]" />}
      </div>
      <div className="space-y-2">
        {renderGroup(
          t("map.leftWallLabel"),
          left,
          onChangeLeft,
          "border-cyan-500 bg-cyan-50 text-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-200 font-semibold"
        )}
        {renderGroup(
          t("map.rightWallLabel"),
          right,
          onChangeRight,
          "border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200 font-semibold"
        )}
      </div>
      <p className="text-[11px] leading-snug text-[var(--otzar-text-muted)]">
        {t("map.wallModeSharedHint")}
      </p>
      <div className="px-2.5 py-1.5 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] flex items-center justify-between text-xs">
        <span className="text-[var(--otzar-text-muted)]">{t("map.netInternalShelfWidthLabel")}</span>
        <strong className="tabular-nums text-[var(--otzar-accent)]">{netInternalWidthCm} ס״מ</strong>
      </div>
    </div>
  );
};
