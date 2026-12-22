import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, isApiEnabled } from "@/api/client";

/*
 * Modèles d'états financiers (V63) et rôle de leurs rubriques de contrôle (V422). L'écran ne connaît ni les codes des
 * modèles ni ceux des rubriques : un modèle ajouté en base apparaît et se calcule sans changement de code.
 */
export type ControlRole = "cash" | "non_cash" | "unclassified" | "gap";
export interface ReportLayout { code: string; name: string; kind: "income" | "balance" | "cashflow"; controls: Partial<Record<ControlRole, string>> }

export function useReportLayouts() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["report-layouts", tenantId],
    enabled: !!tenantId,
    staleTime: Infinity,
    queryFn: async (): Promise<ReportLayout[]> => {
      if (isApiEnabled()) return apiGet<ReportLayout[]>("/api/v1/gl/report-layouts");
      const db = supabase as any;
      const [layouts, lines] = await Promise.all([db.from("report_layouts").select("code, name, kind"),
        db.from("report_lines").select("layout_code, code, control_role").not("control_role", "is", null)]);
      if (layouts.error) throw layouts.error;
      if (lines.error) throw lines.error;
      return (layouts.data ?? []).map((l: ReportLayout) => ({ ...l, controls: Object.fromEntries((lines.data ?? [])
        .filter((r: { layout_code: string }) => r.layout_code === l.code).map((r: { control_role: string; code: string }) => [r.control_role, r.code])) }));
    },
  });
}
