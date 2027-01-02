import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { SidePanel } from "@/components/maintenance/MaintenanceForms";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { localIsoDate as today } from "@/lib/locale-format";
import {
  componentNeeds, lastOperation, minutesBetween, netIssued, num, operationRemaining, proposal, quantity, remaining, stockQuantity, toReceive, typed,
  type Num, type OrderContext, type ProductionOrder,
} from "@/lib/production-orders";


const selectClass = "h-11 w-full rounded-md border border-input bg-background px-3 text-sm md:h-10";
const fieldClass = "max-md:h-11";

export interface OrderFormProps { tenant: string; order: ProductionOrder; busy: boolean; onClose: () => void; onSubmit: (action: string, data: Record<string, unknown>) => void }

function Check({ checked, onChange, disabled, help, children }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; help?: string; children: ReactNode }) {
  return <label className="flex min-h-11 items-start gap-3 py-2 text-sm md:min-h-0"><input type="checkbox" className="mt-0.5 size-5 shrink-0 md:size-4" checked={checked} disabled={disabled}
    onChange={e => onChange(e.target.checked)} /><span>{children}{help && <span className="block text-xs text-muted-foreground">{help}</span>}</span></label>;
}

function DateField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation("production");
  return <label className="grid gap-1 text-sm">{t("orders.date")}<Input type="date" className={fieldClass} value={value} onChange={e => onChange(e.target.value)} /></label>;
}

interface Times { started_at: string; ended_at: string }
const NO_TIMES: Times = { started_at: "", ended_at: "" };
const complete = (x: Times) => minutesBetween(x.started_at, x.ended_at) !== null;
/** Rien, ou début et fin. Le réglage de la société peut les exiger. */
const acceptable = (x: Times, required: boolean) => complete(x) || (!required && !x.started_at && !x.ended_at);

/** Début et fin du travail, à l'heure du site. Jamais proposées : une heure inventée fausserait les Arrêts. */
function TimesFields({ value, onChange, label }: { value: Times; onChange: (value: Times) => void; label: string }) {
  const { t } = useTranslation("production");
  const wrong = Boolean(value.started_at && value.ended_at) && !complete(value);
  return <div role="group" aria-label={label} className="grid gap-3 sm:grid-cols-2">
    {(["started_at", "ended_at"] as const).map(key => <label key={key} className="grid min-w-0 gap-1 text-sm">{t(`orders.${key}`)}
      <Input type="datetime-local" className={`${fieldClass} min-w-0`} value={value[key]} aria-invalid={wrong || undefined} onChange={e => onChange({ ...value, [key]: e.target.value })} /></label>)}
    {wrong && <p role="alert" className="text-sm text-destructive sm:col-span-2">{t("orders.timesOrder")}</p>}
  </div>;
}

/** Création, ou modification d'un ordre créé (V555) : la version ne change pas, elle définit l'ordre. */
export function OrderForm({ context, order, busy, onClose, onSubmit }: {
  context: OrderContext; order?: ProductionOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation("production");
  const [form, setForm] = useState({ version_id: context.versions.length === 1 ? context.versions[0].id : "", quantity: order ? proposal(num(order.quantity)) : "",
    start_date: order?.start_date ?? today(), due_date: order?.due_date ?? "",
    issue_warehouse_id: order?.issue_warehouse_id ?? context.warehouses[0]?.id ?? "", receipt_warehouse_id: order?.receipt_warehouse_id ?? context.warehouses[0]?.id ?? "" });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));
  const ready = (order || form.version_id) && form.quantity.trim() && form.start_date && form.issue_warehouse_id && form.receipt_warehouse_id;
  const submit = () => {
    const { version_id, due_date, ...rest } = form;
    onSubmit({ ...rest, quantity: typed(form.quantity), ...(order ? {} : { version_id }), ...(due_date ? { due_date } : {}) });
  };
  return <SidePanel busy={busy} onClose={onClose} title={order ? t("orders.editTitle", { number: order.number }) : t("orders.newOrder")}
    footer={<Button disabled={busy || !ready} onClick={submit}>{t(order ? "orders.save" : "orders.create")}</Button>}>
    {order ? <p className="text-sm text-muted-foreground">{order.item_code} · {order.item_name} · {t("orders.version")} {order.version_code}. {t("orders.editHelp")}</p>
      : <label className="grid gap-1 text-sm">{t("orders.version")}
        <select id="production-order-version" className={selectClass} value={form.version_id} onChange={set("version_id")}>
          <option value="">{t("orders.choose")}</option>
          {context.versions.map(v => <option key={v.id} value={v.id}>{v.code} · {v.item_code} {v.item_name} · {v.site_name}</option>)}
        </select></label>}
    <label className="grid gap-1 text-sm">{t("orders.quantity")}<Input id="production-order-quantity" className={fieldClass} inputMode="decimal" value={form.quantity} onChange={set("quantity")} /></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">{t("orders.startDate")}<Input type="date" className={fieldClass} value={form.start_date} max={form.due_date || undefined} onChange={set("start_date")} /></label>
      <label className="grid gap-1 text-sm">{t("orders.dueDate")}<Input type="date" className={fieldClass} value={form.due_date} min={form.start_date || undefined} onChange={set("due_date")} /></label>
      {(["issue_warehouse_id", "receipt_warehouse_id"] as const).map(key => <label key={key} className="grid gap-1 text-sm">
        {t(key === "issue_warehouse_id" ? "orders.issueWarehouse" : "orders.receiptWarehouse")}
        <select className={selectClass} value={form[key]} onChange={set(key)}>
          <option value="">{t("orders.choose")}</option>
          {context.warehouses.map(w => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
        </select></label>)}
    </div>
  </SidePanel>;
}

/** « Déclarer la production » (SAP CO15) : toutes les opérations, les composants et l'entrée en un seul envoi. Tout est proposé. */
export function ProduceForm({ order: o, timesRequired, busy, onClose, onSubmit }: OrderFormProps & { timesRequired: boolean }) {
  const { t } = useTranslation("production");
  const last = lastOperation(o);
  const operations = o.operations ?? [];
  const [form, setForm] = useState({ day: today(), good: proposal(num(o.quantity) - num(last?.yield_quantity) - num(last?.scrap_quantity)), scrap: "0" });
  const [minutes, setMinutes] = useState<Record<string, string>>(() => Object.fromEntries(operations.map(op => [op.id, proposal(num(op.planned_minutes) - num(op.confirmed_minutes))])));
  const [withTimes, setWithTimes] = useState(timesRequired);
  const [times, setTimes] = useState<Record<string, Times>>({});
  const open = operations.filter(op => !op.final);
  const timesReady = !withTimes || open.every(op => acceptable(times[op.id] ?? NO_TIMES, timesRequired));
  const [issue, setIssue] = useState(true);
  const [receive, setReceive] = useState(true);
  const good = num(typed(form.good)), scrap = num(typed(form.scrap));
  const needs = componentNeeds(o, good + scrap, issue);
  const short = needs.filter(n => n.short);
  return <SidePanel busy={busy} onClose={onClose} title={t("orders.produceTitle", { number: o.number })} testId="production-produce"
    footer={<Button disabled={busy || good + scrap <= 0 || short.length > 0 || !timesReady} onClick={() => onSubmit("finish", { row_version: o.row_version, date: form.day,
      yield_quantity: typed(form.good) || "0", scrap_quantity: typed(form.scrap) || "0", issue_remaining: issue, receive,
      ...(withTimes ? { times: Object.fromEntries(Object.entries(times).filter(([, x]) => complete(x))) } : {}),
      minutes: Object.fromEntries(Object.entries(minutes).filter(([, v]) => v.trim()).map(([id, v]) => [id, typed(v)])) })}>{t("orders.produceSubmit")}</Button>}>
    <p className="text-sm text-muted-foreground">{t("orders.produceHelp")}</p>
    <DateField value={form.day} onChange={day => setForm(f => ({ ...f, day }))} />
    <div className="grid grid-cols-2 gap-3">
      <label className="grid gap-1 text-sm">{t("orders.yield")}<Input id="production-produce-good" className={fieldClass} inputMode="decimal" value={form.good} onChange={e => setForm(f => ({ ...f, good: e.target.value }))} /></label>
      <label className="grid gap-1 text-sm">{t("orders.scrap")}<Input id="production-produce-scrap" className={fieldClass} inputMode="decimal" value={form.scrap} onChange={e => setForm(f => ({ ...f, scrap: e.target.value }))} /></label>
    </div>
    <fieldset className="space-y-2"><legend className="text-sm font-medium">{t("orders.minutesByOperation")}</legend>
      {open.map(op => <div key={op.id} className="space-y-2"><label className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3 text-sm">
        <span className="break-words">{op.position} · {op.name} <span className="text-muted-foreground">{op.work_center_code}</span></span>
        <Input className={fieldClass} inputMode="decimal" value={minutes[op.id] ?? ""} onChange={e => setMinutes(m => ({ ...m, [op.id]: e.target.value }))} /></label>
        {withTimes && <TimesFields label={t("orders.hoursOf", { operation: `${op.position} · ${op.name}` })} value={times[op.id] ?? NO_TIMES} onChange={x => {
          setTimes(all => ({ ...all, [op.id]: x }));
          const spent = minutesBetween(x.started_at, x.ended_at);
          if (spent !== null) setMinutes(m => ({ ...m, [op.id]: proposal(spent) }));
        }} />}</div>)}
      <Check checked={withTimes} disabled={timesRequired} onChange={setWithTimes} help={t(timesRequired ? "orders.timesRequired" : "orders.timesHelp")}>{t("orders.withTimes")}</Check>
    </fieldset>
    <Check checked={issue} onChange={setIssue}>{t("orders.issueRemaining")}</Check>
    <Check checked={receive} onChange={setReceive} help={t("orders.receiveHelp")}>{t("orders.receiveNow", { warehouse: o.receipt_warehouse_name })}</Check>
    {needs.length > 0 && <section aria-label={t("orders.willIssue")} className="space-y-1 rounded-md border p-3 text-sm">
      <h3 className="font-medium">{t("orders.willIssue")}</h3>
      <ul className="space-y-1">{needs.map(({ component: c, need, short: lacking }) => <li key={c.id} className="flex flex-wrap justify-between gap-x-3">
        <span>{c.item_code} · {c.item_name}</span>
        <span className={lacking ? "font-medium text-destructive" : "text-muted-foreground"}>{t(lacking ? "orders.needShort" : "orders.need",
          { need: quantity(need), available: quantity(c.available), unit: c.unit_name })}</span></li>)}</ul>
    </section>}
    {short.length > 0 && <p role="alert" className="text-sm text-destructive">{t("orders.produceBlocked", { items: short.map(n => n.component.item_code).join(", ") })}</p>}
  </SidePanel>;
}

interface BatchChoice { batch_id: string; batch_number: string; expiry_date?: string | null; quantity: Num }
interface ComponentBatches { component_id: string; tracking: "none" | "batch" | "serial"; available: BatchChoice[]; issued: BatchChoice[] }
interface BatchOptions { product_tracking: "none" | "batch" | "serial"; components: ComponentBatches[] }
const useBatchOptions = (tenant: string, id: string) => useQuery({ queryKey: [...productionKeys.scope(tenant), "orders", "batch-options", id],
  queryFn: () => rpc<BatchOptions>(tenant, "batch_options", { id }), retry: false });

/** Sortie ou retour de composants. À la sortie, le reste à sortir est proposé. Lot vide : FEFO, ou lots déjà sortis au retour (V385). */
export function MoveForm({ tenant, order: o, action, busy, onClose, onSubmit }: OrderFormProps & { action: "issue" | "return" }) {
  const { t } = useTranslation("production");
  const options = useBatchOptions(tenant, o.id);
  const components = (o.components ?? []).filter(c => action === "issue" || netIssued(c) > 0);
  const [day, setDay] = useState(today());
  const [moves, setMoves] = useState<Record<string, string>>(() => Object.fromEntries(components.map(c =>
    [c.id, action === "issue" && !c.backflush && remaining(c) > 0 ? proposal(stockQuantity(remaining(c))) : ""])));
  const [batchOf, setBatchOf] = useState<Record<string, string>>({});
  const lines = Object.entries(moves).filter(([, q]) => num(typed(q)) !== 0)
    .map(([component_id, q]) => ({ component_id, quantity: typed(q), ...(batchOf[component_id] ? { batch_id: batchOf[component_id] } : {}) }));
  return <SidePanel busy={busy} onClose={onClose} title={t(action === "issue" ? "orders.issueTitle" : "orders.returnTitle", { number: o.number })}
    footer={<Button disabled={busy || !lines.length} onClick={() => onSubmit(action, { date: day, lines })}>{t(`orders.${action}`)}</Button>}>
    <DateField value={day} onChange={setDay} />
    <ul className="space-y-3">{components.map(c => {
      const option = options.data?.components.find(x => x.component_id === c.id);
      const issuedOnly = (option?.issued ?? []).filter(i => !option!.available.some(a => a.batch_id === i.batch_id));
      return <li key={c.id} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
        <span className="min-w-0 break-words text-sm">{c.item_code} · {c.item_name}
          <span className="block text-xs text-muted-foreground">{action === "issue"
            ? t("orders.need", { need: quantity(remaining(c)), available: quantity(c.available), unit: c.unit_name })
            : t("orders.returnable", { quantity: quantity(netIssued(c)), unit: c.unit_name })}</span></span>
        <Input aria-label={t("orders.toMoveFor", { item: c.item_code })} inputMode="decimal" className={fieldClass} value={moves[c.id] ?? ""}
          onChange={e => setMoves(m => ({ ...m, [c.id]: e.target.value }))} />
        {option?.tracking === "batch" && <select aria-label={t("orders.batchFor", { item: c.item_code })} className={`${selectClass} sm:col-span-2`} value={batchOf[c.id] ?? ""}
          onChange={e => setBatchOf(b => ({ ...b, [c.id]: e.target.value }))}>
          <option value="">{t("orders.batchAuto")}</option>
          {option.available.map(b => <option key={b.batch_id} value={b.batch_id}>{t("orders.batchStock", { batch: b.batch_number, quantity: quantity(b.quantity) })}</option>)}
          {issuedOnly.map(b => <option key={b.batch_id} value={b.batch_id}>{t("orders.batchIssued", { batch: b.batch_number, quantity: quantity(b.quantity) })}</option>)}
        </select>}
      </li>; })}</ul>
  </SidePanel>;
}

/** Confirmation d'une opération, avec ce qui reste à faire proposé. À la dernière, elle peut aussi sortir le reste et entrer le produit. */
export function ConfirmForm({ order: o, autoReceipt, timesRequired, busy, onClose, onSubmit }: OrderFormProps & { autoReceipt: boolean; timesRequired: boolean }) {
  const { t } = useTranslation("production");
  const operations = (o.operations ?? []).filter(op => !op.final);
  const lastId = lastOperation(o)?.id;
  const propose = (id: string) => {
    const op = operations.find(x => x.id === id);
    return { operation_id: id, good: op ? proposal(operationRemaining(o, op)) : "", scrap: "", minutes: op ? proposal(num(op.planned_minutes) - num(op.confirmed_minutes)) : "" };
  };
  const [day, setDay] = useState(today());
  const [form, setForm] = useState(() => propose(operations[0]?.id ?? ""));
  const [withTimes, setWithTimes] = useState(timesRequired);
  const [times, setTimes] = useState(NO_TIMES);
  // Finale dès que tout le reste est déclaré, sauf si l'opérateur en décide autrement.
  const [forced, setForced] = useState<boolean | null>(null);
  const [issue, setIssue] = useState(false);
  const [receive, setReceive] = useState<boolean | null>(null);
  const op = operations.find(x => x.id === form.operation_id);
  const made = num(typed(form.good)) + num(typed(form.scrap));
  const final = forced ?? (op !== undefined && made > 0 && made >= operationRemaining(o, op));
  const last = form.operation_id === lastId;
  // Une confirmation finale sans quantité ni temps n'a rien à situer.
  const mustTime = timesRequired && made + num(typed(form.minutes)) > 0;
  const receiving = receive ?? (autoReceipt && final);
  return <SidePanel busy={busy} onClose={onClose} title={t("orders.confirmTitle", { number: o.number })}
    footer={<Button disabled={busy || !op || (withTimes && !acceptable(times, mustTime))} onClick={() => onSubmit("confirm", { operation_id: form.operation_id, date: day, final,
      ...(form.good.trim() ? { yield_quantity: typed(form.good) } : {}), ...(form.scrap.trim() ? { scrap_quantity: typed(form.scrap) } : {}),
      ...(form.minutes.trim() ? { minutes: typed(form.minutes) } : {}), ...(withTimes && complete(times) ? times : {}), ...(last ? { issue_remaining: issue, receive: receiving } : {}) })}>{t("orders.confirm")}</Button>}>
    <label className="grid gap-1 text-sm">{t("orders.operation")}
      <select id="production-confirm-operation" className={selectClass} value={form.operation_id} onChange={e => { setForm(propose(e.target.value)); setForced(null); setTimes(NO_TIMES); }}>
        <option value="">{t("orders.choose")}</option>
        {operations.map(x => <option key={x.id} value={x.id}>{x.position} · {x.name}</option>)}
      </select></label>
    <DateField value={day} onChange={setDay} />
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{(["good", "scrap", "minutes"] as const).map(key => <label key={key} className="grid gap-1 text-sm">
      {t(key === "good" ? "orders.yield" : `orders.${key}`)}
      <Input inputMode="decimal" className={fieldClass} value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} /></label>)}</div>
    <Check checked={withTimes} disabled={timesRequired} onChange={setWithTimes} help={t(timesRequired ? "orders.timesRequired" : "orders.timesHelp")}>{t("orders.withTimes")}</Check>
    {withTimes && <TimesFields label={t("orders.hours")} value={times} onChange={x => {
      setTimes(x);
      const spent = minutesBetween(x.started_at, x.ended_at);
      if (spent !== null) setForm(f => ({ ...f, minutes: proposal(spent) }));
    }} />}
    <Check checked={final} onChange={setForced} help={t("orders.finalHelp")}>{t("orders.final")}</Check>
    {last && <>
      <Check checked={issue} onChange={setIssue}>{t("orders.issueRemaining")}</Check>
      <Check checked={receiving} onChange={setReceive}>{t("orders.receiveNow", { warehouse: o.receipt_warehouse_name })}</Check>
    </>}
  </SidePanel>;
}

export function ReceiveForm({ tenant, order: o, busy, onClose, onSubmit }: OrderFormProps) {
  const { t } = useTranslation("production");
  const options = useBatchOptions(tenant, o.id);
  const [day, setDay] = useState(today());
  const [qty, setQty] = useState(proposal(toReceive(o) || num(o.quantity) - num(o.received_quantity)));
  const [batch, setBatch] = useState("");
  return <SidePanel busy={busy} onClose={onClose} title={t("orders.receiveTitle", { number: o.number })}
    footer={<Button disabled={busy || num(typed(qty)) <= 0} onClick={() => onSubmit("receive", { date: day, quantity: typed(qty), ...(batch.trim() ? { batch_number: batch.trim() } : {}) })}>{t("orders.receive")}</Button>}>
    <p className="text-sm text-muted-foreground">{o.item_code} · {o.item_name} · {t("orders.receiptWarehouse")} {o.receipt_warehouse_name}</p>
    <DateField value={day} onChange={setDay} />
    <label className="grid gap-1 text-sm">{t("orders.receiveQuantity")}<Input id="production-receive-quantity" className={fieldClass} inputMode="decimal" value={qty} onChange={e => setQty(e.target.value)} /></label>
    {options.data?.product_tracking === "batch" && <label className="grid gap-1 text-sm">{t("orders.batchNumber")}<Input id="production-receive-batch" className={fieldClass} maxLength={40}
      value={batch} placeholder={t("orders.batchNumberAuto")} onChange={e => setBatch(e.target.value)} /></label>}
  </SidePanel>;
}

/** Décision courte : une date, un motif, ou les deux. La base refuse un motif vide. */
export function DecisionDialog({ title, help, date = false, reason = false, confirm, busy, onClose, onSubmit }: {
  title: string; help?: string; date?: boolean; reason?: boolean; confirm: string; busy: boolean; onClose: () => void;
  onSubmit: (data: { date?: string; reason?: string }) => void;
}) {
  const { t } = useTranslation("production");
  const [day, setDay] = useState(today());
  const [text, setText] = useState("");
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent aria-describedby={undefined}>
      <DialogHeader><DialogTitle className="break-words">{title}</DialogTitle></DialogHeader>
      {help && <p className="text-sm text-muted-foreground">{help}</p>}
      {date && <DateField value={day} onChange={setDay} />}
      {reason && <label className="grid gap-1 text-sm">{t("reason")}<Textarea id="production-order-reason" maxLength={500} value={text} onChange={e => setText(e.target.value)} /></label>}
      <DialogError />
      <DialogFooter><GuardedCancel>{t("orders.back")}</GuardedCancel>
        <Button disabled={busy || (reason && !text.trim()) || (date && !day)} onClick={() => onSubmit({ ...(date ? { date: day } : {}), ...(reason ? { reason: text.trim() } : {}) })}>{confirm}</Button></DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
