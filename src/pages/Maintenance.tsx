import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MaintenancePage, formatDate, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceNotifications, useMaintenanceOrders } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, maintenanceKpis, overdueOrders } from "@/lib/maintenance";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
export default function Maintenance() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  return <MaintenancePage title={tr("maintenance:dashboard.maintenance")}
    description={tr("maintenance:dashboard.module_en_developpement_maintenance_corrective")}
    actions={<Button asChild><Link to="/maintenance/transactions">{tr("maintenance:dashboard.ouvrir_les_transactions")}</Link></Button>}>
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
    { key: "new", label: tr("maintenance:messages.notifications_a_traiter"), value: String(kpis.newNotifications) },
    { key: "open", label: tr("maintenance:messages.ordres_a_executer"), value: String(kpis.open) },
    { key: "progress", label: tr("maintenance:messages.ordres_en_cours"), value: String(kpis.inProgress) },
    { key: "closed", label: tr("maintenance:messages.ordres_clotures"), value: String(kpis.closed) },
    { key: "hours", label: tr("maintenance:messages.heures_reelles"), value: formatHours(kpis.hours) },
    { key: "parts", label: tr("maintenance:messages.pieces_consommees_xof"), value: formatMoney(kpis.partsValue) },
  ];
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tiles.map((t) => <Card key={t.key} data-testid={`kpi-maintenance-${t.key}`}>
        <CardHeader className="pb-1"><CardTitle className="text-sm font-medium text-muted-foreground">{t.label}</CardTitle></CardHeader>
        <CardContent className="text-2xl font-semibold">{orders.isPending ? "…" : t.value}</CardContent>
      </Card>)}
    </div>
    <Card>
      <CardHeader><CardTitle>{tr("maintenance:dashboard.ordres_en_retard")}</CardTitle></CardHeader>
      <CardContent>
        {late.length === 0 ? <p className="text-sm text-muted-foreground">{tr("maintenance:dashboard.aucun_ordre_dont_le_debut_prevu_est_depasse")}</p>
          : <ul className="space-y-1 text-sm">{late.map((o) => <li key={o.id}>
            <Link className="underline" to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link> · {o.equipment_code} ·
            {` ${ORDER_STATUS_LABEL[o.status]}`} {tr("maintenance:dashboard.debut_prevu")} {formatDate(o.planned_start)}</li>)}</ul>}
      </CardContent>
    </Card>
  </div>;
}
