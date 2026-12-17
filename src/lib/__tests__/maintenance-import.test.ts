import { describe, expect, it } from "vitest";
import { detectColumns, importRows } from "@/lib/maintenance-import";

describe("detectColumns", () => {
  it("reconnaît les en-têtes français, accentués ou non, et signale les colonnes obligatoires absentes", () => {
    expect(detectColumns("objects", ["Code équipement", "Emplacement", "Criticité"]).map)
      .toEqual({ equipment_code: "Code équipement", functional_location_code: "Emplacement", criticality: "Criticité" });
    expect(detectColumns("locations", ["Libellé"]).missing).toEqual(["Code"]);
  });
  it("n'utilise un en-tête qu'une fois", () => {
    const { map } = detectColumns("locations", ["Code", "Nom", "Parent"]);
    expect(map).toEqual({ code: "Code", name: "Nom", parent_code: "Parent" });
  });
});

describe("importRows", () => {
  it("traduit criticité et mobile, ignore les lignes vides, signale les valeurs inconnues", () => {
    const out = importRows("objects", {
      headers: ["Code equipement", "Criticite", "Mobile"],
      records: [
        { "Code equipement": "EQ-1", "Criticite": "Élevée", "Mobile": "oui" },
        { "Code equipement": "", "Criticite": "", "Mobile": "" },
        { "Code equipement": "EQ-2", "Criticite": "énorme", "Mobile": "peut-être" },
        { "Code equipement": "", "Criticite": "Faible", "Mobile": "non" },
      ],
    });
    expect(out.rows).toEqual([
      { equipment_code: "EQ-1", criticality: "high", is_mobile: true },
      { equipment_code: "EQ-2" },
    ]);
    expect(out.issues).toEqual([
      "Ligne 4 : criticité « énorme » inconnue (Faible, Moyenne ou Élevée)",
      "Ligne 4 : « Mobile » attend Oui ou Non, pas « peut-être »",
      "Ligne 5 : Code équipement manquant",
    ]);
  });
});
