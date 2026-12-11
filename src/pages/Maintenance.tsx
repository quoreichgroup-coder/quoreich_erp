import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MaintenancePage, formatDate, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceNotifications, useMaintenanceOrders } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, maintenanceKpis, overdueOrders } from "@/lib/maintenance";

export default function Maintenance() {
  return <MaintenancePage title="Maintenance"
    description="Module en développement : maintenance corrective des équipements enregistrés dans Stocks. La maintenance préventive, les arrêts et les coûts viendront dans les tranches suivantes."
    actions={<Button asChild><Link to="/maintenance/transactions">Ouvrir les transactions</Link></Button>}>
    {({ tenantId, setup }) => <Dashboard tenantId={tenantId} today={setup.today} />}
  </MaintenancePage>;
}

function Dashboard({ tenantId, today }: { tenantId: string; today: string }) {
  const orders = useMaintenanceOrders(tenantId);
  const notifications = useMaintenanceNotifications(tenantId);
  if (orders.error || notifications.error) {
    return <p role="alert" className="text-sm text-destructive">{(orders.error ?? notifications.error)?.message}</p>;
  }
  const kpis = maintenanceKpis(orders.data ?? [], notifications.data ?? []);
  const late = overdueOrders(orders.data ?? [], today);
  const tiles = [
    { key: "new", label: "Notifications à traiter", value: String(kpis.newNotifications) },
    { key: "open", label: "Ordres à exécuter", value: String(kpis.open) },
    { key: "progress", label: "Ordres en cours", value: String(kpis.inProgress) },
    { key: "closed", label: "Ordres clôturés", value: String(kpis.closed) },
    { key: "hours", label: "Heures réelles", value: formatHours(kpis.hours) },
    { key: "parts", label: "Pièces consommées (XOF)", value: formatMoney(kpis.partsValue) },
  ];
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tiles.map((t) => <Card key={t.key} data-testid={`kpi-maintenance-${t.key}`}>
        <CardHeader className="pb-1"><CardTitle className="text-sm font-medium text-muted-foreground">{t.label}</CardTitle></CardHeader>
        <CardContent className="text-2xl font-semibold">{orders.isPending ? "…" : t.value}</CardContent>
      </Card>)}
    </div>
    <Card>
      <CardHeader><CardTitle>Ordres en retard</CardTitle></CardHeader>
      <CardContent>
        {late.length === 0 ? <p className="text-sm text-muted-foreground">Aucun ordre dont le début prévu est dépassé.</p>
          : <ul className="space-y-1 text-sm">{late.map((o) => <li key={o.id}>
            <Link className="underline" to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link> · {o.equipment_code} ·
            {` ${ORDER_STATUS_LABEL[o.status]}`} · début prévu {formatDate(o.planned_start)}</li>)}</ul>}
      </CardContent>
    </Card>
  </div>;
}
