import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import type { BaselineRow } from "@/lib/gl-automation";

const db = supabase as any;

/** WP31 : mesure de base de la saisie (V450). Lecture seule ; retry: false pour qu'un refus se voie aussitôt. */
export function useGlAutomationBaseline(from: string, to: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-automation-baseline", tenantId, from, to, isApiEnabled() ? "api" : "supabase"],
    enabled: Boolean(tenantId && from && to && from <= to),
    retry: false,
    queryFn: async (): Promise<BaselineRow[]> => {
      if (isApiEnabled()) return apiGet<BaselineRow[]>(`/api/v1/gl/automation-baseline?from=${from}&to=${to}`);
      const { data, error } = await db.rpc("gl_automation_baseline", { _from: from, _to: to });
      if (error) throw error;
      return (data ?? []) as BaselineRow[];
    },
  });
}
