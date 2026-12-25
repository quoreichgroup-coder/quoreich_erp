// Gantt de la Maintenance : échelle de temps, loupe et extension de la fenêtre. Logique pure, sans écran.
// La fenêtre lue par la base est bornée à six mois (read_planning) : l'échelle s'arrête donc au trimestre.

export type GanttScale = "day" | "week" | "month" | "quarter";
export const GANTT_SCALES: GanttScale[] = ["day", "week", "month", "quarter"];
/** Jours ajoutés par « Période précédente » ou « Période suivante », selon l'échelle. */
export const SCALE_PERIOD: Record<GanttScale, number> = { day: 1, week: 7, month: 30, quarter: 91 };
/** Fenêtre la plus longue que la base accepte, en jours (du … au … inclus). */
export const MAX_WINDOW_DAYS = 187;
export const MAX_ZOOM = 6;
/** Loupe de départ : la fenêtre proposée par l'échelle (SCALE_WEEKS) tient déjà dans le cadre. */
export const DEFAULT_ZOOM: Record<GanttScale, number> = { day: 0, week: 0, month: 0, quarter: 0 };

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const addDaysIso = (iso: string, n: number) => { const d = utc(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Repères de l'échelle : décalage en jours depuis le début de la fenêtre, et date du repère. */
export function ganttTicks(from: string, total: number, scale: GanttScale): { offset: number; day: string }[] {
  const ticks: { offset: number; day: string }[] = [];
  for (let offset = 0; offset < total; offset++) {
    const day = addDaysIso(from, offset), d = utc(day);
    const keep = scale === "day" ? true
      : scale === "week" ? offset % 7 === 0
      : scale === "month" ? d.getUTCDate() === 1 || offset === 0
      : (d.getUTCDate() === 1 && d.getUTCMonth() % 3 === 0) || offset === 0;
    if (keep) ticks.push({ offset, day });
  }
  return ticks;
}

/** Largeur du diagramme en pourcentage de son cadre : chaque cran de loupe l'agrandit de moitié, quelle que soit la largeur de l'écran. */
export const ganttWidthPct = (zoom: number) => Math.round(100 * 1.5 ** Math.min(MAX_ZOOM, Math.max(0, zoom)));

/**
 * Ajoute une période à la fenêtre sans la remplacer : avant (le début recule) ou après (la fin avance).
 * Rend null quand la fenêtre dépasserait ce que la base accepte.
 */
export function extendWindow(from: string, days: number, side: "before" | "after", scale: GanttScale): { from: string; days: number } | null {
  const period = SCALE_PERIOD[scale];
  if (days + period > MAX_WINDOW_DAYS) return null;
  return { from: side === "before" ? addDaysIso(from, -period) : from, days: days + period };
}

/** Durée d'un ordre en jours, bornes comprises ; sans fin, un jour. */
export function durationDays(start: string | null, end: string | null): number | null {
  if (!start) return null;
  return Math.max(1, Math.round((utc(end ?? start).getTime() - utc(start).getTime()) / 864e5) + 1);
}

/** Fenêtre proposée quand on change d'échelle, en semaines : assez large pour lire l'échelle, dans la limite de la base. */
export const SCALE_WEEKS: Record<GanttScale, string> = { day: "2", week: "4", month: "13", quarter: "26" };

/** Numéro de semaine ISO 8601 d'un jour. */
export function isoWeek(day: string): number {
  const d = utc(day); const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  return Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}

/** Bandeau du haut de l'échelle : un groupe par mois (échelles jour et semaine) ou par année (mois et trimestre). */
export function ganttGroups(from: string, total: number, scale: GanttScale): { offset: number; span: number; day: string }[] {
  const byYear = scale === "month" || scale === "quarter";
  const key = (day: string) => byYear ? day.slice(0, 4) : day.slice(0, 7);
  const groups: { offset: number; span: number; day: string }[] = [];
  for (let offset = 0; offset < total; offset++) {
    const day = addDaysIso(from, offset), last = groups[groups.length - 1];
    if (last && key(last.day) === key(day)) last.span++; else groups.push({ offset, span: 1, day });
  }
  return groups;
}

/** Décalages des samedis et dimanches de la fenêtre. */
export function weekendOffsets(from: string, total: number): number[] {
  const out: number[] = [];
  for (let offset = 0; offset < total; offset++) { const dow = utc(addDaysIso(from, offset)).getUTCDay(); if (dow === 0 || dow === 6) out.push(offset); }
  return out;
}

/** Charge et capacité d'un poste, regroupées par période de l'échelle (entre deux repères). */
export function segmentLoads(days: { day: string; capacity: number; load: number }[], from: string, total: number,
  ticks: { offset: number }[]): { offset: number; span: number; load: number; capacity: number }[] {
  const start = utc(from).getTime();
  return ticks.map((t, i) => {
    const end = i + 1 < ticks.length ? ticks[i + 1].offset : total;
    let load = 0, capacity = 0;
    for (const d of days) { const o = Math.round((utc(d.day).getTime() - start) / 864e5);
      if (o >= t.offset && o < end) { load += Number(d.load); capacity += Number(d.capacity); } }
    return { offset: t.offset, span: end - t.offset, load, capacity };
  });
}

export type GanttSituation = "late" | "in_progress" | "released" | "draft" | "done" | "done_late";
/** Situation d'un ordre sur la frise. En retard : ordre ouvert dont la fin prévue (à défaut le début) est passée. */
export function ganttSituation(o: { status: string; planned_start: string | null; planned_end: string | null; actual_end?: string | null }, today: string): GanttSituation {
  const end = o.planned_end ?? o.planned_start;
  // Terminé : en retard si le dernier jour travaillé dépasse la fin prévue.
  if (o.status === "technically_closed") return end && o.actual_end && o.actual_end > end ? "done_late" : "done";
  if (end && end < today) return "late";
  return o.status === "in_progress" ? "in_progress" : o.status === "released" ? "released" : "draft";
}

/** Niveau de charge d'un poste sur une période : rien, chargé, presque plein (80 %), en surcharge. */
export function loadLevel(load: number, capacity: number): "none" | "ok" | "full" | "over" {
  return load <= 0 ? "none" : load > capacity ? "over" : load >= capacity * 0.8 ? "full" : "ok";
}
