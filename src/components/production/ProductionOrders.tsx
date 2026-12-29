import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";
import { productionOrderWrite } from "@/api/production-order-write";
import { AccountingAccess } from "@/components/AccountingAccess";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { PaginationBar } from "@/components/DataTableControls";
import { ExportMenu } from "@/components/ExportMenu";
import { GlTransferAction } from "@/components/GlTransferPanel";
import { ClearGrid } from "@/components/ledger-grid";
import { FieldSelect, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { GridNoMatch, useGrid } from "@/components/maintenance/common/grid";
import { PageSizeFooter, useListFilter, usePageSize } from "@/components/maintenance/common/lists";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { useTableFeatures } from "@/hooks/use-table-features";
import { appConfirm } from "@/lib/app-dialogs";
import { formatDate } from "@/lib/locale-format";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { num, ORDER_STATUSES, quantity, type OrderContext, type ProductionOrder } from "@/lib/production-orders";
import { ProductionWip } from "./ProductionWip";
import { OrderForm } from "./orders/OrderForms";
import { OrderPanel, OrderStatusBadge } from "./orders/OrderPanel";
import { useOrderRun } from "./orders/use-order-run";

export type { ProductionOrder } from "@/lib/production-orders";
const linkId = (id: string) => `production-order-link-${id}`;
const orderId = (o: ProductionOrder) => o.id;
const useOrderContext = (tenant: string) => useQuery({ queryKey: [...productionKeys.scope(tenant), "orders", "context"],
  queryFn: () => rpc<OrderContext>(tenant, "context"), retry: false });

/** Ordres de fabrication : la liste, et la fiche de l'ordre à côté (`?order=`). La base contrôle droits, états et stock. */
export function ProductionOrders({ tenant }: { tenant: string }) {
  const { t } = useTranslation("production");
  const [params, setParams] = useSearchParams();
  const selected = params.get("order");
  const select = (id: string | null) => {
    const next = new URLSearchParams(params);
    next.set("tab", "orders");
    if (id) next.set("order", id); else next.delete("order");
    setParams(next);
  };
  const context = useOrderContext(tenant);
  if (context.isError) return <LoadError query={context} />;
  if (!context.data) return <p role="status">{t("orders.loading")}</p>;
  return <div className={selected ? "grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]" : "min-w-0"}>
    <OrderList tenant={tenant} context={context.data} selected={selected} onSelect={select} />
    {selected && <OrderPanel key={selected} tenant={tenant} id={selected} context={context.data} onClose={() => select(null)} />}
  </div>;
}

/** Comptabilisation : l'en-cours de fin de mois, puis le transfert au grand livre des écritures de la Production. */
export function ProductionWipTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation("production");
  const context = useOrderContext(tenant);
  if (context.isError) return <LoadError query={context} />;
  if (!context.data) return <p role="status">{t("orders.loading")}</p>;
  return <div className="min-w-0 space-y-4"><ProductionWip tenant={tenant} canPost={context.data.can_close} />
    <AccountingAccess><GlTransferAction module="PRODUCTION" /></AccountingAccess></div>;
}

function OrderList({ tenant, context, selected, onSelect }: { tenant: string; context: OrderContext; selected: string | null; onSelect: (id: string | null) => void }) {
  const { t } = useTranslation("production");
  useTranslation("maintenance"); // libellés de la grille commune
  const [filter, filterState] = useListFilter();
  // Le tableau de bord ouvre la liste déjà filtrée (?late=1, ?missing=1).
  const [params] = useSearchParams();
  const [late, setLate] = useState(params.get("late") === "1");
  const [missing, setMissing] = useState(params.get("missing") === "1");
  const wanted = { ...(filter.search ? { search: filter.search } : {}), ...(filter.status ? { status: filter.status } : {}), ...(late ? { late } : {}), ...(missing ? { missing } : {}) };
  const list = useQuery({ queryKey: [...productionKeys.scope(tenant), "orders", "list", wanted],
    queryFn: () => rpc<{ total?: number; rows: ProductionOrder[] }>(tenant, "list", wanted), retry: false, placeholderData: keepPreviousData });
  const rows = list.data?.rows ?? [];
  const sel = useSelection(rows, orderId);
  const bulk = useBulkRun();
  const { run, pending } = useOrderRun(tenant);
  const [creating, setCreating] = useState(false);
  // À la fermeture de la fiche, le focus revient sur la ligne quittée.
  const lastOpened = useRef<string | null>(null);
  useEffect(() => {
    if (selected) lastOpened.current = selected;
    else if (lastOpened.current) { document.getElementById(linkId(lastOpened.current))?.focus(); lastOpened.current = null; }
  }, [selected]);
  const statuses = [{ value: "created,released", label: t("orders.open") }, ...ORDER_STATUSES.map(value => ({ value: value as string, label: t(`orders.status.${value}`) }))];
  const situations = [{ key: "all", status: "", late: false, missing: false }, { key: "open", status: "created,released", late: false, missing: false },
    { key: "completed", status: "completed", late: false, missing: false }, { key: "late", status: "", late: true, missing: false }, { key: "missing", status: "", late: false, missing: true }];
  // À côté de la fiche, la liste garde le numéro, l'article et le statut.
  const wide = selected ? "xl:hidden" : "md:max-lg:hidden";
  const beside = selected ? "xl:hidden" : "";
  const grid = useGrid<ProductionOrder>("prod-orders", [
    ...(context.can_order ? [{ key: "select", label: "", kind: "selection" as const, pin: "start" as const,
      render: (o: ProductionOrder) => <SelectCell sel={sel} id={o.id} label={t("orders.select", { number: o.number })} /> }] : []),
    { key: "number", label: t("orders.number"), kind: "primary", text: o => o.number, cellClassName: "whitespace-nowrap",
      cell: o => <Link id={linkId(o.id)} to={{ search: `?tab=orders&order=${o.id}` }} onClick={e => e.stopPropagation()} aria-current={o.id === selected ? "true" : undefined}
        className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:inline-flex max-md:min-h-11 max-md:items-center">{o.number}</Link> },
    { key: "item", label: t("orders.item"), text: o => `${o.item_code} · ${o.item_name}`, wide: true },
    { key: "quantity", label: t("orders.quantity"), headClassName: `md:text-right ${beside}`, cellClassName: `md:text-right tabular-nums ${beside}`, text: o => `${quantity(o.quantity)} ${o.unit_name}`, sort: o => num(o.quantity) },
    { key: "received", label: t("orders.received"), headClassName: `md:text-right ${wide}`, cellClassName: `md:text-right tabular-nums ${wide}`, text: o => quantity(o.received_quantity), sort: o => num(o.received_quantity) },
    { key: "start", label: t("orders.startDate"), headClassName: wide, cellClassName: `whitespace-nowrap ${wide}`, text: o => formatDate(o.start_date), sort: o => o.start_date },
    { key: "due", label: t("orders.dueDate"), headClassName: wide, cellClassName: `whitespace-nowrap ${wide}`, text: o => o.due_date ? formatDate(o.due_date) : "—", sort: o => o.due_date },
    { key: "status", label: t("orders.statusLabel"), text: o => t(`orders.status.${o.status}`), external: { value: filterState.status, set: filterState.setStatus, options: statuses },
      cell: o => <span className="flex flex-wrap items-center gap-1"><OrderStatusBadge status={o.status} />
        {(o.missing_count ?? 0) > 0 && <Badge variant="outline" className="border-warning text-foreground">{t("orders.missingCount", { count: o.missing_count })}</Badge>}</span> },
  ], rows);
  const [pageSize, setPageSize] = usePageSize();
  const table = useTableFeatures({ data: grid.rows, pageSize });
  const firstPage = table.setPage;
  useEffect(() => { firstPage(0); }, [grid.viewKey, firstPage]);
  // Une ligne masquée par un filtre ne reste pas dans une action groupée.
  const clearSelection = sel.clear;
  useEffect(() => { clearSelection(); }, [grid.filterKey, clearSelection]);
  const releasable = sel.chosen.filter(o => o.status === "created");
  async function releaseChosen() {
    if (!await appConfirm(t("orders.confirmBulkRelease", { count: releasable.length }))) return;
    const versions = new Map(releasable.map(o => [o.id, o.row_version]));
    const result = await bulk.mutateAsync({ ids: releasable.map(orderId), done: t("orders.bulkReleased"), invalidate: ["production"],
      run: async id => { await productionOrderWrite(tenant, "release", { id, row_version: versions.get(id) }); } });
    if (result.echecs.length === 0) sel.clear();
  }
  const exportRows = (format: ExportFormat) => exportTable(format, (sel.chosen.length ? sel.chosen : grid.rows).map(o => ({ number: o.number, item: `${o.item_code} · ${o.item_name}`,
    quantity: num(o.quantity), unit: o.unit_name, received: num(o.received_quantity), start: o.start_date, due: o.due_date ?? "", site: o.site_name, status: t(`orders.status.${o.status}`), missing: o.missing_count ?? 0 })),
    [{ key: "number", header: t("orders.number") }, { key: "item", header: t("orders.item") }, { key: "quantity", header: t("orders.quantity") }, { key: "unit", header: t("orders.unit") },
      { key: "received", header: t("orders.received") }, { key: "start", header: t("orders.startDate") }, { key: "due", header: t("orders.dueDate") }, { key: "site", header: t("orders.site") },
      { key: "status", header: t("orders.statusLabel") }, { key: "missing", header: t("orders.missingComponents") }], "ordres-de-fabrication", t("orders.title"));
  return <Card className={selected ? "min-w-0 max-xl:hidden" : "min-w-0"}>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
      <CardTitle>{t("orders.title")}</CardTitle>
      <div className="flex flex-wrap items-center gap-2 max-md:w-full">
        {context.can_export && <ExportMenu size="sm" variant="outline" disabled={grid.rows.length === 0} onPick={exportRows}>{t("orders.export", { count: sel.chosen.length || grid.rows.length })}</ExportMenu>}
        {context.can_order && <Button size="sm" className="max-md:min-h-11" onClick={() => setCreating(true)}>{t("orders.newOrder")}</Button>}
      </div>
    </CardHeader>
    <CardContent className="min-w-0 p-0 pb-4">
      <LoadError query={list} className="mb-3 px-6" />
      <div role="group" aria-label={t("orders.situation")} className="mb-3 flex flex-wrap gap-1 px-6">
        {situations.map(s => { const on = filterState.status === s.status && late === s.late && missing === s.missing;
          return <Button key={s.key} type="button" size="sm" variant={on ? "default" : "outline"} aria-pressed={on} className="max-md:min-h-11"
            onClick={() => { setLate(s.late); setMissing(s.missing); filterState.setStatus(s.status); }}>{t(`orders.situations.${s.key}`)}</Button>; })}
      </div>
      <div className="mb-3 space-y-1 px-6">
        <div className="flex flex-wrap gap-2">
          <div className="min-w-0 flex-[2_1_14rem] space-y-1"><Label htmlFor="production-orders-search">{t("orders.search")}</Label>
            <Input id="production-orders-search" className="max-md:h-11" value={filterState.search} maxLength={100} onChange={e => filterState.setSearch(e.target.value)} /></div>
          <div className="min-w-0 flex-[1_1_14rem]"><FieldSelect id="production-orders-status" label={t("orders.statusLabel")} value={filterState.status} onChange={filterState.setStatus}
            placeholder={t("orders.allStatuses")} options={statuses} /></div>
        </div>
        {(list.data?.total ?? 0) > rows.length && <p className="text-xs text-muted-foreground" data-testid="production-orders-truncated">
          {t("orders.truncated", { shown: rows.length, total: list.data!.total })}</p>}
      </div>
      <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="production-orders-bulk">
        <BulkButton count={releasable.length} label={t("orders.command.release")} disabled={bulk.isPending} onClick={() => void releaseChosen()} />
      </BulkBar>
      <div className="px-6"><ClearGrid grid={grid} /></div>
      <div className="overflow-x-auto"><Table aria-label={t("orders.title")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads({ select: <SelectAllHead sel={sel} pageIds={table.pagedData.map(orderId)} label={t("orders.selectAll")} /> })}</TableRow></TableHeader>
        <TableBody>
          {table.pagedData.map(o => <TableRow key={o.id} data-state={o.id === selected ? "selected" : undefined} className="cursor-pointer" onClick={() => onSelect(o.id)}>{grid.cells(o)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {list.data?.rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {t(Object.keys(wanted).length ? "orders.noMatch" : "orders.empty")}</TableCell></TableRow>}
          {list.isPending && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t("orders.loading")}</TableCell></TableRow>}
        </TableBody>
      </Table></div>
      <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={pageSize} onPageChange={table.setPage} />
      <PageSizeFooter id="production-orders" total={table.totalItems} size={pageSize} onChange={next => { setPageSize(next); table.setPage(0); }} />
    </CardContent>
    {creating && <OrderForm context={context} busy={pending} onClose={() => setCreating(false)} onSubmit={async data => {
      const created = await run("create", data, t("orders.done.create"));
      if (created) { setCreating(false); onSelect(created.id); }
    }} />}
  </Card>;
}
