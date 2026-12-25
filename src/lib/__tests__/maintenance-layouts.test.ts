import { beforeEach, describe, expect, it } from "vitest";
import { readGridPrefs, writeGridPrefs } from "@/lib/maintenance-grid";
import { layoutKey, openingStep, readDefinition, sameDefinition, SYSTEM_LAYOUT } from "@/lib/maintenance-layouts";

describe("dispositions nommées", () => {
  beforeEach(() => window.localStorage.clear());

  it("relit une définition abîmée sans jamais bloquer la liste", () => {
    expect(readDefinition(null)).toEqual(SYSTEM_LAYOUT);
    expect(readDefinition({ order: "x", hidden: [1, "a"], widths: { a: 5, b: 9000, c: "12" }, sorts: [{ key: "a", direction: "up" }, { key: "b", direction: "asc" }],
      filters: { a: { text: " " }, b: { text: 4 }, c: { text: "EQ" } } }))
      .toEqual({ order: null, hidden: ["a"], widths: { a: 60, b: 800 }, sorts: [{ key: "b", direction: "asc" }], filters: { c: { text: "EQ" } } });
  });

  it("compare sans tenir compte de l'ordre des clés ni d'une condition sans valeur", () => {
    const a = { ...SYSTEM_LAYOUT, hidden: ["a", "b"], widths: { a: 80, b: 90 }, filters: { a: { text: "x" }, b: { text: "", op: "equals" as const } } };
    const b = { ...SYSTEM_LAYOUT, hidden: ["b", "a"], widths: { b: 90, a: 80 }, filters: { a: { text: "x", op: "contains" as const } } };
    expect(sameDefinition(a, b)).toBe(true);
    expect(sameDefinition(a, { ...b, hidden: ["a"] })).toBe(false);
  });

  it("à l'ouverture : garde les retouches, remet les filtres, ou applique une disposition nouvelle ou modifiée", () => {
    const v1 = layoutKey({ id: "l1", version: 1 }), v2 = layoutKey({ id: "l1", version: 2 });
    expect(openingStep(undefined, false, "")).toBe("keep");
    expect(openingStep(undefined, true, v1)).toBe("keep");
    expect(openingStep(undefined, false, v1)).toBe("apply");
    expect(openingStep(v1, true, v1)).toBe("filters");
    expect(openingStep(v1, true, v2)).toBe("apply");
    expect(openingStep(v1, false, "")).toBe("apply");
    expect(openingStep("", true, "")).toBe("keep");
  });

  it("le navigateur garde colonnes masquées, largeurs et repère de disposition", () => {
    writeGridPrefs("u1", "orders", { order: null, sort: null, hidden: ["hours"], widths: { title: 240 }, layout: "l1@1" });
    expect(readGridPrefs("u1", "orders")).toMatchObject({ hidden: ["hours"], widths: { title: 240 }, layout: "l1@1" });
    writeGridPrefs("u1", "orders", { order: null, sort: null, hidden: [], widths: {} });
    expect(window.localStorage.length).toBe(0);
  });
});
