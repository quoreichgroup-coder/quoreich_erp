import { describe, expect, it } from "vitest";
import { IMPORT_TEMPLATES, buildCsvTemplate, unmappedColumns, type ImportEntity } from "@/lib/import-templates";
import { allowedFields } from "../../../supabase/functions/import-data/lib";

describe("modèles d'import", () => {
  it("ne propose que des colonnes que l'import enregistre", () => {
    for (const entity of Object.keys(allowedFields) as (keyof typeof allowedFields)[]) {
      const t = IMPORT_TEMPLATES[entity as ImportEntity];
      expect([...t.required, ...t.optional].filter((f) => !allowedFields[entity].includes(f)), entity).toEqual([]);
    }
  });

  it("s'ouvre en colonnes dans un Excel français et désigne le tiers par son nom", () => {
    const [header, sample] = buildCsvTemplate("ar_invoices").split("\r\n");
    expect(header.split(";")).toContain("customer_id");
    expect(sample).toContain("ACME SARL");
  });

  it("bloque les colonnes refusées et annonce les autres colonnes non reprises", () => {
    const rows = [{ Nom: "A", amount_paid: "40 000", Status: "sent", Notes: "x", vide: "" }, { Nom: "B", amount_paid: "0", Status: "", Notes: "", vide: "" }];
    expect(unmappedColumns(Object.keys(rows[0]), rows, { name: "Nom" })).toEqual({ refused: ["amount_paid", "Status"], unread: ["Notes"] });
    expect(unmappedColumns(["amount_paid"], [{ amount_paid: "0,00" }], {})).toEqual({ refused: [], unread: [] });
  });
});
