import { describe, expect, it } from "vitest";
import { apOpeningRows, apOpeningSummary, detectAPOpeningColumns, missingAPOpeningColumns, openingGap } from "@/lib/ap-opening";

describe("reprise des dettes fournisseurs : lecture du fichier", () => {
  it("reconnaît les en-têtes du modèle, de Sage et de SAP, quel que soit l'ordre", () => {
    expect(detectAPOpeningColumns(["Fournisseur", "IFU / NIF", "N° facture", "Date facture", "Échéance", "Reste dû", "Montant d'origine"]))
      .toEqual({ supplier: "Fournisseur", taxId: "IFU / NIF", number: "N° facture", invoiceDate: "Date facture", dueDate: "Échéance", amount: "Reste dû", originalTotal: "Montant d'origine" });
    const sage = detectAPOpeningColumns(["Balance", "Due Date", "Vendor Name", "Document Number", "Document Date"]);
    expect(sage).toMatchObject({ supplier: "Vendor Name", number: "Document Number", invoiceDate: "Document Date", dueDate: "Due Date", amount: "Balance" });
    expect(missingAPOpeningColumns(sage)).toEqual([]);
  });

  it("signale les colonnes indispensables absentes", () => {
    expect(missingAPOpeningColumns(detectAPOpeningColumns(["Libellé", "Montant"]))).toEqual(["Fournisseur (ou IFU / NIF)", "N° facture", "Date facture", "Reste dû"]);
  });

  it("convertit montants et dates à la française, préfère l'IFU, garde l'illisible pour la base, ignore les lignes vides", () => {
    const m = detectAPOpeningColumns(["Fournisseur", "IFU / NIF", "N° facture", "Date facture", "Échéance", "Reste dû"]);
    const rows = apOpeningRows([
      { Fournisseur: "SOGEA", "IFU / NIF": "", "N° facture": "F-1", "Date facture": "15/10/2026", "Échéance": "14/11/2026", "Reste dû": "1 250 000,50" },
      { Fournisseur: "Alpha", "IFU / NIF": "00012345A", "N° facture": "F-2", "Date facture": "2026-11-02", "Échéance": "", "Reste dû": "abc" },
      { Fournisseur: "", "IFU / NIF": "", "N° facture": "", "Date facture": "", "Échéance": "", "Reste dû": "" },
      { Fournisseur: "Beta", "IFU / NIF": "", "N° facture": "F-3", "Date facture": "46000", "Échéance": "32/13/2026", "Reste dû": "500" },
    ], m);
    expect(rows).toEqual([
      { line: 2, supplier: "SOGEA", invoice_number: "F-1", invoice_date: "2026-10-15", due_date: "2026-11-14", amount: 1250000.5 },
      { line: 3, supplier: "00012345A", invoice_number: "F-2", invoice_date: "2026-11-02", due_date: "", amount: "abc" },
      { line: 5, supplier: "Beta", invoice_number: "F-3", invoice_date: "2025-12-09", due_date: "32/13/2026", amount: 500 },
    ]);
    expect(apOpeningSummary(rows)).toEqual({ count: 3, total: 1250500.5, suppliers: 3 });
  });

  it("calcule l'écart entre balance âgée et compte fournisseurs", () => {
    expect(openingGap(190000.5, 190000.5)).toEqual({ gap: 0, balanced: true });
    expect(openingGap(190000.5, 0)).toEqual({ gap: 190000.5, balanced: false });
  });
});
