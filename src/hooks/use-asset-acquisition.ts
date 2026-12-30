import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import { catalogError } from "@/lib/catalog-message";
import { supabase } from "@/integrations/supabase/client";

type AcquisitionSource = {
  line_id: string;
  invoice_id: string;
  invoice_number: string;
  invoice_date: string;
  supplier_name: string;
  line_no: number;
  description: string;
  quantity: number;
  account_id: string;
  account_code: string;
  acquisition_cost: number;
  currency: string;
  /** Part reçue avec FNP et soldée par la facture : reclassée des achats vers l'immobilisation à la création. */
  grni_cleared?: number;
};

type AcquisitionAsset = { id: string; asset_code: string; assets?: { id: string; asset_code: string }[] };
const db = supabase as SupabaseClient;
const sourceKey = "asset-acquisition-sources";

export function useAssetAcquisitionSources(enabled: boolean) {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const query = useQuery({
    queryKey: [sourceKey, tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: enabled && !!tenantId,
    retry: false,
    queryFn: async ({ signal }): Promise<AcquisitionSource[]> => {
      if (isApiEnabled()) return apiGet<AcquisitionSource[]>("/api/v1/assets/acquisition-sources", { signal });
      const { data, error } = await db.rpc("list_asset_acquisition_sources").abortSignal(signal).retry(false);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
  return {
    ...query,
    tenantId,
    isLoading: enabled && ((!tenantId && !tenant.isError) || query.isLoading),
    isError: Boolean(tenant.isError || query.isError),
    error: tenant.error ?? query.error,
    refetch: () => !tenantId || tenant.isError ? tenant.refetch() : query.refetch(),
  };
}

function useAcquisitionAction<Arguments extends Record<string, unknown>>(action: "create_asset_from_ap_line" | "cancel_asset_acquisition") {
  const { data: tenantId } = useTenantId();
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (args: Arguments): Promise<AcquisitionAsset> => {
      if (!tenantId) throw await catalogError("assets", () => tr("assets:hooks.no_company"));
      if (isApiEnabled()) return apiPost<AcquisitionAsset>(`/api/v1/assets/actions/${action}`, args);
      const { data, error } = await db.rpc(action, args).retry(false);
      if (error) throw new Error(error.message);
      return data;
    },
    onMutate: () => tenantId,
    onSuccess: (_asset, _args, company) => {
      for (const key of ["journal-entries", "assets", "asset-kpis", "assets-register", "asset-depreciation-plan", "asset-reporting", "asset-locations", sourceKey]) {
        void client.invalidateQueries({ queryKey: [key, company] });
      }
    },
  });
}

export function useCreateAssetFromInvoice() {
  return useAcquisitionAction<{ _line: string; _category: string; _in_service_date: string; _per_unit: boolean }>("create_asset_from_ap_line");
}

export function useCancelAssetAcquisition() {
  return useAcquisitionAction<{ _asset: string; _reason: string }>("cancel_asset_acquisition");
}
