import { tr } from "@/i18n";
import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { invRpc } from "@/lib/inventory-api";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";

/*
 * Réservations manuelles et alertes du contrôle de disponibilité (V349, ST-30) : lecture par la société ; création,
 * annulation (droit inventory.reserve) et sortie sur réservation (droit inventory.adjust) par stock_reservation.
 */
const db = supabase as any;

export interface StockReservation {
  id: string; document_number: string; item_id: string; warehouse_id: string; quantity: string | number;
  issued_quantity: string | number; needed_date: string; reason: string; status: "open" | "closed" | "cancelled";
  cancel_reason: string | null; created_at: string;
}
export interface AvailabilityWarning {
  id: string; source_kind: "sales_order" | "work_order" | "production_order" | "reservation"; source_number: string | null; item_id: string;
  warehouse_id: string | null; free_quantity: string | number; reserved_quantity: string | number; shortfall: string | number; created_at: string;
}

export function useStockReservations() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-reservations", tenantId], enabled: Boolean(tenantId),
    queryFn: async (): Promise<StockReservation[]> => {
      if (isApiEnabled()) return apiGet<StockReservation[]>("/api/v1/inventory/reservations");
      const { data, error } = await readAll(db.from("stock_reservations").select("*").order("needed_date"));
      if (error) throw error;
      return [...(data ?? [])].sort((a: StockReservation, b: StockReservation) => Number(b.status === "open") - Number(a.status === "open"));
    },
  });
}

export function useAvailabilityWarnings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["availability-warnings", tenantId], enabled: Boolean(tenantId),
    queryFn: async (): Promise<AvailabilityWarning[]> => {
      if (isApiEnabled()) return apiGet<AvailabilityWarning[]>("/api/v1/inventory/availability-warnings");
      const { data, error } = await db.from("stock_availability_warnings").select("*").order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useStockReservationAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, data }: { action: "create" | "cancel" | "issue"; data: Record<string, unknown> }) => {
      const { data: result, error } = await invRpc("stock_reservation", { _action: action, _data: data });
      if (error) throw new Error(error.message);
      return result as StockReservation;
    },
    onSuccess: (row, { action }) => {
      for (const k of [...INVENTORY_QUERY_KEYS, "stock-reservations", "availability-warnings", "stock-projection"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(action === "create" ? tr("inventory:messages.res_saved", { number: row.document_number })
        : action === "cancel" ? tr("inventory:messages.res_cancelled", { number: row.document_number }) : tr("inventory:messages.res_issued", { number: row.document_number }));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
