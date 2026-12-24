import { CostChart, ParetoChart } from "@/components/maintenance/charts-lazy";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButtons } from "@/components/ExportButtons";
import { FieldSelect, formatDate, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { orNa, timeModelText } from "@/lib/maintenance";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { usePaged } from "@/components/maintenance/common/lists";
import {
  ORDER_STATUS_LABEL, type MaintenanceCostRow, type MaintenancePeriodKpis, type MaintenanceParetoRow, type MaintenanceReliability,
} from "@/lib/maintenance";
import { formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
const pct = (n: number) => `${formatNumber(n, { maximumFractionDigits: 1 })} %`;
const PARETO_LABEL = lazyValue(() => ({ damage: tr("maintenance:labels.pareto.damage"), cause: tr("maintenance:labels.pareto.cause"), symptom: tr("maintenance:labels.pareto.symptom"), object_part: tr("maintenance:labels.pareto.object_part") } as const));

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
    {kpis.error && <p role="alert" className="text-sm text-destructive">{kpis.error.message}</p>}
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
  const paged = usePaged(costs.data?.orders ?? []);
  const costRows = (costs.data?.orders ?? []).map((o) => ({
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
        {costs.error && <p role="alert" className="text-sm text-destructive">{costs.error.message}</p>}
        <CostChart orders={costs.data?.orders ?? []} />
        {paged.search}
        <Table aria-label={tr("maintenance:indicators.couts_par_ordre")} mobileColumns={[{ label: tr("maintenance:indicators.n"), kind: "primary" }, { label: tr("maintenance:indicators.equipement") }, { label: tr("maintenance:indicators.statut") }, { label: tr("maintenance:indicators.prevu") }, { label: tr("maintenance:indicators.reel") }, { label: tr("maintenance:indicators.ecart") }, { label: tr("maintenance:claims.recovered") }, { label: tr("maintenance:claims.net_cost") }, { label: tr("maintenance:indicators.cloture_financiere") }]}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:indicators.n")}</TableHead><TableHead>{tr("maintenance:indicators.equipement")}</TableHead><TableHead>{tr("maintenance:indicators.statut")}</TableHead>
            <TableHead className="md:text-right">{tr("maintenance:indicators.prevu")}</TableHead><TableHead className="md:text-right">{tr("maintenance:indicators.reel")}</TableHead>
            <TableHead className="md:text-right">{tr("maintenance:indicators.ecart")}</TableHead>
            <TableHead className="md:text-right">{tr("maintenance:claims.recovered")}</TableHead><TableHead className="md:text-right">{tr("maintenance:claims.net_cost")}</TableHead><TableHead>{tr("maintenance:indicators.cloture_financiere")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((o) => <TableRow key={o.id}>
              <TableCell className="font-mono text-xs"><Link className="underline underline-offset-4" to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link></TableCell><TableCell>{o.equipment_code}</TableCell>
              <TableCell>{ORDER_STATUS_LABEL[o.status]}</TableCell>
              <TableCell className="md:text-right">{formatMoney(o.planned_total)}</TableCell>
              <TableCell className="md:text-right">{formatMoney(o.actual_total)}</TableCell>
              <TableCell className={`md:text-right ${Number(o.variance) > 0 ? "text-destructive" : ""}`}>{formatMoney(o.variance)}</TableCell>
              <TableCell className="md:text-right">{Number(o.warranty_recovered ?? 0) > 0 ? formatMoney(Number(o.warranty_recovered)) : "—"}</TableCell>
              <TableCell className="md:text-right">{formatMoney(Number(o.actual_total) - Number(o.warranty_recovered ?? 0))}</TableCell>
              <TableCell>{o.financially_closed_at ? formatDate(o.financially_closed_at) : "—"}</TableCell>
            </TableRow>)}
            {costs.data?.orders.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground">
              {tr("maintenance:indicators.aucun_ordre_sur_la_periode")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {paged.bar}
      </CardContent>
    </Card>;
}

/** Fiabilité par équipement et Pareto des défaillances sur la période. */
export function ReliabilityReport({ tenantId, period }: { tenantId: string; period: ReportPeriod }) {
  const reliability = useMaintenanceRead<MaintenanceReliability>(tenantId, "read_reliability", { from: period.from, to: period.to });
  const [pareto, setPareto] = useState<keyof typeof PARETO_LABEL>("damage");
  const paged = usePaged(reliability.data?.equipment ?? []);
  return <div className="space-y-4">
    <Card>
      <CardHeader><CardTitle>{tr("maintenance:indicators.fiabilite_par_equipement")}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        {reliability.error && <p role="alert" className="text-sm text-destructive">{reliability.error.message}</p>}
        {reliability.data?.time_model && <p className="mb-2 text-xs text-muted-foreground" data-testid="eam-reliability-time-model">
          {tr("maintenance:indicators.disponibilite_et_mtbf_rapportes_au_temps_d")} {timeModelText(reliability.data.time_model.basis,
            reliability.data.time_model.calendar_code, reliability.data.time_model.hours_per_day)} {tr("maintenance:indicators.propre_modele_de_l_equipement")}</p>}
        {paged.search}
        <Table aria-label={tr("maintenance:indicators.fiabilite_par_equipement")} mobileColumns={[{ label: tr("maintenance:indicators.equipement"), kind: "primary" }, { label: tr("maintenance:indicators.pannes") }, { label: tr("maintenance:indicators.ouverture") }, { label: tr("maintenance:indicators.arret") }, { label: "MTTR" }, { label: "MTBF" }, { label: tr("maintenance:indicators.disponibilite") }, { label: tr("maintenance:indicators.risque") }]}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:indicators.equipement")}</TableHead><TableHead className="md:text-right">{tr("maintenance:indicators.pannes")}</TableHead>
            <TableHead className="md:text-right">{tr("maintenance:indicators.ouverture")}</TableHead>
            <TableHead className="md:text-right">{tr("maintenance:indicators.arret")}</TableHead><TableHead className="md:text-right">MTTR</TableHead>
            <TableHead className="md:text-right">MTBF</TableHead><TableHead className="md:text-right">{tr("maintenance:indicators.disponibilite")}</TableHead>
            <TableHead className="md:text-right">{tr("maintenance:indicators.risque")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((e) => <TableRow key={e.equipment_id}>
              <TableCell>{e.equipment_code} — {e.equipment_name}</TableCell>
              <TableCell className="md:text-right">{e.failures}</TableCell>
              <TableCell className="md:text-right">{orNa(e.operating_hours ?? null, formatHours)}
                {e.time_model === "equipment" && <span className="ml-1 text-xs text-muted-foreground">{tr("maintenance:indicators.propre")}</span>}</TableCell>
              <TableCell className="md:text-right">{formatHours(e.downtime_hours)}</TableCell>
              <TableCell className="md:text-right">{orNa(e.mttr_hours, formatHours)}</TableCell>
              <TableCell className="md:text-right">{orNa(e.mtbf_hours, formatHours)}</TableCell>
              <TableCell className="md:text-right">{orNa(e.availability_pct, pct)}</TableCell>
              <TableCell className="md:text-right">{e.risk_score ?? "—"}</TableCell>
            </TableRow>)}
            {reliability.data?.equipment.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">
              {tr("maintenance:indicators.aucun_equipement_decrit_en_maintenance")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {paged.bar}
      </CardContent>
    </Card>

    {reliability.data && <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:indicators.pareto_des_defaillances")}</CardTitle>
        <div className="w-48"><FieldSelect id="eam-pareto-kind" label={tr("maintenance:indicators.classer_par")} value={pareto}
          onChange={(v) => setPareto(v as keyof typeof PARETO_LABEL)}
          options={Object.entries(PARETO_LABEL).map(([value, label]) => ({ value, label }))} /></div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <ParetoChart rows={reliability.data.pareto[pareto]} />
        <ParetoTable rows={reliability.data.pareto[pareto]} />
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

function ParetoTable({ rows }: { rows: MaintenanceParetoRow[] }) {
  const paged = usePaged(rows);
  return <>{paged.search}<Table aria-label={tr("maintenance:indicators.pareto_des_defaillances")} mobileColumns={[{ label: tr("maintenance:indicators.code"), kind: "primary" }, { label: tr("maintenance:indicators.libelle") }, { label: tr("maintenance:indicators.evenements") }, { label: tr("maintenance:indicators.heures_d_arret") }, { label: tr("maintenance:indicators.cumul") }]}>
    <TableHeader><TableRow><TableHead>{tr("maintenance:indicators.code")}</TableHead><TableHead>{tr("maintenance:indicators.libelle")}</TableHead><TableHead className="md:text-right">{tr("maintenance:indicators.evenements")}</TableHead>
      <TableHead className="md:text-right">{tr("maintenance:indicators.heures_d_arret")}</TableHead><TableHead className="md:text-right">{tr("maintenance:indicators.cumul")}</TableHead></TableRow></TableHeader>
    <TableBody>
      {paged.rows.map((r) => <TableRow key={r.code}>
        <TableCell className="font-mono text-xs">{r.code}</TableCell><TableCell>{r.label}</TableCell>
        <TableCell className="md:text-right">{r.events}</TableCell><TableCell className="md:text-right">{formatHours(r.hours)}</TableCell>
        <TableCell className="md:text-right">{pct(Number(r.cumulative_pct))}</TableCell>
      </TableRow>)}
      {rows.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{tr("maintenance:indicators.aucune_defaillance_qualifiee")}</TableCell></TableRow>}
    </TableBody>
  </Table>{paged.bar}</>;
}
