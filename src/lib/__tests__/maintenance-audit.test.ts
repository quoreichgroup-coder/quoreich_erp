import { describe, expect, it } from "vitest";
import { RequestIds, confirmOperationChoice, requestKey, workOrderDocument } from "../maintenance-audit";
import type { MaintenanceOrder } from "../maintenance";

const order = (over: Partial<MaintenanceOrder> = {}): MaintenanceOrder => ({
  id: "o1", number: "OTM-2026-0007", title: "Fuite d'huile", status: "in_progress", priority: "high", equipment_id: "e1",
  equipment_code: "P1", equipment_name: "Pompe P1", notification_number: "AVM-2026-0003", planned_start: "2026-12-18",
  created_by: "u1", created_by_name: "Awa", created_at: "2026-12-17", closed_at: null, version: 4,
  description: "Joint à remplacer", closing_notes: null, equipment_condition: null, cancel_reason: null,
  operations: [
    { id: "op1", seq: 1, description: "Démonter", planned_hours: 2, actual_hours: 2.5, work_center_code: "MEC",
      checks: [{ id: "k1", seq: 1, label: "Pression", kind: "value", unit: "bar", min_value: 2, max_value: 4, result: "pass",
        measured_value: 3, out_of_range: false, notes: null, recorded_by_name: "T" }] },
    { id: "op2", seq: 2, description: "Changer le joint", planned_hours: 0.5, actual_hours: 0, added_after_release: true },
  ],
  materials: [{ id: "m1", item_id: "i1", item_code: "JOINT", item_name: "Joint", unit: "u", warehouse_id: "w1", warehouse_name: "MAG",
    planned_quantity: 2, issued_quantity: 3, returned_quantity: 1, issued_value: 120, returned_value: 40, available: 5 }],
  confirmations: [], events: [],
  extra: { planned_end: null, requires_shutdown: false, shutdown_code: null, requisitions: [], availability: [],
    costs: { planned_total: 15000, actual_total: 17500 } as never, analytic_code: "P1", labour_entry_piece: null,
    services: [{ id: "s1", description: "Usinage", supplier_name: "Atelier X", supplier_id: null, quantity: 1, estimated_unit_cost: 5000 }] },
  ...over,
});

describe("maintenance — audit du 20/12/2026", () => {
  it("M-06 : même action et même contenu gardent le même request_id jusqu'à la réussite", () => {
    let n = 0;
    const ids = new RequestIds(() => `id-${++n}`);
    const a = requestKey("issue_parts", { id: "o1", lines: [{ material_id: "m1", quantity: 2 }], expected_version: 3 });
    const sameReordered = requestKey("issue_parts", { expected_version: 3, lines: [{ quantity: 2, material_id: "m1" }], id: "o1" });
    expect(sameReordered).toBe(a);
    expect(ids.idFor(a)).toBe("id-1");
    expect(ids.idFor(a)).toBe("id-1");
    const other = requestKey("issue_parts", { id: "o1", lines: [{ material_id: "m1", quantity: 1 }], expected_version: 3 });
    expect(ids.idFor(other)).toBe("id-2");
    ids.done(a);
    expect(ids.idFor(a)).toBe("id-3");
  });

  it("M-02 : l'opération est obligatoire quand l'ordre en a plusieurs, proposée d'office quand il n'en a qu'une", () => {
    expect(confirmOperationChoice(order())).toEqual({ required: true, initial: "" });
    expect(confirmOperationChoice(order({ operations: [order().operations[0]] }))).toEqual({ required: true, initial: "op1" });
    expect(confirmOperationChoice(order({ operations: [] }))).toEqual({ required: false, initial: "" });
  });

  it("M-23 : bon de travail en-tête / lignes / pied, sans mentions commerciales", () => {
    const doc = workOrderDocument(order(), "XOF");
    expect(doc.title).toBe("Ordre de travail de maintenance");
    expect(doc.fileName).toBe("ordre-de-travail-OTM-2026-0007");
    expect(doc.header).toContainEqual(["N°", "OTM-2026-0007"]);
    expect(doc.header).toContainEqual(["Début prévu", "18/12/2026"]);
    expect(doc.header).toContainEqual(["Section analytique", "P1"]);
    expect(doc.rows.map((r) => r[0])).toEqual(["Opération", "Contrôle", "Opération", "Pièce", "Prestation"]);
    expect(doc.rows[3]).toEqual(["Pièce", "JOINT Joint", "MAG", "2 u", "2 u"]);
    expect(doc.rows[1][4]).toBe("Conforme 3 bar");
    expect(doc.footer[0]).toEqual(["Heures prévues", "2,5 h"]);
    expect(doc.footer.at(-1)?.[2]).toBe(true);
    expect(doc.signatures).toHaveLength(3);
    expect(doc).toMatchObject({ issuerTaxDetails: false, bankDetails: false, amountInWords: false, draft: false });
    expect(doc.notes).toContain("Joint à remplacer");
    expect(workOrderDocument(order({ status: "draft" }), "XOF").draft).toBe(true);
  });
});
