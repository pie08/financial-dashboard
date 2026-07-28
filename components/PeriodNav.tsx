"use client";

export default function PeriodNav({
  options,
  offset,
  onChange,
}: {
  options: { offset: number; label: string }[];
  offset: number;
  onChange: (offset: number) => void;
}) {
  if (options.length <= 1) return null;

  const oldest = options[options.length - 1].offset;
  const canGoBack = offset > oldest;
  const canGoForward = offset < 0;
  const current = options.find((o) => o.offset === offset);

  return (
    <div className="flex items-center gap-1">
      <button
        onClick={() => onChange(offset - 1)}
        disabled={!canGoBack}
        aria-label="Previous period"
        title="Previous period"
        className="rounded-lg border border-hairline px-2.5 py-1.5 text-sm text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:text-ink-2"
      >
        ‹
      </button>

      <div className="relative">
        <select
          value={offset}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label="Choose period"
          className="w-full min-w-[9.5rem] appearance-none rounded-lg border border-hairline bg-raised px-3 py-1.5 text-center text-xs font-medium text-ink focus:outline-none"
        >
          {options.map((o) => (
            <option key={o.offset} value={o.offset}>
              {o.label}
              {o.offset === 0 ? " (current)" : ""}
            </option>
          ))}
        </select>
      </div>

      <button
        onClick={() => onChange(offset + 1)}
        disabled={!canGoForward}
        aria-label="Next period"
        title="Next period"
        className="rounded-lg border border-hairline px-2.5 py-1.5 text-sm text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:text-ink-2"
      >
        ›
      </button>

      {offset !== 0 && (
        <button
          onClick={() => onChange(0)}
          className="ml-1 rounded-lg px-2 py-1.5 text-xs text-muted hover:text-ink"
          title={`Jump back to ${options[0].label}`}
        >
          Today
        </button>
      )}

      {current === undefined && (
        <span className="ml-1 text-xs text-muted">no data in this period</span>
      )}
    </div>
  );
}
