import { localIsoDate } from "@/lib/locale-format";
import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { usePostDelivery, useSalesDeliveryWarehouses, useSoLines } from "@/hooks/use-sales-data";
import { useTenantId } from "@/hooks/use-tenant";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatInventoryNumber as fmt } from "@/lib/inventory-print";
import { useWarehouses } from "@/hooks/use-inventory-data";
import { useBinStock } from "@/hooks/use-warehouse-bins";

type Props = { soId: string | null; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> };
export function SalesDeliveryDialog(props: Props) {
  const { data: tenantId } = useTenantId();
  return <DeliveryContent key={`${tenantId}:${props.soId}`} {...props} />;
}

function DeliveryContent({ soId, onClose, returnFocusRef }: Props) {
  const { t } = useTranslation("sales");
  const linesQuery = useSoLines(soId || undefined);
  const { data: lines = [] } = linesQuery;
  const warehouses = useSalesDeliveryWarehouses();
  const post = usePostDelivery();
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [depots, setDepots] = useState<Record<string, string>>({});
  const [bins, setBins] = useState<Record<string, string>>({});
  const today = localIsoDate();
  const [date, setDate] = useState(today);
  const { data: allWarehouses = [] } = useWarehouses();
  const binManaged = (id?: string) => !!id && !!allWarehouses.find((w) => w.id === id)?.bin_managed;
  const payload = lines.map((line) => ({ so_line_id: line.id,
    quantity: Number((qtys[line.id] ?? String(Number(line.quantity) - Number(line.quantity_delivered || 0))).replace(",", ".")),
    warehouse_id: depots[line.id] || null,
    ...(binManaged(depots[line.id]) && bins[line.id] ? { bin_id: bins[line.id] } : {}) }));
  const invalid = payload.some((line, index) => !Number.isFinite(line.quantity) || line.quantity < 0 ||
    line.quantity > Number(lines[index].quantity) - Number(lines[index].quantity_delivered || 0));
  const submit = async () => {
    if (!soId || invalid || post.isPending) return;
    const selected = payload.filter((line) => line.quantity > 0);
    if (!selected.length) return;
    try { await post.mutateAsync({ so_id: soId, lines: selected, ...(date && date !== today ? { delivery_date: date } : {}) }); onClose(); }
    catch { /* Mutation exposes the refusal; retain the chosen quantities and depots. */ }
  };
  return <Dialog open={!!soId} onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent returnFocusRef={returnFocusRef} className="max-w-xl">
      <DialogHeader><DialogTitle>{t("delivery.title")}</DialogTitle><DialogDescription>
        {t("delivery.description")}
      </DialogDescription></DialogHeader>
      {linesQuery.isError || warehouses.isError ? <Alert variant="destructive"><AlertDescription>
        {t("delivery.load_error")}
        <Button variant="outline" onClick={() => { void linesQuery.refetch(); void warehouses.refetch(); }}>{t("delivery.retry")}</Button>
      </AlertDescription></Alert> : <div className="space-y-3">
        <div className="space-y-1"><Label htmlFor="deliver-date">{t("delivery.date")}</Label>
          <Input id="deliver-date" type="date" max={today} className="h-11 w-full text-base sm:h-9 sm:w-48 sm:text-sm" value={date}
            onChange={(event) => setDate(event.target.value)} />
          <p className="text-xs text-muted-foreground">{t("delivery.date_hint")}</p></div>
        {!lines.length && <p>{t("delivery.no_lines")}</p>}
        {lines.map((line) => <section key={line.id} className="min-w-0 space-y-2 rounded-md border p-3">
          <p className="break-words text-sm font-medium">{line.description || t("delivery.order_line")}</p>
          <p className="text-xs text-muted-foreground">{t("delivery.progress", { ordered: fmt(Number(line.quantity)), delivered: fmt(Number(line.quantity_delivered || 0)), remaining: fmt(Number(line.quantity) - Number(line.quantity_delivered || 0)) })}</p>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor={`deliver-qty-${line.id}`}>{t("delivery.qty_label", { line: line.description || t("delivery.line") })}</Label>
              <Input id={`deliver-qty-${line.id}`} inputMode="decimal" className="h-11 text-base sm:h-9 sm:text-sm"
                value={qtys[line.id] ?? String(Number(line.quantity) - Number(line.quantity_delivered || 0))}
                onChange={(event) => setQtys((current) => ({ ...current, [line.id]: event.target.value }))} /></div>
            <div className="min-w-0 space-y-1"><Label htmlFor={`deliver-depot-${line.id}`}>{t("delivery.depot_label", { line: line.description || t("delivery.line") })}</Label>
              <select id={`deliver-depot-${line.id}`} className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:h-9 sm:text-sm"
                value={depots[line.id] ?? ""} onChange={(event) => { const value = event.target.value;
                  setDepots((current) => ({ ...current, [line.id]: value })); setBins((current) => ({ ...current, [line.id]: "" })); }}>
                <option value="">{t("delivery.auto_depot")}</option>{(warehouses.data ?? []).map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{t("delivery.code_name", { code: warehouse.code, name: warehouse.name })}</option>)}
              </select></div>
          </div>
          {line.item_id && binManaged(depots[line.id]) && <BinPicker lineId={line.id} label={line.description || t("delivery.line")}
            warehouseId={depots[line.id]} itemId={line.item_id} value={bins[line.id] ?? ""}
            onChange={(value) => setBins((current) => ({ ...current, [line.id]: value }))} />}
        </section>)}
      </div>}
      {invalid && <p role="alert" className="text-sm text-destructive">{t("delivery.invalid_qty")}</p>}
      {post.isError && <p role="alert" className="text-sm text-destructive">{post.error?.message}</p>}
      <DialogFooter><Button variant="outline" onClick={onClose}>{t("delivery.cancel")}</Button><Button onClick={() => void submit()}
        disabled={post.isPending || invalid || !date || date > today || linesQuery.isLoading || warehouses.isError || !payload.some((line) => line.quantity > 0)}>{t("delivery.submit")}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/**
 * ST-26 (V371) : emplacement de prélèvement d'une ligne, parmi ceux qui contiennent l'article ;
 * « Automatique » = emplacement fixe de l'article puis ordre d'entrée (règle R2 de V342).
 */
function BinPicker({ lineId, label, warehouseId, itemId, value, onChange }: {
  lineId: string; label: string; warehouseId: string; itemId: string; value: string; onChange: (value: string) => void;
}) {
  const { t } = useTranslation("sales");
  const { data: stock = [] } = useBinStock(warehouseId);
  const rows = stock.filter((row) => row.item_id === itemId && Number(row.quantity) > 0);
  return <div className="min-w-0 space-y-1"><Label htmlFor={`deliver-bin-${lineId}`}>{t("delivery.bin_label", { line: label })}</Label>
    <select id={`deliver-bin-${lineId}`} className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:h-9 sm:text-sm"
      value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{t("delivery.auto_bin")}</option>
      {rows.map((row) => <option key={row.bin_id} value={row.bin_id}>{t("delivery.code_name", { code: row.bin?.code ?? row.bin_id, name: fmt(Number(row.quantity)) })}</option>)}
    </select></div>;
}
