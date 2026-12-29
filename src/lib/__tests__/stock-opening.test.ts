import { describe, expect, it } from "vitest";
import { buildXlsx, readXlsx } from "@/lib/xlsx";
import {
  dayAfter, detectStockOpeningColumns, missingStockOpeningColumns, STOCK_OPENING_MAX_ROWS, stockOpeningFileIssues, stockOpeningHeaders, stockOpeningRows,
} from "@/lib/stock-opening";

describe("reprise du stock de départ : lecture du fichier (V571)", () => {
  it("reconnaît le modèle et les en-têtes usuels, dans tous les ordres", () => {
    const modele = detectStockOpeningColumns(stockOpeningHeaders().map((h) => h.header));
    expect(Object.keys(modele)).toHaveLength(10);
    expect(detectStockOpeningColumns(["Qty", "Average Cost", "Item Number", "Location", "UOM"]))
      .toEqual({ item: "Item Number", warehouse: "Location", quantity: "Qty", unit: "UOM", unitCost: "Average Cost" });
    expect(missingStockOpeningColumns(detectStockOpeningColumns(["Libellé", "Prix"]))).toEqual(["col_item", "col_quantity", "col_cost_or_value"]);
    expect(missingStockOpeningColumns(detectStockOpeningColumns(["Code article", "Quantité", "Valeur du stock"]))).toEqual([]);
  });

  it("lit nombres et dates à la française, garde l'illisible pour la base, ignore les lignes vides", () => {
    const m = detectStockOpeningColumns(["Code article", "Dépôt", "Quantité", "Coût unitaire", "Péremption", "N° de série"]);
    expect(stockOpeningRows([
      { "Code article": "CIM-50", "Dépôt": "MAG", "Quantité": "1 250,5", "Coût unitaire": "5 000", "Péremption": "31/12/2041", "N° de série": "" },
      { "Code article": "", "Dépôt": "", "Quantité": "", "Coût unitaire": "" },
      { "Code article": "FER", "Dépôt": "", "Quantité": "dix", "Coût unitaire": "0" },
    ], m, false)).toEqual([
      { line: 2, item: "CIM-50", quantity: "1250.5", warehouse: "MAG", unit_cost: "5000", expiry_date: "2041-12-31" },
      { line: 4, item: "FER", quantity: "dix", unit_cost: "0" },
    ]);
  });

  it("signale un nombre ambigu en CSV, jamais pour une cellule numérique d'Excel", () => {
    const m = detectStockOpeningColumns(["Code article", "Quantité", "Coût unitaire"]);
    const lignes = [{ "Code article": "A", "Quantité": "1.500", "Coût unitaire": "12.345" }];
    expect(stockOpeningFileIssues(lignes, m, false)).toHaveLength(2);
    expect(stockOpeningFileIssues(lignes, m, true)).toEqual([]);
    expect(stockOpeningRows(lignes, m, true)[0]).toMatchObject({ quantity: "1.5", unit_cost: "12.345" });
    expect(stockOpeningFileIssues([{ "Code article": "A", "Quantité": "1,500", "Coût unitaire": "1" }], m, true)).toHaveLength(1);
  });

  it("refuse avant l'envoi un fichier vide, trop long ou aux dates mélangées", () => {
    const m = detectStockOpeningColumns(["Code article", "Quantité", "Valeur", "Péremption"]);
    expect(stockOpeningFileIssues([], m, false)).toHaveLength(1);
    const ligne = (p: string) => ({ "Code article": "A", "Quantité": "1", "Valeur": "1", "Péremption": p });
    expect(stockOpeningFileIssues(Array.from({ length: STOCK_OPENING_MAX_ROWS + 1 }, () => ligne("")), m, false)[0]).toContain("2001");
    expect(stockOpeningFileIssues([ligne("31/12/2041"), ligne("12/31/2041")], m, false)).toHaveLength(1);
    expect(stockOpeningRows([ligne("12/31/2041")], m, false)[0].expiry_date).toBe("2041-12-31");
  });

  it("relit le modèle Excel rempli", async () => {
    const colonnes = stockOpeningHeaders().map((h) => ({ key: h.key as string, header: h.header }));
    const { headers, records } = await readXlsx(buildXlsx<Record<string, unknown>>([{ item: "CIM-50", warehouse: "MAG", quantity: 40, unitCost: 5000.125 }], colonnes).slice().buffer as ArrayBuffer);
    expect(stockOpeningRows(records, detectStockOpeningColumns(headers), true)).toEqual([{ line: 2, item: "CIM-50", quantity: "40", warehouse: "MAG", unit_cost: "5000.125" }]);
  });

  it("propose le lendemain des soldes du grand livre", () => expect(dayAfter("2026-12-31")).toBe("2027-01-01"));
});
