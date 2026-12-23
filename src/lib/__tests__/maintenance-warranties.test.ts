import { describe, expect, it } from "vitest";
import {
  counterText, filterWarranties, needsReleaseReason, parseQuantity, warrantyFormIssue, warrantyNotice, warrantyPayload,
  type Warranty, type WarrantiesData, type WarrantyForm,
} from "@/lib/maintenance-warranties";

const warranty = (over: Partial<Warranty> = {}): Warranty => ({
  id: "w1", version: 2, equipment_id: "e1", equipment_code: "CMP-01", equipment_name: "Compresseur", kind: "supplier",
  supplier_id: "s1", guarantor: null, guarantor_name: "Atlas Garant", starts_on: "2026-01-01", ends_on: "2027-12-31", coverage: "both",
  contract_ref: null, note: null, active: true, point_id: null, counter_limit: null, point_code: null, point_label: null, unit: null,
  reading: null, reading_at: null, state: "active", days_left: 373, expiring: false, ...over,
});
const data = (check: WarrantiesData["check"], rows: Warranty[]): WarrantiesData =>
  ({ today: "2026-12-23", check, alert_days: null, asset_warranty_expiry: null, warranties: rows });

describe("contrôle de garantie (E3a)", () => {
  it("bandeau : garant, terme et couverture ; rien sans garantie en cours ni quand la société a désactivé le contrôle", () => {
    const text = warrantyNotice(data("warn", [warranty(), warranty({ id: "w2", state: "expired_date" })]));
    expect(text).toContain("Atlas Garant");
    expect(text).toContain("31/12/2027");
    expect(text).toContain("pièces et main-d'œuvre");
    expect(text).not.toContain(" ; ");
    expect(warrantyNotice(data("warn", [warranty({ state: "upcoming" })]))).toBeNull();
    expect(warrantyNotice(data("off", [warranty()]))).toBeNull();
    expect(warrantyNotice(undefined)).toBeNull();
  });

  it("motif à la libération : seulement si la société l'exige et qu'une garantie court", () => {
    expect(needsReleaseReason(data("reason", [warranty()]))).toBe(true);
    expect(needsReleaseReason(data("warn", [warranty()]))).toBe(false);
    expect(needsReleaseReason(data("reason", [warranty({ state: "expired_counter" })]))).toBe(false);
    expect(needsReleaseReason(undefined)).toBe(false);
  });

  it("filtres : en cours, arrivant à terme, expirées par la date ou le compteur", () => {
    const rows = [warranty(), warranty({ id: "w2", expiring: true }), warranty({ id: "w3", state: "expired_date" }),
      warranty({ id: "w4", state: "expired_counter" }), warranty({ id: "w5", state: "inactive" })];
    expect(filterWarranties(rows, "all")).toHaveLength(5);
    expect(filterWarranties(rows, "active").map((w) => w.id)).toEqual(["w1", "w2"]);
    expect(filterWarranties(rows, "expiring").map((w) => w.id)).toEqual(["w2"]);
    expect(filterWarranties(rows, "expired").map((w) => w.id)).toEqual(["w3", "w4"]);
  });

  it("compteur : valeur de fin et dernier relevé", () => {
    expect(counterText(warranty())).toBe("—");
    expect(counterText(warranty({ counter_limit: 4000, unit: "h" }))).toMatch(/^4\s?000 h \(aucun relevé\)$/);
    expect(counterText(warranty({ counter_limit: 4000, unit: "h", reading: 3200.5 }))).toMatch(/relevé 3\s?200,5 h/);
  });
});

describe("saisie d'une garantie (E3a)", () => {
  const form = (over: Partial<WarrantyForm> = {}): WarrantyForm => ({
    equipment_id: "e1", kind: "supplier", supplier_id: "s1", guarantor: "", starts_on: "2026-01-01", ends_on: "2027-12-31",
    point_id: "", counter_limit: "", coverage: "both", contract_ref: "", note: "", active: true, ...over,
  });

  it("lit un nombre à la française", () => {
    expect(parseQuantity("4 000,5")).toBe(4000.5);
    expect(parseQuantity("4\u202f000")).toBe(4000);
    expect(parseQuantity("")).toBeNull();
    expect(parseQuantity("quatre")).toBeNaN();
  });

  it("signale le premier défaut : garant, dates, compteur", () => {
    expect(warrantyFormIssue(form())).toBeNull();
    expect(warrantyFormIssue(form({ equipment_id: "" }))).toMatch(/équipement/);
    expect(warrantyFormIssue(form({ supplier_id: "" }))).toMatch(/fournisseur ou le prestataire/);
    expect(warrantyFormIssue(form({ kind: "manufacturer", supplier_id: "" }))).toMatch(/nom du constructeur/);
    expect(warrantyFormIssue(form({ kind: "manufacturer", supplier_id: "", guarantor: "Atlas" }))).toBeNull();
    expect(warrantyFormIssue(form({ ends_on: "" }))).toMatch(/début et la fin/);
    expect(warrantyFormIssue(form({ ends_on: "2025-12-31" }))).toMatch(/précéder/);
    expect(warrantyFormIssue(form({ point_id: "p1" }))).toMatch(/compteur/);
    expect(warrantyFormIssue(form({ point_id: "p1", counter_limit: "0" }))).toMatch(/compteur/);
    expect(warrantyFormIssue(form({ point_id: "p1", counter_limit: "4 000" }))).toBeNull();
  });

  it("prépare la requête : création avec l'équipement, modification avec la version, champs vidés envoyés à null", () => {
    expect(warrantyPayload(form({ point_id: "p1", counter_limit: "4 000", contract_ref: " CT-1 " }), null)).toEqual({
      equipment_id: "e1", kind: "supplier", supplier_id: "s1", guarantor: null, starts_on: "2026-01-01", ends_on: "2027-12-31",
      point_id: "p1", counter_limit: 4000, coverage: "both", contract_ref: "CT-1", note: null, active: true });
    const edited = warrantyPayload(form({ kind: "manufacturer", supplier_id: "", guarantor: " Atlas ", counter_limit: "12" }), { id: "w1", version: 2 });
    expect(edited).toMatchObject({ id: "w1", expected_version: 2, supplier_id: null, guarantor: "Atlas", point_id: null, counter_limit: null });
    expect(edited).not.toHaveProperty("equipment_id");
  });
});
