import { describe, it, expect } from "vitest";
import {
  computePayrollLine,
  aggregatePayroll,
  canMutatePayrollRun,
  canDeletePayrollRun,
  computeProgressiveIncomeTax,
  validatePayrollRules,
  type PayrollRules,
} from "@/lib/payroll-engine";

const fixtureRules: PayrollRules = {
  // Synthetic rates only: legal country rules must come from confirmed tenant settings.
  employeeSocialRate: 0.05,
  employerSocialRate: 0.12,
  taxBands: [{ upTo: null, rate: 0.1 }],
};

describe("compute_payroll_line (TS mirror)", () => {
  it("returns zeros for null / negative base salary", () => {
    expect(computePayrollLine(0, fixtureRules)).toEqual({ gross: 0, deductions: 0, taxes: 0, net: 0, employerCharges: 0 });
    expect(computePayrollLine(-1000, fixtureRules)).toEqual({ gross: 0, deductions: 0, taxes: 0, net: 0, employerCharges: 0 });
  });

  it("applies configured employee contributions and income tax on taxable salary", () => {
    const r = computePayrollLine(500_000, fixtureRules);
    expect(r.gross).toBe(500_000);
    expect(r.deductions).toBe(25_000);
    expect(r.taxes).toBe(47_500);
    expect(r.employerCharges).toBe(60_000);
    expect(r.net).toBeCloseTo(r.gross - r.deductions - r.taxes, 2);
  });

  it("rounds to 2 decimals", () => {
    const r = computePayrollLine(123_456.789, fixtureRules);
    expect(Number.isInteger(r.gross * 100)).toBe(true);
    expect(Number.isInteger(r.net * 100)).toBe(true);
  });

  it("uses a configured country profile and progressive tax bands", () => {
    const result = computePayrollLine(1_000_000, {
      employeeSocialRate: 0.05,
      employerSocialRate: 0.12,
      employeeSocialCap: 500_000,
      employerSocialCap: 600_000,
      taxBands: [
        { upTo: 500_000, rate: 0 },
        { upTo: null, rate: 0.1 },
      ],
    });

    expect(result).toEqual({
      gross: 1_000_000,
      deductions: 25_000,
      taxes: 47_500,
      net: 927_500,
      employerCharges: 72_000,
    });
  });

  it("calculates progressive tax by marginal band and rounds once", () => {
    expect(computeProgressiveIncomeTax(1_000_000, [
      { upTo: 500_000, rate: 0.1 },
      { upTo: null, rate: 0.2 },
    ])).toBe(150_000);
  });

  it("rejects missing or unordered country tax bands", () => {
    expect(validatePayrollRules({ employeeSocialRate: 0.05, employerSocialRate: 0.1, taxBands: [] })).toBe(false);
    expect(validatePayrollRules({ employeeSocialRate: 0.05, employerSocialRate: 0.1, taxBands: [
      { upTo: 500_000, rate: 0.1 },
      { upTo: 400_000, rate: 0.2 },
      { upTo: null, rate: 0.3 },
    ] })).toBe(false);
    expect(validatePayrollRules({ employeeSocialRate: 0.05, employerSocialRate: 0.1, taxBands: [
      { upTo: 500_000, rate: 0.1 },
      { upTo: null, rate: 0.2 },
    ] })).toBe(true);
  });
});

describe("generate_payroll_lines aggregation (TS mirror)", () => {
  it("sums totals across employees", () => {
    const lines = [computePayrollLine(300_000, fixtureRules), computePayrollLine(450_000, fixtureRules), computePayrollLine(120_000, fixtureRules)];
    const agg = aggregatePayroll(lines);
    expect(agg.gross).toBeCloseTo(870_000, 2);
    expect(agg.employerCharges).toBeCloseTo(870_000 * fixtureRules.employerSocialRate, 2);
    expect(agg.net).toBeCloseTo(lines.reduce((s, l) => s + l.net, 0), 2);
  });

  it("handles empty employee list", () => {
    const agg = aggregatePayroll([]);
    expect(agg).toEqual({ gross: 0, deductions: 0, taxes: 0, net: 0, employerCharges: 0 });
  });
});

describe("guard_payroll_run_lock (TS mirror)", () => {
  it("blocks moving away from posted", () => {
    expect(canMutatePayrollRun("posted", "draft").ok).toBe(false);
    expect(canMutatePayrollRun("posted", "approved").ok).toBe(false);
  });

  it("allows transitions within open statuses", () => {
    expect(canMutatePayrollRun("draft", "approved").ok).toBe(true);
    expect(canMutatePayrollRun("approved", "posted").ok).toBe(true);
  });

  it("forbids delete on posted, allows on draft/approved", () => {
    expect(canDeletePayrollRun("posted").ok).toBe(false);
    expect(canDeletePayrollRun("draft").ok).toBe(true);
    expect(canDeletePayrollRun("approved").ok).toBe(true);
  });
});
