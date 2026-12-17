import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import type { PayrollPreparation, PayrollVariableInput, PayrollVariableBatchResult } from "@/lib/payroll-preparation";

import { tr } from "@/i18n";
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw error;
  return data as T;
}
export function usePayrollPreparation(runId: string) {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({ queryKey: ["hr-payroll-preparation", tenantId, source, runId], enabled: !!tenantId && !!runId,
    retry: false, queryFn: () => isApiEnabled()
      ? apiGet<PayrollPreparation>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/preparation`)
      : rpc<PayrollPreparation>("payroll_preparation", { _run: runId }) });
}
function useVariableBatch(confirm: boolean) {
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  return useMutation({ retry: false,
    mutationFn: ({ runId, rows }: { runId: string; rows: PayrollVariableInput[] }) => {
      if (!tenantId) throw new Error(tr("hr:use_payroll_preparation.aucune_societe_active"));
      return isApiEnabled()
        ? apiPost<PayrollVariableBatchResult>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/variables/${confirm ? "batch" : "preview"}`, { rows })
        : rpc<PayrollVariableBatchResult>("prepare_payroll_variables", { _run: runId, _rows: rows, _confirm: confirm });
    }, onSuccess: async () => {
      if (!confirm) return;
      await Promise.all(["hr-payroll-preparation", "hr-payroll-variables", "hr-payroll-runs", "hr-payroll-lines", "payroll-prechecks"].map(key => qc.invalidateQueries({ queryKey: [key] })));
    },
  });
}
export function usePreviewPayrollVariables() { return useVariableBatch(false); }
export function useConfirmPayrollVariables() { return useVariableBatch(true); }
