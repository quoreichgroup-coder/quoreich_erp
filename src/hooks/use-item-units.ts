import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { invRpc } from "@/lib/inventory-api";
import { tr } from "@/i18n";
import type { ItemUnitRow } from "@/lib/item-units";

/* Unités alternatives d'un article (V348) : lecture par la société, écriture par item_units_save (droit de la fiche article). */
const db = supabase as any;

export function useItemUnits(itemId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["item-units", tenantId, itemId],
    enabled: Boolean(tenantId && itemId),
    queryFn: async (): Promise<ItemUnitRow[]> => {
      if (isApiEnabled()) return apiGet<ItemUnitRow[]>(`/api/v1/inventory/item-units?itemId=${itemId}`);
      const { data, error } = await db.from("item_units").select("*, unit:inventory_units(code, name, precision)")
        .eq("item_id", itemId).order("numerator");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useSaveItemUnits(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rows: ItemUnitRow[]) => {
      const units = rows.map((r) => ({ unit_id: r.unit_id, numerator: Number(r.numerator), denominator: Number(r.denominator || 1),
        purchase_default: r.purchase_default, sales_default: r.sales_default, active: r.active }));
      const { error } = await invRpc("item_units_save", { _item: itemId, _units: units });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["item-units"] }); toast.success(tr("common:inventoryItemUnits.saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}
