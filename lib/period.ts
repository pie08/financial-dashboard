import { addDays, daysBetween, daysInMonth, rangeLabel, weekStartOf } from "./dates";
import type { Transaction } from "./types";

export type PeriodPreset =
  | "this-week"
  | "this-month"
  | "last-month"
  | "4-weeks"
  | "12-weeks"
  | "this-year"
  | "all";

export const PERIOD_PRESETS: { id: PeriodPreset; label: string }[] = [
  { id: "this-week", label: "This week" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "4-weeks", label: "4 weeks" },
  { id: "12-weeks", label: "12 weeks" },
  { id: "this-year", label: "This year" },
  { id: "all", label: "All" },
];

/** Presets that step through history; "all" is a single fixed window. */
export function isSteppable(preset: PeriodPreset): boolean {
  return preset !== "all";
}

export type Granularity = "day" | "week" | "month";

export interface DateRange {
  start: string;
  end: string;
  label: string;
}

export interface Period {
  preset: PeriodPreset;
  /** 0 = the period containing the newest transaction, -1 = the one before it. */
  offset: number;
  current: DateRange;
  /** Equal-length span immediately before `current`, so comparisons are fair.
   *  A partial period compares against the same day-span of the one before. */
  previous: DateRange | null;
  granularity: Granularity;
}

const pad = (n: number) => String(n).padStart(2, "0");

function range(start: string, end: string): DateRange {
  return { start, end, label: rangeLabel(start, end) };
}

/** Shift a (year, 1-based month) pair by whole months. */
function addMonths(y: number, m: number, delta: number): [number, number] {
  const total = y * 12 + (m - 1) + delta;
  return [Math.floor(total / 12), (total % 12) + 1];
}

/**
 * A calendar month `delta` months back from the anchor's month. The month
 * containing the anchor is shown to-date; any earlier month is shown whole,
 * and its comparison is the equal-length span in the month before it.
 */
function monthPeriod(anchor: string, delta: number): Omit<Period, "preset" | "offset"> {
  const [y, m, d] = anchor.split("-").map(Number);
  const [ty, tm] = addMonths(y, m, delta);
  const start = `${ty}-${pad(tm)}-01`;
  const lastDay = delta === 0 ? d : daysInMonth(ty, tm);
  const end = `${ty}-${pad(tm)}-${pad(lastDay)}`;

  const [py, pm] = addMonths(ty, tm, -1);
  const prevDay = Math.min(lastDay, daysInMonth(py, pm));
  return {
    current: range(start, end),
    previous: range(`${py}-${pad(pm)}-01`, `${py}-${pad(pm)}-${pad(prevDay)}`),
    granularity: "day",
  };
}

/** A rolling window of `span` days ending `offset` windows back from the anchor. */
function rollingPeriod(
  anchor: string,
  span: number,
  offset: number,
  granularity: Granularity
): Omit<Period, "preset" | "offset"> {
  const end = addDays(anchor, offset * span);
  const start = addDays(end, -(span - 1));
  return {
    current: range(start, end),
    previous: range(addDays(start, -span), addDays(end, -span)),
    granularity,
  };
}

/**
 * Resolve a preset into concrete date ranges, anchored to the newest
 * transaction (so an older export still shows data). `offset` steps backwards
 * through history: 0 is the newest period, -1 the one before it.
 */
export function resolvePeriod(
  preset: PeriodPreset,
  anchor: string,
  earliest: string,
  offset = 0
): Period {
  const base = { preset, offset };

  switch (preset) {
    case "this-week": {
      const start = addDays(weekStartOf(anchor), offset * 7);
      // The newest week is partial; older weeks are shown Monday to Sunday.
      const end = offset === 0 ? anchor : addDays(start, 6);
      return {
        ...base,
        current: range(start, end),
        previous: range(addDays(start, -7), addDays(end, -7)),
        granularity: "day",
      };
    }
    case "this-month":
      return { ...base, ...monthPeriod(anchor, offset) };
    case "last-month":
      return { ...base, ...monthPeriod(anchor, offset - 1) };
    case "4-weeks":
      return { ...base, ...rollingPeriod(anchor, 28, offset, "week") };
    case "12-weeks":
      return { ...base, ...rollingPeriod(anchor, 84, offset, "week") };
    case "this-year": {
      const [y] = anchor.split("-").map(Number);
      const ty = y + offset;
      const start = `${ty}-01-01`;
      const end = offset === 0 ? anchor : `${ty}-12-31`;
      // Same day-of-year span the year before; Feb 29 falls back to Feb 28.
      let prevEnd = `${ty - 1}${end.slice(4)}`;
      if (prevEnd.endsWith("02-29")) prevEnd = `${ty - 1}-02-28`;
      return {
        ...base,
        current: range(start, end),
        previous: range(`${ty - 1}-01-01`, prevEnd),
        granularity: "month",
      };
    }
    case "all": {
      const span = daysBetween(earliest, anchor);
      return {
        ...base,
        offset: 0,
        current: range(earliest, anchor),
        previous: null,
        granularity: span > 120 ? "month" : span > 21 ? "week" : "day",
      };
    }
  }
}

/**
 * Every period of this preset that overlaps the imported data, newest first.
 * Drives the picker and bounds the step buttons.
 */
export function periodOptions(
  preset: PeriodPreset,
  anchor: string,
  earliest: string,
  limit = 260
): { offset: number; label: string }[] {
  if (!isSteppable(preset)) {
    return [{ offset: 0, label: resolvePeriod(preset, anchor, earliest).current.label }];
  }
  const out: { offset: number; label: string }[] = [];
  for (let offset = 0; offset > -limit; offset--) {
    const { current } = resolvePeriod(preset, anchor, earliest, offset);
    if (current.end < earliest) break;
    out.push({ offset, label: current.label });
  }
  return out;
}

export function inRange(t: Pick<Transaction, "date">, r: DateRange): boolean {
  return t.date >= r.start && t.date <= r.end;
}

/** Generic so callers passing view-layer rows keep their richer type. */
export function filterByRange<T extends Pick<Transaction, "date">>(
  txns: T[],
  r: DateRange
): T[] {
  return txns.filter((t) => inRange(t, r));
}
