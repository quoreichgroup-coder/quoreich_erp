import { tr } from "@/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPatch, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";

/*
 * Sites de la société (V372, ST-31 ; SAP : division). Lecture par la société, écriture avec « inventory.settings ».
 * Un dépôt se rattache à un site actif ; la base refuse de désactiver un site qui a encore des dépôts actifs.
 */
const db = supabase as any;

export type Site = { id: string; code: string; name: string; country: string | null; city: string | null; address: string | null; active: boolean };
export type SiteWrite = Partial<Omit<Site, "id">>;
export type StockBySiteRow = { site_id: string | null; item_id: string; quantity: string; value: string; warehouses: number };

const KEYS = ["sites", "stock-by-site", "warehouses"];

export function useSites() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["sites", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<Site[]> => {
      if (isApiEnabled()) return apiGet<Site[]>("/api/v1/inventory/sites");
      const { data, error } = await db.from("sites").select("id, code, name, country, city, address, active").order("code").order("id");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useStockBySite() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-by-site", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<StockBySiteRow[]> => {
      if (isApiEnabled()) return apiGet<StockBySiteRow[]>("/api/v1/inventory/stock-by-site");
      // Toutes les pages : la vue agrège déjà par site et article, mais une société peut avoir beaucoup d'articles.
      const rows: StockBySiteRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db.from("stock_by_site").select("site_id, item_id, quantity, value, warehouses")
          .order("site_id", { nullsFirst: false }).order("item_id").range(from, from + 999);
        if (error) throw error;
        rows.push(...(data ?? []).map((r: StockBySiteRow) => ({ ...r, quantity: String(r.quantity), value: String(r.value) })));
        if (!data || data.length < 1000) return rows;
      }
    },
  });
}

export function useSaveSite() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async ({ id, ...values }: SiteWrite & { id?: string }) => {
      if (!tenantId) throw new Error(tr("inventory:messages.no_company_selected"));
      if (isApiEnabled()) {
        if (id) await apiPatch(`/api/v1/inventory/sites/${id}`, values); else await apiPost("/api/v1/inventory/sites", values);
        return;
      }
      if (!id) {
        const { error } = await db.from("sites").insert({ ...values, tenant_id: tenantId });
        if (error) throw error;
        return;
      }
      const { data, error } = await db.from("sites").update(values).eq("tenant_id", tenantId).eq("id", id).select("id");
      if (error) throw error;
      // RLS refuse en silence : zéro ligne touchée = droit manquant.
      if (!data?.length) throw new Error(tr("inventory:messages.change_refused_the_inventory_settings_right"));
    },
    onSuccess: () => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); toast.success(tr("inventory:messages.site_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}
