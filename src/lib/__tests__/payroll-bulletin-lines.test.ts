import { describe, expect, it } from "vitest";
import { bulletinLines, yearToDateTitle } from "../payroll-bulletin-lines";

describe("ordre conservé du bulletin", () => {
  const line = (code: string, order?: number, printable = true) => ({
    code, source_type: code === "BASE" ? "base_salary" : "employee_assignment",
    definition_snapshot: { printable, sort_order: order ?? (code === "BASE" ? 0 : undefined) },
  });
  it("place la base puis les rubriques selon leur ordre au calcul", () => {
    const input = [line("PRIME", 20), line("BASE"), line("INDEMNITE", -5), line("INTERNE", 0, false)];
    expect(bulletinLines(input).map(x => x.code)).toEqual(["BASE", "INDEMNITE", "PRIME"]);
    expect(input.map(x => x.code)).toEqual(["PRIME", "BASE", "INDEMNITE", "INTERNE"]);
  });
  it("conserve l'ordre reçu pour un ancien cycle sans ordre photographié", () => {
    const input = [line("PRIME"), line("BASE"), line("INDEMNITE")];
    expect(bulletinLines(input).map(x => x.code)).toEqual(["PRIME", "BASE", "INDEMNITE"]);
  });
  it("garde un ordre stable entre rubriques ayant le même rang", () => {
    expect(bulletinLines([line("B", 1), line("A", 1)]).map(x => x.code)).toEqual(["B", "A"]);
  });
});

describe("V181 : intitulé des cumuls", () => {
  it("nomme l'année et les mois couverts", () => {
    expect(yearToDateTitle({ year: "2041", from_period: "2041-01", to_period: "2041-04" })).toBe("Cumuls 2041 (janvier à avril)");
    expect(yearToDateTitle({ year: "2041", from_period: "2041-01", to_period: "2041-01" })).toBe("Cumuls 2041 (janvier)");
  });
  it("V182 : nomme les deux années quand les cumuls partent d'un autre mois", () => {
    expect(yearToDateTitle({ year: "2040", from_period: "2040-10", to_period: "2041-03" })).toBe("Cumuls (octobre 2040 à mars 2041)");
    expect(yearToDateTitle({ year: "2041", from_period: "2041-07", to_period: "2041-09" })).toBe("Cumuls 2041 (juillet à septembre)");
  });
});
