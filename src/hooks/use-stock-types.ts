import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";

/*
 * Types de stock (V346) : libre / contrôle qualité / bloqué par article et dépôt. La base fait entrer les réceptions
 * des articles « réception en contrôle qualité » en contrôle et ne laisse sortir que le libre ; l'écran change le type
 * ou met au rebut (droit inventory.stock_status).
 */
const db = supabase as any;
export type StockType = "unrestricted" | "quality" | "blocked";

export interface StockTypeRow {
  item_id: string; warehouse_id: string; on_hand: string; quality_qty: string; blocked_qty: string; unrestricted_qty: string;
  item?: { code: string; name: string; unit: string | null } | null; warehouse?: { code: string; name: string } | null;
}
export interface StockTypePosting {
  id: string; document_number: string; item_id: string; warehouse_id: string; quantity: string; from_type: StockType;
  to_type: StockType | "scrapped"; reason: string; created_at: string;
  item?: { code: string; name: string } | null; warehouse?: { code: string; name: string } | null;
}

export function useStockTypes() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-types", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<StockTypeRow[]> => {
      if (isApiEnabled()) return apiGet<StockTypeRow[]>("/api/v1/inventory/stock-types");
      const [locations, types] = await Promise.all([
        readAll(db.from("item_locations").select("item_id, warehouse_id, quantity_on_hand, item:items(code, name, unit), warehouse:warehouses(code, name)"), "item_id", "warehouse_id"),
        readAll(db.from("item_stock_types").select("item_id, warehouse_id, quality_qty, blocked_qty"), "item_id", "warehouse_id"),
      ]);
      if (locations.error) throw locations.error;
      if (types.error) throw types.error;
      const restricted = new Map<string, { quality_qty: number; blocked_qty: number }>();
      for (const t of types.data ?? []) restricted.set(`${t.item_id}|${t.warehouse_id}`, { quality_qty: Number(t.quality_qty), blocked_qty: Number(t.blocked_qty) });
      return (locations.data ?? []).map((l: any) => {
        const r = restricted.get(`${l.item_id}|${l.warehouse_id}`) ?? { quality_qty: 0, blocked_qty: 0 };
        const onHand = Number(l.quantity_on_hand);
        return { item_id: l.item_id, warehouse_id: l.warehouse_id, item: l.item, warehouse: l.warehouse, on_hand: String(onHand),
          quality_qty: String(r.quality_qty), blocked_qty: String(r.blocked_qty), unrestricted_qty: String(onHand - r.quality_qty - r.blocked_qty) };
      }).filter((r: StockTypeRow) => Number(r.on_hand) !== 0 || Number(r.quality_qty) + Number(r.blocked_qty) !== 0)
        .sort((a: StockTypeRow, b: StockTypeRow) => (Number(b.quality_qty) + Number(b.blocked_qty)) - (Number(a.quality_qty) + Number(a.blocked_qty)));
    },
  });
}

export function useStockTypePostings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-type-postings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<StockTypePosting[]> => {
      if (isApiEnabled()) return apiGet<StockTypePosting[]>("/api/v1/inventory/stock-type-postings");
      const { data, error } = await db.from("stock_type_postings")
        .select("*, item:items(code, name), warehouse:warehouses(code, name)").order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useChangeStockType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { item_id: string; warehouse_id: string; quantity: number; from_type: StockType; to_type: StockType | "scrapped"; reason: string; batch_id?: string; serial_numbers?: string[] }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/inventory/stock-type-postings", input); return; }
      const common = { _item: input.item_id, _warehouse: input.warehouse_id, _quantity: input.quantity, _from: input.from_type, _reason: input.reason };
      const { error } = input.to_type === "scrapped"
        ? await db.rpc("scrap_restricted_stock", { ...common, ...(input.batch_id ? { _batch_id: input.batch_id } : {}), ...(input.serial_numbers?.length ? { _serial_numbers: input.serial_numbers } : {}) })
        : await db.rpc("change_stock_type", { ...common, _to: input.to_type });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const key of INVENTORY_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] });
      toast.success(tr("common:inventoryStockTypes.saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
