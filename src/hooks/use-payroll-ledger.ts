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
}
/** Valeurs appliquées par la base tant que la société n'a rien réglé (V456, V457). */
export const DEFAULT_PAYROLL_LEDGER_SETTINGS: PayrollLedgerSettings = {
  close_control: "warning", entry_date_mode: "period_end", payment_cancel_second_person: true, reserve_gl_accounts: false,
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
