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
