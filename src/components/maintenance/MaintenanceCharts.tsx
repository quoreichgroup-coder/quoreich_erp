import { useNavigate } from "react-router-dom";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { Pareto, PlanActual, RankedBars } from "@/components/charts/lazy";
import { formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import type { MaintenanceCostRow, MaintenanceParetoRow, MaintenancePlanning } from "@/lib/maintenance";
import { costBars, isOverloaded, loadBars, technicianBars } from "@/lib/maintenance-charts";
import { paretoShares, topN } from "@/lib/charts";
import { personLabel, type TechnicianHours } from "@/lib/maintenance-technicians";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

// Graphes de suivi de la Maintenance : ils choisissent les données et les mots ; le dessin vient du socle commun
// (components/charts). Chaque graphe double un tableau qui reste affiché et porte les valeurs exactes.
const cut = (shown: number, total: number) => (total > shown ? tr("maintenance:charts.top_n", { shown, total }) : undefined);

export type ParetoMeasure = "events" | "hours";
/** Pareto des défaillances, par nombre d'événements ou par heures d'arrêt : parts et cumul sur un seul axe en %. */
export function ParetoChart({ rows, measure }: { rows: MaintenanceParetoRow[]; measure: ParetoMeasure }) {
  const { bars, total } = topN(paretoShares(rows, (r) => Number(r[measure])));
  if (bars.length === 0) return null;
  return <ChartFrame id="eam-chart-pareto" label={tr("maintenance:indicators.pareto_des_defaillances")}
    note={[cut(bars.length, total), tr("maintenance:charts.pareto_80")].filter(Boolean).join(" ")}>
    <Pareto shareLabel={tr("maintenance:charts.share")} cumulativeLabel={tr("maintenance:indicators.cumul")}
      valueLabel={tr(`maintenance:charts.measure_${measure}`)}
      rows={bars.map((b) => ({ key: b.row.code, label: b.row.code, title: `${b.row.code} — ${b.row.label}`, share: b.share, cumulative: b.cumulative,
        value: measure === "hours" ? formatHours(b.value) : formatNumber(b.value) }))} />
  </ChartFrame>;
}

/** Coûts par ordre : prévu en contour, réel plein. Une barre mène à l'ordre : c'est exactement la pièce chiffrée. */
export function CostChart({ orders }: { orders: MaintenanceCostRow[] }) {
  const navigate = useNavigate();
  const { bars, total } = costBars(orders);
  if (bars.length === 0) return null;
  return <ChartFrame id="eam-chart-costs" label={tr("maintenance:indicators.couts_par_ordre")}
    note={[cut(bars.length, total), tr("maintenance:charts.cost_click")].filter(Boolean).join(" ")}>
    <PlanActual planLabel={tr("maintenance:indicators.prevu")} actualLabel={tr("maintenance:indicators.reel")} format={formatMoney}
      onOpen={(id) => navigate(`/maintenance/transactions?tab=orders&order=${id}`)}
      rows={bars.map((b) => ({ key: b.id, label: b.number, title: `${b.number} — ${b.title}`, plan: b.planned, actual: b.actual }))} />
  </ChartFrame>;
}

/** Charge contre capacité par poste, sur la fenêtre de planification. La surcharge est aussi écrite, pas seulement dessinée. */
export function LoadChart({ centers }: { centers: MaintenancePlanning["work_centers"] }) {
  const bars = loadBars(centers);
  const over = bars.filter(isOverloaded);
  if (bars.length === 0) return null;
  return <ChartFrame id="eam-chart-load" label={tr("maintenance:planning.charge_des_postes_de_travail")}>
    <PlanActual planLabel={tr("maintenance:planning.capacite")} actualLabel={tr("maintenance:planning.charge")} format={formatHours} axisWidth={72}
      rows={bars.map((b) => ({ key: b.id, label: b.code, title: `${b.code} — ${b.name}`, plan: b.capacity, actual: b.load }))} />
    {over.length > 0
      ? <ul className="text-xs font-medium text-destructive" data-testid="eam-chart-load-over">{over.map((b) => <li key={b.id}>
        {tr("maintenance:charts.overload", { code: b.code, load: formatHours(b.load), capacity: formatHours(b.capacity), days: b.overDays })}</li>)}</ul>
      : <p className="text-xs text-muted-foreground">{tr("maintenance:charts.no_overload")}</p>}
  </ChartFrame>;
}

/** Heures par technicien sur la période choisie (total). Le détail par mois reste dans le tableau. */
export function TechnicianChart({ rows }: { rows: TechnicianHours["technicians"] }) {
  const { bars, total } = technicianBars(rows);
  if (bars.length === 0) return null;
  return <ChartFrame id="eam-chart-technicians" label={tr("maintenance:technicians.hours_title")} note={cut(bars.length, total)}>
    <RankedBars valueLabel={tr("maintenance:technicians.hours_total")} format={formatHours}
      rows={bars.map((b) => ({ key: b.key, value: b.total, label: b.attributed ? personLabel(b.name) : `${b.name} (${tr("maintenance:technicians.unattributed")})` }))} />
  </ChartFrame>;
}
