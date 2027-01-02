import { lazy, Suspense } from "react";
import { TrendsWait } from "@/components/maintenance/reliability/TrendsWait";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButtons } from "@/components/ExportButtons";
import { CostsReport, PeriodKpis, ReliabilityReport, useReportPeriod } from "@/components/maintenance/MaintenanceIndicators";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSearchParams } from "react-router-dom";
import { ListTruncated, MaintenancePage, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceOrders } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, personName, PRIORITY_LABEL, type MaintenanceSetup, type MaintenanceOrderSummary } from "@/lib/maintenance";

import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
const WorkIndicators = lazy(() => import("@/components/maintenance/MaintenanceWorkIndicators").then((m) => ({ default: m.WorkIndicators })));
const WaitsReport = lazy(() => import("@/components/maintenance/orders/OrderWaits").then((m) => ({ default: m.WaitsReport })));
const MaintenanceTrends = lazy(() => import("@/components/maintenance/MaintenanceTrends"));
const EquipmentCostsReport = lazy(() => import("@/components/maintenance/reliability/EquipmentCosts").then((m) => ({ default: m.EquipmentCostsReport })));
const TechnicianHoursReport = lazy(() => import("@/components/maintenance/MaintenanceTechnicians").then((m) => ({ default: m.TechnicianHoursReport })));

const UnclaimedReport = lazy(() => import("@/components/maintenance/MaintenanceClaims").then((m) => ({ default: m.UnclaimedReport })));
const MaintenanceWarranties = lazy(() => import("@/components/maintenance/MaintenanceWarranties").then((m) => ({ default: m.MaintenanceWarranties })));

const TABS = ["costs", "work", "reliability", "technicians", "warranties", "orders"] as const;

export default function MaintenanceReporting() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  return <MaintenancePage title={tr("maintenance:reporting.rapports_de_maintenance")}
    description={tr("maintenance:reporting.indicateurs_carnet_respect_du_preventif_mttr")}>
    {({ tenantId, setup }) => setup.permissions["maintenance.reports"] === true
      ? <Reports tenantId={tenantId} setup={setup} canExport={setup.permissions["maintenance.export"] === true} />
      : <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{tr("maintenance:reporting.indicateurs_couts_et_fiabilite_droit")}</p>
        <Report tenantId={tenantId} canExport={setup.permissions["maintenance.export"] === true} />
      </div>}
  </MaintenancePage>;
}

/**
 * Un rapport par onglet (R5), au lieu de six blocs empilés. La période et les indicateurs restent au-dessus : ils
 * valent pour les onglets Coûts et Fiabilité, et ne se perdent pas en changeant d'onglet.
 */
function Reports({ tenantId, setup, canExport }: { tenantId: string; setup: MaintenanceSetup; canExport: boolean }) {
  const period = useReportPeriod();
  const [params, setParams] = useSearchParams();
  // « Tendances » n'est plus un onglet : chaque évolution est dans le rapport de son sujet. Un ancien lien mène au premier.
  const asked = params.get("tab") === "trends" ? "work" : params.get("tab");
  const tab = (TABS as readonly string[]).includes(asked ?? "") ? asked! : "costs";
  // Les autres paramètres (?from=&to= d'une tuile du tableau de bord) sont conservés.
  const change = (value: string) => setParams((prev) => { const next = new URLSearchParams(prev); next.set("tab", value); return next; }, { replace: true });
  return <div className="space-y-4">
    <PeriodKpis tenantId={tenantId} period={period} />
    <Tabs value={tab} onValueChange={change}>
      <TabsList>
        {TABS.map((t) => <TabsTrigger key={t} value={t}>{tr(`maintenance:reporting.tab_${t}`)}</TabsTrigger>)}
      </TabsList>
      <TabsContent value="costs" className="space-y-4"><Suspense fallback={<TrendsWait cards={1} title />}><MaintenanceTrends tenantId={tenantId} topic="costs" canExport={canExport} /></Suspense>
        <CostsReport tenantId={tenantId} period={period} canExport={canExport} />
        <Suspense fallback={null}><EquipmentCostsReport tenantId={tenantId} period={period} canExport={canExport} /></Suspense></TabsContent>
      <TabsContent value="work" className="space-y-4"><Suspense fallback={null}><WorkIndicators tenantId={tenantId} period={period} canExport={canExport}
        trends={<MaintenanceTrends tenantId={tenantId} topic="work" canExport={canExport} />} /></Suspense>
        <Suspense fallback={null}><WaitsReport tenantId={tenantId} period={period} canExport={canExport} /></Suspense></TabsContent>
      <TabsContent value="reliability" className="space-y-4"><Suspense fallback={<TrendsWait cards={4} title />}><MaintenanceTrends tenantId={tenantId} topic="reliability" canExport={canExport} /></Suspense>
        <ReliabilityReport tenantId={tenantId} period={period} canExport={canExport} /></TabsContent>
      <TabsContent value="technicians"><Suspense fallback={null}><TechnicianHoursReport tenantId={tenantId} canExport={canExport} /></Suspense></TabsContent>
      <TabsContent value="warranties"><Suspense fallback={null}><div className="space-y-4"><MaintenanceWarranties tenantId={tenantId} setup={setup} mode="report" />
        <UnclaimedReport tenantId={tenantId} setup={setup} /></div></Suspense></TabsContent>
      <TabsContent value="orders"><Report tenantId={tenantId} canExport={canExport} /></TabsContent>
    </Tabs>
  </div>;
}

function Report({ tenantId, canExport }: { tenantId: string; canExport: boolean }) {
  const currency = useTenantCurrency();
  const orders = useMaintenanceOrders(tenantId);
  const grid = useGrid<MaintenanceOrderSummary>("report-orders", [
    { key: "number", label: tr("maintenance:reporting.n"), kind: "primary", text: (o) => o.number, cellClassName: "font-mono text-xs", cell: (o) => <>{o.number}</> },
    { key: "equipment", label: tr("maintenance:reporting.equipement"), text: (o) => o.equipment_code, cell: (o) => <>{o.equipment_code}</> },
    { key: "status", label: tr("maintenance:reporting.statut"), filter: "values", text: (o) => ORDER_STATUS_LABEL[o.status], cell: (o) => <>{ORDER_STATUS_LABEL[o.status]}</> },
    { key: "planned", label: tr("maintenance:reporting.prevu"), text: (o) => formatHours(o.planned_hours), sort: (o) => Number(o.planned_hours), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <>{formatHours(o.planned_hours)}</> },
    { key: "actual", label: tr("maintenance:reporting.reel"), text: (o) => formatHours(o.actual_hours), sort: (o) => Number(o.actual_hours), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <>{formatHours(o.actual_hours)}</> },
    { key: "parts", label: tr("maintenance:reporting.pieces_xof", { currency }), text: (o) => formatMoney(o.parts_value), sort: (o) => Number(o.parts_value), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <>{formatMoney(o.parts_value)}</> },
  ], orders.data?.rows ?? []);
  const paged = usePaged(grid.rows);
  const rows = grid.rows.map((o) => ({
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
        { key: "heures_reelles", header: tr("maintenance:messages.heures_reelles") }, { key: "pieces_xof", header: tr("maintenance:messages.pieces_xof", { currency }) }, { key: "cree_par", header: tr("maintenance:messages.cree_par") },
      ]} />
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {orders.error && <p role="alert" className="text-sm text-destructive">{orders.error.message}</p>}
      <ListTruncated lists={[orders.data]} />
      <GridStatus grid={grid} />
      {paged.search}
      <Table aria-label={tr("maintenance:reporting.ordres_de_travail")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {paged.rows.map((o) => <TableRow key={o.id}>{grid.cells(o)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {orders.data?.rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:reporting.aucun_ordre")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {paged.bar}
    </CardContent>
  </Card>;
}
