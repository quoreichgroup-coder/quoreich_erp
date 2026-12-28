import { parseAmount, type PlanCycleDraft } from "@/lib/maintenance";

/** Un appel prévu : un ordre, même quand plusieurs cycles tombent ensemble. */
export interface PlanForecastCall {
  due_date: string | null; due_counter: number | null; call_date: string | null; estimated: boolean; waiting_completion: boolean; cycles: string[];
  /** V509 : le plan attend que l'ordre précédent soit fait. */ held?: boolean;
  /** V520 : jour prévu des travaux (jour travaillé voisin de l'échéance, selon le réglage du plan). */ planned_on?: string | null;
  /** V521 : cycles avancés dans cet ordre, avec leur propre échéance. */ advanced?: { cycle: string; due_date: string }[];
}
export interface PlanForecast { calls: PlanForecastCall[]; more: boolean; months: number; today: string; /** V520 : une gamme sans poste de travail. */ no_center?: boolean }

/** Un intervalle que la base accepte : positif, et entier hors compteur. */
export function cyclesReady(cycles: PlanCycleDraft[], kind: "time" | "counter"): boolean {
  return cycles.length > 0 && cycles.every((c) => {
    const n = parseAmount(c.interval) ?? 0;
    return n > 0 && (kind === "counter" || (Number.isInteger(n) && n <= 1200));
  });
}

const DAY = 86_400_000;
/** Jour des travaux à annoncer : seulement s'il diffère de l'échéance et n'est pas déjà passé. */
export const shiftedDay = (call: { due_date: string | null; planned_on?: string | null }, today: string): string | null =>
  call.planned_on && call.planned_on !== call.due_date && call.planned_on >= today ? call.planned_on : null;

/** Jours pour préparer le travail : de la création de l'ordre (aujourd'hui au plus tôt) au jour prévu des travaux. */
export function preparationDays(call: PlanForecastCall, today: string): number | null {
  if (!call.due_date || !call.call_date) return null;
  const from = call.call_date > today ? call.call_date : today;
  return Math.max(0, Math.round((Date.parse(call.planned_on ?? call.due_date) - Date.parse(from)) / DAY));
}

/** Regroupement permis, en jours : moins que le cycle le plus court, 30 au plus (même règle que la base, V521). */
export function groupLimit(cycles: PlanCycleDraft[]): number {
  const length = { day: 1, week: 7, month: 28, counter: 1 };
  return Math.max(0, Math.min(30, ...cycles.map((c) => (parseAmount(c.interval) ?? 0) * length[c.unit] - 1)));
}

/** Avance plus longue que le cycle le plus court : l'ordre attend alors l'échéance précédente (même règle que la base, V509). */
export function leadExceedsCycle(cycles: PlanCycleDraft[], days: number): boolean {
  const length = { day: 1, week: 7, month: 30, counter: Infinity };
  return cycles.some((c) => { const n = parseAmount(c.interval) ?? 0; return n > 0 && days > n * length[c.unit]; });
}

/** Ordres créés dès que le plan est programmé : la date de création est déjà atteinte. */
export function immediateCalls(forecast: PlanForecast): number {
  return forecast.calls.filter((c) => c.call_date !== null && c.call_date <= forecast.today).length;
}

/**
 * Appels par mois. Quand la liste est coupée, la frise s'arrête au dernier mois listé : un mois vide y veut toujours
 * dire « rien de prévu », jamais « non affiché ».
 */
export function forecastMonths(forecast: PlanForecast): { month: string; count: number }[] {
  const dated = forecast.calls.flatMap((c) => (c.due_date ? [c.due_date.slice(0, 7)] : []));
  if (dated.length === 0) return [];
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
  const first = Math.min(index(forecast.today), index(dated[0]));
  const last = forecast.more ? index(dated[dated.length - 1]) : index(forecast.today) + forecast.months;
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => {
    const month = `${Math.floor((first + i) / 12)}-${String(((first + i) % 12) + 1).padStart(2, "0")}`;
    return { month, count: dated.filter((d) => d === month).length };
  });
}
