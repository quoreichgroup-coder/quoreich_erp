import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDocumentPDFBlob } from "@/lib/document-pdf";
import { equipmentCustodyDocument } from "@/lib/inventory-equipment-print";
import { tr } from "@/i18n";
import type { EquipmentEvent } from "@/lib/inventory-equipment";

const returnedEquipment: EquipmentEvent = {
  id: "return-event", equipment_id: "projector", version: 3, action: "return",
  occurred_on: "2026-11-30", recorded_at: "2026-12-02T09:00:00Z",
  actor_id: "manager", actor_name: "Aïcha Traoré", company_name: "Coopérative de formation",
  previous_custody_event_id: "issue-event", previous_holder: { kind: "service", name: "Formation", profile_id: null },
  holder: { kind: "service", name: "Formation", profile_id: null }, due_on: "2026-11-30",
  location: "Atelier", condition: "damaged", reason: "Lentille fendue", accessories: "Housse et câble",
  transfer_id: null, transfer_date: null, from_warehouse_label: null, to_warehouse_label: null,
  equipment_snapshot: {
    id: "projector", code: "EQ-42", name: "Projecteur (ancienne fiche)", manufacturer_serial: null, model: "LX-33",
    origin: "stock", item_id: "item-1", item_code: "PJ-01", item_name: "Projecteur", asset_id: null, asset_code: null,
    base_quantity: "1.25", base_unit: "unité", park_id: "park-1", park_label: "PARC · Parc de garde",
    warehouse_id: "park-1", warehouse_label: "PARC · Parc de garde", condition: "damaged",
    availability: "blocked", location: "Atelier", accessories: "Housse et câble", version: 3,
  },
};

const label = (name: string) => tr(`equipment.${name}`);

describe("bons de garde des équipements", () => {
  it("imprime la preuve datée de la restitution endommagée avec les valeurs figées", () => {
    const doc = equipmentCustodyDocument(returnedEquipment, label, "fr");
    expect(doc?.title).toBe("Bon de restitution");
    expect(doc?.company?.name).toBe("Coopérative de formation");
    const content = JSON.stringify(doc);
    for (const text of ["2026-11-30", "return-event", "Aïcha Traoré", "Projecteur (ancienne fiche)", "Formation", "Lentille fendue",
      "Housse et câble", "Atelier", "Endommagé", "1,25 unité", "PARC · Parc de garde"]) expect(content).toContain(text);
    expect(doc?.amountInWords).toBe(false);
    expect(doc?.bankDetails).toBe(false);
  });

  it("utilise la date de transfert distincte et le nouveau et l’ancien détenteur sur le bon de réaffectation", () => {
    const doc = equipmentCustodyDocument({ ...returnedEquipment, action: "reassign",
      holder: { kind: "person", name: "Kadi", profile_id: null }, transfer_id: "transfer-1",
      transfer_date: "2026-12-02", from_warehouse_label: "Magasin", to_warehouse_label: "Parc" }, label, "fr");
    expect(doc?.title).toBe("Bon de réaffectation");
    const content = JSON.stringify(doc);
    for (const text of ["Kadi", "Formation", "2026-11-30", "2026-12-02", "transfer-1", "Magasin", "Parc"]) {
      expect(content).toContain(text);
    }
    expect(equipmentCustodyDocument({ ...returnedEquipment, action: "inspect" }, label, "fr")).toBeNull();
  });

  it("reprend le nom figé du compte lié sur le bon sans imprimer son identifiant", () => {
    const doc = equipmentCustodyDocument({
      ...returnedEquipment, action: "handover",
      holder: { kind: "person", name: "Alice à la remise", profile_id: "internal-profile-reference" },
    }, label, "fr");
    expect(doc?.header).toContainEqual(["Détenteur", "Alice à la remise · Personne"]);
    expect(JSON.stringify(doc)).not.toContain("internal-profile-reference");
  });

  it.each(["handover", "return"] as const)("rend le bon %s en PDF interne distinct d’une pièce fiscale", async (action) => {
    const source = equipmentCustodyDocument({
      ...returnedEquipment,
      action,
      ...(action === "handover" ? {
        id: "1892981d-ec32-4dd1-969a-de955ff4e238", condition: "serviceable",
        reason: "Mise à disposition du service Formation", due_on: "2026-12-12",
        transfer_id: "849f171d-39d4-4be9-9188-2a3143334471", transfer_date: "2026-12-02",
        from_warehouse_label: "MAG · Magasin principal", to_warehouse_label: "PARC · Parc de garde",
      } as const : {}),
    }, label, "fr");
    expect(source).not.toBeNull();
    const pdf = await createDocumentPDFBlob(source!);
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(pdf);
    });
    const content = new TextDecoder().decode(bytes);
    expect(content).toMatch(/^%PDF-/);
    expect(content).toContain("EQ-42");
    expect(content).not.toContain("RCCM");
    if (process.env.QERP_EQUIPMENT_PDF_SAMPLE_DIR) {
      writeFileSync(join(process.env.QERP_EQUIPMENT_PDF_SAMPLE_DIR, `${action}.pdf`), new Uint8Array(bytes));
    }
  });
});
