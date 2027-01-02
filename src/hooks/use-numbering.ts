import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPut, isApiEnabled } from "@/api/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import type { NumberingSeries, ResetFrequency } from "@/lib/numbering";

/*
 * Registre transverse des numérotations (V340) : lecture par la vue numbering_registry (un élément par type de
 * pièce du catalogue), écriture de la série de la société ; droits et formats contrôlés par la base.
 */
const db = supabase as any;

export function useNumberingRegistry() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["numbering-registry", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<NumberingSeries[]> => {
      if (isApiEnabled()) return apiGet<NumberingSeries[]>("/api/v1/numbering/series");
      const { data, error } = await db.from("numbering_registry")
        .select("doc_type, module, label, sort_order, series_id, configured, prefix, format, reset_frequency, next_number, next_by_reset")
        .order("sort_order").order("doc_type");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export interface SeriesInput { doc_type: string; prefix: string; format: string; reset_frequency: ResetFrequency }

export function useSaveNumberingSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: SeriesInput) => {
      const body = { prefix: input.prefix.trim(), format: input.format.trim(), reset_frequency: input.reset_frequency };
      if (isApiEnabled()) { await apiPut(`/api/v1/numbering/series/${encodeURIComponent(input.doc_type)}`, body); return; }
      const tenantId = await fetchTenantId();
      const { data, error } = await db.from("ar_numbering_series")
        .upsert({ tenant_id: tenantId, doc_type: input.doc_type, ...body }, { onConflict: "tenant_id,doc_type" })
        .select("id");
      if (error) throw error;
      // La politique filtre sans erreur : aucune ligne écrite = droit manquant.
      if (!data?.length) throw new Error(tr("settings:numbering.rightRequired"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["numbering-registry"] }); toast.success(tr("settings:numbering.saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}
