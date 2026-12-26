import { describe, expect, it } from "vitest";
import {
  CYCLE_PRESETS, capacityBasis, cycleHours, cycleIndex, formatCycle, isUnavailable, overlappingMembers, parseCycle,
} from "@/lib/maintenance-crews";

describe("cycle de rotation (E6)", () => {
  const fourteen = [...Array(14).fill(12), ...Array(14).fill(0)];

  it("lit « 14x12, 14x0 » et la liste simple, virgule décimale comprise", () => {
    expect(parseCycle("14x12, 14x0")).toEqual(fourteen);
    expect(parseCycle("12, 12, 0, 0")).toEqual([12, 12, 0, 0]);
    expect(parseCycle("5×7,5 ; 2x0")).toEqual([7.5, 7.5, 7.5, 7.5, 7.5, 0, 0]);
  });

  it("refuse un cycle sans jour travaillé, des heures hors 0–24, plus de 366 jours ou une saisie libre", () => {
    expect(parseCycle("14x0")).toBeNull();
    expect(parseCycle("2x25")).toBeNull();
    expect(parseCycle("367x8")).toBeNull();
    expect(parseCycle("jour, nuit")).toBeNull();
    expect(parseCycle("")).toBeNull();
  });

  it("reformate un cycle pour le modifier", () => {
    expect(formatCycle(fourteen)).toBe("14x12, 14x0");
    expect(parseCycle(formatCycle([7.5, 7.5, 0]))).toEqual([7.5, 7.5, 0]);
  });

  it("place un jour dans le cycle, y compris avant le premier jour et à cheval sur deux mois", () => {
    expect(cycleIndex("2027-01-05", "2027-01-05", 28)).toBe(0);
    expect(cycleIndex("2027-01-04", "2027-01-05", 28)).toBe(27);
    expect(cycleIndex("2027-02-02", "2027-01-05", 28)).toBe(0);
    expect(cycleHours(fourteen, "2027-01-05", "2027-01-18")).toBe(12);
    expect(cycleHours(fourteen, "2027-01-05", "2027-01-19")).toBe(0);
    // Passage à l'heure d'été sans effet : le calcul se fait en jours civils.
    expect(cycleIndex("2027-03-29", "2027-03-27", 4)).toBe(2);
  });
});

describe("disponibilité (E6)", () => {
  it("avertit pour absent, repos et férié seulement", () => {
    expect(["absent", "rest", "holiday"].every(isUnavailable)).toBe(true);
    expect(["work", "partial", "unknown", undefined, null].some(isUnavailable)).toBe(false);
  });

  it("repère une personne saisie deux fois sur des périodes qui se chevauchent", () => {
    expect(overlappingMembers([
      { employee_id: "a", valid_from: "2027-01-01", valid_to: "2027-01-31" },
      { employee_id: "a", valid_from: "2027-02-01", valid_to: null },
      { employee_id: "b", valid_from: "2027-01-01", valid_to: null },
    ])).toEqual([]);
    expect(overlappingMembers([
      { employee_id: "a", valid_from: "2027-01-01", valid_to: null },
      { employee_id: "a", valid_from: "2027-06-01", valid_to: "2027-06-30" },
    ])).toEqual(["a"]);
  });
});

describe("rotations et capacité (V505)", () => {
  it("propose des cycles que la saisie sait lire, et les rend à l'identique", () => {
    for (const p of CYCLE_PRESETS) expect(formatCycle(parseCycle(p)!)).toBe(p);
  });
  it("dit ce que suit la capacité : équipes et cycles, sinon le calendrier du poste", () => {
    const seven = parseCycle("7x12, 7x0");
    const text = capacityBasis({ hours_per_day: 8, headcount: 1, crews: [
      { code: "A", name: "Équipe A", day_hours: seven, headcount: 3, members: 0 }, { code: "B", name: "Équipe B", day_hours: null, headcount: 5, members: 2 }] });
    expect(text).toContain("Équipe A, 3 pers.");
    expect(text).toContain("Équipe B, 2 pers., calendrier du poste");
    expect(capacityBasis({ hours_per_day: 7.5, headcount: 2, crews: [] })).toBe("2 pers. × 7,5 h, calendrier du poste (sans rotation)");
    expect(capacityBasis({})).toBe("");
  });
});
