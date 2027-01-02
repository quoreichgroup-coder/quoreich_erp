type OpenInvoice = { total: number | string; amount_paid: number | string; due_date: string | null };
type Advance = { amount: number | string; amount_applied: number | string; amount_refunded: number | string };
type CreditNote = { total: number | string; amount_allocated: number | string; amount_refunded: number | string };

/**
 * Encours d'un client comme le calcule le contrôle de crédit de la base (customer_credit_exposure) : factures émises non
 * soldées, moins les acomptes et les avoirs pas encore imputés ni remboursés. L'échu reste celui des factures.
 */
export function customerExposure(invoices: OpenInvoice[], advances: Advance[], creditNotes: CreditNote[], today: string) {
  const due = (r: OpenInvoice) => Number(r.total) - Number(r.amount_paid);
  const credits = advances.reduce((s, a) => s + Number(a.amount) - Number(a.amount_applied) - Number(a.amount_refunded), 0)
    + creditNotes.reduce((s, n) => s + Number(n.total) - Number(n.amount_allocated) - Number(n.amount_refunded), 0);
  return {
    outstanding: invoices.reduce((s, r) => s + due(r), 0) - credits,
    credits,
    overdue: invoices.filter((r) => r.due_date && r.due_date < today).reduce((s, r) => s + due(r), 0),
    invoices: invoices.length,
  };
}
