import { addDays, shortLabel, toISO, toUTC } from "./dates";
import type { SettlementShift, Transaction, ViewTransaction } from "./types";

/** Payroll posts one week after the work week it covers. */
export const PAYROLL_LOOKBACK_DAYS = 7;
/** Card processors deposit ~2 business days after the customer pays. */
export const SETTLEMENT_BUSINESS_DAYS = 2;

/**
 * Descriptor patterns, derived from the real exports. Anchored on the
 * merchant prefix rather than the trailing id, which varies per run:
 *   "HCP Payroll 514140a2441e-0000009 - PCR  911d5a3cc86f480"
 *   "Housecall Pro  - Housecall  ST-V8A2V4D9W4H4"
 *   "Seacoast Mobile STRIPE6088 - TRANSFER Z0Q4K3E2G7Z4"
 * One payroll row carries no id at all ("HCP Payroll  - PCR"), so the prefix
 * match is what catches it.
 */
const HCP_PAYROLL = /^\s*hcp\s+payroll\b/i;
const HCP_MERCHANT = /^\s*housecall\s+pro\b/i;
const STRIPE_PAYOUT = /\bstripe/i;
/**
 * An ST- token alone does not imply Housecall Pro — the same export contains
 * "Seacoast Mobile  - transfer  ST-V6L1J0A5K3N1", a plain internal transfer.
 * It is only used to confirm a row that already matched the HCP prefix.
 */
const ST_TOKEN = /\bST-[A-Z0-9]{12}\b/;

function fields(t: Transaction): string[] {
  return t.memo && t.memo !== t.description ? [t.description, t.memo] : [t.description];
}

/** HCP payroll run — an expense, whatever the bank's category column says. */
export function isPayrollRun(t: Transaction): boolean {
  return t.amount < 0 && fields(t).some((f) => HCP_PAYROLL.test(f));
}

/**
 * A processor settlement: Housecall Pro or Stripe depositing customer money.
 * Deliberately excludes checks, cash deposits, and Venmo — those have no
 * fixed settlement lag, so there is no defensible number of days to shift.
 */
export function isProcessorSettlement(t: Transaction): boolean {
  if (t.amount <= 0) return false;
  return fields(t).some(
    (f) => (HCP_MERCHANT.test(f) && ST_TOKEN.test(f)) || STRIPE_PAYOUT.test(f)
  );
}

/** Step back `days` business days, skipping Saturdays and Sundays. */
export function shiftBusinessDaysBack(iso: string, days: number): string {
  const d = toUTC(iso);
  let remaining = days;
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() - 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) remaining--;
  }
  return toISO(d);
}

/**
 * Where a transaction's economic activity actually happened, or null if the
 * posting date already reflects it.
 */
export function settlementShift(t: Transaction): SettlementShift | null {
  if (isPayrollRun(t)) {
    const to = addDays(t.date, -PAYROLL_LOOKBACK_DAYS);
    return {
      reason: "payroll",
      from: t.date,
      to,
      note: `Posted ${shortLabel(t.date)} · covers the work week of ${shortLabel(to)}`,
    };
  }
  if (isProcessorSettlement(t)) {
    const to = shiftBusinessDaysBack(t.date, SETTLEMENT_BUSINESS_DAYS);
    return {
      reason: "customer-payment",
      from: t.date,
      to,
      note: `Deposited ${shortLabel(t.date)} · customer paid ${shortLabel(to)}`,
    };
  }
  return null;
}

/**
 * Project transactions into the view layer. The stored rows are never
 * mutated: `date` carries whichever date the current view aggregates on,
 * while `postedDate` always holds the bank's posting date.
 *
 * Re-sorted by effective date because shifting reorders rows.
 */
export function applySettlement(txns: Transaction[], adjusted: boolean): ViewTransaction[] {
  const view = txns.map((t): ViewTransaction => {
    if (!adjusted) return { ...t, postedDate: t.date, shift: null };
    const shift = settlementShift(t);
    return shift
      ? { ...t, date: shift.to, postedDate: t.date, shift }
      : { ...t, postedDate: t.date, shift: null };
  });
  if (!adjusted) return view;
  return view.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function countShifted(txns: ViewTransaction[]): number {
  return txns.reduce((n, t) => n + (t.shift ? 1 : 0), 0);
}
