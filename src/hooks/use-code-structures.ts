import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import type { CodeStructure } from "@/lib/code-structures";

/*
 * Structures de codification (V341) : lecture par la société, écriture avec numbering.settings ; masque et niveaux
 * figés par la base dès qu'un poste technique utilise la structure.
 */
const db = supabase as any;

export function useCodeStructures() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["code-structures", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<CodeStructure[]> => {
      if (isApiEnabled()) return apiGet<CodeStructure[]>("/api/v1/numbering/structures");
      const [structures, usage, bins] = await Promise.all([
        db.from("code_structures").select("*").order("object_kind").order("code"),
        db.from("eam_functional_locations").select("structure_id").not("structure_id", "is", null),
        // V373 : une structure d'emplacements utilisée se fige aussi.
        db.from("warehouse_bins").select("structure_id").not("structure_id", "is", null),
      ]);
      if (structures.error) throw structures.error;
      if (usage.error) throw usage.error;
      if (bins.error) throw bins.error;
      const used = new Set([...(usage.data ?? []), ...(bins.data ?? [])].map((r: { structure_id: string }) => r.structure_id));
      return (structures.data ?? []).map((s: CodeStructure) => ({ ...s, used: used.has(s.id) }));
    },
  });
}

export type StructureInput = Omit<CodeStructure, "id" | "used"> & { id?: string };

export function useSaveCodeStructure() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...values }: StructureInput) => {
      const body = { ...values, code: values.code.trim().toUpperCase() };
      if (isApiEnabled()) {
        if (id) await apiPut(`/api/v1/numbering/structures/${id}`, body); else await apiPost("/api/v1/numbering/structures", body);
        return;
      }
      const request = id
        ? db.from("code_structures").update(body).eq("id", id).select("id")
        : db.from("code_structures").insert({ ...body, tenant_id: await fetchTenantId() }).select("id");
      const { data, error } = await request;
      if (error) throw error;
      if (!data?.length) throw new Error(tr("settings:numbering.rightRequired"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["code-structures"] }); toast.success(tr("settings:structures.saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}
