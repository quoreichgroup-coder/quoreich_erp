import { tr } from "@/i18n";
// Balance âgée fournisseurs à date (V240, BL-PRC-09) : regroupement par fournisseur et tranches de retard.
// Les tranches ne sont pas codées en base : l'écran les choisit (bornes en jours, croissantes).
// Une pièce non échue va dans « Non échu » ; un avoir non imputé (montant négatif) aussi, il réduit le dû.

export interface AgingDocument {
  kind: "invoice" | "credit_note";
  supplier_id: string;
  supplier_name: string | null;
  outstanding: number;
  days_overdue: number;
}

export interface AgingSupplierRow {
  supplier_id: string;
  supplier_name: string;
  buckets: number[]; // [non échu, tranche 1, …, au-delà de la dernière borne]
  total: number;
  documents: number;
  max_days_overdue: number;
}

export const DEFAULT_AGING_LIMITS = [30, 60, 90];

/** Bornes valides : entiers > 0, strictement croissants. Une saisie invalide redonne les bornes par défaut. */
export function parseAgingLimits(text: string): number[] {
  const values = text.split(/[\s,;/]+/).filter(Boolean).map(Number);
  const ok = values.length > 0 && values.every((v, i) => Number.isInteger(v) && v > 0 && (i === 0 || v > values[i - 1]));
  return ok ? values : DEFAULT_AGING_LIMITS;
}

export function agingLabels(limits: number[]): string[] {
  const labels = [tr("payables:reporting.aging_current")];
  limits.forEach((l, i) => labels.push(tr("payables:reporting.aging_band", { from: i === 0 ? 1 : limits[i - 1] + 1, to: l })));
  labels.push(tr("payables:reporting.aging_over", { days: limits[limits.length - 1] }));
  return labels;
}

export function bucketIndex(daysOverdue: number, limits: number[]): number {
  if (daysOverdue <= 0) return 0;
  const i = limits.findIndex((l) => daysOverdue <= l);
  return i === -1 ? limits.length + 1 : i + 1;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function agingBySupplier(docs: AgingDocument[], limits: number[]): AgingSupplierRow[] {
  const map = new Map<string, AgingSupplierRow>();
  for (const d of docs) {
    const amount = Number(d.outstanding || 0);
    const days = Number(d.days_overdue || 0);
    const row = map.get(d.supplier_id) ?? {
      supplier_id: d.supplier_id, supplier_name: d.supplier_name ?? "—",
      buckets: new Array(limits.length + 2).fill(0), total: 0, documents: 0, max_days_overdue: 0,
    };
    const b = d.kind === "credit_note" ? 0 : bucketIndex(days, limits);
    row.buckets[b] = round2(row.buckets[b] + amount);
    row.total = round2(row.total + amount);
    row.documents += 1;
    if (d.kind === "invoice") row.max_days_overdue = Math.max(row.max_days_overdue, days);
    map.set(d.supplier_id, row);
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.supplier_name.localeCompare(b.supplier_name));
}

export function agingTotals(rows: AgingSupplierRow[], limits: number[]): { buckets: number[]; total: number } {
  const buckets = new Array(limits.length + 2).fill(0);
  let total = 0;
  for (const r of rows) {
    r.buckets.forEach((v, i) => { buckets[i] = round2(buckets[i] + v); });
    total = round2(total + r.total);
  }
  return { buckets, total };
}
