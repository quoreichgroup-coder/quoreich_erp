import { describe, expect, it } from "vitest";
import { cyclesReady, forecastMonths, groupLimit, immediateCalls, leadExceedsCycle, preparationDays, shiftedDay, type PlanForecast, type PlanForecastCall } from "@/lib/maintenance-plan-forecast";

const call = (due: string | null, on: string | null = due): PlanForecastCall =>
  ({ due_date: due, due_counter: null, call_date: on, estimated: false, waiting_completion: false, cycles: ["Mensuel"] });
const forecast = (calls: PlanForecastCall[], over: Partial<PlanForecast> = {}): PlanForecast => ({ calls, more: false, months: 3, today: "2026-12-25", ...over });
const cycle = (interval: string) => ({ label: "", interval, unit: "month" as const, task_list_code: "" });

describe("prévision d'un plan", () => {
  it("compte les ordres créés dès la programmation", () => {
    expect(immediateCalls(forecast([call("2026-12-20", "2026-12-25"), call("2027-01-20", "2027-01-06"), call(null, null)]))).toBe(1);
  });
  it("montre les mois vides de la période, en passant l'année", () => {
    expect(forecastMonths(forecast([call("2027-01-05"), call("2027-01-25")]))).toEqual([
      { month: "2026-12", count: 0 }, { month: "2027-01", count: 2 }, { month: "2027-02", count: 0 }, { month: "2027-03", count: 0 }]);
  });
  it("arrête la frise au dernier appel listé quand la liste est coupée", () => {
    expect(forecastMonths(forecast([call("2026-12-28"), call("2027-01-04")], { more: true, months: 12 })).map((m) => m.month)).toEqual(["2026-12", "2027-01"]);
  });
  it("donne les jours pour préparer, comptés d'aujourd'hui quand l'ordre naît tout de suite", () => {
    expect(preparationDays(call("2027-01-26", "2027-01-20"), "2026-12-27")).toBe(6);
    expect(preparationDays(call("2026-12-30", "2026-12-01"), "2026-12-27")).toBe(3);
    expect(preparationDays(call("2026-12-20", "2026-12-20"), "2026-12-27")).toBe(0);
    expect(preparationDays(call(null, null), "2026-12-27")).toBeNull();
  });
  it("signale une avance plus longue que le cycle le plus court", () => {
    expect(leadExceedsCycle([cycle("1")], 30)).toBe(false);
    expect(leadExceedsCycle([cycle("1")], 31)).toBe(true);
    expect(leadExceedsCycle([cycle("12"), { ...cycle("1"), unit: "week" }], 14)).toBe(true);
    expect(leadExceedsCycle([cycle("")], 14)).toBe(false);
  });
  it("borne le regroupement au cycle le plus court", () => {
    const c = (interval: string, unit: "day" | "week" | "month") => ({ label: "", interval, unit, task_list_code: "" });
    expect(groupLimit([c("1", "week"), c("1", "month")])).toBe(6);
    expect(groupLimit([c("6", "month"), c("1", "month")])).toBe(27);
    expect(groupLimit([c("6", "month"), c("12", "month")])).toBe(30);
    expect(groupLimit([c("1", "day"), c("1", "month")])).toBe(0);
  });
  it("annonce le jour des travaux déplacé, et compte la préparation jusqu'à ce jour", () => {
    const moved = { ...call("2027-01-03", "2026-12-27"), planned_on: "2027-01-02" };
    expect(shiftedDay(moved, "2026-12-27")).toBe("2027-01-02");
    expect(preparationDays(moved, "2026-12-27")).toBe(6);
    expect(shiftedDay({ ...moved, planned_on: "2027-01-03" }, "2026-12-27")).toBeNull();
    expect(shiftedDay(moved, "2027-01-05")).toBeNull();
  });
  it("sans date connue, pas de frise", () => expect(forecastMonths(forecast([call(null)]))).toEqual([]));
  it("refuse un intervalle nul ou décimal, sauf au compteur", () => {
    expect(cyclesReady([cycle("3")], "time")).toBe(true);
    expect(cyclesReady([cycle("3"), cycle("")], "time")).toBe(false);
    expect(cyclesReady([cycle("1,5")], "time")).toBe(false);
    expect(cyclesReady([cycle("1,5")], "counter")).toBe(true);
  });
});
