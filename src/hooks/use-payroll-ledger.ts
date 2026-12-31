import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { fetchTenantId } from "@/hooks/use-tenant";
import { refreshLedger } from "@/lib/ledger-refresh";

/* Paie et grand livre (V456) : niveau du contrôle de clôture et concordance tirée des pièces de paie. */
const db = supabase as any;

export type PayrollCloseControl = "off" | "info" | "warning" | "block";
export const PAYROLL_CLOSE_CONTROLS: PayrollCloseControl[] = ["off", "info", "warning", "block"];

export interface PayrollLedgerRow {
  area: string; label: string; subledger: number; ledger: number; difference: number; status: string; detail: string;
}

export type PayrollEntryDateMode = "period_end" | "pay_date";
export interface PayrollLedgerSettings {
  close_control: PayrollCloseControl;
  entry_date_mode: PayrollEntryDateMode;
  payment_cancel_second_person: boolean;
  reserve_gl_accounts: boolean;
  /** V631 — le bénéficiaire n'approuve ni ne paie son avance sur salaire. */
  beneficiary_separation: boolean;
}
/** Valeurs appliquées par la base tant que la société n'a rien réglé (V456, V457). */
export const DEFAULT_PAYROLL_LEDGER_SETTINGS: PayrollLedgerSettings = {
  close_control: "warning", entry_date_mode: "period_end", payment_cancel_second_person: true, reserve_gl_accounts: false, beneficiary_separation: true,
};

/** Paramètres comptables de la paie : contrôle de clôture, date de l'écriture, annulation, comptes réservés. */
export function usePayrollLedgerSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["hr-payroll-ledger", "settings", tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<PayrollLedgerSettings> => {
      if (isApiEnabled()) return { ...DEFAULT_PAYROLL_LEDGER_SETTINGS, ...(await apiGet<Partial<PayrollLedgerSettings>>("/api/v1/hr/payroll/ledger/settings")) };
      const { data, error } = await db.rpc("payroll_ledger_settings_view");
      if (error) throw error;
      return { ...DEFAULT_PAYROLL_LEDGER_SETTINGS, ...((data ?? [])[0] ?? {}) };
    },
  });
}

/** Enregistre un ou plusieurs réglages ; les autres gardent leur valeur. */
export function useSavePayrollLedgerSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (change: Partial<PayrollLedgerSettings>) => {
      if (isApiEnabled()) return apiPut("/api/v1/hr/payroll/ledger/settings", change);
      const tenantId = await fetchTenantId();
      const current = qc.getQueryData<PayrollLedgerSettings>(["hr-payroll-ledger", "settings", tenantId, "supabase"]) ?? DEFAULT_PAYROLL_LEDGER_SETTINGS;
      // La politique exige hr.payroll_settings : sans le droit, la base refuse l'écriture.
      const { data, error } = await db.from("payroll_ledger_settings")
        .upsert({ tenant_id: tenantId, ...current, ...change }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw new Error("hr.payroll_settings");
      return data[0];
    },
    onSuccess: () => { void refreshLedger(qc, ["hr-payroll-ledger"]); },
  });
}

/** Annule un salaire payé (V457) : l'écriture et le mouvement de banque sont inversés, le salaire redevient payable. */
export function useCancelPayrollPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { lineId: string; reason: string; date: string }) => {
      if (isApiEnabled()) {
        return (await apiPost<{ cancel_entry_id: string }>(`/api/v1/hr/payments/lines/${encodeURIComponent(args.lineId)}/cancel`,
          { reason: args.reason, date: args.date })).cancel_entry_id;
      }
      const { data, error } = await db.rpc("cancel_payroll_payment", { _line_id: args.lineId, _reason: args.reason, _date: args.date });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => { void refreshLedger(qc, ["hr-payroll-ledger", "hr-payment-batches", "hr-payroll-payable-balances", "hr-payroll-runs"], true); },
  });
}

/** Concordance paie / grand livre à une date : totaux par compte de paie, sans montant par salarié. */
export function usePayrollLedgerReconciliation(asOf: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["hr-payroll-ledger", "reconciliation", tenantId, asOf, isApiEnabled() ? "api" : "supabase"],
    enabled: Boolean(tenantId && asOf),
    retry: false,
    queryFn: async (): Promise<PayrollLedgerRow[]> => {
      const { data, error } = isApiEnabled()
        ? { data: await apiGet<any[]>(`/api/v1/hr/payroll/ledger/reconciliation?asOf=${asOf}`), error: null }
        : await db.rpc("payroll_ledger_reconciliation", { _as_of: asOf });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, subledger: Number(r.subledger), ledger: Number(r.ledger), difference: Number(r.difference) }));
    },
  });
}

export interface PayrollCloseIssue { code: "UNPOSTED_RUN" | "NO_RUN" | "UNPAID_NET" | string; issues: number; detail: string | null; control: PayrollCloseControl }

/** Ce qui manque à la paie d'une période avant sa clôture (V456), tel que la clôture du grand livre le lit. */
export function usePayrollCloseIssues(period: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["hr-payroll-ledger", "close-issues", tenantId, period, isApiEnabled() ? "api" : "supabase"],
    enabled: Boolean(tenantId) && /^\d{4}-(0[1-9]|1[0-2])$/.test(period),
    retry: false,
    queryFn: async (): Promise<PayrollCloseIssue[]> => {
      const { data, error } = isApiEnabled()
        ? { data: await apiGet<any[]>(`/api/v1/hr/payroll/ledger/close-issues?period=${encodeURIComponent(period)}`), error: null }
        : await db.rpc("payroll_close_issues", { _period: period });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, issues: Number(r.issues) }));
    },
  });
}

/* Règlement des déclarations de paie (V458) : organismes sociaux et impôt sur salaires. */
export type PayrollDeclarationKind = "social" | "tax";
export interface PayrollDeclarationDue { kind: PayrollDeclarationKind; account_code: string | null; due: number; paid: number; remaining: number }
export interface PayrollDeclarationPayment {
  id: string; payment_number: string; period: string; kind: PayrollDeclarationKind; amount: number; payment_date: string;
  bank_account_id: string; bank_account_name: string | null; reference: string | null; status: "paid" | "cancelled";
  journal_entry_id: string; cancelled_at: string | null; cancel_reason: string | null; cancel_entry_id: string | null;
}
const validPeriod = (period: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(period);

/** Ce qui reste dû pour une période : constaté par les cycles comptabilisés, moins les règlements. */
export function usePayrollDeclarationDues(period: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["hr-payroll-ledger", "declaration-dues", tenantId, period, isApiEnabled() ? "api" : "supabase"],
    enabled: Boolean(tenantId) && validPeriod(period),
    retry: false,
    queryFn: async (): Promise<PayrollDeclarationDue[]> => {
      if (isApiEnabled()) return apiGet<PayrollDeclarationDue[]>(`/api/v1/hr/payroll/declarations/${encodeURIComponent(period)}/dues`);
      const { data, error } = await db.rpc("payroll_declaration_dues", { _period: period });
      if (error) throw error;
      return (data ?? []) as PayrollDeclarationDue[];
    },
  });
}

export function usePayrollDeclarationPayments(period: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["hr-payroll-ledger", "declaration-payments", tenantId, period, isApiEnabled() ? "api" : "supabase"],
    enabled: Boolean(tenantId) && validPeriod(period),
    retry: false,
    queryFn: async (): Promise<PayrollDeclarationPayment[]> => {
      if (isApiEnabled()) return apiGet<PayrollDeclarationPayment[]>(`/api/v1/hr/payroll/declarations/${encodeURIComponent(period)}/payments`);
      const { data, error } = await db.from("payroll_declaration_payments")
        .select("id, payment_number, period, kind, amount, payment_date, bank_account_id, reference, status, journal_entry_id, cancelled_at, cancel_reason, cancel_entry_id, bank_accounts(name)")
        .eq("period", period).order("payment_date").order("payment_number");
      if (error) throw error;
      return ((data ?? []) as any[]).map(({ bank_accounts, ...row }) => ({ ...row, bank_account_name: bank_accounts?.name ?? null })) as PayrollDeclarationPayment[];
    },
  });
}

const DECLARATION_KEYS = ["hr-payroll-ledger", "hr-payroll-declaration"];

export function useRecordPayrollDeclarationPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { period: string; kind: PayrollDeclarationKind; amount: number; bankAccountId: string; paymentDate: string; reference: string }) => {
      if (isApiEnabled()) {
        return (await apiPost<{ id: string }>("/api/v1/hr/payroll/declarations/payments", { period: args.period, kind: args.kind, amount: args.amount,
          bank_account_id: args.bankAccountId, payment_date: args.paymentDate, reference: args.reference || null })).id;
      }
      const { data, error } = await db.rpc("record_payroll_declaration_payment", { _period: args.period, _kind: args.kind, _amount: args.amount,
        _bank_account_id: args.bankAccountId, _payment_date: args.paymentDate, _reference: args.reference || null });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => { void refreshLedger(qc, DECLARATION_KEYS, true); },
  });
}

export function useCancelPayrollDeclarationPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { paymentId: string; reason: string; date: string }) => {
      if (isApiEnabled()) {
        return (await apiPost<{ cancel_entry_id: string }>(`/api/v1/hr/payroll/declarations/payments/${encodeURIComponent(args.paymentId)}/cancel`,
          { reason: args.reason, date: args.date })).cancel_entry_id;
      }
      const { data, error } = await db.rpc("cancel_payroll_declaration_payment", { _payment_id: args.paymentId, _reason: args.reason, _date: args.date });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => { void refreshLedger(qc, DECLARATION_KEYS, true); },
  });
}
