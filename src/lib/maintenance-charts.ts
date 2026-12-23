// Graphes de suivi de la Maintenance (revue UX R3) : séries tirées des lectures existantes, sans nouveau calcul en base.
// Chaque fonction borne le nombre de barres et rend le total, pour que l'écran dise « 10 sur N ».
import type { MaintenanceCostRow, MaintenanceParetoRow, MaintenancePlanning } from "@/lib/maintenance";
import type { TechnicianHours } from "@/lib/maintenance-technicians";

export const CHART_MAX = 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Pareto : l'ordre et le cumul sont ceux de la base (classement par nombre d'événements). */
export function paretoBars(rows: MaintenanceParetoRow[], max = CHART_MAX) {
  return {
    total: rows.length,
    bars: rows.slice(0, max).map((r) => ({ code: r.code, label: r.label, events: Number(r.events), hours: Number(r.hours), cumulative: Number(r.cumulative_pct) })),
  };
}

/** Coûts par ordre : les plus gros coûts réels d'abord ; à réel égal, le plus gros prévu. Un ordre sans aucun coût n'est pas tracé. */
export function costBars(orders: MaintenanceCostRow[], max = CHART_MAX) {
  const priced = orders.map((o) => ({ id: o.id, number: o.number, title: o.title, planned: Number(o.planned_total), actual: Number(o.actual_total) }))
    .filter((o) => o.planned !== 0 || o.actual !== 0)
    .sort((a, b) => b.actual - a.actual || b.planned - a.planned || a.number.localeCompare(b.number));
  return { total: priced.length, bars: priced.slice(0, max) };
}

/** Charge et capacité par poste sur la fenêtre affichée ; `overDays` compte les jours où la charge dépasse la capacité. */
export function loadBars(centers: MaintenancePlanning["work_centers"]) {
  return centers.map((c) => {
    const capacity = round2(c.days.reduce((s, d) => s + Number(d.capacity), 0));
    const load = round2(c.days.reduce((s, d) => s + Number(d.load), 0));
    return { id: c.work_center_id, code: c.code, name: c.name, capacity, load,
      overDays: c.days.filter((d) => Number(d.load) > Number(d.capacity)).length,
      // Taux de charge inconnu sans capacité : jamais un pourcentage inventé.
      rate: capacity > 0 ? Math.round((load / capacity) * 100) : null };
  });
}
export type LoadBar = ReturnType<typeof loadBars>[number];
/** Un poste est signalé s'il a un jour en surcharge, ou si sa charge totale dépasse sa capacité totale. */
export const isOverloaded = (b: LoadBar) => b.overDays > 0 || b.load > b.capacity;

/** Heures par technicien sur la période : les plus gros totaux d'abord ; les lignes à zéro ne sont pas tracées. */
export function technicianBars(rows: TechnicianHours["technicians"], max = CHART_MAX) {
  const worked = rows.map((r) => ({ key: `${r.technician_id ?? ""}|${r.name}`, name: r.name, attributed: r.attributed, total: Number(r.total) }))
    .filter((r) => r.total > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return { total: worked.length, bars: worked.slice(0, max) };
}
