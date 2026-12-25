import { describe, expect, it } from "vitest";
import type { MaintenanceNotification, MaintenanceNotificationDetail } from "@/lib/maintenance";
import { breakdownText, bulkNotificationTargets, desiredText, notificationDocument, notificationExportColumns } from "@/lib/maintenance-notifications";

const base: MaintenanceNotification = {
  id: "n1", number: "AVM-2026-0001", equipment_id: "e1", equipment_code: "BRY-01", equipment_name: "Broyeur", title: "Fuite",
  description: null, priority: "high", status: "new", rejection_reason: null, reported_by_name: "Awa", reported_at: "2026-12-20T08:00:00Z",
  observed_at: "2026-12-20T07:30:00Z", symptom_id: null, cause_id: null, work_order_id: null, work_order_number: null, version: 1,
};
const of = (patch: Partial<MaintenanceNotification>): MaintenanceNotification => ({ ...base, ...patch });

describe("actions groupées des avis", () => {
  const chosen = [of({ id: "a", status: "new" }), of({ id: "b", status: "qualified" }), of({ id: "c", status: "converted" }),
    of({ id: "d", status: "rejected" }), of({ id: "e", status: "closed" }),
    of({ id: "f", status: "new", breakdown: true, breakdown_start: "2026-12-20T07:30:00Z", breakdown_end: null }),
    of({ id: "g", status: "qualified", breakdown: true, breakdown_start: "2026-12-20T07:30:00Z", breakdown_end: "2026-12-20T09:00:00Z" })];

  it("ne propose que ce que la base accepte", () => {
    const t = bulkNotificationTargets(chosen, true);
    expect(t.qualify).toEqual(["a", "f"]);
    expect(t.order).toEqual(["a", "b", "f", "g"]);
    expect(t.reject).toEqual(["a", "b", "f", "g"]);
    // Une panne encore ouverte retient l'avis.
    expect(t.close).toEqual(["a", "b", "g"]);
  });

  it("ne propose rien sans le droit de préparer", () => {
    const t = bulkNotificationTargets(chosen, false);
    expect([t.qualify, t.order, t.reject, t.close]).toEqual([[], [], [], []]);
  });
});

describe("textes d'un avis", () => {
  it("dates souhaitées : vide sans délai, jour français sinon", () => {
    expect(desiredText(of({}))).toBe("");
    expect(desiredText(of({ desired_start: "2026-12-21", desired_end: "2026-12-24" }))).toBe("21/12/2026 → 24/12/2026");
  });

  it("arrêt : vide sans panne, en cours ou borné", () => {
    expect(breakdownText(of({}))).toBe("");
    expect(breakdownText(of({ breakdown: true, breakdown_start: "2026-12-20T07:30:00Z", breakdown_end: null }))).not.toBe("");
    expect(breakdownText(of({ breakdown: true, breakdown_start: "2026-12-20T07:30:00Z", breakdown_end: "2026-12-20T09:00:00Z" })))
      .not.toBe(breakdownText(of({ breakdown: true, breakdown_start: "2026-12-20T07:30:00Z", breakdown_end: null })));
  });
});

describe("avis imprimable", () => {
  const detail: MaintenanceNotificationDetail = { ...of({ description: "Fuite d'huile", closing_note: "Réglé", type_name: "Panne" }),
    symptom_label: "Fuite", location_code: "BRY", location_name: "Broyage",
    events: [{ seq: 1, action: "create", actor_name: "Awa", occurred_at: "2026-12-20T08:00:00Z", data: {} },
      { seq: 2, action: "close", actor_name: "Issa", occurred_at: "2026-12-21T08:00:00Z", data: {} }] };

  it("porte l'en-tête, l'historique en lignes et les motifs en notes, sans montant", () => {
    const doc = notificationDocument(detail);
    expect(doc.fileName).toBe("avis-AVM-2026-0001");
    expect(doc.subtitle).toBe("Fuite");
    expect(doc.header.map(([, v]) => v)).toEqual(expect.arrayContaining(["AVM-2026-0001", "Panne", "BRY-01 — Broyeur", "BRY — Broyage", "Fuite"]));
    expect(doc.rows).toHaveLength(2);
    expect(doc.rows[0][1]).toBe("Awa");
    expect(doc.notes).toContain("Fuite d'huile");
    expect(doc.notes).toContain("Réglé");
    expect(doc.footer).toEqual([]);
    expect(doc.amountInWords).toBe(false);
  });

  it("exporte des colonnes nommées, une par donnée", () => {
    const columns = notificationExportColumns();
    expect(new Set(columns.map((c) => c.key)).size).toBe(columns.length);
    expect(columns.every((c) => c.header.trim() !== "")).toBe(true);
  });
});
