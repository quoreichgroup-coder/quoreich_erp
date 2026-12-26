import { describe, expect, it } from "vitest";
import { linkPath, parseLag } from "@/lib/maintenance-order-links";
import { unplannedLines, type IssueStock } from "@/lib/maintenance-pick-list";
import { dayOverload, personTotals, weekTotals, type PersonDay, type WeekDay } from "@/lib/maintenance-week";

const day = (x: Partial<WeekDay>): WeekDay => ({ day: "2027-01-11", available: 0, planned: 0, done: 0, operations: 0, operations_done: 0, actual: 0, extra: 0, ...x });
const person = (x: Partial<PersonDay>): PersonDay => ({ day: "2027-01-11", state: "work", capacity: 8, planned: 0, actual: 0, ...x });

describe("semaine des ressources", () => {
  it("additionne et rapporte ; un taux sans base reste nul", () => {
    const total = weekTotals([day({ available: 16, planned: 12, done: 9, actual: 10, extra: 1 }), day({ available: 16, planned: 4, done: 3, actual: 2, extra: 2 })]);
    expect(total).toMatchObject({ available: 32, planned: 16, load: 50, completed: 75, unplanned: 25 });
    expect(weekTotals([day({ actual: 0 })])).toMatchObject({ load: null, completed: null, unplanned: null });
  });
  it("signale plus de travail que de présence, jamais une présence inconnue", () => {
    expect(dayOverload(person({ planned: 9 }))).toBe(true);
    expect(dayOverload(person({ planned: 8 }))).toBe(false);
    expect(dayOverload(person({ planned: 2, capacity: 0, state: "rest" }))).toBe(true);
    expect(dayOverload(person({ planned: 9, capacity: null, state: "unknown" }))).toBe(false);
    expect(personTotals({ id: "a", name: "A", in_crew: true, days: [person({ planned: 3 }), person({ planned: 1, capacity: null })] })).toEqual({ capacity: 8, planned: 4, actual: 0 });
  });
});

describe("relations entre ordres", () => {
  it("décalage : entier de 0 à 365, vide = 0", () => {
    expect([" ", "3", "365", "366", "1,5", "-1", "x"].map(parseLag)).toEqual([0, 3, 365, null, null, null, null]);
  });
  it("le tracé part de la fin ou du début, et arrive toujours au début du suivant", () => {
    const a = { left: 0, right: 100, y: 10 }, b = { left: 160, right: 200, y: 50 };
    expect(linkPath("finish_start", a, b)).toMatch(/^M100,10 .*H160$/);
    expect(linkPath("start_start", a, b)).toMatch(/^M0,10 .*H160$/);
    expect(linkPath("finish_start", b, a)).toMatch(/^M200,50 .*H0$/);
  });
});

it("sortie non prévue : rien d'incomplet ni au-delà du stock", () => {
  const items = [{ id: "i", code: "J", name: "Joint", unit: "U", tracking_mode: "none", on_hand: 4, reserved: 0 }] as IssueStock[];
  expect(unplannedLines([{ item: "i", quantity: "2" }], items)).toEqual([{ item_id: "i", quantity: 2 }]);
  expect(unplannedLines([{ item: "i", quantity: "5" }], items)).toBeNull();
  expect(unplannedLines([{ item: "", quantity: "" }], items)).toBeNull();
});
