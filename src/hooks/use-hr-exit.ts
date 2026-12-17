import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import type { HrExitPreview, HrExitSettings, HrExitSettlement } from "@/lib/hr-exit";

import { tr } from "@/i18n";
/** MVP-15 (V326) : solde de tout compte. Nuage = fonctions SQL, sur site = API Java (mêmes fonctions). */
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase as any).rpc(name, args);
  if (error) throw error;
  return data as T;
}
const source = () => (isApiEnabled() ? "api" : "supabase");
const has = (perms: string[] | undefined, ...codes: string[]) => codes.every((c) => (perms ?? []).includes(c));

export function useHrExitSettings() {
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  return useQuery({
    queryKey: ["hr-exit-settings", tenantId, source()],
    retry: false,
    enabled: !!tenantId && (has(access?.permissions, "hr.payroll_settings") || has(access?.permissions, "hr.approve_payroll_run")),
    queryFn: async (): Promise<HrExitSettings> => isApiEnabled()
      ? apiGet<HrExitSettings>("/api/v1/hr/payroll/settings/exit")
      : rpc<HrExitSettings>("get_hr_exit_settings"),
  });
}

export function useHrExitSettlements(runId: string | null) {
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  return useQuery({
    queryKey: ["hr-exit-settlements", tenantId, source(), runId],
    retry: false,
    enabled: !!tenantId && has(access?.permissions, "hr.view_sensitive"),
    queryFn: async (): Promise<HrExitSettlement[]> => isApiEnabled()
      ? apiGet<HrExitSettlement[]>(runId ? `/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/exit-settlements` : "/api/v1/hr/payroll/exit-settlements")
      : rpc<HrExitSettlement[]>("list_hr_exit_settlements", { _run: runId }),
  });
}

export function useHrExitPreview(runId: string, employeeId: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["hr-exit-preview", tenantId, source(), runId, employeeId],
    retry: false,
    enabled: !!tenantId && !!runId && !!employeeId,
    queryFn: async (): Promise<HrExitPreview> => isApiEnabled()
      ? apiGet<HrExitPreview>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/exit-settlements/preview?employeeId=${encodeURIComponent(employeeId)}`)
      : rpc<HrExitPreview>("hr_exit_settlement_preview", { _employee: employeeId, _run: runId }),
  });
}

function useExitMutation<A, R>(run: (args: A) => Promise<R>, success: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async () => {
      await Promise.all(["hr-exit-settings", "hr-exit-settlements", "hr-exit-preview", "hr-payroll-variables", "hr-payroll-runs"]
        .map((key) => qc.invalidateQueries({ queryKey: [key] })));
      toast.success(success);
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : String((error as { message?: string })?.message ?? tr("hr:use_hr_exit.operation_refusee"))),
  });
}

export const useSaveHrExitSettings = () => useExitMutation((input: HrExitSettings) =>
  isApiEnabled() ? apiPut("/api/v1/hr/payroll/settings/exit", input) : rpc("set_hr_exit_settings", { _input: input }),
tr("hr:use_hr_exit.parametrage_de_sortie_enregistre"));

export const useConfirmHrExitSettings = () => useExitMutation(() =>
  isApiEnabled() ? apiPost("/api/v1/hr/payroll/settings/exit/confirm", {}) : rpc("confirm_hr_exit_settings"),
tr("hr:use_hr_exit.regles_de_sortie_validees"));

export const usePrepareHrExitSettlement = () => useExitMutation(
  (a: { run_id: string; employee_id: string; severance_amount: number | null; reason: string }) => isApiEnabled()
    ? apiPost(`/api/v1/hr/payroll/runs/${encodeURIComponent(a.run_id)}/exit-settlements`, a)
    : rpc("prepare_hr_exit_settlement", { _employee: a.employee_id, _run: a.run_id, _severance_amount: a.severance_amount, _reason: a.reason }),
  tr("hr:use_hr_exit.solde_de_tout_compte_prepare_variables"));

export const useCancelHrExitSettlement = () => useExitMutation((a: { id: string; reason: string }) => isApiEnabled()
  ? apiPost(`/api/v1/hr/payroll/exit-settlements/${encodeURIComponent(a.id)}/cancel`, { reason: a.reason })
  : rpc("cancel_hr_exit_settlement", { _id: a.id, _reason: a.reason }),
tr("hr:use_hr_exit.solde_de_tout_compte_annule"));
