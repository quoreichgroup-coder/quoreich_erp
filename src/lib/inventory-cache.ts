/** Invalidate every operational projection when a source document changes stock. */
export const INVENTORY_QUERY_KEYS = ["items", "item-locations", "stock-movements", "stock-movements-audit", "stock-valuation",
  "inventory-kpis", "inventory-kpis-view", "low-stock", "inventory-valuation-by-category", "inventory-turnover",
  "stock-aging", "inventory-slow-moving", "inventory-variance", "inventory-cycle-analysis", "inventory-cycle-plan"] as const;
