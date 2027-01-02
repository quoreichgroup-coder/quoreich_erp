import type { FiscalYear } from "@/lib/fiscal-calendar";

/** Délai d'annonce avant la fin du dernier exercice : le temps de créer et d'ouvrir le suivant. */
const NOTICE_DAYS = 45;
const DAY = 86_400_000;
const dayNumber = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY;

export type FiscalNotice =
  | { kind: "none_today" }
  | { kind: "not_open"; code: string }
  | { kind: "ending"; code: string; end: string; days: number; next: "missing" | "not_open" };

/**
 * Exercice manquant, annoncé à l'avance : dès qu'une société a des exercices, la base refuse (QG003) toute pièce datée
 * hors d'un exercice ouvert. Sans cet avis, la société le découvre le 1er janvier. Aucun exercice défini : aucune
 * contrainte en base, donc aucun avis. Un exercice clos n'appelle rien : la clôture est voulue.
 */
export function fiscalNotice(years: FiscalYear[], today: string): FiscalNotice | null {
  if (years.length === 0) return null;
  const current = years.find((y) => y.start_date <= today && today <= y.end_date);
  if (!current) return { kind: "none_today" };
  if (current.status === "not_open") return { kind: "not_open", code: current.code };
  const days = dayNumber(current.end_date) - dayNumber(today);
  if (days > NOTICE_DAYS) return null;
  const next = years.filter((y) => y.start_date > current.end_date).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  if (next && next.status !== "not_open") return null;
  return { kind: "ending", code: current.code, end: current.end_date, days, next: next ? "not_open" : "missing" };
}
