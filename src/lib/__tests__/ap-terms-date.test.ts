import { describe, expect, it } from "vitest";
import { apDueDate, apTermsDate, resolveTermsDateBasis } from "@/lib/ap-invoice-defaults";

const base = { invoiceDate: "2026-11-10", entryDate: "2026-11-12" };

describe("date de base de l'échéance fournisseur (V390)", () => {
  it("prend la règle du fournisseur, sinon celle de la société, sinon la facture", () => {
    expect(resolveTermsDateBasis("goods_received", "invoice")).toBe("goods_received");
    expect(resolveTermsDateBasis(null, "invoice_received")).toBe("invoice_received");
    expect(resolveTermsDateBasis(undefined, "inconnu")).toBe("invoice");
  });

  it("date de facture : comportement d'avant V390", () => {
    expect(apTermsDate("invoice", base)).toEqual({ termsDate: "2026-11-10", provisional: false });
  });

  it("réception des marchandises : la plus tardive, après les jours d'acceptation", () => {
    expect(apTermsDate("goods_received", { ...base, goodsReceivedDate: "2026-11-20", acceptanceDays: 5 }))
      .toEqual({ termsDate: "2026-11-25", provisional: false });
    // marchandise reçue avant la facture : la date de facture reste le départ
    expect(apTermsDate("goods_received", { ...base, goodsReceivedDate: "2026-11-01", acceptanceDays: 0 }).termsDate).toBe("2026-11-10");
    expect(apDueDate(apTermsDate("goods_received", { ...base, goodsReceivedDate: "2026-11-20", acceptanceDays: 5 }).termsDate, 30)).toBe("2026-12-25");
  });

  it("sans réception, échéance provisoire sur la date de facture", () => {
    expect(apTermsDate("goods_received", base)).toEqual({ termsDate: "2026-11-10", provisional: true });
  });

  it("réception de la facture : date saisie, sinon date d'enregistrement", () => {
    expect(apTermsDate("invoice_received", { ...base, invoiceReceivedDate: "2026-11-15" }).termsDate).toBe("2026-11-15");
    expect(apTermsDate("invoice_received", base).termsDate).toBe("2026-11-12");
    expect(apTermsDate("entry", base).termsDate).toBe("2026-11-12");
  });
});

import { apEffectiveStatus, apInvoiceDaysOverdue } from "@/lib/ap-invoice-defaults";

describe("retard de paiement à la date du jour", () => {
  const inv = { approval_status: "approved", status: "open", total: 100, amount_paid: 0, due_date: "2026-11-19" };
  it("compte les jours après l'échéance d'une facture approuvée non soldée", () => {
    expect(apInvoiceDaysOverdue(inv, "2026-12-19")).toBe(30);
    expect(apEffectiveStatus(inv, "2026-12-19")).toBe("overdue");
    expect(apEffectiveStatus({ ...inv, status: "partially_paid", amount_paid: 40 }, "2026-12-19")).toBe("overdue");
  });
  it("ne met pas en retard une facture soldée, non approuvée ou pas encore échue", () => {
    expect(apInvoiceDaysOverdue({ ...inv, amount_paid: 100 }, "2026-12-19")).toBe(0);
    expect(apInvoiceDaysOverdue({ ...inv, approval_status: "submitted" }, "2026-12-19")).toBe(0);
    expect(apEffectiveStatus({ ...inv, status: "overdue" }, "2026-11-19")).toBe("open");
  });
});
