import { lazy, Suspense } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButtons } from "@/components/ExportButtons";
import { MaintenanceIndicators } from "@/components/maintenance/MaintenanceIndicators";
import { ListTruncated, MaintenancePage, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceOrders } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, personName, PRIORITY_LABEL } from "@/lib/maintenance";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
const MaintenanceTrends = lazy(() => import("@/components/maintenance/MaintenanceTrends"));
const TechnicianHoursReport = lazy(() => import("@/components/maintenance/MaintenanceTechnicians").then((m) => ({ default: m.TechnicianHoursReport })));

export default function MaintenanceReporting() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  return <MaintenancePage title={tr("maintenance:reporting.rapports_de_maintenance")}
    description={tr("maintenance:reporting.indicateurs_carnet_respect_du_preventif_mttr")}>
    {({ tenantId, setup }) => <div className="space-y-4">
      {setup.permissions["maintenance.reports"] === true
        ? <>
          <MaintenanceIndicators tenantId={tenantId} canExport={setup.permissions["maintenance.export"] === true} />
          <Suspense fallback={null}><MaintenanceTrends tenantId={tenantId} canExport={setup.permissions["maintenance.export"] === true} /></Suspense>
          <Suspense fallback={null}><TechnicianHoursReport tenantId={tenantId} canExport={setup.permissions["maintenance.export"] === true} /></Suspense>
        </>
        : <p className="text-sm text-muted-foreground">{tr("maintenance:reporting.indicateurs_couts_et_fiabilite_droit")}</p>}
      <Report tenantId={tenantId} canExport={setup.permissions["maintenance.export"] === true} />
    </div>}
  </MaintenancePage>;
}

function Report({ tenantId, canExport }: { tenantId: string; canExport: boolean }) {
  const orders = useMaintenanceOrders(tenantId);
  const rows = (orders.data?.rows ?? []).map((o) => ({
    numero: o.number, objet: o.title, equipement: `${o.equipment_code} — ${o.equipment_name}`, statut: ORDER_STATUS_LABEL[o.status],
    priorite: PRIORITY_LABEL[o.priority], heures_prevues: Number(o.planned_hours), heures_reelles: Number(o.actual_hours),
    pieces_xof: Number(o.parts_value), cree_par: personName(o.created_by_name),
  }));
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:reporting.ordres_de_travail")}</CardTitle>
      <ExportButtons label={tr("maintenance:reporting.exporter_les_ordres")} rows={rows} filename="ordres-maintenance" disabled={!canExport} columns={[
        { key: "numero", header: "N°" }, { key: "objet", header: tr("maintenance:messages.objet") }, { key: "equipement", header: tr("maintenance:messages.equipement") },
        { key: "statut", header: tr("maintenance:messages.statut") }, { key: "priorite", header: tr("maintenance:messages.priorite") }, { key: "heures_prevues", header: tr("maintenance:messages.heures_prevues") },
        { key: "heures_reelles", header: tr("maintenance:messages.heures_reelles") }, { key: "pieces_xof", header: tr("maintenance:messages.pieces_xof") }, { key: "cree_par", header: tr("maintenance:messages.cree_par") },
      ]} />
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {orders.error && <p role="alert" className="text-sm text-destructive">{orders.error.message}</p>}
      <ListTruncated lists={[orders.data]} />
      <Table aria-label={tr("maintenance:reporting.ordres_de_travail")} mobileColumns={[{ label: tr("maintenance:reporting.n"), kind: "primary" }, { label: tr("maintenance:reporting.equipement") }, { label: tr("maintenance:reporting.statut") }, { label: tr("maintenance:reporting.prevu") }, { label: tr("maintenance:reporting.reel") }, { label: tr("maintenance:reporting.pieces_xof") }]}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:reporting.n")}</TableHead><TableHead>{tr("maintenance:reporting.equipement")}</TableHead><TableHead>{tr("maintenance:reporting.statut")}</TableHead>
          <TableHead className="md:text-right">{tr("maintenance:reporting.prevu")}</TableHead><TableHead className="md:text-right">{tr("maintenance:reporting.reel")}</TableHead>
          <TableHead className="md:text-right">{tr("maintenance:reporting.pieces_xof")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {(orders.data?.rows ?? []).map((o) => <TableRow key={o.id}>
            <TableCell className="font-mono text-xs">{o.number}</TableCell><TableCell>{o.equipment_code}</TableCell>
            <TableCell>{ORDER_STATUS_LABEL[o.status]}</TableCell>
            <TableCell className="md:text-right">{formatHours(o.planned_hours)}</TableCell>
            <TableCell className="md:text-right">{formatHours(o.actual_hours)}</TableCell>
            <TableCell className="md:text-right">{formatMoney(o.parts_value)}</TableCell>
          </TableRow>)}
          {orders.data?.rows.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{tr("maintenance:reporting.aucun_ordre")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
  </Card>;
}
