import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BulkBar, BulkButton, useBulkRun, useSelection } from "@/components/BulkSelection";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";
import { productionOrderWrite } from "@/api/production-order-write";

type Num = number | string;
export interface ProductionDemand {
  id: string; version: number; site_code: string; site_name: string | null; item_code: string; item_name: string | null; unit_name: string | null;
  need_date: string; demand_quantity: Num; converted_quantity: Num; remaining_quantity: Num;
  orders: { id: string; number: string; status: string; quantity: Num }[];
  versions: { id: string; code: string; name: string; lot_min: Num | null; lot_max: Num | null }[];
}
interface Warehouse { id: string; code: string; name: string }

const today = () => new Date().toISOString().slice(0, 10);
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const fmt = (n: Num) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 9 });

/**
 * Conversion du programme directeur en ordres (VS-06, V383, audit 49 §7) : un besoin à la fois (SAP CO40) ou une
 * sélection (CO41, un appel par besoin). La quantité proposée est le reste brut ; la base borne et rattache l'ordre.
 */
export function ProductionConversion({ tenant }: { tenant: string }) {
  const { t } = useTranslation("production");
  const client = useQueryClient();
  const [openOnly, setOpenOnly] = useState(true);
  const [start, setStart] = useState(today());
  const [issue, setIssue] = useState("");
  const [receipt, setReceipt] = useState("");
  const [edits, setEdits] = useState<Record<string, { version?: string; quantity?: string }>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const scope = [...productionKeys.scope(tenant), "orders"];
  const context = useQuery({ queryKey: [...scope, "context"], retry: false,
    queryFn: () => rpc<{ warehouses: Warehouse[] }>(tenant, "context") });
  const demands = useQuery({ queryKey: [...scope, "demands", openOnly], retry: false,
    queryFn: () => rpc<{ can_convert: boolean; rows: ProductionDemand[] }>(tenant, "demands", { open_only: openOnly }) });
  const rows = demands.data?.rows ?? [];
  const sel = useSelection(rows, r => r.id);
  const bulk = useBulkRun();
  const warehouses = context.data?.warehouses ?? [];
  const issueId = issue || warehouses[0]?.id || "";
  const receiptId = receipt || warehouses[0]?.id || "";
  const versionOf = (d: ProductionDemand) => edits[d.id]?.version ?? (d.versions.length === 1 ? d.versions[0].id : "");
  const quantityOf = (d: ProductionDemand) => edits[d.id]?.quantity ?? String(d.remaining_quantity);
  const edit = (id: string, patch: { version?: string; quantity?: string }) => setEdits(e => ({ ...e, [id]: { ...e[id], ...patch } }));

  // Fin prévue = date du besoin, comme l'ordre planifié SAP ; omise si le besoin précède le début choisi.
  async function convert(d: ProductionDemand) {
    const version = versionOf(d);
    if (!version) throw new Error(t("conversion.noVersion", { item: d.item_code }));
    await productionOrderWrite(tenant, "convert", { demand_plan_id: d.id, version_id: version, quantity: quantityOf(d).trim(),
      start_date: start, ...(d.need_date >= start ? { due_date: d.need_date } : {}), issue_warehouse_id: issueId, receipt_warehouse_id: receiptId });
    setEdits(e => { const next = { ...e }; delete next[d.id]; return next; });
  }
  async function convertOne(d: ProductionDemand) {
    setPending(d.id); setError("");
    try { await convert(d); await client.invalidateQueries({ queryKey: scope }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(null); }
  }
  function convertSelection() {
    const chosen = sel.chosen;
    bulk.mutate({ ids: chosen.map(d => d.id), run: id => convert(chosen.find(d => d.id === id)!), done: t("conversion.done"),
      invalidate: ["production"] }, { onSettled: () => sel.clear() });
  }

  if (demands.isError) return <p role="alert">{demands.error.message}</p>;
  if (!demands.data || !context.data) return <p role="status">{t("conversion.loading")}</p>;
  const can = demands.data.can_convert;
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3 space-y-0">
      <CardTitle>{t("conversion.title")}</CardTitle>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="rounded border-input" checked={openOnly} onChange={e => setOpenOnly(e.target.checked)} />
        {t("conversion.openOnly")}</label>
    </CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("conversion.help")}</p>
      {can && <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm">{t("orders.startDate")}<Input type="date" value={start} onChange={e => setStart(e.target.value)} /></label>
        <label className="grid gap-1 text-sm">{t("orders.issueWarehouse")}
          <select className={selectClass} value={issueId} onChange={e => setIssue(e.target.value)}>
            {warehouses.map(w => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm">{t("orders.receiptWarehouse")}
          <select className={selectClass} value={receiptId} onChange={e => setReceipt(e.target.value)}>
            {warehouses.map(w => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</select></label>
      </div>}
      {can && sel.chosen.length > 0 && <BulkBar count={sel.chosen.length} onClear={sel.clear}>
        <BulkButton count={sel.chosen.length} label={t("conversion.convertSelection")} disabled={bulk.isPending} onClick={convertSelection} />
      </BulkBar>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("conversion.empty")}</p>
        : <div className="overflow-x-auto"><Table aria-label={t("conversion.table")}>
          <TableHeader><TableRow>
            {can && <TableHead className="w-8"><span className="sr-only">{t("conversion.select")}</span></TableHead>}
            <TableHead>{t("conversion.needDate")}</TableHead><TableHead>{t("orders.item")}</TableHead><TableHead>{t("conversion.site")}</TableHead>
            <TableHead className="text-right">{t("conversion.demand")}</TableHead><TableHead className="text-right">{t("conversion.converted")}</TableHead>
            <TableHead className="text-right">{t("conversion.remaining")}</TableHead><TableHead>{t("conversion.orders")}</TableHead>
            {can && <><TableHead>{t("orders.version")}</TableHead><TableHead>{t("orders.quantity")}</TableHead><TableHead /></>}
          </TableRow></TableHeader>
          <TableBody>{rows.map(d => {
            const open = Number(d.remaining_quantity) > 0;
            return <TableRow key={d.id}>
              {can && <TableCell className="w-8">{open && <input type="checkbox" className="rounded border-input" checked={sel.has(d.id)}
                aria-label={t("conversion.selectRow", { item: d.item_code })} onChange={() => sel.toggle(d.id)} />}</TableCell>}
              <TableCell>{d.need_date}</TableCell>
              <TableCell>{d.item_code} · {d.item_name ?? "—"}</TableCell>
              <TableCell>{d.site_name ?? d.site_code}</TableCell>
              <TableCell className="text-right">{fmt(d.demand_quantity)} {d.unit_name ?? ""}</TableCell>
              <TableCell className="text-right">{fmt(d.converted_quantity)}</TableCell>
              <TableCell className="text-right">{fmt(d.remaining_quantity)}</TableCell>
              <TableCell>{d.orders.length ? d.orders.map(o => o.number).join(", ") : "—"}</TableCell>
              {can && <>
                <TableCell>{open && (d.versions.length ? <select className={selectClass} value={versionOf(d)}
                    aria-label={t("conversion.versionFor", { item: d.item_code })} onChange={e => edit(d.id, { version: e.target.value })}>
                    <option value="">{t("orders.choose")}</option>
                    {d.versions.map(v => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select>
                  : <span className="text-sm text-muted-foreground">{t("conversion.noVersionShort")}</span>)}</TableCell>
                <TableCell>{open && <Input className="w-28" inputMode="decimal" value={quantityOf(d)}
                  aria-label={t("conversion.quantityFor", { item: d.item_code })} onChange={e => edit(d.id, { quantity: e.target.value })} />}</TableCell>
                <TableCell>{open && <Button size="sm" disabled={pending !== null || bulk.isPending || !versionOf(d) || !quantityOf(d).trim()}
                  onClick={() => convertOne(d)}>{t("conversion.convert")}</Button>}</TableCell>
              </>}
            </TableRow>;
          })}</TableBody>
        </Table></div>}
    </CardContent>
  </Card>;
}
