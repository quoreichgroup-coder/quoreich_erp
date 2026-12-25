import { CostChart, ParetoChart, type ParetoMeasure } from "@/components/maintenance/MaintenanceCharts";
import { CostBridge, DowntimeCard, RiskMatrix } from "@/components/maintenance/reliability/ReliabilityCharts";
import { paretoShares } from "@/lib/charts";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButtons } from "@/components/ExportButtons";
import { FieldSelect, formatDate, formatHours, formatMoney, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { orNa, timeModelText } from "@/lib/maintenance";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import {
  ORDER_STATUS_LABEL, type MaintenanceCostRow, type MaintenancePeriodKpis, type MaintenanceParetoRow, type MaintenanceReliability,
} from "@/lib/maintenance";
import { formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
const pct = (n: number) => `${formatNumber(n, { maximumFractionDigits: 1 })} %`;
const PARETO_LABEL = lazyValue(() => ({ damage: tr("maintenance:labels.pareto.damage"), cause: tr("maintenance:labels.pareto.cause"), symptom: tr("maintenance:labels.pareto.symptom"), object_part: tr("maintenance:labels.pareto.object_part"), detection: tr("maintenance:labels.pareto.detection") } as const));

export type ReportPeriod = { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void };

/**
 * Période des rapports, tenue par la page : elle survit au changement d'onglet. Une tuile du tableau de bord ouvre
 * le rapport sur sa propre période (?from=&to=) ; sinon, l'année en cours.
 */
export function useReportPeriod(): ReportPeriod {
  const today = new Date().toISOString().slice(0, 10);
  const [params] = useSearchParams();
  const asked = (key: string) => { const v = params.get(key); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null; };
  const [from, setFrom] = useState(() => asked("from") ?? `${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(() => asked("to") ?? today);
  return { from, to, setFrom, setTo };
}

/**
 * Période et indicateurs (V269), au-dessus des onglets. Un indicateur sans donnée s'affiche « Non disponible »,
 * jamais 0 : la base rend null quand elle n'a rien pour le calculer.
 */
export function PeriodKpis({ tenantId, period }: { tenantId: string; period: ReportPeriod }) {
  const { from, to, setFrom, setTo } = period;
  const kpis = useMaintenanceRead<MaintenancePeriodKpis>(tenantId, "read_kpis", { from, to });
  const k = kpis.data;
  return <div className="space-y-4">
    <Card>
      <CardContent className="flex flex-wrap items-end gap-3 pt-6">
        <div className="w-44"><TextField id="eam-kpi-from" label={tr("maintenance:indicators.du")} type="date" value={from} onChange={(v) => v && setFrom(v)} /></div>
        <div className="w-44"><TextField id="eam-kpi-to" label={tr("maintenance:indicators.au")} type="date" value={to} onChange={(v) => v && setTo(v)} /></div>
      </CardContent>
    </Card>
    <LoadError query={kpis} />
    {k && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="eam-kpis">
      <Kpi label={tr("maintenance:indicators.carnet_d_ordres")} value={`${k.backlog.orders} · ${formatHours(k.backlog.hours)}`} hint={tr("maintenance:tpl.overdue_n", { n: k.backlog.overdue })} />
      <Kpi label={tr("maintenance:indicators.respect_du_preventif")} value={orNa(k.preventive_compliance_pct, pct)} hint={`${tr("maintenance:tpl.on_time_of", { done: k.preventive_on_time, due: k.preventive_due })} · ${tr("maintenance:load.skipped", { n: k.preventive_skipped ?? 0 })}`} />
      <Kpi label={tr("maintenance:indicators.part_du_preventif_heures")} value={orNa(k.preventive_share_pct, pct)} />
      <Kpi label={tr("maintenance:indicators.disponibilite_moyenne")} value={orNa(k.availability_pct, pct)} hint={tr("maintenance:tpl.failures_n", { n: k.failures })} />
      <Kpi label="MTTR" value={orNa(k.mttr_hours, formatHours)} hint={tr("maintenance:messages.duree_moyenne_de_reparation")} />
      <Kpi label="MTBF" value={orNa(k.mtbf_hours, formatHours)} hint={tr("maintenance:messages.temps_moyen_entre_pannes")} />
      <Kpi label={tr("maintenance:indicators.notifications_et_alertes_ouvertes")} value={`${k.open_notifications} · ${k.open_alerts}`} />
      <Kpi label={tr("maintenance:indicators.couts_reels_prevus")} value={`${formatMoney(k.costs.actual)} / ${formatMoney(k.costs.planned)}`}
        hint={tr("maintenance:tpl.committed", { amount: formatMoney(k.costs.committed) })} />
    </div>}
  </div>;
}

/** Coûts par ordre sur la période : graphique prévu contre réel, puis le tableau paginé. L'export porte sur toute la période. */
export function CostsReport({ tenantId, period, canExport }: { tenantId: string; period: ReportPeriod; canExport: boolean }) {
  const costs = useMaintenanceRead<{ orders: MaintenanceCostRow[] }>(tenantId, "read_costs", { from: period.from, to: period.to });
  const grid = useGrid<MaintenanceCostRow>("order-costs", [
    { key: "number", label: tr("maintenance:indicators.n"), kind: "primary", text: (o) => o.number, cellClassName: "font-mono text-xs", cell: (o) => <><Link className="underline underline-offset-4" to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link></> },
    { key: "equipment", label: tr("maintenance:indicators.equipement"), text: (o) => o.equipment_code, cell: (o) => <>{o.equipment_code}</> },
    { key: "status", label: tr("maintenance:indicators.statut"), filter: "values", text: (o) => ORDER_STATUS_LABEL[o.status], cell: (o) => <>{ORDER_STATUS_LABEL[o.status]}</> },
    { key: "planned", label: tr("maintenance:indicators.prevu"), text: (o) => formatMoney(o.planned_total), sort: (o) => Number(o.planned_total), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <>{formatMoney(o.planned_total)}</> },
    { key: "actual", label: tr("maintenance:indicators.reel"), text: (o) => formatMoney(o.actual_total), sort: (o) => Number(o.actual_total), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <>{formatMoney(o.actual_total)}</> },
    { key: "variance", label: tr("maintenance:indicators.ecart"), text: (o) => formatMoney(o.variance), sort: (o) => Number(o.variance), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <><span className={Number(o.variance) > 0 ? "text-destructive" : undefined}>{formatMoney(o.variance)}</span></> },
    { key: "recovered", label: tr("maintenance:claims.recovered"), text: (o) => Number(o.warranty_recovered ?? 0) > 0 ? formatMoney(Number(o.warranty_recovered)) : "", sort: (o) => Number(o.warranty_recovered ?? 0), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <>{Number(o.warranty_recovered ?? 0) > 0 ? formatMoney(Number(o.warranty_recovered)) : "—"}</> },
    { key: "net", label: tr("maintenance:claims.net_cost"), text: (o) => formatMoney(Number(o.actual_total) - Number(o.warranty_recovered ?? 0)), sort: (o) => Number(o.actual_total) - Number(o.warranty_recovered ?? 0), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <>{formatMoney(Number(o.actual_total) - Number(o.warranty_recovered ?? 0))}</> },
    { key: "closed", label: tr("maintenance:indicators.cloture_financiere"), text: (o) => o.financially_closed_at ? formatDate(o.financially_closed_at) : "", sort: (o) => o.financially_closed_at, cell: (o) => <>{o.financially_closed_at ? formatDate(o.financially_closed_at) : "—"}</> },
  ], costs.data?.orders ?? []);
  const paged = usePaged(grid.rows);
  const costRows = grid.rows.map((o) => ({
    numero: o.number, ordre_superieur: o.parent_number ?? "", objet: o.title, equipement: o.equipment_code, statut: ORDER_STATUS_LABEL[o.status],
    main_oeuvre_prevue: Number(o.planned.labour), pieces_prevues: Number(o.planned.parts), services_prevus: Number(o.planned.services),
    total_prevu: Number(o.planned_total), main_oeuvre_reelle: Number(o.actual.labour), pieces_reelles: Number(o.actual.parts),
    services_reels: Number(o.actual.services), total_reel: Number(o.actual_total), ecart: Number(o.variance),
    accorde_garantie: Number(o.warranty_granted ?? 0), recupere_garantie: Number(o.warranty_recovered ?? 0),
    cout_net: Number(o.actual_total) - Number(o.warranty_recovered ?? 0),
    section: o.analytic_code ?? "", cloture_financiere: o.financially_closed_at ? formatDate(o.financially_closed_at) : "",
  }));
  return <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:indicators.couts_par_ordre")}</CardTitle>
        <ExportButtons label={tr("maintenance:indicators.exporter_les_couts")} rows={costRows} filename="couts-maintenance" disabled={!canExport} columns={[
          { key: "numero", header: "N°" }, { key: "ordre_superieur", header: tr("maintenance:tree.export_parent") }, { key: "objet", header: tr("maintenance:messages.objet") }, { key: "equipement", header: tr("maintenance:messages.equipement") },
          { key: "statut", header: tr("maintenance:messages.statut") }, { key: "main_oeuvre_prevue", header: tr("maintenance:messages.main_d_uvre_prevue") },
          { key: "pieces_prevues", header: tr("maintenance:messages.pieces_prevues") }, { key: "services_prevus", header: tr("maintenance:messages.services_prevus") },
          { key: "total_prevu", header: tr("maintenance:messages.total_prevu") }, { key: "main_oeuvre_reelle", header: tr("maintenance:messages.main_d_uvre_reelle") },
          { key: "pieces_reelles", header: tr("maintenance:messages.pieces_reelles") }, { key: "services_reels", header: tr("maintenance:messages.services_reels") },
          { key: "total_reel", header: tr("maintenance:messages.total_reel") }, { key: "ecart", header: tr("maintenance:messages.ecart") }, { key: "accorde_garantie", header: tr("maintenance:claims.granted_warranty") },
          { key: "recupere_garantie", header: tr("maintenance:claims.recovered") }, { key: "cout_net", header: tr("maintenance:claims.net_cost") }, { key: "section", header: tr("maintenance:messages.section_analytique") },
          { key: "cloture_financiere", header: tr("maintenance:messages.cloture_financiere") },
        ]} />
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <LoadError query={costs} />
        <div className="mb-4 grid gap-6 xl:grid-cols-2"><CostBridge orders={costs.data?.orders ?? []} /><CostChart orders={costs.data?.orders ?? []} /></div>
        <GridStatus grid={grid} />
        {paged.search}
        <Table aria-label={tr("maintenance:indicators.couts_par_ordre")} mobileColumns={grid.mobileColumns}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((o) => <TableRow key={o.id}>{grid.cells(o)}</TableRow>)}
            <GridNoMatch grid={grid} />
            {costs.data?.orders.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
              {tr("maintenance:indicators.aucun_ordre_sur_la_periode")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {paged.bar}
      </CardContent>
    </Card>;
}

/** Fiabilité par équipement et Pareto des défaillances sur la période. */
export function ReliabilityReport({ tenantId, period, canExport }: { tenantId: string; period: ReportPeriod; canExport: boolean }) {
  const reliability = useMaintenanceRead<MaintenanceReliability>(tenantId, "read_reliability", { from: period.from, to: period.to });
  const [pareto, setPareto] = useState<keyof typeof PARETO_LABEL>("damage");
  const [measure, setMeasure] = useState<ParetoMeasure>("events");
  const paretoRows = reliability.data?.pareto[pareto] ?? [];
  const grid = useGrid<MaintenanceReliability["equipment"][number]>("reliability", [
    { key: "equipment", label: tr("maintenance:indicators.equipement"), kind: "primary", text: (e) => `${e.equipment_code} — ${e.equipment_name}`, cell: (e) => <>{e.equipment_code} — {e.equipment_name}</> },
    { key: "failures", label: tr("maintenance:indicators.pannes"), text: (e) => String(e.failures), sort: (e) => Number(e.failures), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (e) => <>{e.failures}</> },
    { key: "operating", label: tr("maintenance:indicators.ouverture"), text: (e) => orNa(e.operating_hours ?? null, formatHours), sort: (e) => e.operating_hours, headClassName: "md:text-right", cellClassName: "md:text-right", cell: (e) => <>{orNa(e.operating_hours ?? null, formatHours)}
        {e.time_model === "equipment" && <span className="ml-1 text-xs text-muted-foreground">{tr("maintenance:indicators.propre")}</span>}</> },
    { key: "downtime", label: tr("maintenance:indicators.arret"), text: (e) => formatHours(e.downtime_hours), sort: (e) => Number(e.downtime_hours), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (e) => <>{formatHours(e.downtime_hours)}</> },
    { key: "mttr", label: "MTTR", text: (e) => orNa(e.mttr_hours, formatHours), sort: (e) => e.mttr_hours, headClassName: "md:text-right", cellClassName: "md:text-right", cell: (e) => <>{orNa(e.mttr_hours, formatHours)}</> },
    { key: "mtbf", label: "MTBF", text: (e) => orNa(e.mtbf_hours, formatHours), sort: (e) => e.mtbf_hours, headClassName: "md:text-right", cellClassName: "md:text-right", cell: (e) => <>{orNa(e.mtbf_hours, formatHours)}</> },
    { key: "availability", label: tr("maintenance:indicators.disponibilite"), text: (e) => orNa(e.availability_pct, pct), sort: (e) => e.availability_pct, headClassName: "md:text-right", cellClassName: "md:text-right", cell: (e) => <>{orNa(e.availability_pct, pct)}</> },
    { key: "risk", label: tr("maintenance:indicators.risque"), text: (e) => String(e.risk_score ?? ""), sort: (e) => e.risk_score, headClassName: "md:text-right", cellClassName: "md:text-right", cell: (e) => <>{e.risk_score ?? "—"}</> },
  ], reliability.data?.equipment ?? []);
  const paged = usePaged(grid.rows);
  return <div className="space-y-4">
    {reliability.data && <div className="grid gap-4 xl:grid-cols-2">
      <DowntimeCard tenantId={tenantId} rows={reliability.data.equipment} /><RiskMatrix rows={reliability.data.equipment} /></div>}
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2"><CardTitle>{tr("maintenance:indicators.fiabilite_par_equipement")}</CardTitle>
        <ExportButtons label={tr("maintenance:reliability.export")} filename="fiabilite-equipements" disabled={!canExport}
          rows={grid.rows.map((e): Record<string, string | number> => ({ code: e.equipment_code, equipement: e.equipment_name, pannes: Number(e.failures), arret_h: Number(e.downtime_hours), mttr_h: e.mttr_hours ?? "", mtbf_h: e.mtbf_hours ?? "", disponibilite_pct: e.availability_pct ?? "", risque: e.risk_score ?? "" }))}
          columns={[{ key: "code", header: tr("maintenance:indicators.code") }, { key: "equipement", header: tr("maintenance:indicators.equipement") }, { key: "pannes", header: tr("maintenance:indicators.pannes") }, { key: "arret_h", header: `${tr("maintenance:indicators.arret")} (h)` },
            { key: "mttr_h", header: "MTTR (h)" }, { key: "mtbf_h", header: "MTBF (h)" }, { key: "disponibilite_pct", header: `${tr("maintenance:indicators.disponibilite")} (%)` }, { key: "risque", header: tr("maintenance:indicators.risque") }]} /></CardHeader>
      <CardContent className="overflow-x-auto">
        <LoadError query={reliability} />
        {reliability.data?.time_model && <p className="mb-2 text-xs text-muted-foreground" data-testid="eam-reliability-time-model">
          {tr("maintenance:indicators.disponibilite_et_mtbf_rapportes_au_temps_d")} {timeModelText(reliability.data.time_model.basis,
            reliability.data.time_model.calendar_code, reliability.data.time_model.hours_per_day)} {tr("maintenance:indicators.propre_modele_de_l_equipement")}</p>}
        <GridStatus grid={grid} />
        {paged.search}
        <Table aria-label={tr("maintenance:indicators.fiabilite_par_equipement")} mobileColumns={grid.mobileColumns}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((e) => <TableRow key={e.equipment_id}>{grid.cells(e)}</TableRow>)}
            <GridNoMatch grid={grid} />
            {reliability.data?.equipment.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
              {tr("maintenance:indicators.aucun_equipement_decrit_en_maintenance")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {paged.bar}
      </CardContent>
    </Card>

    {reliability.data && <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:indicators.pareto_des_defaillances")}</CardTitle>
        <div className="flex flex-wrap gap-3"><div className="w-48"><FieldSelect id="eam-pareto-measure" label={tr("maintenance:charts.measure")} value={measure}
          onChange={(v) => setMeasure(v as ParetoMeasure)} options={(["events", "hours"] as const).map((value) => ({ value, label: tr(`maintenance:charts.measure_${value}`) }))} /></div>
        <div className="w-48"><FieldSelect id="eam-pareto-kind" label={tr("maintenance:indicators.classer_par")} value={pareto}
          onChange={(v) => setPareto(v as keyof typeof PARETO_LABEL)}
          options={Object.entries(PARETO_LABEL).map(([value, label]) => ({ value, label }))} /></div></div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <ParetoChart rows={paretoRows} measure={measure} />
        <ParetoTable rows={paretoRows} measure={measure} />
        {reliability.data.pareto.unqualified > 0 && <p className="mt-2 text-xs text-muted-foreground">
          {reliability.data.pareto.unqualified} {tr("maintenance:indicators.notification_s_sans_cause_ni_dommage_ne_sont")}</p>}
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

/** Même classement et même cumul que le graphe. Une ligne à zéro pour la mesure choisie vient en dernier, sans cumul. */
function ParetoTable({ rows, measure }: { rows: MaintenanceParetoRow[]; measure: ParetoMeasure }) {
  const ranked = paretoShares(rows, (r) => Number(r[measure]));
  const paged = usePaged([...ranked.map((r) => ({ ...r.row, cumul: r.cumulative as number | null })), ...rows.filter((r) => !(Number(r[measure]) > 0)).map((r) => ({ ...r, cumul: null }))]);
  return <>{paged.search}<Table aria-label={tr("maintenance:indicators.pareto_des_defaillances")} mobileColumns={[{ label: tr("maintenance:indicators.code"), kind: "primary" }, { label: tr("maintenance:indicators.libelle") }, { label: tr("maintenance:indicators.evenements") }, { label: tr("maintenance:indicators.heures_d_arret") }, { label: tr("maintenance:indicators.cumul") }]}>
    <TableHeader><TableRow><TableHead>{tr("maintenance:indicators.code")}</TableHead><TableHead>{tr("maintenance:indicators.libelle")}</TableHead><TableHead className="md:text-right">{tr("maintenance:indicators.evenements")}</TableHead>
      <TableHead className="md:text-right">{tr("maintenance:indicators.heures_d_arret")}</TableHead><TableHead className="md:text-right">{tr("maintenance:indicators.cumul")}</TableHead></TableRow></TableHeader>
    <TableBody>
      {paged.rows.map((r) => <TableRow key={r.code}>
        <TableCell className="font-mono text-xs">{r.code}</TableCell><TableCell>{r.label}</TableCell>
        <TableCell className="md:text-right">{r.events}</TableCell><TableCell className="md:text-right">{formatHours(r.hours)}</TableCell>
        <TableCell className="md:text-right">{r.cumul == null ? "—" : pct(r.cumul)}</TableCell>
      </TableRow>)}
      {rows.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{tr("maintenance:indicators.aucune_defaillance_qualifiee")}</TableCell></TableRow>}
    </TableBody>
  </Table>{paged.bar}</>;
}
