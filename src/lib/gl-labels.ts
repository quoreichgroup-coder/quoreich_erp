import { i18n, tr } from "@/i18n";

/*
 * Libellés du grand livre, dans la langue de l'utilisateur (catalogue « common », chargé au démarrage :
 * d'autres modules les affichent aussi), partagés par les écrans, les exports et les pièces imprimées.
 * Les codes viennent de la base (journal_entries.source, status) ; aucun code brut ne doit
 * apparaître sur une pièce : un code inconnu devient « Autre origine (code) ». Les journaux, eux,
 * sont lus dans accounting_journals (useAccountingJournals) et ne sont pas recopiés ici.
 */

/** Libellé d'un code, ou null quand le catalogue ne le connaît pas (aucune clé brute affichée). */
const known = (table: "sources" | "statuses" | "approval" | "checks", code: string): string | null =>
  i18n.exists(`common:gl_labels.${table}.${code}`) ? tr(`common:gl_labels.${table}.${code}`) : null;

export function sourceLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return known("sources", code) ?? tr("common:gl_labels.other_source", { code });
}

/** Journal avec son intitulé, lu dans accounting_journals (useAccountingJournals). */
export function journalLabel(code: string | null | undefined, journals: { code: string; label: string }[] = []): string {
  if (!code) return "—";
  const label = journals.find((j) => j.code === code)?.label;
  return label ? `${code} — ${label}` : code;
}

export function statusLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return known("statuses", code) ?? code;
}

/** V361 : état du circuit d'approbation d'une écriture manuelle. */
export function approvalLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return known("approval", code) ?? code;
}

/** Statut affiché d'une écriture : un brouillon soumis ou rejeté le dit. */
export function entryStatusLabel(e: { status: string; approval_status?: string | null }): string {
  if (e.status === "draft" && e.approval_status === "submitted") return tr("common:gl_labels.to_approve");
  if (e.status === "draft" && e.approval_status === "rejected") return approvalLabel("rejected");
  return statusLabel(e.status);
}

/** Contrôle du grand livre (anomalie, intégrité, concordance). */
export function checkLabel(code: string): string {
  return known("checks", code) ?? code;
}
