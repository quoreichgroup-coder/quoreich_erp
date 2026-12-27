/**
 * Maintenance après MVP, lot E6 (V443) : équipes, cycles de rotation et disponibilité des personnes.
 * Le calcul fait foi en base ; ces fonctions servent à la saisie (cycle) et à l'affichage (états, aperçu).
 */
import { tr } from "@/i18n";

/** États renvoyés par la base, sans motif ni type d'absence. « outside » : jour hors du rattachement à l'équipe. */
export type AvailabilityState = "work" | "partial" | "rest" | "holiday" | "absent" | "unknown" | "outside";

export interface RotationPattern { id: string; code: string; name: string; day_hours: number[]; active: boolean; version: number }
export interface CrewMember { employee_id: string; valid_from: string; valid_to: string | null; name: string; matricule: string | null }
export interface Crew {
  id: string; code: string; name: string; work_center_id: string; work_center_code: string; work_center_name: string;
  rotation_id: string | null; cycle_start: string | null; headcount?: number | null; active: boolean; version: number; members: CrewMember[];
}
export interface CrewEmployee { id: string; matricule: string | null; name: string; has_user: boolean }
export interface CrewsData { rotations: RotationPattern[]; crews: Crew[]; employees: CrewEmployee[] }
export interface CrewCalendarDay { day: string; state: AvailabilityState; hours: number | null }
export interface CrewCalendar {
  crew_id: string; month: string; from: string; to: string;
  /** V505 : journée de l'équipe elle-même, sans les congés. */
  shift?: CrewCalendarDay[];
  members: { employee_id: string; name: string; days: CrewCalendarDay[] }[];
}

/** Ces états avertissent à l'affectation (et la bloquent si la société l'a choisi). */
const UNAVAILABLE: readonly AvailabilityState[] = ["absent", "rest", "holiday"];
export function isUnavailable(state: string | null | undefined): boolean {
  return UNAVAILABLE.includes(state as AvailabilityState);
}

export function availabilityLabel(state: string | null | undefined): string {
  switch (state) {
    case "work": return tr("maintenance:crews.state_work");
    case "partial": return tr("maintenance:crews.state_partial");
    case "rest": return tr("maintenance:crews.state_rest");
    case "holiday": return tr("maintenance:crews.state_holiday");
    case "absent": return tr("maintenance:crews.state_absent");
    case "outside": return tr("maintenance:crews.state_outside");
    default: return tr("maintenance:crews.state_unknown");
  }
}

/** Lettre courte d'un jour dans la grille mensuelle (T, P, R, F, A, ·). */
export function availabilityLetter(state: AvailabilityState): string {
  return ({ work: "T", partial: "P", rest: "R", holiday: "F", absent: "A", unknown: "?", outside: "·" } as const)[state];
}

function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Rang (0..longueur-1) d'un jour dans un cycle qui commence au premier jour donné, y compris avant ce jour. */
export function cycleIndex(day: string, start: string, length: number): number {
  if (!Number.isInteger(length) || length < 1) throw new RangeError("Cycle vide");
  const diff = dayNumber(day) - dayNumber(start);
  return ((diff % length) + length) % length;
}

export function cycleHours(pattern: number[], start: string, day: string): number {
  return pattern[cycleIndex(day, start, pattern.length)];
}

/**
 * Saisie d'un cycle : « 14x12, 14x0 » (14 jours à 12 h puis 14 jours de repos) ou « 12, 12, 0, 0 ».
 * Virgule décimale acceptée dans les heures (« 5x7,5 »). Renvoie null si la saisie est invalide.
 */
export function parseCycle(text: string): number[] | null {
  // Séparateurs : point-virgule, virgule suivie d'une espace, ou espace. Une virgule collée est décimale (« 7,5 »).
  const parts = text.trim().split(/\s*;\s*|,\s+|\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  const out: number[] = [];
  for (const part of parts) {
    const m = /^(?:(\d+)\s*[x×*]\s*)?(\d+(?:[.,]\d+)?)$/.exec(part);
    if (!m) return null;
    const count = m[1] ? Number(m[1]) : 1;
    const hours = Number(m[2].replace(",", "."));
    if (!Number.isFinite(hours) || hours < 0 || hours > 24 || count < 1) return null;
    for (let i = 0; i < count; i++) out.push(hours);
    if (out.length > 366) return null;
  }
  return out.some((h) => h > 0) ? out : null;
}

/** Forme compacte d'un cycle, celle de la saisie : « 14x12, 14x0 ». */
export function formatCycle(hours: number[]): string {
  const runs: { count: number; hours: number }[] = [];
  for (const h of hours) {
    const last = runs[runs.length - 1];
    if (last && last.hours === h) last.count++;
    else runs.push({ count: 1, hours: h });
  }
  return runs.map((r) => `${r.count}x${String(r.hours).replace(".", ",")}`).join(", ");
}

/** Description lisible : « 14 j à 12 h, 14 j de repos (28 jours) ». */
export function describeCycle(hours: number[]): string {
  const runs = formatCycle(hours).split(", ").map((run) => {
    const [count, h] = run.split("x");
    return h === "0" ? tr("maintenance:crews.run_rest", { count: Number(count) })
      : tr("maintenance:crews.run_work", { count: Number(count), hours: h });
  });
  return tr("maintenance:crews.cycle_summary", { runs: runs.join(", "), days: hours.length });
}

/** Cycles courants proposés à la saisie ; chaque société garde le sien ou écrit le sien. */
export const CYCLE_PRESETS = ["7x12, 7x0", "14x12, 14x0", "21x12, 21x0", "2x12, 2x0", "5x8, 2x0"] as const;

/** Nom courant d'un cycle « travail / repos » : « 7/7 à 12 h ». */
export function presetLabel(cycle: string): string {
  const hours = parseCycle(cycle) ?? [], worked = hours.filter((h) => h > 0);
  return tr("maintenance:crews.preset", { worked: worked.length, rest: hours.length - worked.length, hours: String(worked[0] ?? 0) });
}

const shiftDay = (iso: string, n: number) => new Date((dayNumber(iso) + n) * 86_400_000).toISOString().slice(0, 10);
const validDay = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso));

/** Rotation « travail puis repos » à heures égales : jours travaillés, jours de repos, heures par jour. null pour un cycle plus composé. */
export interface SimpleCycle { work: number; rest: number; hours: number }
export function simpleCycle(pattern: number[]): SimpleCycle | null {
  const work = pattern.findIndex((h) => h === 0), n = work === -1 ? pattern.length : work;
  if (n === 0 || pattern.slice(0, n).some((h) => h !== pattern[0]) || pattern.slice(n).some((h) => h !== 0)) return null;
  return { work: n, rest: pattern.length - n, hours: pattern[0] };
}
export const cyclePattern = (c: SimpleCycle): number[] => [...Array<number>(c.work).fill(c.hours), ...Array<number>(c.rest).fill(0)];

/** Dates d'un tour : la montée et la descente sont travaillées, le repos va du lendemain à la veille de la montée suivante. */
export interface TurnDates { up: string; down: string; next: string }
export const turnDates = (up: string, c: SimpleCycle): TurnDates => ({ up, down: shiftDay(up, c.work - 1), next: shiftDay(up, c.work + c.rest) });
/** Nouvelle descente : le nombre de jours travaillés change, la durée du repos reste. null si elle précède la montée. */
export function withDown(c: SimpleCycle, up: string, down: string): SimpleCycle | null {
  if (![up, down].every(validDay)) return null;
  const work = dayNumber(down) - dayNumber(up) + 1;
  return work >= 1 && work + c.rest <= 366 ? { ...c, work } : null;
}
/** Cycle donné par trois dates ; null si la descente précède la montée, si la montée suivante ne la suit pas, ou au-delà de 366 jours. */
export function cycleFromDates({ up, down, next }: TurnDates, hours: number): SimpleCycle | null {
  if (![up, down, next].every(validDay) || !(hours > 0 && hours <= 24)) return null;
  const work = dayNumber(down) - dayNumber(up) + 1, rest = dayNumber(next) - dayNumber(down) - 1;
  return work >= 1 && rest >= 0 && work + rest <= 366 ? { work, rest, hours } : null;
}

/** Où en est une équipe un jour donné : en service jusqu'à la descente, ou en repos jusqu'à la montée. null sans rotation simple. */
export function crewTurn(pattern: number[], start: string, day: string): { on: boolean; until: string } | null {
  const c = simpleCycle(pattern);
  if (!c || c.rest === 0) return null;
  const i = cycleIndex(day, start, pattern.length);
  return i < c.work ? { on: true, until: shiftDay(day, c.work - 1 - i) } : { on: false, until: shiftDay(day, pattern.length - i) };
}

/** Ce que suit la capacité d'un poste : ses équipes et leurs cycles, sinon son effectif et son calendrier. */
export function capacityBasis(center: { hours_per_day?: number; headcount?: number;
  crews?: { code: string; name: string; day_hours: number[] | null; headcount: number | null; members: number }[] }): string {
  if (center.crews?.length) return center.crews.map((c) => tr("maintenance:crews.basis_crew", { name: c.name, count: c.members || c.headcount || 0,
    cycle: c.day_hours ? describeCycle(c.day_hours) : tr("maintenance:crews.basis_calendar") })).join(" · ");
  return center.headcount === undefined ? "" : tr("maintenance:crews.basis_center", { count: center.headcount, hours: String(Number(center.hours_per_day)).replace(".", ",") });
}

/** Rattachements qui se chevauchent dans la liste saisie (la base refuse aussi ceux d'autres équipes). */
export function overlappingMembers(members: { employee_id: string; valid_from: string; valid_to: string | null }[]): string[] {
  const clash = new Set<string>();
  members.forEach((a, i) => members.slice(i + 1).forEach((b) => {
    if (a.employee_id !== b.employee_id) return;
    const aEnd = a.valid_to ?? "9999-12-31", bEnd = b.valid_to ?? "9999-12-31";
    if (a.valid_from <= bEnd && b.valid_from <= aEnd) clash.add(a.employee_id);
  }));
  return [...clash];
}
