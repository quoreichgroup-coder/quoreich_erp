import { describe, expect, it } from "vitest";
import { daysPayableOutstanding, overdueSuppliers, paidByMonth, payablesSummary, type APAgingDocument } from "@/lib/ap-dashboard";

const doc = (id: string, outstanding: number, due_date: string, days_overdue: number, kind: "invoice" | "credit_note" = "invoice", supplier_id = "s1"): APAgingDocument =>
  ({ kind, supplier_id, supplier_name: supplier_id, document_id: id, document_number: id, due_date, outstanding, days_overdue });
const docs = [doc("A", 100, "2026-12-20", 7), doc("B", 200, "2026-12-27", 0), doc("C", 300, "2027-01-03", 0), doc("D", 400, "2027-01-20", 0), doc("E", -50, "2026-12-01", 26, "credit_note"),
  doc("F", 30, "2026-11-27", 30, "invoice", "s2"), doc("G", 20, "2026-12-26", 1)];

describe("tableau de bord fournisseurs", () => {
  it("échu, dû sous 7 et 30 jours et avoirs ne se mélangent pas", () => {
    expect(payablesSummary(docs, "2026-12-27")).toEqual({ invoices: 1050, credits: 50, net: 1000, overdue: 150, due7: 500, due30: 900 });
  });
  it("fournisseurs en retard : le plus ancien d'abord, avoirs exclus", () => {
    expect(overdueSuppliers(docs)).toEqual([{ id: "s2", name: "s2", amount: 30, days: 30, count: 1 }, { id: "s1", name: "s1", amount: 120, days: 7, count: 2 }]);
  });
  it("DPO sur les seuls achats approuvés ; versé net de retenue et d'annulation, avances comprises", () => {
    const inv = (total: number, approval_status: string) => ({ invoice_date: "2026-12-01", total, status: "open", approval_status });
    expect(daysPayableOutstanding(500, [inv(1000, "approved"), inv(9000, "draft")], [{ credit_date: "2026-12-05", total: 100 }], "2026-12-27")).toBe(50);
    expect(paidByMonth([{ payment_date: "2026-12-02", amount: 100, cash_amount: 95 }, { payment_date: "2026-12-03", amount: -100, cash_amount: -95 }], [{ paid_date: "2026-12-04", amount: 40 }], "2026-12-27").at(-1))
      .toEqual({ month: "2026-12", paid: 40 });
  });
});
