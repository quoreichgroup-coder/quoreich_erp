import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";

/** Lectures et écritures d'un dossier d'import, par l'API sur site ou par Supabase dans le nuage. */
export async function check<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

export function useImportData<T>(key: unknown[], api: string | null, cloud: () => PromiseLike<{ data: T; error: unknown }>, enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: [...key, tenantId],
    enabled: Boolean(tenantId) && enabled,
    retry: false,
    queryFn: async (): Promise<T> => (isApiEnabled() && api ? apiGet<T>(api) : check<T>(cloud())),
  });
}

export function useImportMutation<I>(run: (i: I) => Promise<unknown>, success: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      for (const k of [...INVENTORY_QUERY_KEYS, "import-files", "import-file-costs", "import-file-lines", "import-file-allocations", "import-file-customs", "items",
        "journal-entries", "tracking-status", "shipment-timeline", "import-cost-report", "cost-comparison", "import-transfers", "consolidation-stock", "landed-cost-types", "customs-tariffs", "import-file-adjustments", "import-cost-duplicates", "purchase-entries"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(success);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
