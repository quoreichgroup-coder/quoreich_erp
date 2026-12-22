import type { PayrollRun } from "@/hooks/use-hr-data";

export type TrendRun = Pick<PayrollRun, "period" | "status" | "gross_total" | "net_total" | "employer_charges_total" | "employee_count" | "payroll_currency_code" | "run_kind">;
export type TrendPoint = { period: string; gross: number; net: number; employerCost: number; headcount: number };

/**
 * Posted payroll by period, oldest first, for the last `limit` periods.
 * A regularization cycle adds its amounts to its period but not its staff (they are already paid in the regular cycle).
 * Cycles after `upTo` (YYYY-MM) are left out: a cycle posted in advance, or a test cycle dated years ahead,
 * would otherwise push the current months out of the window.
 * Returns null when the cycles do not share one currency: the amounts would not be comparable.
 */
export function postedPayrollTrend(runs: TrendRun[], currency: string | undefined, limit = 6, upTo?: string): TrendPoint[] | null {
  const eligible = runs.filter((r) => r.status === "posted" && (!upTo || r.period <= upTo));
  // Only the shown months must share a currency: an old cycle in another currency does not block the trend.
  const window = new Set([...new Set(eligible.map((r) => r.period))].sort().slice(-limit));
  const posted = eligible.filter((r) => window.has(r.period));
  const currencies = new Set(posted.map((r) => r.payroll_currency_code?.trim().toUpperCase() || "?"));
  if (currencies.size > 1 || (currency && posted.length > 0 && !currencies.has(currency.toUpperCase()))) return null;
  const byPeriod = new Map<string, TrendPoint>();
  for (const r of posted) {
    const point = byPeriod.get(r.period) ?? { period: r.period, gross: 0, net: 0, employerCost: 0, headcount: 0 };
    const gross = Number(r.gross_total ?? 0);
    point.gross += gross;
    point.net += Number(r.net_total ?? 0);
    point.employerCost += gross + Number(r.employer_charges_total ?? 0);
    if (r.run_kind !== "regularization") point.headcount = Math.max(point.headcount, Number(r.employee_count ?? 0));
    byPeriod.set(r.period, point);
  }
  return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
}

/** Change in percent against the previous value; null without a usable base. */
export function percentChange(current: number, previous: number | null | undefined): number | null {
  if (previous == null || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}
