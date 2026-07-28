/** Dev check: verify settlement adjustment against a real bank export.
 *  Usage: npx tsx scripts/test-settlement.ts <path-to-csv> [more.csv ...] */
import { readFileSync } from "node:fs";
import { periodStats } from "../lib/analytics";
import { categoryKind } from "../lib/categories";
import { parseBankCsv } from "../lib/parseCsv";
import { rangeLabel } from "../lib/dates";
import {
  applySettlement,
  isPayrollRun,
  isProcessorSettlement,
  shiftBusinessDaysBack,
} from "../lib/settlement";
import type { Transaction } from "../lib/types";

const paths = process.argv.slice(2);
if (paths.length === 0) {
  console.error("usage: npx tsx scripts/test-settlement.ts <csv> [more.csv ...]");
  process.exit(1);
}

let fail = 0;
const check = (label: string, actual: unknown, expected: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) fail++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `  got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`}`);
};

console.log("=== business-day arithmetic (2 days back, weekends skipped) ===");
// 2026-07-22 is a Wednesday.
check("Wed → Mon", shiftBusinessDaysBack("2026-07-22", 2), "2026-07-20");
check("Mon → Thu", shiftBusinessDaysBack("2026-07-20", 2), "2026-07-16");
check("Tue → Fri", shiftBusinessDaysBack("2026-07-21", 2), "2026-07-17");
check("Fri → Wed", shiftBusinessDaysBack("2026-07-24", 2), "2026-07-22");
check("Sat → Thu", shiftBusinessDaysBack("2026-07-25", 2), "2026-07-23");
check("Sun → Thu", shiftBusinessDaysBack("2026-07-26", 2), "2026-07-23");

console.log("\n=== descriptor matching ===");
const sample = (description: string, amount: number): Transaction => ({
  id: "x", date: "2026-07-22", description, amount,
  category: "Other", categorySource: "auto",
});
check("HCP payout is a settlement",
  isProcessorSettlement(sample("Housecall Pro  - Housecall  ST-V8A2V4D9W4H4", 1771.92)), true);
check("payroll id varies, prefix still matches",
  isPayrollRun(sample("HCP Payroll 514140a2441e-0000009 - PCR  911d5a3cc86f480", -1078.25)), true);
check("payroll with no id at all matches",
  isPayrollRun(sample("HCP Payroll  - PCR", -0.95)), true);
check("Stripe payout is a settlement",
  isProcessorSettlement(sample("Seacoast Mobile STRIPE6088 - TRANSFER Z0Q4K3E2G7Z4", 605)), true);
check("non-HCP ST- transfer is NOT a settlement",
  isProcessorSettlement(sample("Seacoast Mobile  - transfer  ST-V6L1J0A5K3N1", -100)), false);
check("HCP software subscription is not payroll",
  isPayrollRun(sample("Housecall Pro Housecallpro.", -72)), false);
check("HCP subscription is not a settlement",
  isProcessorSettlement(sample("Housecall Pro Housecallpro.", -72)), false);
check("check deposit is not shifted",
  isProcessorSettlement(sample("Mobile Check Deposit", 300)), false);
check("Venmo cashout is not shifted",
  isProcessorSettlement(sample("Venmo", 325)), false);

console.log("\n=== categorization ===");
check("payroll is an expense, not a transfer",
  categoryKind(parseBankCsv(
    `Date,Description,Amount,Category\n7/22/2026,HCP Payroll 514140a2441e-0000009 - PCR  911d5a3cc86f480,-1078.25,Account Transfer Out\n`
  ).added[0].category), "expense");
check("HCP payout is income",
  categoryKind(parseBankCsv(
    `Date,Description,Amount,Category\n7/22/2026,Housecall Pro  - Housecall  ST-V8A2V4D9W4H4,1771.92,Wages\n`
  ).added[0].category), "income");

// Merge every export given, deduped by id, the way the app does.
const byId = new Map<string, Transaction>();
for (const p of paths) {
  const r = parseBankCsv(readFileSync(p, "utf8"));
  if (r.errors.length) console.error(`  ! ${p}: ${r.errors.join("; ")}`);
  for (const t of r.added) if (!byId.has(t.id)) byId.set(t.id, t);
}
const txns = [...byId.values()];
console.log(`\n=== real export: ${txns.length} unique transactions from ${paths.length} file(s) ===`);

const real = applySettlement(txns, false);
const adj = applySettlement(txns, true);
const shifted = adj.filter((t) => t.shift);
console.log(`shifted: ${shifted.length}  (payroll ${shifted.filter((t) => t.shift!.reason === "payroll").length}, customer ${shifted.filter((t) => t.shift!.reason === "customer-payment").length})`);

console.log("\nfirst 12 shifts:");
for (const t of shifted.slice(0, 12)) {
  console.log(`  ${t.shift!.from} → ${t.shift!.to}  ${t.shift!.reason.padEnd(16)} $${t.amount.toFixed(2).padStart(9)}  ${t.description.slice(0, 44)}`);
}

check("\nno row keeps a stale date", shifted.every((t) => t.date === t.shift!.to), true);
check("postedDate always preserved", adj.every((t) => t.postedDate === byId.get(t.id)!.date), true);
check("stored rows never mutated", txns.every((t) => t.date === byId.get(t.id)!.date), true);
check("row count identical in both views", adj.length, real.length);
check("net total identical in both views",
  Math.round(adj.reduce((s, t) => s + t.amount, 0) * 100),
  Math.round(real.reduce((s, t) => s + t.amount, 0) * 100));

const dates = txns.map((t) => t.date).sort();
const full = { start: dates[0], end: dates[dates.length - 1], label: rangeLabel(dates[0], dates[dates.length - 1]) };
console.log("\n=== totals over the whole export (should match: shifting moves rows, not money) ===");
for (const [name, set] of [["real", real], ["adjusted", adj]] as const) {
  const s = periodStats(set, full);
  console.log(`  ${name.padEnd(9)} revenue $${s.revenue.toFixed(2).padStart(10)}  expenses $${s.expenses.toFixed(2).padStart(9)}  net $${s.net.toFixed(2).padStart(10)}  margin ${s.marginPct?.toFixed(1) ?? "—"}%`);
}

console.log("\n=== a week where the shift actually changes the answer ===");
for (const start of ["2026-07-13", "2026-07-20"]) {
  const end = new Date(Date.parse(`${start}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
  const r = { start, end, label: rangeLabel(start, end) };
  const a = periodStats(real, r);
  const b = periodStats(adj, r);
  console.log(`  ${r.label.padEnd(14)} real: rev $${a.revenue.toFixed(2).padStart(8)} exp $${a.expenses.toFixed(2).padStart(8)}   adjusted: rev $${b.revenue.toFixed(2).padStart(8)} exp $${b.expenses.toFixed(2).padStart(8)}`);
}

console.log(fail === 0 ? "\nAll checks passed." : `\n${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
