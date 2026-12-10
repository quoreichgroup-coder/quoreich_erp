// Generates a mini-report PDF for a treasury period close from a history row.
import { exportToPDF, type PdfColumn } from "./pdf-export";
import type { TreasuryCloseHistoryRow } from "@/hooks/use-treasury-close";

import { money } from "./ar-invoice-print";

export function treasuryCloseBalance(row: TreasuryCloseHistoryRow): string {
  if (row.balance_basis !== "book_at_period_end" || !row.balance_currency || !row.balance_as_of) return "Total historique non vérifié";
  if (row.total_balance == null || !Number.isFinite(Number(row.total_balance))) return "Solde indisponible";
  return `${money(Number(row.total_balance), row.balance_currency)} ${row.balance_currency}`;
}

type ReportRow = { label: string; value: string };
export const treasuryCloseStatus = { pending: "En cours", completed: "Clôturée", failed: "Échec" } as const;

/** Use immutable snapshot metadata; never relabel legacy totals with today's company currency. */
export async function exportTreasuryCloseReport(row: TreasuryCloseHistoryRow): Promise<void> {
  const closedAt = row.closed_at ? new Date(row.closed_at).toLocaleString("fr-FR") : "—";

  const rows: ReportRow[] = [
    { label: "Période",                value: row.period },
    { label: "Statut",                 value: treasuryCloseStatus[row.status] },
    { label: "Solde des comptes actifs à la clôture", value: treasuryCloseBalance(row) },
    { label: "Date du solde comptable", value: row.balance_as_of ?? "Non documentée dans cet ancien instantané" },
    ...Object.entries(row.currency_totals ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([currency, value]) => ({
      label: `Total ${currency} (tous comptes ouverts à cette date)`,
      value: Number.isFinite(Number(value)) ? `${money(Number(value), currency)} ${currency}` : "Indisponible",
    })),
    { label: "Nombre de comptes",      value: String(row.accounts_count ?? 0) },
    { label: "Rapprochements inclus",  value: String(row.reconciliations_count ?? 0) },
    { label: "Clôturée le",            value: closedAt },
    { label: "Clôturée par",           value: row.closed_by_name ?? row.closed_by ?? "—" },
    { label: "Message d'erreur",       value: row.error_message ?? "—" },
  ];

  const columns: PdfColumn<ReportRow>[] = [
    { key: "label", header: "Champ" },
    { key: "value", header: "Valeur" },
  ];

  await exportToPDF<ReportRow>({
    filename: `treasury-close-${row.period}.pdf`,
    title: `Clôture Trésorerie — ${row.period}`,
    subtitle: `Statut : ${treasuryCloseStatus[row.status]} · Généré depuis l'historique des clôtures`,
    columns,
    rows,
    orientation: "portrait",
  }, { throwOnError: true }); // le message est celui de l'écran (safeExportTreasuryCloseReport)
}

/**
 * Defensive wrapper: never lets a PDF generation crash bubble up to the
 * caller. The history table stays mounted and interactive; the `onError`
 * callback can surface a toast. Resolves `true` on success.
 *
 * Asynchrone depuis que jsPDF est chargé à la demande (exportToPDF renvoie une promesse) : un
 * try/catch synchrone ne voyait plus l'échec, qui devenait un rejet non géré — aucun message
 * pour l'utilisateur. Les deux formes d'échec (exception immédiate, promesse rejetée) arrivent
 * désormais à `onError`, et la promesse renvoyée ne rejette jamais.
 */
export async function safeExportTreasuryCloseReport(
  row: TreasuryCloseHistoryRow,
  onError: (err: Error) => void,
  impl: (r: TreasuryCloseHistoryRow) => void | Promise<void> = exportTreasuryCloseReport,
): Promise<boolean> {
  try {
    await impl(row);
    return true;
  } catch (e) {
    onError(e instanceof Error ? e : new Error(String(e)));
    return false;
  }
}
