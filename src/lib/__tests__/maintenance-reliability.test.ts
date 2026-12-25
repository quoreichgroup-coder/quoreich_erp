import { describe, expect, it } from "vitest";
import { availabilityGaps, costBridge, criticalityMatrix, criticalityOf, downtimeRanking, targetValid } from "@/lib/maintenance-reliability";
import type { MaintenanceCostRow, MaintenanceReliability } from "@/lib/maintenance";

type Row = MaintenanceReliability["equipment"][number];
const eq = (code: string, criticality: string | null, failures: number, downtime: number, availability: number | null) =>
  ({ equipment_id: code, equipment_code: code, equipment_name: code, criticality, failures, downtime_hours: downtime, availability_pct: availability }) as unknown as Row;

describe("fiabilité", () => {
  it("criticité : le plus haut niveau, seulement quand tout est répondu", () => {
    expect(criticalityOf({ safety: "low", cost: "high" }, ["safety", "cost"])).toBe("high");
    expect(criticalityOf({ safety: "low", cost: "" }, ["safety", "cost"])).toBeNull();
    // Une conséquence désactivée ne compte pas, même avec une ancienne réponse.
    expect(criticalityOf({ safety: "medium", cost: "high" }, ["safety"])).toBe("medium");
    expect(criticalityOf({}, [])).toBeNull();
  });

  it("matrice, arrêts et écarts : rien d'inventé pour un équipement sans donnée", () => {
    const rows = [eq("A", "high", 5, 12, 80), eq("B", "low", 0, 0, null), eq("C", null, 1, 30, 97)];
    const m = criticalityMatrix(rows);
    expect(m.map((r) => r.level)).toEqual(["high", "medium", "low"]);
    expect(m[0].cells[3].equipment.map((e) => e.equipment_code)).toEqual(["A"]);
    expect(m.flatMap((r) => r.cells).flatMap((c) => c.equipment)).toHaveLength(2);
    expect(downtimeRanking(rows).map((r) => r.equipment_code)).toEqual(["C", "A"]);
    expect(availabilityGaps(rows, 90).map((g) => [g.row.equipment_code, g.gap])).toEqual([["A", -10], ["C", 7]]);
  });

  it("du prévu au réel : les écarts par nature bouclent sur le réel", () => {
    const order = { planned: { labour: 10, parts: 20, services: 0 }, actual: { labour: 15, parts: 12, services: 4 }, planned_total: 30, actual_total: 31 } as unknown as MaintenanceCostRow;
    const steps = costBridge([order, order], { planned: "", labour: "", parts: "", services: "", actual: "" });
    expect(steps.map((s) => s.amount)).toEqual([60, 10, -16, 8, 62]);
    expect(steps[0].amount + steps[1].amount + steps[2].amount + steps[3].amount).toBe(steps[4].amount);
  });

  it("objectifs : vide permis, bornes de la base", () => {
    expect([targetValid("compliance", null), targetValid("compliance", 100), targetValid("compliance", 101), targetValid("cost_ratio", 120), targetValid("availability", 0), targetValid("schedule", NaN)])
      .toEqual([true, true, false, true, false, false]);
  });
});
