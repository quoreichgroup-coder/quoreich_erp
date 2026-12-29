import { useState } from "react";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useInventorySettings, useItems, useUpdateInventorySettings } from "@/hooks/use-inventory-data";

const t = (key: string, values?: Record<string, unknown>) => tr(`inventory:valuation.${key}`, values);

/** V572 : méthode des nouveaux articles et de ceux qui n'ont jamais bougé ; les autres gardent la leur. */
export function StockValuationMethod({ disabled }: { disabled: boolean }) {
  useTranslation("inventory");
  const settings = useInventorySettings();
  const update = useUpdateInventorySettings();
  const items = useItems();
  const [draft, setDraft] = useState<string>();
  const current = String(settings.data?.valuation_method ?? "CMP");
  const method = draft ?? current;
  const off = disabled || update.isPending;
  const stocked = (items.data ?? []).filter((i) => (i.item_type ?? "stock") === "stock");
  const fifo = stocked.filter((i) => i.valuation_method === "FIFO").length;

  return <div className="space-y-1 border-t pt-3">
    <Label htmlFor="stock-valuation-method">{t("title")}</Label>
    <select id="stock-valuation-method" value={method} disabled={off} onChange={(e) => setDraft(e.target.value)}
      className="block h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm">
      {["CMP", "FIFO"].map((v) => <option key={v} value={v}>{t(v)}</option>)}
    </select>
    <p className="text-xs text-muted-foreground">{t(`${method}_help`)}</p>
    <p className="text-xs text-muted-foreground">{t("scope")}</p>
    {items.isSuccess && stocked.length > 0 && <p className="text-xs" data-testid="valuation-method-count">{t("count", { cmp: stocked.length - fifo, fifo })}</p>}
    <Button size="sm" className="mt-2" disabled={off || method === current}
      onClick={() => update.mutate({ valuation_method: method }, { onSuccess: () => { setDraft(undefined); void items.refetch(); } })}>{t("save")}</Button>
  </div>;
}
