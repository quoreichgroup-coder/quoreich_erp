import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButtons } from "@/components/ExportButtons";
import { FieldSelect, formatDate, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { orNa, timeModelText } from "@/lib/maintenance";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  ORDER_STATUS_LABEL, type MaintenanceCostRow, type MaintenancePeriodKpis, type MaintenanceParetoRow, type MaintenanceReliability,
} from "@/lib/maintenance";
import { formatNumber } from "@/lib/locale-format";

const pct = (n: number) => `${formatNumber(n, { maximumFractionDigits: 1 })} %`;
const PARETO_LABEL = { damage: "Dommages", cause: "Causes", symptom: "Symptômes", object_part: "Parties d'objet" } as const;

/**
 * Indicateurs, coûts et fiabilité (V254) sur une période. Un indicateur sans donnée s'affiche « Non disponible »,
 * jamais 0 : la base rend null quand elle n'a rien pour le calculer.
 */
export function MaintenanceIndicators({ tenantId, canExport }: { tenantId: string; canExport: boolean }) {
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const period = { from, to };
  const kpis = useMaintenanceRead<MaintenancePeriodKpis>(tenantId, "read_kpis", period);
  const costs = useMaintenanceRead<{ orders: MaintenanceCostRow[] }>(tenantId, "read_costs", period);
  const reliability = useMaintenanceRead<MaintenanceReliability>(tenantId, "read_reliability", period);
  const [pareto, setPareto] = useState<keyof typeof PARETO_LABEL>("damage");
  const k = kpis.data;

  const costRows = (costs.data?.orders ?? []).map((o) => ({
    numero: o.number, objet: o.title, equipement: o.equipment_code, statut: ORDER_STATUS_LABEL[o.status],
    main_oeuvre_prevue: Number(o.planned.labour), pieces_prevues: Number(o.planned.parts), services_prevus: Number(o.planned.services),
    total_prevu: Number(o.planned_total), main_oeuvre_reelle: Number(o.actual.labour), pieces_reelles: Number(o.actual.parts),
    services_reels: Number(o.actual.services), total_reel: Number(o.actual_total), ecart: Number(o.variance),
    section: o.analytic_code ?? "", cloture_financiere: o.financially_closed_at ? formatDate(o.financially_closed_at) : "",
  }));

  return <div className="space-y-4">
    <Card>
      <CardContent className="flex flex-wrap items-end gap-3 pt-6">
        <div className="w-44"><TextField id="eam-kpi-from" label="Du" type="date" value={from} onChange={(v) => v && setFrom(v)} /></div>
        <div className="w-44"><TextField id="eam-kpi-to" label="Au" type="date" value={to} onChange={(v) => v && setTo(v)} /></div>
      </CardContent>
    </Card>
    {kpis.error && <p role="alert" className="text-sm text-destructive">{kpis.error.message}</p>}
    {k && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="eam-kpis">
      <Kpi label="Carnet d'ordres" value={`${k.backlog.orders} · ${formatHours(k.backlog.hours)}`} hint={`${k.backlog.overdue} en retard`} />
      <Kpi label="Respect du préventif" value={orNa(k.preventive_compliance_pct, pct)} hint={`${k.preventive_on_time} à temps sur ${k.preventive_due}`} />
      <Kpi label="Part du préventif (heures)" value={orNa(k.preventive_share_pct, pct)} />
      <Kpi label="Disponibilité moyenne" value={orNa(k.availability_pct, pct)} hint={`${k.failures} panne(s)`} />
      <Kpi label="MTTR" value={orNa(k.mttr_hours, formatHours)} hint="Durée moyenne de réparation" />
      <Kpi label="MTBF" value={orNa(k.mtbf_hours, formatHours)} hint="Temps moyen entre pannes" />
      <Kpi label="Notifications et alertes ouvertes" value={`${k.open_notifications} · ${k.open_alerts}`} />
      <Kpi label="Coûts réels / prévus" value={`${formatMoney(k.costs.actual)} / ${formatMoney(k.costs.planned)}`}
        hint={`Engagé : ${formatMoney(k.costs.committed)}`} />
    </div>}

    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>Coûts par ordre</CardTitle>
        <ExportButtons label="Exporter les coûts" rows={costRows} filename="couts-maintenance" disabled={!canExport} columns={[
          { key: "numero", header: "N°" }, { key: "objet", header: "Objet" }, { key: "equipement", header: "Équipement" },
          { key: "statut", header: "Statut" }, { key: "main_oeuvre_prevue", header: "Main-d'œuvre prévue" },
          { key: "pieces_prevues", header: "Pièces prévues" }, { key: "services_prevus", header: "Services prévus" },
          { key: "total_prevu", header: "Total prévu" }, { key: "main_oeuvre_reelle", header: "Main-d'œuvre réelle" },
          { key: "pieces_reelles", header: "Pièces réelles" }, { key: "services_reels", header: "Services réels" },
          { key: "total_reel", header: "Total réel" }, { key: "ecart", header: "Écart" }, { key: "section", header: "Section analytique" },
          { key: "cloture_financiere", header: "Clôture financière" },
        ]} />
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {costs.error && <p role="alert" className="text-sm text-destructive">{costs.error.message}</p>}
        <Table aria-label="Coûts par ordre">
          <TableHeader><TableRow><TableHead>N°</TableHead><TableHead>Équipement</TableHead><TableHead>Statut</TableHead>
            <TableHead className="text-right">Prévu</TableHead><TableHead className="text-right">Réel</TableHead>
            <TableHead className="text-right">Écart</TableHead><TableHead>Clôture financière</TableHead></TableRow></TableHeader>
          <TableBody>
            {(costs.data?.orders ?? []).map((o) => <TableRow key={o.id}>
              <TableCell className="font-mono text-xs">{o.number}</TableCell><TableCell>{o.equipment_code}</TableCell>
              <TableCell>{ORDER_STATUS_LABEL[o.status]}</TableCell>
              <TableCell className="text-right">{formatMoney(o.planned_total)}</TableCell>
              <TableCell className="text-right">{formatMoney(o.actual_total)}</TableCell>
              <TableCell className={`text-right ${Number(o.variance) > 0 ? "text-destructive" : ""}`}>{formatMoney(o.variance)}</TableCell>
              <TableCell>{o.financially_closed_at ? formatDate(o.financially_closed_at) : "—"}</TableCell>
            </TableRow>)}
            {costs.data?.orders.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">
              Aucun ordre sur la période.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <Card>
      <CardHeader><CardTitle>Fiabilité par équipement</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        {reliability.error && <p role="alert" className="text-sm text-destructive">{reliability.error.message}</p>}
        {reliability.data?.time_model && <p className="mb-2 text-xs text-muted-foreground" data-testid="eam-reliability-time-model">
          Disponibilité et MTBF rapportés au temps d'ouverture : {timeModelText(reliability.data.time_model.basis,
            reliability.data.time_model.calendar_code, reliability.data.time_model.hours_per_day)} (« propre » = modèle de l'équipement).</p>}
        <Table aria-label="Fiabilité par équipement">
          <TableHeader><TableRow><TableHead>Équipement</TableHead><TableHead className="text-right">Pannes</TableHead>
            <TableHead className="text-right">Ouverture</TableHead>
            <TableHead className="text-right">Arrêt</TableHead><TableHead className="text-right">MTTR</TableHead>
            <TableHead className="text-right">MTBF</TableHead><TableHead className="text-right">Disponibilité</TableHead>
            <TableHead className="text-right">Risque</TableHead></TableRow></TableHeader>
          <TableBody>
            {(reliability.data?.equipment ?? []).map((e) => <TableRow key={e.equipment_id}>
              <TableCell>{e.equipment_code} — {e.equipment_name}</TableCell>
              <TableCell className="text-right">{e.failures}</TableCell>
              <TableCell className="text-right">{orNa(e.operating_hours ?? null, formatHours)}
                {e.time_model === "equipment" && <span className="ml-1 text-xs text-muted-foreground">(propre)</span>}</TableCell>
              <TableCell className="text-right">{formatHours(e.downtime_hours)}</TableCell>
              <TableCell className="text-right">{orNa(e.mttr_hours, formatHours)}</TableCell>
              <TableCell className="text-right">{orNa(e.mtbf_hours, formatHours)}</TableCell>
              <TableCell className="text-right">{orNa(e.availability_pct, pct)}</TableCell>
              <TableCell className="text-right">{e.risk_score ?? "—"}</TableCell>
            </TableRow>)}
            {reliability.data?.equipment.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">
              Aucun équipement décrit en maintenance.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    {reliability.data && <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>Pareto des défaillances</CardTitle>
        <div className="w-48"><FieldSelect id="eam-pareto-kind" label="Classer par" value={pareto}
          onChange={(v) => setPareto(v as keyof typeof PARETO_LABEL)}
          options={Object.entries(PARETO_LABEL).map(([value, label]) => ({ value, label }))} /></div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <ParetoTable rows={reliability.data.pareto[pareto]} />
        {reliability.data.pareto.unqualified > 0 && <p className="mt-2 text-xs text-muted-foreground">
          {reliability.data.pareto.unqualified} notification(s) sans cause ni dommage ne sont pas classées.</p>}
      </CardContent>
    </Card>}
  </div>;
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <Card><CardContent className="pt-4">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-lg font-semibold">{value}</p>
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
  </CardContent></Card>;
}

function ParetoTable({ rows }: { rows: MaintenanceParetoRow[] }) {
  return <Table aria-label="Pareto des défaillances">
    <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Libellé</TableHead><TableHead className="text-right">Événements</TableHead>
      <TableHead className="text-right">Heures d'arrêt</TableHead><TableHead className="text-right">Cumul</TableHead></TableRow></TableHeader>
    <TableBody>
      {rows.map((r) => <TableRow key={r.code}>
        <TableCell className="font-mono text-xs">{r.code}</TableCell><TableCell>{r.label}</TableCell>
        <TableCell className="text-right">{r.events}</TableCell><TableCell className="text-right">{formatHours(r.hours)}</TableCell>
        <TableCell className="text-right">{pct(Number(r.cumulative_pct))}</TableCell>
      </TableRow>)}
      {rows.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Aucune défaillance qualifiée.</TableCell></TableRow>}
    </TableBody>
  </Table>;
}
