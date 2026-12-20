import { describe, expect, it } from "vitest";
import { factorLabel, toBaseQuantity, unitFactor } from "@/lib/item-units";

describe("unités alternatives", () => {
  it("convertit un carton de 12", () => {
    expect(unitFactor({ numerator: 12, denominator: 1 })).toBe(12);
    expect(toBaseQuantity(3, 12, 0)).toBe(36);
  });
  it("refuse une conversion inexacte au lieu d'arrondir", () => {
    expect(toBaseQuantity(3, 0.5, 0)).toBeNull();
    expect(toBaseQuantity(3, 0.5, 1)).toBe(1.5);
    expect(toBaseQuantity(0.1, 3, 2)).toBeCloseTo(0.3);
  });
  it("affiche le facteur avec dénominateur", () => {
    const row = { unit_id: "x", numerator: 1, denominator: 2, purchase_default: false, sales_default: false, active: true, unit: { code: "DEMI", name: "Demi" } };
    expect(factorLabel(row, "U")).toBe("2 DEMI = 1 U");
  });
});
