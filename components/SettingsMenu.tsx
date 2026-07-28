"use client";

import { useEffect, useRef, useState } from "react";
import type { ViewMode } from "@/lib/storage";

const OPTIONS: { id: ViewMode; label: string; blurb: string }[] = [
  {
    id: "real",
    label: "Real view",
    blurb: "Bank posting dates, exactly as exported.",
  },
  {
    id: "adjusted",
    label: "Adjusted view",
    blurb:
      "Shifts payroll back 7 days to the work week it covers, and Housecall Pro / Stripe deposits back 2 business days to when the customer paid.",
  },
];

export default function SettingsMenu({
  viewMode,
  onViewModeChange,
  shiftedCount,
  onClear,
  canClear,
}: {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  shiftedCount: number;
  onClear: () => void;
  canClear: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="rounded-lg border border-hairline px-3.5 py-2 text-sm text-ink-2 hover:text-ink"
      >
        Settings
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-hairline bg-surface p-3 shadow-xl"
        >
          <p className="px-1 pb-2 text-xs font-medium text-muted">Date handling</p>

          <div className="space-y-1">
            {OPTIONS.map((o) => {
              const active = o.id === viewMode;
              return (
                <button
                  key={o.id}
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => onViewModeChange(o.id)}
                  className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
                    active
                      ? "border-baseline bg-raised"
                      : "border-transparent hover:bg-raised"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className={`h-3.5 w-3.5 shrink-0 rounded-full border ${
                        active ? "border-4 border-ink" : "border-hairline"
                      }`}
                    />
                    <span className="text-sm font-medium text-ink">{o.label}</span>
                  </span>
                  <span className="mt-1 block pl-[22px] text-xs leading-relaxed text-muted">
                    {o.blurb}
                  </span>
                </button>
              );
            })}
          </div>

          {viewMode === "adjusted" && (
            <p className="mt-2 rounded-lg bg-raised px-2.5 py-2 text-xs text-ink-2">
              {shiftedCount > 0
                ? `${shiftedCount} transaction${shiftedCount === 1 ? "" : "s"} shifted. Liquid funds always uses posting dates — it tracks real cash position.`
                : "No transactions in this data match the shift rules."}
            </p>
          )}

          {canClear && (
            <>
              <div className="my-2 border-t border-hairline" />
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onClear();
                }}
                className="w-full rounded-lg px-2.5 py-2 text-left text-sm text-bad hover:bg-raised"
              >
                Clear all data
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
