import { describe, expect, it } from "vitest";
import { inventoryCloseDocument, inventoryClosePrintSnapshot, inventoryCountSheetDocument, stockMovementDocument, type StockMovementPrintRow } from "@/lib/inventory-print";

const movement = (changes: Partial<StockMovementPrintRow> = {}): StockMovementPrintRow => ({
  id: "movement-out", date: "2026-11-29", type: "adjustment", label: "Ajustement", itemId: "item", code: "A1", name: "Farine",
  unit: "kg", warehouseId: "warehouse-a", warehouse: "D1 — Principal", quantity: 0.25, unitCost: 10.49125, value: 2.6228125,
  referenceType: "manual_adjustment", referenceId: "adjustment-1", journalEntryId: "journal-1", journalPieceNumber: "OD-001", reason: "Écart confirmé",
  ...changes,
});

const closing = (snapshot: unknown) => ({
  id: "close-1", period: "2026-11", closed_at: "2026-12-01T10:30:00Z", closed_by: "controller-1",
  total_qty: 0.25, total_value: 2.6228125, items_count: 1, snapshot,
});
const lines = [{ item_id: "item", code: "A1", name: "Farine", category: "Alimentaire", unit: "kg", qty: 0.25, unit_cost: 10.49125, value: 2.6228125 }];
const plain = (text: string) => text.replace(/[\u202f\u00a0]/g, " ");

describe("pièces de stock", () => {
  it("conserve les fractions, les unités, la devise et les références de chaque mouvement", () => {
    const doc = stockMovementDocument([movement()], "EUR");
    const printed = plain(JSON.stringify(doc));
    for (const text of ["0,25", "10,49125", "2,6228125", "kg", "EUR", "movement-out", "manual_adjustment", "adjustment-1", "OD-001", "journal-1"]) {
      expect(printed).toContain(text);
    }
    expect(doc.header).toContainEqual(["Devise", "EUR"]);
    expect(doc.amountInWords).toBe(false);
    expect(doc.signatures).toEqual(["Magasinier", "Contrôleur de stock"]);
  });

  it("sépare les quantités par unité au lieu de cumuler kg et pièces", () => {
    const doc = stockMovementDocument([movement({ quantity: 10, value: 100 }), movement({ id: "movement-2", unit: "pièce", quantity: 5, value: 50 })], "XOF");
    expect(doc.footer).toContainEqual(["Quantité nette (kg)", "10"]);
    expect(doc.footer).toContainEqual(["Quantité nette (pièce)", "5"]);
    expect(doc.footer).toContainEqual(["Valeur nette (XOF)", "150", true]);
    expect(doc.footer.some(([label, value]) => /quantité/i.test(label) && value === "15")).toBe(false);
  });

  it("reconnaît uniquement une paire de transfert explicitement liée", () => {
    const outgoing = movement({ type: "transfer_out", label: "Transfert (sortie)", referenceType: "stock_transfer", referenceId: "transfer-1", quantity: -0.25, value: -2.6228125 });
    const incoming = movement({ id: "movement-in", type: "transfer_in", label: "Transfert (entrée)", referenceType: "stock_transfer", referenceId: "transfer-1",
      warehouseId: "warehouse-b", warehouse: "D2 — Secondaire" });
    const doc = stockMovementDocument([outgoing, incoming], "XOF");
    expect(doc.title).toBe("Bon de transfert de stock");
    expect(doc.header).toContainEqual(["Référence transfert", "transfer-1"]);
    expect(doc.footer).toContainEqual(["Quantité nette (kg)", "0"]);
    expect(doc.footer).toContainEqual(["Valeur nette (XOF)", "0", true]);
  });

  it("ne présente ni une jambe seule ni des transferts historiques non liés comme un bon complet", () => {
    const outgoing = movement({ type: "transfer_out", label: "Transfert (sortie)", referenceType: "transfer", referenceId: null, quantity: -0.25, value: -2.6228125 });
    const incoming = movement({ id: "movement-in", type: "transfer_in", label: "Transfert (entrée)", referenceType: "transfer", referenceId: null });
    expect(stockMovementDocument([outgoing], "XOF").title).toBe("Relevé de mouvements de transfert");
    expect(stockMovementDocument([outgoing, incoming], "XOF").title).toBe("Relevé de mouvements de transfert");
    expect(stockMovementDocument([{ ...outgoing, referenceType: "stock_transfer", referenceId: "transfer-1" }], "XOF").title)
      .toBe("Relevé de mouvements de transfert");
  });

  it("ne réunit pas deux transferts distincts par date, article et quantité", () => {
    const outgoing = movement({ type: "transfer_out", label: "Transfert (sortie)", referenceType: "stock_transfer", referenceId: "transfer-1", quantity: -0.25 });
    const incoming = movement({ type: "transfer_in", label: "Transfert (entrée)", referenceType: "stock_transfer", referenceId: "transfer-2" });
    expect(stockMovementDocument([outgoing, incoming], "XOF").title).toBe("Relevé de mouvements de transfert");
  });

  it("n’additionne pas les quantités dont l’unité est absente", () => {
    const doc = stockMovementDocument([movement({ unit: null }), movement({ id: "movement-2", unit: "" })], null);
    expect(doc.header).toContainEqual(["Devise", "Non renseignée"]);
    expect(doc.footer.filter(([label]) => /quantité/i.test(label))).toEqual([]);
    expect(doc.notes).toMatch(/unité non renseignée/i);
  });

  it("ne crée pas de décimales binaires dans les totaux signés", () => {
    const doc = stockMovementDocument([movement({ quantity: 0.1, value: 0.1 }), movement({ id: "second", quantity: 0.2, value: 0.2 })], "XOF");
    expect(doc.footer).toContainEqual(["Quantité nette (kg)", "0,3"]);
    expect(doc.footer).toContainEqual(["Valeur nette (XOF)", "0,3", true]);
  });
});

describe("pièce de clôture de stock", () => {
  it("utilise exclusivement la devise et la date figées, avec les fractions du snapshot moderne", () => {
    const row = closing({ currency: "EUR", basis: "period_end_movements", as_of: "2026-11-30", lines });
    const snapshot = inventoryClosePrintSnapshot(row.snapshot);
    expect(snapshot).toMatchObject({ currency: "EUR", basis: "period_end_movements", asOf: "2026-11-30", historical: false, lines });
    const doc = inventoryCloseDocument(row);
    expect(doc.header).toContainEqual(["Devise figée", "EUR"]);
    expect(doc.header).toContainEqual(["Situation au", "2026-11-30"]);
    expect(doc.header).toContainEqual(["Clôturée par", "controller-1"]);
    expect(doc.footer).toContainEqual(["Quantité totale (kg)", "0,25"]);
    expect(doc.footer).toContainEqual(["Valeur totale (EUR)", "2,6228125", true]);
    const text = plain(JSON.stringify(doc));
    expect(text).toContain("10,49125");
    expect(text).not.toContain("XOF");
    expect(text).not.toContain("Total historique à vérifier");
  });

  it("conserve les snapshots historiques sans leur attribuer la devise actuelle", () => {
    const legacy = lines.map(({ unit: _unit, ...line }) => line);
    expect(inventoryClosePrintSnapshot(legacy)).toMatchObject({ currency: null, basis: null, asOf: null, historical: true, lines: legacy });
    const doc = inventoryCloseDocument(closing(legacy));
    expect(doc.header).toContainEqual(["Devise figée", "Non renseignée"]);
    expect(doc.footer).toContainEqual(["Total historique à vérifier (devise non figée)", "2,6228125", true]);
    expect(doc.footer.some(([label]) => /quantité/i.test(label))).toBe(false);
    expect(JSON.stringify(doc)).not.toContain("XOF");
    expect(doc.notes).toMatch(/historique/i);
  });
});

describe("feuilles de comptage", () => {
  it.each(["first", "recount"] as const)("identifie le dépôt sur la feuille %s sans révéler les valeurs théoriques", (stage) => {
    const item = { item_id: "item", code: "A1", name: "Farine", unit: "kg", expected: 999, counted: 998, cost: 123 };
    const doc = inventoryCountSheetDocument({ campaignId: "campaign", reference: "INV-001", stage,
      warehouseLabel: "D1 — Principal", items: [item] });
    expect(doc.header).toContainEqual(["Dépôt", "D1 — Principal"]);
    expect(doc.rows).toEqual([["A1", "Farine", "kg", "", ""]]);
    expect(JSON.stringify(doc)).not.toMatch(/999|998|123/);
    expect(doc.footer).toEqual([]);
    expect(doc.signatures).toEqual(["Compteur", "Contrôleur (autre personne)"]);
  });
});
