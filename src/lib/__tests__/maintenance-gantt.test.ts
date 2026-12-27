import { describe, expect, it } from "vitest";
import {
  calendarPeriod, durationDays, extendWindow, ganttGroups, ganttSituation, ganttTicks, isoWeek, loadLevel, openingWindow, periodFigures, personLoads, segmentLoads, stateBands, timelineRem, weekendOffsets,
} from "@/lib/maintenance-gantt";

describe("périodes du Gantt", () => {
  it("une échelle est une période du calendrier, du lundi, du premier du mois, du trimestre ou du semestre", () => {
    expect(calendarPeriod("2026-12-25", "week")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(calendarPeriod("2026-12-27", "week")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(calendarPeriod("2028-02-10", "month")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(calendarPeriod("2026-12-25", "quarter")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(calendarPeriod("2026-12-25", "half")).toEqual({ from: "2026-07-01", to: "2026-12-31" });
  });
  it("à l'ouverture, au moins deux semaines sont devant soi", () => {
    expect(openingWindow("2026-12-10")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(openingWindow("2026-12-25")).toEqual({ from: "2026-12-01", to: "2027-01-31" });
    // Un semestre de plus dépasserait la limite de la base : la période reste seule.
    expect(openingWindow("2026-12-25", "half")).toEqual({ from: "2026-07-01", to: "2026-12-31" });
  });
  it("« Période suivante » garde le début, « Période précédente » garde la fin, jamais plus de six mois", () => {
    const month = { from: "2026-12-01", to: "2026-12-31" };
    expect(extendWindow(month, "after", "month")).toEqual({ from: "2026-12-01", to: "2027-01-31" });
    expect(extendWindow(month, "before", "month")).toEqual({ from: "2026-11-01", to: "2026-12-31" });
    expect(extendWindow({ from: "2026-10-01", to: "2026-12-31" }, "after", "quarter")).toEqual({ from: "2026-10-01", to: "2027-03-31" });
    expect(extendWindow({ from: "2026-07-01", to: "2026-12-31" }, "after", "half")).toBeNull();
  });
  it("découpe la période : jours, semaines du lundi, mois", () => {
    expect(ganttTicks("2026-12-01", 31, "month")).toHaveLength(31);
    expect(ganttTicks("2026-10-01", 92, "quarter").slice(0, 3).map((t) => t.day)).toEqual(["2026-10-01", "2026-10-05", "2026-10-12"]);
    expect(ganttTicks("2026-07-01", 184, "half").map((t) => t.day.slice(5, 7))).toEqual(["07", "08", "09", "10", "11", "12"]);
  });
  it("la frise s'allonge avec les périodes et la loupe, dans des bornes", () => {
    expect(timelineRem(62, "month", 0)).toBeGreaterThan(timelineRem(31, "month", 0));
    expect(timelineRem(31, "month", 1)).toBeCloseTo(timelineRem(31, "month", 0) * 1.5, 0);
    expect(timelineRem(7, "week", 99)).toBe(timelineRem(7, "week", 4));
  });
});

describe("durée", () => {
  it("bornes comprises, un jour sans fin, rien sans début", () => {
    expect(durationDays("2026-12-28", "2026-12-30")).toBe(3);
    expect(durationDays("2026-12-28", null)).toBe(1);
    expect(durationDays(null, null)).toBeNull();
  });
});


describe("Gantt : frise, situations et charge par période", () => {
  it("numérote les semaines selon ISO 8601", () => {
    expect(isoWeek("2026-12-24")).toBe(52);
    expect(isoWeek("2027-01-03")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
  });
  it("groupe la frise par mois, ou par année au semestre", () => {
    expect(ganttGroups("2026-12-30", 5, "month")).toEqual([{ offset: 0, span: 2, day: "2026-12-30" }, { offset: 2, span: 3, day: "2027-01-01" }]);
    expect(ganttGroups("2026-12-30", 5, "half").map((g) => g.span)).toEqual([2, 3]);
    expect(ganttGroups("2026-11-30", 5, "half")).toHaveLength(1);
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
    expect([loadLevel(0, 8), loadLevel(4, 8), loadLevel(7, 8), loadLevel(9, 8), loadLevel(8, 8), loadLevel(9, null), loadLevel(1, 0)]).toEqual(["none", "under", "ok", "over", "ok", "none", "over"]);
    // Seuil bas propre à la société.
    expect([loadLevel(7, 8, 90), loadLevel(4, 8, 50)]).toEqual(["under", "ok"]);
  });
  it("présence inconnue d'une personne : jamais comptée comme zéro", () => {
    const person = { id: "p", name: "Awa", in_crew: true, days: [{ day: "2026-12-24", capacity: 8, load: 4 }, { day: "2026-12-25", capacity: null, load: 2 }] };
    expect(personLoads(person, "2026-12-24", 2, [{ offset: 0 }, { offset: 1 }]).map((s) => s.capacity)).toEqual([8, null]);
    expect(personLoads(person, "2026-12-24", 2, [{ offset: 0 }])[0]).toMatchObject({ load: 6, capacity: 8 });
  });
  it("indicateurs : sommes par colonne, taux du total, un ordre compté une fois au total", () => {
    const f = periodFigures({ centers: [{ days: [{ day: "2026-12-24", capacity: 8, load: 4 }, { day: "2026-12-25", capacity: 0, load: 2 }] }],
      orders: [{ planned_start: "2026-12-24", planned_end: "2026-12-25" }, { planned_start: null, planned_end: null }],
      shutdowns: [{ start_date: "2026-12-25", end_date: "2026-12-30", status: "planned" }, { start_date: "2026-12-24", end_date: "2026-12-24", status: "cancelled" }],
      from: "2026-12-24", total: 2, ticks: [{ offset: 0 }, { offset: 1 }] });
    expect(f.columns.map((c) => [c.orders, c.load, c.rate, c.stopped])).toEqual([[1, 4, 50, 0], [1, 2, null, 1]]);
    expect(f.total).toMatchObject({ orders: 1, load: 6, capacity: 8, rate: 75, stopped: 1 });
  });
});

describe("travail et repos sur le Gantt (V508)", () => {
  const d = (day: string, state: "work" | "rest" | "holiday", hours: number) => ({ day, state, hours });
  it("réunit les jours consécutifs de même état", () => {
    expect(stateBands([d("2027-01-01", "holiday", 0), d("2027-01-02", "work", 12), d("2027-01-03", "work", 12), d("2027-01-04", "rest", 0)], "2027-01-01"))
      .toMatchObject([{ state: "holiday", offset: 0, span: 1 }, { state: "work", offset: 1, span: 2, from: "2027-01-02", to: "2027-01-03", hours: 12 }, { state: "rest", offset: 3, span: 1 }]);
  });
  it("dit pourquoi une colonne est vide, et se tait dès qu'un jour est travaillé ou inconnu", () => {
    const day = (iso: string, state?: "work" | "rest" | "absent" | "outside") => ({ day: iso, capacity: state === "work" ? 12 : state === "outside" ? null : 0, load: 0, state });
    const off = (a: Parameters<typeof day>[1], b: Parameters<typeof day>[1]) =>
      personLoads({ id: "p", name: "Awa", in_crew: true, days: [day("2027-01-01", a), day("2027-01-02", b)] }, "2027-01-01", 2, [{ offset: 0 }])[0].off;
    expect(off("absent", "absent")).toBe("absent");
    expect(off("absent", "rest")).toBe("rest");
    expect(off("rest", "work")).toBeNull();
    expect(off("rest", "outside")).toBeNull();
    expect(off(undefined, undefined)).toBeNull();
  });
});
