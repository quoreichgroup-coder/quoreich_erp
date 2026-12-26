import { parseAmount, type PlanCycleDraft } from "@/lib/maintenance";

/** Un appel prévu : un ordre, même quand plusieurs cycles tombent ensemble. */
export interface PlanForecastCall {
  due_date: string | null; due_counter: number | null; call_date: string | null; estimated: boolean; waiting_completion: boolean; cycles: string[];
}
export interface PlanForecast { calls: PlanForecastCall[]; more: boolean; months: number; today: string }

/** Un intervalle que la base accepte : positif, et entier hors compteur. */
export function cyclesReady(cycles: PlanCycleDraft[], kind: "time" | "counter"): boolean {
  return cycles.length > 0 && cycles.every((c) => {
    const n = parseAmount(c.interval) ?? 0;
    return n > 0 && (kind === "counter" || (Number.isInteger(n) && n <= 1200));
  });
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
