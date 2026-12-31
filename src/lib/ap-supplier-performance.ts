/**
 * Performance de paiement des fournisseurs (audit 51, GAP-019).
 *
 * Modèle SAP (historique de paiement FK10N, « days in arrears ») et Oracle Payables (Supplier Payment Performance) :
 * une facture soldée est jugée sur sa date de règlement (`paid_on`, V392) comparée à son échéance enregistrée
 * (`due_date`, V390). L'ancien calcul comptait le délai jusqu'à aujourd'hui et prenait le délai du fournisseur comme
 * échéance : une facture payée à temps il y a un an apparaissait « en retard ».
 */

export interface PerformanceInvoice {
  supplier_id?: string | null;
  supplier?: { name?: string | null; payment_terms?: number | null } | null;
  total?: number | string | null;
  invoice_date?: string | null;
  due_date?: string | null;
  status?: string | null;
  paid_on?: string | null;
  /** Ignoré : seul le statut « paid » dit qu'une facture est soldée (un montant payé égal au total peut venir d'un avoir en attente). */
  amount_paid?: number | string | null;
}

export interface SupplierPerformance {
  supplierId: string;
  supplier: string;
  total: number;
  invoices: number;
  /** Factures soldées dont la date de règlement est connue. */
  paidCount: number;
  paidOnTime: number;
  paidLate: number;
  /** Factures soldées sans date de règlement (historique non reconstitué) : exclues des ratios. */
  unknownDate: number;
  /** Délai moyen facture → règlement, en jours. */
  avgDaysToPay: number | null;
  /** Retard moyen des factures payées après l'échéance, en jours. */
  avgDaysLate: number | null;
  onTimeRate: number | null;
  status: "good" | "warning" | "overdue" | "none";
}

const DAY = 86_400_000;

/** Jours entre deux dates ISO (AAAA-MM-JJ), en UTC pour ignorer les changements d'heure. */
function days(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / DAY);
}

function dueDateOf(inv: PerformanceInvoice): string | null {
  if (inv.due_date) return inv.due_date;
  if (!inv.invoice_date) return null;
  const terms = Number(inv.supplier?.payment_terms ?? 30);
  return new Date(Date.parse(`${inv.invoice_date.slice(0, 10)}T00:00:00Z`) + terms * DAY).toISOString().slice(0, 10);
}

/** Seuils de couleur de la société (V661) : part des factures payées à temps, en %. */
export const ON_TIME_THRESHOLDS = { good: 90, alert: 70 };
export const onTimeThresholds = (s?: { on_time_good_pct?: number | null; on_time_alert_pct?: number | null } | null) =>
  ({ good: Number(s?.on_time_good_pct ?? ON_TIME_THRESHOLDS.good), alert: Number(s?.on_time_alert_pct ?? ON_TIME_THRESHOLDS.alert) });

export function supplierPaymentPerformance(invoices: PerformanceInvoice[], limits = ON_TIME_THRESHOLDS): SupplierPerformance[] {
  const acc = new Map<string, SupplierPerformance & { daysToPay: number; daysLate: number }>();
  for (const inv of invoices) {
    const sid = inv.supplier_id;
    if (!sid) continue;
    const e = acc.get(sid) ?? {
      supplierId: sid, supplier: inv.supplier?.name ?? "—", total: 0, invoices: 0, paidCount: 0, paidOnTime: 0,
      paidLate: 0, unknownDate: 0, avgDaysToPay: null, avgDaysLate: null, onTimeRate: null, status: "none" as const,
      daysToPay: 0, daysLate: 0,
    };
    e.total += Number(inv.total || 0);
    e.invoices += 1;
    if (inv.status === "paid") {
      const due = dueDateOf(inv);
      if (!inv.paid_on || !inv.invoice_date || !due) {
        e.unknownDate += 1;
      } else {
        e.paidCount += 1;
        e.daysToPay += days(inv.invoice_date, inv.paid_on);
        const late = days(due, inv.paid_on);
        if (late > 0) { e.paidLate += 1; e.daysLate += late; } else e.paidOnTime += 1;
      }
    }
    acc.set(sid, e);
  }
  return Array.from(acc.values())
    .map(({ daysToPay, daysLate, ...e }) => {
      const onTimeRate = e.paidCount > 0 ? Math.round((e.paidOnTime / e.paidCount) * 100) : null;
      return {
        ...e,
        avgDaysToPay: e.paidCount > 0 ? Math.round(daysToPay / e.paidCount) : null,
        avgDaysLate: e.paidLate > 0 ? Math.round(daysLate / e.paidLate) : null,
        onTimeRate,
        status: onTimeRate === null ? "none" : onTimeRate < limits.alert ? "overdue" : onTimeRate < limits.good ? "warning" : "good",
      } satisfies SupplierPerformance;
    })
    .sort((a, b) => b.total - a.total);
}
