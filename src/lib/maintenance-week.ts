// Semaine des ressources (V500) : disponible, prévu, réalisé et travail ajouté, par jour et par personne.
export interface WeekDay { day: string; available: number; planned: number; done: number; operations: number; operations_done: number; actual: number; extra: number }
export type PersonState = "work" | "rest" | "holiday" | "absent" | "partial" | "unknown";
export interface PersonDay { day: string; state: PersonState; capacity: number | null; planned: number; actual: number }
export interface WeekPerson { id: string; name: string; in_crew: boolean; days: PersonDay[] }
export interface WeekPending { id: string; order_id: string; number: string; title: string; seq: number; description: string; day: string; hours: number; center: string | null; person: string | null }
export interface WeekResources {
  from: string; to: string; today: string; days: WeekDay[]; people: WeekPerson[]; unassigned: number; pending: WeekPending[];
  reasons: { label: string | null; orders: number }[];
}

const add = (rows: readonly number[]) => Math.round(rows.reduce((n, x) => n + Number(x), 0) * 100) / 100;
const share = (part: number, whole: number) => (whole > 0 ? Math.round((1000 * part) / whole) / 10 : null);

/** Chiffres de la semaine ; un taux sans base reste nul, jamais zéro. */
export function weekTotals(days: readonly WeekDay[]) {
  const available = add(days.map((d) => d.available)), planned = add(days.map((d) => d.planned)), done = add(days.map((d) => d.done));
  const actual = add(days.map((d) => d.actual)), extra = add(days.map((d) => d.extra));
  return { available, planned, done, actual, extra, load: share(planned, available), completed: share(done, planned), unplanned: share(extra, actual) };
}

export const personTotals = (p: WeekPerson) => ({ capacity: add(p.days.map((d) => d.capacity ?? 0)), planned: add(p.days.map((d) => d.planned)), actual: add(p.days.map((d) => d.actual)) });
/** Du travail prévu un jour sans présence, ou plus d'heures que la présence : la case est à revoir. */
export const dayOverload = (d: PersonDay) => d.capacity !== null && Number(d.planned) > Number(d.capacity);
