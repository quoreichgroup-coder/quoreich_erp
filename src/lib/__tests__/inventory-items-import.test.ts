import { describe, expect, it } from "vitest";
import { IMPORT_TEMPLATES, buildCsvTemplate } from "@/lib/import-templates";
import { buildXlsx } from "@/lib/xlsx";

describe("article catalogue file contract", () => {
  it("advertises the catalogue columns, including distinct stable reference codes", () => {
    expect(IMPORT_TEMPLATES.items.required).toEqual(["name"]);
    expect(buildCsvTemplate("items").split("\r\n")[0].split(";")).toEqual(expect.arrayContaining([
      "code", "external_id", "item_type", "unit_code", "category_code", "sales_price_currency",
    ]));
    expect(buildCsvTemplate("items")).not.toMatch(/quantity_on_hand|average_cost/);
  });

  it("preserves typed XLSX decimal cells and the exact UTF-8 CSV file format", async () => {
    const { readInventoryImportFile, mapInventoryImportRows } = await import("@/lib/inventory-items-import");
    const bytes = buildXlsx([
      { name: "Imprimante", price: 12.5 },
      { name: "Rouleau", price: "9 007 199 254 740 993,25" },
    ], [{ key: "name", header: "Nom" }, { key: "price", header: "Prix de vente" }]);
    const workbook = await readInventoryImportFile({
      name: "articles.xlsx", size: bytes.length, arrayBuffer: async () => bytes.slice().buffer,
    } as File);
    expect(mapInventoryImportRows(workbook, { Nom: "name", "Prix de vente": "selling_price" }, "fr").map(r => r.data))
      .toEqual([{ name: "Imprimante", selling_price: "12,5" }, { name: "Rouleau", selling_price: "9 007 199 254 740 993,25" }]);
    // A workbook producer can write more digits into XML than a JS Number can hold.
    const numericWorkbook = {
      ...workbook,
      records: [{ line: 2, values: { Nom: "Exact", "Prix de vente": "9007199254740993.25" }, numericHeaders: ["Prix de vente"] }],
    };
    expect(mapInventoryImportRows(numericWorkbook, { Nom: "name", "Prix de vente": "selling_price" }, "fr")[0].data.selling_price)
      .toBe("9007199254740993,25");
    const csv = await readInventoryImportFile({
      name: "articles.csv", size: 40, text: async () => '\uFEFFNom;Prix de vente\nDémo;"12,50"\n',
    } as File);
    expect(csv.records[0]).toMatchObject({ line: 2, values: { Nom: "Démo", "Prix de vente": "12,50" } });
  });

  it("rejects known quantity or CMP headers before mapping can hide them", async () => {
    const { readInventoryImportFile } = await import("@/lib/inventory-items-import");
    await expect(readInventoryImportFile({
      name: "articles.csv", size: 25, text: async () => "name;Stock initial\nDémo;2\n",
    } as File)).rejects.toThrow("Stock initial");
  });
});
