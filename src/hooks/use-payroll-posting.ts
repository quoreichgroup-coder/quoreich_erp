import { useQuery } from "@tanstack/react-query";
import { apiGet, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";

export type PayrollPostingLine = {
  account_id: string; account: string; label: string; debit: number; credit: number;
  employee_id: string | null; analytics: string[]; analytic_labels?: string;
};
export type PayrollPostingPreview = {
  lines: PayrollPostingLine[]; total_debit: number; total_credit: number; balanced: boolean;
};

/** Same SQL row generator as posting; never construct accounting entries in the browser. */
export function usePayrollPosting(runId: string | null, revision?: string | null) {
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  const source = isApiEnabled() ? "api" : "supabase";
  const canView = (access?.permissions ?? []).includes("hr.view_sensitive");
  return useQuery({
    queryKey: ["payroll-posting-preview", tenantId, source, runId, revision],
    enabled: !!tenantId && !!runId && canView,
    retry: false,
    queryFn: async (): Promise<PayrollPostingPreview> => {
      if (isApiEnabled()) return apiGet(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId!)}/posting-preview`);
      const { data, error } = await (supabase as any).rpc("preview_payroll_posting", { _run_id: runId });
      if (error) throw error;
      return data as PayrollPostingPreview;
    },
  });
}
