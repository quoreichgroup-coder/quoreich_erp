import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenantId } from "@/hooks/use-tenant";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { isValidTreasuryPeriod, treasuryCloseMessage } from "@/lib/treasury-close";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";

export type TreasuryCloseHistoryRow = {
  id: string;
  period: string;
  status: "pending" | "completed" | "failed";
  total_balance: number | null;
  balance_currency?: string | null;
  balance_basis?: string | null;
  balance_as_of?: string | null;
  currency_totals?: Record<string, number> | null;
  accounts_count: number;
  reconciliations_count: number;
  error_message: string | null;
  closed_by: string;
  closed_at: string;
  closed_by_name?: string | null;
};

/** Lists recent treasury period closes for the current tenant. */
export function useTreasuryCloseHistory(limit = 24) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-close-history", tenantId, limit],
    enabled: !!tenantId,
    retry: false,
    queryFn: async (): Promise<TreasuryCloseHistoryRow[]> => {
      if (!tenantId) throw new Error(tr("treasury:common.no_tenant"));
      if (isApiEnabled()) return (await apiGet<TreasuryCloseHistoryRow[]>("/api/v1/treasury/views/close-history")).slice(0, limit);
      const { data, error } = await supabase.from("treasury_close_history_view" as never).select("*").retry(false)
        .eq("tenant_id", tenantId).order("closed_at", { ascending: false }).limit(limit);
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as TreasuryCloseHistoryRow[];
    },
  });
}

export function useCloseTreasuryPeriod() {
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (period: string) => {
      if (!tenantId) throw new Error(tr("treasury:common.no_tenant"));
      if (isApiEnabled() && isValidTreasuryPeriod(period)) return apiPost<TreasuryCloseHistoryRow | null>("/api/v1/treasury/actions/close_treasury_period", { _period: period });
      if (!isValidTreasuryPeriod(period)) {
        throw new Error(treasuryCloseMessage("invalid_period", period));
      }
      // Server derives _period_start / _period_end from _period using the same
      // calendar logic as `periodBounds()` — single source of truth, single arg.
      const { data, error } = await (supabase as unknown as {
        rpc: (
          fn: string,
          params: Record<string, unknown>,
        ) => Promise<{ data: TreasuryCloseHistoryRow | null; error: { message: string } | null }>;
      }).rpc("close_treasury_period", { _period: period });
      if (error) throw new Error(error.message);
      return data;
    },
    onSuccess: (_row, period) => {
      toast.success(tr("treasury:close.done", { period }), {
        description: tr("treasury:close.done_help"),
      });
      qc.invalidateQueries({ queryKey: ["treasury-close-history"] });
      qc.invalidateQueries({ queryKey: ["treasury-idempotent-audit"] });
      qc.invalidateQueries({ queryKey: ["bank-reconciliations"] });
      qc.invalidateQueries({ queryKey: ["period-locks"] });
    },
    onError: (err: unknown, period) => {
      const raw = err instanceof Error ? err.message : String(err);
      let friendly = raw;
      if (raw.includes("forbidden")) friendly = tr("treasury:common.close_denied");
      else if (raw.includes("already locked")) friendly = tr("treasury:close.locked", { period });
      else if (raw.includes("unreconciled")) friendly = tr("treasury:close.drafts");
      else if (raw.includes("invalid period")) friendly = tr("treasury:close.bad_format", { period });
      else if (raw.includes("no unique or exclusion constraint") || raw.includes("42P10")) {
        friendly = tr("treasury:close.conflict");
      }
      toast.error(tr("treasury:close.refused"), { id: `treasury-close-error-${period}`, description: friendly });
    },
  });
}
