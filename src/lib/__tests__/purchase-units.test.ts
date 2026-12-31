import { describe, expect, it } from "vitest";
import { inEntryUnit, measureLabel, orderLineToInvoice, priceContextKey, priceSnapshot, toBaseLine } from "../document-item-price";
import { linesToReceive, receiptFactor, wholeUnits } from "../goods-receipt";

const fmt = (n: number) => String(n);
const saved = { id: "l1", description: "Eau", quantity: 60, unit_cost: 583.333333333333, price_amount: "583.333333333333", price_unit: "U", entry_unit_id: "ct", entry_unit_code: "CT", base_unit_code: "U", entry_quantity: 5, entry_unit_price: 7000 };

describe("unités d'achat (V651)", () => {
  it("relit une ligne enregistrée dans l'unité saisie, sans toucher les autres", () => {
    expect(inEntryUnit(saved)).toMatchObject({ quantity_text: "5", price_amount: "7000", base_price_text: "7000", currency_price_text: "7000", price_unit: "CT" });
    const base = { ...saved, entry_unit_id: null };
    expect(inEntryUnit(base)).toBe(base);
  });

  it("montre l'unité du fournisseur et l'équivalent en stock", () => {
    expect(measureLabel(saved, fmt)).toBe("5 CT (60 U)");
    expect(measureLabel(saved, fmt, 24)).toBe("2 CT (24 U)");
    expect(measureLabel({ quantity: 60 }, fmt)).toBe("60");
  });

  it("propose à la facture le reste en cartons, ou en unités si un carton est entamé", () => {
    const line = { ...saved, ordered: 60, remaining: 36, fx_unit_cost: null, currency: null, entry_unit_price: "7000" };
    expect(orderLineToInvoice(line)).toMatchObject({ remaining: 3, price_amount: "7000", base_unit_cost_text: "7000", entry_unit_id: "ct" });
    expect(orderLineToInvoice({ ...line, remaining: 60 / 7 })).toMatchObject({ remaining: 60 / 7, entry_unit_id: null });
  });

  it("change le contexte du prix avec l'unité et n'envoie l'unité que si elle est choisie", () => {
    const ctx = { module: "procurement", currency: "XOF", date: "2026-12-30" } as Parameters<typeof priceContextKey>[0];
    expect(priceContextKey(ctx, "a", "5", "ct")).not.toBe(priceContextKey(ctx, "a", "5"));
    expect(priceSnapshot({ item_id: "a", entry_unit_id: null })).not.toHaveProperty("entry_unit_id");
    expect(priceSnapshot({ item_id: "a", entry_unit_id: "ct" })).toHaveProperty("entry_unit_id", "ct");
  });

  it("ramène une saisie à l'unité de base pour l'estimation du coût rendu", () => {
    const items = [{ id: "a", code: "EAU", name: "Eau", units: [{ id: "ct", code: "CT", numerator: "12", denominator: 1 }] }] as Parameters<typeof toBaseLine>[1];
    expect(toBaseLine({ item_id: "a", entry_unit_id: "ct", quantity: "5", unitPrice: "6000" }, items)).toEqual({ quantity: 60, unit_cost: 500 });
    expect(toBaseLine({ item_id: "a", quantity: "5", unitPrice: "6000" }, items)).toEqual({ quantity: 5, unit_cost: 6000 });
  });

  it("reçoit en cartons entiers, à l'unité quand un carton est entamé", () => {
    const grs = (n: number) => [{ po_id: "po", status: "completed", lines: [{ po_line_id: "l1", quantity_received: n }] }] as Parameters<typeof linesToReceive>[2];
    const [whole] = linesToReceive("po", [saved], grs(24)), [opened] = linesToReceive("po", [saved], grs(25));
    expect(receiptFactor(whole)).toBe(12);
    expect(wholeUnits(whole)).toBe(true);
    expect(wholeUnits(opened)).toBe(false);
  });
});
