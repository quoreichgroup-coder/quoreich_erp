import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPatch, apiPost, isApiEnabled } from "@/api/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";

/*
 * Lots (V343) : la base crée les lots des entrées sans lot et applique le FEFO ; l'écran liste les lots, en crée à
 * l'avance (numéro du fournisseur) et corrige une date avec un motif (droit « Statut du stock », V760).
 */
const db = supabase as any;

export interface StockBatch {
  id: string; item_id: string; batch_number: string; production_date: string | null; expiry_date: string | null;
  created_at: string; quantity: string; item?: { code: string; name: string; unit: string | null } | null;
  /** Dernière correction des dates (V760) : qui, quand, pourquoi. */
  correction?: { created_at: string; created_by_name: string | null; reason: string } | null;
}

export function useStockBatches() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-batches", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<StockBatch[]> => {
      if (isApiEnabled()) return apiGet<StockBatch[]>("/api/v1/inventory/batches");
      const [batches, stock] = await Promise.all([
        readAll(db.from("stock_batches").select("id, item_id, batch_number, production_date, expiry_date, created_at, item:items(code, name, unit), corrections:stock_batch_corrections(id, created_at, created_by_name, reason)")
          .order("id", { ascending: false, referencedTable: "stock_batch_corrections" }).limit(1, { referencedTable: "stock_batch_corrections" })
          .order("expiry_date", { ascending: true, nullsFirst: false }), "id"),
        readAll(db.from("item_batch_stock").select("batch_id, quantity"), "batch_id", "warehouse_id"),
      ]);
      if (batches.error) throw batches.error;
      if (stock.error) throw stock.error;
      const totals = new Map<string, number>();
      for (const s of stock.data ?? []) totals.set(s.batch_id, (totals.get(s.batch_id) ?? 0) + Number(s.quantity));
      return (batches.data ?? []).map(({ corrections, ...b }: StockBatch & { corrections?: StockBatch["correction"][] }) => ({ ...b, correction: corrections?.[0] ?? null, quantity: String(totals.get(b.id) ?? 0) }));
    },
  });
}

/** Lots ou numéros de série en stock dans un dépôt, pour choisir ce qui sort (V811). Aucune lecture si l'article n'est pas suivi. */
export function useTrackedStock(mode: string | null | undefined, itemId: string, warehouseId: string) {
  const { data: tenantId } = useTenantId();
  const ready = Boolean(tenantId && itemId && warehouseId);
  const batches = useQuery({
    queryKey: ["stock-batches", tenantId, "depot", itemId, warehouseId], enabled: ready && mode === "batch",
    queryFn: async (): Promise<{ batch_id: string; quantity: string; batch: { batch_number: string; expiry_date: string | null } | null }[]> => {
      if (isApiEnabled()) return apiGet(`/api/v1/inventory/batch-stock?itemId=${itemId}&warehouseId=${warehouseId}`);
      const { data, error } = await readAll(db.from("item_batch_stock").select("batch_id, quantity, batch:stock_batches(batch_number, expiry_date)")
        .eq("item_id", itemId).eq("warehouse_id", warehouseId).gt("quantity", 0), "batch_id");
      if (error) throw error;
      return data;
    },
  });
  const serials = useQuery({
    queryKey: ["stock-serials", tenantId, "depot", itemId, warehouseId], enabled: ready && mode === "serial",
    queryFn: async (): Promise<{ id: string; serial_number: string; status: string; warehouse_id: string | null }[]> => {
      if (isApiEnabled()) return apiGet(`/api/v1/inventory/serials?itemId=${itemId}`);
      const { data, error } = await readAll(db.from("stock_serials").select("id, serial_number, status, warehouse_id")
        .eq("item_id", itemId).eq("warehouse_id", warehouseId).eq("status", "in_stock"), "id");
      if (error) throw error;
      return data;
    },
  });
  const read = mode === "serial" ? serials : batches;
  return {
    mode, tracked: ready && (mode === "batch" || mode === "serial"), isError: read.isError, error: read.error,
    batches: (batches.data ?? []).filter((b) => Number(b.quantity) > 0)
      .sort((a, b) => (a.batch?.expiry_date ?? "9999").localeCompare(b.batch?.expiry_date ?? "9999")),
    serials: (serials.data ?? []).filter((s) => s.status === "in_stock" && s.warehouse_id === warehouseId)
      .sort((a, b) => a.serial_number.localeCompare(b.serial_number)),
  };
}

export function useSaveBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id?: string; item_id?: string; batch_number?: string; production_date?: string | null; expiry_date?: string | null; reason?: string }) => {
      const { id, reason, ...values } = input;
      if (isApiEnabled()) { if (id) await apiPatch(`/api/v1/inventory/batches/${id}`, { ...values, reason }); else await apiPost("/api/v1/inventory/batches", values); return; }
      if (id) {
        const { error } = await db.rpc("correct_stock_batch", { _batch: id, _production_date: values.production_date ?? null, _expiry_date: values.expiry_date ?? null, _reason: reason });
        if (error) throw error;
        return;
      }
      const { data, error } = await db.from("stock_batches").insert({ ...values, tenant_id: await fetchTenantId() }).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("common:inventoryBins.rightRequired"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["stock-batches"] }); toast.success(tr("common:inventoryBatches.saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}
