import { describe, expect, it } from "vitest";
import { detectEntryImportColumns, entryImportRowsFromFile, entryImportTemplateRows, missingEntryImportColumns } from "@/lib/gl-entry-import";

describe("import d'écritures (V420)", () => {
  it("reconnaît les en-têtes français, anglais et accentués", () => {
    const c = detectEntryImportColumns(["N° pièce", "Date écriture", "Compte", "Libellé", "Débit", "Crédit"]);
    expect(c).toEqual({ piece: "N° pièce", date: "Date écriture", code: "Compte", label: "Libellé", debit: "Débit", credit: "Crédit" });
    expect(missingEntryImportColumns(detectEntryImportColumns(["Entry number", "Posting date", "Account", "Debit", "Credit"]))).toBeNull();
  });

  it("nomme les colonnes manquantes", () => {
    expect(missingEntryImportColumns(detectEntryImportColumns(["Compte", "Débit", "Crédit"]))).toBe("Colonne(s) introuvable(s) : « Pièce », « Date »");
  });

  it("envoie les valeurs telles quelles et ignore les lignes vides", () => {
    const rows = entryImportRowsFromFile({
      headers: ["Pièce", "Date", "Compte", "Débit", "Crédit"],
      records: [
        { "Pièce": " OD-1 ", Date: "15/03/2042", Compte: "601", "Débit": "1 000,50", "Crédit": "" },
        { "Pièce": "", Date: "", Compte: "", "Débit": "1000,50", "Crédit": "1000,50" },
      ],
    } as any);
    expect(rows).toEqual([{ piece: "OD-1", date: "2042-03-15", code: "601", label: "", debit: "1 000,50", credit: "" }]);
  });

  it("convertit une date Excel (numéro de série) et laisse passer une date illisible", () => {
    const rows = entryImportRowsFromFile({
      headers: ["Pièce", "Date", "Compte", "Débit", "Crédit"],
      records: [
        { "Pièce": "OD-2", Date: "46023", Compte: "601", "Débit": "5", "Crédit": "" },
        { "Pièce": "OD-2", Date: "demain", Compte: "521", "Débit": "", "Crédit": "5" },
      ],
    } as any);
    expect(rows.map((r) => r.date)).toEqual(["2026-01-01", "demain"]);
  });

  it("le modèle est une pièce équilibrée", () => {
    const t = entryImportTemplateRows();
    expect(new Set(t.map((r) => r.piece)).size).toBe(1);
    expect(t.reduce((s, r) => s + Number(r.debit || 0) - Number(r.credit || 0), 0)).toBe(0);
  });

  it("le modèle prend les comptes du plan de la société et la date du jour, sans valeur codée en dur", () => {
    const plan = [
      { code: "60", account_type: "expense", is_header: true },
      { code: "6011", account_type: "expense", is_active: false },
      { code: "6013", account_type: "expense", posting_mode: "automatic_only" },
      { code: "6012", account_type: "expense", posting_mode: "manual" },
      { code: "512", account_type: "asset" },
    ];
    const t = entryImportTemplateRows(plan, new Date(2027, 2, 5));
    expect(t.map((r) => r.compte)).toEqual(["6012", "512"]);
    expect(t.every((r) => r.date === "05/03/2027")).toBe(true);
    expect(entryImportTemplateRows([], new Date(2027, 2, 5)).map((r) => r.compte)).toEqual(["", ""]);
  });

  it("journal et section analytique, facultatifs (V542) : envoyés seulement si le fichier les porte", () => {
    const [row] = entryImportRowsFromFile({
      headers: ["Pièce", "Date", "Compte", "Débit", "Crédit", "Journal", "Section analytique"],
      records: [{ "Pièce": "AC-1", Date: "15/03/2042", Compte: "601", "Débit": "100", "Crédit": "", Journal: "AC", "Section analytique": "PROJET/PRJ-01" }],
    } as any);
    expect(row).toMatchObject({ journal: "AC", sections: "PROJET/PRJ-01" });
    const [plain] = entryImportRowsFromFile({ headers: ["Pièce", "Compte"], records: [{ "Pièce": "OD-1", Compte: "601" }] } as any);
    expect(Object.keys(plain)).not.toContain("journal");
  });
});
