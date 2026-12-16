import React from "react";
import { AlertTriangle } from "lucide-react";
import type { SuspiciousFieldFinding } from "../lib/torahUtils.ts";

interface SuspiciousCharsBannerProps {
  findings: SuspiciousFieldFinding[];
  className?: string;
}

export const SuspiciousCharsBanner: React.FC<SuspiciousCharsBannerProps> = ({
  findings,
  className = "",
}) => {
  if (!findings || findings.length === 0) return null;

  return (
    <div
      dir="rtl"
      className={`p-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/90 dark:bg-amber-950/35 text-amber-950 dark:text-amber-100 text-xs space-y-1.5 ${className}`}
    >
      <div className="flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
        <span>
          זוהו תווים חשודים / משפה זרה ({findings.length} {findings.length === 1 ? "שדה" : "שדות"}) — מומלץ לבדוק ידנית (לא נמחק אוטומטית)
        </span>
      </div>
      <ul className="space-y-1 pr-5 list-disc">
        {findings.map((f, idx) => (
          <li key={`${f.field}-${idx}`} className="leading-relaxed">
            <span className="font-semibold">{f.fieldLabel}:</span>{" "}
            <span className="text-amber-900/90 dark:text-amber-200/90">
              {f.chars
                .slice(0, 6)
                .map((c) => `"${c.char}" (${c.script}, ${c.codePoint}${c.count > 1 ? ` ×${c.count}` : ""})`)
                .join(", ")}
              {f.chars.length > 6 ? ` ועוד ${f.chars.length - 6}` : ""}
            </span>
            {f.snippet && (
              <span className="mr-1.5 text-[11px] text-amber-800/80 dark:text-amber-300/80">
                — {f.snippet}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};
