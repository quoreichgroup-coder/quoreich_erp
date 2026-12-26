// Relations logiques entre ordres (V501) : fin-début et début-début, avec un décalage en jours. La base juge et calcule ;
// ici, seulement ce que l'écran montre.
import type { OrderStatus } from "@/lib/maintenance";

export type LinkKind = "finish_start" | "start_start";
export const LINK_KINDS: readonly LinkKind[] = ["finish_start", "start_start"];
export interface LinkedOrder { id: string; number: string; title: string; status: OrderStatus; equipment_code: string; planned_start: string | null; planned_end: string | null }
export interface OrderLink {
  id: string; kind: LinkKind; lag_days: number; predecessor: LinkedOrder; successor: LinkedOrder;
  /** Premier jour possible du suivant ; null si le précédent n'est pas daté. */
  earliest: string | null;
  /** Le suivant est prévu trop tôt. */
  conflict: boolean;
  /** Le précédent n'a pas encore fait ce que le suivant attend. */
  waiting: boolean;
}
export interface SuccessorMove { id: string; number: string; title: string; version: number; old_start: string | null; old_end: string | null; new_start: string; new_end: string | null }

/** Décalage saisi : entier de 0 à 365, vide = 0 ; null si illisible. */
export function parseLag(text: string): number | null {
  const v = text.trim();
  if (v === "") return 0;
  return /^\d{1,3}$/.test(v) && Number(v) <= 365 ? Number(v) : null;
}

export interface Box { left: number; right: number; y: number }
/** Tracé d'une relation entre deux barres, en angles droits, avec une flèche sur le début du suivant. */
export function linkPath(kind: LinkKind, from: Box, to: Box): string {
  const gap = 8, x1 = kind === "start_start" ? from.left : from.right, x2 = to.left;
  if (kind === "start_start") { const x = Math.min(x1, x2) - gap; return `M${x1},${from.y} H${x} V${to.y} H${x2}`; }
  if (x2 - x1 >= 2 * gap) return `M${x1},${from.y} H${x1 + gap} V${to.y} H${x2}`;
  // Le suivant commence avant la fin du précédent : le trait contourne par l'entre-deux des lignes.
  const mid = from.y + (to.y > from.y ? 1 : -1) * Math.min(20, Math.abs(to.y - from.y) / 2);
  return `M${x1},${from.y} H${x1 + gap} V${mid} H${x2 - gap} V${to.y} H${x2}`;
}
