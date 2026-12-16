import React, { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import type { BookSuspiciousCharWarning } from "../lib/torahUtils.ts";

interface LocalScanSuspiciousCharsCardProps {
  warnings: BookSuspiciousCharWarning[];
}

export const LocalScanSuspiciousCharsCard: React.FC<LocalScanSuspiciousCharsCardProps> = ({
  warnings,
}) => {
  const [expanded, setExpanded] = useState(warnings.length <= 15);
  if (!warnings || warnings.length === 0) return null;

  return (
    <div
      dir="rtl"
      className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/30 overflow-hidden text-xs"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-right hover:bg-amber-100/60 dark:hover:bg-amber-900/25 cursor-pointer"
      >
        <div className="flex items-center gap-2 font-bold text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            התראת תווים חשודים / שפה זרה: נמצאו {warnings.length}{" "}
            {warnings.length === 1 ? "ספר" : "ספרים"} (לבדיקה ידנית — אינם נמחקים אוטומטית)
          </span>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-amber-200/80 dark:border-amber-800/70 divide-y divide-amber-200/70 dark:divide-amber-800/50 max-h-72 overflow-y-auto">
          {warnings.map((w) => (
            <div key={w.barcode} className="px-3.5 py-2 space-y-0.5 text-amber-950 dark:text-amber-100">
              <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-amber-200/60 dark:bg-amber-900/60 tabular-nums">
                  #{w.barcode}
                </span>
                <span>{w.bookTitle || "ללא כותרת"}</span>
              </div>
              <div className="text-[11px] text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                {w.findings.map((f, idx) => (
                  <div key={`${w.barcode}-${f.field}-${idx}`}>
                    <span className="font-semibold">{f.fieldLabel}:</span>{" "}
                    {f.chars
                      .slice(0, 8)
                      .map((c) => `"${c.char}" (${c.script}${c.count > 1 ? ` ×${c.count}` : ""})`)
                      .join(", ")}
                    {f.chars.length > 8 ? ` ועוד ${f.chars.length - 8}` : ""}
                    {f.snippet ? ` — ${f.snippet}` : ""}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
