import { describe, expect, it } from "vitest";
import { invoiceTotals, lineAmounts, round2, type TaxCode } from "../invoice-lines";

const tva18: TaxCode = { id: "t18", code: "TVA18", name: "TVA 18 %", rate: 18, active: true };
const line = (over: Partial<Parameters<typeof lineAmounts>[0]> = {}) => ({
  description: "Article", quantity: "1", unitPrice: "100", discountPct: "", taxCodeId: "", ...over,
});

describe("lignes de facture — même calcul que la base", () => {
  it("arrondit comme ROUND(numeric, 2) : moitié loin de zéro, sans dérive flottante", () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(0.125)).toBe(0.13);
    expect(round2(59.9994)).toBe(60);
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(-1.005)).toBe(-1.01);
    expect(round2(0.05 * 0.70)).toBe(0.04);
    const large = "90071992547409.12";
    expect(String(round2(Number(large)))).toBe(large);
  });

  it("HT = quantité × prix × (1 − remise), TVA arrondie à la ligne", () => {
    expect(lineAmounts(line({ quantity: "2", unitPrice: "500", discountPct: "10", taxCodeId: "t18" }), [tva18]))
      .toMatchObject({ net: 900, tax: 162, valid: true });
    expect(lineAmounts(line({ unitPrice: "333,33", taxCodeId: "t18" }), [tva18])).toMatchObject({ net: 333.33, tax: 60, valid: true });
  });

  it("une ligne incomplète ou hors bornes n'est pas valide et ne compte pas", () => {
    for (const bad of [{ description: " " }, { quantity: "0" }, { unitPrice: "-1" }, { discountPct: "101" },
      { discountPct: "100.000000000000001" }, { quantity: "abc" }]) {
      expect(lineAmounts(line(bad), [tva18]).valid).toBe(false);
    }
  });

  it("totaux = somme des lignes arrondies, comme l'en-tête recalculé par la base", () => {
    const t = invoiceTotals([
      line({ quantity: "2", unitPrice: "500", discountPct: "10", taxCodeId: "t18" }),
      line({ unitPrice: "333.33", taxCodeId: "t18" }),
      line({ unitPrice: "100" }),
    ], [tva18]);
    expect(t).toMatchObject({ subtotal: 1333.33, tax: 222, total: 1555.33, allValid: true });
    expect(invoiceTotals([], [tva18]).allValid).toBe(false);
  });
});

import { toSalesLines } from "@/components/CommercialLinesEditor";
import { toLines } from "../document-lines";

it("carries accepted article identity and exact price through both document serializers", () => {
  const saved = { ...line(), item_id: "id", unitPrice: "90071992547409,91", price_unit: "kg", price_currency: "EUR", price_source: "manual" };
  expect(toSalesLines([saved])[0]).toMatchObject({ item_id: "id", unit_price: "90071992547409.91", price_unit: "kg", price_currency: "EUR", price_source: "manual" });
  expect(toLines([saved])[0]).toMatchObject({ item_id: "id", unitPrice: "90071992547409.91", price_unit: "kg", price_currency: "EUR", price_source: "manual" });
});
it("requires a price decision on a priced sales line", () => {
  expect(lineAmounts(line({ unitPrice: "" }), []).valid).toBe(false);
  expect(lineAmounts(line({ unitPrice: "0" }), []).valid).toBe(true);
});

import { invoicePriceFromOrder, storedDocumentQuantity } from "../document-item-price";

it("reuses a received price only in its original or recorded base currency", () => {
  const po = { currency:"EUR", item_id:"item", price_unit:"kg", price_amount:"1.2345", price_source:"supplier_item", unit_cost:810, base_unit_cost_text:"809.7832" };
  const ctx = { module:"ap" as const, date:"2026-03-01", baseCurrency:"XOF", currency:"EUR" };
  expect(invoicePriceFromOrder(po,ctx)).toMatchObject({ unitPrice:"1.2345", price_source:"supplier_item" });
  expect(invoicePriceFromOrder(po,{...ctx,currency:"XOF"})).toMatchObject({ unitPrice:"809.7832", price_source:"manual", price_currency:"XOF" });
  expect(invoicePriceFromOrder(po,{...ctx,currency:"GBP"})).toMatchObject({ unitPrice:"", item_id:"item", price_amount:null });
});

it("retains both centimes of a large accepted price in line and header amounts", () => {
  const large = line({ unitPrice: "90071992547409.91", taxCodeId: tva18.id });
  expect(lineAmounts(large, [tva18])).toMatchObject({
    netText: "90071992547409.91", taxText: "16212958658533.78", valid: true,
  });
  expect(invoiceTotals([large, line({ quantity: "8", unitPrice: "0.125" })], [tva18])).toMatchObject({
    subtotalText: "90071992547410.91", taxText: "16212958658533.78", totalText: "106284951205944.69",
  });
});

it.each([
  ["8", "0.125", "", "1.00", "0.18"],
  ["1", "1.005", "", "1.01", "0.18"],
  ["1", "2.6750", "", "2.68", "0.48"],
  ["2", "1.0050", "12,5", "1.76", "0.32"],
  ["1", "100", "10.005", "89.99", "16.20"],
  ["1", "0", "", "0.00", "0.00"],
])("matches numeric rounding for quantity %s, price %s and discount %s", (quantity, unitPrice, discountPct, netText, taxText) => {
  expect(lineAmounts(line({ quantity, unitPrice, discountPct, taxCodeId: tva18.id }), [tva18]))
    .toMatchObject({ netText, taxText, valid: true });
});

it("serializes a quantity that cannot round-trip through Number as decimal text", () => {
  const historical = line({ quantity: "99999999999999.9999", unitPrice: "0.1250", item_id: "id",
    price_unit: "kg", price_currency: "EUR", price_source: "manual", requisition_line_id: "request-line" });
  expect(toSalesLines([historical])[0]).toMatchObject({
    quantity: "99999999999999.9999", item_id: "id", unit_price: "0.125",
  });
  expect(toLines([historical])[0]).toMatchObject({
    quantity: "99999999999999.9999", item_id: "id", unitPrice: "0.125", requisition_line_id: "request-line",
  });
  expect(toSalesLines([line({ quantity: "12,125" })])[0].quantity).toBe(12.125);
  expect(toLines([line({ quantity: "12,125" })])[0].quantity).toBe(12.125);
  expect(toLines([line({ quantity: "0.0000001" })])[0].quantity).toBe(1e-7);
  expect(storedDocumentQuantity({ quantity: 1e-7 })).toBe("0.0000001");
  expect(storedDocumentQuantity({ quantity_text: "7.0000" })).toBe("7");
  expect(storedDocumentQuantity({ quantity: "0.3000" })).toBe("0.3");
});

it("applies quantity and FX price scales only where the database columns impose them", () => {
  const draft = line({ quantity: "1.00005", unitPrice: "100.00495" });
  const base = { date: "2026-11-30", currency: "XOF", baseCurrency: "XOF" };
  expect(lineAmounts(draft, [], { ...base, module: "sales" }).netText).toBe("100.01");
  expect(lineAmounts(draft, [], { ...base, module: "ap" }).netText).toBe("100.01");
  expect(lineAmounts(draft, [], { ...base, module: "ap", currency: "EUR" }).netText).toBe("100.02");
  expect(lineAmounts(line({ quantity: "0.00004" }), [], { ...base, module: "ar" }).valid).toBe(false);
});
