import { describe, expect, it } from "vitest";
import { inventoryDashboard } from "@/lib/inventory-dashboard";

describe("Tableau de bord Stocks", () => {
  it("filtre toute la position par dépôt et garde les fractions", () => {
    const data = inventoryDashboard({
      warehouseId: "a", today: "2026-11-29",
      valuation: [{ item_id: "one", warehouse_id: "a", quantity_on_hand: 0.25, stock_value: 2.625 }, { item_id: "two", warehouse_id: "b", quantity_on_hand: 4, stock_value: 100 }],
      alerts: [{ item_id: "one", quantity_on_hand: 0.25, threshold: 1 }, { item_id: "two", quantity_on_hand: 4, threshold: 10 }],
      movements: [{ id: "m1", warehouse_id: "a", movement_date: "2026-11-01", movement_type: "receipt", quantity: 0.25, item: { unit: "kg" } }, { id: "future", warehouse_id: "a", movement_date: "2026-12-01", movement_type: "receipt", quantity: 10 }], counts: [],
    });
    expect(data.value).toBe(2.625); expect(data.items).toBe(1);
    expect(data.alerts.map((r) => r.item_id)).toEqual(["one"]);
    expect(data.inbound).toBe(1);
  });
  it("compte un transfert réel une seule fois au niveau société", () => {
    const movement = { movement_date: "2026-11-12", reference_type: "stock_transfer", reference_id: "transfer-one" };
    const data = inventoryDashboard({ warehouseId: "", today: "2026-11-29", valuation: [], alerts: [], counts: [], movements: [
      { ...movement, id: "out", movement_type: "transfer_out", quantity: -2, warehouse_id: "a" },
      { ...movement, id: "in", movement_type: "transfer_in", quantity: 2, warehouse_id: "b" },
    ] });
    expect(data.transfers).toBe(1);
  });
  it("n’invente pas de regroupement pour les anciens transferts sans référence", () => {
    const data = inventoryDashboard({ warehouseId: "", today: "2026-11-29", valuation: [], alerts: [], counts: [], movements: [
      { id: "old-a", movement_date: "2026-11-12", movement_type: "transfer_out", quantity: -2 },
      { id: "old-b", movement_date: "2026-11-12", movement_type: "transfer_in", quantity: 2 },
    ] });
    expect(data.unlinkedTransferMovements).toBe(2); expect(data.transfers).toBe(0);
  });
});
