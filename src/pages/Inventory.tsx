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

const fmt = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 4 });
const COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

export default function Inventory() {
  const { data: tenantId } = useTenantId();
  return <InventoryPosition key={tenantId} />;
}
function InventoryPosition() {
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
      const key = row.warehouse_code || row.warehouse_name || "Non affecté";
      values.set(key, (values.get(key) ?? 0) + Number(row.stock_value));
    }
    return [...values].map(([name, value]) => ({ name, value }));
  }, [data.position]);
  const cards = [
    { label: "Articles suivis", value: data.items, icon: Package, detail: warehouseId ? "dans ce dépôt" : "articles stockés actifs" },
    { label: "Valeur du stock", value: fmt(data.value), icon: TrendingUp, detail: currency },
    { label: "Alertes stock bas", value: data.alerts.length, icon: AlertTriangle, detail: `${data.outOfStock} en rupture` },
    { label: "Entrées du mois", value: data.inbound, icon: ArrowDownLeft, detail: "mouvements à ce jour" },
    { label: "Sorties du mois", value: data.outbound, icon: ArrowUpRight, detail: "mouvements à ce jour" },
    { label: "Transferts du mois", value: data.transfers, icon: ArrowLeftRight, detail: data.unlinkedTransferMovements ? `${data.unlinkedTransferMovements} mouvement(s) ancien(s) non rapproché(s)` : "transferts identifiés" },
    { label: "Ajustements du mois", value: data.adjustments, icon: ClipboardEdit, detail: "ajustements et écarts" },
    { label: "Comptages historiques ouverts", value: data.openCounts, icon: ClipboardCheck, detail: "campagnes : voir Transactions" },
  ];
  return <PageShell>
    <Breadcrumb items={[{ label: "Stocks" }, { label: "Vue d’ensemble" }]} />
    <PageHeader title="Vue d’ensemble des stocks" actions={<div className="flex flex-wrap gap-2">
      <Button variant="outline" asChild><Link to="/inventory/master-data">Articles et dépôts</Link></Button>
      <Button asChild><Link to="/inventory/transactions">Mouvements</Link></Button>
      {access?.permissions.includes("inventory.count") && <Button variant="outline" asChild><Link to="/inventory/transactions?tab=campaigns">Inventorier</Link></Button>}
    </div>} />
    <GuidanceBanner title="Suivre le stock" description="Préparez les articles et dépôts, puis enregistrez les réceptions et livraisons depuis leurs pièces. Les ajustements sont motivés ; les campagnes d’inventaire se préparent et se valident dans Transactions." />
    <div className="flex max-w-sm flex-col gap-2"><Label htmlFor="stock-depot">Dépôt</Label>
      <Select value={warehouseId || "all"} onValueChange={(value) => setWarehouseId(value === "all" ? "" : value)}>
        <SelectTrigger id="stock-depot"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>
          <SelectItem value="all">Tous les dépôts</SelectItem>
          {(warehouses.data ?? []).map((warehouse) => <SelectItem key={warehouse.id} value={warehouse.id}>{warehouse.code} · {warehouse.name}</SelectItem>)}
        </SelectGroup></SelectContent>
      </Select>
    </div>
    {failed.length ? <Alert variant="destructive"><AlertDescription>Les indicateurs ne peuvent pas être calculés : {failed[0].error?.message} <Button variant="outline" onClick={() => void Promise.all(failed.map((query) => query.refetch()))}>Réessayer</Button></AlertDescription></Alert>
      : loading ? <div role="status" aria-label="Chargement des stocks" className="grid grid-cols-2 gap-3 lg:grid-cols-4">{cards.map((card) => <Skeleton key={card.label} className="h-28" />)}</div>
        : !currency ? <Alert variant="destructive"><AlertDescription>La devise de la société est indisponible. <Button variant="outline" onClick={() => void company.refetch()}>Réessayer</Button></AlertDescription></Alert>
          : <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{cards.map((card) => <Card key={card.label} className="min-w-0"><CardContent className="flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2"><span className="text-sm text-muted-foreground">{card.label}</span><card.icon className="size-4 shrink-0 text-primary" /></div>
              <p className="break-words text-xl font-semibold tabular-nums">{card.value}</p><p className="text-xs text-muted-foreground">{card.detail}</p>
            </CardContent></Card>)}</div>
            <div className="grid min-w-0 gap-4 lg:grid-cols-2">
              <Card className="min-w-0"><CardHeader><CardTitle className="text-base">Valeur par dépôt ({currency})</CardTitle></CardHeader><CardContent>
                {!byWarehouse.length ? <p className="text-sm text-muted-foreground">Aucune position de stock.</p>
                  : byWarehouse.some((row) => row.value < 0) ? <ul className="flex flex-col gap-2">{byWarehouse.map((row) => <li key={row.name}>{row.name} : {fmt(row.value)} {currency}</li>)}</ul>
                    : <div className="h-56"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={byWarehouse} dataKey="value" nameKey="name" outerRadius={75} labelLine={false}>
                      {byWarehouse.map((_, index) => <Cell key={index} fill={COLORS[index % COLORS.length]} />)}
                    </Pie><Tooltip formatter={(value: number) => `${fmt(value)} ${currency}`} /></PieChart></ResponsiveContainer></div>}
              </CardContent></Card>
              <Card className="min-w-0"><CardHeader><CardTitle className="text-base">Articles sous leur seuil</CardTitle></CardHeader><CardContent className="p-0">
                {!data.alerts.length ? <p className="p-4 text-sm text-muted-foreground">Aucun article sous son seuil pour ce périmètre.</p>
                  : <Table aria-label="Articles sous le seuil" mobileColumns={[{ label: "Article", kind: "primary", wide: true }, { label: "Disponible" }, { label: "Seuil article" }, { label: "État" }]}>
                    <TableHeader><TableRow>{["Article", "Disponible", "Seuil article", "État"].map((label) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
                    <TableBody>{data.alerts.slice(0, 10).map((row) => <TableRow key={row.item_id}>
                      <TableCell>{row.code} · {row.name}</TableCell><TableCell>{fmt(row.quantity_on_hand)} {row.unit}</TableCell><TableCell>{fmt(row.threshold)} {row.unit}</TableCell>
                      <TableCell><Badge variant="outline">{row.quantity_on_hand <= 0 ? "Rupture" : "Bas"}</Badge></TableCell>
                    </TableRow>)}</TableBody>
                  </Table>}
                {data.alerts.length > 10 && <p className="p-3 text-xs text-muted-foreground">10 articles affichés sur {data.alerts.length}.</p>}
              </CardContent></Card>
            </div>
          </>}
  </PageShell>;
}
