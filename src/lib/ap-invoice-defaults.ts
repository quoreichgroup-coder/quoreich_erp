import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
/** Supplier terms are calendar days from the invoice date, independent of the workstation timezone. */
export function apDueDate(invoiceDate: string, paymentTerms?: number | null): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) return "";
  const date = new Date(`${invoiceDate}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== invoiceDate) return "";
  const days = Number.isInteger(paymentTerms) && Number(paymentTerms) >= 0 ? Number(paymentTerms) : 30;
  date.setUTCDate(date.getUTCDate() + days);
  if (!Number.isFinite(date.getTime())) return "";
  const result = date.toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(result) ? result : "";
}

type APDraftContent = {
  description: string; quantity: string; unitPrice: string; discountPct?: string; taxCodeId?: string;
  item_id?: string | null; poLineId?: string | null; analytics?: Record<string, string>;
};

/** Importing a source must never silently erase a line the user has started filling. */
export function isPristineAPLines(lines: readonly APDraftContent[]): boolean {
  if (!lines.length) return true;
  return lines.length === 1 && lines.every(line => !line.description.trim() && line.quantity.trim() === "1"
    && !line.unitPrice.trim() && !line.discountPct?.trim() && !line.taxCodeId && !line.item_id && !line.poLineId
    && !Object.values(line.analytics ?? {}).some(Boolean));
}

type LineAccount = { id: string; code: string; name: string; is_active?: boolean; is_header?: boolean | null; posting_mode?: string | null };
export type LineAccountGroup = { label: string; accounts: LineAccount[] };

/**
 * Comptes proposés pour imputer une ligne de facture fournisseur : comptes actifs et saisissables
 * (ni titre, ni bloqués) de charges (classe 6) et d'immobilisations (classes 20 à 27, hors 28 / 29
 * amortissements et dépréciations). Les autres classes restent réservées aux rôles de comptabilisation.
 */
export function lineAccountChoices(accounts: readonly LineAccount[]): LineAccountGroup[] {
  const usable = accounts.filter(a => a.is_active !== false && !a.is_header && a.posting_mode !== "blocked")
    .slice().sort((a, b) => a.code.localeCompare(b.code));
  const groups: LineAccountGroup[] = [
    { label: "Charges (classe 6)", accounts: usable.filter(a => /^6/.test(a.code)) },
    { label: "Immobilisations (classe 2)", accounts: usable.filter(a => /^2[0-7]/.test(a.code)) },
  ];
  return groups.filter(g => g.accounts.length > 0);
}

/**
 * Date de base de l'échéance (V390, modèle Oracle « Terms Date Basis »). La base fait foi : ce calcul
 * reproduit `ap_invoice_terms_date` pour l'aperçu du formulaire.
 */
export type TermsDateBasis = "invoice" | "goods_received" | "invoice_received" | "entry";
export const TERMS_DATE_BASES: readonly TermsDateBasis[] = ["invoice", "goods_received", "invoice_received", "entry"];
export const TERMS_DATE_BASIS_LABELS = lazyValue((): Record<TermsDateBasis, string> => ({
  invoice: tr("payables:settings.terms_invoice"),
  goods_received: tr("payables:settings.terms_goods_received"),
  invoice_received: tr("payables:settings.terms_invoice_received"),
  entry: tr("payables:settings.terms_entry"),
}));

export function isTermsDateBasis(value: unknown): value is TermsDateBasis {
  return typeof value === "string" && (TERMS_DATE_BASES as readonly string[]).includes(value);
}

/** Règle du fournisseur, sinon celle de la société, sinon la date de facture. */
export function resolveTermsDateBasis(supplierBasis?: string | null, companyBasis?: string | null): TermsDateBasis {
  if (isTermsDateBasis(supplierBasis)) return supplierBasis;
  if (isTermsDateBasis(companyBasis)) return companyBasis;
  return "invoice";
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const later = (a: string, b: string) => (a >= b ? a : b);

export interface TermsDateInput {
  invoiceDate: string;
  goodsReceivedDate?: string | null;
  invoiceReceivedDate?: string | null;
  entryDate: string;
  acceptanceDays?: number | null;
}

/**
 * Date de départ du délai. En « réception des marchandises », la plus tardive entre la date de facture et la
 * réception + jours d'acceptation ; sans réception connue, la date de facture (échéance provisoire).
 */
export function apTermsDate(basis: TermsDateBasis, input: TermsDateInput): { termsDate: string; provisional: boolean } {
  const { invoiceDate, entryDate } = input;
  if (!ISO.test(invoiceDate)) return { termsDate: "", provisional: true };
  switch (basis) {
    case "goods_received": {
      const received = input.goodsReceivedDate && ISO.test(input.goodsReceivedDate) ? input.goodsReceivedDate : null;
      if (!received) return { termsDate: invoiceDate, provisional: true };
      const days = Number.isInteger(input.acceptanceDays) && Number(input.acceptanceDays) > 0 ? Number(input.acceptanceDays) : 0;
      return { termsDate: later(invoiceDate, apDueDate(received, days)), provisional: false };
    }
    case "invoice_received": {
      const received = input.invoiceReceivedDate && ISO.test(input.invoiceReceivedDate) ? input.invoiceReceivedDate : entryDate;
      return { termsDate: later(invoiceDate, received), provisional: false };
    }
    case "entry":
      return { termsDate: entryDate, provisional: false };
    default:
      return { termsDate: invoiceDate, provisional: false };
  }
}

type DueInvoice = { approval_status?: string | null; status?: string | null; total?: number | null; amount_paid?: number | null; due_date?: string | null };

/** Jours de retard à la date `today` : facture approuvée, reste à payer, échéance passée (comme `ap_invoice_due_status`). */
export function apInvoiceDaysOverdue(inv: DueInvoice, today: string): number {
  const outstanding = Number(inv.total ?? 0) - Number(inv.amount_paid ?? 0);
  if (inv.approval_status !== "approved" || outstanding <= 0 || !inv.due_date || !ISO.test(inv.due_date) || inv.due_date >= today) return 0;
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${inv.due_date}T00:00:00Z`)) / 86_400_000);
}

/** Statut affiché : « overdue » se calcule à la date du jour, le statut enregistré n'est mis à jour qu'au paiement. */
export function apEffectiveStatus(inv: DueInvoice, today: string): string {
  if (apInvoiceDaysOverdue(inv, today) > 0) return "overdue";
  return inv.status === "overdue" ? "open" : inv.status ?? "";
}
