import { describe, expect, it } from "vitest";
import { invoicePrintModel, type PrintableInvoice, type PrintableInvoiceLine } from "@/lib/ar-invoice-print";

const nb = (s: string) => s.replace(/\s/g, " ");
const customer = { name: "Mines du Sahel", address: "Kossodo", tax_id: "00098765B", payment_terms: 30 };
const xof: PrintableInvoice = { invoice_number: "FAC-1", status: "partially_paid", invoice_date: "2026-11-09", due_date: "2026-12-09",
  subtotal: 1_250_000, tax_amount: 207_000, total: 1_457_000, amount_paid: 400_000, customer };
const lines: PrintableInvoiceLine[] = [
  { description: "Groupe", quantity: 1, unit_price: 950_000, discount_pct: 0, net_amount: 950_000, tax_amount: 171_000, tax_code: "TVA18", tax_rate: 18 },
  { description: "Maintenance", quantity: 12, unit_price: 25_000, discount_pct: 5, net_amount: 285_000, tax_amount: 34_200, tax_code: "TVA12", tax_rate: 12 },
  { description: "Frais", quantity: 1, unit_price: 15_000, discount_pct: 0, net_amount: 15_000, tax_amount: 1_800, tax_code: "TVA12", tax_rate: 12 },
];

describe("facture client imprimée", () => {
  it("n'imprime pas le statut interne", () => {
    const m = invoicePrintModel(xof, lines);
    expect(m.header.map(([l]) => l)).not.toContain("Statut");
    expect(m.draft).toBe(false);
  });

  it("donne le taux par ligne et récapitule la TVA par taux, taux le plus élevé d'abord", () => {
    const m = invoicePrintModel(xof, lines);
    expect(m.rows[1][4]).toBe("12 %");
    expect(m.rows[1][3]).toBe("5 %");
    expect(m.taxSummary.map((t) => ({ ...t, base: nb(t.base), amount: nb(t.amount) }))).toEqual([
      { label: "TVA 18 %", base: "950 000 XOF", amount: "171 000 XOF" },
      { label: "TVA 12 %", base: "300 000 XOF", amount: "36 000 XOF" },
    ]);
  });

  it("facture en devise : lignes et totaux en devise, contre-valeur XOF non mise en avant", () => {
    const usd: PrintableInvoice = { ...xof, status: "sent", amount_paid: 0, currency: "USD", exchange_rate: 602.5,
      subtotal: 743_672.5, tax_amount: 133_861.05, total: 877_533.55, fx_subtotal: 1234.32, fx_tax_amount: 222.17, fx_total: 1456.49 };
    const m = invoicePrintModel(usd, [{ description: "Pompe", quantity: 2, unit_price: 371_836.25, fx_unit_price: 617.16, fx_net_amount: 1234.32,
      discount_pct: 0, net_amount: 743_672.5, tax_amount: 133_861.05, tax_rate: 18 }]);
    expect(m.columns.map((c) => c.label)).toEqual(["Désignation", "Qté", "P.U. HT (USD)", "TVA", "Montant HT (USD)"]);
    expect(m.rows[0][2]).toBe("617,16");
    expect(nb(m.rows[0][4])).toBe("1 234,32");
    const strong = m.footer.filter(([, , s]) => s).map(([l]) => l);
    expect(strong).toEqual(["Total TTC (USD)", "Reste à payer (USD)"]);
    expect(nb(m.footer.find(([l]) => l === "Contre-valeur TTC")![1])).toBe("877 533,55 XOF");
    expect(m.currency).toBe("USD");
  });

  it("un brouillon porte la mention et le filigrane", () => {
    const m = invoicePrintModel({ ...xof, status: "draft", amount_paid: 0 }, lines);
    expect(m.draft).toBe(true);
    expect(m.title).toBe("Facture (brouillon) FAC-1");
    expect(m.footer.map(([l]) => l)).toEqual(["Total HT", "TVA", "Total TTC"]);
  });

  it("suit la devise de la société (aucun XOF figé) : société en XAF, facture en EUR", () => {
    const m = invoicePrintModel({ ...xof, amount_paid: 0, currency: "EUR", exchange_rate: 655.957, fx_subtotal: 100, fx_tax_amount: 19.25, fx_total: 119.25 },
      [{ ...lines[0], net_amount: 65_595.7, tax_amount: 12_627.17, fx_unit_price: 100, fx_net_amount: 100 }], "XAF");
    expect(m.footer.find(([l]) => l === "Contre-valeur TTC")![1]).toMatch(/XAF$/);
    expect(m.taxSummary[0].base).toMatch(/XAF$/);
    expect(m.header.find(([l]) => l === "Devise et cours")![1]).toMatch(/XAF$/);
    expect(JSON.stringify(m)).not.toContain("XOF");
  });
});
