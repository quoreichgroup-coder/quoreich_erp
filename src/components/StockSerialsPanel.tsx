import { readAll } from "@/lib/all-pages";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LedgerList, text } from "@/components/ledger-grid";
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
      const { data, error } = await readAll(db.from("stock_serials")
        .select("id, item_id, serial_number, status, received_at, item:items(code, name), warehouse:warehouses(code, name), equipment_code")
        .order("received_at", { ascending: false }), "id");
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
        : <LedgerList<StockSerial> id="stock-serials" rows={rows} scope={filter} rowKey={(s) => s.id} rowTestId="serial-row" label={t("title")} empty={t("empty")} columns={[
          text("number", t("number"), (s) => s.serial_number, { kind: "primary", cellClassName: "font-mono" }),
          text("item", t("item"), (s) => (s.item ? `${s.item.code} — ${s.item.name}` : s.item_id), { wide: true }),
          text("status", t("status"), (s) => t(`statusValue.${s.status}`), { filter: "values" }),
          text("warehouse", t("warehouse"), (s) => (s.warehouse ? `${s.warehouse.code} — ${s.warehouse.name}` : null), { filter: "values" }),
          text("equipment", t("equipment"), (s) => s.equipment_code, { cellClassName: "font-mono" }),
        ]} />}
    </div>
  );
}
