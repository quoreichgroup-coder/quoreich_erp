import { describe, expect, it } from "vitest";
import { supplierPaymentPerformance } from "../ap-supplier-performance";

const base = { supplier_id: "f1", supplier: { name: "Fournisseur A", payment_terms: 30 }, total: 1000 };

describe("supplierPaymentPerformance (GAP-019)", () => {
  it("mesure le délai jusqu'à la date de règlement, pas jusqu'à aujourd'hui", () => {
    const [row] = supplierPaymentPerformance([
      { ...base, invoice_date: "2026-01-01", due_date: "2026-01-31", status: "paid", paid_on: "2026-01-21" },
    ]);
    expect(row.avgDaysToPay).toBe(20);
    expect(row.paidOnTime).toBe(1);
    expect(row.onTimeRate).toBe(100);
    expect(row.status).toBe("good");
  });

  it("juge le retard sur l'échéance enregistrée et mesure les jours de retard", () => {
    const [row] = supplierPaymentPerformance([
      { ...base, invoice_date: "2026-01-01", due_date: "2026-03-01", status: "paid", paid_on: "2026-02-15" },
      { ...base, invoice_date: "2026-01-01", due_date: "2026-01-31", status: "paid", paid_on: "2026-02-10" },
    ]);
    expect(row.paidOnTime).toBe(1);
    expect(row.paidLate).toBe(1);
    expect(row.avgDaysLate).toBe(10);
    expect(row.onTimeRate).toBe(50);
    expect(row.status).toBe("overdue");
  });

  it("ignore les factures non soldées et signale une date de règlement inconnue", () => {
    const [row] = supplierPaymentPerformance([
      { ...base, invoice_date: "2026-01-01", due_date: "2026-01-31", status: "open", amount_paid: 1000, paid_on: null },
      { ...base, invoice_date: "2026-01-01", due_date: "2026-01-31", status: "paid", paid_on: null },
    ]);
    expect(row.invoices).toBe(2);
    expect(row.paidCount).toBe(0);
    expect(row.unknownDate).toBe(1);
    expect(row.onTimeRate).toBeNull();
    expect(row.status).toBe("none");
  });

  it("regroupe par fournisseur, trié par montant", () => {
    const rows = supplierPaymentPerformance([
      { ...base, total: 100, invoice_date: "2026-01-01", status: "open" },
      { ...base, supplier_id: "f2", supplier: { name: "B" }, total: 500, invoice_date: "2026-01-01", status: "open" },
    ]);
    expect(rows.map(r => r.supplier)).toEqual(["B", "Fournisseur A"]);
  });
});
