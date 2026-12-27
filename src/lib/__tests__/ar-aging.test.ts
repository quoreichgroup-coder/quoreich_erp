import { describe, expect, it } from "vitest";
import { agingByCustomer, agingCustomerTotals, collectionsByMonth, daysSalesOutstanding, ledgerGap, payableGap, receivablesSummary, type ARAgingDocument } from "@/lib/ar-aging";
import { filterReport, groupReport, reportRows, reportTotals, type ReportData } from "@/lib/ar-report";

const doc = (d: Partial<ARAgingDocument>): ARAgingDocument => ({
  kind: "invoice", document_id: "d", document_number: "F", customer_id: "c1", customer_name: "Clinique Sainte-Anne", document_date: "2026-11-01", due_date: "2026-11-30",
  total: 0, settled: 0, outstanding: 0, days_overdue: 0, currency: null, fx_total: null, ...d });
const docs = [
  doc({ document_id: "f1", outstanding: 1000, days_overdue: 45 }), doc({ document_id: "f2", outstanding: 500 }),
  doc({ document_id: "a1", kind: "credit_note", outstanding: -200 }), doc({ document_id: "p1", kind: "advance", outstanding: -100, customer_id: "c2", customer_name: "Pharmacie" }),
];

describe("balance âgée clients", () => {
  it("déduit avoirs et acomptes, sans les vieillir", () => {
    const rows = agingByCustomer(docs, [30, 60, 90]);
    expect(rows[0]).toMatchObject({ customer_name: "Clinique Sainte-Anne", buckets: [300, 0, 1000, 0, 0], total: 1300, max_days_overdue: 45 });
    expect(rows[1]).toMatchObject({ customer_id: "c2", total: -100 });
    expect(agingCustomerTotals(rows, [30, 60, 90]).total).toBe(1200);
    expect(receivablesSummary(docs)).toEqual({ invoices: 1500, credits: 300, net: 1200, overdue: 1000, averageDelay: 45, currentRate: 33 });
  });
  it("se rapproche des comptes 411 et 4191, écritures en attente comprises", () => {
    expect(ledgerGap(docs, { receivable: 1000, receivable_pending: 300, advances: 0, advances_pending: 100 })).toEqual({ aging: 1200, books: 1200, pending: 200, gap: 0 });
    expect(ledgerGap(docs, { receivable: 1000, receivable_pending: 0, advances: 0, advances_pending: 0 })?.gap).toBe(200);
    expect(ledgerGap(docs, null)).toBeNull();
  });
  it("calcule le DSO sur les ventes de la période, avoirs déduits et brouillons exclus", () => {
    const inv = [{ invoice_date: "2026-12-01", total: 3300, status: "sent" }, { invoice_date: "2026-12-02", total: 9999, status: "draft" }, { invoice_date: "2026-09-01", total: 9999, status: "sent" }];
    expect(daysSalesOutstanding(1500, inv, [{ credit_date: "2026-12-10", total: 300 }], "2026-12-26")).toBe(45);
    expect(daysSalesOutstanding(1500, [], [], "2026-12-26")).toBeNull();
  });
  it("compte l'argent reçu au cours du paiement, annulations déduites, acomptes compris", () => {
    const m = collectionsByMonth([{ payment_date: "2026-12-01", amount: 100, cash_amount: 105 }, { payment_date: "2026-12-05", amount: -40 }, { payment_date: "2025-01-01", amount: 1 }], [{ received_date: "2026-11-30", amount: 50 }], "2026-12-26");
    expect(m).toHaveLength(12);
    expect(m[0].month).toBe("2026-01");
    expect(m.slice(-2)).toEqual([{ month: "2026-11", collected: 50 }, { month: "2026-12", collected: 65 }]);
  });
});

describe("générateur de rapports clients", () => {
  const inv = (o: object) => ({ id: "i", invoice_number: "F1", invoice_date: "2026-11-10", due_date: "2026-11-20", subtotal: 100, tax_amount: 18, total: 118, amount_paid: 18, status: "sent", currency: null, customer: { name: "A" }, ...o });
  const data: ReportData = {
    invoices: [inv({}), inv({ id: "j", invoice_number: "F2", customer: { name: "B" }, due_date: "2027-01-10" }), inv({ id: "k", status: "draft" }), inv({ id: "l", status: "paid", amount_paid: 118 })],
    payments: [{ ar_invoice_id: "i", amount: 18, payment_date: "2026-11-15", payment_method: "cash", reference: null }], creditNotes: [], aging: docs, exposures: [],
  };
  const rows = reportRows("invoices", data, "2026-12-26", [30, 60, 90], "XOF");
  it("exclut les brouillons des totaux, sauf si on les demande", () => {
    expect(reportTotals("invoices", filterReport("invoices", rows, {}))).toMatchObject({ amount_ttc: 354, balance: 200 });
    expect(filterReport("invoices", rows, { status: "draft" })).toHaveLength(1);
    expect(filterReport("invoices", rows, { status: "open" }).map((r) => r.invoice_no)).toEqual(["F1", "F2"]);
    expect(filterReport("invoices", rows, { status: "overdue" }).map((r) => r.aging_bucket)).toEqual([2]);
  });
  it("chaque regroupement change le résultat et conserve le total", () => {
    const shown = filterReport("invoices", rows, {});
    for (const by of ["client", "status", "aging_bucket", "period", "none"]) expect(groupReport("invoices", shown, by).reduce((s, g) => s + g.totals.balance, 0)).toBe(200);
    expect(groupReport("invoices", shown, "client").map((g) => g.key)).toEqual(["A", "B"]);
  });
  it("lit chaque source avec ses colonnes", () => {
    expect(reportRows("receipts", data, "2026-12-26", [30], "XOF")[0]).toMatchObject({ client: "A", invoice_no: "F1", amount: 18, currency: "XOF" });
    expect(reportTotals("aging", reportRows("aging", data, "2026-12-26", [30, 60, 90], "XOF")).balance).toBe(1200);
  });
});

describe("rapprochement fournisseurs (V510)", () => {
  it("compte la part en attente de transfert, sans la cacher", () => {
    expect(payableGap(160000, { payable: 100000, payable_pending: 60000 })).toEqual({ books: 160000, pending: 60000, gap: 0 });
    expect(payableGap(160000, null)).toBeNull();
  });
});
