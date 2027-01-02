import { describe, expect, it } from "vitest";
import { balanceIsBalanced, balanceTotals, currentExercise, fiscalStart, groupLedger, printSignatures, reversalDate, signedBalance, type BalanceRow, type LedgerRow } from "@/lib/gl-books";

const row = (code: string, v: Partial<BalanceRow>): BalanceRow => ({
  account_id: code, code, name: code, account_type: "asset", opening_debit: 0, opening_credit: 0, period_debit: 0, period_credit: 0,
  closing_debit: 0, closing_credit: 0, ...v,
});

describe("éditions du grand livre", () => {
  it("totalise la balance à six colonnes et vérifie l'équilibre au centime", () => {
    const rows = [row("521", { opening_debit: 100, period_credit: 30.1, closing_debit: 69.9 }), row("101", { opening_credit: 100, closing_credit: 100 }),
      row("601", { period_debit: 30.1, closing_debit: 30.1 })];
    const t = balanceTotals(rows);
    expect(t.period_debit).toBeCloseTo(30.1);
    expect(balanceIsBalanced(t)).toBe(true);
    expect(balanceIsBalanced({ ...t, closing_credit: t.closing_credit + 0.01 })).toBe(false);
  });

  it("regroupe le grand livre par compte avec report, totaux et solde final", () => {
    const l = (kind: "opening" | "line", debit: number, credit: number, balance: number): LedgerRow => ({
      account_id: "a", code: "601", name: "Achats", line_kind: kind, entry_id: null, entry_date: "2041-01-01", piece_number: null,
      journal_code: null, source: null, label: null, debit, credit, balance });
    const [a] = groupLedger([l("opening", 500, 0, 500), l("line", 1000, 0, 1500), l("line", 0, 200, 1300)]);
    expect(a).toMatchObject({ opening: 500, debit: 1000, credit: 200, closing: 1300 });
    expect(a.lines).toHaveLength(2);
  });

  it("imprime le sens du solde et les signatures selon le réglage", () => {
    const f = (n: number) => n.toLocaleString("fr-FR");
    expect(signedBalance(-1500, f)).toBe(`${f(1500)} C`);
    expect(signedBalance(0.001, f)).toBe("0");
    const s = { show_signatures: true, entry_signatures: ["Établi par"], report_signatures: [], report_note: null };
    expect(printSignatures(s, "entry")).toEqual(["Établi par"]);
    expect(printSignatures(s, "report")).toBeUndefined();
    expect(printSignatures({ ...s, show_signatures: false }, "entry")).toBeUndefined();
  });

  it("calcule le début d'exercice selon le mois d'ouverture", () => {
    expect(fiscalStart("2026-11-28")).toBe("2026-01-01");
    expect(fiscalStart("2026-03-15", 7)).toBe("2025-07-01");
  });

  it("prend l'exercice du calendrier fiscal, sinon douze mois depuis le mois d'ouverture", () => {
    expect(currentExercise("2027-01-02", { start_date: "2026-07-01", end_date: "2027-12-31" }, 1)).toEqual({ start_date: "2026-07-01", end_date: "2027-12-31" });
    expect(currentExercise("2027-01-02", null, 7)).toEqual({ start_date: "2026-07-01", end_date: "2027-06-30" });
  });

  it("ne date jamais une contre-passation avant l'écriture", () => {
    expect(reversalDate("2027-03-31", "2027-01-02")).toBe("2027-03-31");
    expect(reversalDate("2026-12-31", "2027-01-02")).toBe("2027-01-02");
  });
});
