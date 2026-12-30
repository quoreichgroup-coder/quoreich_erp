import { describe, expect, it } from "vitest";
import { dutyTotals, type CustomsDuty } from "../import-customs";
import { inheritedTec, visibleItems, type CustomsRow } from "../customs-tec";

const rows: CustomsRow[] = [
  { kind: "category", id: "c", code: "POMPES", name: "Pompes", category_id: null, customs_tec: "10.00" },
  { kind: "item", id: "a", code: "P1", name: "Pompe", category_id: "c", customs_tec: null },
  { kind: "item", id: "b", code: "V1", name: "Vanne", category_id: "c", customs_tec: 0 },
];

describe("catégorie TEC", () => {
  it("0 % est une catégorie, pas une absence", () => {
    expect(visibleItems(rows, "").map((r) => r.id)).toEqual(["b"]);
  });
  it("l'article hérite de sa catégorie ; la recherche porte sur le code et le nom", () => {
    expect(inheritedTec(rows[1], rows)).toBe(10);
    expect(visibleItems(rows, "pompe").map((r) => r.id)).toEqual(["a"]);
  });
});

describe("droits du dossier d'import (V650)", () => {
  const duty = (code: string, tec: number, rate: number, amount: number, ok = true): CustomsDuty =>
    ({ code, tec, rate, amount, label: code === "DD" ? `Droit de douane (catégorie ${tec})` : "Redevance statistique", base_amount: 1000, capitalize: true, is_validated: ok });
  it("réunit les catégories d'un même droit, avec tous ses taux, et garde le doute sur un taux non confirmé", () => {
    expect(dutyTotals([duty("DD", 20, 20, 200, false), duty("RS", 20, 1, 10), duty("DD", 5, 5, 50), duty("RS", 5, 1, 10)])).toEqual([
      { code: "DD", label: "Droit de douane", rates: [5, 20], amount: 250, capitalize: true, is_validated: false },
      { code: "RS", label: "Redevance statistique", rates: [1], amount: 20, capitalize: true, is_validated: true }]);
  });
});
