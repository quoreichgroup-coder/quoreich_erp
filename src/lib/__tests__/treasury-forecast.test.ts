import { describe, expect, it } from "vitest";
import { forecastIssue, isInForecastHorizon, mondayOf, parseAmount, summarizeForecasts } from "@/lib/treasury-forecast";

describe("prévisions de trésorerie", () => {
  it("écarte les anciennes lignes invalides du récapitulatif comme la vue SQL", () => {
    const row = { week_start: "2026-11-23", category: "Taxes", direction: "inflow", amount_forecast: 1000 };
    expect(summarizeForecasts([row, { ...row, amount_forecast: -500 }, { ...row, amount_forecast: NaN }, { ...row, category: " " }], "2026-11-29"))
      .toEqual({ ins: 1000, outs: 0 });
  });
  it("refuse les dates impossibles et les montants ambigus", () => {
    const draft = { week: "2026-02-28", category: "Salaires", direction: "outflow" as const, amount: "100,50" };
    for (const week of ["2026-02-30", "2026-13-01", "0000-01-01"]) expect(forecastIssue({ ...draft, week })).toMatch(/semaine/);
    for (const amount of ["1e3", "0x10", "NaN", "1,234", "1.2.3", "-1", ""]) expect(forecastIssue({ ...draft, amount })).not.toBeNull();
    expect(Number.isNaN(parseAmount("1e3"))).toBe(true);
  });

  it("borne le récapitulatif aux treize semaines affichées", () => {
    expect(isInForecastHorizon("2026-11-23", "2026-11-29")).toBe(true);
    expect(isInForecastHorizon("2027-02-15", "2026-11-29")).toBe(true);
    expect(isInForecastHorizon("2027-02-22", "2026-11-29")).toBe(false);
    expect(isInForecastHorizon("2026-11-16", "2026-11-29")).toBe(false);
  });
  it("rattache une date au lundi de sa semaine", () => {
    expect(mondayOf("2026-11-28")).toBe("2026-11-23"); // samedi
    expect(mondayOf("2026-11-23")).toBe("2026-11-23"); // lundi
    expect(mondayOf("2026-11-29")).toBe("2026-11-23"); // dimanche
    expect(mondayOf("2027-01-01")).toBe("2026-12-28"); // changement d'année
  });

  it("contrôle la saisie avant l'enregistrement", () => {
    const ok = { week: "2026-12-01", category: "Encaissements clients", direction: "inflow" as const, amount: "1 250 000,50" };
    expect(forecastIssue(ok)).toBeNull();
    expect(parseAmount(ok.amount)).toBe(1_250_000.5);
    expect(forecastIssue({ ...ok, category: " " })).toMatch(/catégorie/);
    expect(forecastIssue({ ...ok, direction: "" })).toMatch(/encaissement ou décaissement/);
    expect(forecastIssue({ ...ok, amount: "0" })).toMatch(/positif/);
    expect(forecastIssue({ ...ok, week: "" })).toMatch(/semaine/);
  });
});
