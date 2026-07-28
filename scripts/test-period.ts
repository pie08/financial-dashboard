/** Dev check: period stepping and fair-comparison ranges.
 *  Usage: npx tsx scripts/test-period.ts */
import { periodOptions, resolvePeriod, type PeriodPreset } from "../lib/period";

let fail = 0;
const eq = (label: string, actual: unknown, expected: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) fail++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
};

// Anchor: Wednesday 2026-07-22. Earliest data: 2026-02-12.
const A = "2026-07-22";
const E = "2026-02-12";
const span = (preset: PeriodPreset, offset: number) => {
  const p = resolvePeriod(preset, A, E, offset);
  return [p.current.start, p.current.end];
};
const prev = (preset: PeriodPreset, offset: number) => {
  const p = resolvePeriod(preset, A, E, offset);
  return p.previous ? [p.previous.start, p.previous.end] : null;
};

console.log("=== this-week: newest partial, older weeks whole (Mon–Sun) ===");
eq("offset 0 is Mon..anchor", span("this-week", 0), ["2026-07-20", "2026-07-22"]);
eq("offset -1 is the whole prior week", span("this-week", -1), ["2026-07-13", "2026-07-19"]);
eq("offset -2 steps a further week back", span("this-week", -2), ["2026-07-06", "2026-07-12"]);
eq("partial week compares to same 3-day span", prev("this-week", 0), ["2026-07-13", "2026-07-15"]);
eq("whole week compares to whole week", prev("this-week", -1), ["2026-07-06", "2026-07-12"]);

console.log("\n=== this-month: newest to-date, older months whole ===");
eq("offset 0 is month-to-date", span("this-month", 0), ["2026-07-01", "2026-07-22"]);
eq("month-to-date compares to same day span", prev("this-month", 0), ["2026-06-01", "2026-06-22"]);
eq("offset -1 is all of June", span("this-month", -1), ["2026-06-01", "2026-06-30"]);
// 30-day June compares to a 30-day slice of 31-day May, not all of May:
// equal length is what makes the comparison fair, and the label says so.
eq("whole June compares to an equal 30-day span of May",
  prev("this-month", -1), ["2026-05-01", "2026-05-30"]);
eq("offset -5 crosses to February", span("this-month", -5), ["2026-02-01", "2026-02-28"]);
eq("Feb compares to an equal 28-day span of Jan", prev("this-month", -5), ["2026-01-01", "2026-01-28"]);

console.log("\n=== month arithmetic across the year boundary ===");
eq("Jan offset -1 lands in Dec of prior year",
  resolvePeriod("this-month", "2026-01-15", "2024-01-01", -1).current,
  { start: "2025-12-01", end: "2025-12-31", label: "Dec 2025" });
eq("Jan-to-date compares to Dec 1–15",
  resolvePeriod("this-month", "2026-01-15", "2024-01-01", 0).previous,
  { start: "2025-12-01", end: "2025-12-15", label: "Dec 1–15" });

console.log("\n=== last-month preset is this-month shifted one further back ===");
eq("last-month offset 0 == this-month offset -1", span("last-month", 0), span("this-month", -1));
eq("last-month offset -1 == this-month offset -2", span("last-month", -1), span("this-month", -2));

console.log("\n=== rolling windows step by a full window ===");
eq("4-weeks offset 0", span("4-weeks", 0), ["2026-06-25", "2026-07-22"]);
eq("4-weeks offset -1 is the 28 days before that", span("4-weeks", -1), ["2026-05-28", "2026-06-24"]);
eq("12-weeks offset 0 covers exactly 84 days", span("12-weeks", 0), ["2026-04-30", "2026-07-22"]);
eq("rolling comparison is the equal window before", prev("4-weeks", 0), ["2026-05-28", "2026-06-24"]);

console.log("\n=== this-year ===");
eq("offset 0 is year-to-date", span("this-year", 0), ["2026-01-01", "2026-07-22"]);
eq("offset -1 is all of 2025", span("this-year", -1), ["2025-01-01", "2025-12-31"]);

console.log("\n=== picker options are bounded by the data ===");
const weeks = periodOptions("this-week", A, E);
eq("weeks start at the current one", weeks[0].offset, 0);
eq("weeks stop once past the earliest transaction",
  resolvePeriod("this-week", A, E, weeks[weeks.length - 1].offset).current.end >= E, true);
eq("one more step back would fall entirely before the data",
  resolvePeriod("this-week", A, E, weeks[weeks.length - 1].offset - 1).current.end < E, true);
eq("Feb 12 – Jul 22 spans 24 weeks", weeks.length, 24);
eq("months option count", periodOptions("this-month", A, E).length, 6);
eq("all is not steppable", periodOptions("all", A, E).length, 1);
eq("labels are human", [weeks[0].label, weeks[1].label], ["Jul 20–22", "Jul 13–19"]);

console.log("\n=== every option resolves inside the data window ===");
let bad = 0;
for (const preset of ["this-week", "this-month", "last-month", "4-weeks", "12-weeks", "this-year"] as PeriodPreset[]) {
  for (const o of periodOptions(preset, A, E)) {
    const p = resolvePeriod(preset, A, E, o.offset);
    if (p.current.start > p.current.end) bad++;
    if (p.previous && p.previous.start > p.previous.end) bad++;
    if (p.current.end < E) bad++;
  }
}
eq("no inverted or out-of-window ranges", bad, 0);

console.log(fail === 0 ? "\nAll checks passed." : `\n${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
