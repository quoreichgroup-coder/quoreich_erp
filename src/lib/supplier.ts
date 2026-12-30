import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

/**
 * Fiche fournisseur (V56) : Incoterms 2020, contrôles de saisie (mêmes contraintes que la base),
 * état des coordonnées bancaires (double contrôle) et libellés du journal des changements.
 */

export const INCOTERMS = lazyValue(() => ([
  { code: "EXW", label: tr("procurement:supplier_record.ex_works") }, { code: "FCA", label: tr("procurement:supplier_record.free_carrier") }, { code: "FAS", label: tr("procurement:supplier_record.free_alongside_ship") },
  { code: "FOB", label: tr("procurement:supplier_record.free_on_board") }, { code: "CFR", label: tr("procurement:supplier_record.cost_and_freight") }, { code: "CIF", label: tr("procurement:supplier_record.cost_insurance_and_freight") },
  { code: "CPT", label: tr("procurement:supplier_record.carriage_paid_to") }, { code: "CIP", label: tr("procurement:supplier_record.carriage_insurance_paid") }, { code: "DAP", label: tr("procurement:supplier_record.delivered_at_place") },
  { code: "DPU", label: tr("procurement:supplier_record.delivered_at_place_unloaded") }, { code: "DDP", label: tr("procurement:supplier_record.delivered_duty_paid") },
] as const));

export const SUPPLIER_FIELD_LABELS: Record<string, string> = lazyValue(() => ({
  name: tr("procurement:supplier_record.name"), legal_name: tr("procurement:supplier_record.legal_name"), tax_id: tr("procurement:supplier_record.ifu_nif"), rccm: "RCCM", bank_name: tr("procurement:supplier_record.bank"),
  bank_account: tr("procurement:supplier_record.bank_account"), bank_swift: "BIC / SWIFT", bank_verified: tr("procurement:supplier_record.bank_details_validated"),
}));

export type BankStatus = "none" | "pending" | "verified";

export function bankStatus(s: { bank_account?: string | null; bank_verified?: boolean }): BankStatus {
  if (!s.bank_account) return "none";
  return s.bank_verified ? "verified" : "pending";
}

/** Message d'erreur en français, ou null. */
export function validateSupplier(r: {
  name: string; country: string | null; currency: string; bank_swift: string | null; lead_time_days: number; payment_terms: number; email: string | null;
}): string | null {
  if (!r.name) return tr("procurement:supplier_record.supplier_name_required");
  if (r.country && !/^[A-Z]{2}$/.test(r.country)) return tr("procurement:supplier_record.country_two_letter_iso_code");
  if (!/^[A-Z]{3}$/.test(r.currency)) return tr("procurement:supplier_record.currency_three_letter_code_xof");
  if (r.bank_swift && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(r.bank_swift)) return tr("procurement:supplier_record.bic_swift_8_11_characters");
  if (!Number.isFinite(r.lead_time_days) || r.lead_time_days < 0) return tr("procurement:supplier_record.delivery_lead_time_positive");
  if (!Number.isFinite(r.payment_terms) || r.payment_terms < 0) return tr("procurement:supplier_record.payment_term_positive");
  if (r.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email)) return tr("procurement:supplier_record.invalid_email_address");
  return null;
}
