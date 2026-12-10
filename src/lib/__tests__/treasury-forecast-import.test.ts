import { describe, expect, it } from "vitest";
import { forecastImportRows } from "@/lib/treasury-forecast";

describe("forecastImportRows", () => {
  it("relit le fichier exporté (Semaine du, Catégorie, Sens, Prévu)", () => {
    const r = forecastImportRows(["Semaine du", "Catégorie", "Sens", "Prévu (XOF)", "Réalisé (XOF)", "Notes"], [
      { "Semaine du": "17/12/2026", "Catégorie": "Salaires", "Sens": "Décaissement", "Prévu (XOF)": "12 500 000", "Réalisé (XOF)": "", "Notes": "décembre" },
      { "Semaine du": "2026-12-21", "Catégorie": "Subvention", "Sens": "Encaissement", "Prévu (XOF)": "3 000 000,50", "Réalisé (XOF)": "", "Notes": "" },
    ]);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { line: 2, week_start: "2026-12-14", category: "Salaires", direction: "outflow", amount_forecast: 12_500_000, notes: "décembre" },
      { line: 3, week_start: "2026-12-21", category: "Subvention", direction: "inflow", amount_forecast: 3_000_000.5, notes: null },
    ]);
  });

  it("déduit le sens des colonnes Encaissement / Décaissement ou du signe", () => {
    const a = forecastImportRows(["Date", "Rubrique", "Encaissements", "Décaissements"], [{ Date: "15/12/2026", Rubrique: "Loyer", Encaissements: "", "Décaissements": "800 000" }]);
    expect(a.rows[0]).toMatchObject({ direction: "outflow", amount_forecast: 800_000 });
    const b = forecastImportRows(["Week", "Category", "Amount"], [{ Week: "2026-12-15", Category: "Tax", Amount: "-250000" }]);
    expect(b.rows[0]).toMatchObject({ direction: "outflow", amount_forecast: 250_000, week_start: "2026-12-14" });
  });

  it("liste les lignes fautives et les colonnes manquantes", () => {
    const r = forecastImportRows(["Semaine du", "Catégorie", "Prévu"], [
      { "Semaine du": "32/12/2026", "Catégorie": "X", "Prévu": "10" },
      { "Semaine du": "15/12/2026", "Catégorie": "", "Prévu": "10" },
      { "Semaine du": "", "Catégorie": "", "Prévu": "" },
    ]);
    expect(r.rows).toEqual([]);
    expect(r.errors).toEqual(["Ligne 2 : Indiquez la semaine (une date valide de la semaine).", "Ligne 3 : Indiquez la catégorie (par exemple « Encaissements clients »)."]);
    expect(forecastImportRows(["Semaine"], []).missing).toEqual(["Catégorie", "Prévu"]);
  });
});
