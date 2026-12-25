import { describe, expect, it } from "vitest";
import type { MaintenanceMaterial } from "@/lib/maintenance";
import { moveLabel, placeText, returnLines, returnRows, type PartMove, type Returnable } from "@/lib/maintenance-part-moves";

const material = (id: string, issued: number, returned = 0) => ({ id, item_code: id, item_name: id, issued_quantity: issued, returned_quantity: returned }) as MaintenanceMaterial;
const out = (id: string, x: Partial<Returnable> = {}): Returnable => ({ material_id: id, tracking_mode: "none", batches: [], serials: [], bins: [], ...x });

describe("retour de pièces", () => {
  const rows = returnRows([material("A", 5, 1), material("B", 3), material("C", 2)], [
    out("A"),
    out("B", { tracking_mode: "batch", batches: [{ id: "b1", number: "L1", expiry_date: null, quantity: 1 }, { id: "b2", number: "L2", expiry_date: "2031-01-31", quantity: 2 }] }),
    out("C", { tracking_mode: "serial", serials: ["S1", "S2"] }),
    out("inconnue"),
  ]);
  it("montre une ligne par lot, plafonnée à ce qui est dehors", () => {
    expect(rows.map((r) => [r.key, r.max])).toEqual([["A", 4], ["B|b1", 1], ["B|b2", 2], ["C", 2]]);
  });
  it("envoie le lot, les numéros et l'emplacement ; laisse de côté ce qui n'est pas saisi", () => {
    expect(returnLines(rows, { A: { quantity: "1,5", bin: "x" }, "B|b2": { quantity: "2" }, C: { serials: ["S2"] } })).toEqual([
      { material_id: "A", quantity: 1.5, bin_id: "x" }, { material_id: "B", quantity: 2, batch_id: "b2" }, { material_id: "C", quantity: 1, serial_numbers: ["S2"] }]);
  });
  it("refuse une saisie vide, illisible ou au-delà du dehors", () => {
    expect(returnLines(rows, {})).toBeNull();
    expect(returnLines(rows, { A: { quantity: "abc" } })).toBeNull();
    expect(returnLines(rows, { A: { quantity: "1" }, "B|b1": { quantity: "2" } })).toBeNull();
    expect(returnLines(rows, { C: { serials: [], bin: "x" } })).toBeNull();
  });
});

it("nomme le mouvement et sa place", () => {
  const move = (x: Partial<PartMove>) => ({ kind: "issue", reversal_of: null, bins: [], batches: [], serials: [], ...x }) as PartMove;
  expect([move({}), move({ kind: "return" }), move({ kind: "return", reversal_of: "i" })].map(moveLabel)).toEqual(["Sortie", "Retour", "Annulation de sortie"]);
  expect(placeText(move({ bins: ["A-01"], batches: ["L1"], serials: ["S1"] }))).toBe("A-01 · Lot L1 · N° S1");
  expect(placeText(move({}))).toBe("—");
});
