import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Package, AlertTriangle, TrendingUp, ArrowDownLeft, ArrowUpRight, ClipboardCheck, ArrowLeftRight, ClipboardEdit } from "lucide-react";
import { ResponsiveContainer, Tooltip, PieChart, Pie, Cell } from "recharts";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useStockValuation, useStockMovements, useWarehouses, useInventoryCounts, useItems } from "@/hooks/use-inventory-data";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { useMyAccess } from "@/hooks/use-my-access";
import { inventoryDashboard } from "@/lib/inventory-dashboard";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 4 });
const COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

export default function Inventory() {
  const { data: tenantId } = useTenantId();
  return <InventoryPosition key={tenantId} />;
}
function InventoryPosition() {
  useTranslation("inventory");
  const [warehouseId, setWarehouseId] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const items = useItems();
  const valuation = useStockValuation();
  const warehouses = useWarehouses();
  const movements = useStockMovements({ from: `${today.slice(0, 7)}-01`, to: today, ...(warehouseId ? { warehouseId } : {}) });
  const counts = useInventoryCounts();
  const company = useTenantInfo();
  const { data: access } = useMyAccess();
  const currency = company.data?.currency;
  const queries = [items, valuation, warehouses, movements, counts, company];
  const failed = queries.filter((query) => query.isError);
  const loading = queries.some((query) => query.isPending);
  const data = useMemo(() => inventoryDashboard({
    warehouseId, today, valuation: valuation.data ?? [], movements: movements.data ?? [],
    counts: (counts.data ?? []).map((row) => ({ status: String(row.status), warehouse_id: row.warehouse_id as string | null })),
    alerts: (items.data ?? []).filter((row) => row.status === "active" && (row.item_type ?? "stock") === "stock").map((row) => ({
      item_id: row.id, code: row.code, name: row.name, unit: row.unit,
      quantity_on_hand: Number(row.quantity_on_hand), threshold: Number(row.safety_stock || row.reorder_level || 0),
    })),
  }), [warehouseId, today, valuation.data, movements.data, counts.data, items.data]);
  const byWarehouse = useMemo(() => {
    const values = new Map<string, number>();
    for (const row of data.position) {
      const key = row.warehouse_code || row.warehouse_name || "";
      values.set(key, (values.get(key) ?? 0) + Number(row.stock_value));
    }
    return [...values].map(([name, value]) => ({ name, value }));
  }, [data.position]);
  // Libellé du stock sans dépôt résolu au rendu : il suit la langue choisie.
  const byWarehouseShown = byWarehouse.map((row) => ({ ...row, name: row.name || tr("inventory:dashboard.unassigned") }));
  const cards = [
    { label: tr("inventory:dashboard.items"), value: data.items, icon: Package, detail: warehouseId ? tr("inventory:dashboard.in_depot") : tr("inventory:dashboard.active_items") },
    { label: tr("inventory:dashboard.value"), value: fmt(data.value), icon: TrendingUp, detail: currency },
    { label: tr("inventory:control.low_stock"), value: data.alerts.length, icon: AlertTriangle, detail: tr("inventory:dashboard.out_count", { count: data.outOfStock }) },
    { label: tr("inventory:dashboard.inbound"), value: data.inbound, icon: ArrowDownLeft, detail: tr("inventory:dashboard.to_date") },
    { label: tr("inventory:dashboard.outbound"), value: data.outbound, icon: ArrowUpRight, detail: tr("inventory:dashboard.to_date") },
    { label: tr("inventory:dashboard.transfers"), value: data.transfers, icon: ArrowLeftRight, detail: data.unlinkedTransferMovements ? tr("inventory:dashboard.unlinked", { count: data.unlinkedTransferMovements }) : tr("inventory:dashboard.identified") },
    { label: tr("inventory:dashboard.adjustments"), value: data.adjustments, icon: ClipboardEdit, detail: tr("inventory:dashboard.adjustments_detail") },
    { label: tr("inventory:dashboard.open_counts"), value: data.openCounts, icon: ClipboardCheck, detail: tr("inventory:dashboard.campaigns_hint") },
  ];
  return <PageShell>
    <Breadcrumb items={[{ label: tr("inventory:control.bc_stocks") }, { label: tr("inventory:dashboard.bc_overview") }]} />
    <PageHeader title={tr("inventory:dashboard.title")} actions={<div className="flex flex-wrap gap-2">
      <Button variant="outline" asChild><Link to="/inventory/master-data">{tr("inventory:dashboard.items_depots")}</Link></Button>
      <Button asChild><Link to="/inventory/transactions">{tr("inventory:dashboard.movements")}</Link></Button>
      {access?.permissions.includes("inventory.count") && <Button variant="outline" asChild><Link to="/inventory/transactions?tab=campaigns">{tr("inventory:dashboard.count")}</Link></Button>}
    </div>} />
    <GuidanceBanner title={tr("inventory:dashboard.banner_title")} description={tr("inventory:dashboard.banner")} />
    <div className="flex max-w-sm flex-col gap-2"><Label htmlFor="stock-depot">{tr("inventory:dashboard.depot")}</Label>
      <Select value={warehouseId || "all"} onValueChange={(value) => setWarehouseId(value === "all" ? "" : value)}>
        <SelectTrigger id="stock-depot"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>
          <SelectItem value="all">{tr("inventory:dashboard.all_depots")}</SelectItem>
          {(warehouses.data ?? []).map((warehouse) => <SelectItem key={warehouse.id} value={warehouse.id}>{warehouse.code} · {warehouse.name}</SelectItem>)}
        </SelectGroup></SelectContent>
      </Select>
    </div>
    {failed.length ? <Alert variant="destructive"><AlertDescription>{tr("inventory:dashboard.kpi_error", { message: failed[0].error?.message ?? "" })} <Button variant="outline" onClick={() => void Promise.all(failed.map((query) => query.refetch()))}>{tr("inventory:control.retry")}</Button></AlertDescription></Alert>
      : loading ? <div role="status" aria-label={tr("inventory:dashboard.loading")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">{cards.map((card) => <Skeleton key={card.label} className="h-28" />)}</div>
        : !currency ? <Alert variant="destructive"><AlertDescription>{tr("inventory:dashboard.no_currency")} <Button variant="outline" onClick={() => void company.refetch()}>{tr("inventory:control.retry")}</Button></AlertDescription></Alert>
          : <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{cards.map((card) => <Card key={card.label} className="min-w-0"><CardContent className="flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2"><span className="text-sm text-muted-foreground">{card.label}</span><card.icon className="size-4 shrink-0 text-primary" /></div>
              <p className="break-words text-xl font-semibold tabular-nums">{card.value}</p><p className="text-xs text-muted-foreground">{card.detail}</p>
            </CardContent></Card>)}</div>
            <div className="grid min-w-0 gap-4 lg:grid-cols-2">
              <Card className="min-w-0"><CardHeader><CardTitle className="text-base">{tr("inventory:dashboard.by_depot", { currency })}</CardTitle></CardHeader><CardContent>
                {!byWarehouseShown.length ? <p className="text-sm text-muted-foreground">{tr("inventory:dashboard.no_position")}</p>
                  : byWarehouseShown.some((row) => row.value < 0) ? <ul className="flex flex-col gap-2">{byWarehouseShown.map((row) => <li key={row.name}>{row.name} : {fmt(row.value)} {currency}</li>)}</ul>
                    : <div className="h-56"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={byWarehouseShown} dataKey="value" nameKey="name" outerRadius={75} labelLine={false}>
                      {byWarehouseShown.map((row, index) => <Cell key={index} aria-label={`${row.name} : ${fmt(row.value)} ${currency}`} fill={COLORS[index % COLORS.length]} />)}
                    </Pie><Tooltip formatter={(value: number) => `${fmt(value)} ${currency}`} /></PieChart></ResponsiveContainer></div>}
              </CardContent></Card>
              <Card className="min-w-0"><CardHeader><CardTitle className="text-base">{tr("inventory:dashboard.below")}</CardTitle></CardHeader><CardContent className="p-0">
                {!data.alerts.length ? <p className="p-4 text-sm text-muted-foreground">{tr("inventory:dashboard.none_below")}</p>
                  : <Table aria-label={tr("inventory:dashboard.below_table")} mobileColumns={[{ label: tr("inventory:control.l_item"), kind: "primary", wide: true }, { label: tr("inventory:control.l_available") }, { label: tr("inventory:dashboard.item_threshold") }, { label: tr("inventory:dashboard.state") }]}>
                    <TableHeader><TableRow>{[tr("inventory:control.l_item"), tr("inventory:control.l_available"), tr("inventory:dashboard.item_threshold"), tr("inventory:dashboard.state")].map((label) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
                    <TableBody>{data.alerts.slice(0, 10).map((row) => <TableRow key={row.item_id}>
                      <TableCell>{row.code} · {row.name}</TableCell><TableCell>{fmt(row.quantity_on_hand)} {row.unit}</TableCell><TableCell>{fmt(row.threshold)} {row.unit}</TableCell>
                      <TableCell><Badge variant="outline">{row.quantity_on_hand <= 0 ? tr("inventory:control.out") : tr("inventory:control.low")}</Badge></TableCell>
                    </TableRow>)}</TableBody>
                  </Table>}
                {data.alerts.length > 10 && <p className="p-3 text-xs text-muted-foreground">{tr("inventory:dashboard.shown", { count: data.alerts.length })}</p>}
              </CardContent></Card>
            </div>
          </>}
  </PageShell>;
}
