import { collectionsByMonth, daysSalesOutstanding, receivablesSummary, shiftDate, type ARAgingDocument } from "@/lib/ar-aging";

/*
 * Tableau de bord Fournisseurs : mêmes règles que la balance âgée (ap_aging_at), jamais recalculées depuis la liste des
 * factures. Seules les factures approuvées sont des dettes ; l'âge part de l'échéance.
 */
export interface APAgingDocument { kind: "invoice" | "credit_note"; supplier_id: string; supplier_name: string | null; document_id: string; document_number: string; due_date: string; outstanding: number; days_overdue: number }
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Factures ouvertes, avoirs non utilisés, échu et dû dans 7 et 30 jours (échéances à venir, hors retard). */
export function payablesSummary(docs: APAgingDocument[], today: string) {
  const s = receivablesSummary(docs as unknown as ARAgingDocument[]);
  const within = (days: number) => round2(docs.filter((d) => d.kind === "invoice" && d.due_date >= today && d.due_date <= shiftDate(today, days)).reduce((t, d) => t + Number(d.outstanding), 0));
  return { invoices: s.invoices, credits: s.credits, net: s.net, overdue: s.overdue, due7: within(7), due30: within(30) };
}

/** Délai de paiement (DPO) : dettes ouvertes ÷ achats TTC approuvés de la période, avoirs déduits × jours ; null sans achat. */
export const daysPayableOutstanding = (
  payables: number, invoices: { invoice_date: string; total: number; status: string; approval_status: string }[],
  creditNotes: { credit_date: string; total: number }[], asOf: string,
) => daysSalesOutstanding(payables, invoices.filter((i) => i.approval_status === "approved"), creditNotes, asOf);

/** Argent versé aux fournisseurs par mois : règlements nets d'annulations et de retenues, et avances versées. */
export const paidByMonth = (
  payments: { payment_date: string; amount: number; cash_amount?: number | null }[], advances: { paid_date: string; amount: number }[], asOf: string,
) => collectionsByMonth(payments, advances.map((a) => ({ received_date: a.paid_date, amount: a.amount })), asOf).map((m) => ({ month: m.month, paid: m.collected }));

/** Fournisseurs en retard : somme échue, plus long retard, nombre de factures, les plus anciens d'abord. */
export function overdueSuppliers(docs: APAgingDocument[]) {
  const map = new Map<string, { id: string; name: string; amount: number; days: number; count: number }>();
  for (const d of docs) {
    if (d.kind !== "invoice" || d.days_overdue <= 0) continue;
    const r = map.get(d.supplier_id) ?? { id: d.supplier_id, name: d.supplier_name ?? "—", amount: 0, days: 0, count: 0 };
    r.amount = round2(r.amount + Number(d.outstanding)); r.days = Math.max(r.days, d.days_overdue); r.count++;
    map.set(d.supplier_id, r);
  }
  return [...map.values()].sort((a, b) => b.days - a.days || b.amount - a.amount);
}
