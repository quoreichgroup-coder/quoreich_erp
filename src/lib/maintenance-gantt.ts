// Gantt de la Maintenance : échelle de temps, loupe et extension de la fenêtre. Logique pure, sans écran.
// La fenêtre lue par la base est bornée à six mois (read_planning) : l'échelle s'arrête donc au trimestre.

export type GanttScale = "day" | "week" | "month" | "quarter";
export const GANTT_SCALES: GanttScale[] = ["day", "week", "month", "quarter"];
/** Jours ajoutés par « Période précédente » ou « Période suivante », selon l'échelle. */
export const SCALE_PERIOD: Record<GanttScale, number> = { day: 1, week: 7, month: 30, quarter: 91 };
/** Fenêtre la plus longue que la base accepte, en jours (du … au … inclus). */
export const MAX_WINDOW_DAYS = 187;
export const MAX_ZOOM = 6;
/** Loupe de départ : au jour, il faut plus de largeur pour lire chaque colonne. */
export const DEFAULT_ZOOM: Record<GanttScale, number> = { day: 2, week: 0, month: 0, quarter: 0 };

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
