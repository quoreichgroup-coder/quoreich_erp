import { lazy, Suspense, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";
import { ExportButtons } from "@/components/ExportButtons";
import { ClearGrid } from "@/components/ledger-grid";
import { controlLink, daysSince, numericColumn } from "@/components/maintenance/common/control-table";
import { GridNoMatch, useGrid, type GridColumn } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { TrendsWait } from "@/components/maintenance/reliability/TrendsWait";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { num, quantity, type ProductionDashboardData, type ProductionOrder } from "@/lib/production-orders";
import { OrderStatusBadge } from "./orders/OrderPanel";

// Graphe chargé à part : recharts ne pèse pas sur le premier écran.
const ProductionTrend = lazy(() => import("./ProductionTrend"));
const ORDERS = "/production/transactions?tab=orders";

/** Ce qui attend une action. Un chiffre mène à la liste qui montre exactement les mêmes lignes. */
export function ProductionDashboard({ tenant }: { tenant: string }) {
  const { t } = useTranslation("production");
  useTranslation("maintenance"); // libellés de la grille commune
  const currency = useTenantCurrency();
  const { data: access } = useMyAccess();
  const scope = [...productionKeys.scope(tenant), "dashboard"];
  const data = useQuery({ queryKey: [...scope, "counts"], retry: false, queryFn: () => rpc<ProductionDashboardData>(tenant, "dashboard") });
  const late = useQuery({ queryKey: [...scope, "late"], retry: false,
    queryFn: () => rpc<{ total?: number; rows: ProductionOrder[] }>(tenant, "list", { late: true }) });
  if (data.isError) return <LoadError query={data} />;
  const d = data.data;
  const money = (value: number | string) => `${formatNumber(num(value), { maximumFractionDigits: 0 })} ${currency}`;
  const tiles = [
    { key: "created", value: d?.orders.created, to: `${ORDERS}&status=created` },
    { key: "released", value: d?.orders.released, to: `${ORDERS}&status=released` },
    { key: "late", value: d?.orders.late, to: `${ORDERS}&late=1` },
    { key: "missing", value: d?.orders.missing, to: `${ORDERS}&missing=1` },
    { key: "completed", value: d?.orders.completed, to: `${ORDERS}&status=completed` },
    ...(d?.reviews ? [
      { key: "boms", value: d.reviews.boms, to: "/production/transactions?tab=reviews&state=submitted" },
      { key: "routings", value: d.reviews.routings, to: "/production/transactions?tab=routing-reviews&state=submitted" },
      { key: "versions", value: d.reviews.versions, to: "/production/transactions?tab=version-reviews" },
    ] : []),
  ];
  const wip = d?.wip;
  const days = (o: ProductionOrder) => daysSince(o.due_date!, d?.today ?? new Date().toISOString().slice(0, 10));
  const rows = late.data?.rows ?? [];
  return <div className="min-w-0 space-y-4">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map(tile => <Card key={tile.key} data-testid={`kpi-production-${tile.key}`}>
        <CardHeader className="pb-1"><CardTitle className="text-sm font-medium text-muted-foreground">{t(`pilot.tile.${tile.key}`)}</CardTitle></CardHeader>
        <CardContent className="text-2xl font-semibold tabular-nums">{tile.value === undefined ? "…"
          : <Link to={tile.to} aria-label={`${t(`pilot.tile.${tile.key}`)} : ${tile.value}`}
            className="inline-block min-w-11 rounded-sm underline decoration-1 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11">{tile.value}</Link>}</CardContent>
      </Card>)}
    </div>
    {wip && <Card data-testid="kpi-production-wip"><CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
      <div className="min-w-0"><p className="text-sm font-medium text-muted-foreground">{t("pilot.wip")}</p>
        <p className="text-2xl font-semibold tabular-nums">{money(wip.value)}</p>
        <p className={wip.month_state === "to_post" || wip.month_state === "stale" ? "text-sm font-medium" : "text-sm text-muted-foreground"}>
          {t(`pilot.wipState.${wip.month_state}`, { date: formatDate(wip.month_end), total: money(wip.month_total) })}</p></div>
      <Link to="/production/transactions?tab=wip" className={`text-sm ${controlLink}`}>{t("pilot.openWip")}</Link>
    </CardContent></Card>}
    {late.isError ? <LoadError query={late} /> : <LateOrders rows={rows} pending={late.isPending}
      columns={[
        { key: "number", label: t("orders.number"), kind: "primary", text: o => o.number, cellClassName: "whitespace-nowrap",
          cell: o => <Link to={`${ORDERS}&order=${o.id}`} className={controlLink}>{o.number}</Link> },
        { key: "item", label: t("orders.item"), wide: true, text: o => `${o.item_code} · ${o.item_name}` },
        { key: "remaining", label: t("pilot.remaining"), text: o => `${quantity(Math.max(num(o.quantity) - num(o.received_quantity), 0))} ${o.unit_name}`,
          sort: o => num(o.quantity) - num(o.received_quantity), ...numericColumn },
        { key: "status", label: t("orders.statusLabel"), filter: "values", text: o => t(`orders.status.${o.status}`), cell: o => <OrderStatusBadge status={o.status} /> },
        { key: "due", label: t("orders.dueDate"), text: o => o.due_date ? formatDate(o.due_date) : "—", sort: o => o.due_date },
        { key: "delay", label: t("pilot.delay"), text: o => t("pilot.days", { count: days(o) }), sort: days, ...numericColumn,
          cell: o => <span className="font-semibold text-destructive dark:text-foreground">{t("pilot.days", { count: days(o) })}</span> },
      ]}
      actions={shown => access?.permissions.includes("production.export") ? <ExportButtons label={t("pilot.export")} filename="ordres-de-fabrication-en-retard"
        rows={shown.map((o): Record<string, string | number> => ({ number: o.number, item: `${o.item_code} · ${o.item_name}`, quantity: num(o.quantity), received: num(o.received_quantity),
          status: t(`orders.status.${o.status}`), due: o.due_date ?? "", delay: days(o) }))}
        columns={[{ key: "number", header: t("orders.number") }, { key: "item", header: t("orders.item") }, { key: "quantity", header: t("orders.quantity") }, { key: "received", header: t("orders.received") },
          { key: "status", header: t("orders.statusLabel") }, { key: "due", header: t("orders.dueDate") }, { key: "delay", header: t("pilot.delayDays") }]} /> : null} />}
    {(late.data?.total ?? 0) > rows.length && <p className="text-xs text-muted-foreground">{t("orders.truncated", { shown: rows.length, total: late.data!.total })}</p>}
    <Suspense fallback={<TrendsWait cards={1} />}>{d ? <ProductionTrend months={d.months} /> : <TrendsWait cards={1} />}</Suspense>
  </div>;
}

/** Liste des retards. Sans `GridStatus` : son menu « Disposition » lit la Maintenance, refusée à qui n'y a pas accès. */
function LateOrders({ rows, pending, columns, actions }: { rows: ProductionOrder[]; pending: boolean; columns: GridColumn<ProductionOrder>[]; actions: (shown: ProductionOrder[]) => ReactNode }) {
  const { t } = useTranslation("production");
  const grid = useGrid<ProductionOrder>("prod-late", columns, rows);
  const paged = usePaged(grid.rows);
  return <Card className="min-w-0">
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
      <div className="min-w-0 space-y-1"><CardTitle>{t("pilot.lateTitle")}</CardTitle><p className="text-sm text-muted-foreground">{t("pilot.lateHelp")}</p></div>
      {actions(grid.rows)}
    </CardHeader>
    <CardContent className="overflow-x-auto"><ClearGrid grid={grid} />{paged.search}
      <Table aria-label={t("pilot.lateTitle")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {paged.rows.map(o => <TableRow key={o.id}>{grid.cells(o)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t(pending ? "orders.loading" : "pilot.lateEmpty")}</TableCell></TableRow>}
        </TableBody>
      </Table>{paged.bar}</CardContent>
  </Card>;
}
