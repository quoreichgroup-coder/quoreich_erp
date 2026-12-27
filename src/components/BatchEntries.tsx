import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { GridNoMatch, useGrid } from "@/components/maintenance/common/grid";
import { AccountTotals, ClearGrid, day, DENSE, RIGHT, TotalBar } from "@/components/ledger-grid";
import { EntryLines, entryStateLabel, pieceLabel, type EntryView } from "@/components/EntryLines";
import { StatusBadge } from "@/components/StatusBadge";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import type { BatchEntry } from "@/lib/ar-batches";
import { entryLineLabel, entryTotals, totalsByAccount, type EntryLine } from "@/lib/entry-lines";
import { dateFr } from "@/lib/document-pdf";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

/* Comptes débités et crédités d'un lot de saisie, communs aux factures clients (V493) et fournisseurs (V513). */
const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });
/** Facture vue par le lot : son numéro et son tiers. */
export type BatchDocument = { id: string; number: string; party: string | null | undefined };
type BatchHead = { batch_number: string; label: string; dates: string; gl_batches: string[] | null };
const viewOf = (e: BatchEntry): EntryView => ({ preview: e.preview, piece: e.piece_number, journal: e.journal_code, date: e.entry_date, status: e.status, glBatch: e.gl_batch, lines: e.lines });

/** Écriture d'une facture d'un lot : réelle si elle est comptabilisée, prévue par la base sinon. */
export function InvoiceEntryView({ data, isLoading, error }: { data?: BatchEntry[]; isLoading: boolean; error: unknown }) {
  const entry = data?.[0];
  return (
    <section aria-label={tr("documents:entry.title")} className="space-y-1">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{tr("documents:entry.title")}</p>
      {isLoading ? <p role="status" className="text-xs text-muted-foreground">{tr("documents:entry.loading")}</p>
        : error ? <p role="alert" className="text-xs text-destructive">{(error as Error).message}</p>
          : entry?.code ? <p role="alert" className="text-xs text-destructive">{tr("documents:entry.refused", { reason: entry.message })}</p>
            : !entry?.lines.length ? <p className="text-xs text-muted-foreground">{tr("documents:entry.none")}</p>
              : <EntryLines entry={viewOf(entry)} />}
    </section>
  );
}

type EntryRow = EntryLine & { key: string; entry: BatchEntry; invoice: BatchDocument };

/** Toutes les lignes d'écriture du lot, une ligne par compte mouvementé, puis un total par compte. */
export function BatchEntries({ ns, side, partyLabel, batch, rows, currency, query }: {
  /** Espace de textes du module (« batches »), et préfixe des repères d'écran et des réglages de la grille. */
  ns: "receivables" | "payables"; side: "ar" | "ap"; partyLabel: string; batch: BatchHead; rows: BatchDocument[]; currency: string;
  query: { data?: BatchEntry[]; isLoading: boolean; error: unknown };
}) {
  const { data = [], isLoading, error } = query;
  const T = (key: string, values?: Record<string, unknown>) => tr(`${ns}:batches.${key}`, values);
  const byId = new Map(rows.map((i) => [i.id, i]));
  const refused = data.filter((e) => e.code && byId.has(e.invoice_id));
  const lines: EntryRow[] = data.flatMap((entry) => byId.has(entry.invoice_id)
    ? entry.lines.map((l, n) => ({ ...l, key: `${entry.invoice_id}-${n}`, entry, invoice: byId.get(entry.invoice_id)! })) : []);
  const sections = lines.some((l) => l.sections);
  const grid = useGrid<EntryRow>(`${side}-batch-entries`, [
    { key: "invoice", label: T("col_invoice"), kind: "primary", cellClassName: "md:whitespace-nowrap", text: (l) => l.invoice.number, cell: (l) => l.invoice.number },
    day("date", tr("documents:entry.date"), (l) => l.entry.entry_date),
    { key: "account", label: tr("documents:entry.account"), filter: "values", cellClassName: "font-mono", text: (l) => l.account?.code, cell: (l) => l.account?.code },
    { key: "name", label: tr("documents:entry.name"), wide: true, text: (l) => l.account?.name, cell: (l) => l.account?.name },
    { key: "label", label: tr("documents:entry.label"), text: (l) => entryLineLabel(l.description), cell: (l) => entryLineLabel(l.description) },
    { key: "debit", label: tr("documents:entry.debit"), ...RIGHT, sort: (l) => Number(l.debit), text: (l) => fmt(l.debit), cell: (l) => (Number(l.debit) ? fmt(l.debit) : "") },
    { key: "credit", label: tr("documents:entry.credit"), ...RIGHT, sort: (l) => Number(l.credit), text: (l) => fmt(l.credit), cell: (l) => (Number(l.credit) ? fmt(l.credit) : "") },
    { key: "customer", label: partyLabel, filter: "values", text: (l) => l.invoice.party, cell: (l) => l.invoice.party ?? "—" },
    ...(sections ? [{ key: "sections", label: tr("documents:entry.sections"), text: (l: EntryRow) => l.sections, cell: (l: EntryRow) => l.sections }] : []),
    { key: "journal", label: tr("documents:entry.journal"), filter: "values", text: (l) => l.entry.journal_code, cell: (l) => l.entry.journal_code },
    { key: "piece", label: tr("documents:entry.piece"), text: (l) => pieceLabel(viewOf(l.entry)), cell: (l) => pieceLabel(viewOf(l.entry)) },
    { key: "state", label: tr("documents:entry.status"), filter: "values", text: (l) => entryStateLabel(l.entry),
      cell: (l) => <StatusBadge status={l.entry.preview ? "info" : l.entry.status === "posted" ? "success" : "warning"} label={entryStateLabel(l.entry)} /> },
  ], lines);
  const shown = entryTotals(grid.rows);
  const accounts = totalsByAccount(lines);
  const all = entryTotals(lines);
  if (isLoading) return <p role="status" className="card-elevated p-4 text-sm text-muted-foreground">{T("entries_loading")}</p>;
  if (error) return <p role="alert" className="card-elevated p-4 text-sm text-destructive">{(error as Error).message}</p>;
  const nature = (t: { gap: number }) => (t.gap ? tr("documents:entry.unbalanced", { gap: fmt(t.gap) }) : tr("documents:entry.balanced"));
  return (
    <div className="space-y-3">
      <div className="card-elevated overflow-x-auto">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{lines.some((l) => l.entry.preview) && tr("documents:entry.preview_note")}</p>
          <ClearGrid grid={grid} />
          <DocumentPrintButtons testId={`${side}-batch-entries-print`} disabled={grid.rows.length === 0} build={() => ({
            title: T("entries_print", { number: batch.batch_number }), fileName: `${batch.batch_number}-ecritures`, currency, amountInWords: false, orientation: "landscape",
            // Le document reprend les lignes affichées : filtres et tri compris.
            draft: grid.rows.some((l) => l.entry.preview),
            header: [[T("col_description"), batch.label], [T("col_invoices"), String(new Set(grid.rows.map((l) => l.invoice.id)).size)],
              [T("col_dates"), batch.dates || "—"], [T("col_gl"), batch.gl_batches?.join(", ") || "—"]],
            columns: [{ label: T("col_invoice") }, { label: tr("documents:entry.date") }, { label: tr("documents:entry.journal") }, { label: tr("documents:entry.account") },
              { label: tr("documents:entry.name") }, { label: partyLabel }, { label: tr("documents:entry.debit"), align: "right" }, { label: tr("documents:entry.credit"), align: "right" }, { label: tr("documents:entry.status") }],
            rows: grid.rows.map((l) => [l.invoice.number, dateFr(l.entry.entry_date ?? ""), l.entry.journal_code ?? "", l.account?.code ?? "", l.account?.name ?? "", l.invoice.party ?? "",
              Number(l.debit) ? fmt(l.debit) : "", Number(l.credit) ? fmt(l.credit) : "", entryStateLabel(l.entry)]),
            footer: [[tr("documents:entry.debit"), fmt(shown.debit)], [tr("documents:entry.credit"), fmt(shown.credit), true], ...(grid.activeFilters > 0 ? [] : [[tr("documents:entry.total"), nature(all), true] as [string, string, boolean]])],
          })} />
        </div>
        <Table className={DENSE} mobileColumns={grid.mobileColumns} aria-label={T("entries_of", { number: batch.batch_number })}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {lines.length === 0 && <TableRow><TableCell colSpan={grid.span} className="py-8 text-center text-muted-foreground">{T("entries_none")}</TableCell></TableRow>}
            <GridNoMatch grid={grid} />
            {grid.rows.map((l) => <TableRow key={l.key} data-testid={`${side}-batch-entry-line`}>{grid.cells(l)}</TableRow>)}
          </TableBody>
        </Table>
        {grid.rows.length > 0 && <TotalBar testId={`${side}-batch-entries-total`} label={`${tr("documents:entry.total")} (${currency})`}
          values={[[tr("documents:entry.debit"), fmt(shown.debit)], [tr("documents:entry.credit"), fmt(shown.credit)]]} note={grid.activeFilters > 0 ? undefined : nature(shown)} />}
      </div>
      {refused.length > 0 && <div role="note" className="card-elevated space-y-1 p-3 text-xs text-destructive" data-testid={`${side}-batch-entries-refused`}>
        <p className="font-medium">{T("no_entry", { count: refused.length })}</p>
        <ul className="list-disc space-y-1 pl-5">{refused.map((e) => <li key={e.invoice_id}>{byId.get(e.invoice_id)!.number}, {byId.get(e.invoice_id)!.party} : {e.message}</li>)}</ul>
      </div>}
      <AccountTotals accounts={accounts} total={all} note={nature(all)} testId={`${side}-batch-accounts`} />
    </div>
  );
}
