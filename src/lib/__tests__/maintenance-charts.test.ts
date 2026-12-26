import { describe, expect, it } from "vitest";
import { centerOperations, costBars, isOverloaded, loadBars, loadColumns, technicianBars } from "@/lib/maintenance-charts";
import type { MaintenanceCostRow, MaintenancePlanningOrder } from "@/lib/maintenance";

const cost = (number: string, planned: number, actual: number) => ({ id: number, number, title: "x", planned_total: planned, actual_total: actual } as unknown as MaintenanceCostRow);

describe("graphes de suivi", () => {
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
    expect(bars[0]).toMatchObject({ capacity: 16, load: 12, overDays: 1, rate: 75, peak: { day: "d1", load: 10, capacity: 8 } });
    expect(bars[3].peak).toBeNull();
    expect(isOverloaded(bars[0])).toBe(true);
    expect(isOverloaded(bars[1])).toBe(false);
    expect(bars[2]).toMatchObject({ rate: null, overDays: 1 });
    expect(isOverloaded(bars[3])).toBe(false);
  });

  it("charge dans le temps : par jour, puis par semaine au-delà de deux mois", () => {
    const days = (n: number) => Array.from({ length: n }, (_, i) => ({ day: new Date(Date.UTC(2026, 11, 7 + i)).toISOString().slice(0, 10), capacity: 8, load: 1 }));
    expect(loadColumns(days(62))).toMatchObject({ weekly: false, rows: { length: 62 } });
    const weekly = loadColumns(days(63));
    expect(weekly.weekly).toBe(true);
    expect(weekly.rows).toHaveLength(9);
    expect(weekly.rows[0]).toEqual({ day: "2026-12-07", load: 7, capacity: 56 });
  });

  it("opérations d'un poste : celles de la période par jour, puis celles sans jour", () => {
    const op = (id: string, center: string, day: string | null) => ({ id, description: id, work_center_id: center, scheduled_on: day, planned_hours: 2 });
    const order = { id: "o", number: "OT-1", title: "x", status: "released", operations: [op("a", "1", null), op("b", "1", "2026-12-08"), op("c", "2", "2026-12-07"), op("d", "1", "2027-02-01"), op("e", "1", "2026-12-07")] } as unknown as MaintenancePlanningOrder;
    const center = { work_center_id: "1", code: "MEC", name: "M", days: [{ day: "2026-12-07", capacity: 8, load: 2 }, { day: "2026-12-08", capacity: 8, load: 2 }] };
    expect(centerOperations([order], center).map((o) => o.key)).toEqual(["e", "b", "a"]);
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
