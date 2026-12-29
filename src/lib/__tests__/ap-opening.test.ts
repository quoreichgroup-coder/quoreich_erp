import { describe, expect, it } from "vitest";
import { AP_OPENING_MAX_ROWS, apOpeningDateOrder, apOpeningFileIssues, apOpeningRows, apOpeningSummary, detectAPOpeningColumns, missingAPOpeningColumns, arOpeningPayload, openingDateAllowed, openingGap, openingTemplateHeaders } from "@/lib/ap-opening";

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

  it("convertit montants et dates à la française, envoie nom et IFU, garde l'illisible pour la base, ignore les lignes vides", () => {
    const m = detectAPOpeningColumns(["Fournisseur", "IFU / NIF", "N° facture", "Date facture", "Échéance", "Reste dû"]);
    const rows = apOpeningRows([
      { Fournisseur: "SOGEA", "IFU / NIF": "", "N° facture": "F-1", "Date facture": "15/10/2026", "Échéance": "14/11/2026", "Reste dû": "1 250 000,50" },
      { Fournisseur: "Alpha", "IFU / NIF": "00012345A", "N° facture": "F-2", "Date facture": "2026-11-02", "Échéance": "", "Reste dû": "abc" },
      { Fournisseur: "", "IFU / NIF": "", "N° facture": "", "Date facture": "", "Échéance": "", "Reste dû": "" },
      { Fournisseur: "Beta", "IFU / NIF": "", "N° facture": "F-3", "Date facture": "46000", "Échéance": "32/13/2026", "Reste dû": "500" },
    ], m);
    expect(rows).toEqual([
      { line: 2, supplier: "SOGEA", invoice_number: "F-1", invoice_date: "2026-10-15", due_date: "2026-11-14", amount: 1250000.5 },
      { line: 3, supplier: "Alpha", supplier_tax_id: "00012345A", invoice_number: "F-2", invoice_date: "2026-11-02", due_date: "", amount: "abc" },
      { line: 5, supplier: "Beta", invoice_number: "F-3", invoice_date: "2025-12-09", due_date: "32/13/2026", amount: 500 },
    ]);
    expect(apOpeningSummary(rows)).toEqual({ count: 3, total: 1250500.5, suppliers: 3 });
  });

  it("déduit l'ordre jour / mois du fichier au lieu de lire 03/04 comme un 3 avril", () => {
    const m = detectAPOpeningColumns(["Vendor Name", "Document Number", "Document Date", "Due Date", "Balance"]);
    const us = [
      { "Vendor Name": "Acme", "Document Number": "A-1", "Document Date": "03/04/2026", "Due Date": "04/30/2026", "Balance": "100" },
    ];
    expect(apOpeningDateOrder(us, m)).toBe("mdy");
    expect(apOpeningRows(us, m)[0]).toMatchObject({ invoice_date: "2026-03-04", due_date: "2026-04-30" });
    const fr = [{ ...us[0], "Document Date": "03/04/2026", "Due Date": "30/04/2026" }];
    expect(apOpeningDateOrder(fr, m)).toBe("dmy");
    expect(apOpeningRows(fr, m)[0]).toMatchObject({ invoice_date: "2026-04-03", due_date: "2026-04-30" });
    const mixed = [fr[0], { ...us[0], "Document Number": "A-2" }];
    expect(apOpeningDateOrder(mixed, m)).toBe("conflict");
    expect(apOpeningFileIssues(mixed, m)[0]).toMatch(/même ordre/);
  });

  it("signale un montant ambigu au lieu de le deviner", () => {
    const m = detectAPOpeningColumns(["Fournisseur", "N° facture", "Date facture", "Reste dû"]);
    const recs = [
      { Fournisseur: "A", "N° facture": "1", "Date facture": "2026-01-01", "Reste dû": "150,000" },
      { Fournisseur: "A", "N° facture": "2", "Date facture": "2026-01-01", "Reste dû": "1.500" },
      { Fournisseur: "A", "N° facture": "3", "Date facture": "2026-01-01", "Reste dû": "150 000,50" },
    ];
    const issues = apOpeningFileIssues(recs, m);
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatch(/^Ligne 2 : montant « 150,000 » ambigu/);
    expect(apOpeningRows(recs, m).map((r) => r.amount)).toEqual(["150,000", "1.500", 150000.5]);
  });

  it("refuse avant envoi un fichier de plus de 2 000 factures, sans compter les lignes vides", () => {
    const m = detectAPOpeningColumns(["Fournisseur", "N° facture", "Date facture", "Échéance", "Reste dû"]);
    const ligne = (i: number) => ({ "Fournisseur": "SOGEA", "N° facture": `F-${i}`, "Date facture": "2026-10-15", "Échéance": "2026-11-14", "Reste dû": "1000" });
    const vide = { "Fournisseur": "", "N° facture": "", "Date facture": "", "Échéance": "", "Reste dû": "" };
    const juste = [...Array.from({ length: AP_OPENING_MAX_ROWS }, (_, i) => ligne(i)), vide];
    expect(apOpeningFileIssues(juste, m)).toEqual([]);
    const trop = [...juste, ligne(AP_OPENING_MAX_ROWS)];
    expect(apOpeningFileIssues(trop, m)[0]).toContain("2001 factures");
  });

  it("calcule l'écart entre balance âgée et compte fournisseurs", () => {
    expect(openingGap(190000.5, 190000.5)).toEqual({ gap: 0, balanced: true });
    expect(openingGap(190000.5, 0)).toEqual({ gap: 190000.5, balanced: false });
  });
});

describe("reprise des dettes fournisseurs : date imposée par la reprise GL (V393)", () => {
  it("admet la date des soldes du grand livre et son lendemain, rien d'autre", () => {
    expect(openingDateAllowed("2026-12-31", "2026-12-31")).toBe(true);
    expect(openingDateAllowed("2027-01-01", "2026-12-31")).toBe(true);
    expect(openingDateAllowed("2026-12-30", "2026-12-31")).toBe(false);
    expect(openingDateAllowed("2027-01-02", "2026-12-31")).toBe(false);
    expect(openingDateAllowed("2027-03-01", "2028-02-29")).toBe(false);
    expect(openingDateAllowed("2028-03-01", "2028-02-29")).toBe(true);
  });
  it("sans reprise GL, toute date est admise", () => {
    expect(openingDateAllowed("2026-05-10", null)).toBe(true);
  });

  it("reprise des créances : colonne Client reconnue et lignes au format attendu par la base (V543)", () => {
    const m = detectAPOpeningColumns(["Client", "IFU / NIF", "N° facture", "Date facture", "Échéance", "Reste dû"], "ar");
    expect(m.supplier).toBe("Client");
    expect(missingAPOpeningColumns(detectAPOpeningColumns(["Montant"], "ar"), "ar")[0]).toBe("Client (ou IFU / NIF)");
    const rows = apOpeningRows([{ Client: "Sahel Distribution", "IFU / NIF": "00077120B", "N° facture": "VT-88", "Date facture": "15/10/2026", "Échéance": "14/11/2026", "Reste dû": "250000" }], m);
    expect(arOpeningPayload(rows)).toEqual([{ line: 2, customer: "Sahel Distribution", customer_tax_id: "00077120B", invoice_number: "VT-88",
      invoice_date: "2026-10-15", due_date: "2026-11-14", amount: 250000 }]);
    expect(openingTemplateHeaders("ar")[0]).toBe("Client");
    expect(openingTemplateHeaders("ap")[0]).toBe("Fournisseur");
  });
});
