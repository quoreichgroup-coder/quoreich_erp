import { useState } from "react";
import i18next from "i18next";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";
import { productionOrderWrite } from "@/api/production-order-write";
import { ProductionWip } from "./ProductionWip";

type Num = number | string;
export type OrderStatus = "created" | "released" | "completed" | "closed" | "cancelled";
const STATUSES: OrderStatus[] = ["created", "released", "completed", "closed", "cancelled"];

interface OrderComponent { id: string; position: number; item_code: string; item_name: string; unit_name: string; planned_quantity: Num;
  issued_quantity: Num; returned_quantity: Num; available: Num; backflush: boolean }
interface OrderOperation { id: string; position: number; name: string; work_center_code: string; planned_minutes: Num; confirmed_minutes: Num;
  hourly_rate: Num | null; yield_quantity: Num; scrap_quantity: Num; final: boolean }
interface OrderConfirmation { id: string; operation_id: string; confirmation_date: string; yield_quantity: Num; scrap_quantity: Num; minutes: Num;
  activity_value: Num; final: boolean; reversed: boolean; reversal_of: string | null; reason: string | null; actor_name: string | null }
interface OrderMovement { id: string; kind: "issue" | "return" | "receipt"; item_code: string; quantity: Num; unit_cost: Num; value: Num; movement_date: string }
export interface ProductionOrder {
  tenant_id: string; id: string; number: string; status: OrderStatus; row_version: number; item_code: string; item_name: string; unit_name: string;
  site_name: string; quantity: Num; start_date: string; due_date: string | null; issue_warehouse_name: string; receipt_warehouse_name: string;
  version_code: string; planned_cost: Num | null; planned_unit_cost: Num | null; issued_value: Num; returned_value: Num; activity_value: Num;
  received_quantity: Num; received_value: Num; actual_cost: Num | null; variance: Num | null; variance_to_stock: Num | null;
  missing_costs?: { item_code: string; item_name: string; kind: "planned" | "issued" }[];
  components?: OrderComponent[]; operations?: OrderOperation[]; confirmations?: OrderConfirmation[]; movements?: OrderMovement[];
}
interface OrderContext {
  tenant_id: string; can_order: boolean; can_execute: boolean; can_close: boolean;
  versions: { id: string; code: string; name: string; item_code: string; item_name: string; site_name: string; unit_name: string }[];
  warehouses: { id: string; code: string; name: string }[];
}

const today = () => new Date().toISOString().slice(0, 10);
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

/** Ordres de fabrication (V381, audit 49) : chaque action appelle production_order, qui contrôle droits, états et stock. */
export function ProductionOrders({ tenant }: { tenant: string }) {
  const { t } = useTranslation("production");
  const [status, setStatus] = useState<OrderStatus | "">("");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const scope = [...productionKeys.scope(tenant), "orders"];
  const context = useQuery({ queryKey: [...scope, "context"], queryFn: () => rpc<OrderContext>(tenant, "context"), retry: false });
  const list = useQuery({ queryKey: [...scope, "list", status],
    queryFn: () => rpc<{ rows: ProductionOrder[] }>(tenant, "list", status ? { status } : {}), retry: false });
  if (context.isError) return <p role="alert">{context.error.message}</p>;
  if (!context.data) return <p role="status">{t("orders.loading")}</p>;
  const c = context.data;
  return <div className="min-w-0 space-y-4">
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3 space-y-0">
        <CardTitle>{t("orders.title")}</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">{t("orders.filterStatus")}
            <select className={selectClass} value={status} onChange={e => setStatus(e.target.value as OrderStatus | "")}>
              <option value="">{t("orders.all")}</option>
              {STATUSES.map(s => <option key={s} value={s}>{t(`orders.status.${s}`)}</option>)}
            </select></label>
          {c.can_order && <Button onClick={() => setCreating(true)}>{t("orders.newOrder")}</Button>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {creating && <CreateOrder tenant={tenant} context={c} onDone={id => { setCreating(false); if (id) setSelected(id); }} />}
        {list.isError ? <p role="alert">{list.error.message}</p> : !list.data ? <p role="status">{t("orders.loading")}</p>
          : list.data.rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("orders.empty")}</p>
          : <div className="overflow-x-auto"><Table aria-label={t("orders.title")}>
            <TableHeader><TableRow>
              <TableHead>{t("orders.number")}</TableHead><TableHead>{t("orders.item")}</TableHead>
              <TableHead className="text-right">{t("orders.quantity")}</TableHead><TableHead>{t("orders.startDate")}</TableHead>
              <TableHead>{t("orders.statusLabel")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>{list.data.rows.map(o => <TableRow key={o.id} data-state={o.id === selected ? "selected" : undefined}>
              <TableCell><Button variant="link" className="h-auto p-0" onClick={() => setSelected(o.id)}>{o.number}</Button></TableCell>
              <TableCell>{o.item_code} · {o.item_name}</TableCell>
              <TableCell className="text-right">{fmt(o.quantity)} {o.unit_name}</TableCell>
              <TableCell>{o.start_date}</TableCell>
              <TableCell><Badge variant="outline">{t(`orders.status.${o.status}`)}</Badge></TableCell>
            </TableRow>)}</TableBody>
          </Table></div>}
      </CardContent>
    </Card>
    {selected && <OrderDetail key={selected} tenant={tenant} id={selected} context={c} />}
    <ProductionWip tenant={tenant} canPost={c.can_close} />
  </div>;
}

function fmt(value: Num | null | undefined, digits = 4) {
  if (value === null || value === undefined || value === "") return "—";
  return new Intl.NumberFormat(i18next.language, { maximumFractionDigits: digits }).format(Number(value));
}

function useRun(tenant: string) {
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(action: string, data: Record<string, unknown>) {
    setPending(true); setError("");
    try {
      const result = await productionOrderWrite<ProductionOrder>(tenant, action, data);
      await client.invalidateQueries({ queryKey: [...productionKeys.scope(tenant), "orders"] });
      return result;
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); return null; }
    finally { setPending(false); }
  }
  return { run, pending, error };
}

function CreateOrder({ tenant, context, onDone }: { tenant: string; context: OrderContext; onDone: (id?: string) => void }) {
  const { t } = useTranslation("production");
  const { run, pending, error } = useRun(tenant);
  const [form, setForm] = useState({ version_id: "", quantity: "", start_date: today(), due_date: "",
    issue_warehouse_id: context.warehouses[0]?.id ?? "", receipt_warehouse_id: context.warehouses[0]?.id ?? "" });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));
  async function submit() {
    const { due_date, ...rest } = form;
    const result = await run("create", { ...rest, ...(due_date ? { due_date } : {}) });
    if (result) onDone(result.id);
  }
  return <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-3">
    <label className="grid gap-1 text-sm sm:col-span-2 lg:col-span-3">{t("orders.version")}
      <select id="production-order-version" className={selectClass} value={form.version_id} onChange={set("version_id")}>
        <option value="">{t("orders.choose")}</option>
        {context.versions.map(v => <option key={v.id} value={v.id}>{v.code} · {v.item_code} {v.item_name} · {v.site_name}</option>)}
      </select></label>
    <label className="grid gap-1 text-sm">{t("orders.quantity")}<Input id="production-order-quantity" inputMode="decimal" value={form.quantity} onChange={set("quantity")} /></label>
    <label className="grid gap-1 text-sm">{t("orders.startDate")}<Input type="date" value={form.start_date} onChange={set("start_date")} /></label>
    <label className="grid gap-1 text-sm">{t("orders.dueDate")}<Input type="date" value={form.due_date} onChange={set("due_date")} /></label>
    {(["issue_warehouse_id", "receipt_warehouse_id"] as const).map(key => <label key={key} className="grid gap-1 text-sm">
      {t(key === "issue_warehouse_id" ? "orders.issueWarehouse" : "orders.receiptWarehouse")}
      <select className={selectClass} value={form[key]} onChange={set(key)}>
        <option value="">{t("orders.choose")}</option>
        {context.warehouses.map(w => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
      </select></label>)}
    {error && <p role="alert" className="text-sm text-destructive sm:col-span-2 lg:col-span-3">{error}</p>}
    <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3">
      <Button disabled={pending || !form.version_id || !form.quantity} onClick={submit}>{t("orders.create")}</Button>
      <Button variant="outline" onClick={() => onDone()}>{t("orders.cancelForm")}</Button>
    </div>
  </div>;
}

interface BatchChoice { batch_id: string; batch_number: string; expiry_date?: string | null; quantity: Num }
interface ComponentBatches { component_id: string; tracking: "none" | "batch" | "serial"; available: BatchChoice[]; issued: BatchChoice[] }
interface BatchOptions { product_tracking: "none" | "batch" | "serial"; components: ComponentBatches[] }

/** Lot d'une ligne : vide = FEFO à la sortie, lots sortis pour l'ordre au retour ; sinon le lot nommé (V385). */
function BatchSelect({ option, label, auto, value, onChange }: { option: ComponentBatches; label: string; auto: string; value: string;
  onChange: (value: string) => void }) {
  const { t } = useTranslation("production");
  const issuedOnly = option.issued.filter(i => !option.available.some(a => a.batch_id === i.batch_id));
  return <select aria-label={label} className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={value}
    onChange={e => onChange(e.target.value)}>
    <option value="">{auto}</option>
    {option.available.map(b => <option key={b.batch_id} value={b.batch_id}>{t("orders.batchStock", { batch: b.batch_number, quantity: fmt(b.quantity) })}</option>)}
    {issuedOnly.map(b => <option key={b.batch_id} value={b.batch_id}>{t("orders.batchIssued", { batch: b.batch_number, quantity: fmt(b.quantity) })}</option>)}
  </select>;
}

function OrderDetail({ tenant, id, context }: { tenant: string; id: string; context: OrderContext }) {
  const { t } = useTranslation("production");
  const query = useQuery({ queryKey: [...productionKeys.scope(tenant), "orders", "read", id],
    queryFn: () => rpc<ProductionOrder>(tenant, "read", { id }), retry: false });
  const { run, pending, error } = useRun(tenant);
  const [moves, setMoves] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState({ operation_id: "", yield_quantity: "", scrap_quantity: "", minutes: "", final: false });
  const [receiveQty, setReceiveQty] = useState("");
  const [receiveBatch, setReceiveBatch] = useState("");
  const [batchOf, setBatchOf] = useState<Record<string, string>>({});
  const [day, setDay] = useState(today());
  const [reason, setReason] = useState("");
  const options = useQuery({ queryKey: [...productionKeys.scope(tenant), "orders", "batch-options", id],
    queryFn: () => rpc<BatchOptions>(tenant, "batch_options", { id }), enabled: query.data?.status === "released" && context.can_execute, retry: false });
  if (query.isError) return <p role="alert">{query.error.message}</p>;
  if (!query.data) return <p role="status">{t("orders.loading")}</p>;
  const o = query.data;
  const optionOf = (componentId: string) => options.data?.components.find(c => c.component_id === componentId);
  const released = o.status === "released";
  const exec = context.can_execute && released;
  const lines = Object.entries(moves).filter(([, q]) => q.trim() !== "").map(([component_id, quantity]) => ({ component_id, quantity: quantity.trim(), ...(batchOf[component_id] ? { batch_id: batchOf[component_id] } : {}) }));
  async function act(action: string, data: Record<string, unknown> = {}) {
    const result = await run(action, { id: o.id, ...data });
    if (!result) return;
    // Seuls les champs consommés par l'action sont vidés : la relecture qui suit peut finir après qu'on a déjà
    // saisi la quantité de l'étape suivante (nuage, temps réel), et elle ne doit pas l'effacer.
    if (action === "issue" || action === "return") { setMoves({}); setBatchOf({}); }
    if (action === "receive") { setReceiveQty(""); setReceiveBatch(""); }
    if (action === "confirm") setConfirm(f => ({ ...f, yield_quantity: "", scrap_quantity: "", minutes: "", final: false }));
    if ("reason" in data) setReason("");
  }
  const uncosted = (kind: "planned" | "issued") => (o.missing_costs ?? []).filter(m => m.kind === kind).map(m => `${m.item_code} · ${m.item_name}`).join(", ");
  const summary: [string, Num | null][] = [["plannedCost", o.planned_cost], ["plannedUnitCost", o.planned_unit_cost], ["issued", o.issued_value],
    ["returned", o.returned_value], ["activity", o.activity_value], ["received", o.received_value], ["actualCost", o.actual_cost], ["variance", o.variance]];
  return <Card>
    <CardHeader className="space-y-1">
      <CardTitle className="flex flex-wrap items-center gap-2">{o.number}<Badge variant="outline">{t(`orders.status.${o.status}`)}</Badge></CardTitle>
      <p className="text-sm text-muted-foreground">{o.item_code} · {o.item_name} · {fmt(o.quantity)} {o.unit_name} · {o.site_name} · {t("orders.version")} {o.version_code}</p>
      <p className="text-sm text-muted-foreground">{t("orders.issueWarehouse")} {o.issue_warehouse_name} · {t("orders.receiptWarehouse")} {o.receipt_warehouse_name} · {t("orders.received")} {fmt(o.received_quantity)} {o.unit_name}</p>
    </CardHeader>
    <CardContent className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{summary.map(([key, value]) =>
        <div key={key}><dt className="text-muted-foreground">{t(`orders.${key}`)}</dt><dd className="font-medium">{fmt(value, 2)}</dd></div>)}</dl>
      {!!o.missing_costs?.length && <div role="status" className="space-y-1 break-words rounded-md border border-warning bg-warning/10 p-3 text-sm">
        {uncosted("planned") && <p>{t(o.status === "created" ? "orders.missingCostCreated" : "orders.missingCostReleased", { items: uncosted("planned") })}</p>}
        {uncosted("issued") && <p>{t("orders.missingCostIssued", { items: uncosted("issued") })}</p>}
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">{t("orders.date")}<Input type="date" value={day} onChange={e => setDay(e.target.value)} /></label>
        <label className="grid min-w-48 flex-1 gap-1 text-sm">{t("orders.reason")}<Input value={reason} onChange={e => setReason(e.target.value)} /></label>
        {context.can_order && o.status === "created" && <Button disabled={pending} onClick={() => act("release", { row_version: o.row_version })}>{t("orders.release")}</Button>}
        {context.can_order && (o.status === "created" || released) && <Button variant="outline" disabled={pending || !reason.trim()}
          onClick={() => act("cancel", { row_version: o.row_version, reason: reason.trim() })}>{t("orders.cancel")}</Button>}
        {context.can_close && released && <Button variant="outline" disabled={pending} onClick={() => act("complete", { row_version: o.row_version })}>{t("orders.complete")}</Button>}
        {context.can_close && o.status === "completed" && <Button disabled={pending} onClick={() => act("close", { row_version: o.row_version, date: day })}>{t("orders.close")}</Button>}
      </div>

      <section className="space-y-2" aria-labelledby={`components-${o.id}`}>
        <h3 id={`components-${o.id}`} className="font-semibold">{t("orders.components")}</h3>
        <div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>{t("orders.item")}</TableHead><TableHead className="text-right">{t("orders.planned")}</TableHead>
            <TableHead className="text-right">{t("orders.issuedQty")}</TableHead><TableHead className="text-right">{t("orders.returnedQty")}</TableHead>
            <TableHead className="text-right">{t("orders.available")}</TableHead>{exec && <TableHead>{t("orders.toMove")}</TableHead>}</TableRow></TableHeader>
          <TableBody>{(o.components ?? []).map(comp => <TableRow key={comp.id}>
            <TableCell>{comp.item_code} · {comp.item_name}{comp.backflush && <Badge variant="secondary" className="ml-2">{t("orders.backflush")}</Badge>}</TableCell>
            <TableCell className="text-right">{fmt(comp.planned_quantity)} {comp.unit_name}</TableCell>
            <TableCell className="text-right">{fmt(comp.issued_quantity)}</TableCell><TableCell className="text-right">{fmt(comp.returned_quantity)}</TableCell>
            <TableCell className="text-right">{fmt(comp.available)}</TableCell>
            {exec && <TableCell><div className="flex flex-wrap gap-2"><Input aria-label={t("orders.toMoveFor", { item: comp.item_code })} inputMode="decimal" className="w-28"
              value={moves[comp.id] ?? ""} onChange={e => setMoves(m => ({ ...m, [comp.id]: e.target.value }))} />
              {optionOf(comp.id)?.tracking === "batch" && <BatchSelect option={optionOf(comp.id)!} label={t("orders.batchFor", { item: comp.item_code })}
                auto={t("orders.batchAuto")} value={batchOf[comp.id] ?? ""} onChange={v => setBatchOf(b => ({ ...b, [comp.id]: v }))} />}</div></TableCell>}
          </TableRow>)}</TableBody>
        </Table></div>
        {exec && <div className="flex flex-wrap gap-2">
          <Button disabled={pending || !lines.length} onClick={() => act("issue", { date: day, lines })}>{t("orders.issue")}</Button>
          <Button variant="outline" disabled={pending || !lines.length} onClick={() => act("return", { date: day, lines })}>{t("orders.return")}</Button>
        </div>}
      </section>

      <section className="space-y-2" aria-labelledby={`operations-${o.id}`}>
        <h3 id={`operations-${o.id}`} className="font-semibold">{t("orders.operations")}</h3>
        <div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>{t("orders.operation")}</TableHead><TableHead>{t("orders.workCenter")}</TableHead>
            <TableHead className="text-right">{t("orders.plannedMinutes")}</TableHead><TableHead className="text-right">{t("orders.confirmedMinutes")}</TableHead>
            <TableHead className="text-right">{t("orders.yield")}</TableHead><TableHead className="text-right">{t("orders.scrap")}</TableHead></TableRow></TableHeader>
          <TableBody>{(o.operations ?? []).map(op => <TableRow key={op.id}>
            <TableCell>{op.position} · {op.name}{op.final && <Badge variant="secondary" className="ml-2">{t("orders.final")}</Badge>}</TableCell>
            <TableCell>{op.work_center_code}</TableCell><TableCell className="text-right">{fmt(op.planned_minutes)}</TableCell>
            <TableCell className="text-right">{fmt(op.confirmed_minutes)}</TableCell><TableCell className="text-right">{fmt(op.yield_quantity)}</TableCell>
            <TableCell className="text-right">{fmt(op.scrap_quantity)}</TableCell>
          </TableRow>)}</TableBody>
        </Table></div>
        {exec && <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
          <label className="grid gap-1 text-sm lg:col-span-2">{t("orders.operation")}
            <select id="production-confirm-operation" className={selectClass} value={confirm.operation_id} onChange={e => setConfirm(f => ({ ...f, operation_id: e.target.value }))}>
              <option value="">{t("orders.choose")}</option>
              {(o.operations ?? []).map(op => <option key={op.id} value={op.id}>{op.position} · {op.name}</option>)}
            </select></label>
          {(["yield_quantity", "scrap_quantity", "minutes"] as const).map(key => <label key={key} className="grid gap-1 text-sm">
            {t(key === "yield_quantity" ? "orders.yield" : key === "scrap_quantity" ? "orders.scrap" : "orders.minutes")}
            <Input inputMode="decimal" value={confirm[key]} onChange={e => setConfirm(f => ({ ...f, [key]: e.target.value }))} /></label>)}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirm.final}
            onChange={e => setConfirm(f => ({ ...f, final: e.target.checked }))} />{t("orders.final")}</label>
          <Button className="lg:col-span-6 lg:w-fit" disabled={pending || !confirm.operation_id} onClick={() => act("confirm", {
            operation_id: confirm.operation_id, date: day, final: confirm.final,
            ...(confirm.yield_quantity.trim() ? { yield_quantity: confirm.yield_quantity.trim() } : {}),
            ...(confirm.scrap_quantity.trim() ? { scrap_quantity: confirm.scrap_quantity.trim() } : {}),
            ...(confirm.minutes.trim() ? { minutes: confirm.minutes.trim() } : {}) })}>{t("orders.confirm")}</Button>
        </div>}
      </section>

      {exec && <section className="flex flex-wrap items-end gap-2" aria-label={t("orders.receive")}>
        <label className="grid gap-1 text-sm">{t("orders.receiveQuantity")}<Input id="production-receive-quantity" inputMode="decimal" className="w-32"
          value={receiveQty} onChange={e => setReceiveQty(e.target.value)} /></label>
        {options.data?.product_tracking === "batch" && <label className="grid gap-1 text-sm">{t("orders.batchNumber")}<Input id="production-receive-batch"
          className="w-44" maxLength={40} value={receiveBatch} placeholder={t("orders.batchNumberAuto")} onChange={e => setReceiveBatch(e.target.value)} /></label>}
        <Button disabled={pending || !receiveQty.trim()} onClick={() => act("receive", { date: day, quantity: receiveQty.trim(),
          ...(receiveBatch.trim() ? { batch_number: receiveBatch.trim() } : {}) })}>{t("orders.receive")}</Button>
      </section>}

      {!!o.confirmations?.length && <section className="space-y-2" aria-labelledby={`confirmations-${o.id}`}>
        <h3 id={`confirmations-${o.id}`} className="font-semibold">{t("orders.confirmations")}</h3>
        <div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>{t("orders.date")}</TableHead><TableHead className="text-right">{t("orders.yield")}</TableHead>
            <TableHead className="text-right">{t("orders.scrap")}</TableHead><TableHead className="text-right">{t("orders.minutes")}</TableHead>
            <TableHead className="text-right">{t("orders.activity")}</TableHead><TableHead>{t("orders.by")}</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{o.confirmations.map(cf => <TableRow key={cf.id}>
            <TableCell>{cf.confirmation_date}{cf.reversal_of && <Badge variant="outline" className="ml-2">{t("orders.reversal")}</Badge>}</TableCell>
            <TableCell className="text-right">{fmt(cf.yield_quantity)}</TableCell><TableCell className="text-right">{fmt(cf.scrap_quantity)}</TableCell>
            <TableCell className="text-right">{fmt(cf.minutes)}</TableCell><TableCell className="text-right">{fmt(cf.activity_value, 2)}</TableCell>
            <TableCell>{cf.actor_name ?? "—"}{cf.reason ? ` · ${cf.reason}` : ""}</TableCell>
            <TableCell>{exec && !cf.reversed && !cf.reversal_of && <Button size="sm" variant="outline" disabled={pending || !reason.trim()}
              onClick={() => act("reverse_confirmation", { confirmation_id: cf.id, date: day, reason: reason.trim() })}>{t("orders.reverse")}</Button>}</TableCell>
          </TableRow>)}</TableBody>
        </Table></div>
        {exec && <p className="text-xs text-muted-foreground">{t("orders.reverseHint")}</p>}
      </section>}

      {!!o.movements?.length && <section className="space-y-2" aria-labelledby={`movements-${o.id}`}>
        <h3 id={`movements-${o.id}`} className="font-semibold">{t("orders.movements")}</h3>
        <div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>{t("orders.date")}</TableHead><TableHead>{t("orders.kindLabel")}</TableHead><TableHead>{t("orders.item")}</TableHead>
            <TableHead className="text-right">{t("orders.quantity")}</TableHead><TableHead className="text-right">{t("orders.unitCost")}</TableHead>
            <TableHead className="text-right">{t("orders.value")}</TableHead></TableRow></TableHeader>
          <TableBody>{o.movements.map(m => <TableRow key={m.id}>
            <TableCell>{m.movement_date}</TableCell><TableCell>{t(`orders.kind.${m.kind}`)}</TableCell><TableCell>{m.item_code}</TableCell>
            <TableCell className="text-right">{fmt(m.quantity)}</TableCell><TableCell className="text-right">{fmt(m.unit_cost)}</TableCell>
            <TableCell className="text-right">{fmt(m.value, 2)}</TableCell>
          </TableRow>)}</TableBody>
        </Table></div>
      </section>}
    </CardContent>
  </Card>;
}
