import { describe, expect, it } from "vitest";
import { crewOf, jobCardModel, perPerson, type JobCardData } from "@/lib/maintenance-job-card";
import { jobCardXlsxBytes } from "@/lib/maintenance-job-card-pdf";
import type { MaintenanceOrder } from "@/lib/maintenance";

const order = {
  id: "o1", number: "OT-2026-0042", title: "Révision 6 mois", status: "released", priority: "high", order_type: "preventive",
  equipment_id: "e1", equipment_code: "EQ-0001", equipment_name: "Pompe P-101", notification_number: null, planned_start: "2026-12-01",
  created_by: "u", created_by_name: "Awa", created_at: "2026-11-30T08:00:00Z", closed_at: null, version: 3,
  description: "Prévoir la nacelle.", closing_notes: null, equipment_condition: null, cancel_reason: null, confirmations: [], events: [],
  task_list_code: "G-VID", task_list_revision: 2,
  operations: [
    { id: "op1", seq: 10, description: "Contrôler l'huile", planned_hours: 1, actual_hours: 0.5, crew_size: 2, work_center_code: "MEC",
      instructions: "Consigner avant.", checks: [{ id: "k", seq: 1, label: "Vibration", kind: "value", unit: "mm/s" }] },
    { id: "op2", seq: 20, description: "Remonter", planned_hours: 3, actual_hours: 0, crew_size: null, work_center_code: null },
  ],
  materials: [{ id: "m", item_id: "i", item_code: "ROUL-6310", item_name: "Roulement", unit: "U", warehouse_id: "w", warehouse_name: "Central",
    planned_quantity: 2, issued_quantity: 2, returned_quantity: 1, issued_value: 45000, returned_value: 0, available: 3 }],
  extra: { planned_end: "2026-12-02", requires_shutdown: true, shutdown_code: null, requisitions: [], services: [], availability: [],
    costs: { planned: { labour: 1, parts: 2, services: 3 }, actual: { labour: 4, parts: 5, services: 6 }, planned_total: 999999, actual_total: 888888, variance: 0, committed: 0 },
    analytic_code: "MAINT-BRO", analytic_name: "Broyage", labour_entry_piece: null },
} as unknown as MaintenanceOrder;
const card: JobCardData = {
  order_id: "o1", location: { code: "SITE-BRO-L1", name: "Ligne 1", path: "Site / Broyage / Ligne 1" },
  plan: { code: "PL-6M", name: "Semestriel", due_date: "2026-12-01" }, breakdown: null,
  counters: [{ code: "H", label: "Heures moteur", kind: "counter", unit: "h", last_value: 1250, last_reading_at: null }],
  assignees: { op1: "Issa Ouédraogo" },
};

describe("job card (lot E5)", () => {
  it("quatre zones, personne affectée, heures par personne, case réelle vide", () => {
    const m = jobCardModel(order, card);
    expect(m.number).toBe("OT-2026-0042");
    expect(Object.fromEntries(m.info)).toMatchObject({ "Imputation (section)": "MAINT-BRO Broyage", "Gamme": "G-VID / 2",
      "État de l'installation": "Arrêt requis", "Plan / échéance": "PL-6M Semestriel / 01/12/2026" });
    expect(m.counters[0].map((v) => v.replace(/\s/g, " "))).toEqual(["H", "Heures moteur", "h", "", "1 250"]);
    expect(m.times.map(([, v]) => v)).toEqual(["", "", "", ""]);
    expect(m.operations[0]).toMatchObject({ seq: "0010", person: "Issa Ouédraogo", planned: "1", people: "2", perPerson: "0,5",
      already: "déjà saisi : 0,5 h", checks: ["Contrôle : Vibration (mm/s)"] });
    expect(m.operations[1]).toMatchObject({ person: "", people: "", perPerson: "", already: null });
    expect(m.supplies[0]).toEqual(["ROUL-6310 Roulement", "Central", "2 U", "1 U"]);
  });

  it("aucun coût sur la fiche ni dans l'Excel (décision D-D)", () => {
    const m = jobCardModel(order, card);
    const text = JSON.stringify(m);
    for (const amount of ["999", "888", "45000", "45 000"]) expect(text).not.toContain(amount);
    const bytes = jobCardXlsxBytes(m, null);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });

  it("sans lecture terrain, la fiche reste imprimable avec des cases vides", () => {
    const m = jobCardModel(order, null);
    expect(m.counters).toEqual([]);
    expect(m.operations[0].person).toBe("");
  });

  it("nombre de personnes : vide, entier 1 à 99, sinon invalide ; heures par personne arrondies", () => {
    expect(crewOf("")).toBeNull();
    expect(crewOf(" 3 ")).toBe(3);
    for (const bad of ["0", "100", "1,5", "a"]) expect(crewOf(bad)).toBeUndefined();
    expect(perPerson(1, 3)).toBe("0,33");
    expect(perPerson(2, null)).toBe("");
  });
});
