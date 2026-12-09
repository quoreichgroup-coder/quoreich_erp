import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { supabase } from "@/integrations/supabase/client";

export type AssetLocations = { tenant_id: string; locations: string[]; managed_asset_ids: string[] };
export type AssetMovement = { id: string; tenant_id: string; asset_id: string; asset_code: string; asset_name: string; movement_date: string; movement_type: "transfer" | "assignment"; from_location: string | null; to_location: string | null; from_assigned_to: string | null; to_assigned_to: string | null; reason: string | null; created_at: string };
const db = supabase as SupabaseClient;

export function useAssetMovements() {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const query = useQuery({
    queryKey: ["asset-movements", tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: !!tenantId,
    retry: false,
    queryFn: async ({ signal }): Promise<AssetMovement[]> => {
      if (isApiEnabled()) return apiGet<AssetMovement[]>("/api/v1/assets/movements", { signal });
      const { data, error } = await db.from("asset_movement_events_read_view").select("*").eq("tenant_id", tenantId).order("movement_date", { ascending: false }).abortSignal(signal).retry(false);
      if (error) throw new Error(error.message);
      return (data ?? []) as AssetMovement[];
    },
  });
  return { ...query, isLoading: (!tenantId && !tenant.isError) || query.isLoading, isError: Boolean(tenant.isError || query.isError), error: tenant.error ?? query.error };
}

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
    mutationFn: async ({ assetId, location, assignedTo, movementDate, reason }: { assetId: string; location: string; assignedTo?: string; movementDate: string; reason: string }) => {
      if (!tenantId) throw new Error("Aucune société sélectionnée.");
      const args = { _asset: assetId, _movement_date: movementDate, _to_location: location.trim() || null, _to_assigned_to: assignedTo?.trim() ?? null, _reason: reason.trim(), _expected_tenant: tenantId };
      let result: { asset_id: string; tenant_id: string; location: string | null };
      if (isApiEnabled()) result = await apiPost("/api/v1/assets/actions/record_asset_movement", args);
      else {
        const { data, error } = await db.rpc("record_asset_movement", args).retry(false);
        if (error) throw new Error(error.message);
        result = data;
      }
      if (result?.tenant_id !== tenantId || result.asset_id !== assetId) throw new Error("Le mouvement reçu ne correspond pas à l’immobilisation sélectionnée.");
      return result;
    },
    onMutate: () => tenantId,
    onSuccess: (_result, _args, company) => {
      for (const key of ["assets", "assets-register", "asset-locations", "asset-movements"]) {
        void client.invalidateQueries({ queryKey: [key, company] });
      }
    },
  });
}
