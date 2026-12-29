import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import type { CloseCheck, CloseEvidence } from "@/lib/gl-close";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";

/*
 * V364 — cockpit de clôture mensuelle. Lectures : gl_close_checklist (SECURITY INVOKER) et gl_close_evidence
 * (lecture seule). Écriture : justify_gl_close_warnings (droit periods.close). La clôture elle-même reste
 * set_period_status (useSetPeriodStatus), contrôlée par la base. Pas de nouvelle tentative automatique.
 */
const db = supabase as any;
const period = (p: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);

export function useGlCloseChecklist(p: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-close", "checklist", tenantId, p],
    enabled: Boolean(tenantId) && period(p),
    retry: false,
    queryFn: async (): Promise<CloseCheck[]> => {
      const data = isApiEnabled() ? await apiGet<CloseCheck[]>(`/api/v1/gl/close/checklist?period=${p}`)
        : await db.rpc("gl_close_checklist", { _period: p }).then(({ data, error }: any) => { if (error) throw error; return data; });
      return [...(data ?? [])].map((c: any) => ({ ...c, issues: Number(c.issues) })).sort((a, b) => a.seq - b.seq);
    },
  });
}

export function useGlCloseEvidence(p: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-close", "evidence", tenantId, p],
    enabled: Boolean(tenantId) && period(p),
    retry: false,
    queryFn: async (): Promise<CloseEvidence[]> => {
      if (isApiEnabled()) return apiGet<CloseEvidence[]>(`/api/v1/gl/close/evidence?period=${p}`);
      const { data, error } = await db.from("gl_close_evidence").select("*").eq("period", p).order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useJustifyGlClose() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ period: p, justification }: { period: string; justification: string }) => {
      if (isApiEnabled()) return apiPost<CloseEvidence>("/api/v1/gl/close/justifications", { period: p, justification });
      const { data, error } = await db.rpc("justify_gl_close_warnings", { _period: p, _justification: justification });
      if (error) throw error;
      return data as CloseEvidence;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["gl-close"] }); withCatalog("gl", () => toast.success(tr("gl:messages.justification_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}
