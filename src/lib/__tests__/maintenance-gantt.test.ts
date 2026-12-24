import { describe, expect, it } from "vitest";
import { MAX_WINDOW_DAYS, durationDays, extendWindow, ganttTicks, ganttWidthPct } from "@/lib/maintenance-gantt";

describe("échelle du Gantt", () => {
  it("un repère par jour, par semaine, au premier du mois, au premier du trimestre", () => {
    expect(ganttTicks("2026-12-28", 10, "day")).toHaveLength(10);
    expect(ganttTicks("2026-12-28", 28, "week").map((t) => t.offset)).toEqual([0, 7, 14, 21]);
    expect(ganttTicks("2026-12-28", 40, "month").map((t) => t.day)).toEqual(["2026-12-28", "2027-01-01", "2027-02-01"]);
    expect(ganttTicks("2026-12-28", 120, "quarter").map((t) => t.day)).toEqual(["2026-12-28", "2027-01-01", "2027-04-01"]);
  });
  it("la loupe agrandit de moitié par cran et reste bornée", () => {
    expect(ganttWidthPct(0)).toBe(100);
    expect(ganttWidthPct(1)).toBe(150);
    expect(ganttWidthPct(-3)).toBe(100);
    expect(ganttWidthPct(99)).toBe(ganttWidthPct(6));
  });
});

describe("extension de la fenêtre", () => {
  it("« Période suivante » garde le début, « Période précédente » le recule", () => {
    expect(extendWindow("2026-12-28", 28, "after", "week")).toEqual({ from: "2026-12-28", days: 35 });
    expect(extendWindow("2026-12-28", 28, "before", "week")).toEqual({ from: "2026-12-21", days: 35 });
  });
  it("refuse de dépasser la fenêtre que la base accepte", () => {
    expect(extendWindow("2026-12-28", MAX_WINDOW_DAYS, "after", "day")).toBeNull();
    expect(extendWindow("2026-12-28", 100, "after", "quarter")).toBeNull();
    expect(extendWindow("2026-12-28", 96, "after", "quarter")).toEqual({ from: "2026-12-28", days: 187 });
  });
});

describe("durée", () => {
  it("bornes comprises, un jour sans fin, rien sans début", () => {
    expect(durationDays("2026-12-28", "2026-12-30")).toBe(3);
    expect(durationDays("2026-12-28", null)).toBe(1);
    expect(durationDays(null, null)).toBeNull();
  });
});

import { ganttGroups, ganttSituation, isoWeek, loadLevel, segmentLoads, weekendOffsets } from "@/lib/maintenance-gantt";

describe("Gantt : frise, situations et charge par période", () => {
  it("numérote les semaines selon ISO 8601", () => {
    expect(isoWeek("2026-12-24")).toBe(52);
    expect(isoWeek("2027-01-03")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
  });
  it("groupe l'échelle par mois, ou par année au mois et au trimestre", () => {
    expect(ganttGroups("2026-12-30", 5, "day")).toEqual([{ offset: 0, span: 2, day: "2026-12-30" }, { offset: 2, span: 3, day: "2027-01-01" }]);
    expect(ganttGroups("2026-12-30", 5, "month").map((g) => g.span)).toEqual([2, 3]);
    expect(ganttGroups("2026-11-30", 5, "month")).toHaveLength(1);
  });
  it("repère les samedis et dimanches", () => {
    expect(weekendOffsets("2026-12-24", 7)).toEqual([2, 3]);
  });
  it("regroupe la charge par période de l'échelle", () => {
    const days = [{ day: "2026-12-24", capacity: 8, load: 4 }, { day: "2026-12-25", capacity: 8, load: 10 }, { day: "2026-12-31", capacity: 8, load: 1 }];
    expect(segmentLoads(days, "2026-12-24", 14, [{ offset: 0 }, { offset: 7 }])).toEqual([
      { offset: 0, span: 7, load: 14, capacity: 16 }, { offset: 7, span: 7, load: 1, capacity: 8 }]);
  });
  it("classe un ordre : en retard d'abord, sinon selon son statut", () => {
    expect(ganttSituation({ status: "released", planned_start: "2026-12-01", planned_end: "2026-12-02" }, "2026-12-24")).toBe("late");
    expect(ganttSituation({ status: "in_progress", planned_start: "2026-12-24", planned_end: null }, "2026-12-24")).toBe("in_progress");
    expect(ganttSituation({ status: "draft", planned_start: "2026-12-26", planned_end: null }, "2026-12-24")).toBe("draft");
  });
  it("gradue la charge d'un poste", () => {
    expect([loadLevel(0, 8), loadLevel(4, 8), loadLevel(7, 8), loadLevel(9, 8)]).toEqual(["none", "ok", "full", "over"]);
  });
});
