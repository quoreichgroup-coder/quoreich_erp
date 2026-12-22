/**
 * WP31 (décision du propriétaire du 22/12/2026) : mesure de base de la saisie, avant toute cible d'automatisation.
 * La base (V450, gl_automation_baseline) compte les écritures par mois, journal et origine ; ce module les regroupe.
 * La part manuelle = écritures saisies à la main / écritures du groupe. Les contre-passations et les reprises de soldes
 * sont montrées à part : elles ne sont ni générées par un module ni de la saisie courante.
 */
export const ORIGINS = ["generated", "recurring", "imported", "manual", "reversal", "opening"] as const;
export type Origin = (typeof ORIGINS)[number];
export interface BaselineRow { month: string; journal_code: string; origin: Origin; entries: number }
export type Counts = Record<Origin, number> & { total: number };
export interface Group extends Counts { key: string; manualShare: number | null }

const empty = (): Counts => ({ generated: 0, recurring: 0, imported: 0, manual: 0, reversal: 0, opening: 0, total: 0 });

function groupBy(rows: BaselineRow[], keyOf: (r: BaselineRow) => string): Group[] {
  const map = new Map<string, Counts>();
  for (const r of rows) {
    const c = map.get(keyOf(r)) ?? empty();
    const n = Number(r.entries) || 0;
    if ((ORIGINS as readonly string[]).includes(r.origin)) c[r.origin] += n;
    c.total += n;
    map.set(keyOf(r), c);
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([key, c]) => ({ key, ...c, manualShare: c.total > 0 ? (c.manual / c.total) * 100 : null }));
}

export const byMonth = (rows: BaselineRow[]) => groupBy(rows, (r) => r.month);
export const byJournal = (rows: BaselineRow[]) => groupBy(rows, (r) => r.journal_code);
export const overall = (rows: BaselineRow[]): Group => groupBy(rows, () => "*")[0] ?? { key: "*", ...empty(), manualShare: null };
