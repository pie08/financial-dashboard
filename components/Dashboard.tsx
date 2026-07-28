"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  balanceSeries,
  bucketedSeries,
  categoryBreakdown,
  earliestDate,
  latestDate,
  periodComparison,
} from "@/lib/analytics";
import { structuralCategory } from "@/lib/categories";
import { prettyDate } from "@/lib/format";
import { parseBankCsv } from "@/lib/parseCsv";
import {
  filterByRange,
  periodOptions,
  resolvePeriod,
  type PeriodPreset,
  PERIOD_PRESETS,
} from "@/lib/period";
import { applySettlement, countShifted } from "@/lib/settlement";
import {
  clearAll,
  loadOverrides,
  loadTransactions,
  applyStructuralRules,
  loadViewMode,
  mergeTransactions,
  saveOverrides,
  saveTransactions,
  saveViewMode,
  type ViewMode,
} from "@/lib/storage";
import type { Transaction } from "@/lib/types";
import ChartCard from "./ChartCard";
import PeriodFilter from "./PeriodFilter";
import PeriodNav from "./PeriodNav";
import PersonalPaymentsCard from "./PersonalPaymentsCard";
import SettingsMenu from "./SettingsMenu";
import StatTiles from "./StatTiles";
import TransactionsTable from "./TransactionsTable";
import BalanceChart from "./charts/BalanceChart";
import CategoryDonut from "./charts/CategoryDonut";
import TrendBarChart from "./charts/TrendBarChart";

const PERIOD_KEY = "fd.period.v1";

export default function Dashboard() {
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [preset, setPreset] = useState<PeriodPreset>("this-month");
  // Steps backwards through history: 0 = newest period, -1 = the one before.
  // Not persisted — opening the dashboard should always land on the present.
  const [offset, setOffset] = useState(0);
  const [viewMode, setViewMode] = useState<ViewMode>("real");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // localStorage is client-only, so state must hydrate in an effect to
    // match the server-rendered empty state first. Stored rows are re-run
    // through the categorizer so rule fixes (e.g. payroll no longer counting
    // as an internal transfer) reach data imported before the fix.
    const stored = loadTransactions();
    const fresh = applyStructuralRules(stored, (t) =>
      structuralCategory(t.description, t.amount, t.memo)
    );
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTxns(fresh);
    if (fresh !== stored) saveTransactions(fresh);
    const saved = window.localStorage.getItem(PERIOD_KEY);
    if (saved && PERIOD_PRESETS.some((p) => p.id === saved)) {
      setPreset(saved as PeriodPreset);
    }
    setViewMode(loadViewMode());
    setHydrated(true);
  }, []);

  const changePreset = useCallback((p: PeriodPreset) => {
    setPreset(p);
    // "3 weeks back" means nothing once the period length changes.
    setOffset(0);
    try {
      window.localStorage.setItem(PERIOD_KEY, p);
    } catch {
      // best effort
    }
  }, []);

  const changeViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    saveViewMode(mode);
  }, []);

  const importText = useCallback((csvText: string, sourceName: string) => {
    const result = parseBankCsv(csvText);
    if (result.errors.length > 0) {
      setNotice(`⚠ ${sourceName}: ${result.errors.join(" ")}`);
      return;
    }
    setTxns((prev) => {
      const { merged, addedCount, duplicateCount } = mergeTransactions(
        prev,
        result.added,
        loadOverrides()
      );
      const saved = saveTransactions(merged);
      const parts = [`${addedCount} added`];
      if (duplicateCount > 0) parts.push(`${duplicateCount} already imported`);
      if (result.skipped > 0) parts.push(`${result.skipped} rows skipped`);
      if (!saved) parts.push("could not save to this browser — data will not persist");
      setNotice(`${sourceName}: ${parts.join(", ")}.`);
      return merged;
    });
  }, []);

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      for (const file of Array.from(files)) {
        importText(await file.text(), file.name);
      }
    },
    [importText]
  );

  const loadSample = useCallback(async () => {
    const res = await fetch("/sample.csv");
    importText(await res.text(), "Sample data");
  }, [importText]);

  const handleClear = useCallback(() => {
    if (!window.confirm("Remove all imported transactions and category edits from this browser?")) return;
    clearAll();
    setTxns([]);
    setNotice(null);
  }, []);

  const handleCategoryChange = useCallback((id: string, category: string) => {
    const overrides = loadOverrides();
    overrides[id] = category;
    saveOverrides(overrides);
    setTxns((prev) => {
      const next = prev.map((t) =>
        t.id === id ? { ...t, category, categorySource: "user" as const } : t
      );
      saveTransactions(next);
      return next;
    });
  }, []);

  // Every panel except liquid funds aggregates on the view layer, so the
  // adjusted toggle reaches all of them without touching stored rows.
  const viewTxns = useMemo(
    () => applySettlement(txns, viewMode === "adjusted"),
    [txns, viewMode]
  );
  const shiftedCount = useMemo(() => countShifted(viewTxns), [viewTxns]);

  const period = useMemo(() => {
    const anchor = latestDate(viewTxns);
    if (!anchor) return null;
    return resolvePeriod(preset, anchor, earliestDate(viewTxns)!, offset);
  }, [viewTxns, preset, offset]);

  const navOptions = useMemo(() => {
    const anchor = latestDate(viewTxns);
    if (!anchor) return [];
    return periodOptions(preset, anchor, earliestDate(viewTxns)!);
  }, [viewTxns, preset]);

  const inPeriod = useMemo(
    () => (period ? filterByRange(viewTxns, period.current) : []),
    [viewTxns, period]
  );
  const comparison = useMemo(
    () => (period ? periodComparison(viewTxns, period) : null),
    [viewTxns, period]
  );
  const series = useMemo(
    () => (period ? bucketedSeries(viewTxns, period.current, period.granularity) : []),
    [viewTxns, period]
  );
  const slices = useMemo(
    () => (period ? categoryBreakdown(viewTxns, period.current) : []),
    [viewTxns, period]
  );
  // Deliberately built from raw posting dates: this is the actual cash in the
  // account, and it is anchored to the bank's own balance column. Shifting it
  // would draw a balance curve that never existed.
  const balance = useMemo(() => {
    const full = balanceSeries(txns);
    if (!period) return full;
    return {
      relative: full.relative,
      points: full.points.filter(
        (p) => p.date >= period.current.start && p.date <= period.current.end
      ),
    };
  }, [txns, period]);

  const dateRange = useMemo(() => {
    if (txns.length === 0) return null;
    return `${prettyDate(earliestDate(txns)!)} – ${prettyDate(latestDate(txns)!)}`;
  }, [txns]);

  const byLabel = period ? `by ${period.granularity} · ${period.current.label}` : "";
  const adjusted = viewMode === "adjusted";

  return (
    <div
      className="mx-auto max-w-5xl px-4 py-6 sm:px-6"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        handleFiles(e.dataTransfer.files);
      }}
    >
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold text-ink">Detailing Finance</h1>
          <p className="text-xs text-muted">
            {dateRange ? `${dateRange} · ${txns.length} transactions` : "Upload a bank CSV to get started"}
          </p>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".csv,text/csv"
          multiple
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {/* Kept together and right-aligned so the Settings panel, which anchors
            to its button's right edge, stays on screen when the header wraps. */}
        <div className="ml-auto flex items-center gap-3">
          <button
            onClick={() => fileInput.current?.click()}
            className="rounded-lg bg-ink px-3.5 py-2 text-sm font-medium text-page hover:opacity-90"
          >
            Import CSV
          </button>
          <SettingsMenu
            viewMode={viewMode}
            onViewModeChange={changeViewMode}
            shiftedCount={shiftedCount}
            onClear={handleClear}
            canClear={txns.length > 0}
          />
        </div>
      </header>

      {notice && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-hairline bg-surface px-3 py-2 text-xs text-ink-2">
          <span className="min-w-0 flex-1">{notice}</span>
          <button onClick={() => setNotice(null)} className="text-muted hover:text-ink" aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      {!hydrated ? null : txns.length === 0 ? (
        <div className="rounded-xl border border-dashed border-baseline bg-surface px-6 py-16 text-center">
          <p className="text-2xl">📄</p>
          <h2 className="mt-3 text-base font-medium text-ink">Drop your bank export here</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            CSV exports with a signed Amount column or separate Debit/Credit columns both work.
            Missing categories are auto-assigned from the description, and everything stays in
            this browser — nothing is uploaded anywhere.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              onClick={() => fileInput.current?.click()}
              className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-page hover:opacity-90"
            >
              Choose CSV file
            </button>
            <button
              onClick={loadSample}
              className="rounded-lg border border-hairline px-4 py-2 text-sm text-ink-2 hover:text-ink"
            >
              Try sample data
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <PeriodFilter value={preset} onChange={changePreset} />
            <PeriodNav options={navOptions} offset={offset} onChange={setOffset} />
            {adjusted && (
              <span
                className="rounded-full border border-baseline px-2.5 py-1 text-xs text-ink-2"
                title="Payroll shifted back 7 days; Housecall Pro and Stripe deposits back 2 business days."
              >
                ⇠ Adjusted dates
                {shiftedCount > 0 ? ` · ${shiftedCount} moved` : " · none match"}
              </span>
            )}
          </div>

          {comparison && <StatTiles comparison={comparison} />}
          {comparison && <PersonalPaymentsCard comparison={comparison} />}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard title="Revenue" subtitle={`Customer payments ${byLabel}`}>
              <TrendBarChart
                data={series}
                dataKey="revenue"
                name="Revenue"
                color="var(--series-revenue)"
              />
            </ChartCard>
            <ChartCard title="Spending" subtitle={`Money out ${byLabel} · transfers excluded`}>
              <TrendBarChart
                data={series}
                dataKey="spending"
                name="Spending"
                color="var(--series-spending)"
              />
            </ChartCard>
            <ChartCard title="Spending by category" subtitle={period?.current.label}>
              <CategoryDonut slices={slices} />
            </ChartCard>
            <ChartCard
              title="Liquid funds"
              subtitle={
                balance.relative
                  ? "Running total of imported transactions (export had no balance column)"
                  : `End-of-day account balance · ${period?.current.label}${
                      adjusted ? " · always posting dates" : ""
                    }`
              }
            >
              <BalanceChart points={balance.points} />
            </ChartCard>
          </div>

          <ChartCard
            title="Transactions"
            subtitle={`${period?.current.label} · edit a category to reclassify — changes are remembered across re-imports`}
          >
            <TransactionsTable txns={inPeriod} onCategoryChange={handleCategoryChange} />
          </ChartCard>
        </div>
      )}
    </div>
  );
}
