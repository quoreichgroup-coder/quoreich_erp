import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { supabase } from "@/integrations/supabase/client";

export type AssetLocations = { tenant_id: string; locations: string[]; managed_asset_ids: string[] };
const db = supabase as SupabaseClient;

export function useAssetLocations() {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const query = useQuery({
    queryKey: ["asset-locations", tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: !!tenantId,
    retry: false,
    queryFn: async ({ signal }): Promise<AssetLocations> => {
      let result: AssetLocations;
      if (isApiEnabled()) result = await apiGet<AssetLocations>("/api/v1/assets/locations", { signal });
      else {
        const { data, error } = await db.rpc("list_asset_locations").abortSignal(signal).retry(false);
        if (error) throw new Error(error.message);
        result = data;
      }
      if (result?.tenant_id !== tenantId) throw new Error("Les localisations reçues ne correspondent pas à la société sélectionnée.");
      return result;
    },
  });
  return { ...query, isLoading: (!tenantId && !tenant.isError) || query.isLoading,
    isError: Boolean(tenant.isError || query.isError), error: tenant.error ?? query.error,
    refetch: () => !tenantId || tenant.isError ? tenant.refetch() : query.refetch() };
}

export function useSetAssetLocation() {
  const { data: tenantId } = useTenantId();
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async ({ assetId, location }: { assetId: string; location: string }) => {
      if (!tenantId) throw new Error("Aucune société sélectionnée.");
      const args = { _asset: assetId, _location: location.trim() || null, _expected_tenant: tenantId };
      let result: { id: string; tenant_id: string; location: string | null };
      if (isApiEnabled()) result = await apiPost("/api/v1/assets/actions/set_asset_location", args);
      else {
        const { data, error } = await db.rpc("set_asset_location", args).retry(false);
        if (error) throw new Error(error.message);
        result = data;
      }
      if (result?.tenant_id !== tenantId || result.id !== assetId) throw new Error("La localisation reçue ne correspond pas à l’immobilisation sélectionnée.");
      return result;
    },
    onMutate: () => tenantId,
    onSuccess: (_result, _args, company) => {
      for (const key of ["assets", "assets-register", "asset-locations"]) {
        void client.invalidateQueries({ queryKey: [key, company] });
      }
    },
  });
}
