import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, isApiEnabled } from "@/api/client";

/*
 * Forage des états financiers (V367, G-12) : rubrique → comptes. Compte de résultat et bilan par
 * financial_statement_accounts (totaux dépliés par leur formule), tableau des flux par cash_flow_details (V122,
 * un compte peut y figurer deux fois : une fois par sens). La somme des comptes est le montant de la rubrique.
 */
export interface StatementAccount { account_id: string | null; account_code: string; account_name: string; side: "debit" | "credit" | null; amount: number }

export function useStatementAccounts(layout: string, from: string | null, to: string, line: string | null) {
  const { data: tenantId } = useTenantId();
  const cashflow = layout === "TFT_SYSCOHADA";
  return useQuery({
    queryKey: ["financial-statement-accounts", tenantId, layout, from, to, line],
    enabled: Boolean(tenantId && line),
    retry: false,
    queryFn: async (): Promise<StatementAccount[]> => {
      if (cashflow) {
        const rows: { line_code: string; account_code: string; account_name: string; side: "debit" | "credit"; amount: number }[] = isApiEnabled()
          ? await apiGet(`/api/v1/gl/cash-flow-details?layout=${layout}&from=${from}&to=${to}&line=${line}`)
          : await (async () => {
            const { data, error } = await (supabase as any).rpc("cash_flow_details", { _layout: layout, _from: from, _to: to });
            if (error) throw error;
            return (data ?? []).filter((d: { line_code: string }) => d.line_code === line);
          })();
        return rows.map((r) => ({ account_id: null, account_code: r.account_code, account_name: r.account_name, side: r.side, amount: Number(r.amount) }));
      }
      const rows: { account_id: string; account_code: string; account_name: string; amount: number }[] = isApiEnabled()
        ? await apiGet(`/api/v1/gl/financial-statement/accounts?layout=${layout}${from ? `&from=${from}` : ""}&to=${to}&line=${line}`)
        : await (async () => {
          const { data, error } = await (supabase as any).rpc("financial_statement_accounts", { _layout: layout, _from: from, _to: to, _line: line });
          if (error) throw error;
          return data ?? [];
        })();
      return rows.map((r) => ({ ...r, side: null, amount: Number(r.amount) }));
    },
  });
}
