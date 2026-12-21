import React, { useEffect } from "react";
import { Camera, X } from "lucide-react";

interface BugCaptureFloatingBarProps {
  visible: boolean;
  capturing?: boolean;
  onCaptureNow: () => void;
  onCancel: () => void;
}

export const BugCaptureFloatingBar: React.FC<BugCaptureFloatingBarProps> = ({
  visible,
  capturing = false,
  onCaptureNow,
  onCancel,
}) => {
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [visible, onCancel]);

  if (!visible) return null;

  return (
    <div
      dir="rtl"
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 top-3 z-[200] flex justify-center px-3 pointer-events-none"
    >
      <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2.5 px-4 py-2 rounded-full border border-[var(--otzar-border)] bg-[var(--otzar-surface)]/95 backdrop-blur-md shadow-2xl text-xs text-[var(--otzar-text)]">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Camera className="w-4 h-4 text-[var(--otzar-accent)] shrink-0" />
          <span>נווט למקום שברצונך לצלם</span>
        </span>
        <button
          type="button"
          disabled={capturing}
          onClick={onCaptureNow}
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--otzar-accent)] hover:bg-[var(--otzar-accent-hover)] text-white font-bold cursor-pointer disabled:opacity-60 transition-colors"
        >
          <Camera className="w-3.5 h-3.5" />
          <span>{capturing ? "מצלם..." : "צלם עכשיו"}</span>
        </button>
        <button
          type="button"
          disabled={capturing}
          onClick={onCancel}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] hover:bg-[var(--otzar-surface-alt)] text-[var(--otzar-text)] font-medium cursor-pointer disabled:opacity-60 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
          <span>ביטול</span>
        </button>
      </div>
    </div>
  );
};
