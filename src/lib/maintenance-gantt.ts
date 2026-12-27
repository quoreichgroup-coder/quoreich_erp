// Gantt de la Maintenance : périodes, colonnes, loupe et charge. Logique pure, sans écran.
// Une échelle est une période du calendrier (semaine, mois, trimestre, semestre) découpée en colonnes. La fenêtre lue par la
// base est bornée à six mois (read_planning) : l'échelle s'arrête donc au semestre. Le jour est le grain le plus fin.

import type { AvailabilityState } from "@/lib/maintenance-crews";

export type GanttScale = "week" | "month" | "quarter" | "half";
export const GANTT_SCALES: GanttScale[] = ["week", "month", "quarter", "half"];
/** Découpage d'une période en colonnes. */
export const SCALE_COLUMN: Record<GanttScale, "day" | "week" | "month"> = { week: "day", month: "day", quarter: "week", half: "month" };
/** Largeur d'une colonne à la loupe de départ, en rem : assez pour y lire « 43/16 ». Au-delà du cadre, la frise défile. */
const COLUMN_REM: Record<GanttScale, number> = { week: 5, month: 2.4, quarter: 4, half: 7 };
/** Fenêtre la plus longue que la base accepte, en jours (du … au … inclus). */
export const MAX_WINDOW_DAYS = 187;
export const MAX_ZOOM = 4;
/** Jours visibles devant aujourd'hui à l'ouverture : en fin de mois, le mois suivant est déjà là. */
const AHEAD_DAYS = 14;

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const addDaysIso = (iso: string, n: number) => { const d = utc(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / 864e5) + 1;
export interface GanttWindow { from: string; to: string }

/** Période du calendrier qui contient un jour : semaine du lundi au dimanche, mois, trimestre ou semestre. */
export function calendarPeriod(day: string, scale: GanttScale): GanttWindow {
  const d = utc(day);
  if (scale === "week") { const from = addDaysIso(day, -((d.getUTCDay() + 6) % 7)); return { from, to: addDaysIso(from, 6) }; }
  const months = scale === "month" ? 1 : scale === "quarter" ? 3 : 6, first = d.getUTCMonth() - (d.getUTCMonth() % months);
  const iso = (month: number, date: number) => new Date(Date.UTC(d.getUTCFullYear(), month, date)).toISOString().slice(0, 10);
  return { from: iso(first, 1), to: iso(first + months, 0) };
}

/**
 * Ajoute la période voisine à la fenêtre sans la remplacer : avant (le début recule) ou après (la fin avance).
 * Rend null quand la fenêtre dépasserait ce que la base accepte.
 */
export function extendWindow(w: GanttWindow, side: "before" | "after", scale: GanttScale): GanttWindow | null {
  const next = side === "before" ? { from: calendarPeriod(addDaysIso(w.from, -1), scale).from, to: w.to }
    : { from: w.from, to: calendarPeriod(addDaysIso(w.to, 1), scale).to };
  return daysBetween(next.from, next.to) > MAX_WINDOW_DAYS ? null : next;
}

/** Fenêtre d'ouverture : la période d'aujourd'hui, prolongée de la suivante s'il reste moins de deux semaines devant soi. */
export function openingWindow(today: string, scale: GanttScale = "month"): GanttWindow {
  const w = calendarPeriod(today, scale);
  return daysBetween(today, w.to) > AHEAD_DAYS ? w : extendWindow(w, "after", scale) ?? w;
}

/** Repères de l'échelle : décalage en jours depuis le début de la fenêtre, et date du repère. */
export function ganttTicks(from: string, total: number, scale: GanttScale): { offset: number; day: string }[] {
  const column = SCALE_COLUMN[scale], ticks: { offset: number; day: string }[] = [];
  for (let offset = 0; offset < total; offset++) {
    const day = addDaysIso(from, offset), d = utc(day);
    if (offset === 0 || column === "day" || (column === "week" ? d.getUTCDay() === 1 : d.getUTCDate() === 1)) ticks.push({ offset, day });
  }
  return ticks;
}

/** Largeur minimale de la frise, en rem : chaque cran de loupe l'agrandit de moitié, chaque période ajoutée l'allonge. */
export const timelineRem = (columns: number, scale: GanttScale, zoom: number) =>
  Math.round(columns * COLUMN_REM[scale] * 1.5 ** Math.min(MAX_ZOOM, Math.max(0, zoom)) * 10) / 10;

/** Durée d'un ordre en jours, bornes comprises ; sans fin, un jour. */
export function durationDays(start: string | null, end: string | null): number | null {
  if (!start) return null;
  return Math.max(1, Math.round((utc(end ?? start).getTime() - utc(start).getTime()) / 864e5) + 1);
}

/** Numéro de semaine ISO 8601 d'un jour. */
export function isoWeek(day: string): number {
  const d = utc(day); const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  return Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}

/** Bandeau du haut de la frise : un groupe par mois, ou par année au semestre. */
export function ganttGroups(from: string, total: number, scale: GanttScale): { offset: number; span: number; day: string }[] {
  const byYear = scale === "half";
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

export type LoadLevel = "none" | "under" | "ok" | "over";
/** Niveau de charge : sous-chargé avant le seuil bas (en %), normal jusqu'à 100 %, en surcharge au-delà ; inconnu sans capacité connue. */
export function loadLevel(load: number, capacity: number | null, low = 80): LoadLevel {
  return load <= 0 || capacity === null ? "none" : load > capacity ? "over" : load * 100 >= capacity * low ? "ok" : "under";
}

/** Indicateurs de la sélection, colonne par colonne : charge et capacité des postes, ordres présents, jours d'arrêt planifié. */
export function periodFigures({ centers, orders, shutdowns, from, total, ticks }: {
  centers: { days: { day: string; capacity: number; load: number }[] }[]; orders: { planned_start: string | null; planned_end: string | null }[];
  shutdowns: { start_date: string; end_date: string; status: string }[]; from: string; total: number; ticks: { offset: number }[];
}) {
  const parts = centers.map((c) => segmentLoads(c.days, from, total, ticks));
  const bands = shutdowns.filter((s) => s.status !== "cancelled");
  const figures = (first: string, last: string, load: number, capacity: number) => {
    let stopped = 0;
    for (let day = first; day <= last; day = addDaysIso(day, 1)) if (bands.some((s) => s.start_date <= day && s.end_date >= day)) stopped++;
    return { load, capacity, rate: capacity > 0 ? Math.round((load / capacity) * 100) : null, stopped,
      orders: orders.filter((o) => o.planned_start && o.planned_start <= last && (o.planned_end ?? o.planned_start) >= first).length };
  };
  const columns = ticks.map((t, i) => {
    const end = i + 1 < ticks.length ? ticks[i + 1].offset : total;
    return { offset: t.offset, span: end - t.offset, ...figures(addDaysIso(from, t.offset), addDaysIso(from, end - 1),
      parts.reduce((s, p) => s + p[i].load, 0), parts.reduce((s, p) => s + p[i].capacity, 0)) };
  });
  const sum = (key: "load" | "capacity") => columns.reduce((s, c) => s + c[key], 0);
  return { columns, total: figures(from, addDaysIso(from, total - 1), sum("load"), sum("capacity")) };
}
export type PeriodFigures = ReturnType<typeof periodFigures>;

/** Une personne d'un poste : présence inconnue (null) hors de l'équipe du poste ce jour-là. */
export interface CenterPerson { id: string; name: string; in_crew: boolean; crew_id?: string | null; days: { day: string; capacity: number | null; load: number; state?: AvailabilityState }[] }
/** V508 : journée d'une équipe du poste, sans les congés. */
export interface CenterCrew { id: string; code: string; name: string; headcount: number | null; days: { day: string; state: AvailabilityState; hours: number }[] }
export interface StateBand { state: AvailabilityState; offset: number; span: number; from: string; to: string; hours: number }
/** Jours consécutifs de même état et de mêmes heures, en bandes continues sur l'axe du Gantt. */
export function stateBands(days: CenterCrew["days"], from: string): StateBand[] {
  const out: StateBand[] = [];
  for (const d of days) {
    const last = out[out.length - 1], hours = Number(d.hours ?? 0);
    if (last && last.state === d.state && last.hours === hours) { last.span++; last.to = d.day; }
    else out.push({ state: d.state, hours, offset: Math.round((utc(d.day).getTime() - utc(from).getTime()) / 864e5), span: 1, from: d.day, to: d.day });
  }
  return out;
}
const OFF: readonly AvailabilityState[] = ["rest", "holiday", "absent"];
/** État commun à toute une colonne quand personne n'y travaille : un seul état, sinon repos. null dès qu'un jour est travaillé ou inconnu. */
function offState(states: (AvailabilityState | undefined)[]): AvailabilityState | null {
  if (!states.length || states.some((s) => !s || !OFF.includes(s))) return null;
  return states.every((s) => s === states[0]) ? states[0]! : "rest";
}
/** Comme segmentLoads ; la capacité reste inconnue si aucun jour de la colonne ne la donne. */
export function personLoads(person: CenterPerson, from: string, total: number, ticks: { offset: number }[]) {
  const known = new Set(person.days.filter((d) => d.capacity !== null).map((d) => Math.round((utc(d.day).getTime() - utc(from).getTime()) / 864e5)));
  return segmentLoads(person.days.map((d) => ({ ...d, capacity: d.capacity ?? 0 })), from, total, ticks)
    .map((s) => { const last = addDaysIso(from, s.offset + s.span - 1), first = addDaysIso(from, s.offset);
      return { ...s, off: offState(person.days.filter((d) => d.day >= first && d.day <= last).map((d) => d.state)),
        capacity: Array.from({ length: s.span }, (_, i) => s.offset + i).some((o) => known.has(o)) ? s.capacity : null }; });
}
