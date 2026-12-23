/**
 * Chiffres des rapports de ventes (audit 58, constats 11 et 12) : mêmes règles que le grand livre.
 * Le chiffre d'affaires est hors taxes, sur les factures émises seulement, avoirs déduits ; le carnet de commandes
 * est le reste à livrer ; le coût des ventes est net des retours clients.
 */
export interface ReportInvoice {
  subtotal: number | string | null;
  amount_paid: number | string | null;
  status: string;
  invoice_date?: string | null;
  customer?: { name?: string | null } | null;
}

export interface ReportCreditNote {
  subtotal: number | string | null;
  credit_date?: string | null;
  customer?: { name?: string | null } | null;
}

export interface RevenueEntry {
  date: string | null;
  customer: string;
  amount: number;
  /** Faux pour un avoir : il réduit le chiffre d'affaires sans compter comme une facture. */
  invoice: boolean;
}

export interface BacklogLine {
  so_id: string;
  quantity: number | string;
  quantity_delivered: number | string | null;
  unit_price: number | string;
  discount_pct?: number | string | null;
}

/** Une facture compte au chiffre d'affaires dès son émission : ni brouillon, ni annulée. */
export const isIssuedInvoice = (status: string) => status !== "draft" && status !== "cancelled";

const customerName = (row: { customer?: { name?: string | null } | null }) => row.customer?.name || "—";

/** Factures émises (+ HT) et avoirs (− HT), une entrée par pièce. */
export function revenueEntries(invoices: ReportInvoice[], creditNotes: ReportCreditNote[]): RevenueEntry[] {
  return [
    ...invoices.filter((invoice) => isIssuedInvoice(invoice.status)).map((invoice) => ({
      date: invoice.invoice_date ?? null, customer: customerName(invoice), amount: Number(invoice.subtotal) || 0, invoice: true })),
    ...creditNotes.map((note) => ({
      date: note.credit_date ?? null, customer: customerName(note), amount: -(Number(note.subtotal) || 0), invoice: false })),
  ];
}

/** Reste à livrer hors taxes par commande : (commandé − livré) × prix net de remise. */
export function remainingToDeliver(lines: BacklogLine[]): Record<string, number> {
  const bySo: Record<string, number> = {};
  for (const line of lines) {
    const left = Math.max(0, Number(line.quantity) - Number(line.quantity_delivered ?? 0));
    const net = left * Number(line.unit_price) * (1 - Number(line.discount_pct ?? 0) / 100);
    bySo[line.so_id] = Math.round(((bySo[line.so_id] ?? 0) + net) * 100) / 100;
  }
  return bySo;
}
