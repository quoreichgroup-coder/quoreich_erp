/**
 * Concordance entre le coût réel des ordres de maintenance et le grand livre (V478, audit 65 D8).
 * Une ligne par ordre et par nature ; l'écart est ce que ni le grand livre ni le passage en attente n'expliquent.
 */
export type MaintenanceNature = "parts" | "labour";
export type MaintenanceGapReason =
  | "labour_not_posted" | "labour_awaiting_close" | "periodic_inventory" | "no_entry" | "no_rate" | "pending_transfer" | "entry_other_period" | "amount_differs";

export interface MaintenanceGlRow {
  order_id: string; order_number: string; nature: MaintenanceNature;
  order_amount: number; gl_amount: number; pending_amount: number; other_period_amount: number; unvalued_hours: number;
  reason: MaintenanceGapReason | null;
}
export interface MaintenanceGlTotal {
  nature: MaintenanceNature; order_amount: number; gl_amount: number; pending_amount: number; other_period_amount: number; gap: number;
  unvalued_hours: number;
}

/** Les écarts qui viennent d'un réglage de la société : attendus, à expliquer et non à corriger. */
const EXPECTED: ReadonlySet<MaintenanceGapReason> = new Set(["labour_not_posted", "labour_awaiting_close", "periodic_inventory", "pending_transfer", "entry_other_period", "no_rate"]);

const round2 = (n: number) => Math.round(n * 100) / 100;
export const gapOf = (r: Pick<MaintenanceGlRow, "order_amount" | "gl_amount" | "pending_amount">) =>
  round2(r.order_amount - r.gl_amount - r.pending_amount);

export function toRow(r: any): MaintenanceGlRow {
  return { ...r, order_amount: Number(r.order_amount), gl_amount: Number(r.gl_amount), pending_amount: Number(r.pending_amount),
    other_period_amount: Number(r.other_period_amount ?? 0), unvalued_hours: Number(r.unvalued_hours) };
}

/** « ok » : concordant ; « expected » : écart dû à un réglage ; « anomaly » : écart à examiner. */
export function rowState(r: MaintenanceGlRow): "ok" | "expected" | "anomaly" {
  if (r.reason === null) return "ok";
  return EXPECTED.has(r.reason) ? "expected" : "anomaly";
}

export function totals(rows: MaintenanceGlRow[]): MaintenanceGlTotal[] {
  return (["parts", "labour"] as const).map((nature) => {
    const of = rows.filter((r) => r.nature === nature);
    const sum = (k: "order_amount" | "gl_amount" | "pending_amount" | "other_period_amount" | "unvalued_hours") => round2(of.reduce((s, r) => s + r[k], 0));
    const t = { nature, order_amount: sum("order_amount"), gl_amount: sum("gl_amount"), pending_amount: sum("pending_amount"),
      other_period_amount: sum("other_period_amount"), unvalued_hours: sum("unvalued_hours") };
    return { ...t, gap: gapOf(t) };
  });
}

/** Lignes à montrer : celles qui ne concordent pas, les anomalies d'abord. */
export function rowsToExplain(rows: MaintenanceGlRow[]): MaintenanceGlRow[] {
  const rank = { anomaly: 0, expected: 1, ok: 2 };
  return rows.filter((r) => rowState(r) !== "ok")
    .sort((a, b) => rank[rowState(a)] - rank[rowState(b)] || a.order_number.localeCompare(b.order_number) || a.nature.localeCompare(b.nature));
}
