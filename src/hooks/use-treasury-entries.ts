import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import type { CashRow, EntryLinePayload } from "@/lib/treasury-entry";

/* Trésorerie V514 à V519 : lignes d'un mouvement, contreparties refusées, contrôles de clôture, devises, arrêtés de caisse. */
const db = supabase as any;
const rpc = async (name: string, args: Record<string, unknown> = {}) => {
  if (isApiEnabled()) return apiPost<any>(`/api/v1/treasury/actions/${name}`, args);
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
};
function useAction<V>(fn: (v: V) => Promise<unknown>, ok: (d: any) => string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (d) => { invalidateTreasury(qc); withCatalog("treasury", () => toast.success(ok(d))); }, onError: (e: Error) => toast.error(e.message) });
}

export type GlChoice = { id: string; code: string; name: string };
/** Contreparties d'un mouvement : comptes de détail actifs et ouverts à la saisie, sans les comptes que la base refuse (D4). */
export function useCounterparts() {
  const { data: tenantId } = useTenantId();
  const { data: gl = [] } = useGLAccounts();
  const refused = useQuery({
    queryKey: ["treasury-refused-counterparts", tenantId], enabled: !!tenantId, retry: false,
    queryFn: async () => ((await rpc("treasury_refused_counterparts")) ?? []) as { gl_account_id: string; reason: string }[],
  });
  return useMemo(() => {
    const no = new Set((refused.data ?? []).map((r) => r.gl_account_id));
    return refused.isPending ? [] : (gl as any[]).filter((g) => g.is_active && !g.is_header && (g.posting_mode ?? "manual") !== "blocked" && !no.has(g.id)) as GlChoice[];
  }, [gl, refused.data, refused.isPending]);
}

export type MovementLine = {
  id: string; line_no: number; description: string | null; amount: number; net_amount: number; tax_amount: number;
  gl_account: { code: string; name: string } | null; tax_code: { code: string; rate: number } | null;
};
export function useMovementLines(id: string | null) {
  return useQuery({
    queryKey: ["bank-transaction-lines", id], enabled: !!id, retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<MovementLine[]>(`/api/v1/treasury/transactions/${id}/lines`);
      const { data, error } = await db.from("bank_transaction_lines")
        .select("*, gl_account:gl_accounts!bank_transaction_lines_gl_account_id_fkey(code, name), tax_code:tax_codes!bank_transaction_lines_tax_code_id_fkey(code, rate)")
        .eq("transaction_id", id).order("line_no");
      if (error) throw error;
      return (data ?? []) as MovementLine[];
    },
  });
}

export const useRecordTreasuryEntry = () => useAction((v: { account: string; date: string; description: string; reference: string; lines: EntryLinePayload[]; rate: number | null }) =>
  rpc("record_treasury_entry", { _account: v.account, _date: v.date, _description: v.description, _reference: v.reference || null, _lines: v.lines, _rate: v.rate }), () => tr("treasury:common.movement_saved"));

export type CloseIssue = { control: string; bank_account_id: string; account_name: string; kind: string; issues: number; amount: number; since: string | null; label: string };
/** Points de trésorerie d'un mois (V516) ; « block » : la base refusera la clôture. */
export function useCloseIssues(period: string | null) {
  const { data: tenantId } = useTenantId();
  return useQuery({ queryKey: ["treasury-close-issues", tenantId, period], enabled: !!tenantId && !!period, retry: false,
    queryFn: async () => ((await rpc("treasury_close_issues", { _period: period })) ?? []) as CloseIssue[] });
}

export type FxPosition = { bank_account_id: string; account_name: string; currency: string; balance: number; book_value: number; rate: number | null; value_at_rate: number | null; difference: number | null };
export function useFxPositions(date: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({ queryKey: ["treasury-fx-positions", tenantId, date], enabled: !!tenantId && !!date, retry: false,
    queryFn: async () => ((await rpc("treasury_fx_positions", { _date: date })) ?? []) as FxPosition[] });
}
export const useRevalueAccounts = () => useAction((v: { date: string; reason: string }) => rpc("revalue_treasury_accounts", { _date: v.date, _reason: v.reason }),
  (n) => (Number(n) > 0 ? tr("treasury:fx.done", { accounts: n }) : tr("treasury:fx.nothing")));

export type CashCount = {
  id: string; count_number: string; bank_account_id: string; count_date: string; book_balance: number; counted: number; difference: number; details: CashRow[];
  reason: string | null; transaction_id: string | null; created_at: string; cancelled_at: string | null; cancel_reason: string | null;
  bank_account: { name: string; currency: string } | null; author: { full_name: string | null } | null;
};
export function useCashCounts() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["cash-counts", tenantId], enabled: !!tenantId, retry: false,
    queryFn: async (): Promise<CashCount[]> => {
      if (isApiEnabled()) return apiGet<CashCount[]>("/api/v1/treasury/cash-counts");
      const all: any[] = [];
      for (;;) {
        const { data, error } = await db.from("cash_counts").select("*, bank_account:bank_accounts!cash_counts_bank_account_id_fkey(name, currency)")
          .eq("tenant_id", tenantId).order("count_date", { ascending: false }).order("created_at", { ascending: false }).range(all.length, all.length + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const ids = [...new Set(all.map((c) => c.created_by).filter(Boolean))];
      const names = ids.length ? (await db.from("profiles").select("id, full_name").in("id", ids)).data ?? [] : [];
      const byId = new Map(names.map((p: any) => [p.id, { full_name: p.full_name }]));
      return all.map((c) => ({ ...c, author: byId.get(c.created_by) ?? null }));
    },
  });
}
export const useRecordCashCount = () => useAction((v: { account: string; date: string; details: CashRow[]; reason: string }) =>
  rpc("record_cash_count", { _account: v.account, _date: v.date, _details: v.details, _reason: v.reason || null }), () => tr("treasury:cash.saved"));
export const useCancelCashCount = () => useAction((v: { id: string; reason: string }) => rpc("cancel_cash_count", { _count: v.id, _reason: v.reason }), () => tr("treasury:cash.cancelled"));
