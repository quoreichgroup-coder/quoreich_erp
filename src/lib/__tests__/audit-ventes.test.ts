import { describe, expect, it } from "vitest";
import { toARInvoice } from "@/lib/ar-api-mapping";
import { customerExposure } from "@/lib/customer-exposure";

describe("encours d'un client", () => {
  it("déduit les acomptes et avoirs non imputés, comme le contrôle de crédit", () => {
    const r = customerExposure(
      [{ total: 1000, amount_paid: 200, due_date: "2026-12-01" }, { total: "500.00", amount_paid: "0", due_date: "2027-02-01" }],
      [{ amount: 300, amount_applied: 100, amount_refunded: 50 }],
      [{ total: 80, amount_allocated: 30, amount_refunded: 0 }], "2027-01-02");
    expect(r).toEqual({ outstanding: 1100, credits: 200, overdue: 800, invoices: 2 });
  });
});

describe("facture client lue par l'API", () => {
  const view = {
    id: "i", invoiceNumber: "F-1", customerId: "c", invoiceDate: "2026-12-01", dueDate: "2026-12-31", subtotal: 600000, taxAmount: 108000,
    total: 708000, amountPaid: 0, balance: 708000, status: "sent", currency: "USD", exchangeRate: 600, fxSubtotal: 1000, fxTaxAmount: 180,
    fxTotal: 1180, createdAt: "2026-12-01T00:00:00Z",
  };
  it("garde les totaux en devise et la fiche du client pour l'impression", () => {
    const customer = { id: "c", name: "Client A", status: "active", address: "Ouagadougou", taxId: "IFU-1", creditLimit: 5000, paymentTerms: 45 };
    const inv = toARInvoice(view, new Map([["c", customer]]));
    expect(inv).toMatchObject({ fx_subtotal: 1000, fx_tax_amount: 180, fx_total: 1180 });
    expect(inv.customer).toEqual({ id: "c", name: "Client A", credit_limit: 5000, payment_terms: 45, address: "Ouagadougou", tax_id: "IFU-1", phone: null, email: null });
  });
});
