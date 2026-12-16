import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { matchesSearchableSelectOption } from "../../../shared/torah/cascadingFilters.ts";
import { useStrings } from "../lib/stringsContext.tsx";

export interface SearchableSelectOption {
  value: string;
  label: string;
  count?: number;
  keywords?: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  allLabel?: string;
  allValue?: string;
  allCount?: number;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  buttonClassName?: string;
  compact?: boolean;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  id,
  value,
  onChange,
  options,
  allLabel,
  allValue = "all",
  allCount,
  placeholder,
  searchPlaceholder,
  emptyText,
  ariaLabel,
  disabled = false,
  className = "",
  buttonClassName = "",
  compact = false,
}) => {
  const { t } = useStrings();
  const autoId = useId();
  const listboxId = `${id || autoId}-listbox`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const allEntry: SearchableSelectOption | null = useMemo(() => {
    if (allLabel === undefined) return null;
    return {
      value: allValue,
      label: allLabel,
      count: allCount,
    };
  }, [allLabel, allValue, allCount]);

  const visibleOptions = useMemo(() => {
    const out: SearchableSelectOption[] = [];
    if (allEntry && matchesSearchableSelectOption(allEntry.label, query)) {
      out.push(allEntry);
    }
    for (const opt of options) {
      if (matchesSearchableSelectOption(opt.label, query, opt.keywords)) {
        out.push(opt);
      }
    }
    return out;
  }, [allEntry, options, query]);

  const updateMenuPosition = useCallback(() => {
    const el = triggerRef.current || rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 8;
    const maxW = Math.min(340, vw - pad * 2);
    const minW = Math.min(Math.max(rect.width, 180), maxW);
    const upwards = rect.bottom + 280 > vh && rect.top > 240;
    const rawRight = Math.max(pad, vw - rect.right);
    const clampedRight = Math.min(rawRight, Math.max(pad, vw - minW - pad));
    const availableHeight = upwards ? rect.top - pad - 4 : vh - rect.bottom - pad - 4;
    const style: React.CSSProperties = {
      position: "fixed",
      right: clampedRight,
      minWidth: minW,
      maxWidth: maxW,
      maxHeight: Math.max(160, Math.min(320, availableHeight)),
      zIndex: 120,
    };
    if (upwards) {
      style.bottom = vh - rect.top + 4;
    } else {
      style.top = rect.bottom + 4;
    }
    setMenuStyle(style);
  }, []);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    updateMenuPosition();
    const selectedVisibleIdx = visibleOptions.findIndex((o) => o.value === value);
    setHighlightedIdx(selectedVisibleIdx >= 0 ? selectedVisibleIdx : 0);
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    const onReposition = () => updateMenuPosition();
    window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onReposition, true);
      window.removeEventListener("resize", onReposition);
    };
  }, [open, updateMenuPosition]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-idx="${highlightedIdx}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [highlightedIdx, open]);

  const selectValue = (nextVal: string) => {
    onChange(nextVal);
    setOpen(false);
    setQuery("");
    window.requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen(true);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (visibleOptions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % visibleOptions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev - 1 + visibleOptions.length) % visibleOptions.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setHighlightedIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setHighlightedIdx(visibleOptions.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = visibleOptions[highlightedIdx];
      if (target && !target.disabled) {
        selectValue(target.value);
      }
    }
  };

  const showClearButton =
    !disabled &&
    allLabel !== undefined &&
    value !== allValue &&
    value !== "";

  const displayLabel = selectedOption
    ? selectedOption.label
    : value === allValue && allLabel !== undefined
    ? allLabel
    : placeholder || allLabel || "";

  const displayCount = selectedOption?.count ?? (value === allValue ? allCount : undefined);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-label={ariaLabel}
          onClick={() => !disabled && setOpen((v) => !v)}
          onKeyDown={handleTriggerKeyDown}
          className={`w-full flex items-center justify-between gap-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-right text-[var(--otzar-text)] transition-colors hover:border-[var(--otzar-accent)]/70 focus:outline-none focus:border-[var(--otzar-accent)] disabled:opacity-50 cursor-pointer ${
            compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-1.5 text-xs"
          } ${showClearButton ? "pl-12" : "pl-7"} ${buttonClassName}`}
        >
          <span className="truncate flex-1">
            {displayLabel}
            {displayCount != null ? (
              <span className="text-[var(--otzar-text-muted)] tabular-nums mr-1">
                ({displayCount})
              </span>
            ) : null}
          </span>
        </button>

        {showClearButton && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange(allValue);
            }}
            aria-label={t("search.comboboxClearAria")}
            title={t("search.comboboxClearAria")}
            className="absolute left-6 top-1/2 -translate-y-1/2 p-0.5 rounded text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] hover:bg-[var(--otzar-surface)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--otzar-text-muted)] pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 transition-transform ${
            open ? "rotate-180 text-[var(--otzar-accent)]" : ""
          }`}
        />
      </div>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            style={menuStyle}
            className="flex flex-col rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] shadow-xl overflow-hidden"
          >
          <div className="p-2 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)]">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-[var(--otzar-text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={searchPlaceholder || t("search.comboboxSearchPlaceholder")}
                className="w-full pr-8 pl-7 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs text-[var(--otzar-text)] focus:outline-none focus:border-[var(--otzar-accent)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    searchInputRef.current?.focus();
                  }}
                  aria-label={t("search.comboboxClearAria")}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div
            ref={listRef}
            id={listboxId}
            role="listbox"
            className="flex-1 min-h-0 max-h-60 overflow-y-auto py-1 text-xs"
          >
            {visibleOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-[var(--otzar-text-muted)]">
                {emptyText || t("search.comboboxEmpty")}
              </div>
            ) : (
              visibleOptions.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightedIdx;
                return (
                  <button
                    key={opt.value + "::" + idx}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    data-idx={idx}
                    onMouseEnter={() => setHighlightedIdx(idx)}
                    onClick={() => !opt.disabled && selectValue(opt.value)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-right transition-colors cursor-pointer disabled:opacity-40 ${
                      isSelected
                        ? "bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)] font-semibold"
                        : isHighlighted
                        ? "bg-[var(--otzar-surface)] text-[var(--otzar-text)]"
                        : "text-[var(--otzar-text)] hover:bg-[var(--otzar-surface-alt)]"
                    }`}
                  >
                    <span className="truncate flex-1">{opt.label}</span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      {opt.count != null && (
                        <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                          ({opt.count})
                        </span>
                      )}
                      {isSelected && <Check className="w-3.5 h-3.5 text-[var(--otzar-accent)]" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          </div>,
          document.body
        )}
    </div>
  );
};
