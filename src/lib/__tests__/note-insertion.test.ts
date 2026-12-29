import { describe, expect, it } from "vitest";
import { decimalPrice } from "@/lib/document-item-price";
import { parsePositive } from "@/lib/maintenance";
import { appendText, fitResult, INSERT_TARGETS, roundText } from "@/lib/note-insertion";

const hours = INSERT_TARGETS["eam.order.planned_hours"];
const quantity = INSERT_TARGETS["eam.order.planned_quantity"];
const of = (value: string, unit: string | null = null) => ({ value, unit });

describe("insertion d'un résultat", () => {
  it("arrondit sans nombre flottant", () => {
    expect(["1.005", "3.3333333333", "2.5", "1200", "0.995", "9.999", "0.004"].map((v) => roundText(v, 2))).toEqual(["1.01", "3.33", "2.5", "1200", "1", "10", "0"]);
  });
  it("heures : sans unité ou en heures, de 0 à 10 000", () => {
    expect(fitResult(of("8", "h"), hours)).toEqual({ value: "8", rounded: false });
    expect(fitResult(of("3.3333333333"), hours)).toEqual({ value: "3.33", rounded: true });
    expect(fitResult(of("0"), hours)).toEqual({ value: "0", rounded: false });
    expect(fitResult(of("0.001"), hours)).toEqual({ refusal: "zero" });
    expect(fitResult(of("90", "min"), hours)).toEqual({ refusal: "unit" });
    expect(fitResult(of("-2"), hours)).toEqual({ refusal: "negative" });
    expect(fitResult(of("10000.01"), hours)).toEqual({ refusal: "too_large" });
  });
  it("quantité : jamais nulle, jamais avec une unité", () => {
    expect(fitResult(of("0"), quantity)).toEqual({ refusal: "zero" });
    expect(fitResult(of("5", "kg"), quantity)).toEqual({ refusal: "unit" });
    expect(fitResult(of("50", "%"), quantity)).toEqual({ refusal: "unit" });
  });
  it("le formulaire de l'ordre relit toute valeur acceptée", () => {
    for (const v of ["0.1", "12.345", "7", "1234567.891"]) {
      const fit = fitResult(of(v), quantity);
      expect("value" in fit && parsePositive(fit.value.replace(".", ","))).toBe("value" in fit && Number(fit.value));
    }
  });
  it("texte : ajouté à la fin, sans remplacer ce qui est écrit", () => {
    expect(appendText("  ", "note")).toBe("note");
    expect(appendText("déjà là\n", "note")).toBe("déjà là\n\nnote");
  });
  it("demande d'achat : la précision de l'article s'applique, la ligne relit la valeur, un prix nul est admis", () => {
    const target = INSERT_TARGETS["procurement.requisition.quantity"];
    expect(fitResult(of("3.4"), { ...target, decimals: 0 })).toEqual({ value: "3", rounded: true });
    expect(fitResult(of("0.4"), { ...target, decimals: 0 })).toEqual({ refusal: "zero" });
    const fit = fitResult(of("1234567.891"), INSERT_TARGETS["procurement.requisition.unit_price"]);
    expect("value" in fit && decimalPrice(fit.value.replace(".", ","))).toBe("1234567.89");
    expect(fitResult(of("0"), INSERT_TARGETS["procurement.requisition.unit_price"])).toEqual({ value: "0", rounded: false });
  });
  it("ajustement de stock : un manquant est négatif, zéro et l'excès sont refusés dans les deux sens", () => {
    const target = INSERT_TARGETS["inventory.adjustment.quantity"];
    expect(fitResult(of("-2"), target)).toEqual({ value: "-2", rounded: false });
    expect(fitResult(of("-2.5"), { ...target, decimals: 0 })).toEqual({ value: "-3", rounded: true });
    expect(fitResult(of("-0.4"), { ...target, decimals: 0 })).toEqual({ refusal: "zero" });
    expect(fitResult(of("-1000000001"), target)).toEqual({ refusal: "too_large" });
    expect(fitResult(of("-2", "kg"), target)).toEqual({ refusal: "unit" });
  });
  it("écriture comptable : deux décimales, jamais négatif, nul ou avec une unité", () => {
    for (const target of [INSERT_TARGETS["gl.entry.debit"], INSERT_TARGETS["gl.entry.credit"]]) {
      expect(fitResult(of("205320"), target)).toEqual({ value: "205320", rounded: false });
      expect(fitResult(of("33333.3333333333"), target)).toEqual({ value: "33333.33", rounded: true });
      expect(fitResult(of("-5"), target)).toEqual({ refusal: "negative" });
      expect(fitResult(of("0.001"), target)).toEqual({ refusal: "zero" });
      expect(fitResult(of("18", "%"), target)).toEqual({ refusal: "unit" });
      expect(fitResult(of("1000000000001"), target)).toEqual({ refusal: "too_large" });
    }
  });
});
