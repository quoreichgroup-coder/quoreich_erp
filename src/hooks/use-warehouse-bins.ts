import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiDelete, apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import type { BinStockRow, BinType, WarehouseBin } from "@/lib/warehouse-bins";

/*
 * Emplacements dans les dépôts (V342) : lecture par la société ; emplacements et emplacements fixes avec le droit
 * « Mouvements de stock » ; le stock par emplacement n'est écrit que par la base (règles R1, R2, R3).
 */
const db = supabase as any;
const KEYS = ["warehouse-bins", "bin-stock", "fixed-bins", "bin-transfers", "warehouses"];
const invalidate = (qc: ReturnType<typeof useQueryClient>) => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); };
const fail = (e: Error) => toast.error(e.message);

export function useWarehouseBins(warehouseId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["warehouse-bins", tenantId, warehouseId],
    enabled: Boolean(tenantId && warehouseId),
    queryFn: async (): Promise<WarehouseBin[]> => {
      if (isApiEnabled()) return apiGet<WarehouseBin[]>(`/api/v1/inventory/bins?warehouseId=${warehouseId}`);
      const [bins, stock] = await Promise.all([
        db.from("warehouse_bins").select("*").eq("warehouse_id", warehouseId).order("code"),
        db.from("item_bin_stock").select("bin_id, quantity").eq("warehouse_id", warehouseId),
      ]);
      if (bins.error) throw bins.error;
      if (stock.error) throw stock.error;
      const totals = new Map<string, number>();
      for (const s of stock.data ?? []) totals.set(s.bin_id, (totals.get(s.bin_id) ?? 0) + Number(s.quantity));
      return (bins.data ?? []).map((b: WarehouseBin) => ({ ...b, quantity: String(totals.get(b.id) ?? 0) }));
    },
  });
}

export function useBinStock(warehouseId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["bin-stock", tenantId, warehouseId],
    enabled: Boolean(tenantId && warehouseId),
    queryFn: async (): Promise<BinStockRow[]> => {
      if (isApiEnabled()) return apiGet<BinStockRow[]>(`/api/v1/inventory/bin-stock?warehouseId=${warehouseId}`);
      const { data, error } = await db.from("item_bin_stock")
        .select("item_id, warehouse_id, bin_id, quantity, first_in_at, item:items(code, name, unit), bin:warehouse_bins(code, bin_type)")
        .eq("warehouse_id", warehouseId).neq("quantity", 0);
      if (error) throw error;
      return (data ?? []).map((r: BinStockRow) => ({ ...r, quantity: String(r.quantity) }));
    },
  });
}

export function useFixedBins(warehouseId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["fixed-bins", tenantId, warehouseId],
    enabled: Boolean(tenantId && warehouseId),
    queryFn: async (): Promise<{ item_id: string; warehouse_id: string; bin_id: string }[]> => {
      if (isApiEnabled()) return apiGet(`/api/v1/inventory/fixed-bins?warehouseId=${warehouseId}`);
      const { data, error } = await db.from("item_fixed_bins").select("item_id, warehouse_id, bin_id").eq("warehouse_id", warehouseId);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useCreateBins() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rows: { warehouse_id: string; code: string; bin_type: BinType; structure_id?: string }[]) => {
      if (isApiEnabled()) { await apiPost("/api/v1/inventory/bins", rows); return; }
      const tenantId = await fetchTenantId();
      const { data, error } = await db.from("warehouse_bins").insert(rows.map((r) => ({ ...r, tenant_id: tenantId }))).select("id");
      if (error) throw error;
      if ((data?.length ?? 0) !== rows.length) throw new Error(tr("common:inventoryBins.rightRequired"));
    },
    onSuccess: (_d, rows) => { invalidate(qc); toast.success(tr("common:inventoryBins.created", { count: rows.length })); },
    onError: fail,
  });
}

export function useSetFixedBin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { item_id: string; warehouse_id: string; bin_id: string | null }) => {
      if (isApiEnabled()) {
        if (input.bin_id) await apiPut("/api/v1/inventory/fixed-bins", input);
        else await apiDelete(`/api/v1/inventory/fixed-bins?itemId=${input.item_id}&warehouseId=${input.warehouse_id}`);
        return;
      }
      const tenantId = await fetchTenantId();
      const request = input.bin_id
        ? db.from("item_fixed_bins").upsert({ ...input, tenant_id: tenantId }, { onConflict: "tenant_id,item_id,warehouse_id" }).select("item_id")
        : db.from("item_fixed_bins").delete().eq("item_id", input.item_id).eq("warehouse_id", input.warehouse_id).select("item_id");
      const { error } = await request;
      if (error) throw error;
    },
    onSuccess: () => { invalidate(qc); toast.success(tr("common:inventoryBins.fixedSaved")); },
    onError: fail,
  });
}

export function useBinTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { item_id: string; from_bin_id: string; to_bin_id: string; quantity: number; reason?: string }) => {
      if (isApiEnabled()) return apiPost<{ number: string }>("/api/v1/inventory/bin-transfers", input);
      const { data, error } = await db.rpc("transfer_between_bins", {
        _item: input.item_id, _from_bin: input.from_bin_id, _to_bin: input.to_bin_id, _quantity: input.quantity, _reason: input.reason ?? null,
      });
      if (error) throw error;
      return data as { number: string };
    },
    onSuccess: (r) => { invalidate(qc); toast.success(tr("common:inventoryBins.transferred", { number: r?.number ?? "" })); },
    onError: fail,
  });
}
