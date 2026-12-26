import { describe, expect, it } from "vitest";
import { changeSpan, EMPTY_SPAN, orderSteps, readTime, releaseVerdict, type ReleaseFinding } from "@/lib/maintenance-release";

const order = (status: string, operations = 1, settled = false) => ({ status, operations: Array.from({ length: operations }, () => ({})),
  financially_closed_at: settled ? "2027-01-10T08:00:00Z" : null }) as never;
const states = (o: never) => orderSteps(o).map((s) => `${s.key}:${s.state}`);

describe("fil d'étapes de l'ordre", () => {
  it("brouillon sans opération : la préparation est l'étape en cours", () => {
    expect(states(order("draft", 0))).toEqual(["created:done", "prepared:current", "released:todo", "started:todo", "closed:todo", "settled:todo"]);
  });
  it("brouillon préparé : la libération est l'étape en cours", () => {
    expect(states(order("draft"))[2]).toBe("released:current");
  });
  it("ordre libéré sans opération lue : la préparation reste franchie", () => {
    expect(states(order("released", 0)).slice(0, 4)).toEqual(["created:done", "prepared:done", "released:done", "started:current"]);
  });
  it("clôture technique puis solde", () => {
    expect(states(order("technically_closed")).slice(4)).toEqual(["closed:done", "settled:current"]);
    expect(states(order("technically_closed", 1, true)).every((s) => s.endsWith(":done"))).toBe(true);
  });
  it("ordre annulé : ce qui était franchi, puis « Annulé »", () => {
    expect(states(order("cancelled", 0))).toEqual(["created:done", "cancelled:current"]);
  });
});

describe("constats avant libération", () => {
  const f = (check: string, mode: "warn" | "block"): ReleaseFinding => ({ check: check as ReleaseFinding["check"], mode, message: check });
  it("sépare ce qui bloque de ce qui avertit", () => {
    const v = releaseVerdict([f("dates", "warn"), f("assignee", "block"), f("parts", "warn")]);
    expect(v.blocked.map((x) => x.check)).toEqual(["assignee"]);
    expect(v.warnings.map((x) => x.check)).toEqual(["dates", "parts"]);
  });
  it("aucun constat : rien ne bloque, rien n'avertit", () => {
    expect(releaseVerdict([])).toEqual({ blocked: [], warnings: [] });
  });
});

describe("durée réelle calculée", () => {
  const vide = { span: EMPTY_SPAN, typed: null, date: "" };
  const saisi = changeSpan(vide, { start: "2026-12-26T22:00", end: "2026-12-27T01:30", remaining: "" });
  it("début et fin choisis : durée et date se remplissent, même après minuit", () => {
    expect(saisi.date).toBe("2026-12-26");
    expect(readTime(saisi, false)).toMatchObject({ hours: 3.5, computed: true });
    // La base calcule la même durée : elle n'est pas envoyée.
    expect(readTime(saisi, false).payload).not.toHaveProperty("hours");
  });
  it("pause : la durée se corrige à la baisse, au-delà du temps écoulé elle avertit, et se recalcule si la fin change", () => {
    expect(readTime({ ...saisi, typed: "3" }, false).payload).toMatchObject({ hours: 3 });
    expect(readTime({ ...saisi, typed: "4" }, false)).toMatchObject({ hours: 4, tooLong: true });
    const plusTard = changeSpan({ ...saisi, typed: "3" }, { ...saisi.span, end: "2026-12-27T02:00" });
    expect(readTime(plusTard, false).hours).toBe(4);
  });
  it("fin avant le début, ou rien : refusé ; sans début ni fin, la durée se tape ; terminé sans temps vaut zéro", () => {
    expect(readTime(changeSpan(saisi, { ...saisi.span, end: "2026-12-26T21:00" }), false).payload).toBeNull();
    expect(readTime(vide, false).payload).toBeNull();
    expect(readTime({ ...vide, typed: "1,5" }, false).payload).toMatchObject({ hours: 1.5, work_date: null });
    expect(readTime(vide, true).hours).toBe(0);
  });
});
