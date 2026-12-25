import { describe, expect, it } from "vitest";
import { binsText, issuesByOrder, pickListDocument, pickWarehouses, type PickLine, type PickList } from "@/lib/maintenance-pick-list";

const line = (over: Partial<PickLine>): PickLine => ({ material_id: "m1", order_id: "o1", order_number: "OT-1", item_code: "JOINT", item_name: "Joint", unit: "U",
  tracking_mode: "none", warehouse_id: "w1", warehouse_code: "MAG", warehouse_name: "Magasin", planned_quantity: 3, to_pick: 3, on_hand: 3, proposed: 3, bins: [], ...over });
const lines = [line({ bins: [{ code: "A-01", quantity: 2 }, { code: "B-03", quantity: 1 }] }),
  line({ material_id: "m2", order_id: "o2", order_number: "OT-2", warehouse_id: "w2", warehouse_code: "ANX", warehouse_name: "Annexe", proposed: 1.5, on_hand: 1.5, tracking_mode: "serial" })];
const list: PickList = { today: "2026-12-25", lines, orders: ["o1", "o2", "o3"].map((id, i) => ({ id, number: `OT-${i + 1}`, title: `Travail ${i + 1}`, status: "released",
  priority: "medium", version: 1, planned_start: "2026-12-28", equipment_code: "EQ", equipment_name: "Pompe", pickable: true })) };

describe("liste de prélèvement", () => {
  it("lit les emplacements et les dépôts", () => {
    expect(binsText(lines[0])).toBe("A-01 : 2 · B-03 : 1");
    expect(binsText({ bins: [{ code: "A-01", quantity: 2 }] })).toBe("A-01");
    expect(pickWarehouses(lines).map((w) => w.label)).toEqual(["MAG Magasin", "ANX Annexe"]);
  });
  it("regroupe les sorties par ordre : proposition par défaut, vide ou zéro ignorés, saisie illisible refusée", () => {
    expect(issuesByOrder(lines, {})).toEqual([{ order_id: "o1", lines: [{ material_id: "m1", quantity: 3 }] }, { order_id: "o2", lines: [{ material_id: "m2", quantity: 1.5 }] }]);
    expect(issuesByOrder(lines, { m1: "", m2: "1,25" })).toEqual([{ order_id: "o2", lines: [{ material_id: "m2", quantity: 1.25 }] }]);
    expect(issuesByOrder(lines, { m1: "0", m2: "0,0" })).toEqual([]);
    expect(issuesByOrder(lines, { m1: "deux" })).toBeNull();
  });
  it("imprime une ligne par pièce, la case à remplir, le manque en note, et aucun coût", () => {
    const doc = pickListDocument(list, lines);
    expect(doc.fileName).toBe("liste-de-prelevement-2026-12-25");
    expect(doc.rows[0]).toEqual(["MAG", "A-01 : 2 · B-03 : 1", "JOINT Joint", "OT-1", "3 U", "3 U", "________"]);
    expect(doc.rows[1][2]).toContain("n° de série");
    expect(doc.notes).toContain("Stock insuffisant");
    expect(pickListDocument(list, [lines[0]]).fileName).toBe("liste-de-prelevement-OT-1");
    expect(JSON.stringify(doc)).not.toContain("XOF");
  });
});
