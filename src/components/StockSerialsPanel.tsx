import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useInventoryItemCatalog } from "@/hooks/use-inventory-data";

/*
 * Stocks → Données de base → Numéros de série (V344, STK-LOT étape 2 ; SAP gestion des numéros de série) :
 * lecture seule. Les numéros naissent et bougent avec les mouvements ; l'équipement créé à la réception dans un parc
 * est affiché.
 */
const db = supabase as any;

interface StockSerial {
  id: string; item_id: string; serial_number: string; status: "in_stock" | "issued"; received_at: string;
  item?: { code: string; name: string } | null; warehouse?: { code: string; name: string } | null; equipment_code: string | null;
}

function useStockSerials() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-serials", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<StockSerial[]> => {
      if (isApiEnabled()) return apiGet<StockSerial[]>("/api/v1/inventory/serials");
      const { data, error } = await db.from("stock_serials")
        .select("id, item_id, serial_number, status, received_at, item:items(code, name), warehouse:warehouses(code, name), equipment_code")
        .order("received_at", { ascending: false }).limit(5000);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function StockSerialsPanel() {
  const { t } = useTranslation("common", { keyPrefix: "inventorySerials" });
  const serials = useStockSerials();
  const items = useInventoryItemCatalog();
  const tracked = useMemo(() => (items.data ?? []).filter((i) => i.tracking_mode === "serial"), [items.data]);
  const [filter, setFilter] = useState("");
  const rows = (serials.data ?? []).filter((s) => !filter || s.item_id === filter);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="serials-filter">{t("item")}</Label>
          <select id="serials-filter" className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={filter}
            onChange={(e) => setFilter(e.target.value)}>
            <option value="">{t("allItems")}</option>
            {tracked.map((i) => <option key={i.id} value={i.id}>{`${i.code} — ${i.name}`}</option>)}
          </select>
        </div>
      </div>
      {serials.isError ? <p className="text-sm text-destructive" role="alert">{(serials.error as Error).message}</p>
        : serials.isPending ? <p className="text-sm text-muted-foreground">{t("loading")}</p>
        : rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p>
        : <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={t("title")}>
          <thead className="text-left text-xs text-muted-foreground"><tr>
            <th className="px-3 py-2">{t("number")}</th><th className="px-3 py-2">{t("item")}</th><th className="px-3 py-2">{t("status")}</th>
            <th className="px-3 py-2">{t("warehouse")}</th><th className="px-3 py-2">{t("equipment")}</th>
          </tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id} className="border-t border-border/60" data-testid="serial-row">
              <td className="px-3 py-2 font-mono">{s.serial_number}</td>
              <td className="px-3 py-2">{s.item ? `${s.item.code} — ${s.item.name}` : s.item_id}</td>
              <td className="px-3 py-2">{t(`statusValue.${s.status}`)}</td>
              <td className="px-3 py-2">{s.warehouse ? `${s.warehouse.code} — ${s.warehouse.name}` : ""}</td>
              <td className="px-3 py-2 font-mono">{s.equipment_code ?? ""}</td>
            </tr>))}</tbody>
        </table></div>}
    </div>
  );
}
