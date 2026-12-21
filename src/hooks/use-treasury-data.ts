import { useMemo } from "react";
import { treasuryPermsFromCodes } from "@/lib/treasury-roles";
import { moduleCan, useMyAccess } from "@/hooks/use-my-access";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { computeTreasuryPerms, permsCacheKey, type TreasuryPerms, type TreasuryRole } from "@/lib/treasury-roles";
import { useTenantRoleMembers } from "@/hooks/use-role-members";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";

export function useBankAccounts() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["bank-accounts", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/accounts");
      if (!tenantId) throw new Error(tr("treasury:common.no_tenant"));
      const { data, error } = await supabase.from("bank_accounts").select("*").retry(false).eq("tenant_id", tenantId).order("name");
      if (error) throw error;
      return data || [];
    },
  });
}

export function useBankTransactions(accountId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["bank-transactions", tenantId, accountId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`/api/v1/treasury/transactions${accountId ? `?accountId=${accountId}` : ""}`);
      if (!tenantId) throw new Error(tr("treasury:common.no_tenant"));
      const fetchPage = async (offset: number) => {
        let q = supabase.from("bank_transactions").select("*, bank_account:bank_accounts(name)").retry(false).eq("tenant_id", tenantId);
        if (accountId) q = q.eq("bank_account_id", accountId);
        const { data, error } = await q.order("transaction_date", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 499);
        if (error) throw error;
        return data ?? [];
      };
      const rows = await fetchPage(0);
      let pageSize = rows.length;
      while (pageSize === 500) {
        const page = await fetchPage(rows.length);
        rows.push(...page);
        pageSize = page.length;
      }
      return rows;
    },
  });
}

export function useCreateBankAccount() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { name: string; bank_name: string; account_number?: string; currency?: string; balance?: number; account_type?: string }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/treasury/accounts", input); return; }
      const { error } = await supabase.from("bank_accounts").insert({ ...input, tenant_id: tenantId! });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["bank-accounts"] }); toast.success(tr("treasury:messages.account_created")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useCashPosition() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-cash-position", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/views/cash-position");
      const { data, error } = await supabase
        .from("treasury_cash_position_view" as never)
        .select("*").retry(false).eq("tenant_id", tenantId!);
      if (error) throw error;
      return (data ?? []) as Array<{
        bank_account_id: string; name: string; bank_name: string | null; currency: string;
        current_balance: number; net_7d: number; net_30d: number; last_reconciled_at: string | null;
      }>;
    },
  });
}

export function useReconciliationStatus() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-recon-status", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/views/reconciliation-status");
      const { data, error } = await supabase
        .from("treasury_reconciliation_status_view" as never)
        .select("*").retry(false).eq("tenant_id", tenantId!);
      if (error) throw error;
      return (data ?? []) as Array<{
        bank_account_id: string; name: string; unreconciled_count: number; total_count: number;
        reconciled_pct: number; oldest_unreconciled_days: number | null; last_reconciled_at: string | null;
      }>;
    },
  });
}

export function useCashflowForecast13w() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-13w-forecast", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/views/forecast-13w");
      const { data, error } = await supabase
        .from("treasury_13w_forecast_view" as never)
        .select("*").retry(false).eq("tenant_id", tenantId!)
        .order("week_index");
      if (error) throw error;
      return (data ?? []) as Array<{
        week_start: string; week_index: number;
        inflow_ar: number; inflow_manual: number; outflow_ap: number; outflow_manual: number; net_flow: number;
      }>;
    },
  });
}

export function useBankStatements(accountId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["bank-statements", tenantId, accountId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`/api/v1/treasury/statements${accountId ? `?accountId=${accountId}` : ""}`);
      let q = supabase.from("bank_statements" as never).select("*").retry(false).eq("tenant_id", tenantId!);
      if (accountId) q = (q as any).eq("bank_account_id", accountId);
      const { data, error } = await (q as any).order("statement_date", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string; bank_account_id: string; statement_date: string; period_start: string; period_end: string;
        opening_balance: number; closing_balance: number; file_name: string | null; status: string;
      }>;
    },
  });
}

export function useStatementLines(statementId: string | null) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["statement-lines", tenantId, statementId],
    retry: false,
    enabled: !!tenantId && !!statementId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`/api/v1/treasury/statements/${statementId}/lines`);
      const { data, error } = await supabase
        .from("bank_statement_lines" as never)
        .select("*").retry(false).eq("tenant_id", tenantId!)
        .eq("statement_id", statementId!)
        .order("line_date");
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string; statement_id: string; line_date: string; description: string | null;
        amount: number; reference: string | null; matched_transaction_id: string | null;
      }>;
    },
  });
}

export function useMatchLine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lineId, transactionId }: { lineId: string; transactionId: string | null }) => {
      if (isApiEnabled()) { await apiPatch(`/api/v1/treasury/statement-lines/${lineId}/match`, { transaction_id: transactionId }); return; }
      const { error } = await (supabase
        .from("bank_statement_lines" as never) as any)
        .update({ matched_transaction_id: transactionId })
        .eq("id", lineId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["statement-lines"] });
      qc.invalidateQueries({ queryKey: ["bank-transactions"] });
      qc.invalidateQueries({ queryKey: ["treasury-recon-status"] });
      toast.success(tr("treasury:messages.recon_updated"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useSuggestMatches(lineId: string | null) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["suggest-matches", tenantId, lineId],
    retry: false,
    enabled: !!tenantId && !!lineId,
    queryFn: async () => {
      if (isApiEnabled()) return apiPost<any>(`/api/v1/treasury/actions/suggest_bank_matches`, { p_line_id: lineId });
      const { data, error } = await supabase.rpc("suggest_bank_matches" as never, { p_line_id: lineId } as never);
      if (error) throw error;
      return (data ?? []) as Array<{
        transaction_id: string; transaction_date: string; description: string | null; amount: number; score: number;
      }>;
    },
  });
}

export function useReconciliations() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["bank-reconciliations", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/reconciliations");
      const { data, error } = await supabase
        .from("bank_reconciliations" as never)
        .select("*").retry(false).eq("tenant_id", tenantId!)
        .order("period_end", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string; bank_account_id: string; period_start: string; period_end: string;
        book_balance: number; bank_balance: number; difference: number; status: string;
        validated_at: string | null;
      }>;
    },
  });
}

export type CashflowForecastRow = {
  id: string; week_start: string; bank_account_id: string | null; category: string;
  direction: "inflow" | "outflow"; amount_forecast: number; amount_actual: number | null; source: string; notes: string | null;
};

export function useCashflowForecastRows() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["cashflow-forecasts", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async (): Promise<CashflowForecastRow[]> => {
      if (!tenantId) throw new Error(tr("treasury:common.no_tenant"));
      if (isApiEnabled()) return apiGet<CashflowForecastRow[]>("/api/v1/treasury/forecasts");
      const rows: CashflowForecastRow[] = [];
      for (;;) {
        const { data, error } = await supabase.from("cashflow_forecasts" as never).select("*").retry(false)
          .eq("tenant_id", tenantId).order("week_start").order("id").range(rows.length, rows.length + 499);
        if (error) throw error;
        const page = (data ?? []) as CashflowForecastRow[];
        rows.push(...page);
        if (page.length < 500) return rows;
      }
    },
  });
}

export function useUpsertCashflowForecast() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: {
      id?: string; week_start: string; category: string; direction: "inflow" | "outflow";
      amount_forecast: number; bank_account_id?: string | null; source?: string; notes?: string | null;
    }) => {
      if (!tenantId) throw new Error(tr("treasury:common.no_tenant"));
      if (isApiEnabled()) { const { id, ...row } = input; await (id ? apiPatch(`/api/v1/treasury/forecasts/${id}`, row) : apiPost("/api/v1/treasury/forecasts", row)); return; }
      const { id, ...row } = input;
      const payload = { ...row, tenant_id: tenantId };
      const table = supabase.from("cashflow_forecasts" as never) as any;
      const request = id ? table.update(payload).eq("id", id).eq("tenant_id", tenantId) : table.insert(payload);
      const { data, error } = await request.select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("treasury:messages.forecast_refused"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cashflow-forecasts"] });
      qc.invalidateQueries({ queryKey: ["treasury-13w-forecast"] });
      toast.success(tr("treasury:messages.forecast_saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Suppression d'une prévision (droit treasury.edit_forecast) ; une ligne non touchée = refus RLS signalé. */
export async function deleteCashflowForecast(id: string, tenantId: string): Promise<void> {
  if (isApiEnabled()) { await apiDelete(`/api/v1/treasury/forecasts/${id}`); return; }
  const { data, error } = await (supabase.from("cashflow_forecasts" as never) as any).delete().eq("id", id).eq("tenant_id", tenantId).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error(tr("treasury:messages.delete_refused"));
}

/** Création d'une prévision importée (même contrôle serveur que la saisie). */
export async function insertCashflowForecast(tenantId: string, row: { week_start: string; category: string; direction: "inflow" | "outflow"; amount_forecast: number; notes: string | null }): Promise<void> {
  const payload = { ...row, bank_account_id: null, source: "import" };
  if (isApiEnabled()) { await apiPost("/api/v1/treasury/forecasts", payload); return; }
  const { data, error } = await (supabase.from("cashflow_forecasts" as never) as any).insert({ ...payload, tenant_id: tenantId }).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error(tr("treasury:messages.create_refused"));
}

/* ===== Treasury RBAC ===== */

const TREASURY_ROLES: TreasuryRole[] = ["treasury_clerk", "treasury_manager", "treasury_controller", "cash_admin"];

export function useMyTreasuryRoles(): TreasuryPerms {
  // Droits dits par la base (my_access, V27), dans la société courante : rôles sur mesure
  // compris, et admin inclus (l'ancien calcul par rôle l'ignorait, la base lui donne tout).
  const { data: access } = useMyAccess();
  const codes = access?.permissions ?? [];
  const key = useMemo(() => permsCacheKey(codes.filter((c) => c.startsWith("treasury."))), [codes]);
  return useMemo<TreasuryPerms>(() => treasuryPermsFromCodes(codes), [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useTenantTreasuryRoles() {
  return useTenantRoleMembers("tenant-treasury-roles", TREASURY_ROLES);
}

export function useAssignTreasuryRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { target_user: string; role: TreasuryRole; action: "assign" | "revoke"; comment?: string }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/treasury/actions/assign_treasury_role", { p_target_user: input.target_user, p_role: input.role, p_action: input.action, p_comment: input.comment ?? null }); return; }
      const { error } = await supabase.rpc("assign_treasury_role" as never, {
        p_target_user: input.target_user,
        p_role: input.role,
        p_action: input.action,
        p_comment: input.comment ?? null,
      } as never);
      if (error) throw error;
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ["tenant-treasury-roles"] });
      qc.invalidateQueries({ queryKey: ["treasury-role-audit"] });
      // Droits de l'utilisateur (my_access, V27) et matrice de /settings : le rôle y est recopié.
      qc.invalidateQueries({ queryKey: ["my-access"] });
      qc.invalidateQueries({ queryKey: ["authorizations"] });
      toast.success(vars.action === "assign" ? tr("treasury:messages.role_assigned") : tr("treasury:messages.role_revoked"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useTreasuryRoleAudit() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-role-audit", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/role-audit");
      const { data, error } = await supabase
        .from("treasury_role_audit" as never)
        .select("*").retry(false).eq("tenant_id", tenantId!)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string; created_at: string; actor_id: string; target_user_id: string;
        role: string; action: string; comment: string | null;
      }>;
    },
  });
}

/* ===== KPIs ===== */

export function useTreasuryKpis() {
  const accountsQuery = useBankAccounts();
  const transactionsQuery = useBankTransactions();
  const positionQuery = useCashPosition();
  const forecastQuery = useCashflowForecast13w();
  const accounts = accountsQuery.data ?? [];
  const txns = transactionsQuery.data ?? [];
  const position = positionQuery.data ?? [];
  const forecast = forecastQuery.data ?? [];
  const queries = [accountsQuery, transactionsQuery, positionQuery, forecastQuery];
  const error = queries.find(q => q.error)?.error;
  const isPending = queries.some(q => q.isPending);
  const refresh = () => Promise.allSettled(queries.map(q => q.refetch()));

  // Position dans la devise de la société, comptes actifs seulement ; les comptes en devise sont comptés à part
  // (aucune conversion implicite : la réévaluation relève du module Devises).
  const base = useBaseCurrency();
  const inBase = (c?: string | null) => (c || base) === base;
  const totalCash = accounts.filter(a => a.is_active && inBase(a.currency)).reduce((s, a) => s + Number(a.balance), 0);
  const foreignAccounts = accounts.filter(a => a.is_active && !inBase(a.currency)).length;
  const activeAccounts = accounts.filter(a => a.is_active).length;
  const unreconciledCount = txns.filter(t => !t.is_reconciled).length;
  const activeIds = new Set(accounts.filter(a => a.is_active && inBase(a.currency)).map(a => a.id));
  const net30d = position.filter((p: any) => activeIds.has(p.bank_account_id)).reduce((s, p) => s + Number(p.net_30d || 0), 0);
  const net7d = position.filter((p: any) => activeIds.has(p.bank_account_id)).reduce((s, p) => s + Number(p.net_7d || 0), 0);
  const burnRate30 = net30d < 0 ? Math.abs(net30d) : 0;
  const runwayWeeks = burnRate30 > 0 ? Math.round((totalCash / (burnRate30 / 4)) * 10) / 10 : null;
  const forecastNet13w = forecast.reduce((s, w) => s + Number(w.net_flow || 0), 0);

  return { error, isPending, refresh, accounts, txns, totalCash, activeAccounts, foreignAccounts, base, unreconciledCount, net7d, net30d, burnRate30, runwayWeeks, forecastNet13w };
}
