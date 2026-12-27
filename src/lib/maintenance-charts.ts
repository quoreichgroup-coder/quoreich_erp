// Graphes de suivi de la Maintenance (revue UX R3) : séries tirées des lectures existantes, sans nouveau calcul en base.
// Chaque fonction borne le nombre de barres et rend le total, pour que l'écran dise « 10 sur N ».
import { CHART_MAX, topN } from "@/lib/charts";
import { calendarPeriod } from "@/lib/maintenance-gantt";
import { openHours, operationDay, type MaintenanceCostRow, type MaintenancePlanning, type MaintenancePlanningOrder } from "@/lib/maintenance";
import type { TechnicianHours } from "@/lib/maintenance-technicians";

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Coûts par ordre : les plus gros coûts réels d'abord ; à réel égal, le plus gros prévu. Un ordre sans aucun coût n'est pas tracé. */
export function costBars(orders: MaintenanceCostRow[], max = CHART_MAX) {
  const priced = orders.map((o) => ({ id: o.id, number: o.number, title: o.title, planned: Number(o.planned_total), actual: Number(o.actual_total) }))
    .filter((o) => o.planned !== 0 || o.actual !== 0)
    .sort((a, b) => b.actual - a.actual || b.planned - a.planned || a.number.localeCompare(b.number));
  return topN(priced, max);
}

/** Charge et capacité par poste sur la fenêtre ; `overDays` : jours où la charge dépasse la capacité ; `peak` : jour le plus chargé. */
export function loadBars(centers: MaintenancePlanning["work_centers"]) {
  return centers.map((c) => {
    const capacity = round2(c.days.reduce((s, d) => s + Number(d.capacity), 0));
    const load = round2(c.days.reduce((s, d) => s + Number(d.load), 0));
    const top = c.days.reduce<(typeof c.days)[number] | null>((best, d) => (Number(d.load) > Number(best?.load ?? 0) ? d : best), null);
    return { id: c.work_center_id, code: c.code, name: c.name, capacity, load,
      peak: top && { day: top.day, load: Number(top.load), capacity: Number(top.capacity) },
      overDays: c.days.filter((d) => Number(d.load) > Number(d.capacity)).length,
      // Taux de charge inconnu sans capacité : jamais un pourcentage inventé.
      rate: capacity > 0 ? Math.round((load / capacity) * 100) : null };
  });
}
export type LoadBar = ReturnType<typeof loadBars>[number];
/** Un poste est signalé s'il a un jour en surcharge, ou si sa charge totale dépasse sa capacité totale. */
export const isOverloaded = (b: LoadBar) => b.overDays > 0 || b.load > b.capacity;

/** Charge d'un poste dans le temps : une colonne par jour jusqu'à deux mois, puis par semaine. Par semaine, un jour en surcharge peut disparaître dans la somme. */
export function loadColumns(days: MaintenancePlanning["work_centers"][number]["days"]) {
  const weekly = days.length > 62;
  const rows = new Map<string, { day: string; load: number; capacity: number }>();
  for (const d of days) {
    const day = weekly ? calendarPeriod(d.day, "week").from : d.day, row = rows.get(day) ?? { day, load: 0, capacity: 0 };
    rows.set(day, { day, load: round2(row.load + Number(d.load)), capacity: round2(row.capacity + Number(d.capacity)) });
  }
  return { weekly, rows: [...rows.values()] };
}

/** Opérations qui chargent un poste sur la fenêtre (heures restantes, du jour prévu à la fin de l'ordre), puis celles sans jour. */
export function centerOperations(orders: MaintenancePlanningOrder[], center: MaintenancePlanning["work_centers"][number]) {
  const first = center.days[0]?.day ?? "", last = center.days.at(-1)?.day ?? "";
  return orders.flatMap((o) => (o.operations ?? []).map((op, i) => ({ key: op.id ?? `${o.id}-${i}`, order_id: o.id, number: o.number, status: o.status, center: op.work_center_id,
    description: op.description ?? o.title, day: operationDay(o, op), end: o.planned_end, hours: openHours(op), done: op.remaining_hours !== undefined && openHours(op) <= 0 })))
    .filter((op) => op.center === center.work_center_id && !op.done && (op.day === null || (op.day <= last && (op.day >= first || (op.end ?? op.day) >= first))))
    .sort((a, b) => (a.day ?? "9999").localeCompare(b.day ?? "9999") || a.number.localeCompare(b.number));
}

/** Heures par technicien sur la période : les plus gros totaux d'abord ; les lignes à zéro ne sont pas tracées. */
export function technicianBars(rows: TechnicianHours["technicians"], max = CHART_MAX) {
  const worked = rows.map((r) => ({ key: `${r.technician_id ?? ""}|${r.name}`, name: r.name, attributed: r.attributed, total: Number(r.total) }))
    .filter((r) => r.total > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return topN(worked, max);
}
