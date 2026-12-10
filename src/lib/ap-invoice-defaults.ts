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
