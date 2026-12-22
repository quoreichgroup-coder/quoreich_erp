import { describe, expect, it } from "vitest";
import { hasCosts, hasValues, monthLabel, trendSeries, unratedHours, type MaintenanceTrendPoint } from "@/lib/maintenance-trends";

const point = (month: string, over: Partial<MaintenanceTrendPoint> = {}): MaintenanceTrendPoint => ({
  month, from: `${month}-01`, to: `${month}-28`, partial: false, backlog_orders: 2, created_orders: 1, closed_orders: 0,
  preventive_compliance_pct: null, preventive_due: 0, preventive_on_time: 0, preventive_skipped: 0, preventive_hours: 0, corrective_hours: 0,
  failures: 0, mttr_hours: null, mtbf_hours: null, availability_pct: null, availability_equipment_count: 0,
  costs: { labour: 0, parts: 0, services: 0, total: 0, labour_hours_without_rate: 0 }, ...over,
});

describe("tendances Maintenance", () => {
  it("garde null pour un mois sans donnée (jamais 0)", () => {
    const rows = trendSeries([point("2026-11"), point("2026-12", { availability_pct: 97.5, mttr_hours: 3 })]);
    expect(rows[0].availability).toBeNull();
    expect(rows[0].mttr).toBeNull();
    expect(rows[1].availability).toBe(97.5);
    expect(hasValues(rows, "availability")).toBe(true);
    expect(hasValues(rows, "compliance")).toBe(false);
  });
  it("convertit les montants texte de la base", () => {
    const rows = trendSeries([point("2026-12", { costs: { labour: "1500.00" as unknown as number, parts: 10, services: 0, total: 1510, labour_hours_without_rate: 2 } })]);
    expect(rows[0].labour).toBe(1500);
    expect(hasCosts(rows)).toBe(true);
    expect(unratedHours(rows)).toBe(2);
  });
  it("ne montre pas de coûts quand rien n'est constaté", () => {
    expect(hasCosts(trendSeries([point("2026-10"), point("2026-11")]))).toBe(false);
  });
  it("donne un libellé de mois localisé", () => {
    expect(monthLabel("2026-12", "fr-FR")).toMatch(/déc/);
    expect(monthLabel("2026-12", "en-GB")).toMatch(/Dec/);
  });
});
