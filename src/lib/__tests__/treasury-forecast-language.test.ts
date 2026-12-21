import { describe, expect, it } from "vitest";
import en from "@/i18n/locales/en/treasury.json";
import fr from "@/i18n/locales/fr/treasury.json";
import { forecastImportRows } from "@/lib/treasury-forecast";

/* L'export des prévisions sert de modèle d'import : il doit se relire dans chaque langue de l'interface. */
describe.each([["fr", fr], ["en", en]] as const)("prévisions exportées en %s", (_langue, t) => {
  const title = (s: string) => s.replace("{{currency}}", "XOF");
  const headers = [t.forecast.week_of, t.forecast.category, t.common.direction, title(t.forecast.planned_in), title(t.forecast.actual_in), t.forecast.notes];
  const record = (direction: string) => Object.fromEntries(headers.map((h, i) => [h, ["21/12/2026", "Loyers", direction, "150000", "", "note"][i]]));

  it("se réimportent sans perte, sens compris", () => {
    const r = forecastImportRows(headers, [record(t.forecast.inflow), record(t.forecast.outflow)]);
    expect(r.missing).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.week_start, x.category, x.direction, x.amount_forecast, x.notes])).toEqual([
      ["2026-12-21", "Loyers", "inflow", 150000, "note"], ["2026-12-21", "Loyers", "outflow", 150000, "note"]]);
  });
});
