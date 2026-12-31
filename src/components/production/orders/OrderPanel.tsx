import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { StatusBadge } from "@/components/StatusBadge";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { LinesTable } from "@/components/maintenance/common/lines";
import { PartTabs } from "@/components/maintenance/orders/LineTabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAttachments } from "@/hooks/use-attachments";
import { formatDate, formatDateTime, localIsoDate } from "@/lib/locale-format";
import { cn } from "@/lib/utils";
import {
  num, orderCommands, productionOrderDocument, quantity, toReceive,
  type Num, type OrderCommand, type OrderContext, type OrderStatus, type ProductionOrder, workHours,
} from "@/lib/production-orders";
import { ConfirmForm, DecisionDialog, MoveForm, OrderForm, ProduceForm, ReceiveForm } from "./OrderForms";
import { OrderEntries } from "./OrderEntries";
import { useOrderRun } from "./use-order-run";

const TONE = { created: "neutral", released: "info", completed: "success", closed: "neutral", cancelled: "neutral" } as const;
export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { t } = useTranslation("production");
  return <StatusBadge status={TONE[status]} label={t(`orders.status.${status}`)} className="dark:text-foreground" />;
}

type Reversal = { action: "reverse_confirmation"; confirmation_id: string } | { action: "reverse_receipt"; movement_id: string };
/** Onglet qui montre le résultat de l'action. */
const AFTER: Record<string, string> = { issue: "components", return: "components", confirm: "operations", finish: "operations", receive: "movements",
  reverse_confirmation: "operations", reverse_receipt: "movements" };

/** Fiche d'un ordre : à côté de la liste au bureau, à sa place en dessous de 1280 px. Une action principale, l'étape suivante. */
export function OrderPanel({ tenant, id, context, onClose }: { tenant: string; id: string; context: OrderContext; onClose: () => void }) {
  const { t } = useTranslation("production");
  useTranslation("maintenance"); // libellés des briques communes (onglets, fenêtres gardées)
  const query = useQuery({ queryKey: [...productionKeys.scope(tenant), "orders", "read", id],
    queryFn: () => rpc<ProductionOrder>(tenant, "read", { id }), retry: false });
  const { run, pending, error } = useOrderRun(tenant);
  const attachments = useAttachments("production_order", id);
  const [dialog, setDialog] = useState<OrderCommand | null>(null);
  const [reversing, setReversing] = useState<Reversal | null>(null);
  const [tab, setTab] = useState("components");
  const title = useRef<HTMLHeadingElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const picked = useRef<OrderCommand | null>(null);
  const shown = query.data?.id;
  useEffect(() => { if (shown) title.current?.focus(); }, [shown]);
  if (!query.data) return <Card><CardContent className="pt-6 text-sm">
    {query.isError ? <><LoadError query={query} /><Button variant="ghost" onClick={onClose}>{t("close")}</Button></> : <p role="status">{t("orders.loading")}</p>}</CardContent></Card>;
  const o = query.data;
  const bar = orderCommands(o, context);
  const exec = context.can_execute && o.status === "released";
  const close = () => { setDialog(null); setReversing(null); };
  async function act(action: string, data: Record<string, unknown> = {}) {
    if (!await run(action, { id: o.id, ...data }, t(`orders.done.${action}`))) return;
    close();
    if (AFTER[action]) setTab(AFTER[action]);
  }
  const versioned = { row_version: o.row_version };
  const start = (c: OrderCommand) => {
    if (c === "release" || c === "complete") void act(c, versioned);
    else if (c === "issueAll") void act("issue", { date: localIsoDate(), all: true });
    else setDialog(c);
  };
  const inMenu = [...bar.secondary, ...bar.more];
  const button = (c: OrderCommand, main = false) => <Button key={c} size="sm" variant={main ? "default" : "outline"} className={cn(main ? "max-md:min-h-11 max-md:flex-1" : "max-md:hidden")}
    disabled={pending} onClick={() => start(c)}>{t(`orders.command.${c}`)}</Button>;
  const missing = (o.components ?? []).filter(c => num(c.missing) > 0);
  const uncosted = (kind: "planned" | "issued") => (o.missing_costs ?? []).filter(m => m.kind === kind).map(m => `${m.item_code} · ${m.item_name}`).join(", ");
  const summary: [string, Num | null][] = [["plannedCost", o.planned_cost], ["plannedUnitCost", o.planned_unit_cost], ["issued", o.issued_value],
    ["returned", o.returned_value], ["activity", o.activity_value], ["received", o.received_value], ["actualCost", o.actual_cost], ["variance", o.variance]];
  const form = { tenant, order: o, busy: pending, onClose: close, onSubmit: act };
  const operationName = (operationId: string) => { const op = o.operations?.find(x => x.id === operationId); return op ? `${op.position} · ${op.name}` : "—"; };
  const undone = new Set((o.movements ?? []).map(m => m.reversal_of).filter(Boolean));

  return <Card className="min-w-0" data-testid="production-order-panel">
    <CardHeader className="space-y-2">
      <CardTitle ref={title} tabIndex={-1} className="scroll-mt-4 break-words leading-tight outline-none max-md:text-xl">{o.number} · {o.item_name}</CardTitle>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground"><OrderStatusBadge status={o.status} />
          <span>{quantity(o.quantity)} {o.unit_name}</span><span>{t("orders.receivedOf", { quantity: quantity(o.received_quantity) })}</span></p>
        <div className="flex flex-wrap items-center gap-1">
          <DocumentPrintButtons testId="production-order-print" build={() => productionOrderDocument(o)} />
          <Button variant="ghost" size="sm" className="max-md:min-h-11" onClick={onClose}>{t("close")}</Button>
        </div>
      </div>
      <p className="break-words text-sm text-muted-foreground">{o.item_code} · {o.site_name} · {t("orders.version")} {o.version_code} · {formatDate(o.start_date)}{o.due_date ? ` → ${formatDate(o.due_date)}` : ""} · {o.issue_warehouse_name} → {o.receipt_warehouse_name}</p>
    </CardHeader>
    <CardContent className="min-w-0 space-y-5 max-md:pb-36">
      {/* Au téléphone, la barre reste fixée en bas : l'étape suivante et le menu. */}
      {(bar.primary || inMenu.length > 0) && <div role="group" aria-label={t("orders.actions")} data-testid="production-order-actions"
        className="flex flex-wrap gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-20 max-md:!mb-0 max-md:border-t max-md:bg-card max-md:p-3">
        {bar.primary && button(bar.primary, true)}
        {bar.secondary.map(c => button(c))}
        {inMenu.length > 0 && <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild><Button ref={more} size="sm" variant="outline" className={cn("max-md:min-h-11", bar.more.length === 0 && "md:hidden")}>
            {t("orders.moreActions")}<ChevronDown aria-hidden="true" className="ml-1 size-4" /></Button></DropdownMenuTrigger>
          {/* La fenêtre s'ouvre une fois le menu fermé, pour lui rendre ensuite le focus. */}
          <DropdownMenuContent align="end" onCloseAutoFocus={e => {
            e.preventDefault(); more.current?.focus();
            const c = picked.current; picked.current = null;
            if (c) start(c);
          }}>{inMenu.map(c => <DropdownMenuItem key={c} className={cn("max-md:min-h-11", bar.secondary.includes(c) && "md:hidden")} disabled={pending}
            onSelect={() => { picked.current = c; }}>{t(`orders.command.${c}`)}</DropdownMenuItem>)}</DropdownMenuContent>
        </DropdownMenu>}
      </div>}
      {error && !dialog && !reversing && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {missing.length > 0 && <div role="status" data-testid="production-order-missing" className="space-y-1 break-words rounded-md border border-warning bg-warning/10 p-3 text-sm">
        <p className="font-medium">{t("orders.missingTitle", { warehouse: o.issue_warehouse_name })}</p>
        <ul>{missing.map(c => <li key={c.id}>{t("orders.missingLine", { item: `${c.item_code} · ${c.item_name}`, missing: quantity(c.missing), unit: c.unit_name })}</li>)}</ul></div>}
      {!!o.missing_costs?.length && <div role="status" className="space-y-1 break-words rounded-md border border-warning bg-warning/10 p-3 text-sm">
        {uncosted("planned") && <p>{t(o.status === "created" ? "orders.missingCostCreated" : "orders.missingCostReleased", { items: uncosted("planned") })}</p>}
        {uncosted("issued") && <p>{t("orders.missingCostIssued", { items: uncosted("issued") })}</p>}
      </div>}
      <PartTabs label={t("orders.sections")} testId="production-order-sections" value={tab} onValueChange={setTab} tabs={[
        { key: "components", label: t("orders.components"), count: o.components?.length ?? 0, content:
          <LinesTable label={t("orders.components")} empty={t("orders.noLine")} columns={[{ label: t("orders.item"), primary: true }, { label: t("orders.planned"), numeric: true },
            { label: t("orders.issuedQty"), numeric: true }, { label: t("orders.returnedQty"), numeric: true }, { label: t("orders.available"), numeric: true }]}
            rows={(o.components ?? []).map(c => ({ key: c.id, cells: [<span key="item">{c.item_code} · {c.item_name}{c.backflush && <Badge variant="secondary" className="ml-2">{t("orders.backflush")}</Badge>}</span>,
              `${quantity(c.planned_quantity)} ${c.unit_name}`, quantity(c.issued_quantity), quantity(c.returned_quantity), quantity(c.available)] }))} /> },
        { key: "operations", label: t("orders.operations"), count: o.operations?.length ?? 0, content: <>
          <LinesTable label={t("orders.operations")} empty={t("orders.noLine")} columns={[{ label: t("orders.operation"), primary: true }, { label: t("orders.workCenter") },
            { label: t("orders.plannedMinutes"), numeric: true }, { label: t("orders.confirmedMinutes"), numeric: true }, { label: t("orders.yield"), numeric: true }, { label: t("orders.scrap"), numeric: true }]}
            rows={(o.operations ?? []).map(op => ({ key: op.id, cells: [<span key="op">{op.position} · {op.name}{op.final && <Badge variant="secondary" className="ml-2">{t("orders.finished")}</Badge>}</span>,
              op.work_center_code, quantity(op.planned_minutes), quantity(op.confirmed_minutes), quantity(op.yield_quantity), quantity(op.scrap_quantity)] }))} />
          {!!o.confirmations?.length && <>
            <h3 className="text-sm font-semibold">{t("orders.confirmations")}</h3>
            <LinesTable label={t("orders.confirmations")} empty={t("orders.noLine")} columns={[{ label: t("orders.date"), primary: true, whole: true }, { label: t("orders.operation") },
              { label: t("orders.yield"), numeric: true }, { label: t("orders.scrap"), numeric: true }, { label: t("orders.hours") }, { label: t("orders.minutes"), numeric: true }, { label: t("orders.activity"), numeric: true },
              { label: t("orders.by") }, { label: t("orders.action") }]}
              rows={o.confirmations.map(cf => ({ key: cf.id, cells: [formatDate(cf.confirmation_date), operationName(cf.operation_id), quantity(cf.yield_quantity), quantity(cf.scrap_quantity), workHours(cf),
                quantity(cf.minutes), quantity(cf.activity_value, 2), `${cf.actor_name ?? "—"}${cf.reason ? ` · ${cf.reason}` : ""}`,
                cf.reversal_of ? t("orders.reversal") : cf.reversed ? t("orders.reversed") : exec ? <Button key="reverse" size="sm" variant="outline" className="max-md:min-h-11" disabled={pending}
                  onClick={() => setReversing({ action: "reverse_confirmation", confirmation_id: cf.id })}>{t("orders.reverse")}</Button> : null] }))} /></>}</> },
        { key: "movements", label: t("orders.movements"), count: o.movements?.length ?? 0, content:
          <LinesTable label={t("orders.movements")} empty={t("orders.noMovement")} columns={[{ label: t("orders.date"), primary: true, whole: true }, { label: t("orders.kindLabel") }, { label: t("orders.item") },
            { label: t("orders.quantity"), numeric: true }, { label: t("orders.unitCost"), numeric: true }, { label: t("orders.value"), numeric: true }, { label: t("orders.action") }]}
            rows={(o.movements ?? []).map(m => ({ key: m.id, cells: [formatDate(m.movement_date), t(`orders.kind.${m.kind}`), m.item_code, quantity(m.quantity), quantity(m.unit_cost), quantity(m.value, 2),
              m.kind !== "receipt" ? null : undone.has(m.id) ? t("orders.reversed") : exec ? <Button key="undo" size="sm" variant="outline" className="max-md:min-h-11" disabled={pending}
                onClick={() => setReversing({ action: "reverse_receipt", movement_id: m.id })}>{t("orders.undoReceipt")}</Button> : null] }))} /> },
        { key: "costs", label: t("orders.costs"), content:
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{summary.map(([key, value]) =>
            <div key={key}><dt className="text-muted-foreground">{t(`orders.${key}`)}</dt><dd className="font-medium tabular-nums">{quantity(value, 2)}</dd></div>)}</dl> },
        { key: "entries", label: t("orders.entries"), content: <OrderEntries tenant={tenant} orderId={o.id} version={o.row_version} /> },
        { key: "attachments", label: t("orders.attachments"), count: attachments.data?.length, content: <Attachments docType="production_order" docId={o.id} /> },
        { key: "history", label: t("orders.history"), count: o.events?.length ?? 0, content:
          <ul className="space-y-1 text-sm">{(o.events ?? []).map(e => <li key={e.seq} className="break-words">{formatDateTime(e.created_at)} · {e.actor_name ?? "—"} · {t(`orders.event.${e.action}`, { defaultValue: e.action })}
            {typeof e.data?.reason === "string" ? ` · ${e.data.reason}` : ""}</li>)}</ul> },
      ]} />
    </CardContent>
    {dialog === "edit" && <OrderForm context={context} order={o} busy={pending} onClose={close} onSubmit={data => act("update", { ...versioned, ...data })} />}
    {dialog === "produce" && <ProduceForm {...form} timesRequired={context.settings?.confirmation_times_required === true} />}
    {(dialog === "issue" || dialog === "return") && <MoveForm {...form} action={dialog} />}
    {dialog === "confirm" && <ConfirmForm {...form} autoReceipt={context.settings?.auto_receipt === true} timesRequired={context.settings?.confirmation_times_required === true} />}
    {dialog === "receive" && <ReceiveForm {...form} />}
    {dialog === "cancel" && <DecisionDialog title={t("orders.cancelTitle", { number: o.number })} reason confirm={t("orders.command.cancel")} busy={pending} onClose={close}
      onSubmit={data => act("cancel", { ...versioned, ...data })} />}
    {dialog === "reopen" && <DecisionDialog title={t("orders.reopenTitle", { number: o.number })} help={t("orders.reopenHelp")} reason confirm={t("orders.command.reopen")} busy={pending} onClose={close}
      onSubmit={data => act("reopen", { ...versioned, ...data })} />}
    {dialog === "close" && <DecisionDialog title={t("orders.closeTitle", { number: o.number })} help={t(toReceive(o) > 0 ? "orders.closeHelpNotReceived" : "orders.closeHelp", { quantity: quantity(toReceive(o)) })} date
      confirm={t("orders.command.close")} busy={pending} onClose={close} onSubmit={data => act("close", { ...versioned, ...data })} />}
    {reversing && <DecisionDialog title={t(reversing.action === "reverse_receipt" ? "orders.undoReceiptTitle" : "orders.reverseTitle", { number: o.number })}
      help={t(reversing.action === "reverse_receipt" ? "orders.undoReceiptHelp" : "orders.reverseHint")} date reason confirm={t(reversing.action === "reverse_receipt" ? "orders.undoReceipt" : "orders.reverse")}
      busy={pending} onClose={close} onSubmit={data => { const { action, ...target } = reversing; void act(action, { ...target, ...data }); }} />}
  </Card>;
}
