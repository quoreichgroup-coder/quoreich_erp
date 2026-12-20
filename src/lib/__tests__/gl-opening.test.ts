import { describe, expect, it } from "vitest";
import { detectOpeningColumns, missingOpeningColumns, openingRowsFromFile, openingTemplateRows } from "@/lib/gl-opening";

describe("reprise des soldes d'ouverture (V362)", () => {
  it("reconnaît les en-têtes usuels sans profil", () => {
    expect(detectOpeningColumns(["N° compte", "Intitulé", "Solde débiteur", "Solde créditeur"]))
      .toMatchObject({ code: "N° compte", label: "Intitulé", debit: "Solde débiteur", credit: "Solde créditeur" });
    expect(detectOpeningColumns(["Account", "Name", "Debit", "Credit"])).toMatchObject({ code: "Account", debit: "Debit" });
    expect(missingOpeningColumns(detectOpeningColumns(["Intitulé", "Débit"]))).toMatch(/Compte/);
    expect(missingOpeningColumns(detectOpeningColumns(["Compte", "Débit"]))).toMatch(/Crédit/);
  });

  it("garde les montants tels quels et saute les lignes vides", () => {
    const rows = openingRowsFromFile({ name: "b.csv", headers: ["Compte", "Intitulé", "Débit", "Crédit"], records: [
      { Compte: "521", "Intitulé": "Banque", "Débit": "1 000,50", "Crédit": "" },
      { Compte: "401", "Intitulé": "Fournisseurs", "Débit": "", "Crédit": "1000,50" },
      { Compte: "411", "Intitulé": "Clients", "Débit": "0", "Crédit": "" },
      { Compte: "", "Intitulé": "", "Débit": "", "Crédit": "" },
    ] });
    expect(rows).toEqual([
      { code: "521", label: "Banque", debit: "1 000,50", credit: "" },
      { code: "401", label: "Fournisseurs", debit: "", credit: "1000,50" },
    ]);
  });

  it("répartit un solde signé : positif au débit, négatif au crédit", () => {
    const rows = openingRowsFromFile({ name: "b.xlsx", headers: ["Compte", "Solde"], records: [
      { Compte: "521", Solde: "1 200" }, { Compte: "401", Solde: "-1 200" }, { Compte: "131", Solde: "abc" },
    ] });
    expect(rows.map((r) => [r.code, r.debit, r.credit])).toEqual([["521", "1200", ""], ["401", "", "1200"], ["131", "abc", ""]]);
  });

  it("le modèle ne propose que les comptes de bilan imputables", () => {
    const t = openingTemplateRows([
      { code: "601", name: "Achats", account_type: "expense" },
      { code: "52", name: "Banques", account_type: "asset", is_header: true },
      { code: "521", name: "Banque", account_type: "asset" },
      { code: "401", name: "Fournisseurs", account_type: "liability" },
      { code: "999", name: "Ancien", account_type: "asset", is_active: false },
    ]);
    expect(t.map((r) => r.compte)).toEqual(["401", "521"]);
  });
});
