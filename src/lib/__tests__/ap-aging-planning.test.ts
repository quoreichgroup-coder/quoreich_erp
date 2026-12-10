import { describe, expect, it } from "vitest";
import { agingBySupplier, agingLabels, agingTotals, bucketIndex, parseAgingLimits } from "@/lib/ap-aging";
import {
  availableCash, dueState, methodOptions, outflowTimeline, payableInvoices, planningTotals, settlementMethodFor,
} from "@/lib/ap-payment-planning";

describe("balance âgée fournisseurs (V240)", () => {
  it("bornes : saisie libre, invalide = bornes par défaut", () => {
    expect(parseAgingLimits("15, 45 ; 90")).toEqual([15, 45, 90]);
    expect(parseAgingLimits("60 30")).toEqual([30, 60, 90]);
    expect(parseAgingLimits("abc")).toEqual([30, 60, 90]);
    expect(agingLabels([30, 60])).toEqual(["Non échu", "1-30 j", "31-60 j", "+60 j"]);
  });

  it("tranches : non échu, bornes incluses, au-delà", () => {
    expect([0, 1, 30, 31, 60, 61].map((d) => bucketIndex(d, [30, 60]))).toEqual([0, 1, 1, 2, 2, 3]);
  });

  it("regroupe par fournisseur ; un avoir non imputé réduit le non échu ; totaux exacts au centime", () => {
    const rows = agingBySupplier([
      { kind: "invoice", supplier_id: "a", supplier_name: "A", outstanding: 100.1, days_overdue: 0 },
      { kind: "invoice", supplier_id: "a", supplier_name: "A", outstanding: 200.2, days_overdue: 45 },
      { kind: "credit_note", supplier_id: "a", supplier_name: "A", outstanding: -50, days_overdue: 0 },
      { kind: "invoice", supplier_id: "b", supplier_name: "B", outstanding: 10, days_overdue: 120 },
    ], [30, 60, 90]);
    expect(rows[0]).toMatchObject({ supplier_id: "a", buckets: [50.1, 0, 200.2, 0, 0], total: 250.3, documents: 3, max_days_overdue: 45 });
    expect(rows[1]).toMatchObject({ supplier_id: "b", buckets: [0, 0, 0, 0, 10], total: 10 });
    expect(agingTotals(rows, [30, 60, 90])).toEqual({ buckets: [50.1, 0, 200.2, 0, 10], total: 260.3 });
  });
});

describe("planification des paiements (BL-PRC-10)", () => {
  const inv = (o: Record<string, unknown>) => ({
    id: "x", invoice_number: "F", supplier_id: "s", supplier: { name: "S" }, total: 100, amount_paid: 0,
    status: "open", approval_status: "approved", due_date: "2026-12-20", ...o,
  });

  it("seules les factures approuvées avec un reste dû sont à payer", () => {
    const items = payableInvoices([
      inv({ id: "1" }),
      inv({ id: "2", approval_status: "draft", status: "draft" }),
      inv({ id: "3", approval_status: "pending" }),
      inv({ id: "4", status: "paid", amount_paid: 100 }),
      inv({ id: "5", amount_paid: 40 }),
      inv({ id: "6", status: "cancelled" }),
    ]);
    expect(items.map((i) => [i.id, i.outstanding])).toEqual([["1", 100], ["5", 60]]);
  });

  it("états et cumuls à la date du jour (l'échu compte dans la semaine et le mois)", () => {
    const items = payableInvoices([
      inv({ id: "a", due_date: "2026-12-01", total: 10 }),
      inv({ id: "b", due_date: "2026-12-15", total: 20 }),
      inv({ id: "c", due_date: "2026-12-28", total: 30 }),
      inv({ id: "d", due_date: "2027-01-05", total: 40 }),
    ]);
    expect(items.map((i) => dueState(i.due_date, "2026-12-10"))).toEqual(["overdue", "week", "month", "later"]);
    expect(planningTotals(items, "2026-12-10")).toEqual({ overdue: 10, dueWeek: 30, dueMonth: 60, total: 100 });
    expect(outflowTimeline(items, "2026-12-10")[0]).toEqual({ date: "2026-12-10", daily: 10, cumulative: 10 });
  });

  it("trésorerie : comptes actifs dans la devise de la société, sans conversion des devises", () => {
    expect(availableCash([
      { currency: "XOF", balance: 1000, is_active: true },
      { currency: "XOF", balance: 500, is_active: false },
      { currency: "EUR", balance: 10, is_active: true },
    ], "XOF")).toEqual({ amount: 1000, accounts: 1, foreignAccounts: 1 });
  });

  it("modes : paramètres actifs, défaut en tête, rattachés au mode de la base", () => {
    const opts = methodOptions([
      { code: "CHECK", label: "Chèque", is_default: false, is_active: true },
      { code: "WIRE", label: "Virement bancaire", is_default: true, is_active: true },
      { code: "CASH", label: "Espèces", is_default: false, is_active: false },
    ]);
    expect(opts.map((o) => [o.value, o.method])).toEqual([["WIRE", "bank_transfer"], ["CHECK", "check"]]);
    expect(settlementMethodFor("momo")).toBe("mobile_money");
    expect(settlementMethodFor("LC")).toBe("bank_transfer");
    expect(methodOptions([]).map((o) => o.value)).toEqual(["bank_transfer", "check", "cash", "mobile_money"]);
  });
});
