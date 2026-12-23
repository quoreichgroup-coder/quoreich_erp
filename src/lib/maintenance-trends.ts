/**
 * Tendances mensuelles Maintenance (lot E1, V440). Chaque point vient de la base : les indicateurs de période sont ceux
 * de l'écran Indicateurs pour le mois ; le carnet est reconstruit en fin de mois ; les coûts sont au mois des travaux.
 * Une valeur inconnue reste null : le graphique montre un trou, jamais un zéro inventé.
 */
export type TrendMonths = 3 | 6 | 12;
export const TREND_MONTHS: TrendMonths[] = [3, 6, 12];

export interface MaintenanceTrendPoint {
  month: string; from: string; to: string; partial: boolean;
  backlog_orders: number; created_orders: number; closed_orders: number;
  preventive_compliance_pct: number | null; preventive_due: number; preventive_on_time: number; preventive_skipped: number;
  preventive_hours: number; corrective_hours: number; failures: number;
  mttr_hours: number | null; mtbf_hours: number | null; availability_pct: number | null; availability_equipment_count: number;
  costs: { labour: number; parts: number; services: number; total: number; labour_hours_without_rate: number;
    /** V461 : montants accordés des réclamations de garantie soldées dans le mois ; montrés à part, jamais déduits du total. */
    warranty_recovered?: number };
}
export interface MaintenanceTrends { months: TrendMonths; today: string; points: MaintenanceTrendPoint[] }

const num = (v: unknown) => (v == null ? null : Number(v));

/** Un point par mois, valeurs numériques ; les inconnues restent null. */
export function trendSeries(points: MaintenanceTrendPoint[]) {
  return points.map((p) => ({
    month: p.month, partial: p.partial,
    backlog: Number(p.backlog_orders), created: Number(p.created_orders), closed: Number(p.closed_orders),
    compliance: num(p.preventive_compliance_pct), due: Number(p.preventive_due),
    availability: num(p.availability_pct), mttr: num(p.mttr_hours), mtbf: num(p.mtbf_hours), failures: Number(p.failures),
    labour: Number(p.costs.labour), parts: Number(p.costs.parts), services: Number(p.costs.services), total: Number(p.costs.total),
    unratedHours: Number(p.costs.labour_hours_without_rate), recovered: Number(p.costs.warranty_recovered ?? 0),
  }));
}
export type TrendRow = ReturnType<typeof trendSeries>[number];

/** Vrai si la série a au moins une valeur connue : sinon l'écran montre « Aucune donnée », pas une ligne plate. */
export const hasValues = (rows: TrendRow[], key: keyof TrendRow) => rows.some((r) => r[key] != null);

/** Coûts : vrai seulement si une dépense a été constatée sur la période. */
export const hasCosts = (rows: TrendRow[]) => rows.some((r) => r.labour !== 0 || r.parts !== 0 || r.services !== 0);

/** Heures saisies sans taux sur la période : la main-d'œuvre est alors sous-évaluée, l'écran le dit. */
export const unratedHours = (rows: TrendRow[]) => rows.reduce((s, r) => s + r.unratedHours, 0);

/** Libellé court du mois (« déc. 26 ») dans la langue de l'écran. */
export function monthLabel(month: string, locale: string) {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}
