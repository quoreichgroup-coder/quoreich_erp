import { describe, expect, it } from "vitest";
import { filterWritedown, periodEnd, valuesToSave } from "../stock-closing";
import type { StockWritedownRow } from "@/hooks/use-inventory-data";

const row = (o: Partial<StockWritedownRow>): StockWritedownRow =>
  ({ item_id: "a", code: "PEINT", name: "Peinture blanche", unit: "U", quantity: 1, book_value: 10, unit_value: null, basis: null, reason: null, previous: 0, required: 0, ...o });

describe("clôture du stock", () => {
  it("donne le dernier jour du mois, février bissextile compris", () => {
    expect([periodEnd("2026-12"), periodEnd("2028-02"), periodEnd("2027-02")]).toEqual(["2026-12-31", "2028-02-29", "2027-02-28"]);
  });
  it("filtre par texte et garde une dépréciation à reprendre", () => {
    const rows = [row({}), row({ item_id: "b", code: "COLLE", name: "Colle", previous: 50 }), row({ item_id: "c", code: "VIS", name: "Vis", required: 5 })];
    expect(filterWritedown(rows, "", true).map((r) => r.code)).toEqual(["COLLE", "VIS"]);
    expect(filterWritedown(rows, " blanche ", false).map((r) => r.code)).toEqual(["PEINT"]);
  });
  it("n'envoie que les valeurs changées, accepte la virgule, retire une saisie vidée, refuse le reste", () => {
    const rows = [row({ item_id: "a", unit_value: 42.5, basis: "manual" }), row({ item_id: "b", code: "B", unit_value: 5, basis: "manual" }),
      row({ item_id: "c", code: "C" }), row({ item_id: "d", code: "D" }), row({ item_id: "e", code: "E", unit_value: 8, basis: "selling_price" })];
    expect(valuesToSave(rows, { a: "42,50", b: "", c: "1 250,5", d: "-3", e: "" })).toEqual({
      rows: [{ item_id: "b", unit_value: null }, { item_id: "c", unit_value: "1250.5" }], invalid: ["D"] });
  });
});
