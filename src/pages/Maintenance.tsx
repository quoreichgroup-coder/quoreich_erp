import { lazy, Suspense } from "react";
import { TrendsWait } from "@/components/maintenance/reliability/TrendsWait";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ListTruncated, MaintenancePage, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceNotifications, useMaintenanceOrders, useMaintenanceRead } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, maintenanceKpis, overdueOrders, type MaintenancePeriodKpis } from "@/lib/maintenance";
import { formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
// Graphiques chargés à part : recharts ne doit pas peser sur le premier écran.
const MaintenanceTrends = lazy(() => import("@/components/maintenance/MaintenanceTrends"));
const OPEN_ORDERS = "/maintenance/transactions?tab=orders&status=draft,released,in_progress";

export default function Maintenance() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  return <MaintenancePage title={tr("maintenance:dashboard.maintenance")}
    description={tr("maintenance:dashboard.module_en_developpement_maintenance_corrective")}
    actions={<Button asChild><Link to="/maintenance/transactions">{tr("maintenance:dashboard.ouvrir_les_transactions")}</Link></Button>}>
    {({ tenantId, setup }) => <Dashboard tenantId={tenantId} today={setup.today} permissions={setup.permissions} />}
  </MaintenancePage>;
}

function Dashboard({ tenantId, today, permissions }: { tenantId: string; today: string; permissions: Record<string, boolean> }) {
  const orders = useMaintenanceOrders(tenantId);
  const notifications = useMaintenanceNotifications(tenantId);
  // Audit M-13 : indicateurs du mois calculés par la base (même calcul que les rapports), plus de cumul sur
  // tout l'historique calculé dans le navigateur.
  const reports = permissions["maintenance.reports"] === true;
  const kpi = useMaintenanceRead<MaintenancePeriodKpis>(tenantId, "read_kpis", { from: `${today.slice(0, 8)}01`, to: today }, reports);
  if (orders.error || notifications.error) {
    return <p role="alert" className="text-sm text-destructive">{(orders.error ?? notifications.error)?.message}</p>;
  }
  const counts = maintenanceKpis(orders.data?.rows ?? [], notifications.data?.rows ?? []);
  const late = overdueOrders(orders.data?.rows ?? [], today);
  const k = kpi.data;
  const na = tr("maintenance:audit.kpi_not_available");
  const pct = (v: number | null | undefined) => (v == null ? na : `${formatNumber(Number(v), { maximumFractionDigits: 1 })} %`);
  // Un indicateur ne mène à une liste que si elle montre exactement les mêmes lignes.
  // Les autres mènent au rapport qui détaille le chiffre, et le lien le dit (`detail`). Les plans en échec restent
  // sans lien : aucun écran ne les liste.
  // Le rapport s'ouvre sur la période des tuiles (le mois en cours) : le chiffre retrouvé est le même.
  const report = `/maintenance/reporting?from=${today.slice(0, 8)}01&to=${today}`;
  const tiles: { key: string; label: string; value: string; to?: string; detail?: string }[] = reports && k ? [
    { key: "backlog", label: tr("maintenance:audit.kpi_backlog"), value: String(k.backlog.orders), to: OPEN_ORDERS },
    { key: "backlog-hours", label: tr("maintenance:audit.kpi_backlog_hours"), value: formatHours(k.backlog.hours), to: OPEN_ORDERS },
    { key: "overdue", label: tr("maintenance:audit.kpi_overdue"), value: String(k.backlog.overdue), to: report, detail: tr("maintenance:charts.tile_report") },
    { key: "new", label: tr("maintenance:audit.kpi_notifications"), value: String(k.open_notifications), to: "/maintenance/transactions?tab=notifications&status=new,qualified" },
    { key: "compliance", label: tr("maintenance:audit.kpi_compliance"), value: pct(k.preventive_compliance_pct), to: report, detail: tr("maintenance:charts.tile_report") },
    { key: "mttr", label: tr("maintenance:audit.kpi_mttr"), value: k.mttr_hours == null ? na : formatHours(k.mttr_hours), to: report, detail: tr("maintenance:charts.tile_report") },
    { key: "availability", label: tr("maintenance:audit.kpi_availability"), value: pct(k.availability_pct), to: report, detail: tr("maintenance:charts.tile_report") },
    { key: "failed-plans", label: tr("maintenance:audit.kpi_failed_plans"), value: String(k.failed_plans ?? 0) },
  ] : [
    { key: "new", label: tr("maintenance:messages.notifications_a_traiter"), value: String(counts.newNotifications), to: "/maintenance/transactions?tab=notifications&status=new" },
    { key: "open", label: tr("maintenance:messages.ordres_a_executer"), value: String(counts.open), to: "/maintenance/transactions?tab=orders&status=draft,released" },
    { key: "progress", label: tr("maintenance:messages.ordres_en_cours"), value: String(counts.inProgress), to: "/maintenance/transactions?tab=orders&status=in_progress" },
  ];
  const loading = orders.isPending || (reports && kpi.isPending);
  return <div className="space-y-4">
    {kpi.error && <p role="alert" className="text-sm text-destructive">{kpi.error.message}</p>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map((t) => <Card key={t.key} data-testid={`kpi-maintenance-${t.key}`}>
        <CardHeader className="pb-1"><CardTitle className="text-sm font-medium text-muted-foreground">{t.label}</CardTitle></CardHeader>
        <CardContent className="text-2xl font-semibold">{loading ? "…" : t.to
          ? <Link to={t.to} aria-label={`${t.label} : ${t.value}${t.detail ? `. ${t.detail}` : ""}`} className="inline-block min-w-11 rounded-sm underline decoration-1 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11">{t.value}</Link>
          : t.value}</CardContent>
      </Card>)}
    </div>
    {reports && <p className="text-xs text-muted-foreground" data-testid="kpi-maintenance-period">{tr("maintenance:charts.tiles_period")}</p>}
    {!reports && <p className="text-xs text-muted-foreground">{tr("maintenance:audit.kpi_reports_right")}</p>}
    {reports && <Suspense fallback={<TrendsWait cards={4} title />}><MaintenanceTrends tenantId={tenantId} topic="dashboard" /></Suspense>}
    <ListTruncated lists={[orders.data, notifications.data]} />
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
