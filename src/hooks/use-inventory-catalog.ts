import { tr } from "@/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenantId } from "@/hooks/use-tenant";
import { useInventoryRows } from "@/hooks/use-inventory-read";
import { isApiEnabled } from "@/api/client";
import { invalidateDocumentPrices } from "@/lib/inventory-cache";
import { invRpc } from "@/lib/inventory-api";

export interface CatalogueReference {
  id: string;
  code: string;
  name: string;
  active: boolean;
}

export interface CatalogueUnit extends CatalogueReference {
  precision: number;
}

export interface CatalogueSeries extends CatalogueReference {
  prefix: string;
  width: number;
  next_number: number;
  is_default: boolean;
  /** Format à segments ({PREFIX}, {CAT}, {SEQn}) ; null = préfixe + largeur (V374). */
  format?: string | null;
}

export interface CatalogueCategory extends CatalogueReference {
  default_unit_id: string | null;
  default_item_type: string | null;
  default_warehouse_id: string | null;
  account_set_id: string | null;
  series_id: string | null;
}

type CataloguePermission = "inventory.manage_catalog" | "inventory.manage_prices" | "inventory.settings"
  | "inventory.import" | "inventory.export" | "inventory.assign_equipment";

export interface InventoryCatalogue {
  units: CatalogueUnit[];
  categories: CatalogueCategory[];
  series: CatalogueSeries[];
  permissions: Record<CataloguePermission, boolean>;
}

export type CatalogueAction = "save_item" | "save_unit" | "save_category" | "save_series" | "bulk_items";
type ActionResult = {
  id?: string;
  applied?: boolean;
  results?: { id: string; ok: boolean; error?: string }[];
};

async function catalogueRpc<T>(action: CatalogueAction | "read", data: Record<string, unknown>): Promise<T> {
  const result = await invRpc("inventory_catalog", { _action: action, _data: data });
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

const catalogueKey = (tenantId: string | undefined) => ["inventory-catalogue", tenantId, isApiEnabled() ? "api" : "supabase"];

export function useInventoryCatalogue(enabled = true) {
  const tenant = useTenantId();
  const query = useQuery({
    queryKey: catalogueKey(tenant.data),
    enabled: enabled && !!tenant.data,
    queryFn: () => catalogueRpc<InventoryCatalogue>("read", { expected_tenant: tenant.data }),
    retry: false,
  });
  return query;
}

export function useCatalogueMutation() {
  const { data: tenantId } = useTenantId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ action, data }: { action: CatalogueAction; data: Record<string, unknown> }) => {
      if (!tenantId) throw new Error(tr("inventory:messages.no_company_selected"));
      return catalogueRpc<ActionResult>(action, { ...data, expected_tenant: tenantId });
    },
    retry: false,
    onSuccess: (result) => {
      if (result.applied === false) return;
      void client.invalidateQueries({ queryKey: catalogueKey(tenantId) });
      // Keep the catalogue, document pickers and other existing item consumers coherent.
      void client.invalidateQueries({ queryKey: ["items"] });
      void invalidateDocumentPrices(client);
      void client.invalidateQueries({ queryKey: ["sellable-items", tenantId] });
      void client.invalidateQueries({ queryKey: ["stock-valuation", tenantId] });
    },
  });
}

export interface SellableCatalogueItem {
  id: string;
  code: string;
  name: string;
  category: string | null;
  unit: string;
  selling_price: number | string | null;
  selling_price_exact?: string | null;
  sales_price_currency: string | null;
}

export function useSellableCatalogue() {
  return useInventoryRows<SellableCatalogueItem>({
    key: "sellable-items",
    table: "items",
    endpoint: "/api/v1/sales/sellable-items",
    select: "id, code, name, category, unit, selling_price, selling_price_exact:selling_price::text, sales_price_currency",
    filters: [["status", "eq", "active"]],
    order: [["name"], ["id"]],
  });
}
