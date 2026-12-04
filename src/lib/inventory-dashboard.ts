type Position = { item_id: string; warehouse_id?: string | null; quantity_on_hand: number; stock_value: number };
type Alert = { item_id: string; quantity_on_hand: number; threshold: number; [key: string]: unknown };
type Movement = { id: string; movement_date: string; movement_type: string; quantity: number; warehouse_id?: string | null; reference_type?: string | null; reference_id?: string | null; item?: { unit?: string | null } | null };
type Count = { status: string; warehouse_id?: string | null };
export function inventoryDashboard<P extends Position, A extends Alert>(input: {
  warehouseId: string; today: string; valuation: P[]; alerts: A[]; movements: Movement[]; counts: Count[];
}) {
  const position = input.valuation.filter((row) => !input.warehouseId || row.warehouse_id === input.warehouseId);
  const quantities = new Map<string, number>();
  for (const row of position) quantities.set(row.item_id, (quantities.get(row.item_id) ?? 0) + Number(row.quantity_on_hand));
  // A depot alert compares its own available quantity with the configured article threshold.
  const alerts = input.alerts.filter((row) => quantities.has(row.item_id) && (quantities.get(row.item_id) ?? 0) < Number(row.threshold))
    .map((row) => ({ ...row, quantity_on_hand: quantities.get(row.item_id) ?? 0 }));
  const mtd = input.movements.filter((row) => (!input.warehouseId || row.warehouse_id === input.warehouseId)
    && row.movement_date >= `${input.today.slice(0, 7)}-01` && row.movement_date <= input.today);
  const transferred = mtd.filter((row) => row.movement_type.startsWith("transfer"));
  const transferIds = new Set(transferred.filter((row) => row.reference_type === "stock_transfer" && row.reference_id).map((row) => row.reference_id));
  const operational = mtd.filter((row) => !row.movement_type.startsWith("transfer") && !row.movement_type.startsWith("adjust"));
  return {
    position, alerts, value: position.reduce((sum, row) => sum + Number(row.stock_value), 0), items: quantities.size,
    outOfStock: [...quantities.values()].filter((quantity) => quantity <= 0).length,
    inbound: operational.filter((row) => Number(row.quantity) > 0).length,
    outbound: operational.filter((row) => Number(row.quantity) < 0).length,
    transfers: transferIds.size,
    unlinkedTransferMovements: transferred.filter((row) => row.reference_type !== "stock_transfer" || !row.reference_id).length,
    adjustments: mtd.filter((row) => row.movement_type.startsWith("adjust")).length,
    openCounts: input.counts.filter((row) => (!input.warehouseId || row.warehouse_id === input.warehouseId) && !["posted", "validated", "cancelled"].includes(row.status)).length,
  };
}
