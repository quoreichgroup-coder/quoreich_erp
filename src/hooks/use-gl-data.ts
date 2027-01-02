import { localIsoDate } from "@/lib/locale-format";
import { readAll } from "@/lib/all-pages";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId } from "@/hooks/use-tenant";
import { toast } from "sonner";
import { AFTER_POSTING } from "@/hooks/use-journal-data";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";

export interface GLAccount {
  id: string;
  code: string;
  name: string;
  account_type: string;
  is_active: boolean;
  parent_id: string | null;
  tenant_id: string;
  created_at: string;
}

export interface AccountWithBalance extends GLAccount {
  debit_total: number;
  credit_total: number;
  balance: number;
  children: AccountWithBalance[];
}

/** Fetch all GL accounts for the tenant */
export function useGLAccounts() {
  return useQuery({
    queryKey: ["gl-accounts-full"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<GLAccount[]>("/api/v1/gl/accounts");
      const { data, error } = await readAll(supabase
        .from("gl_accounts")
        .select("*")
        .order("code"));
      if (error) throw error;
      return (data || []) as GLAccount[];
    },
  });
}

/** Totaux débit / crédit cumulés par compte (écritures validées et contre-passées). */
export function useAccountBalances() {
  return useQuery({
    queryKey: ["account-balances"],
    queryFn: async () => {
      if (isApiEnabled()) {
        const rows = await apiGet<{ account_id: string; debit: number; credit: number }[]>("/api/v1/gl/account-balances");
        return Object.fromEntries(rows.map((r) => [r.account_id, { debit: Number(r.debit) || 0, credit: Number(r.credit) || 0 }])) as Record<string, { debit: number; credit: number }>;
      }
      // Vue gl_trial_balance (V157) : écritures validées ET contre-passées. Une écriture contre-passée
      // garde ses lignes ; l'exclure en gardant sa contre-passation doublait l'inverse. Une ligne par
      // compte, toutes les pages lues (plus de troncature à 1 000 lignes d'écriture).
      const balances: Record<string, { debit: number; credit: number }> = {};
      for (let from = 0; ; from += 1000) {
        const { data, error } = await (supabase as any).from("gl_trial_balance")
          .select("account_id, total_debit, total_credit").order("code").range(from, from + 999);
        if (error) throw error;
        for (const r of data ?? []) balances[r.account_id] = { debit: Number(r.total_debit) || 0, credit: Number(r.total_credit) || 0 };
        if (!data || data.length < 1000) break;
      }
      return balances;
    },
  });
}

/** Build hierarchical account tree with balances */
export function buildAccountTree(accounts: GLAccount[], balances: Record<string, { debit: number; credit: number }>): AccountWithBalance[] {
  const map = new Map<string, AccountWithBalance>();

  // Create nodes
  for (const a of accounts) {
    const b = balances[a.id] || { debit: 0, credit: 0 };
    map.set(a.id, {
      ...a,
      debit_total: b.debit,
      credit_total: b.credit,
      balance: b.debit - b.credit,
      children: [],
    });
  }

  // Build tree
  const roots: AccountWithBalance[] = [];
  for (const node of map.values()) {
    if (node.parent_id && map.has(node.parent_id)) {
      map.get(node.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots.sort((a, b) => a.code.localeCompare(b.code));
}

/** Categorize accounts by type prefix */
export function categorizeAccounts(accounts: AccountWithBalance[]) {
  const categories: { category: string; icon: string; accounts: AccountWithBalance[] }[] = [
    { category: "Assets", icon: "📦", accounts: [] },
    { category: "Liabilities", icon: "📋", accounts: [] },
    { category: "Equity", icon: "🏛️", accounts: [] },
    { category: "Revenue", icon: "📈", accounts: [] },
    { category: "Expenses", icon: "💳", accounts: [] },
  ];

  const typeMap: Record<string, number> = {
    asset: 0, "current asset": 0, "non-current": 0,
    liability: 1, "current liability": 1, "non-current liability": 1,
    equity: 2,
    revenue: 3, "operating revenue": 3, "other revenue": 3,
    expense: 4, "operating expense": 4, "other expense": 4,
  };

  for (const a of accounts) {
    const idx = typeMap[a.account_type.toLowerCase()] ?? (
      a.code.startsWith("1") ? 0 :
      a.code.startsWith("2") ? 1 :
      a.code.startsWith("3") ? 2 :
      a.code.startsWith("4") ? 3 : 4
    );
    categories[idx].accounts.push(a);
  }

  return categories.filter(c => c.accounts.length > 0);
}

/** Create a new GL account */
export function useCreateGLAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (account: { code: string; name: string; account_type: string; parent_id?: string | null; is_active?: boolean }) => {
      if (isApiEnabled()) return apiPost<any>("/api/v1/gl/accounts", account);
      const tenant_id = await fetchTenantId();
      const { data, error } = await supabase
        .from("gl_accounts")
        .insert({ ...account, tenant_id })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["gl-accounts-full"] });
      qc.invalidateQueries({ queryKey: ["gl-accounts"] });
      withCatalog("gl", () => toast.success(tr("gl:messages.account_created")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/** Update a GL account */
export function useUpdateGLAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; code?: string; name?: string; account_type?: string; is_active?: boolean; parent_id?: string | null }) => {
      if (isApiEnabled()) { await apiPatch(`/api/v1/gl/accounts/${id}`, updates); return; }
      const { data, error } = await (supabase as any)
        .from("gl_accounts")
        .update(updates)
        .eq("id", id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("gl", () => tr("gl:messages.account_right"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["gl-accounts-full"] });
      qc.invalidateQueries({ queryKey: ["gl-accounts"] });
      withCatalog("gl", () => toast.success(tr("gl:messages.account_updated")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

// ─── Trial Balance & Ledger Detail (server-side aggregation) ───
export interface TrialBalanceRow {
  tenant_id: string;
  account_id: string;
  code: string;
  name: string;
  account_type: string;
  total_debit: number;
  total_credit: number;
  balance: number;
}

export function useTrialBalance() {
  return useQuery({
    queryKey: ["gl-trial-balance"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<TrialBalanceRow[]>("/api/v1/gl/trial-balance");
      const { data, error } = await readAll((supabase as any)
        .from("gl_trial_balance")
        .select("*")
        .order("code"), "account_id");
      if (error) throw error;
      return (data || []) as TrialBalanceRow[];
    },
  });
}

export interface LedgerDetailRow {
  tenant_id: string;
  account_id: string;
  account_code: string;
  account_name: string;
  entry_id: string;
  entry_number: string;
  entry_date: string;
  entry_description: string | null;
  source: string;
  line_id: string;
  debit: number;
  credit: number;
  line_description: string | null;
  running_balance: number;
}

export function useLedgerDetail(accountId?: string) {
  return useQuery({
    queryKey: ["gl-ledger-detail", accountId],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<LedgerDetailRow[]>(`/api/v1/gl/ledger${accountId ? `?accountId=${accountId}` : ""}`);
      let q = (supabase as any).from("gl_ledger_detail").select("*");
      if (accountId) q = q.eq("account_id", accountId);
      const { data, error } = await readAll(q.order("entry_date").order("entry_number"), "line_id");
      if (error) throw error;
      return (data || []) as LedgerDetailRow[];
    },
    enabled: accountId !== undefined,
  });
}

// ─── GL Periods (period_locks + journal aggregate) ───
export interface GLPeriodRow {
  tenant_id: string;
  period: string;
  status: "open" | "closed";
  closed_by: string | null;
  closed_at: string | null;
  posted_count: number;
  draft_count: number;
  reversed_count: number;
  total_debit: number;
  total_credit: number;
}

export function useGLPeriods() {
  return useQuery({
    queryKey: ["gl-periods"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<GLPeriodRow[]>("/api/v1/gl/periods");
      const { data, error } = await readAll((supabase as any)
        .from("gl_periods_view")
        .select("*")
        .order("period", { ascending: false }), "period");
      if (error) throw error;
      return (data || []) as GLPeriodRow[];
    },
  });
}

export function useCloseGLPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (period: string) => {
      if (isApiEnabled()) return apiPost<any>(`/api/v1/gl/periods/${period}/close`, {});
      const { data, error } = await (supabase as any).rpc("close_gl_period", { _period: period });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["gl-periods"] });
      qc.invalidateQueries({ queryKey: ["fiscal-calendar"] });
      withCatalog("gl", () => toast.success(tr("gl:messages.period_closed")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Réouverture : motif obligatoire, par le calendrier fiscal central (V33). */
export function useReopenGLPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ period, reason }: { period: string; reason: string }) => {
      if (isApiEnabled()) { await apiPost(`/api/v1/gl/periods/${period}/reopen`, { reason }); return; }
      const { error } = await (supabase as any).rpc("set_period_status", {
        _period: period, _module: "GL", _status: "open", _reason: reason,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["gl-periods"] });
      qc.invalidateQueries({ queryKey: ["fiscal-calendar"] });
      withCatalog("gl", () => toast.success(tr("gl:messages.period_reopened_gl")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

// ─── Reverse journal entry ───
export function useReverseJournalEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ entryId, reverseDate, reason }: { entryId: string; reverseDate?: string; reason?: string }) => {
      if (isApiEnabled()) return apiPost<string>(`/api/v1/gl/journal-entries/${entryId}/reverse`, {
        reverse_date: reverseDate ?? localIsoDate(), reason: reason ?? "Contre-passation" });
      const { data, error } = await (supabase as any).rpc("reverse_journal_entry", {
        _entry_id: entryId,
        _reverse_date: reverseDate ?? localIsoDate(),
        _reason: reason ?? "Contre-passation",
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      for (const k of AFTER_POSTING) qc.invalidateQueries({ queryKey: [k] });
      withCatalog("gl", () => toast.success(tr("gl:messages.entry_reversed")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

// ─── SIG (Soldes Intermédiaires de Gestion - SYSCOHADA) ───
export interface GLSigRow {
  tenant_id: string;
  period: string;
  ventes: number;
  production_stockee: number;
  achats_consommes: number;
  services_ext: number;
  impots_taxes: number;
  charges_personnel: number;
  dotations: number;
  marge_commerciale: number;
  chiffre_affaires: number;
  valeur_ajoutee: number;
  ebe: number;
  resultat_exploitation: number;
  resultat_net: number;
}

export function useGLSig(fromPeriod?: string, toPeriod?: string) {
  return useQuery({
    queryKey: ["gl-sig", fromPeriod, toPeriod],
    queryFn: async () => {
      if (isApiEnabled()) {
        const qs = new URLSearchParams({ ...(fromPeriod ? { from: fromPeriod } : {}), ...(toPeriod ? { to: toPeriod } : {}) });
        return apiGet<GLSigRow[]>(`/api/v1/gl/sig?${qs}`);
      }
      let q = (supabase as any).from("gl_sig_view").select("*");
      if (fromPeriod) q = q.gte("period", fromPeriod);
      if (toPeriod) q = q.lte("period", toPeriod);
      const { data, error } = await q.order("period");
      if (error) throw error;
      return (data || []) as GLSigRow[];
    },
  });
}
