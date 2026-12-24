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
