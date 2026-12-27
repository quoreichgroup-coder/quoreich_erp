import { describe, expect, it } from "vitest";
import {
  CYCLE_PRESETS, capacityBasis, crewTurn, cycleFromDates, cyclePattern, simpleCycle, turnDates, withDown, cycleHours, cycleIndex, formatCycle, isUnavailable, overlappingMembers, parseCycle,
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

describe("montée et descente au choix (V508)", () => {
  const c = { work: 7, rest: 7, hours: 12 };
  it("propose la descente et la montée suivante depuis n'importe quel jour de la semaine", () => {
    expect(turnDates("2026-12-31", c)).toEqual({ up: "2026-12-31", down: "2027-01-06", next: "2027-01-14" }); // jeudi
  });
  it("déduit le cycle des trois dates, et le refuse quand elles se croisent", () => {
    expect(cycleFromDates({ up: "2026-12-31", down: "2027-01-09", next: "2027-01-14" }, 11)).toEqual({ work: 10, rest: 4, hours: 11 });
    expect(cyclePattern({ work: 2, rest: 1, hours: 12 })).toEqual([12, 12, 0]);
    expect(cycleFromDates({ up: "2027-01-05", down: "2027-01-04", next: "2027-01-10" }, 12)).toBeNull();
    expect(cycleFromDates({ up: "2027-01-05", down: "2027-01-08", next: "2027-01-08" }, 12)).toBeNull();
    expect(cycleFromDates({ up: "2027-01-05", down: "2027-01-08", next: "" }, 12)).toBeNull();
    expect(cycleFromDates({ up: "2027-01-05", down: "2027-01-08", next: "2027-01-10" }, 0)).toBeNull();
  });
  it("garde la durée du repos quand la descente change", () => {
    expect(withDown(c, "2026-12-31", "2027-01-09")).toEqual({ work: 10, rest: 7, hours: 12 });
    expect(withDown(c, "2026-12-31", "2026-12-30")).toBeNull();
  });
  it("ne traite en dates que les cycles simples", () => {
    expect(simpleCycle([12, 12, 0])).toEqual({ work: 2, rest: 1, hours: 12 });
    expect(simpleCycle([12, 8, 0])).toBeNull();
    expect(simpleCycle([12, 0, 12, 0])).toBeNull();
    expect(simpleCycle([0, 12])).toBeNull();
  });
  it("dit où en est l'équipe, y compris avant la première montée", () => {
    const p = cyclePattern(c);
    expect(crewTurn(p, "2026-12-31", "2027-01-06")).toEqual({ on: true, until: "2027-01-06" });
    expect(crewTurn(p, "2026-12-31", "2027-01-07")).toEqual({ on: false, until: "2027-01-14" });
    expect(crewTurn(p, "2026-12-31", "2026-12-30")).toEqual({ on: false, until: "2026-12-31" });
    expect(crewTurn([10], "2026-12-31", "2027-01-07")).toBeNull();
  });
});
