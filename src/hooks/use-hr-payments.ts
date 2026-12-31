import { lazyValue } from "@/i18n/lazy-value";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";

import { tr } from "@/i18n";
import { refreshLedger } from "@/lib/ledger-refresh";
/** V154 — format de fichier de virement décrit par la société (gabarit fourni par sa banque). */
export type BankFileColumn = { header: string; field?: string; value?: string };
export type BankFileProfile = {
  id?: string; code: string; label: string; bank_name: string | null; format_version: string | null;
  encoding: "UTF-8" | "ISO-8859-1" | "WINDOWS-1252"; separator: ";" | "," | "|" | "TAB"; header_row: boolean;
  date_format: "DD/MM/YYYY" | "YYYY-MM-DD" | "DDMMYYYY" | "YYYYMMDD"; decimal_separator: "," | "."; amount_decimals: number;
  columns: BankFileColumn[]; notes: string | null; active: boolean;
};
export const FILE_FIELDS: [string, string][] = lazyValue(() => [
  ["line_number", tr("hr:use_hr_payments.n_de_ligne")], ["matricule", tr("hr:use_hr_payments.matricule")], ["employee_name", tr("hr:use_hr_payments.nom_du_beneficiaire")], ["bank_account", tr("hr:use_hr_payments.rib_compte_du_beneficiaire")],
  ["amount", tr("hr:use_hr_payments.montant")], ["currency", tr("hr:use_hr_payments.devise")], ["payment_date", tr("hr:use_hr_payments.date_de_paiement")], ["reference", tr("hr:use_hr_payments.reference_du_lot")], ["label", tr("hr:use_hr_payments.libelle_salaire_periode")],
  ["company_name", tr("hr:use_hr_payments.raison_sociale")], ["company_account", tr("hr:use_hr_payments.compte_de_la_societe")], ["period", tr("hr:use_hr_payments.periode")],
]);

export type PaymentLine = {
  id: string; line_number: number; employee_id: string; matricule: string; beneficiary_name: string; amount: number;
  status: "pending" | "paid" | "rejected" | "cancelled"; bank_account: string; rejection_reason: string | null; result_date: string | null;
  /** V631 — trop-perçu repris : montant versé = net du cycle moins cette reprise. */
  recovery_amount?: number | null;
  /** V459 — pièce comptable du règlement et présence du mouvement de trésorerie. */
  entry_piece?: string | null; treasury_recorded?: boolean;
};
export type PaymentBatch = {
  id: string; batch_number: string; run_id: string; period: string; bank_account_id: string; bank_account_name: string;
  profile_id: string | null; profile_label: string | null; payment_date: string; currency: string;
  payment_method?: "bank_transfer" | "cheque" | "cash" | "mobile_money";
  status: "draft" | "approved" | "sent" | "closed" | "cancelled"; total_amount: number; line_count: number; reference: string | null;
  created_by: string; approved_by: string | null; sent_at: string | null; file_name: string | null; file_sha256: string | null;
  cancelled_reason: string | null; lines: PaymentLine[];
};

export type PayrollSalaryAdvance = {
  id: string; request_number: string; employee_id: string; matricule: string; first_name: string; last_name: string;
  amount: number; recovered_amount: number; remaining_amount: number; purpose: string; status: "pending"|"approved"|"rejected"|"cancelled"|"paid"|"reversed";
  requested_by: string; requested_at: string; decided_by: string|null; decision_reason: string|null;
  paid_at: string|null; payment_method: string|null; treasury_account_id: string|null; journal_entry_id: string|null;
  reversed_at?: string|null; reversal_reason?: string|null; reversal_entry_id?: string|null;
  /** V459 — pièces comptables du versement et de son annulation. */
  entry_piece?: string|null; reversal_piece?: string|null;
};
export type PayrollSalaryAdvanceSettings = { deduction_component_id: string; component_code: string; component_label: string;
  component_account_code: string|null; receivable_account_id: string; max_pct_of_base?: number|null };

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase as any).rpc(name, args);
  if (error) throw error;
  return data as T;
}

export function useBankFileProfiles() {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-bank-file-profiles", tenantId, source],
    enabled: !!tenantId,
    queryFn: async (): Promise<BankFileProfile[]> => {
      if (isApiEnabled()) return apiGet<BankFileProfile[]>("/api/v1/hr/payments/profiles");
      const { data, error } = await (supabase as any).from("payroll_bank_file_profiles").select("*").eq("tenant_id", tenantId).order("label");
      if (error) throw error;
      return (data ?? []) as BankFileProfile[];
    },
  });
}

export function usePaymentBatches() {
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payment-batches", tenantId, source],
    enabled: !!tenantId,
    queryFn: async () => ((isApiEnabled() ? await apiGet<PaymentBatch[]>("/api/v1/hr/payments/batches")
      : await rpc<PaymentBatch[]>("list_payroll_payment_batches", { _run_id: null })) ?? []),
  });
}

/** V631 — salaire d'un cycle dont une régularisation a laissé un trop-perçu : reprise proposée, modifiable. */
export type PaymentRecovery = { employee_id: string; matricule: string; employee_name: string; payment_method: string; net: number; overpaid: number; proposed: number };
export function usePaymentProposal(runId: string) {
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-payment-batches", "proposal", tenantId, source, runId],
    enabled: !!tenantId && !!runId && (access?.permissions ?? []).includes("hr.view_sensitive"),
    retry: false,
    queryFn: async (): Promise<PaymentRecovery[]> => {
      const rows = (isApiEnabled() ? await apiGet<PaymentRecovery[]>(`/api/v1/hr/payments/proposal?runId=${encodeURIComponent(runId)}`)
        : await rpc<PaymentRecovery[]>("payroll_payment_proposal", { _run_id: runId })) ?? [];
      return rows.map((r) => ({ ...r, net: Number(r.net), overpaid: Number(r.overpaid), proposed: Number(r.proposed) }));
    },
  });
}

function usePaymentMutation<A, R>(run: (args: A) => Promise<R>, success: string | ((r: R) => string)) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      // Un paiement touche le grand livre, la trésorerie et le solde dû par salarié.
      void refreshLedger(qc, ["hr-payment-batches", "hr-bank-file-profiles", "hr-salary-advances", "hr-salary-advance-settings",
        "hr-payroll-payable-balances", "hr-payroll-runs", "hr-payroll-ledger"], true);
      toast.success(typeof success === "function" ? success(result) : success);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function usePayrollSalaryAdvances() {
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const { data: tenantId } = useTenantId();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-salary-advances", tenantId, source, user?.id],
    enabled: !!tenantId && !!user?.id && (access?.permissions ?? []).includes("hr.view_sensitive"),
    retry: false,
    queryFn: async (): Promise<PayrollSalaryAdvance[]> => isApiEnabled()
      ? apiGet<PayrollSalaryAdvance[]>("/api/v1/hr/payments/advances")
      : rpc<PayrollSalaryAdvance[]>("payroll_salary_advance_list"),
  });
}

export function usePayrollSalaryAdvanceSettings() {
  const { user } = useAuth();
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["hr-salary-advance-settings", tenantId, source, user?.id],
    retry: false,
    enabled: !!tenantId && !!user?.id && (access?.permissions ?? []).includes("hr.payroll_settings"),
    queryFn: async (): Promise<PayrollSalaryAdvanceSettings|null> => {
      const value = (isApiEnabled() ? await apiGet<PayrollSalaryAdvanceSettings>("/api/v1/hr/payroll/settings/salary-advance")
        : await rpc<PayrollSalaryAdvanceSettings>("get_payroll_salary_advance_settings")) as PayrollSalaryAdvanceSettings;
      return value?.deduction_component_id || value?.max_pct_of_base != null ? value : null;
    },
  });
}

function useSalaryAdvanceMutation<A>(run: (args: A) => Promise<unknown>, success: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async () => {
      await refreshLedger(qc, ["hr-salary-advances", "hr-salary-advance-settings", "hr-payroll-runs", "hr-payroll-variables",
        "hr-payroll-ledger"], true);
      toast.success(success);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export const useRequestPayrollSalaryAdvance = () => useSalaryAdvanceMutation((a: { employee_id: string; amount: number; purpose: string }) =>
  isApiEnabled() ? apiPost("/api/v1/hr/payments/advances", a) : rpc("request_payroll_salary_advance", { _employee: a.employee_id, _amount: a.amount, _purpose: a.purpose }),
  tr("hr:use_hr_payments.demande_d_avance_enregistree_pour_approb"));

export const useDecidePayrollSalaryAdvance = () => useSalaryAdvanceMutation((a: { id: string; approve: boolean; reason?: string }) =>
  isApiEnabled() ? apiPost(`/api/v1/hr/payments/advances/${encodeURIComponent(a.id)}/decision`, { approve: a.approve, reason: a.reason })
    : rpc("decide_payroll_salary_advance", { _advance: a.id, _approve: a.approve, _reason: a.reason ?? null }), tr("hr:use_hr_payments.decision_enregistree"));

export const useCancelPayrollSalaryAdvance = () => useSalaryAdvanceMutation((a: { id: string; reason: string }) =>
  isApiEnabled() ? apiPost(`/api/v1/hr/payments/advances/${encodeURIComponent(a.id)}/cancel`, { reason: a.reason })
    : rpc("cancel_payroll_salary_advance", { _advance: a.id, _reason: a.reason }), tr("hr:use_hr_payments.demande_annulee"));

export const usePayPayrollSalaryAdvance = () => useSalaryAdvanceMutation((a: { id: string; payment_date: string; payment_method: string; treasury_account_id: string; reference?: string }) =>
  isApiEnabled() ? apiPost(`/api/v1/hr/payments/advances/${encodeURIComponent(a.id)}/pay`, a)
    : rpc("payroll_salary_advance_pay", { _advance: a.id, _date: a.payment_date, _method: a.payment_method, _treasury_account: a.treasury_account_id, _reference: a.reference ?? null }),
  tr("hr:use_hr_payments.paiement_comptabilise_et_lie_a_la"));

export const useProposePayrollSalaryAdvanceRecovery = () => useSalaryAdvanceMutation((a: { advance_id: string; run_id: string; amount: number; reason: string }) =>
  isApiEnabled() ? apiPost(`/api/v1/hr/payroll/runs/${encodeURIComponent(a.run_id)}/salary-advances/${encodeURIComponent(a.advance_id)}/recovery`, a)
    : rpc("propose_payroll_salary_advance_recovery", { _advance: a.advance_id, _run: a.run_id, _amount: a.amount, _reason: a.reason }),
  tr("hr:use_hr_payments.retenue_proposee_dans_le_cycle_elle"));

export const useSetPayrollSalaryAdvanceSettings = () => useSalaryAdvanceMutation((componentId: string) =>
  isApiEnabled() ? apiPut("/api/v1/hr/payroll/settings/salary-advance", { deduction_component_id: componentId })
    : rpc("set_payroll_salary_advance_component", { _component: componentId }), tr("hr:use_hr_payments.rubrique_de_recuperation_enregistree"));

export const useSaveBankFileProfile = () => usePaymentMutation((p: BankFileProfile) =>
  (isApiEnabled() ? apiPost("/api/v1/hr/payments/profiles", p) : rpc("save_payroll_bank_file_profile", { _input: p })), tr("hr:use_hr_payments.format_enregistre"));

export const useCreatePaymentBatch = () => usePaymentMutation((a: { run_id: string; bank_account_id: string; profile_id: string | null; payment_date: string; reference: string | null;
  /** null : la base applique les reprises proposées. */ recoveries: { employee_id: string; amount: number }[] | null }) =>
  (isApiEnabled() ? apiPost("/api/v1/hr/payments/batches", a)
    : rpc("create_payroll_payment_batch", { _run_id: a.run_id, _bank_account_id: a.bank_account_id, _profile_id: a.profile_id,
      _payment_date: a.payment_date, _reference: a.reference, _recoveries: a.recoveries })), tr("hr:use_hr_payments.lot_prepare_il_doit_etre_approuve"));

export const useApprovePaymentBatch = () => usePaymentMutation((id: string) =>
  (isApiEnabled() ? apiPost(`/api/v1/hr/payments/batches/${encodeURIComponent(id)}/approve`, {}) : rpc("approve_payroll_payment_batch", { _batch_id: id })),
  tr("hr:use_hr_payments.lot_approuve"));

export const useCancelPaymentBatch = () => usePaymentMutation((a: { id: string; reason: string }) =>
  (isApiEnabled() ? apiPost(`/api/v1/hr/payments/batches/${encodeURIComponent(a.id)}/cancel`, { reason: a.reason })
    : rpc("cancel_payroll_payment_batch", { _batch_id: a.id, _reason: a.reason })), tr("hr:use_hr_payments.lot_annule"));

export type PaymentFile = { file_name: string; encoding: string; content: string; sha256: string };
export const usePaymentFile = () => usePaymentMutation(async (id: string) => {
  const file = isApiEnabled() ? await apiPost<PaymentFile>(`/api/v1/hr/payments/batches/${encodeURIComponent(id)}/file`, {})
    : await rpc<PaymentFile>("generate_payroll_payment_file", { _batch_id: id });
  downloadPaymentFile(file);
  return file;
}, (f) => tr("hr:use_hr_payments.fichier_file_name_telecharge_empreinte_v", { file_name: f.file_name, v: f.sha256.slice(0, 12) }));

export const useRecordPaymentResults = () => usePaymentMutation((a: { id: string; results: { line_id: string; status: "paid" | "rejected"; reason?: string }[]; result_date: string }) =>
  (isApiEnabled() ? apiPost(`/api/v1/hr/payments/batches/${encodeURIComponent(a.id)}/results`, { results: a.results, result_date: a.result_date })
    : rpc("record_payroll_payment_results", { _batch_id: a.id, _results: a.results, _result_date: a.result_date })),
  tr("hr:use_hr_payments.retours_enregistres_les_paiements_confir"));

/** Fichier dans l'encodage du profil : UTF-8, ou octet par caractère pour ISO-8859-1 / Windows-1252 (refus si hors jeu). */
export function encodePaymentFile(content: string, encoding: string): Uint8Array<ArrayBuffer> {
  if (encoding === "UTF-8") return new Uint8Array(new TextEncoder().encode(content));
  const win1252: Record<number, number> = { 0x20ac: 0x80, 0x201a: 0x82, 0x192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
    0x2c6: 0x88, 0x2030: 0x89, 0x160: 0x8a, 0x2039: 0x8b, 0x152: 0x8c, 0x17d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94,
    0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x2dc: 0x98, 0x2122: 0x99, 0x161: 0x9a, 0x203a: 0x9b, 0x153: 0x9c, 0x17e: 0x9e, 0x178: 0x9f };
  const bytes = new Uint8Array(content.length);
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    const mapped = code <= 0xff ? code : encoding === "WINDOWS-1252" ? win1252[code] : undefined;
    if (mapped === undefined) throw new Error(tr("hr:use_hr_payments.caractere_v_impossible_a_ecrire_en", { v: content[i], encoding: encoding }));
    bytes[i] = mapped;
  }
  return bytes;
}

function downloadPaymentFile(file: PaymentFile) {
  const blob = new Blob([encodePaymentFile(file.content, file.encoding)], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.file_name;
  a.click();
  URL.revokeObjectURL(url);
}

export const useReversePayrollSalaryAdvance = () => useSalaryAdvanceMutation((a: { id: string; reason: string; reversal_date: string }) =>
  isApiEnabled() ? apiPost(`/api/v1/hr/payments/advances/${encodeURIComponent(a.id)}/reversal`, { reason: a.reason, reversal_date: a.reversal_date })
    : rpc("reverse_payroll_salary_advance", { _advance: a.id, _reason: a.reason, _date: a.reversal_date }), tr("hr:use_hr_payments.paiement_de_l_avance_annule"));

export const useSetPayrollSalaryAdvanceLimit = () => useSalaryAdvanceMutation((pct: number | null) =>
  isApiEnabled() ? apiPut("/api/v1/hr/payroll/settings/salary-advance/limit", { max_pct_of_base: pct })
    : rpc("set_payroll_salary_advance_limit", { _max_pct_of_base: pct }), tr("hr:use_hr_payments.plafond_des_avances_enregistre"));
