import { agingBySupplier, agingTotals } from "@/lib/ap-aging";

/*
 * Position des clients à une date (V497, ar_aging_at) : une seule règle pour la balance âgée, le tableau de bord et les
 * rapports. Les brouillons n'y sont jamais. Un avoir ou un acompte non utilisé est négatif : il réduit ce que doit le client.
 * Le calcul par tranche est celui de la balance âgée fournisseurs.
 */
export interface ARAgingDocument {
  kind: "invoice" | "credit_note" | "advance";
  document_id: string;
  document_number: string;
  customer_id: string;
  customer_name: string | null;
  document_date: string;
  due_date: string;
  total: number;
  settled: number;
  outstanding: number;
  days_overdue: number;
  currency: string | null;
  fx_total: number | null;
}
export interface ARLedger { receivable: number; receivable_pending: number; advances: number; advances_pending: number }

const round2 = (n: number) => Math.round(n * 100) / 100;

export function agingByCustomer(docs: ARAgingDocument[], limits: number[]) {
  return agingBySupplier(docs.map((d) => ({
    kind: d.kind === "invoice" ? "invoice" as const : "credit_note" as const,
    supplier_id: d.customer_id, supplier_name: d.customer_name, outstanding: d.outstanding, days_overdue: d.days_overdue,
  })), limits).map(({ supplier_id, supplier_name, ...r }) => ({ ...r, customer_id: supplier_id, customer_name: supplier_name }));
}
export type ARAgingCustomerRow = ReturnType<typeof agingByCustomer>[number];

export const agingCustomerTotals = (rows: ARAgingCustomerRow[], limits: number[]) =>
  agingTotals(rows.map((r) => ({ ...r, supplier_id: r.customer_id, supplier_name: r.customer_name })), limits);

/** Créances brutes, crédits non utilisés, position nette, échu et retard moyen pondéré par les montants. */
export function receivablesSummary(docs: ARAgingDocument[]) {
  let invoices = 0, credits = 0, overdue = 0, weighted = 0;
  for (const d of docs) {
    if (d.kind !== "invoice") { credits += -d.outstanding; continue; }
    invoices += d.outstanding;
    if (d.days_overdue > 0) { overdue += d.outstanding; weighted += d.outstanding * d.days_overdue; }
  }
  return {
    invoices: round2(invoices), credits: round2(credits), net: round2(invoices - credits), overdue: round2(overdue),
    averageDelay: overdue > 0 ? Math.round(weighted / overdue) : 0,
    currentRate: invoices > 0 ? Math.round(((invoices - overdue) / invoices) * 100) : null,
  };
}

/**
 * Écart entre la balance âgée et les comptes clients (411) et avances (4191) du grand livre à la même date, écritures en
 * attente de transfert comprises. `null` quand le grand livre n'est pas actif.
 */
export function ledgerGap(docs: ARAgingDocument[], ledger: ARLedger | null) {
  if (!ledger) return null;
  const aging = docs.reduce((s, d) => s + d.outstanding, 0);
  const books = ledger.receivable + ledger.receivable_pending - ledger.advances - ledger.advances_pending;
  return { aging: round2(aging), books: round2(books), pending: round2(ledger.receivable_pending - ledger.advances_pending), gap: round2(aging - books) };
}

/** Même rapprochement côté fournisseurs (V510) : la part en attente de transfert compte dans les comptes. */
export function payableGap(aging: number, ledger: { payable: number; payable_pending: number } | null) {
  if (!ledger) return null;
  const books = ledger.payable + ledger.payable_pending;
  return { books: round2(books), pending: round2(ledger.payable_pending), gap: round2(aging - books) };
}

/** Date AAAA-MM-JJ décalée de n jours, sans passer par le fuseau du navigateur. */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const DSO_DAYS = 90;
/** DSO : créances TTC ouvertes ÷ ventes TTC facturées sur la période (avoirs déduits) × nombre de jours ; null sans vente. */
export function daysSalesOutstanding(
  receivables: number, invoices: { invoice_date: string; total: number; status: string }[],
  creditNotes: { credit_date: string; total: number }[], asOf: string, days = DSO_DAYS,
): number | null {
  const from = shiftDate(asOf, -days);
  const sales = invoices.filter((i) => i.status !== "draft" && i.status !== "cancelled" && i.invoice_date > from && i.invoice_date <= asOf)
    .reduce((s, i) => s + Number(i.total), 0)
    - creditNotes.filter((c) => c.credit_date > from && c.credit_date <= asOf).reduce((s, c) => s + Number(c.total), 0);
  return sales > 0 ? Math.round((receivables / sales) * days) : null;
}

/** Argent reçu des clients par mois (AAAA-MM) : encaissements nets d'annulations, au cours du paiement, et acomptes. */
export function collectionsByMonth(
  payments: { payment_date: string; amount: number; cash_amount?: number | null }[],
  advances: { received_date: string; amount: number }[], asOf: string, months = 12,
): { month: string; collected: number }[] {
  const sums = new Map<string, number>();
  const add = (date: string, amount: number) => sums.set(date.slice(0, 7), (sums.get(date.slice(0, 7)) ?? 0) + amount);
  payments.forEach((p) => add(p.payment_date, Number(p.cash_amount ?? p.amount)));
  advances.forEach((a) => add(a.received_date, Number(a.amount)));
  const [y, m] = asOf.split("-").map(Number);
  return Array.from({ length: months }, (_, i) => {
    const key = new Date(Date.UTC(y, m - 1 - (months - 1 - i), 1)).toISOString().slice(0, 7);
    return { month: key, collected: round2(sums.get(key) ?? 0) };
  });
}
