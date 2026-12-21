import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MaintenancePage, formatDate, formatHours, ListTruncated } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceNotifications, useMaintenanceOrders } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, hourVariances, overdueOrders } from "@/lib/maintenance";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
export default function MaintenanceControl() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  return <MaintenancePage title={tr("maintenance:control.controle_de_la_maintenance")}
    description={tr("maintenance:control.points_a_surveiller_ordres_en_retard")}>
    {({ tenantId, setup }) => <Controls tenantId={tenantId} today={setup.today} secondPerson={setup.settings.release_second_person} />}
  </MaintenancePage>;
}

function Controls({ tenantId, today, secondPerson }: { tenantId: string; today: string; secondPerson: boolean }) {
  const orders = useMaintenanceOrders(tenantId);
  const notifications = useMaintenanceNotifications(tenantId);
  const late = overdueOrders(orders.data?.rows ?? [], today);
  const waiting = (notifications.data?.rows ?? []).filter((n) => n.status === "new");
  const variances = hourVariances(orders.data?.rows ?? []).filter((o) => o.variance !== 0);
  const link = (id: string, label: string) => <Link className="underline" to={`/maintenance/transactions?tab=orders&order=${id}`}>{label}</Link>;
  return <div className="grid gap-4 lg:grid-cols-2">
    {(orders.error || notifications.error) && <p role="alert" className="text-sm text-destructive lg:col-span-2">
      {(orders.error ?? notifications.error)?.message}</p>}
    <div className="lg:col-span-2"><ListTruncated lists={[orders.data, notifications.data]} /></div>
    <Card><CardHeader><CardTitle>{tr("maintenance:control.separation_des_taches")}</CardTitle></CardHeader>
      <CardContent className="text-sm">{secondPerson
        ? tr("maintenance:control.active_l_auteur_d_un_ordre_ne_peut_pas_le")
        : tr("maintenance:control.desactivee_l_auteur_d_un_ordre_peut_le_liberer")}</CardContent></Card>
    <Card><CardHeader><CardTitle>{tr("maintenance:control.notifications_non_traitees")}{waiting.length})</CardTitle></CardHeader>
      <CardContent><ul className="space-y-1 text-sm">{waiting.map((n) => <li key={n.id}><Link className="underline" to={`/maintenance/transactions?tab=notifications&search=${encodeURIComponent(n.number)}`}>{n.number}</Link> · {n.equipment_code} · {n.title}</li>)}
        {waiting.length === 0 && <li className="text-muted-foreground">{tr("maintenance:control.aucune")}</li>}</ul></CardContent></Card>
    <Card><CardHeader><CardTitle>{tr("maintenance:control.ordres_en_retard")}{late.length})</CardTitle></CardHeader>
      <CardContent><ul className="space-y-1 text-sm">{late.map((o) => <li key={o.id}>{link(o.id, o.number)} · {ORDER_STATUS_LABEL[o.status]} {tr("maintenance:control.debut_prevu")} {formatDate(o.planned_start)}</li>)}
        {late.length === 0 && <li className="text-muted-foreground">{tr("maintenance:control.aucun")}</li>}</ul></CardContent></Card>
    <Card><CardHeader><CardTitle>{tr("maintenance:control.ecarts_d_heures_des_ordres_clotures")}</CardTitle></CardHeader>
      <CardContent><ul className="space-y-1 text-sm">{variances.map((o) => <li key={o.id}>{link(o.id, o.number)} {tr("maintenance:control.prevu")} {formatHours(o.planned_hours)} {tr("maintenance:control.reel")} {formatHours(o.actual_hours)} {tr("maintenance:control.ecart")} {o.variance > 0 ? "+" : ""}{formatHours(o.variance)}</li>)}
        {variances.length === 0 && <li className="text-muted-foreground">{tr("maintenance:control.aucun_ecart")}</li>}</ul></CardContent></Card>
  </div>;
}
