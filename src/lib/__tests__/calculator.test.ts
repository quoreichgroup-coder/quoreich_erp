import { describe, expect, it } from "vitest";
import {
  CalcError, commercialExpressions, conversionExpression, evaluate, expressionAt, formatExpression, normalizeExpression, normalizeNumber, percentExpression, plainResult, timeExpression,
} from "@/lib/calculator";

const run = (text: string, locale = "fr-FR") => evaluate(normalizeExpression(text, locale)).value;
const code = (action: () => unknown) => { try { action(); } catch (e) { return e instanceof CalcError ? e.code : e; } return "aucune erreur"; };

describe("calculatrice : exactitude", () => {
  it("cas de recette AT09 à AT11", () => {
    expect(run("12 × 14 500")).toBe("174000");
    expect(run("174 000 × 18 %")).toBe("31320");
    expect(run("12 × 14 500 + 12 × 14 500 × 18 %")).toBe("205320");
  });
  it("décimaux exacts, priorités, signes et parenthèses", () => {
    expect(run("0,1 + 0,2")).toBe("0.3");
    expect(run("1 ÷ 3 × 3")).toBe("1");
    expect(run("2 + 3 × 4 − 6 / 2")).toBe("11");
    expect(run("-(2 − 5) × -2")).toBe("-6");
    expect(run("10 / -4")).toBe("-2.5");
    expect(run("99999999999999999999 + 1")).toBe("100000000000000000000");
    expect(run("(10 + 10) %")).toBe("0.2");
    expect(run("10 % + 5 %")).toBe("0.15");
  });
  it("arrondit une seule fois, à 10 décimales, loin de zéro, et le signale", () => {
    expect(evaluate("2/3")).toEqual({ value: "0.6666666667", rounded: true });
    expect(evaluate("0-1/20000000000")).toEqual({ value: "-0.0000000001", rounded: true });
    expect(evaluate("0-1/90000000000")).toEqual({ value: "0", rounded: true });
    expect(evaluate("1/4")).toEqual({ value: "0.25", rounded: false });
  });
  it("lit les séparateurs de la langue et refuse l'ambigu", () => {
    expect(run("1 234 567,5")).toBe("1234567.5");
    expect(run("1.5 + 0.125")).toBe("1.625");
    expect(run("1,250.5", "en-GB")).toBe("1250.5");
    expect(code(() => run("14.500"))).toBe("ambiguous_number");
    expect(code(() => run("1.234.567"))).toBe("ambiguous_number");
    expect(code(() => run("200 + 10 %"))).toBe("ambiguous_percent");
    for (const [text, locale] of [["1,25", "en-GB"], ["12,34,567", "en-GB"], ["1.234,5", "fr-FR"], ["12 34", "fr-FR"], ["1,2,3", "fr-FR"]]) expect(code(() => run(text, locale))).toBe("invalid");
  });
  it("refuse tout ce qui n'est pas un calcul, sans rien exécuter", () => {
    for (const text of ["alert(1)", "constructor", "1;2", "1e5", "2(3)", "(1", "1)", "*2", "1+", "()", "5 %%", "`1`", "1=1", "=A1", "2**3"]) expect(code(() => run(text))).toBe("invalid");
    expect(code(() => run("  "))).toBe("empty");
    expect(code(() => run("1 / (2 − 2)"))).toBe("division_by_zero");
    expect(code(() => run("1".repeat(501)))).toBe("too_long");
    expect(code(() => run("(".repeat(30) + "1" + ")".repeat(30)))).toBe("too_deep");
    expect(code(() => run("9".repeat(41)))).toBe("too_large");
  });
  it("affichage relisible à l'identique dans les deux langues", () => {
    for (const locale of ["fr-FR", "fr-BF", "en-GB", "en-US"]) for (const e of ["12*14500*(1-5/100)", "-3+(-2.5)*4%", "6+24-(22+30/60)"]) {
      expect(normalizeExpression(formatExpression(e, locale), locale)).toBe(e);
    }
    expect(plainResult("1234.5", "fr-FR")).toBe("1234,5");
  });
});

describe("calculatrice : modes guidés", () => {
  it("commercial : remise et taxe seulement si elles sont saisies", () => {
    const e = commercialExpressions({ quantity: "12", price: "14 500", discount: "", tax: "18" }, "fr-FR");
    expect([e.net, e.tax!, e.total].map((x) => evaluate(x).value)).toEqual(["174000", "31320", "205320"]);
    const plain = commercialExpressions({ quantity: "2", price: "100", discount: "10", tax: "" }, "fr-FR");
    expect(plain.tax).toBeNull();
    expect(evaluate(plain.total).value).toBe("180");
  });
  it("pourcentage : trois sens distincts", () => {
    expect(evaluate(percentExpression("of", "18", "174000", "fr-FR")).value).toBe("31320");
    expect(evaluate(percentExpression("share", "50", "200", "fr-FR")).value).toBe("25");
    expect(evaluate(percentExpression("change", "200", "150", "fr-FR")).value).toBe("-25");
    expect(evaluate(percentExpression("of", "-10", "50", "fr-FR")).value).toBe("-5");
  });
  it("temps (AT23) : 22 h à 6 h le lendemain = 8 h ; minuit n'est jamais deviné", () => {
    expect(evaluate(timeExpression("22:00", "06:00", true)).value).toBe("8");
    expect(evaluate(timeExpression("08:15", "12:00", false)).value).toBe("3.75");
    expect(code(() => timeExpression("22:00", "06:00", false))).toBe("next_day_required");
    expect(code(() => timeExpression("", "06:00", false))).toBe("empty");
  });
  it("conversion exacte, unités inconnues ou d'une autre grandeur refusées", () => {
    expect(evaluate(conversionExpression("2,5", "mass", "t", "kg", "fr-FR")).value).toBe("2500");
    expect(evaluate(conversionExpression("90", "duration", "min", "h", "fr-FR")).value).toBe("1.5");
    expect(code(() => conversionExpression("1", "mass", "kg", "m", "fr-FR"))).toBe("invalid");
    expect(code(() => conversionExpression("1", "mass", "kg", "constructor", "fr-FR"))).toBe("invalid");
    expect(normalizeNumber("−5", "fr-FR")).toBe("(-5)");
    expect(code(() => normalizeNumber("1+1", "fr-FR"))).toBe("invalid");
  });
  it("dans une note : ligne du curseur ou sélection, ancien résultat ignoré", () => {
    const text = "Devis\n12 × 3 = 36\nfin";
    expect(expressionAt(text, 8, 8)).toEqual({ start: 6, end: 17, source: "12 × 3" });
    expect(expressionAt(text, 6, 12).source).toBe("12 × 3");
    expect(expressionAt("2+2", 0, 0).source).toBe("2+2");
  });
  it("dans une note : seuls le calcul et son ancien résultat sont remplacés", () => {
    const replace = (text: string, from: number, to = from) => { const at = expressionAt(text, from, to); return `${text.slice(0, at.start)}[${at.source}]${text.slice(at.end)}`; };
    expect(replace("  12 × 3 = 36 (voir contrat)", 4)).toBe("  [12 × 3] (voir contrat)");
    expect(replace("3 × 500 = 1 500 FCFA", 2)).toBe("[3 × 500] FCFA");
    expect(replace("2 ÷ 3 ≈ 0,6666666667, à revoir", 2)).toBe("[2 ÷ 3], à revoir");
    expect(replace("1 − 5 = −4 kg", 2)).toBe("[1 − 5] kg");
    expect(replace("12 × 3 = à vérifier", 2)).toBe("[12 × 3] à vérifier");
    expect(replace("4 × 5\nfin", 0, 6)).toBe("[4 × 5]\nfin");
    expect(code(() => expressionAt("12 × 3 = 36\n4 × 5\n", 0, 18))).toBe("invalid");
  });
  it("un pourcentage seul reste ambigu après un montant, même entre parenthèses", () => {
    for (const text of ["10 % + 200 + 5 %", "200 + (10 %)", "200 − ((5 % + 5 %))", "200 + −10 %"]) expect(code(() => run(text))).toBe("ambiguous_percent");
    expect(run("5 % + 5 %")).toBe("0.1");
    expect(run("200 + (200 × 10 %)")).toBe("220");
  });
  it("deux nombres sur deux lignes ou deux cellules ne se collent pas", () => {
    for (const text of ["12\t500", "12\n500", "8 × 24 \n 100"]) expect(code(() => run(text))).toBe("invalid");
    expect(run("12 500 +\n1")).toBe("12501");
  });
  it("un long calcul de l'historique se reprend tel qu'il est affiché", () => {
    const long = Array(250).fill("1").join("+");
    expect(normalizeExpression(formatExpression(long, "fr-FR"), "fr-FR")).toBe(long);
  });
});
