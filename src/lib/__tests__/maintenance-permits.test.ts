import { describe, expect, it } from "vitest";
import { defaultValidity, lockStep, missingToIssue, permitBlock, permitDocument, permitLine, precautionLines, type Permit, type PermitLock, type PermitsData } from "@/lib/maintenance-permits";

const lock = (over: Partial<PermitLock> = {}): PermitLock => ({ id: "l1", seq: 1, energy: "electrical", point: "Disjoncteur Q12", lock_number: null, applied_by: null, applied_by_name: null, applied_at: null,
  verified_by_name: null, verified_at: null, removed_by_name: null, removed_at: null, remove_reason: null, ...over });
const permit = (over: Partial<Permit> = {}): Permit => ({ id: "p1", number: "PT-2026-0001", version: 1, status: "draft", expired: false, work_order_id: "o1", order_number: "OTM-1", order_title: "Moteur",
  equipment_code: "EQ-1", equipment_name: "Pompe", type_id: "t1", type_name: "Consignation", max_hours: 12, requires_isolation: true, hazards: "Tension", precautions: [{ label: "Balisage", done: true }], locks: [],
  prepared_by: "u1", prepared_by_name: "Awa", issued_by_name: null, issued_at: null, valid_to: null, closed_by_name: null, closed_at: null, close_note: null, ...over });
const data = (over: Partial<PermitsData> = {}): PermitsData => ({ enabled: true, second_person: true, version: 1, required_type_id: "t1", blocker: "motif de la base", permits: [],
  types: [{ id: "t1", code: "CONS", name: "Consignation", requires_isolation: true, max_hours: 12, precautions: [], active: true, version: 1 }], ...over });
const on = { applied_at: "2026-12-27T08:00:00Z", applied_by: "u1", lock_number: "C1" };

describe("permis de travail", () => {
  it("rien à dire quand la fonction est éteinte ou que la base ne bloque pas", () => {
    expect(permitBlock(undefined)).toBeNull();
    expect(permitBlock(data({ enabled: false }))).toBeNull();
    expect(permitBlock(data({ blocker: null }))).toBeNull();
  });
  it("explique l'interdiction dans le même ordre que la base", () => {
    expect(permitBlock(data())).toContain("Consignation");
    expect(permitBlock(data({ permits: [permit()] }))).toContain("pas encore autorisé");
    expect(permitBlock(data({ permits: [permit({ status: "issued", expired: true })] }))).toContain("expiré");
    expect(permitBlock(data({ permits: [permit({ status: "issued", locks: [lock({ ...on, removed_at: "x" })] })] }))).toContain("déjà retiré");
    // Un cas que l'écran ne connaît pas : le motif de la base reste affiché.
    expect(permitBlock(data({ required_type_id: null }))).toBe("motif de la base");
  });
  it("suit un cadenas : poser, vérifier, retirer ; recommencer après un retrait en préparation", () => {
    expect(lockStep(lock(), "draft")).toBe("apply");
    expect(lockStep(lock(on), "draft")).toBe("verify");
    expect(lockStep(lock({ ...on, verified_at: "x" }), "draft")).toBe("remove");
    expect(lockStep(lock({ ...on, removed_at: "x" }), "draft")).toBe("apply");
    expect(lockStep(lock({ ...on, removed_at: "x" }), "issued")).toBeNull();
    expect(lockStep(lock(on), "closed")).toBeNull();
  });
  it("liste ce qui manque avant l'autorisation", () => {
    expect(missingToIssue(permit(), "draft", true, "u1")).toHaveLength(3);
    expect(missingToIssue(permit({ locks: [lock(on)] }), "released", true, "u2")).toEqual(["vérifier l'absence d'énergie"]);
    expect(missingToIssue(permit({ locks: [lock({ ...on, verified_at: "x" })] }), "released", true, "u2")).toEqual([]);
    expect(missingToIssue(permit({ requires_isolation: false }), "released", false, "u1")).toEqual([]);
  });
  it("propose huit heures, ou la limite du type", () => {
    const now = new Date("2026-12-27T08:00:00Z");
    expect(defaultValidity(now, null).toISOString()).toBe("2026-12-27T16:00:00.000Z");
    expect(defaultValidity(now, 4).toISOString()).toBe("2026-12-27T12:00:00.000Z");
  });
  it("lit les précautions ligne par ligne et imprime les points", () => {
    expect(precautionLines(" Balisage \n\n Harnais")).toEqual(["Balisage", "Harnais"]);
    const doc = permitDocument(permit({ locks: [lock(on)] }));
    expect(doc.draft).toBe(true);
    expect(doc.rows[0][2]).toBe("C1");
    expect(permitLine(data({ blocker: null }))).toBeNull();
    expect(permitLine(data({ blocker: null, permits: [permit({ status: "issued", valid_to: "2026-12-27T16:00:00Z" })] }))).toContain("PT-2026-0001");
  });
});
