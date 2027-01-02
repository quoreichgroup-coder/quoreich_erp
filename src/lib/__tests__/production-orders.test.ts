import { describe, expect, it } from "vitest";
import { componentNeeds, minutesBetween, operationRemaining, orderCommands, productionOrderDocument, proposal, typed, workHours, type ProductionOrder } from "../production-orders";

const all = { can_order: true, can_execute: true, can_close: true };
const order = (extra: Partial<ProductionOrder> = {}): ProductionOrder => ({
  tenant_id: "t", id: "o", number: "OF-2027-0001", status: "released", row_version: 1, item_code: "SAVON", item_name: "Savon 200 g", unit_name: "pièce", site_name: "Bobo",
  quantity: 20, start_date: "2027-03-02", due_date: null, issue_warehouse_name: "Matières", receipt_warehouse_name: "Produits", version_code: "V1", planned_cost: 0,
  planned_unit_cost: 0, issued_value: 0, returned_value: 0, activity_value: 0, received_quantity: 0, received_value: 0, actual_cost: null, variance: null, variance_to_stock: null,
  components: [{ id: "c", position: 10, item_code: "HUILE", item_name: "Huile", unit_name: "kg", planned_quantity: 40, issued_quantity: 10, returned_quantity: 0, available: 50, backflush: false }],
  operations: [
    { id: "a", position: 10, name: "Mouler", work_center_code: "L1", planned_minutes: 20, confirmed_minutes: 0, hourly_rate: 1, yield_quantity: 12, scrap_quantity: 0, final: false },
    { id: "b", position: 20, name: "Couper", work_center_code: "L1", planned_minutes: 20, confirmed_minutes: 0, hourly_rate: 1, yield_quantity: 5, scrap_quantity: 1, final: false }],
  confirmations: [], movements: [], ...extra });

describe("ordre de fabrication", () => {
  it("propose l'étape suivante, deux actions au plus à côté, et jamais une annulation à un clic", () => {
    expect(orderCommands(order({ status: "created" }), all)).toEqual({ primary: "release", secondary: ["edit"], more: ["cancel"] });
    expect(orderCommands(order(), all)).toMatchObject({ primary: "produce", secondary: ["issueAll", "confirm"] });
    expect(orderCommands(order({ status: "completed" }), all)).toEqual({ primary: "close", secondary: [], more: ["reopen"] });
    expect(orderCommands(order({ status: "closed" }), all).primary).toBeNull();
  });
  it("après la dernière opération finale : entrer en stock, puis fin technique", () => {
    const operations = order().operations!.map(op => ({ ...op, final: true }));
    expect(orderCommands(order({ operations }), all).primary).toBe("receive");
    expect(orderCommands(order({ operations, received_quantity: 5 }), all).primary).toBe("complete");
  });
  it("n'offre rien sans le droit", () => {
    expect(orderCommands(order(), { can_order: false, can_execute: false, can_close: false })).toEqual({ primary: null, secondary: [], more: [] });
  });
  it("calcule les composants au prorata du fabriqué, déjà sorti déduit", () => {
    // 2 kg par pièce ; 6 pièces déjà traitées, 14 déclarées : 40 kg moins 10 déjà sortis.
    expect(componentNeeds(order(), 14, true)).toMatchObject([{ need: 30, short: false }]);
    expect(componentNeeds(order(), 14, false)).toEqual([]);
    // Besoin au tiers : arrondi au pas du stock, cumulé d'une déclaration à l'autre (V815).
    const tiers = (done: number) => order({ quantity: 3, components: order().components!.map(c => ({ ...c, planned_quantity: 7, issued_quantity: 0, backflush: true })),
      operations: [{ ...order().operations![1], yield_quantity: done, scrap_quantity: 0 }] });
    expect([0, 1, 2].map(done => componentNeeds(tiers(done), 1, false)[0].need)).toEqual([2.33, 2.34, 2.33]);
    expect(componentNeeds(order({ components: order().components!.map(c => ({ ...c, available: 29 })) }), 14, true)[0].short).toBe(true);
  });
  it("écrit les heures de travail, avec les dates seulement quand elles diffèrent de la confirmation (V557)", () => {
    const heures = (started_local: string | null, ended_local: string | null) => workHours({ confirmation_date: "2027-03-02", started_local, ended_local });
    expect(heures("2027-03-02T08:00", "2027-03-02T10:30")).toBe("08:00 – 10:30");
    expect(heures("2027-03-01T22:00", "2027-03-02T02:00")).toMatch(/01.03.*22:00 – 02.03.*02:00/);
    expect(heures("2027-03-01T08:00", "2027-03-01T09:00")).toMatch(/01.03.*08:00 – 09:00$/);
    expect(heures(null, null)).toBe("—");
    expect(minutesBetween("2027-03-01T22:00", "2027-03-02T02:00")).toBe(240);
    expect(minutesBetween("2027-03-01T22:00", "2027-03-01T22:00")).toBeNull();
    expect(minutesBetween("", "2027-03-01T22:00")).toBeNull();
  });
  it("limite une opération à ce que la précédente a laissé passer", () => {
    const o = order();
    expect(operationRemaining(o, o.operations![0])).toBe(8);
    expect(operationRemaining(o, o.operations![1])).toBe(6);
  });
  it("lit une saisie française et propose un nombre sans erreur binaire", () => {
    expect(typed("1 250,5")).toBe("1250.5");
    expect(proposal(0.1 + 0.2)).toBe("0.3");
  });
  it("imprime une fiche d'atelier avec des cases vides pour ce qui n'est pas saisi", () => {
    const doc = productionOrderDocument(order());
    expect(doc.title).toBe("Ordre de fabrication");
    expect(doc.rows).toHaveLength(3);
    expect(doc.rows[0][4]).toBe("10 kg");
    expect(doc.rows[1][4]).toBe("________");
    expect(doc.signatures).toHaveLength(3);
  });
});
