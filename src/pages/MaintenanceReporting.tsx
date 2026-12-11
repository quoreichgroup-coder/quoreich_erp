import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButtons } from "@/components/ExportButtons";
import { MaintenanceIndicators } from "@/components/maintenance/MaintenanceIndicators";
import { MaintenancePage, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceOrders } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, PRIORITY_LABEL } from "@/lib/maintenance";

export default function MaintenanceReporting() {
  return <MaintenancePage title="Rapports de maintenance"
    description="Indicateurs (carnet, respect du préventif, MTTR, MTBF, disponibilité), coûts prévus et réels par ordre, fiabilité et Pareto des défaillances, puis la liste des ordres.">
    {({ tenantId, setup }) => <div className="space-y-4">
      {setup.permissions["maintenance.reports"] === true
        ? <MaintenanceIndicators tenantId={tenantId} canExport={setup.permissions["maintenance.export"] === true} />
        : <p className="text-sm text-muted-foreground">Indicateurs, coûts et fiabilité : droit « maintenance.reports » requis.</p>}
      <Report tenantId={tenantId} canExport={setup.permissions["maintenance.export"] === true} />
    </div>}
  </MaintenancePage>;
}

function Report({ tenantId, canExport }: { tenantId: string; canExport: boolean }) {
  const orders = useMaintenanceOrders(tenantId);
  const rows = (orders.data ?? []).map((o) => ({
    numero: o.number, objet: o.title, equipement: `${o.equipment_code} — ${o.equipment_name}`, statut: ORDER_STATUS_LABEL[o.status],
    priorite: PRIORITY_LABEL[o.priority], heures_prevues: Number(o.planned_hours), heures_reelles: Number(o.actual_hours),
    pieces_xof: Number(o.parts_value), cree_par: o.created_by_name,
  }));
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle>Ordres de travail</CardTitle>
      <ExportButtons label="Exporter les ordres" rows={rows} filename="ordres-maintenance" disabled={!canExport} columns={[
        { key: "numero", header: "N°" }, { key: "objet", header: "Objet" }, { key: "equipement", header: "Équipement" },
        { key: "statut", header: "Statut" }, { key: "priorite", header: "Priorité" }, { key: "heures_prevues", header: "Heures prévues" },
        { key: "heures_reelles", header: "Heures réelles" }, { key: "pieces_xof", header: "Pièces (XOF)" }, { key: "cree_par", header: "Créé par" },
      ]} />
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {orders.error && <p role="alert" className="text-sm text-destructive">{orders.error.message}</p>}
      <Table aria-label="Ordres de travail">
        <TableHeader><TableRow><TableHead>N°</TableHead><TableHead>Équipement</TableHead><TableHead>Statut</TableHead>
          <TableHead className="text-right">Prévu</TableHead><TableHead className="text-right">Réel</TableHead>
          <TableHead className="text-right">Pièces (XOF)</TableHead></TableRow></TableHeader>
        <TableBody>
          {(orders.data ?? []).map((o) => <TableRow key={o.id}>
            <TableCell className="font-mono text-xs">{o.number}</TableCell><TableCell>{o.equipment_code}</TableCell>
            <TableCell>{ORDER_STATUS_LABEL[o.status]}</TableCell>
            <TableCell className="text-right">{formatHours(o.planned_hours)}</TableCell>
            <TableCell className="text-right">{formatHours(o.actual_hours)}</TableCell>
            <TableCell className="text-right">{formatMoney(o.parts_value)}</TableCell>
          </TableRow>)}
          {orders.data?.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Aucun ordre.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
  </Card>;
}
