import { describe, expect, it } from "vitest";
import { selectionSummary, toggleLine, type LetterableLine } from "@/lib/gl-lettering";

const line = (id: string, debit: number, credit: number, group: string | null = null): LetterableLine =>
  ({ line_id: id, debit, credit, lettering_code: group ? "aa" : null, lettering_kind: group ? "partial" : null, lettering_id: group });

describe("lettrage manuel (V363)", () => {
  const lines = [line("f", 0, 1000), line("r1", 600, 0), line("r2", 400, 0)];

  it("annonce un lettrage complet ou partiel avec son écart", () => {
    expect(selectionSummary(lines, new Set(["f", "r1"]))).toMatchObject({ kind: "partial", residual: -400 });
    expect(selectionSummary(lines, new Set(["f", "r1", "r2"]))).toMatchObject({ kind: "full", residual: 0, debit: 1000, credit: 1000 });
  });

  it("refuse une sélection d'une ligne ou d'un seul sens", () => {
    expect(selectionSummary(lines, new Set(["f"])).kind).toBeNull();
    expect(selectionSummary(lines, new Set(["r1", "r2"])).reason).toMatch(/débit et un crédit/);
  });

  it("évite les écarts d'arrondi en flottants", () => {
    expect(selectionSummary([line("a", 0.1, 0), line("b", 0.2, 0), line("c", 0, 0.3)], new Set(["a", "b", "c"])).kind).toBe("full");
  });

  it("un groupe partiel se coche et se décoche en entier", () => {
    const grouped = [line("f", 0, 1000, "g"), line("r1", 600, 0, "g"), line("r2", 400, 0)];
    const on = toggleLine(grouped, new Set(), "f");
    expect([...on].sort()).toEqual(["f", "r1"]);
    expect(selectionSummary(grouped, new Set(["f", "r2"])).reason).toMatch(/partiel/);
    expect(toggleLine(grouped, on, "r1").size).toBe(0);
  });
});
