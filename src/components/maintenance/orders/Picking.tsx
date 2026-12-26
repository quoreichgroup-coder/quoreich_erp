import { useState } from "react";
import { Link } from "react-router-dom";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { FieldSelect, formatDate, formatQuantity, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { controlLink } from "@/components/maintenance/common/control-table";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { SidePanel, TextField } from "@/components/maintenance/MaintenanceForms";
import { RecentIssues } from "@/components/maintenance/orders/CancelIssues";
import { PartTabs } from "@/components/maintenance/orders/LineTabs";
import { PickListDialog } from "@/components/maintenance/orders/PickList";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useMaintenanceOrderList, useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, PRIORITY_LABEL, parsePositive, type MaintenanceSetup } from "@/lib/maintenance";
import { type IssueStock, type PickCandidate, unplannedLines, type UnplannedRow } from "@/lib/maintenance-pick-list";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:pick.${key}`, vars);
const idOf = (o: PickCandidate) => o.id;
const right = { headClassName: "md:text-right", cellClassName: "whitespace-nowrap md:text-right" };

/**
 * Prélèvement (V500) : l'écran du magasinier. Il part des ordres qui attendent des pièces, sans ouvrir chaque ordre, et
 * sort aussi ce qui n'était pas prévu : consommable ou pièce de rechange, toujours sur le numéro d'un ordre.
 */
export function Picking({ tenantId, setup, onOpenOrder }: { tenantId: string; setup: MaintenanceSetup; onOpenOrder: (id: string) => void }) {
  const query = useMaintenanceRead<{ orders: PickCandidate[] }>(tenantId, "read_pick_orders");
  const orders = query.data?.orders ?? [];
  const canIssue = setup.permissions["maintenance.execute"] === true;
  const [picking, setPicking] = useState<string[] | null>(null);
  const [unplanned, setUnplanned] = useState(false);
  const { run, busy } = useMaintenanceRun(tenantId);
  const sel = useSelection(orders, idOf);
  const grid = useGrid<PickCandidate>("picking", [
    { key: "select", label: "", kind: "selection", pin: "start", render: (o) => <SelectCell sel={sel} id={o.id} label={tr("maintenance:tpl.select_order", { number: o.number })} /> },
    { key: "number", label: t("order"), kind: "primary", text: (o) => `${o.number} ${o.title}`, sort: (o) => o.number,
      cell: (o) => <><Link className={cn(controlLink, "font-mono text-xs")} to={{ search: `?tab=orders&order=${o.id}` }}>{o.number}</Link><div>{o.title}</div></> },
    { key: "equipment", label: t("equipment"), wide: true, text: (o) => `${o.equipment_code} — ${o.equipment_name}` },
    { key: "planned", label: t("planned"), text: (o) => (o.planned_start ? formatDate(o.planned_start) : "—"), sort: (o) => o.planned_start },
    { key: "priority", label: tr("maintenance:planning.priorite"), filter: "values", text: (o) => PRIORITY_LABEL[o.priority] },
    { key: "status", label: tr("maintenance:planning.statut"), filter: "values", text: (o) => ORDER_STATUS_LABEL[o.status], cell: (o) => <MaintenanceStatus status={o.status} label={ORDER_STATUS_LABEL[o.status]} /> },
    { key: "warehouses", label: t("warehouse"), filter: "values", text: (o) => o.warehouses },
    { key: "lines", label: t("lines"), text: (o) => String(o.lines), sort: (o) => o.lines, ...right },
    { key: "stock", label: t("stock_state"), filter: "values", text: (o) => (o.short > 0 ? t("stock_short", { n: o.short }) : t("stock_ok")), sort: (o) => o.short,
      cell: (o) => <span className={o.short > 0 ? "font-semibold text-destructive" : undefined}>{o.short > 0 ? t("stock_short", { n: o.short }) : t("stock_ok")}</span> },
    { key: "actions", label: tr("maintenance:planning.actions"), kind: "actions", pin: "end", headClassName: "md:sticky md:right-0 md:bg-card md:text-right", cellClassName: "md:sticky md:right-0 md:bg-card md:text-right",
      cell: (o) => <Button size="sm" variant="outline" aria-label={t("prepare_for", { number: o.number })} onClick={() => setPicking([o.id])}>{t("prepare")}</Button> },
  ], orders);
  const paged = usePaged(grid.rows);
  return <Card data-testid="eam-picking">
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
      <CardTitle>{t("tab")}</CardTitle>
      <Button disabled={!canIssue} onClick={() => setUnplanned(true)}>{t("unplanned")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto"><PartTabs label={t("tab")} testId="eam-picking-tabs" tabs={[{ key: "waiting", label: t("waiting"), count: query.data ? orders.length : undefined, content: <>
      <p className="text-sm text-muted-foreground">{t("tab_help")}</p>
      <LoadError query={query} />
      <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="eam-picking-bulk">
        <BulkButton count={sel.chosen.length} label={t("prepare_many")} disabled={sel.chosen.length > 50} onClick={() => setPicking(sel.chosen.map(idOf))} />
        {sel.chosen.length > 50 && <span role="status">{t("too_many")}</span>}
      </BulkBar>
      <GridStatus grid={grid} />{paged.search}
      <Table aria-label={t("tab")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads({ select: <SelectAllHead sel={sel} pageIds={paged.rows.map(idOf)} label={tr("maintenance:transactions.selectionner_tous_les_ordres")} /> })}</TableRow></TableHeader>
        <TableBody>
          {paged.rows.map((o) => <TableRow key={o.id}>{grid.cells(o)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {orders.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {query.isPending ? tr("maintenance:planning.chargement") : t("tab_empty")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {paged.bar}</> },
      { key: "recent", label: tr("maintenance:part_moves.recent"), content: <RecentIssues tenantId={tenantId} canIssue={canIssue} /> }]} />
    </CardContent>
    {picking && <PickListDialog tenantId={tenantId} ids={picking} canIssue={canIssue} onClose={() => { setPicking(null); sel.clear(); }} />}
    {unplanned && <UnplannedIssuePanel tenantId={tenantId} setup={setup} busy={busy} onClose={() => setUnplanned(false)}
      onSubmit={async (order, data) => {
        if (await run("issue_unplanned", { id: order.id, expected_version: order.version, ...data }, t("unplanned_done"))) { setUnplanned(false); onOpenOrder(order.id); }
      }} />}
  </Card>;
}

const EMPTY_ROW: UnplannedRow = { item: "", quantity: "" };

/** Sortie non prévue : ce qui est réellement en stock dans le dépôt choisi, sur un ordre ouvert, avec son motif. */
export function UnplannedIssuePanel({ tenantId, setup, order, busy, onClose, onSubmit }: {
  tenantId: string; setup: MaintenanceSetup; busy: boolean; onClose: () => void;
  /** Ordre déjà ouvert à l'écran ; sinon, il se choisit ici. */
  order?: { id: string; number: string; title: string; version: number };
  onSubmit: (order: { id: string; version: number }, data: Record<string, unknown>) => void;
}) {
  const open = useMaintenanceOrderList(tenantId, { search: "", status: "released,in_progress" }, !order);
  const [orderId, setOrderId] = useState(order?.id ?? "");
  const [warehouse, setWarehouse] = useState(setup.warehouses.length === 1 ? setup.warehouses[0].id : "");
  const [rows, setRows] = useState<UnplannedRow[]>([EMPTY_ROW]);
  const [reason, setReason] = useState("");
  const [day, setDay] = useState(setup.today);
  const stock = useMaintenanceRead<{ items: IssueStock[] }>(tenantId, "read_issue_stock", { warehouse_id: warehouse }, warehouse !== "");
  const items = stock.data?.items ?? [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const target = order ?? open.data?.rows.find((o) => o.id === orderId);
  const lines = unplannedLines(rows, items);
  const update = (i: number, part: Partial<UnplannedRow>) => setRows((all) => all.map((r, n) => (n === i ? { ...r, ...part } : r)));
  const quantity = (n: number, unit: string | null) => `${formatQuantity(n)}${unit ? ` ${unit}` : ""}`;
  return <SidePanel busy={busy} onClose={onClose} title={t("unplanned")} testId="eam-unplanned"
    footer={<Button disabled={busy || !target || !lines || !reason.trim() || !day} onClick={() => onSubmit(target!, { reason: reason.trim(), movement_date: day,
      lines: lines!.map((l) => ({ ...l, warehouse_id: warehouse })) })}>{t("unplanned_submit")}</Button>}>
    <p className="text-sm text-muted-foreground">{t("unplanned_help")}</p>
    {order ? <p className="text-sm font-medium">{order.number} — {order.title}</p>
      : <><LoadError query={open} /><FieldSelect id="eam-unplanned-order" label={`${t("order")} *`} value={orderId} onChange={setOrderId} placeholder={tr("maintenance:transactions.choisir")}
        options={(open.data?.rows ?? []).map((o) => ({ value: o.id, label: `${o.number} — ${o.title} (${o.equipment_code})` }))} />
        {open.data?.rows.length === 0 && <p className="text-sm text-muted-foreground">{t("no_open_order")}</p>}</>}
    <div className="grid gap-3 sm:grid-cols-2">
      <FieldSelect id="eam-unplanned-warehouse" label={`${t("warehouse")} *`} value={warehouse} placeholder={tr("maintenance:transactions.choisir")}
        onChange={(v) => { setWarehouse(v); setRows([EMPTY_ROW]); }} options={setup.warehouses.map((w) => ({ value: w.id, label: w.name }))} />
      <TextField id="eam-unplanned-date" type="date" label={t("movement_date")} value={day} onChange={setDay} />
    </div>
    <LoadError query={stock} />
    {warehouse !== "" && stock.data && items.length === 0 && <p className="text-sm text-muted-foreground">{t("empty_warehouse")}</p>}
    {items.length > 0 && <fieldset className="min-w-0 space-y-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{t("unplanned_items")}</legend>
      {rows.map((r, i) => { const item = byId.get(r.item), typed = parsePositive(r.quantity); return <div key={i} className="grid gap-2 border-b pb-3 last:border-b-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_7rem_auto] sm:items-end">
        <FieldSelect id={`eam-unplanned-item-${i}`} label={tr("maintenance:tpl.item_n", { n: i + 1 })} value={r.item} onChange={(v) => update(i, { item: v })} placeholder={tr("maintenance:transactions.choisir")}
          options={items.filter((x) => x.id === r.item || !rows.some((o) => o.item === x.id)).map((x) => ({ value: x.id, label: `${x.code} — ${x.name} (${quantity(x.on_hand, x.unit)})` }))} />
        <TextField id={`eam-unplanned-qty-${i}`} label={tr("maintenance:transactions.quantite")} value={r.quantity} onChange={(v) => update(i, { quantity: v })} />
        <Button type="button" size="sm" variant="ghost" disabled={rows.length === 1} onClick={() => setRows((all) => all.filter((_, n) => n !== i))}>{tr("maintenance:transactions.retirer")}</Button>
        {item && <p className={cn("text-xs sm:col-span-3", typed !== null && typed > Number(item.on_hand) ? "font-semibold text-destructive" : "text-muted-foreground")}>
          {t("stock_line", { stock: quantity(item.on_hand, item.unit), reserved: quantity(item.reserved, item.unit) })}</p>}
      </div>; })}
      <Button type="button" size="sm" variant="outline" disabled={rows.length >= 100 || rows.length >= items.length} onClick={() => setRows((all) => [...all, EMPTY_ROW])}>{t("add_item")}</Button>
    </fieldset>}
    <div className="space-y-1"><Label htmlFor="eam-unplanned-reason">{t("reason")} *</Label>
      <Textarea id="eam-unplanned-reason" rows={2} value={reason} maxLength={500} placeholder={t("reason_example")} onChange={(e) => setReason(e.target.value)} /></div>
  </SidePanel>;
}
