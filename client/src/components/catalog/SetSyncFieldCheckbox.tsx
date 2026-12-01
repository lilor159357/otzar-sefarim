import React from "react";

interface SetSyncFieldCheckboxProps {
  visible: boolean;
  checked: boolean;
  onToggle: (checked: boolean) => void;
}

export const SetSyncFieldCheckbox: React.FC<SetSyncFieldCheckboxProps> = ({
  visible,
  checked,
  onToggle,
}) => {
  if (!visible) return null;
  return (
    <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--otzar-accent)] cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onToggle(e.target.checked)}
        className="rounded accent-[var(--otzar-accent)]"
      />
      <span>לכל הסט</span>
    </label>
  );
};

