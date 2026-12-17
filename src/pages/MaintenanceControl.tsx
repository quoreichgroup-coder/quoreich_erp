import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MaintenancePage, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceNotifications, useMaintenanceOrders } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, hourVariances, overdueOrders } from "@/lib/maintenance";

export default function MaintenanceControl() {
  return <MaintenancePage title="Contrôle de la maintenance"
    description="Points à surveiller : ordres en retard, notifications non traitées, écarts entre heures prévues et réelles.">
    {({ tenantId, setup }) => <Controls tenantId={tenantId} today={setup.today} secondPerson={setup.settings.release_second_person} />}
  </MaintenancePage>;
}

function Controls({ tenantId, today, secondPerson }: { tenantId: string; today: string; secondPerson: boolean }) {
  const orders = useMaintenanceOrders(tenantId);
  const notifications = useMaintenanceNotifications(tenantId);
  const late = overdueOrders(orders.data ?? [], today);
  const waiting = (notifications.data ?? []).filter((n) => n.status === "new");
  const variances = hourVariances(orders.data ?? []).filter((o) => o.variance !== 0);
  const link = (id: string, label: string) => <Link className="underline" to={`/maintenance/transactions?tab=orders&order=${id}`}>{label}</Link>;
  return <div className="grid gap-4 lg:grid-cols-2">
    {(orders.error || notifications.error) && <p role="alert" className="text-sm text-destructive lg:col-span-2">
      {(orders.error ?? notifications.error)?.message}</p>}
    <Card><CardHeader><CardTitle>Séparation des tâches</CardTitle></CardHeader>
      <CardContent className="text-sm">{secondPerson
        ? "Active : l'auteur d'un ordre ne peut pas le libérer."
        : "Désactivée : l'auteur d'un ordre peut le libérer. Réactivez-la dans les paramètres."}</CardContent></Card>
    <Card><CardHeader><CardTitle>Notifications non traitées ({waiting.length})</CardTitle></CardHeader>
      <CardContent><ul className="space-y-1 text-sm">{waiting.map((n) => <li key={n.id}>{n.number} · {n.equipment_code} · {n.title}</li>)}
        {waiting.length === 0 && <li className="text-muted-foreground">Aucune.</li>}</ul></CardContent></Card>
    <Card><CardHeader><CardTitle>Ordres en retard ({late.length})</CardTitle></CardHeader>
      <CardContent><ul className="space-y-1 text-sm">{late.map((o) => <li key={o.id}>{link(o.id, o.number)} · {ORDER_STATUS_LABEL[o.status]} ·
        début prévu {formatDate(o.planned_start)}</li>)}
        {late.length === 0 && <li className="text-muted-foreground">Aucun.</li>}</ul></CardContent></Card>
    <Card><CardHeader><CardTitle>Écarts d'heures des ordres clôturés</CardTitle></CardHeader>
      <CardContent><ul className="space-y-1 text-sm">{variances.map((o) => <li key={o.id}>{link(o.id, o.number)} · prévu {formatHours(o.planned_hours)} ·
        réel {formatHours(o.actual_hours)} · écart {o.variance > 0 ? "+" : ""}{formatHours(o.variance)}</li>)}
        {variances.length === 0 && <li className="text-muted-foreground">Aucun écart.</li>}</ul></CardContent></Card>
  </div>;
}
