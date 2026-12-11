import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenantId } from "@/hooks/use-tenant";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";

export type PayrollTemplateLine = { id: string; component_id: string; code: string; label: string; calculation_method: string; amount_override: number | null; quantity: number | null };
export type PayrollTemplateRevision = { revision: number; effective_from: string; effective_to: string | null; lines: PayrollTemplateLine[] };
export type PayrollTemplate = { id: string; code: string; label: string; active: boolean; revision: number; revisions: PayrollTemplateRevision[] };
export type PayrollTemplatePreviewRow = { employee_id: string; matricule?: string; component_id: string; component_code: string; action: "create" | "preserved_exception" | "blocked"; reason?: string; existing?: Array<{ id: string; amount_override: number | null; quantity: number | null; active: boolean; effective_from: string; effective_to: string | null }> };
export type PayrollTemplatePreview = { preview_hash: string; created: number; existing: number; preserved: number; blocked: number; rows: PayrollTemplatePreviewRow[] };
const source = () => isApiEnabled() ? "api" : "supabase";

export function usePayrollTemplates(enabled = true) {
  const { data: tenantId } = useTenantId(); const { user } = useAuth();
  return useQuery({ queryKey: ["hr-payroll-templates", tenantId, source(), user?.id], enabled: !!tenantId && !!user?.id && enabled,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<PayrollTemplate[]>("/api/v1/hr/payroll/templates");
      const { data, error } = await (supabase as any).rpc("list_hr_payroll_templates"); if (error) throw error; return (data ?? []) as PayrollTemplate[];
    }, retry: false });
}

export function usePayrollTemplateAccess() {
  const { data } = useMyAccess();
  return (data?.permissions ?? []).includes("hr.manage_payroll_components") && (data?.permissions ?? []).includes("hr.view_sensitive");
}

export function useSavePayrollTemplate() {
  const qc = useQueryClient(); const { data: tenantId } = useTenantId();
  return useMutation({ mutationFn: async (input: Record<string, unknown>) => {
    if (isApiEnabled()) return apiPost<{ id: string; revision: number }>("/api/v1/hr/payroll/templates", input);
    const { data, error } = await (supabase as any).rpc("save_hr_payroll_template", { _input: input }); if (error) throw error; return data as { id: string; revision: number };
  }, onSuccess: () => qc.invalidateQueries({ queryKey: ["hr-payroll-templates", tenantId] }) });
}

async function prepare(templateId: string, input: Record<string, unknown>, confirm: boolean) {
  if (isApiEnabled()) return apiPost<PayrollTemplatePreview>(`/api/v1/hr/payroll/templates/${encodeURIComponent(templateId)}/${confirm ? "apply" : "preview"}`, input);
  const { data, error } = await (supabase as any).rpc("prepare_hr_payroll_template", { _template: templateId, _input: { ...input, ...(confirm ? { preview_hash: input.preview_hash } : {}) }, _confirm: confirm });
  if (error) throw error; return data as PayrollTemplatePreview;
}

export function usePreviewPayrollTemplate() { return useMutation({ mutationFn: ({ templateId, input }: { templateId: string; input: Record<string, unknown> }) => prepare(templateId, input, false) }); }
export function useApplyPayrollTemplate() { const qc = useQueryClient(); const { data: tenantId } = useTenantId(); return useMutation({ mutationFn: ({ templateId, input }: { templateId: string; input: Record<string, unknown> }) => prepare(templateId, input, true), onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["hr-payroll-templates", tenantId] }); await qc.invalidateQueries({ queryKey: ["hr-employee-payroll-components", tenantId] }); await qc.invalidateQueries({ queryKey: ["employees", tenantId] }); } }); }
