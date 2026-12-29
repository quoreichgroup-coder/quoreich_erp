/*
 * Reprise du stock de départ (V571) : contrôle d'un fichier, reprise, lots, annulation.
 * Nuage = fonctions Supabase ; sur site = routes /api/v1/inventory/opening-batches de l'API Java (même résultat).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import type { StockOpeningRow } from "@/lib/stock-opening";

const sb = supabase as any;
const ROUTE = "/api/v1/inventory/opening-batches";
const source = () => (isApiEnabled() ? "api" : "supabase");

export type StockOpeningAccount = { account_id: string; code: string; name: string; taken: number; stock: number; ledger: number; gap: number };
export type StockOpeningResult = {
  ok: boolean; anomalies: { line: number; message: string }[]; lines: number; items: number; skipped: number; total: number;
  batch_id: string | null; batch_number?: string; accounts?: StockOpeningAccount[]; concordance?: "off" | "warn" | "block"; concordant?: boolean | null;
  counterpart?: { code: string; name: string } | null;
};
export type StockOpeningBatch = {
  id: string; batch_number: string; cutoff_date: string; file_name: string | null; status: "imported" | "cancelled"; line_count: number; item_count: number;
  total_value: number; journal_entry_id: string | null; counterpart: string | null; created_at: string; cancelled_at: string | null; cancel_reason: string | null;
};
export type StockOpeningLine = {
  id: string; quantity: number; unit_cost: number; total_value: number; item_code: string; item_name: string; unit: string | null;
  warehouse_code: string | null; batch_number: string | null; bin_code: string | null; serial_numbers: string[] | null;
};
export type StockOpeningFile = { key: string; name: string; rows: StockOpeningRow[] };

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  return data as T;
}

/** Date des soldes repris au grand livre, ou null (aucune reprise, module Grand livre inactif). */
export function useStockOpeningGlDate(enabled: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-opening-gl-date", tenantId, source()],
    enabled: Boolean(tenantId && enabled), retry: false,
    queryFn: async (): Promise<string | null> => {
      try {
        const r = isApiEnabled() ? await apiGet<{ balance_date: string } | null>(`${ROUTE}/gl-date`) : await rpc<{ balance_date: string } | null>("gl_opening_reference", {});
        return r?.balance_date ?? null;
      } catch (e) {
        if (String((e as { message?: string })?.message ?? "").includes("module_inactive")) return null;
        throw e;
      }
    },
  });
}

/** Contrôle du fichier choisi à la date choisie : la base calcule tout, rien n'est enregistré. */
export function useStockOpeningPreview(file: StockOpeningFile | null, cutoff: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-opening-preview", tenantId, source(), file?.key, cutoff],
    enabled: Boolean(tenantId && file && cutoff), retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false,
    queryFn: () => isApiEnabled()
      ? apiPost<StockOpeningResult>(`${ROUTE}/preview`, { cutoff_date: cutoff, file_name: file!.name, rows: file!.rows })
      : rpc<StockOpeningResult>("preview_stock_opening", { _cutoff: cutoff, _file_name: file!.name, _rows: file!.rows }),
  });
}

export function useStockOpeningBatches() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-opening-batches", tenantId, source()],
    enabled: Boolean(tenantId), retry: false,
    queryFn: async (): Promise<StockOpeningBatch[]> => {
      if (isApiEnabled()) return apiGet<StockOpeningBatch[]>(ROUTE);
      const { data, error } = await sb.from("stock_opening_batches").select("*, account:gl_accounts!stock_opening_batches_counterpart_account_id_fkey(code, name)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((b: any) => ({ ...b, counterpart: b.account ? `${b.account.code} ${b.account.name}` : null }));
    },
  });
}

export function useStockOpeningLines(batchId: string) {
  return useQuery({
    queryKey: ["stock-opening-lines", batchId, source()], retry: false,
    queryFn: async (): Promise<StockOpeningLine[]> => {
      if (isApiEnabled()) return apiGet<StockOpeningLine[]>(`${ROUTE}/${batchId}/lines`);
      const out: StockOpeningLine[] = [];
      // PostgREST plafonne une réponse à 1 000 lignes ; un lot peut en compter 2 000.
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from("stock_movements")
          .select("id, quantity, unit_cost, total_value, serial_numbers, item:items(code, name, unit), warehouse:warehouses(code), batch:stock_batches(batch_number), bin:warehouse_bins(code)")
          .eq("reference_type", "stock_opening").eq("reference_id", batchId).gt("quantity", 0).order("posting_seq").range(from, from + 999);
        if (error) throw error;
        out.push(...(data ?? []).map((m: any) => ({ ...m, item_code: m.item?.code ?? "", item_name: m.item?.name ?? "", unit: m.item?.unit ?? null,
          warehouse_code: m.warehouse?.code ?? null, batch_number: m.batch?.batch_number ?? null, bin_code: m.bin?.code ?? null })));
        if ((data ?? []).length < 1000) return out;
      }
    },
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    for (const key of ["stock-opening-batches", "stock-opening-lines", "stock-opening-preview", "stock-account-reconciliation", "stock-movements", "inventory-items", "items",
      "inventory-kpis", "stock-valuation", "gl-reconciliation", "journal-entries"]) void qc.invalidateQueries({ queryKey: [key] });
  };
}

export function useImportStockOpening() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (v: { cutoff: string; file: StockOpeningFile }) => isApiEnabled()
      ? apiPost<StockOpeningResult>(ROUTE, { cutoff_date: v.cutoff, file_name: v.file.name, rows: v.file.rows })
      : rpc<StockOpeningResult>("import_stock_opening", { _cutoff: v.cutoff, _file_name: v.file.name, _rows: v.file.rows }),
    onSuccess: (r) => { if (r.batch_id) refresh(); },
  });
}

export function useCancelStockOpening() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (v: { id: string; reason: string }) => isApiEnabled()
      ? apiPost(`${ROUTE}/${v.id}/cancel`, { reason: v.reason }) : rpc("cancel_stock_opening_batch", { _batch_id: v.id, _reason: v.reason }),
    onSuccess: refresh,
  });
}
