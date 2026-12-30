import { useAssets } from "@/hooks/use-asset-read";
export { useAssets, useAssetCategories } from "@/hooks/use-asset-read";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useTenantId } from "@/hooks/use-tenant";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";
import { apiPost, isApiEnabled } from "@/api/client";



export function useCreateAsset() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (input: { asset_code?: string; name: string; category_id?: string; acquisition_date: string; acquisition_cost: number; salvage_value?: number; useful_life_months?: number; depreciation_method?: string; location?: string; in_service_date?: string; opening_accumulated?: number; opening_date?: string }) => {
      if (!tenantId || !user) throw await catalogError("assets", () => tr("assets:hooks.no_company"));
      if (isApiEnabled()) { await apiPost("/api/v1/assets", input); return; }
      // The generated legacy schema predates V75; the typed input above includes its opening fields.
      const { error } = await (supabase as SupabaseClient).from("assets").insert({ ...input, asset_code: input.asset_code ?? "", tenant_id: tenantId, created_by: user.id, net_book_value: input.acquisition_cost });
      if (error) throw error;
    },
    onSuccess: () => { for (const key of ["assets", "asset-kpis", "assets-register", "asset-reporting", "asset-depreciation-plan", "asset-locations"]) qc.invalidateQueries({ queryKey: [key] }); withCatalog("assets", () => toast.success(tr("assets:hooks.asset_created"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useImportAssetOpeningBalances() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    retry: false,
    mutationFn: async (rows: Record<string, string>[]) => {
      if (!tenantId) throw await catalogError("assets", () => tr("assets:hooks.no_company"));
      if (rows.length < 1 || rows.length > 500) throw await catalogError("assets", () => tr("assets:hooks.import_limits"));
      if (isApiEnabled()) return apiPost("/api/v1/assets/actions/import_asset_opening_balances", { _assets: rows });
      const { data, error } = await (supabase as SupabaseClient).rpc("import_asset_opening_balances", { _assets: rows }).retry(false);
      if (error) throw new Error(error.message);
      return data;
    },
    onSuccess: () => {
      for (const key of ["assets", "asset-kpis", "assets-register", "asset-reporting", "asset-locations"]) qc.invalidateQueries({ queryKey: [key, tenantId] });
      withCatalog("assets", () => toast.success(tr("assets:hooks.opening_imported")));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useCreateAssetCategory() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { name: string; depreciation_method?: string; useful_life_years?: number }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/assets/categories", input); return; }
      const { error } = await supabase.from("asset_categories").insert({ ...input, tenant_id: tenantId! });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["asset-categories"] }); withCatalog("assets", () => toast.success(tr("assets:hooks.category_created"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useAssetKpis() {
  const query = useAssets();
  const assets = query.data ?? [];
  const held = assets.filter(a => a.status !== "disposed");
  const totalCost = held.reduce((s, a) => s + Number(a.acquisition_cost), 0);
  const totalNBV = held.reduce((s, a) => s + Number(a.net_book_value), 0);
  const totalDepreciation = held.reduce((s, a) => s + Number(a.accumulated_depreciation), 0);
  const activeAssets = assets.filter(a => a.status === "active").length;
  const fullyDepreciated = assets.filter(a => a.status === "fully_depreciated").length;

  return { ...query, assets, totalCost, totalNBV, totalDepreciation, activeAssets, fullyDepreciated };
}
