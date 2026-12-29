import type { QueryClient } from "@tanstack/react-query";

export const invalidateDocumentPrices = (client: QueryClient) => client.invalidateQueries({ queryKey: ["document-price"] });

/** Invalidate every operational projection when a source document changes stock. */
export const INVENTORY_QUERY_KEYS = ["items", "item-locations", "stock-movements", "stock-movements-audit", "stock-valuation",
  "inventory-kpis", "inventory-kpis-view", "low-stock", "inventory-valuation-by-category", "inventory-turnover",
  "stock-projection", "replenishment-rule-scope", "stock-aging", "inventory-slow-moving", "inventory-variance", "inventory-cycle-analysis", "inventory-cycle-plan",
  "stock-types", "stock-type-postings", "stock-batches", "stock-serials", "bin-stock", "stock-account-reconciliation"] as const;
