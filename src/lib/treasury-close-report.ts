// Generates a mini-report PDF for a treasury period close from a history row.
import { exportToPDF, type PdfColumn } from "./pdf-export";
import type { TreasuryCloseHistoryRow } from "@/hooks/use-treasury-close";

import { money } from "./ar-invoice-print";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDateTime } from "./locale-format";

export function treasuryCloseBalance(row: TreasuryCloseHistoryRow): string {
  if (row.balance_basis !== "book_at_period_end" || !row.balance_currency || !row.balance_as_of) return tr("treasury:close.unverified");
  if (row.total_balance == null || !Number.isFinite(Number(row.total_balance))) return tr("treasury:close.no_balance");
  return `${money(Number(row.total_balance), row.balance_currency)} ${row.balance_currency}`;
}

type ReportRow = { label: string; value: string };
export const treasuryCloseStatus = lazyValue(() => ({ pending: tr("treasury:close.pending"), completed: tr("treasury:close.completed"), failed: tr("treasury:close.failed") }));

/** Use immutable snapshot metadata; never relabel legacy totals with today's company currency. */
export async function exportTreasuryCloseReport(row: TreasuryCloseHistoryRow): Promise<void> {
  const closedAt = formatDateTime(row.closed_at);

  const rows: ReportRow[] = [
    { label: tr("treasury:close.period"),                value: row.period },
    { label: tr("treasury:close.status"),                 value: treasuryCloseStatus[row.status] },
    { label: tr("treasury:close.closing_balance"), value: treasuryCloseBalance(row) },
    { label: tr("treasury:close.balance_date"), value: row.balance_as_of ?? tr("treasury:close.undocumented") },
    ...Object.entries(row.currency_totals ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([currency, value]) => ({
      label: tr("treasury:close.total_currency", { currency }),
      value: Number.isFinite(Number(value)) ? `${money(Number(value), currency)} ${currency}` : tr("treasury:close.unavailable"),
    })),
    { label: tr("treasury:close.accounts_count"),      value: String(row.accounts_count ?? 0) },
    { label: tr("treasury:close.recs_included"),  value: String(row.reconciliations_count ?? 0) },
    { label: tr("treasury:close.closed_on"),            value: closedAt },
    { label: tr("treasury:close.closed_by"),           value: row.closed_by_name ?? row.closed_by ?? "—" },
    { label: tr("treasury:close.error_message"),       value: row.error_message ?? "—" },
  ];

  const columns: PdfColumn<ReportRow>[] = [
    { key: "label", header: tr("treasury:close.field") },
    { key: "value", header: tr("treasury:close.value") },
  ];

  await exportToPDF<ReportRow>({
    filename: `treasury-close-${row.period}.pdf`,
    title: tr("treasury:close.report_title", { period: row.period }),
    subtitle: tr("treasury:close.report_subtitle", { status: treasuryCloseStatus[row.status] }),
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
