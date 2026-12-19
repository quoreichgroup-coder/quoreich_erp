import { describe, expect, it } from "vitest";
import { percentChange, postedPayrollTrend, type TrendRun } from "@/lib/payroll-trends";

const run = (period: string, over: Partial<TrendRun> = {}): TrendRun => ({
  period, status: "posted", gross_total: 1000, net_total: 800, employer_charges_total: 200,
  employee_count: 10, payroll_currency_code: "XOF", run_kind: "regular", ...over,
});

describe("postedPayrollTrend", () => {
  it("keeps only posted cycles, oldest first, limited to the last periods", () => {
    const trend = postedPayrollTrend([
      run("2026-11"), run("2026-12", { status: "draft" }), run("2026-09"), run("2026-10", { status: "reversed" }), run("2026-08"),
    ], "XOF", 2);
    expect(trend?.map((p) => p.period)).toEqual(["2026-09", "2026-11"]);
  });

  it("adds a regularization to its period without counting its staff twice", () => {
    const trend = postedPayrollTrend([
      run("2027-01", { employee_count: 15 }),
      run("2027-01", { run_kind: "regularization", gross_total: 50, net_total: 40, employer_charges_total: 10, employee_count: 2 }),
    ], "XOF");
    expect(trend).toEqual([{ period: "2027-01", gross: 1050, net: 840, employerCost: 1260, headcount: 15 }]);
  });

  it("ignores cycles after the given month (test or advance cycles must not hide the current trend)", () => {
    const trend = postedPayrollTrend([run("2026-11"), run("2026-12"), run("2027-01"), run("6876-03")], "XOF", 6, "2026-12");
    expect(trend?.map((p) => p.period)).toEqual(["2026-11", "2026-12"]);
  });

  it("refuses to mix currencies (amounts are not comparable)", () => {
    expect(postedPayrollTrend([run("2026-11"), run("2026-12", { payroll_currency_code: "EUR" })], "XOF")).toBeNull();
    expect(postedPayrollTrend([run("2020-01", { payroll_currency_code: "EUR" }), run("2026-11"), run("2026-12")], "XOF", 2)?.length).toBe(2);
    expect(postedPayrollTrend([run("2026-11")], undefined)).toEqual([expect.objectContaining({ period: "2026-11" })]);
  });
});

describe("percentChange", () => {
  it("gives the change against the previous value, or nothing without a base", () => {
    expect(percentChange(110, 100)).toBeCloseTo(10);
    expect(percentChange(90, 100)).toBeCloseTo(-10);
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(5, null)).toBeNull();
  });
});
