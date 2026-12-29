import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import { catalogError } from "@/lib/catalog-message";

export type Asset = {
  id: string; tenant_id: string; asset_code: string; name: string; category_id: string | null;
  category: { name: string } | null; acquisition_date: string; acquisition_cost: number | null;
  accumulated_depreciation: number | null; net_book_value: number | null; salvage_value: number | null;
  useful_life_months: number; depreciation_method: string; status: string;
  in_service_date: string | null; opening_accumulated: number | null; opening_date: string | null;
  location: string | null; assigned_to: string | null; warranty_expiry: string | null; next_maintenance: string | null;
  source_ap_invoice_line_id?: string | null; source_ap_journal_entry_id?: string | null;
  source_posting?: { journal_entry_id: string; piece_number: string; status: string } | null;
};
export type AssetKpis = { active_count: number; disposed_count: number; gross_value: number | null; accumulated: number | null; net_book_value: number | null; depreciation_ytd: number | null };
export type AssetPlanRow = { period: string; openingNBV: number | null; depreciationCharge: number | null; accumulatedDep: number | null; closingNBV: number | null; origin: "posted" | "forecast" };
export type AssetReportRow = { month: string; linear: number | null; declining: number | null; total: number | null; gross_value: number | null; accumulated: number | null; net_book_value: number | null };
export type AssetDepreciationEntry = { id: string; asset_id: string; period_date: string; amount: number | null; accumulated: number | null; net_book_value: number | null; kind: string; journal_entry_id: string | null; asset: { name: string; asset_code: string; depreciation_method: string } | null; entry: { piece_number: string; status: string } | null };
type AssetRead = { key: string; table: string; endpoint: string; select?: string; order: string; ascending?: boolean; assetId?: string };

async function assetRows<T>(config: AssetRead, tenantId: string, signal: AbortSignal): Promise<T[]> {
  if (isApiEnabled()) return apiGet<T[]>(config.endpoint, { signal });
  const rows: T[] = [];
  let previousPage: string | undefined;
  for (;;) {
    let query = (supabase as any).from(config.table).select(config.select ?? "*", { count: "exact" }).eq("tenant_id", tenantId);
    if (config.assetId) query = query.eq("asset_id", config.assetId);
    query = query.order(config.order, { ascending: config.ascending ?? true });
    if (config.order !== "id") query = query.order(config.table === "fixed_assets_register_view" ? "asset_id" : "id");
    const { data, error, count } = await query.range(rows.length, rows.length + 499).abortSignal(signal).retry(false);
    if (error) throw error;
    if (!data?.length) {
      if (typeof count === "number" && rows.length < count) throw await catalogError("assets", () => tr("assets:hooks.read_incomplete"));
      break;
    }
    const page = JSON.stringify(data);
    if (page === previousPage) throw await catalogError("assets", () => tr("assets:hooks.pagination_stuck"));
    previousPage = page;
    rows.push(...data);
    if (typeof count === "number" && rows.length >= count) break;
  }
  return rows;
}

export function useAssetRows<T>(config: AssetRead) {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const query = useQuery({
    queryKey: [config.key, tenantId, isApiEnabled() ? "api" : "supabase", config.endpoint],
    enabled: !!tenantId, retry: false,
    queryFn: ({ signal }) => assetRows<T>(config, tenantId!, signal),
  });
  return { ...query, isLoading: (!tenantId && !tenant.isError) || query.isLoading,
    isError: Boolean(tenant.isError || query.isError), error: tenant.error ?? query.error,
    refetch: () => !tenantId || tenant.isError ? tenant.refetch() : query.refetch() };
}

export function useAssets() {
  return useAssetRows<Asset>({ key: "assets", table: "asset_read_view", endpoint: "/api/v1/assets", order: "asset_code" });
}
export function useAssetCategories() {
  return useAssetRows<{ id: string; name: string }>({ key: "asset-categories", table: "asset_categories", endpoint: "/api/v1/assets/categories", order: "name" });
}
export function useAssetRegister() {
  return useAssetRows<{ asset_id: string; asset_code: string; name: string; category_name: string | null; acquisition_date: string; acquisition_cost: number | null; accumulated_depreciation: number | null; net_book_value: number | null; salvage_value: number | null; depreciation_method: string; useful_life_months: number; status: string; location: string | null; assigned_to: string | null }>({ key: "assets-register", table: "fixed_assets_register_view", endpoint: "/api/v1/assets/register", order: "acquisition_date", ascending: false });
}
export function useAssetDisposals() {
  return useAssetRows<{ id: string; asset_id: string; disposal_date: string; disposal_type: string; sale_price: number | null; net_book_value_at_disposal: number | null; gain_loss: number | null; notes: string | null; journal_entry_id: string | null; source_ar_invoice_line_id?: string | null; treasury_transaction_id?: string | null; entry: { piece_number: string; status: string } | null }>({ key: "asset-disposals", table: "asset_disposals_read_view", endpoint: "/api/v1/assets/disposals", order: "disposal_date", ascending: false });
}
export function useAssetDepreciationEntries(assetId?: string) {
  return useAssetRows<AssetDepreciationEntry>({ key: "depreciation-entries", table: "asset_depreciation_entries_read_view", endpoint: `/api/v1/assets/depreciation-entries${assetId ? `?assetId=${encodeURIComponent(assetId)}` : ""}`, assetId, order: "period_date" });
}

export function useAssetKpis() {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const query = useQuery({
    queryKey: ["asset-kpis", tenantId, isApiEnabled() ? "api" : "supabase"], enabled: !!tenantId, retry: false,
    queryFn: async ({ signal }): Promise<AssetKpis> => {
      let result: AssetKpis | null;
      if (isApiEnabled()) result = await apiGet<AssetKpis | null>("/api/v1/assets/kpis", { signal });
      else {
        const { data, error } = await (supabase as any).from("asset_kpis_view").select("*").eq("tenant_id", tenantId).maybeSingle().abortSignal(signal).retry(false);
        if (error) throw error;
        result = data;
      }
      return result ?? { active_count: 0, disposed_count: 0, gross_value: 0, accumulated: 0, net_book_value: 0, depreciation_ytd: 0 };
    },
  });
  return { ...query, isLoading: (!tenantId && !tenant.isError) || query.isLoading,
    isError: Boolean(tenant.isError || query.isError), error: tenant.error ?? query.error,
    refetch: () => !tenantId || tenant.isError ? tenant.refetch() : query.refetch() };
}

function useAssetRpcRead<T>(key: string, endpoint: string, name: string, args: Record<string, unknown>, enabled = true) {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const query = useQuery({
    queryKey: [key, tenantId, isApiEnabled() ? "api" : "supabase", args], enabled: !!tenantId && enabled, retry: false,
    queryFn: async ({ signal }): Promise<T[]> => {
      if (isApiEnabled()) return apiGet<T[]>(endpoint, { signal });
      const { data, error } = await (supabase as any).rpc(name, args).abortSignal(signal).retry(false);
      if (error) throw error;
      return data ?? [];
    },
  });
  return { ...query, isLoading: enabled && ((!tenantId && !tenant.isError) || query.isLoading),
    isError: Boolean(tenant.isError || query.isError), error: tenant.error ?? query.error,
    refetch: () => !tenantId || tenant.isError ? tenant.refetch() : query.refetch() };
}
export function useAssetDepreciationPlan(assetId?: string) {
  return useAssetRpcRead<AssetPlanRow>("asset-depreciation-plan", `/api/v1/assets/${assetId}/depreciation-plan`, "get_asset_depreciation_plan", { _asset: assetId }, !!assetId);
}
export function useAssetReporting(from: string, to: string, enabled = true) {
  return useAssetRpcRead<AssetReportRow>("asset-reporting", `/api/v1/assets/reporting?${new URLSearchParams({ from, to })}`, "get_asset_reporting", { _from: from, _to: to }, enabled);
}
