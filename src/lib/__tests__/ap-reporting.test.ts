import { describe, expect, it } from "vitest";
import { expenseAnalysis, weeklyPaymentForecast } from "@/lib/ap-reporting";

describe("weeklyPaymentForecast (GAP-020)", () => {
  it("sépare la même semaine de deux années et trie par date", () => {
    const rows = weeklyPaymentForecast([
      { due_date: "2027-12-08", outstanding: 300 },
      { due_date: "2026-12-09", outstanding: 100 },
      { due_date: "2026-12-07", outstanding: 50 },
    ]);
    expect(rows.map((r) => r.week)).toEqual(["Sem. du 07/12/2026", "Sem. du 06/12/2027"]);
    expect(rows.map((r) => r.amount)).toEqual([150, 300]);
    expect(rows.map((r) => r.cumulative)).toEqual([150, 450]);
  });

  it("rattache un dimanche à la semaine commencée le lundi précédent, y compris à cheval sur deux années", () => {
    const rows = weeklyPaymentForecast([
      { due_date: "2027-01-03", outstanding: 10 }, // dimanche
      { due_date: "2026-12-28", outstanding: 5 },  // lundi
    ]);
    expect(rows).toEqual([{ week: "Sem. du 28/12/2026", weekStart: "2026-12-28", amount: 15, cumulative: 15 }]);
  });

  it("ignore une échéance absente", () => {
    expect(weeklyPaymentForecast([{ due_date: null, outstanding: 10 }])).toEqual([]);
  });
});

describe("expenseAnalysis (A9)", () => {
  const accounts = [
    { id: "a601", code: "601", name: "Achats de marchandises" },
    { id: "a624", code: "624", name: "Entretien, réparations" },
  ];
  const invoices = [
    { id: "f1", approval_status: "approved", status: "open", invoice_date: "2026-03-10", subtotal: 1000 },
    { id: "f2", approval_status: "approved", status: "paid", invoice_date: "2026-04-02", subtotal: 400 },
    { id: "f3", approval_status: "draft", status: "draft", invoice_date: "2026-04-05", subtotal: 999 },
    { id: "f4", approval_status: "approved", status: "cancelled", invoice_date: "2026-04-06", subtotal: 777 },
    { id: "f5", approval_status: "approved", status: "open", invoice_date: "2025-12-31", subtotal: 50 },
  ];
  const lines = [
    { invoice_id: "f1", net_amount: 700, expense_account_id: "a601" },
    { invoice_id: "f1", net_amount: 300, expense_account_id: null },
    { invoice_id: "f3", net_amount: 999, expense_account_id: "a624" },
    { invoice_id: "f4", net_amount: 777, expense_account_id: "a624" },
  ];

  it("ventile le hors taxes des factures approuvées par compte de charge, sur la période", () => {
    const r = expenseAnalysis({ invoices, lines, accounts, from: "2026-01-01", to: "2026-12-31" });
    expect(r.rows).toEqual([
      { key: "a601", label: "601 — Achats de marchandises", amount: 700, invoices: 1, share: 50 },
      { key: "sans-ligne", label: "Factures sans lignes (compte d'achats par défaut)", amount: 400, invoices: 1, share: 28.57 },
      { key: "defaut", label: "Lignes sans compte (compte d'achats par défaut)", amount: 300, invoices: 1, share: 21.43 },
    ]);
    expect(r.total).toBe(1400);
  });

  it("n'invente rien sans facture approuvée", () => {
    expect(expenseAnalysis({ invoices: [invoices[2]], lines, accounts, from: null, to: null })).toEqual({ rows: [], total: 0 });
  });
});
