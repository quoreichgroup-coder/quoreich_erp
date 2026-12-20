/*
 * Libellés du grand livre, partagés par les écrans, les exports et les pièces imprimées.
 * Les codes viennent de la base (journal_entries.source, status) ; aucun code brut ne doit
 * apparaître sur une pièce : un code inconnu devient « Autre origine (code) ». Les journaux, eux,
 * sont lus dans accounting_journals (useAccountingJournals) et ne sont pas recopiés ici.
 */

export const ENTRY_SOURCES: Record<string, string> = {
  manual: "Saisie manuelle",
  reversal: "Contre-passation",
  ar_invoice: "Facture client",
  ar_credit_note: "Avoir client",
  ar_receipt: "Encaissement client",
  ar_advance: "Acompte client",
  ar_advance_application: "Imputation d'acompte client",
  ar_refund: "Remboursement client",
  ap_invoice: "Facture fournisseur",
  ap_credit_note: "Avoir fournisseur",
  ap_payment: "Paiement fournisseur",
  ap_advance: "Avance fournisseur",
  ap_advance_application: "Imputation d'avance fournisseur",
  goods_receipt: "Réception (FNP)",
  grni_return: "Retour fournisseur (FNP)",
  stock_movement: "Mouvement de stock",
  inventory_campaign: "Inventaire physique",
  landed_cost: "Frais d'approche",
  treasury: "Trésorerie",
  statement: "Relevé bancaire",
  expense_report: "Note de frais",
  expense_payment: "Paiement de note de frais",
  expense_advance: "Avance sur frais",
  expense_advance_refund: "Remboursement d'avance sur frais",
  expense_advance_application: "Imputation d'avance sur frais",
  payroll: "Paie",
  payroll_advance: "Avance sur salaire",
  payroll_payment: "Paiement des salaires",
  depreciation: "Dotation aux amortissements",
  asset_disposal: "Cession d'immobilisation",
  reclassification: "Reclassement",
  fx_revaluation: "Réévaluation des devises",
  year_end_result: "Détermination du résultat",
};

export const ENTRY_STATUSES: Record<string, string> = {
  pending: "En attente de transfert", consolidated: "Regroupée", draft: "Brouillon", posted: "Comptabilisée", reversed: "Contre-passée", cancelled: "Annulée",
};

export function sourceLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return ENTRY_SOURCES[code] ?? `Autre origine (${code})`;
}

/** Journal avec son intitulé, lu dans accounting_journals (useAccountingJournals). */
export function journalLabel(code: string | null | undefined, journals: { code: string; label: string }[] = []): string {
  if (!code) return "—";
  const label = journals.find((j) => j.code === code)?.label;
  return label ? `${code} — ${label}` : code;
}

export function statusLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return ENTRY_STATUSES[code] ?? code;
}

const APPROVAL_STATUSES: Record<string, string> = {
  submitted: "En attente d'approbation",
  approved: "Approuvée",
  rejected: "Rejetée",
};

/** V361 : état du circuit d'approbation d'une écriture manuelle. */
export function approvalLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return APPROVAL_STATUSES[code] ?? code;
}

/** Statut affiché d'une écriture : un brouillon soumis ou rejeté le dit. */
export function entryStatusLabel(e: { status: string; approval_status?: string | null }): string {
  if (e.status === "draft" && e.approval_status === "submitted") return "À approuver";
  if (e.status === "draft" && e.approval_status === "rejected") return "Rejetée";
  return statusLabel(e.status);
}
