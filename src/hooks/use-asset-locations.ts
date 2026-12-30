import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import { catalogError } from "@/lib/catalog-message";
import { supabase } from "@/integrations/supabase/client";
import { useAssetRows } from "@/hooks/use-asset-read";

export type AssetLocations = { tenant_id: string; locations: string[]; managed_asset_ids: string[] };
export type AssetMovement = { id: string; tenant_id: string; asset_id: string; asset_code: string; asset_name: string; movement_date: string; movement_type: "transfer" | "assignment"; from_location: string | null; to_location: string | null; from_assigned_to: string | null; to_assigned_to: string | null; reason: string | null; created_at: string };
const db = supabase as SupabaseClient;

export function useAssetMovements() {
  return useAssetRows<AssetMovement>({ key: "asset-movements", table: "asset_movement_events_read_view", endpoint: "/api/v1/assets/movements", order: "movement_date", ascending: false });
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
      if (result?.tenant_id !== tenantId) throw await catalogError("assets", () => tr("assets:hooks.locations_company_mismatch"));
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
      if (!tenantId) throw await catalogError("assets", () => tr("assets:hooks.no_company"));
      const args = { _asset: assetId, _movement_date: movementDate, _to_location: location.trim() || null, _to_assigned_to: assignedTo?.trim() ?? null, _reason: reason.trim(), _expected_tenant: tenantId };
      let result: { asset_id: string; tenant_id: string; location: string | null };
      if (isApiEnabled()) result = await apiPost("/api/v1/assets/actions/record_asset_movement", args);
      else {
        const { data, error } = await db.rpc("record_asset_movement", args).retry(false);
        if (error) throw new Error(error.message);
        result = data;
      }
      if (result?.tenant_id !== tenantId || result.asset_id !== assetId) throw await catalogError("assets", () => tr("assets:hooks.movement_asset_mismatch"));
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
