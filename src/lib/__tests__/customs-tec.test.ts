import { describe, expect, it } from "vitest";
import { inheritedTec, suggestTec, visibleItems, type CustomsRow } from "../customs-tec";

const rows: CustomsRow[] = [
  { kind: "category", id: "c", code: "POMPES", name: "Pompes", category_id: null, customs_tec: "10.00" },
  { kind: "item", id: "a", code: "P1", name: "Pompe", category_id: "c", customs_tec: null },
  { kind: "item", id: "b", code: "V1", name: "Vanne", category_id: "c", customs_tec: 0 },
];

describe("catégorie TEC", () => {
  it("propose la catégorie de plus forte valeur et signale le mélange et les lignes non classées", () => {
    expect(suggestTec([{ tec_category: "10.00", goods_value: 1000, line_count: 1 }, { tec_category: 20, goods_value: "4000", line_count: 2 },
      { tec_category: null, goods_value: 9000, line_count: 3 }])).toEqual({ proposed: 20, mixed: true, unclassifiedLines: 3 });
  });
  it("ne propose rien quand aucun article n'est classé", () => {
    expect(suggestTec([{ tec_category: null, goods_value: 50, line_count: 1 }]).proposed).toBeNull();
    expect(suggestTec([]).proposed).toBeNull();
  });
  it("0 % est une catégorie, pas une absence", () => {
    expect(suggestTec([{ tec_category: 0, goods_value: 5, line_count: 1 }])).toEqual({ proposed: 0, mixed: false, unclassifiedLines: 0 });
    expect(visibleItems(rows, "").map((r) => r.id)).toEqual(["b"]);
  });
  it("l'article hérite de sa catégorie ; la recherche porte sur le code et le nom", () => {
    expect(inheritedTec(rows[1], rows)).toBe(10);
    expect(visibleItems(rows, "pompe").map((r) => r.id)).toEqual(["a"]);
  });
});
