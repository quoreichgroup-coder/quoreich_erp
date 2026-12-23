import { describe, expect, it } from "vitest";
import { costBars, isOverloaded, loadBars, paretoBars, technicianBars } from "@/lib/maintenance-charts";
import type { MaintenanceCostRow, MaintenanceParetoRow } from "@/lib/maintenance";

const pareto = (n: number): MaintenanceParetoRow[] => Array.from({ length: n }, (_, i) => ({ code: `C${i}`, label: `Cause ${i}`, events: n - i, hours: i, cumulative_pct: (i + 1) * 5 }));
const cost = (number: string, planned: number, actual: number) => ({ id: number, number, title: "x", planned_total: planned, actual_total: actual } as unknown as MaintenanceCostRow);

describe("graphes de suivi", () => {
  it("Pareto : garde l'ordre et le cumul de la base, borne à dix et rend le total", () => {
    const { bars, total } = paretoBars(pareto(13));
    expect(total).toBe(13);
    expect(bars).toHaveLength(10);
    expect(bars.map((b) => b.code).slice(0, 3)).toEqual(["C0", "C1", "C2"]);
    expect(bars[1]).toMatchObject({ events: 12, cumulative: 10 });
    expect(paretoBars([])).toEqual({ total: 0, bars: [] });
  });

  it("coûts : les plus gros réels d'abord, puis le prévu ; un ordre sans coût n'est pas tracé", () => {
    const { bars, total } = costBars([cost("A", 10, 0), cost("B", 5, 80), cost("C", 0, 0), cost("D", 30, 0), cost("E", 1, 80)]);
    expect(total).toBe(4);
    expect(bars.map((b) => b.number)).toEqual(["B", "E", "D", "A"]);
    expect(costBars(Array.from({ length: 14 }, (_, i) => cost(`N${i}`, 1, i + 1))).bars).toHaveLength(10);
  });

  it("charge : totaux par poste, jours en surcharge, taux inconnu sans capacité", () => {
    const bars = loadBars([
      { work_center_id: "1", code: "MEC", name: "Mécanique", days: [{ day: "d1", capacity: 8, load: 10 }, { day: "d2", capacity: 8, load: 2 }] },
      { work_center_id: "2", code: "ELE", name: "Électricité", days: [{ day: "d1", capacity: 8, load: 4.5 }] },
      { work_center_id: "3", code: "EXT", name: "Sous-traitance", days: [{ day: "d1", capacity: 0, load: 3 }] },
      { work_center_id: "4", code: "VID", name: "Vide", days: [] },
    ]);
    expect(bars[0]).toMatchObject({ capacity: 16, load: 12, overDays: 1, rate: 75 });
    expect(isOverloaded(bars[0])).toBe(true);
    expect(isOverloaded(bars[1])).toBe(false);
    expect(bars[2]).toMatchObject({ rate: null, overDays: 1 });
    expect(isOverloaded(bars[3])).toBe(false);
  });

  it("techniciens : totaux décroissants, sans les lignes à zéro", () => {
    const { bars, total } = technicianBars([
      { technician_id: "a", name: "Awa", attributed: true, hours: [1, 2], total: 3 },
      { technician_id: null, name: "Équipe de nuit", attributed: false, hours: [6, 0], total: 6 },
      { technician_id: "c", name: "Issa", attributed: true, hours: [0, 0], total: 0 },
    ]);
    expect(total).toBe(2);
    expect(bars.map((b) => b.name)).toEqual(["Équipe de nuit", "Awa"]);
    expect(bars[0].attributed).toBe(false);
  });
});
