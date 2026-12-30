import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
/*
 * V365 — écritures d'abonnement et extournes. Calculs d'affichage seulement : la base valide le modèle
 * (guard_gl_recurring_entry) et calcule les échéances ; ce module en donne l'aperçu avant l'enregistrement.
 */
export type Frequency = "once" | "monthly" | "quarterly" | "yearly";

export interface RecurringLine { account_id: string; description?: string; debit: number; credit: number }

export const FREQUENCY_LABELS: Record<Frequency, string> = lazyValue(() => ({
  once: tr("gl:labels.frequency_once"),
  monthly: tr("gl:labels.frequency_monthly"),
  quarterly: tr("gl:labels.frequency_quarterly"),
  yearly: tr("gl:labels.frequency_yearly"),
}));

const STEP: Record<Frequency, number> = { once: 1, monthly: 1, quarterly: 3, yearly: 12 };

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Jour du mois ramené au dernier jour des mois plus courts (même règle que gl_recurring_day). */
export function dayIn(year: number, month: number, day: number): string {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return iso(year, month, Math.min(day, last));
}

/** Prochaines échéances à partir de la date de début (même règle que gl_recurring_first / _after). */
export function upcomingDates(frequency: Frequency, day: number, start: string, end: string | null, count = 3): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return [];
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7)) - 1;
  let d = dayIn(y, m, day);
  if (d < start) { m += STEP[frequency]; y += Math.floor(m / 12); m %= 12; d = dayIn(y, m, day); }
  const out: string[] = [];
  while (out.length < count && (!end || d <= end)) {
    out.push(d);
    if (frequency === "once") break;
    m += STEP[frequency]; y += Math.floor(m / 12); m %= 12; d = dayIn(y, m, day);
  }
  return out;
}

/** Date de l'extourne : premier jour du mois suivant l'écriture. */
export function reversalDate(runDate: string): string {
  const y = Number(runDate.slice(0, 4)); const m = Number(runDate.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** Problèmes visibles avant l'enregistrement (en centimes pour éviter les arrondis flottants). */
export function lineIssues(lines: RecurringLine[]): string[] {
  const issues: string[] = [];
  const filled = lines.filter((l) => l.account_id);
  if (filled.length < 2) issues.push(tr("gl:messages.recurring_two_lines"));
  if (filled.some((l) => (l.debit > 0) === (l.credit > 0) || l.debit < 0 || l.credit < 0)) issues.push(tr("gl:messages.recurring_one_side"));
  const cents = (k: "debit" | "credit") => filled.reduce((s, l) => s + Math.round(l[k] * 100), 0);
  if (cents("debit") !== cents("credit")) issues.push(tr("gl:messages.recurring_balanced"));
  return issues;
}
