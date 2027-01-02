import { localIsoDate } from "@/lib/locale-format";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { moduleCan, useMyAccess } from "@/hooks/use-my-access";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { employeeSavePayload } from "@/lib/hr-employee-payload";
import type { HrPerms, HrRole } from "@/lib/hr-roles";
import { ALL_HR_ROLES } from "@/lib/hr-roles";
import { useTenantRoleMembers } from "@/hooks/use-role-members";
import { validatePayrollRunInput } from "@/lib/hr-periods";
import { sumPostedPayrollGrossForFiscalYear } from "@/lib/payroll-summary";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import type { PayrollComponentHistoryRow } from "@/lib/payroll-component-history";

import { tr } from "@/i18n";
import { refreshLedger } from "@/lib/ledger-refresh";
export type Employee = {
  id: string;
  tenant_id: string;
  matricule: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  job_title: string | null;
  department: string | null;
  contract_type: string;
  hire_date: string;
  end_date: string | null;
  base_salary: number | null;
  currency: string;
  bank_account: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  /** V149 — catégorie de paie (référentiel) et charges de famille, datées par mouvement. */
  payroll_category?: string | null;
  tax_dependents?: number | null;
  /** V173 — mode de règlement du salaire (même droit que les coordonnées bancaires). */
  payment_method?: "bank_transfer" | "cheque" | "cash" | "mobile_money";
};

export type EmployeeMovement = {
  id: string;
  tenant_id: string;
  employee_id: string;
  movement_type: string;
  effective_date: string;
  reason_code: string;
  reason: string;
  before_values: Record<string, unknown>;
  after_values: Record<string, unknown>;
  status: "pending" | "approved" | "rejected";
  created_by: string;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_reason: string | null;
};

export type HrMovementReference = {
  id: string;
  tenant_id: string;
  kind: "movement_type" | "reason_code" | "contract_type" | "department" | "job_title" | "payroll_category";
  code: string;
  label: string;
  active: boolean;
  sort_order: number;
  bulk_action_field: string | null;
  bulk_action_options: { value: string; label: string }[];
};

export type HrEmployeeNumberSettings = {
  tenant_id?: string;
  prefix: string;
  include_year: boolean;
  separator: string;
  number_width: number;
  next_number: number;
  default_status: string;
};

export function useHrEmployeeNumberSettings() {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-employee-number-settings", tenantId, source],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<HrEmployeeNumberSettings>("/api/v1/hr/employee-number-settings");
      const { data, error } = await (supabase as any).rpc("list_hr_employee_number_settings");
      if (error) throw error;
      return (Array.isArray(data) ? data[0] : data) as HrEmployeeNumberSettings;
    },
  });
}

export type EmployeeAnalytic = { axis_id: string; value_id: string };

/** V175 : sections analytiques du salarié (une par axe), sur lesquelles l'écriture de paie ventile ses charges. */
export function useEmployeeAnalytics(employeeId: string | undefined) {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-employee-analytics", tenantId, employeeId, source],
    enabled: !!tenantId && !!employeeId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<EmployeeAnalytic[]>(`/api/v1/hr/employees/${employeeId}/analytics`);
      const { data, error } = await (supabase as any).rpc("get_employee_analytics", { _employee_id: employeeId });
      if (error) throw error;
      return (data ?? []) as EmployeeAnalytic[];
    },
  });
}

/** Remplace toute la ventilation du salarié ; la base refuse deux sections du même axe ou une section inactive. */
export function useSetEmployeeAnalytics() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ employeeId, valueIds }: { employeeId: string; valueIds: string[] }) => {
      if (isApiEnabled()) return apiPut<EmployeeAnalytic[]>(`/api/v1/hr/employees/${employeeId}/analytics`, valueIds);
      const { error } = await (supabase as any).rpc("set_employee_analytics", { _employee_id: employeeId, _values: valueIds });
      if (error) throw error;
      return null;
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["hr-employee-analytics"] }); toast.success(tr("hr:use_hr_data.ventilation_analytique_enregistree")); },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useSaveHrEmployeeNumberSettings() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: HrEmployeeNumberSettings) => {
      if (isApiEnabled()) return apiPut<HrEmployeeNumberSettings>("/api/v1/hr/employee-number-settings", input);
      const { data, error } = await (supabase as any).rpc("save_hr_employee_number_settings", {
        _prefix: input.prefix, _include_year: input.include_year, _separator: input.separator,
        _number_width: input.number_width, _next_number: input.next_number, _default_status: input.default_status,
      });
      if (error) throw error;
      return (Array.isArray(data) ? data[0] : data) as HrEmployeeNumberSettings;
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["hr-employee-number-settings", tenantId] }); toast.success(tr("hr:use_hr_data.numerotation_enregistree")); },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useImportHrEmployees() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rows: Record<string, unknown>[]) => {
      if (isApiEnabled()) return apiPost<{ created_count: number; employees: { id: string; matricule: string }[] }>("/api/v1/hr/employees/import", { rows });
      const { data, error } = await (supabase as any).rpc("import_hr_employees", { _rows: rows });
      if (error) throw error;
      return data as { created_count: number; employees: { id: string; matricule: string }[] };
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["hr-employees"] }); await qc.invalidateQueries({ queryKey: ["hr-import-runs"] });
      toast.success(tr("hr:use_hr_data.import_des_salaries_termine"));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

export type HrImportReportLine = { line: number; status: "ok" | "error"; matricule?: string | null; code?: string; message?: string };
export type HrImportSimulation = { run_id: string; row_count: number; ok_count: number; error_count: number; rows: HrImportReportLine[] };
export type HrImportRun = {
  id: string; kind: "simulation" | "import"; file_name: string | null; row_count: number; ok_count: number;
  error_count: number; report: HrImportReportLine[]; created_by: string | null; created_at: string;
};

/** V178 : la base contrôle chaque ligne avec les règles de l'import réel, puis annule tout ; seul le journal reste. */
export function useSimulateHrEmployeeImport() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { rows: Record<string, unknown>[]; file_name: string | null }) => {
      if (isApiEnabled()) return apiPost<HrImportSimulation>("/api/v1/hr/employees/import/simulation", input);
      const { data, error } = await (supabase as any).rpc("simulate_hr_employee_import", { _rows: input.rows, _file_name: input.file_name });
      if (error) throw error;
      return data as HrImportSimulation;
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["hr-import-runs", tenantId] }); },
    onError: (error: Error) => toast.error(error.message),
  });
}

export type HrEmployeeUpdateRow = { matricule: string; fields: Record<string, string | null>; movement?: import("@/lib/hr-employee-import").HrEmployeeUpdateMovement };
export type HrEmployeeUpdateSimulation = HrImportSimulation;

export function useSimulateHrEmployeeUpdates() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { rows: HrEmployeeUpdateRow[]; file_name: string | null }) => {
      if (isApiEnabled()) return apiPost<HrEmployeeUpdateSimulation>("/api/v1/hr/employees/import/updates/simulation", input);
      const { data, error } = await (supabase as any).rpc("simulate_hr_employee_updates", { _rows: input.rows, _file_name: input.file_name });
      if (error) throw error;
      return data as HrEmployeeUpdateSimulation;
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["hr-import-runs", tenantId] }); },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useImportHrEmployeeUpdates() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { rows: HrEmployeeUpdateRow[]; simulation_id: string }) => {
      if (isApiEnabled()) return apiPost<{ updated_count: number }>("/api/v1/hr/employees/import/updates", input);
      const { data, error } = await (supabase as any).rpc("import_hr_employee_updates", { _rows: input.rows, _simulation_id: input.simulation_id });
      if (error) throw error;
      return data as { updated_count: number };
    },
    onSuccess: async (result) => {
      await qc.invalidateQueries({ queryKey: ["hr-employees", tenantId] });
      await qc.invalidateQueries({ queryKey: ["hr-import-runs", tenantId] });
      toast.success(tr("hr:use_hr_data.updated_count_fiche_s_salarie_mise", { updated_count: result.updated_count }));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useHrImportRuns(enabled = true) {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-import-runs", tenantId, source],
    enabled: !!tenantId && enabled,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<HrImportRun[]>("/api/v1/hr/employees/import/runs");
      const { data, error } = await (supabase as any).from("hr_import_runs")
        .select("id, kind, file_name, row_count, ok_count, error_count, report, created_by, created_at")
        .order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return (data ?? []) as HrImportRun[];
    },
  });
}

export function useCreateEmployeeMovementsBulk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { employee_ids: string[]; movement_type: string; effective_date: string; reason_code: string; reason: string; action_value: string }) => {
      if (isApiEnabled()) return apiPost<{ created_count: number }>("/api/v1/hr/employees/bulk-movements", input);
      const { data, error } = await (supabase as any).rpc("create_employee_movements_bulk", {
        _employee_ids: input.employee_ids, _movement_type: input.movement_type, _effective_date: input.effective_date,
        _reason_code: input.reason_code, _reason: input.reason, _action_value: input.action_value,
      });
      if (error) throw error;
      return data as { created_count: number };
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["hr-employees"] }); await qc.invalidateQueries({ queryKey: ["hr-employee-movements"] }); toast.success(tr("hr:use_hr_data.mouvements_groupes_soumis_a_approbation")); },
    onError: (error: Error) => toast.error(error.message),
  });
}

export type PayrollRun = {
  id: string;
  tenant_id: string;
  period: string;
  pay_date: string;
  status: string;
  gross_total: number | null;
  net_total: number | null;
  deductions_total: number | null;
  taxes_total: number | null;
  employer_charges_total: number | null;
  employee_count: number;
  created_by: string | null;
  approved_by: string | null;
  executed_by: string | null;
  approved_at: string | null;
  executed_at: string | null;
  notes: string | null;
  payroll_country_code: string | null;
  payroll_currency_code: string | null;
  payroll_rules_snapshot: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  /** V151 — cycle normal ou de régularisation, écriture, contrepassation. */
  run_kind?: "regular" | "regularization";
  regularizes_run_id?: string | null;
  journal_entry_id?: string | null;
  reversed_at?: string | null;
  reversal_reason?: string | null;
  reversal_entry_id?: string | null;
  /** V459 — numéro de pièce de l'écriture de paie, son état au grand livre, pièce de la contrepassation. */
  entry_piece?: string | null;
  entry_status?: string | null;
  reversal_piece?: string | null;
};

export type HrRoleAuditRow = {
  id: string; created_at: string; tenant_id: string;
  performed_by: string; target_user_id: string;
  role: string; action: "grant" | "revoke"; reason: string | null;
};

export type HrPayrollSettings = {
  country_code: string | null;
  currency_code: string | null;
  employee_contribution_pct: number | null;
  employee_contribution_cap: number | null;
  employer_contribution_pct: number | null;
  employer_contribution_cap: number | null;
  income_tax_bands: { up_to: number | null; rate_pct: number }[] | null;
  rules_effective_from: string | null;
  rules_reference: string | null;
  rules_validated_at: string | null;
  rules_validated_by: string | null;
  /** V148 — décompte des jours de présence : jours calendaires ou mois de 30 jours. */
  proration_method?: "calendar_days" | "thirty_days" | null;
  /** V182 : mois de départ des cumuls annuels du bulletin (1 = janvier, année civile). */
  ytd_start_month?: number | null;
};

export type HrPayrollComponent = {
  id: string;
  tenant_id: string;
  code: string;
  label: string;
  kind: "earning" | "deduction" | "employer_charge";
  calculation_method: "fixed" | "percent_base" | "quantity_rate" | "scale" | "formula";
  amount: number | null;
  cap: number | null;
  effective_from: string;
  effective_to: string | null;
  gl_account_code: string | null;
  printable: boolean;
  active: boolean;
  sort_order: number;
  taxable: boolean;
  subject_employee_social: boolean;
  subject_employer_social: boolean;
  /** V148 — montant fixe réduit au prorata des jours de présence. */
  prorated?: boolean;
  /** V149 — part exonérée d'impôt : min(montant, % du salaire de base, plafond). */
  tax_exempt_pct?: number | null;
  tax_exempt_cap?: number | null;
  /** V150 — ordre de calcul, base nommée, formule contrôlée, barème. */
  priority?: number;
  base_code?: string | null;
  formula?: string | null;
  scale?: { up_to: number | null; value: number }[] | null;
  scale_mode?: "amount" | "percent" | null;
};

/** V150 — base de calcul nommée = salaire de base (option) + somme de rubriques. */
export type HrPayrollBase = {
  id?: string;
  code: string;
  label: string;
  include_base_salary: boolean;
  component_codes: string[];
  active: boolean;
};

export function useHrPayrollBases() {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-bases", tenantId, source],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<HrPayrollBase[]>("/api/v1/hr/payroll/bases");
      const { data, error } = await (supabase as any).rpc("list_payroll_bases");
      if (error) throw error;
      return (data ?? []) as HrPayrollBase[];
    },
  });
}

export function useSaveHrPayrollBase() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: HrPayrollBase) => {
      if (isApiEnabled()) return apiPost<{ id: string }>("/api/v1/hr/payroll/bases", input);
      const { data, error } = await (supabase as any).rpc("save_payroll_base", { _input: input });
      if (error) throw error;
      return data as string;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["hr-payroll-bases", tenantId] });
      toast.success(tr("hr:use_hr_data.base_de_calcul_enregistree"));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

/** V150 — essai d'une formule (analyse et calcul par la base, comme en paie). */
export async function tryPayrollFormula(formula: string, variables: Record<string, unknown>): Promise<number> {
  if (isApiEnabled()) {
    const result = await apiPost<{ result: number }>("/api/v1/hr/payroll/formula-test", { formula, variables });
    return Number(result.result);
  }
  const { data, error } = await (supabase as any).rpc("payroll_formula_try", { _formula: formula, _vars: variables });
  if (error) throw error;
  return Number(data);
}

export function useHrPayrollComponents(includeInactive = true) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-components", tenantId, source, user?.id, includeInactive],
    enabled: !!user?.id && !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<HrPayrollComponent[]>(`/api/v1/hr/payroll/components?includeInactive=${includeInactive}`);
      const { data, error } = await (supabase as any).rpc("list_hr_payroll_components", { _include_inactive: includeInactive });
      if (error) throw error;
      return (data ?? []) as HrPayrollComponent[];
    },
  });
}

export function useSaveHrPayrollComponent() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    // V148 : `id` présent = modification ; absent = création (un code existant est refusé, jamais écrasé).
    mutationFn: async (input: Omit<HrPayrollComponent, "id" | "tenant_id"> & { id?: string }) => {
      if (isApiEnabled()) return apiPost<{ id: string }>("/api/v1/hr/payroll/components", input);
      const { data, error } = await (supabase as any).rpc("save_hr_payroll_component", { _input: input });
      if (error) throw error;
      return data as string;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["hr-payroll-components", tenantId] });
      await qc.invalidateQueries({ queryKey: ["hr-payroll-component-history", tenantId] });
      toast.success(tr("hr:use_hr_data.rubrique_de_paie_enregistree"));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

/** V179 : historique avant / après d'une rubrique (écrit par un déclencheur, lecture seule). */
export function useHrPayrollComponentHistory(componentId: string | null) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-component-history", tenantId, componentId, source, user?.id],
    enabled: !!user?.id && !!tenantId && !!componentId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<PayrollComponentHistoryRow[]>(`/api/v1/hr/payroll/components/${componentId}/history`);
      const { data, error } = await (supabase as any).from("hr_payroll_component_history")
        .select("seq, component_id, component_code, action, changes, changed_by, changed_at")
        .eq("component_id", componentId).order("seq", { ascending: false });
      if (error) throw error;
      return (data ?? []) as PayrollComponentHistoryRow[];
    },
  });
}

export type HrEmployeePayrollComponent = Pick<HrPayrollComponent,
  "id" | "tenant_id" | "code" | "label" | "kind" | "calculation_method" | "cap" | "effective_from" | "effective_to" | "active"> & {
    employee_id: string; component_id: string; amount: number | null; amount_override: number | null;
    /** V150 — quantité mensuelle (rubriques quantité × taux ou formule). */
    quantity?: number | null;
  };

export function useHrEmployeePayrollComponents(employeeId: string | null, enabled = true) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-employee-payroll-components", tenantId, source, user?.id, employeeId],
    enabled: !!user?.id && !!tenantId && !!employeeId && enabled,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<HrEmployeePayrollComponent[]>(`/api/v1/hr/employees/${encodeURIComponent(employeeId!)}/payroll-components`);
      const { data, error } = await (supabase as any).rpc("list_hr_employee_payroll_components", { _employee: employeeId });
      if (error) throw error;
      return (data ?? []) as HrEmployeePayrollComponent[];
    },
  });
}

export function useSaveHrEmployeePayrollComponent() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (args: { employeeId: string; input: { component_id: string; amount_override: number | null; quantity?: number | null; effective_from: string; effective_to: string | null; active: boolean } }) => {
      if (isApiEnabled()) return apiPost<{ id: string }>(`/api/v1/hr/employees/${encodeURIComponent(args.employeeId)}/payroll-components`, args.input);
      const { data, error } = await (supabase as any).rpc("save_hr_employee_payroll_component", {
        _employee: args.employeeId, _input: args.input,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: async (_result, args) => {
      await qc.invalidateQueries({ queryKey: ["hr-employee-payroll-components", tenantId, undefined, args.employeeId] });
      await qc.invalidateQueries({ queryKey: ["hr-employee-payroll-components", tenantId] });
      toast.success(tr("hr:use_hr_data.affectation_de_rubrique_enregistree"));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

// ────────── Employees ──────────

export function useEmployees() {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-employees", tenantId, source, user?.id],
    enabled: !!user?.id && !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Employee[]>("/api/v1/hr/employees");
      const { data, error } = await supabase.rpc("list_hr_employees" as never);
      if (error) throw error;
      return ((data ?? []) as unknown as Employee[])
        .sort((a, b) => a.matricule.localeCompare(b.matricule) || a.id.localeCompare(b.id));
    },
  });
}

export function useHrPayrollSettings() {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-settings", tenantId, source, user?.id],
    enabled: !!user?.id && !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<HrPayrollSettings | null>("/api/v1/hr/payroll/settings");
      const { data, error } = await (supabase as any).rpc("get_hr_payroll_settings");
      if (error) throw error;
      return data as HrPayrollSettings | null;
    },
  });
}

export function useTenantHrCurrency() {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-tenant-currency", tenantId, source],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) {
        const context = await apiGet<{ currency?: string | null }>("/api/v1/hr/company-context");
        return context.currency?.trim().toUpperCase() || null;
      }
      const { data, error } = await supabase.from("tenants").select("currency").eq("id", tenantId!).single();
      if (error) throw error;
      return data.currency?.trim().toUpperCase() || null;
    },
  });
}

export type HrCompanyContext = {
  name: string;
  legal_name: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  rccm: string | null;
  tax_id: string | null;
  currency: string | null;
  fiscal_year_start: number | null;
};

export function useHrCompanyContext() {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-company-context", tenantId, source],
    enabled: !!tenantId,
    queryFn: async (): Promise<HrCompanyContext> => {
      if (isApiEnabled()) return apiGet<HrCompanyContext>("/api/v1/hr/company-context");
      const { data, error } = await supabase.from("tenants")
        .select("name, legal_name, address, phone, email, rccm, tax_id, currency, fiscal_year_start")
        .eq("id", tenantId!).single();
      if (error) throw error;
      return data as HrCompanyContext;
    },
  });
}

export function useTenantFiscalYearStart() {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-fiscal-year-start", tenantId, source],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) {
        const context = await apiGet<{ fiscal_year_start?: number | null; fiscal_year_from?: string | null }>("/api/v1/hr/company-context");
        return Number(context.fiscal_year_from?.slice(5, 7)) || Number(context.fiscal_year_start) || 1;
      }
      // Le calendrier fiscal prime sur le mois d'ouverture de la fiche société.
      const today = localIsoDate();
      const year = await (supabase as any).from("fiscal_years").select("start_date").eq("tenant_id", tenantId!).lte("start_date", today).gte("end_date", today).limit(1);
      if (year.error) throw year.error;
      const month = Number(year.data?.[0]?.start_date?.slice(5, 7));
      if (month) return month;
      const { data, error } = await supabase.from("tenants").select("fiscal_year_start").eq("id", tenantId!).single();
      if (error) throw error;
      return Number(data.fiscal_year_start) || 1;
    },
  });
}

export type PayrollRegisterRow = {
  tenant_id: string | null;
  period: string | null;
  status: string | null;
  matricule: string | null;
  department: string | null;
  gross: number | null;
  net: number | null;
};

export function usePayrollRegister(from: string, to: string, enabled: boolean) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-register", tenantId, source, user?.id, from, to],
    enabled: !!user?.id && !!tenantId && enabled,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<PayrollRegisterRow[]>(`/api/v1/hr/payroll/register?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const { data, error } = await (supabase as any).rpc("list_payroll_register", { _from: from, _to: to });
      if (error) throw error;
      return (data ?? []) as PayrollRegisterRow[];
    },
  });
}

export function useUpsertEmployee() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  const canManageCompensation = moduleCan(access, "hr")("manage_compensation");
  const canManageBankDetails = moduleCan(access, "hr")("manage_bank_details");
  return useMutation({
    mutationFn: async (input: Partial<Employee> & { matricule: string; first_name: string; last_name: string; base_salary: number }) => {
      const submitted = employeeSavePayload(input, { canManageCompensation, canManageBankDetails });
      if (isApiEnabled()) {
        const payload: Record<string, unknown> = { ...submitted };
        const id = typeof payload.id === "string" ? payload.id : null;
        delete payload.id;
        return id
          ? apiPut(`/api/v1/hr/employees/${encodeURIComponent(id)}`, payload)
          : apiPost<{ id: string }>("/api/v1/hr/employees", payload);
      }
      const { data, error } = await supabase.rpc("save_hr_employee" as never, { _payload: submitted } as never);
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr-employees"] });
      toast.success(tr("hr:use_hr_data.employe_enregistre"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useEmployeeMovements(employeeId: string | null, canRead = true) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-employee-movements", tenantId, source, user?.id, employeeId],
    enabled: !!user?.id && !!tenantId && !!employeeId && canRead,
    queryFn: async (): Promise<EmployeeMovement[]> => {
      if (isApiEnabled()) return apiGet<EmployeeMovement[]>(`/api/v1/hr/employees/${encodeURIComponent(employeeId!)}/movements`);
      const { data, error } = await supabase.rpc("list_employee_movements" as never, { _employee_id: employeeId! } as never);
      if (error) throw error;
      return (data ?? []) as unknown as EmployeeMovement[];
    },
  });
}

export function useHrMovementReferences(includeInactive = false) {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-movement-references", tenantId, source, includeInactive],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<HrMovementReference[]>(`/api/v1/hr/movement-references?includeInactive=${includeInactive}`);
      const { data, error } = await supabase.rpc("list_hr_movement_references" as never, { _include_inactive: includeInactive } as never);
      if (error) throw error;
      return (data ?? []) as unknown as HrMovementReference[];
    },
  });
}

type HrReferenceInput = Pick<HrMovementReference, "kind" | "code" | "label" | "active" | "sort_order" | "bulk_action_field" | "bulk_action_options">;

async function saveHrReference(input: HrReferenceInput): Promise<{ id: string }> {
  if (isApiEnabled()) return apiPost<{ id: string }>("/api/v1/hr/movement-references", input);
  const { data, error } = await supabase.rpc("save_hr_movement_reference" as never, {
    _kind: input.kind, _code: input.code, _label: input.label, _active: input.active, _sort_order: input.sort_order,
    _bulk_action_field: input.bulk_action_field, _bulk_action_options: input.bulk_action_options,
  } as never);
  if (error) throw error;
  return { id: data as string };
}

/**
 * Creates the references an import file needs, one controlled call each (the database checks the right and the
 * code). Stops at the first refusal and reports how many were created before it.
 */
export function useCreateHrReferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (list: { kind: HrMovementReference["kind"]; code: string; label: string }[]) => {
      let created = 0;
      try {
        for (const ref of list) {
          await saveHrReference({ ...ref, active: true, sort_order: 0, bulk_action_field: null, bulk_action_options: [] });
          created++;
        }
      } catch (e) {
        throw new Error(tr("hr:use_hr_data.created_reference_s_creee_s_puis", { created: created, v: e instanceof Error ? e.message : String(e) }));
      } finally {
        if (created > 0) await qc.invalidateQueries({ queryKey: ["hr-movement-references"] });
      }
      return created;
    },
    onSuccess: (created) => toast.success(tr("hr:use_hr_data.created_reference_s_rh_creee_s", { created: created })),
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useSaveHrMovementReference() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: HrReferenceInput) => saveHrReference(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr-movement-references"] });
      toast.success(tr("hr:use_hr_data.referentiel_rh_enregistre"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

function invalidateEmployeeMovementQueries(qc: ReturnType<typeof useQueryClient>, employeeId: string) {
  qc.invalidateQueries({ queryKey: ["hr-employee-movements"] });
  qc.invalidateQueries({ queryKey: ["hr-employees"] });
}

export function useCreateEmployeeMovement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      employeeId: string; movement_type: string; effective_date: string; reason_code: string; reason: string;
      after_values: Record<string, unknown>;
    }) => {
      const { employeeId, ...payload } = input;
      if (isApiEnabled()) return apiPost<{ id: string; status: string }>(`/api/v1/hr/employees/${encodeURIComponent(employeeId)}/movements`, payload);
      const { data, error } = await supabase.rpc("create_employee_movement" as never, {
        _employee_id: employeeId, _movement_type: payload.movement_type, _effective_date: payload.effective_date,
        _reason_code: payload.reason_code, _reason: payload.reason, _after_values: payload.after_values,
      } as never);
      if (error) throw error;
      return { id: data as string, status: "pending" };
    },
    onSuccess: (_data, input) => {
      invalidateEmployeeMovementQueries(qc, input.employeeId);
      toast.success(tr("hr:use_hr_data.mouvement_rh_soumis_pour_approbation"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDecideEmployeeMovement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { movementId: string; employeeId: string; decision: "approve" | "reject"; reason?: string }) => {
      const path = `/api/v1/hr/employee-movements/${encodeURIComponent(input.movementId)}/${input.decision}`;
      if (isApiEnabled()) return apiPost<{ id: string; status: string }>(path, { reason: input.reason ?? "" });
      const rpc = input.decision === "approve" ? "approve_employee_movement" : "reject_employee_movement";
      const params = input.decision === "approve"
        ? { _movement_id: input.movementId, _decision_reason: input.reason ?? null }
        : { _movement_id: input.movementId, _decision_reason: input.reason ?? "" };
      const { data, error } = await supabase.rpc(rpc as never, params as never);
      if (error) throw error;
      return { id: data as string, status: input.decision === "approve" ? "approved" : "rejected" };
    },
    onSuccess: (_data, input) => {
      invalidateEmployeeMovementQueries(qc, input.employeeId);
      toast.success(input.decision === "approve" ? tr("hr:use_hr_data.mouvement_rh_approuve") : tr("hr:use_hr_data.mouvement_rh_rejete"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ────────── Payroll Runs ──────────

export type PayrollLine = {
  id: string;
  tenant_id: string;
  run_id: string;
  employee_id: string;
  gross: number | null;
  deductions: number | null;
  taxes: number | null;
  net: number | null;
  employer_charges: number | null;
  /** Libellé du service photographié à la génération (V102). */
  department_snapshot?: string | null;
  employee?: { matricule: string; first_name: string; last_name: string; job_title?: string | null; hire_date?: string | null } | null;
};

export type PayrollComponentLine = {
  id: string; tenant_id: string; run_id: string; employee_id: string; component_id: string | null;
  code_snapshot: string; label_snapshot: string; kind: "earning" | "deduction" | "employer_charge";
  calculation_method: "fixed" | "percent_base" | "contribution" | "quantity_rate" | "scale" | "formula"; calculation_base: number; rate_snapshot: number | null;
  amount: number; source_type: "base_salary" | "employee_assignment" | "payroll_variable" | "contribution";
  source_id: string | null; definition_snapshot: Record<string, unknown>;
};

export type PayrollRunVariable = {
  id: string; tenant_id: string; run_id: string; employee_id: string; component_id: string;
  source_key: string; value_kind?: "amount" | "quantity" | null; amount: number | null; reason: string | null; status: "pending" | "approved" | "rejected";
  created_by: string; created_at: string; decided_by: string | null; decided_at: string | null;
  decision_reason: string | null;
};

export type PayrollDeclarationSocial = {
  organism: string | null; code: string; label: string; employees: number;
  employee_base: number; employee_amount: number; employer_base: number; employer_amount: number; total: number;
};
export type PayrollDeclarationSocialLine = {
  employee_id: string; matricule: string | null; employee_name: string; organism: string | null; code: string;
  employee_base: number; employee_amount: number; employer_base: number; employer_amount: number;
};
export type PayrollDeclarationTaxLine = { employee_id: string; matricule: string | null; employee_name: string; gross: number; tax: number };
export type PayrollDeclaration = {
  period: string; runs_count: number; currency: string | null;
  social: PayrollDeclarationSocial[]; social_lines: PayrollDeclarationSocialLine[];
  tax_lines: PayrollDeclarationTaxLine[]; tax_total: number; gross_total: number;
};

/** V184 : déclaration de la période, construite à partir des cotisations paramétrées par la société. */
export function usePayrollDeclaration(period: string | null, enabled = true) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-declaration", tenantId, source, user?.id, period],
    enabled: !!user?.id && enabled && !!tenantId && !!period && /^\d{4}-(0[1-9]|1[0-2])$/.test(period),
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<PayrollDeclaration>(`/api/v1/hr/payroll/declarations/${encodeURIComponent(period!)}`);
      const { data, error } = await (supabase as any).rpc("payroll_declaration", { _period: period });
      if (error) throw error;
      return data as PayrollDeclaration;
    },
  });
}

export type PayrollPayableBalance = {
  employee_id: string | null; matricule: string | null; employee_name: string;
  credited: number; debited: number; balance: number;
};

/** V183 : solde du net à payer (compte collectif 422) par salarié à une date ; « non ventilé » = écritures antérieures. */
export function usePayrollPayableBalances(asOf: string | null, enabled = true) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-payable-balances", tenantId, source, user?.id, asOf],
    enabled: !!user?.id && enabled && !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) {
        const q = asOf ? `?asOf=${encodeURIComponent(asOf)}` : "";
        return apiGet<PayrollPayableBalance[]>(`/api/v1/hr/payroll/payable-balances${q}`);
      }
      const { data, error } = await (supabase as any).rpc("payroll_employee_payable_balances", { _as_of: asOf });
      if (error) throw error;
      return (data ?? []) as PayrollPayableBalance[];
    },
  });
}

/** V182 : mois de départ des cumuls ; distinct des barèmes, il n'annule pas leur confirmation. */
export function useSetPayrollYtdStartMonth() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (month: number) => {
      if (isApiEnabled()) return apiPut<{ ytd_start_month: number }>("/api/v1/hr/payroll/settings/ytd-start-month", { ytd_start_month: month });
      const { data, error } = await (supabase as any).rpc("set_payroll_ytd_start_month", { _month: month });
      if (error) throw error;
      return { ytd_start_month: Number(data) };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr-payroll-settings"] });
      qc.invalidateQueries({ queryKey: ["hr-payroll-year-to-date"] });
    },
  });
}

export type PayrollYearToDate = {
  year: string; start_month?: number; from_period: string; to_period: string; runs_count: number;
  gross: number; deductions: number; taxes: number; net: number; employer_charges: number;
};

/** V181 : cumuls de l'année civile du salarié jusqu'à la période du cycle (cycles approuvés / comptabilisés + ce cycle). */
export function usePayrollYearToDate(runId: string | null, employeeId: string | null) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-year-to-date", tenantId, source, user?.id, runId, employeeId],
    enabled: !!user?.id && !!tenantId && !!runId && !!employeeId,
    queryFn: async () => {
      if (isApiEnabled()) {
        return apiGet<PayrollYearToDate>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId!)}/employees/${encodeURIComponent(employeeId!)}/year-to-date`);
      }
      const { data, error } = await (supabase as any).rpc("payroll_employee_year_to_date", { _run_id: runId, _employee_id: employeeId });
      if (error) throw error;
      return data as PayrollYearToDate;
    },
  });
}

export function usePayrollComponentLines(runId: string | null, employeeId?: string | null) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-component-lines", tenantId, source, user?.id, runId, employeeId ?? null],
    enabled: !!user?.id && !!tenantId && !!runId,
    queryFn: async () => {
      if (isApiEnabled()) {
        const suffix = employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : "";
        return apiGet<PayrollComponentLine[]>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId!)}/component-lines${suffix}`);
      }
      let query = (supabase as any).from("payroll_component_lines").select("*").eq("tenant_id", tenantId).eq("run_id", runId).order("employee_id").order("id");
      if (employeeId) query = query.eq("employee_id", employeeId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as PayrollComponentLine[];
    },
  });
}

export function usePayrollRunVariables(runId: string | null) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-variables", tenantId, source, user?.id, runId],
    enabled: !!user?.id && !!tenantId && !!runId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<PayrollRunVariable[]>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId!)}/variables`);
      // Scalar JSON RPC: the server applies confidentiality and returns the complete scoped list.
      const { data, error } = await (supabase as any).rpc("list_payroll_run_variables", { _run_id: runId });
      if (error) throw error;
      return (data ?? []) as PayrollRunVariable[];
    },
  });
}

export function useCreatePayrollRunVariable() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { runId: string; employee_id: string; component_id: string; amount: number; source_key: string; reason: string }) => {
      const { runId, ...payload } = input;
      if (isApiEnabled()) return apiPost<{ id: string }>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/variables`, payload);
      const { data, error } = await (supabase as any).rpc("create_payroll_run_variable", {
        _run: runId, _employee: payload.employee_id, _component: payload.component_id,
        _amount: payload.amount, _source_key: payload.source_key, _reason: payload.reason,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: async (_result, input) => {
      await qc.invalidateQueries({ queryKey: ["hr-payroll-variables", tenantId, undefined, input.runId] });
      await qc.invalidateQueries({ queryKey: ["hr-payroll-variables", tenantId] });
      toast.success(tr("hr:use_hr_data.variable_soumise_pour_approbation"));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useDecidePayrollRunVariable() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { runId: string; variableId: string; decision: "approve" | "reject"; reason?: string }) => {
      const { runId: _runId, variableId, decision, reason } = input;
      if (isApiEnabled()) return apiPost<{ id: string; status: string }>(`/api/v1/hr/payroll/variables/${encodeURIComponent(variableId)}/${decision}`, { reason: reason ?? "" });
      const { data, error } = await (supabase as any).rpc("decide_payroll_run_variable", {
        _variable: variableId, _approve: decision === "approve", _reason: reason ?? null,
      });
      if (error) throw error;
      return { id: data as string, status: decision === "approve" ? "approved" : "rejected" };
    },
    onSuccess: async (_result, input) => {
      await qc.invalidateQueries({ queryKey: ["hr-payroll-variables", tenantId] });
      toast.success(input.decision === "approve" ? tr("hr:use_hr_data.variable_approuvee") : tr("hr:use_hr_data.variable_rejetee"));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function usePayrollRuns() {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-runs", tenantId, source, user?.id],
    enabled: !!user?.id && !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<PayrollRun[]>("/api/v1/hr/payroll/runs");
      // Scalar JSON RPC: the server applies confidentiality and returns the complete scoped list.
      const { data, error } = await (supabase as any).rpc("list_payroll_runs");
      if (error) throw error;
      return (data ?? []) as PayrollRun[];
    },
  });
}

export function usePayrollLines(runId: string | null) {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payroll-lines", tenantId, source, user?.id, runId],
    enabled: !!user?.id && !!tenantId && !!runId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<PayrollLine[]>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId!)}/lines`);
      // Scalar JSON RPC: the server applies confidentiality and returns the complete scoped list.
      const { data, error } = await (supabase as any).rpc("list_payroll_lines", { _run_id: runId });
      if (error) throw error;
      return (data ?? []) as PayrollLine[];
    },
  });
}

export function usePayrollKpis() {
  const fiscalStart = useTenantFiscalYearStart();
  const runsQuery = usePayrollRuns();
  const employeesQuery = useEmployees();
  const settingsQuery = useHrPayrollSettings();
  const tenantCurrency = useTenantHrCurrency();
  const runs = runsQuery.data ?? [];
  const employees = employeesQuery.data ?? [];
  const refresh = async () => {
    await Promise.all([
      fiscalStart.refetch(), runsQuery.refetch(), employeesQuery.refetch(),
      settingsQuery.refetch(), tenantCurrency.refetch(),
    ]);
  };
  const active = employees.filter((e) => e.status === "active");
  const currentPeriod = localIsoDate().slice(0, 7);
  const currency = settingsQuery.data?.currency_code ?? tenantCurrency.data ?? undefined;
  const ytdGross = sumPostedPayrollGrossForFiscalYear(runs, currentPeriod, fiscalStart.data ?? 1, currency);
  const last = runs[0];
  const upcoming = runs
    .filter((r) => r.status !== "posted" && new Date(r.pay_date) >= new Date(new Date().toDateString()))
    .slice(0, 5);
  return {
    activeEmployees: active.length,
    runsCount: runs.length,
    ytdGross,
    currency,
    isLoading: fiscalStart.isLoading || runsQuery.isLoading || employeesQuery.isLoading || settingsQuery.isLoading || tenantCurrency.isLoading,
    isError: runsQuery.isError || employeesQuery.isError || fiscalStart.isError || settingsQuery.isError || tenantCurrency.isError,
    error: runsQuery.error ?? employeesQuery.error ?? fiscalStart.error ?? settingsQuery.error ?? tenantCurrency.error,
    refetch: refresh,
    lastRun: last,
    upcoming,
    runs,
  };
}

// ────────── Payroll RPCs (compute/approve/post) ──────────

function invalidatePayroll(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["hr-payroll-runs"] });
  qc.invalidateQueries({ queryKey: ["hr-payroll-lines"] });
}
// Comptabiliser, contrepasser ou régulariser change le grand livre et les états de paie qui en découlent.
const PAYROLL_LEDGER_KEYS = ["hr-payroll-payable-balances", "hr-payroll-register", "hr-payroll-declaration", "payroll-posting-preview",
  "hr-payroll-ledger", "hr-payment-batches"] as const;
function invalidatePayrollLedger(qc: ReturnType<typeof useQueryClient>) {
  invalidatePayroll(qc);
  void refreshLedger(qc, PAYROLL_LEDGER_KEYS);
}

export function useCreatePayrollRun() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { period: string; pay_date: string }) => {
      const invalid = validatePayrollRunInput(input.period, input.pay_date);
      if (invalid) throw new Error(invalid);
      if (!tenantId) throw new Error(tr("hr:use_hr_data.aucune_societe_active"));
      if (isApiEnabled()) return apiPost<{ id: string }>("/api/v1/hr/payroll/runs", input);
      // Fonction contrôlée (droit hr.create_payroll_run) : une insertion directe suivie d'une relecture était refusée
      // à la saisie de paie, qui ne lit pas les montants (politique de confidentialité V210).
      const { data, error } = await (supabase as any).rpc("create_payroll_run", { _period: input.period, _pay_date: input.pay_date });
      if (error) throw error;
      return { id: String(data) };
    },
    onSuccess: () => {
      invalidatePayroll(qc);
      toast.success(tr("hr:use_hr_data.cycle_de_paie_cree"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useGeneratePayrollLines() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (runId: string) => {
      if (isApiEnabled()) return (await apiPost<{ count: number }>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/generate`, {})).count;
      const { data, error } = await supabase.rpc("generate_payroll_lines" as never, { _run_id: runId } as never);
      if (error) throw error;
      return data as number;
    },
    onSuccess: (count) => {
      invalidatePayroll(qc);
      toast.success(tr("hr:use_hr_data.v_ligne_s_de_paie_generee", { v: count ?? 0 }));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useApprovePayrollRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (runId: string) => {
      if (isApiEnabled()) return apiPost<void>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/approve`, {});
      const { error } = await supabase.rpc("approve_payroll_run" as never, { _run_id: runId } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidatePayroll(qc);
      toast.success(tr("hr:use_hr_data.cycle_approuve"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type PayrollPrecheck = { id: string; run_id: string; passed: boolean; findings: string[]; checked_by: string; checked_at: string };

/** Précontrôles enregistrés d'un cycle, le plus récent d'abord : les anomalies restent lisibles après le message. */
export function usePayrollPrechecks(runId: string | null) {
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  const canView = (access?.permissions ?? []).includes("hr.view_sensitive");
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["payroll-prechecks", runId, tenantId, source],
    // Lecture réservée au droit sensible (politique V210 et route Java) : pas de requête refusée d'avance.
    enabled: !!tenantId && !!runId && canView,
    retry: false,
    queryFn: async (): Promise<PayrollPrecheck[]> => {
      const rows = isApiEnabled()
        ? await apiGet<any[]>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId!)}/prechecks`)
        : await (async () => {
          const { data, error } = await (supabase as any).from("payroll_run_prechecks")
            .select("id, run_id, passed, findings, checked_by, checked_at").eq("run_id", runId)
            .order("checked_at", { ascending: false }).order("id", { ascending: false });
          if (error) throw error;
          return data ?? [];
        })();
      // L'API rend les anomalies en texte JSON, la base en tableau.
      return rows.map((r) => ({ ...r, findings: typeof r.findings === "string" ? JSON.parse(r.findings) : r.findings ?? [] }));
    },
  });
}

export function usePrecheckPayrollRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (runId: string): Promise<PayrollPrecheck> => {
      if (isApiEnabled()) return apiPost<PayrollPrecheck>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/precheck`, {});
      const { data, error } = await supabase.rpc("precheck_payroll_run" as never, { _run_id: runId } as never);
      if (error) throw error;
      return data as unknown as PayrollPrecheck;
    },
    onSuccess: (result, runId) => {
      qc.invalidateQueries({ queryKey: ["payroll-prechecks", runId] });
      if (!result.passed) throw new Error(tr("hr:use_hr_data.precontrole_bloquant_v", { v: result.findings.join(" ") }));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function usePostPayrollRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (runId: string) => {
      if (isApiEnabled()) return (await apiPost<{ journal_entry_id: string }>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId)}/post`, {})).journal_entry_id;
      const { data, error } = await supabase.rpc("post_payroll_run" as never, { _run_id: runId } as never);
      if (error) throw error;
      return data as string; // journal_entry_id
    },
    onSuccess: () => {
      invalidatePayrollLedger(qc);
      toast.success(tr("hr:use_hr_data.cycle_comptabilise_ecriture_syscohada_ge"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** V151 — contrepassation d'un cycle comptabilisé (droit hr.reverse_payroll, motif obligatoire). */
export function useReversePayrollRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { runId: string; reason: string; reverseDate: string }) => {
      if (isApiEnabled()) {
        return (await apiPost<{ reversal_entry_id: string }>(`/api/v1/hr/payroll/runs/${encodeURIComponent(args.runId)}/reverse`,
          { reason: args.reason, reverse_date: args.reverseDate })).reversal_entry_id;
      }
      const { data, error } = await (supabase as any).rpc("reverse_payroll_run",
        { _run_id: args.runId, _reason: args.reason, _reverse_date: args.reverseDate });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      invalidatePayrollLedger(qc);
      toast.success(tr("hr:use_hr_data.cycle_contrepasse_l_ecriture_de_paie"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** V151 — cycle de régularisation : recalcul de la période, seule la différence est payée. */
export function useCreatePayrollRegularization() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { runId: string; payDate: string; reason: string }) => {
      if (isApiEnabled()) {
        return (await apiPost<{ id: string }>(`/api/v1/hr/payroll/runs/${encodeURIComponent(args.runId)}/regularization`,
          { pay_date: args.payDate, reason: args.reason })).id;
      }
      const { data, error } = await (supabase as any).rpc("create_payroll_regularization",
        { _run_id: args.runId, _pay_date: args.payDate, _reason: args.reason });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      invalidatePayroll(qc);
      toast.success(tr("hr:use_hr_data.regularisation_creee_generez_ses_lignes_"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ────────── HR Role Audit ──────────

export function useHrRoleAudit() {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-role-audit", tenantId, source],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<HrRoleAuditRow[]>("/api/v1/hr/roles/audit");
      const rows: HrRoleAuditRow[] = [];
      for (let from = 0; ; from += 500) {
        const { data, error } = await supabase.from("hr_role_audit" as never).select("*")
          .eq("tenant_id", tenantId!).order("created_at", { ascending: false }).order("id", { ascending: true })
          .range(from, from + 499);
        if (error) throw error;
        const page = (data ?? []) as unknown as HrRoleAuditRow[];
        rows.push(...page);
        if (page.length < 500) return rows;
      }
    },
  });
}

export type PayrollRunAuditEvent = {
  id: string;
  tenant_id: string;
  run_id: string;
  event_type: "created" | "lines_generated" | "prechecked" | "approved" | "posted" | "status_changed" | "deleted";
  from_status: string | null;
  to_status: string | null;
  performed_by: string | null;
  created_at: string;
  details: Record<string, unknown>;
};

/** Server-side audit query; row policy restricts it to this tenant's auditors. */
export function usePayrollRunAudit(
  runId: string | null,
  opts: { eventType?: "all" | PayrollRunAuditEvent["event_type"]; page?: number; pageSize?: number } = {},
) {
  const { eventType = "all", page = 1, pageSize = 10 } = opts;
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["payroll-run-audit", tenantId, source, user?.id, runId, eventType, page, pageSize],
    enabled: !!tenantId && !!user?.id && !!runId,
    queryFn: async () => {
      if (isApiEnabled()) {
        const query = new URLSearchParams({ eventType, page: String(page), pageSize: String(pageSize) });
        return apiGet<{ rows: PayrollRunAuditEvent[]; total: number }>(`/api/v1/hr/payroll/runs/${encodeURIComponent(runId!)}/audit?${query}`);
      }
      const from = (Math.max(1, page) - 1) * pageSize;
      const to = from + pageSize - 1;
      let q = supabase
        .from("payroll_run_audit" as never)
        .select("*", { count: "exact" })
        .eq("tenant_id", tenantId!)
        .eq("run_id", runId!);
      if (eventType !== "all") q = q.eq("event_type", eventType);
      const { data, error, count } = await q
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
      if (error) throw error;
      return { rows: (data ?? []) as unknown as PayrollRunAuditEvent[], total: count ?? 0 };
    },
  });
}

// ────────── RBAC ──────────

export function useMyHrRoles(): HrPerms {
  // Droits dits par la base (my_access, V27). Création et modification de salariés suivent
  // hr.manage_employees, comme la politique RLS (l'ancien calcul les ouvrait à hr_clerk, que la
  // base refusait). Seul le paramétrage du module reste par rôle.
  const { data: access } = useMyAccess();
  const can = moduleCan(access, "hr");
  return {
    canCreateEmployee:    can("manage_employees"),
    canEditEmployee:      can("manage_employees"),
    canCreatePayrollRun:  can("create_payroll_run"),
    canApprovePayrollRun: can("approve_payroll_run"),
    canExecutePayroll:    can("execute_payroll"),
    canAuditPayroll:      can("audit_payroll"),
    canManageSettings:    can("payroll_settings"),
    canExport:            can("export"),
    canViewSensitive:     can("view_sensitive"),
    canManageCompensation: can("manage_compensation"),
    canManageBankDetails:  can("manage_bank_details"),
    canCreateEmployeeMovement: can("create_employee_movement"),
    canApproveEmployeeMovement: can("approve_employee_movement"),
    canViewEmployeeHistory: can("view_employee_history"),
    canManageMovementSettings: can("manage_movement_settings"),
  };
}

export function useTenantHrRoles() {
  return useTenantRoleMembers("tenant-hr-roles", ALL_HR_ROLES);
}

// ────────── Assign role (SoD enforced server-side) ──────────
