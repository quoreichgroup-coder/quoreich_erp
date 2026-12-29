import { tr } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";

type Filter = readonly [column: string, operator: "eq" | "gte" | "lte" | "in", value: unknown];
type Order = readonly [column: string, ascending?: boolean];
export type InventoryRead = {
  key: string; table: string; endpoint: string; select?: string;
  filters?: readonly Filter[]; order: readonly Order[]; enabled?: boolean; scopeColumn?: string;
};

/*
 * Ces lectures servent aussi hors du module Stocks, sur des pages qui ne chargent pas ses libellés : le français sert de repli.
 */
/** Exhaust rows even when the server applies a smaller page limit; never reuse another company's cache. */
export async function inventoryRows<T>(config: InventoryRead, tenantId: string, signal?: AbortSignal): Promise<T[]> {
  if (!tenantId) throw new Error(tr("inventory:messages.no_company_selected", { defaultValue: "Aucune société sélectionnée." }));
  if (isApiEnabled()) return apiGet<T[]>(config.endpoint, { signal });
  const rows: T[] = [];
  let previousPage: string | undefined;
  for (;;) {
    // Views and nested parent relationships are not represented in the generated legacy Supabase types.
    let query = (supabase as any).from(config.table).select(config.select ?? "*", { count: "exact" })
      .eq(config.scopeColumn ?? "tenant_id", tenantId);
    for (const [column, operator, value] of config.filters ?? []) query = query[operator](column, value);
    for (const [column, ascending = true] of config.order) query = query.order(column, { ascending });
    const { data, error, count } = await query.range(rows.length, rows.length + 499).abortSignal(signal ?? new AbortController().signal).retry(false);
    if (error) throw error;
    if (!data?.length) {
      if (typeof count === "number" && rows.length < count) throw new Error(tr("inventory:messages.stock_data_incomplete_reload_the_data", { defaultValue: "Lecture des stocks incomplète. Rechargez les données." }));
      break;
    }
    const page = JSON.stringify(data);
    if (page === previousPage) throw new Error(tr("inventory:messages.stock_paging_did_not_advance_reload", { defaultValue: "La pagination des stocks n’a pas avancé. Rechargez les données." }));
    previousPage = page;
    rows.push(...data);
    if (typeof count === "number" && rows.length >= count) break;
  }
  return rows;
}

export function useInventoryRows<T>(config: InventoryRead) {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const query = useQuery({
    queryKey: [config.key, tenantId, isApiEnabled() ? "api" : "supabase", config.filters ?? [], config.endpoint],
    enabled: Boolean(tenantId) && config.enabled !== false, retry: false,
    queryFn: ({ signal }) => inventoryRows<T>(config, tenantId!, signal),
  });
  return {
    ...query,
    isError: Boolean(tenant.isError || query.isError), error: tenant.error ?? query.error,
    refetch: async () => { if (!tenantId || tenant.isError) return tenant.refetch(); return query.refetch(); },
  };
}
