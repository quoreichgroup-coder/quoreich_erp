// Socle des graphes QERP : calculs purs, sans module ni bibliothèque de graphiques.
// Règles : docs/standard-graphes.md. Une valeur inconnue reste null, jamais zéro.

/** Dix barres au plus : au-delà, le tableau prend le relais. */
export const CHART_MAX = 10;
/** Hauteur d'un graphe à barres horizontales ; la même sert à garder la place pendant le chargement. */
export const rowsHeight = (n: number, per = 40) => ({ height: Math.max(120, 36 + n * per) });
export type Better = "higher" | "lower";

/** Garde les premières lignes et rend le total, pour écrire « 10 sur N ». */
export const topN = <T,>(rows: readonly T[], max = CHART_MAX) => ({ total: rows.length, bars: rows.slice(0, max) });

export interface Reading { label: string; value: number; previousLabel: string | null; delta: number | null }
/**
 * Dernière période complète qui a une valeur, et son écart avec la période juste avant.
 * La période en cours n'entre pas ; un trou juste avant donne un écart inconnu, jamais un écart avec un mois plus ancien.
 */
export function lastReading<T extends { label: string; partial?: boolean }>(rows: readonly T[], pick: (row: T) => number | null | undefined): Reading | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const value = pick(rows[i]);
    if (rows[i].partial || value == null) continue;
    const previous = i > 0 ? pick(rows[i - 1]) : null;
    return { label: rows[i].label, value, previousLabel: previous == null ? null : rows[i - 1].label, delta: previous == null ? null : value - previous };
  }
  return null;
}

/** Objectif tenu ? null sans objectif ou sans valeur : l'écran n'affiche alors aucun jugement. */
export const targetMet = (value: number | null | undefined, target: number | null | undefined, better: Better) =>
  value == null || target == null ? null : better === "higher" ? value >= target : value <= target;

/** Pareto sur un seul axe : part de chacun et cumul, en % du même total. */
export function paretoShares<T>(rows: readonly T[], measure: (row: T) => number) {
  const sorted = rows.map((row) => ({ row, value: measure(row) })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((s, r) => s + r.value, 0);
  let sum = 0;
  return sorted.map((r) => { sum += r.value; return { ...r, share: (100 * r.value) / total, cumulative: Math.min(100, (100 * sum) / total) }; });
}

export interface WaterfallStep { key: string; label: string; amount: number; total?: boolean }
/** Cascade : chaque part flotte sur la somme des précédentes ; un total repart de zéro. */
export function waterfall(steps: readonly WaterfallStep[]) {
  let level = 0;
  return steps.map((s) => {
    const from = s.total ? 0 : level;
    const to = s.total ? s.amount : level + s.amount;
    level = to;
    return { ...s, span: [Math.min(from, to), Math.max(from, to)] as [number, number] };
  });
}

/** Jauge « valeur contre seuil » : le seuil est toujours au milieu, le double du seuil remplit la jauge. */
export const bulletPct = (value: number, target: number) => (target > 0 ? Math.min(100, Math.max(0, (50 * value) / target)) : 0);
