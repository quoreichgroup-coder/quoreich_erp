import { describe, expect, it } from "vitest";
import { salesDocPrintModel, type PrintableSalesLine } from "@/lib/sales-doc-print";

const nb = (s: string) => s.replace(/\s/g, " ");
const customer = { name: "Mines du Sahel", address: "Kossodo", tax_id: "00098765B" };
const lines: PrintableSalesLine[] = [
  { description: "Groupe", quantity: 1, unit_price: 950_000, discount_pct: 0, total: 950_000, tax_amount: 171_000, tax_code: { code: "TVA18", rate: 18 }, quantity_delivered: 1, quantity_returned: 0 },
  { description: "Câble", quantity: 10, unit_price: 2_000, discount_pct: 0, total: 20_000, tax_amount: 3_600, tax_code: { code: "TVA18", rate: 18 }, quantity_delivered: 4, quantity_returned: 1 },
];

describe("pièces de vente imprimées", () => {
  it("devis : identité du client, validité, aucun statut ni quantité commandée", () => {
    const m = salesDocPrintModel("qt", { quote_number: "DEV-1", status: "sent", quote_date: "2026-11-02", valid_until: "2026-12-02", customer }, lines);
    expect(m.title).toBe("Devis DEV-1");
    expect(m.header.map(([l]) => l)).toEqual(["Client", "Adresse du client", "IFU / NIF du client", "Date du devis", "Valable jusqu'au"]);
    expect(m.columns.map((c) => c.label)).toEqual(["Désignation", "Qté", "P.U. HT (XOF)", "TVA", "Montant HT (XOF)"]);
    expect(m.rows[0][3]).toBe("18 %");
    expect(m.taxSummary.map((t) => [t.label, nb(t.base), nb(t.amount)])).toEqual([["TVA 18 %", "970 000 XOF", "174 600 XOF"]]);
    expect(m.draft).toBe(false);
  });

  it("commande en devise : montants en devise, contre-valeur XOF, colonne Livré", () => {
    const m = salesDocPrintModel("so", { so_number: "CMD-1", status: "confirmed", order_date: "2026-11-05", currency: "EUR", exchange_rate: 655.957, customer },
      [{ ...lines[0], fx_unit_price: 1448.28, fx_total: 1448.28, fx_tax_amount: 260.69 }]);
    expect(m.columns.at(-1)!.label).toBe("Livré");
    expect(m.rows[0][2]).toBe("1 448,28".replace(" ", " "));
    expect(m.footer.filter(([, , s]) => s).map(([l]) => l)).toEqual(["Total TTC (EUR)"]);
    expect(m.currency).toBe("EUR");
  });

  it("bon de livraison : quantités seulement, retours signalés", () => {
    const m = salesDocPrintModel("dn", { dn_number: "BL-1", status: "completed", delivery_date: "2026-11-08", sales_order: { so_number: "CMD-1" }, customer }, lines);
    expect(m.title).toBe("Bon de livraison BL-1");
    expect(m.columns.map((c) => c.label)).toEqual(["Désignation", "Quantité livrée", "Dont retournée"]);
    expect(m.rows[1]).toEqual(["Câble", "10", "1"]);
    expect(m.taxSummary).toEqual([]);
    expect(m.footer.at(-1)).toEqual(["Quantité totale livrée", "11", true]);
  });

  it("imprime l'emplacement de prélèvement quand une ligne en porte un (V371)", () => {
    const lignes = [
      { description: "Vis", quantity: 3, unit_price: 0, total: 0, bin: { code: "A02" } },
      { description: "Écrou", quantity: 2, unit_price: 0, total: 0, bin: null },
    ] as PrintableSalesLine[];
    const m = salesDocPrintModel("dn", { dn_number: "BL-2", status: "completed", customer }, lignes);
    expect(m.columns.map((c) => c.label)).toEqual(["Désignation", "Emplacement", "Quantité livrée"]);
    expect(m.rows).toEqual([["Vis", "A02", "3"], ["Écrou", "—", "2"]]);
    const sans = salesDocPrintModel("dn", { dn_number: "BL-3", status: "completed", customer }, [{ ...lignes[1] }]);
    expect(sans.columns.map((c) => c.label)).toEqual(["Désignation", "Quantité livrée"]);
  });
});

describe("pièces de vente en anglais", () => {
  it("le devis suit la langue de l'interface : titre, en-tête, colonnes et totaux", async () => {
    const { switchLanguage } = await import("@/i18n");
    await switchLanguage("en");
    try {
      const m = salesDocPrintModel("qt", { quote_number: "DV-2026-0001", status: "sent", quote_date: "2026-12-01", valid_until: "2026-12-31",
        customer: { name: "ACME" } }, [{ description: "Service", quantity: 2, unit_price: 1000, total: 2000, tax_amount: 360, tax_code: { rate: 18 } }], "XOF");
      expect(m.title).toBe("Quotation DV-2026-0001");
      expect(m.header.map(([l]) => l)).toEqual(["Customer", "Customer address", "Customer tax ID", "Quotation date", "Valid until"]);
      expect(m.columns[0].label).toBe("Description");
      expect(m.footer.map(([l]) => l)).toEqual(["Total excl. tax", "VAT", "Total incl. tax"]);
      expect(m.taxSummary[0].label).toBe("VAT 18%");
    } finally { await switchLanguage("fr"); }
    expect(salesDocPrintModel("dn", { dn_number: "BL-1", status: "posted", customer: { name: "ACME" } }, [], "XOF").title).toBe("Bon de livraison BL-1");
  });
});
