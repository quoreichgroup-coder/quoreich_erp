import { Fragment, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, BookOpen, CheckCircle, ChevronDown, ChevronRight, FileText, Layers, Plus, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { GridNoMatch, useGrid, type Grid, type GridColumn } from "@/components/maintenance/common/grid";
import { AccountingAccess } from "@/components/AccountingAccess";
import { EntryLines, entryStateLabel, pieceLabel, type EntryView } from "@/components/EntryLines";
import { StatusBadge } from "@/components/StatusBadge";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { BulkBar, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { useARBatchEntries, useARInvoiceBatches, useCreateARBatch, useDeleteARBatch, useMoveARInvoices, usePostARBatch } from "@/hooks/use-ar-batches";
import type { ARInvoice } from "@/hooks/use-ar-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { batchState, batchTotals, refusals, type ARInvoiceBatch, type BatchEntry, type BatchPostingRow } from "@/lib/ar-batches";
import { entryLineLabel, entryTotals, totalsByAccount, type EntryLine } from "@/lib/entry-lines";
import { canAccessPage } from "@/lib/module-access";
import { emissionOrder } from "@/lib/ar-emission-order";
import { appConfirm } from "@/lib/app-dialogs";
import { dateFr } from "@/lib/document-pdf";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { toast } from "sonner";
import { tr } from "@/i18n";

/*
 * Clients → Transactions → « Lots » (V492). Un lot regroupe plusieurs factures en brouillon ; on comptabilise tout le
 * lot, une sélection ou une seule facture. Une facture refusée reste dans le lot avec son motif, les autres passent.
 */
const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });
export const batchLabel = (b: Pick<ARInvoiceBatch, "description" | "auto_period">) => b.description
  ?? tr("receivables:batches.month_label", { month: formatDate(`${b.auto_period}-01`, undefined, { month: "long", year: "numeric" }) });
const stateType = { empty: "info", to_post: "warning", partial: "warning", posted: "success" } as const;

const stateLabel = (batch: ARInvoiceBatch) => ({ empty: tr("receivables:batches.state_empty"), to_post: tr("receivables:batches.state_to_post"),
    partial: tr("receivables:batches.state_partial", { posted: batch.posted_count, count: Number(batch.invoice_count) }), posted: tr("receivables:batches.state_posted") })[batchState(batch)];
function BatchState({ batch }: { batch: ARInvoiceBatch }) {
  return <StatusBadge status={stateType[batchState(batch)]} label={stateLabel(batch)} />;
}

/** Efface filtres, tri et ordre des colonnes ; absent tant que la liste est dans son état normal. */
function ClearGrid<T>({ grid }: { grid: Grid<T> }) {
  if (grid.activeFilters === 0 && grid.sorts.length === 0) return null;
  return <Button type="button" size="sm" variant="ghost" className="text-xs" onClick={grid.resetAll}>{tr("receivables:batches.clear_filters")}</Button>;
}
/** Toutes les colonnes tiennent à l'écran d'un ordinateur, intitulés entiers. */
const DENSE = "md:text-xs md:[&_td]:px-2 md:[&_td]:py-2 md:[&_th]:px-2 md:[&_th]:text-xs md:[&_th_button]:max-w-none md:[&_th_button]:text-xs md:[&_td_button]:text-xs";
const RIGHT = { headClassName: "text-right", cellClassName: "text-right tabular-nums whitespace-nowrap" };
const amount = <T,>(key: string, label: string, of: (row: T) => number): GridColumn<T> =>
  ({ key, label, ...RIGHT, text: (row) => fmt(of(row)), sort: (row) => Number(of(row)), cell: (row) => fmt(of(row)) });
const day = <T,>(key: string, label: string, of: (row: T) => string | null): GridColumn<T> =>
  ({ key, label, cellClassName: "tabular-nums md:whitespace-nowrap", text: (row) => dateFr(of(row) ?? ""), sort: (row) => of(row), cell: (row) => (of(row) ? dateFr(of(row)!) : "—") });

function GlBatches({ batch }: { batch: ARInvoiceBatch }) {
  if (!batch.gl_batches?.length) return <>—</>;
  return <span className="flex flex-wrap gap-x-2">{batch.gl_batches.map((n) => (
    <Link key={n} to={`/journal/transactions?lot=${encodeURIComponent(n)}`} onClick={(e) => e.stopPropagation()}
      className="inline-flex min-h-11 items-center whitespace-nowrap font-mono text-primary underline-offset-2 hover:underline md:min-h-0">{n}</Link>))}</span>;
}

type Props = {
  invoices: ARInvoice[]; canWrite: boolean; openBatchId: string | null;
  onOpenBatch: (id: string | null) => void;
  onNewInvoice: (batch: ARInvoiceBatch) => void;
  onOpenInvoice: (invoice: ARInvoice, trigger: HTMLButtonElement) => void;
};

export function ARInvoiceBatches(props: Props) {
  useTranslation(["receivables", "maintenance"]);
  const { data: batches = [], isLoading, error } = useARInvoiceBatches();
  const [creating, setCreating] = useState(false);
  const newTrigger = useRef<HTMLButtonElement | null>(null);
  const grid = useGrid<ARInvoiceBatch>("ar-batches", [
    { key: "number", label: tr("receivables:batches.col_number"), kind: "primary", text: (b) => b.batch_number,
      cell: (b) => <Button variant="link" className="h-auto min-h-11 p-0 font-mono md:min-h-0" onClick={(e) => { e.stopPropagation(); props.onOpenBatch(b.id); }}>{b.batch_number}</Button> },
    { key: "description", label: tr("receivables:batches.col_description"), wide: true, text: batchLabel, cell: batchLabel },
    day("created", tr("receivables:batches.col_created"), (b) => b.created_at.slice(0, 10)),
    { key: "dates", label: tr("receivables:batches.col_dates"), cellClassName: "tabular-nums md:whitespace-nowrap", sort: (b) => b.first_date, text: datesOf, cell: (b) => datesOf(b) || "—" },
    amount("invoices", tr("receivables:batches.col_invoices"), (b) => b.invoice_count),
    amount("drafts", tr("receivables:batches.col_drafts"), (b) => b.draft_count),
    amount("total", tr("receivables:batches.col_total"), (b) => b.total),
    { key: "state", label: tr("receivables:batches.col_state"), text: stateLabel, cell: (b) => <BatchState batch={b} /> },
    { key: "gl", label: tr("receivables:batches.col_gl"), wide: true, text: (b) => b.gl_batches?.join(", "), cell: (b) => <GlBatches batch={b} /> },
  ], batches);
  if (isLoading) return <p role="status" className="p-4 text-sm text-muted-foreground">{tr("receivables:batches.loading")}</p>;
  if (error) return <p role="alert" className="p-4 text-sm text-destructive">{(error as Error).message}</p>;
  const open = batches.find((b) => b.id === props.openBatchId);
  if (open) return <BatchDetail key={open.id} batch={open} batches={batches} {...props} />;

  return (
    <div className="space-y-3">
      <div className="card-elevated flex flex-wrap items-center gap-3 p-3">
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{tr("receivables:batches.hint")}</p>
        <ClearGrid grid={grid} />
        {props.canWrite && <Button ref={newTrigger} size="sm" className="gap-1.5 text-xs" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> {tr("receivables:batches.new")}</Button>}
      </div>
      <div className="card-elevated overflow-x-auto">
        <Table className={DENSE} mobileColumns={grid.mobileColumns} aria-label={tr("receivables:batches.list")}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {batches.length === 0 && <TableRow><TableCell colSpan={grid.span} className="py-8 text-center text-muted-foreground">{tr("receivables:batches.none")}</TableCell></TableRow>}
            <GridNoMatch grid={grid} />
            {grid.rows.map((b) => <TableRow key={b.id} data-testid="ar-batch-row" className="cursor-pointer" onClick={() => props.onOpenBatch(b.id)}>{grid.cells(b)}</TableRow>)}
          </TableBody>
        </Table>
      </div>
      <NewBatchDialog open={creating} onClose={() => setCreating(false)} onCreated={props.onOpenBatch} returnFocusRef={newTrigger} />
    </div>
  );
}

const datesOf = (b: ARInvoiceBatch) => !b.first_date ? "" : b.first_date === b.last_date ? dateFr(b.first_date) : `${dateFr(b.first_date)} → ${dateFr(b.last_date ?? "")}`;

/* ──────── Comptes débités et crédités (V493) ──────── */
const viewOf = (e: BatchEntry): EntryView => ({ preview: e.preview, piece: e.piece_number, journal: e.journal_code, date: e.entry_date, status: e.status, glBatch: e.gl_batch, lines: e.lines });

/** Écriture d'une facture d'un lot : réelle si elle est comptabilisée, prévue par la base si elle est en brouillon. */
export function InvoiceEntryPreview(props: { batchId: string; invoiceId: string }) {
  return <AccountingAccess><InvoiceEntryContent {...props} /></AccountingAccess>;
}
function InvoiceEntryContent({ batchId, invoiceId }: { batchId: string; invoiceId: string }) {
  const { data, isLoading, error } = useARBatchEntries(batchId, [invoiceId]);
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

type EntryRow = EntryLine & { key: string; entry: BatchEntry; invoice: ARInvoice };

/** Toutes les lignes d'écriture du lot, une ligne par compte mouvementé, puis un total par compte. */
function BatchEntries({ batch, rows, currency }: { batch: ARInvoiceBatch; rows: ARInvoice[]; currency: string }) {
  const { data = [], isLoading, error } = useARBatchEntries(batch.id, rows.map((i) => i.id));
  const byId = new Map(rows.map((i) => [i.id, i]));
  const refused = data.filter((e) => e.code && byId.has(e.invoice_id));
  const lines: EntryRow[] = data.flatMap((entry) => byId.has(entry.invoice_id)
    ? entry.lines.map((l, n) => ({ ...l, key: `${entry.invoice_id}-${n}`, entry, invoice: byId.get(entry.invoice_id)! })) : []);
  const sections = lines.some((l) => l.sections);
  const grid = useGrid<EntryRow>("ar-batch-entries", [
    { key: "invoice", label: tr("receivables:batches.col_invoice"), kind: "primary", cellClassName: "md:whitespace-nowrap", text: (l) => l.invoice.invoice_number, cell: (l) => l.invoice.invoice_number },
    day("date", tr("documents:entry.date"), (l) => l.entry.entry_date),
    { key: "account", label: tr("documents:entry.account"), filter: "values", cellClassName: "font-mono", text: (l) => l.account?.code, cell: (l) => l.account?.code },
    { key: "name", label: tr("documents:entry.name"), wide: true, text: (l) => l.account?.name, cell: (l) => l.account?.name },
    { key: "label", label: tr("documents:entry.label"), text: (l) => entryLineLabel(l.description), cell: (l) => entryLineLabel(l.description) },
    { key: "debit", label: tr("documents:entry.debit"), ...RIGHT, sort: (l) => Number(l.debit), text: (l) => fmt(l.debit), cell: (l) => (Number(l.debit) ? fmt(l.debit) : "") },
    { key: "credit", label: tr("documents:entry.credit"), ...RIGHT, sort: (l) => Number(l.credit), text: (l) => fmt(l.credit), cell: (l) => (Number(l.credit) ? fmt(l.credit) : "") },
    { key: "customer", label: tr("receivables:batches.col_customer"), filter: "values", text: (l) => l.invoice.customer?.name, cell: (l) => l.invoice.customer?.name ?? "—" },
    ...(sections ? [{ key: "sections", label: tr("documents:entry.sections"), text: (l: EntryRow) => l.sections, cell: (l: EntryRow) => l.sections }] : []),
    { key: "journal", label: tr("documents:entry.journal"), filter: "values", text: (l) => l.entry.journal_code, cell: (l) => l.entry.journal_code },
    { key: "piece", label: tr("documents:entry.piece"), text: (l) => pieceLabel(viewOf(l.entry)), cell: (l) => pieceLabel(viewOf(l.entry)) },
    { key: "state", label: tr("documents:entry.status"), filter: "values", text: (l) => entryStateLabel(l.entry),
      cell: (l) => <StatusBadge status={l.entry.preview ? "info" : l.entry.status === "posted" ? "success" : "warning"} label={entryStateLabel(l.entry)} /> },
  ], lines);
  const shown = entryTotals(grid.rows);
  const accounts = totalsByAccount(lines);
  const all = entryTotals(lines);
  if (isLoading) return <p role="status" className="card-elevated p-4 text-sm text-muted-foreground">{tr("receivables:batches.entries_loading")}</p>;
  if (error) return <p role="alert" className="card-elevated p-4 text-sm text-destructive">{(error as Error).message}</p>;
  const nature = (t: { gap: number }) => (t.gap ? tr("documents:entry.unbalanced", { gap: fmt(t.gap) }) : tr("documents:entry.balanced"));
  return (
    <div className="space-y-3">
      <div className="card-elevated overflow-x-auto">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{lines.some((l) => l.entry.preview) && tr("documents:entry.preview_note")}</p>
          <ClearGrid grid={grid} />
          <DocumentPrintButtons testId="ar-batch-entries-print" disabled={grid.rows.length === 0} build={() => ({
            title: tr("receivables:batches.entries_print", { number: batch.batch_number }), fileName: `${batch.batch_number}-ecritures`, currency, amountInWords: false, orientation: "landscape",
            // Le document reprend les lignes affichées : filtres et tri compris.
            draft: grid.rows.some((l) => l.entry.preview),
            header: [[tr("receivables:batches.col_description"), batchLabel(batch)], [tr("receivables:batches.col_invoices"), String(new Set(grid.rows.map((l) => l.invoice.id)).size)],
              [tr("receivables:batches.col_dates"), datesOf(batch) || "—"], [tr("receivables:batches.col_gl"), batch.gl_batches?.join(", ") || "—"]],
            columns: [{ label: tr("receivables:batches.col_invoice") }, { label: tr("documents:entry.date") }, { label: tr("documents:entry.journal") }, { label: tr("documents:entry.account") },
              { label: tr("documents:entry.name") }, { label: tr("receivables:batches.col_customer") }, { label: tr("documents:entry.debit"), align: "right" }, { label: tr("documents:entry.credit"), align: "right" }, { label: tr("documents:entry.status") }],
            rows: grid.rows.map((l) => [l.invoice.invoice_number, dateFr(l.entry.entry_date ?? ""), l.entry.journal_code ?? "", l.account?.code ?? "", l.account?.name ?? "", l.invoice.customer?.name ?? "",
              Number(l.debit) ? fmt(l.debit) : "", Number(l.credit) ? fmt(l.credit) : "", entryStateLabel(l.entry)]),
            footer: [[tr("documents:entry.debit"), fmt(shown.debit)], [tr("documents:entry.credit"), fmt(shown.credit), true], ...(grid.activeFilters > 0 ? [] : [[tr("documents:entry.total"), nature(all), true] as [string, string, boolean]])],
          })} />
        </div>
        <Table className={DENSE} mobileColumns={grid.mobileColumns} aria-label={tr("receivables:batches.entries_of", { number: batch.batch_number })}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {lines.length === 0 && <TableRow><TableCell colSpan={grid.span} className="py-8 text-center text-muted-foreground">{tr("receivables:batches.entries_none")}</TableCell></TableRow>}
            <GridNoMatch grid={grid} />
            {grid.rows.map((l) => <TableRow key={l.key} data-testid="ar-batch-entry-line">{grid.cells(l)}</TableRow>)}
          </TableBody>
        </Table>
        {grid.rows.length > 0 && <TotalBar testId="ar-batch-entries-total" label={`${tr("documents:entry.total")} (${currency})`}
          values={[[tr("documents:entry.debit"), fmt(shown.debit)], [tr("documents:entry.credit"), fmt(shown.credit)]]} note={grid.activeFilters > 0 ? undefined : nature(shown)} />}
      </div>
      {refused.length > 0 && <div role="note" className="card-elevated space-y-1 p-3 text-xs text-destructive" data-testid="ar-batch-entries-refused">
        <p className="font-medium">{tr("receivables:batches.no_entry", { count: refused.length })}</p>
        <ul className="list-disc space-y-1 pl-5">{refused.map((e) => <li key={e.invoice_id}>{byId.get(e.invoice_id)!.invoice_number}, {byId.get(e.invoice_id)!.customer?.name} : {e.message}</li>)}</ul>
      </div>}
      {accounts.length > 0 && <section aria-label={tr("receivables:batches.by_account")} className="card-elevated overflow-x-auto p-3">
        <h3 className="mb-2 text-sm font-semibold">{tr("receivables:batches.by_account")}</h3>
        <Table aria-label={tr("receivables:batches.by_account")} className="text-xs" data-testid="ar-batch-accounts">
          <thead className="border-b border-border text-muted-foreground"><tr>
            <th scope="col" className="p-2 text-left font-medium">{tr("documents:entry.account")}</th><th scope="col" className="p-2 text-right font-medium">{tr("receivables:batches.lines")}</th>
            <th scope="col" className="p-2 text-right font-medium">{tr("documents:entry.debit")}</th><th scope="col" className="p-2 text-right font-medium">{tr("documents:entry.credit")}</th></tr></thead>
          <tbody>{accounts.map((a) => <tr key={a.code} className="border-b border-border"><td className="p-2"><span className="font-mono font-medium">{a.code}</span> {a.name}</td>
            <td className="p-2 text-right tabular-nums">{fmt(a.lines)}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{a.debit ? fmt(a.debit) : ""}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{a.credit ? fmt(a.credit) : ""}</td></tr>)}</tbody>
          <tfoot className="font-semibold"><tr><td className="p-2">{tr("documents:entry.total")} ({nature(all)})</td><td className="p-2 text-right tabular-nums">{fmt(lines.length)}</td>
            <td className="whitespace-nowrap p-2 text-right tabular-nums">{fmt(all.debit)}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{fmt(all.credit)}</td></tr></tfoot>
        </Table>
      </section>}
    </div>
  );
}

/** Pied de liste : hors du tableau, car les colonnes se déplacent. */
function TotalBar({ testId, label, values, note }: { testId: string; label: string; values: [string, string][]; note?: string }) {
  return <dl data-testid={testId} className="flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1 border-t border-border bg-muted/30 px-4 py-3 text-sm">
    <span className="mr-auto font-semibold">{label}</span>
    {values.map(([k, v]) => <div key={k} className="flex items-baseline gap-2"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}
    {note && <span className="text-xs text-muted-foreground">{note}</span>}
  </dl>;
}

function NewBatchDialog({ open, onClose, onCreated, returnFocusRef }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; returnFocusRef: React.RefObject<HTMLButtonElement | null> }) {
  const [description, setDescription] = useState("");
  const create = useCreateARBatch();
  const submit = () => create.mutate(description.trim(), { onSuccess: (b) => { setDescription(""); onClose(); onCreated(b.id); } });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-md">
        <DialogHeader><DialogTitle className="text-sm">{tr("receivables:batches.new")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("receivables:batches.new_hint")}</DialogDescription></DialogHeader>
        <form id="ar-new-batch" className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); if (description.trim()) submit(); }}>
          <Label htmlFor="ar-batch-description" className="text-xs">{tr("receivables:batches.col_description")}</Label>
          <Input id="ar-batch-description" maxLength={200} value={description} placeholder={tr("receivables:batches.placeholder")} onChange={(e) => setDescription(e.target.value)} />
        </form>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("receivables:batches.cancel")}</Button>
          <Button type="submit" form="ar-new-batch" size="sm" disabled={!description.trim() || create.isPending}>{tr("receivables:batches.create")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BatchDetail({ batch, batches, invoices, canWrite, onOpenBatch, onNewInvoice, onOpenInvoice }: Props & { batch: ARInvoiceBatch; batches: ARInvoiceBatch[] }) {
  const currency = useTenantCurrency();
  const order = emissionOrder(invoices.filter((i) => i.entry_batch_id === batch.id));
  const byId = new Map(invoices.map((i) => [i.id, i]));
  const rows = order.map((id) => byId.get(id)!);
  const drafts = rows.filter((i) => i.status === "draft");
  const sel = useSelection<ARInvoice>(drafts, (i) => i.id);
  const post = usePostARBatch();
  const move = useMoveARInvoices();
  const remove = useDeleteARBatch();
  const [checked, setChecked] = useState<BatchPostingRow[]>([]);
  const refused = refusals(checked);
  const totals = batchTotals(rows);
  const chosen = sel.chosen.map((i) => i.id);

  const run = async (ids: string[], simulate: boolean) => {
    if (!simulate && !(await appConfirm(tr("receivables:batches.confirm_post", { count: ids.length, total: fmt(batchTotals(ids.map((id) => byId.get(id)!)).total), currency })))) return;
    setChecked([]);
    post.mutate({ batch: batch.id, ids, simulate, onRows: setChecked }, { onSuccess: (result) => {
      const ko = result.filter((r) => r.code).length;
      const ok = result.length - ko;
      if (ok) toast.success(tr(simulate ? "receivables:batches.checked_ok" : "receivables:batches.posted_ok", { count: ok }));
      if (ko) toast.error(tr("receivables:batches.refused", { count: ko }));
      if (!simulate) sel.clear();
    } });
  };
  const state = (i: ARInvoice) => i.status === "draft" ? tr("receivables:batches.draft") : tr("receivables:batches.booked");

  const access = useMyAccess();
  const seesAccounts = access.isSuccess && canAccessPage("/journal", access.data);
  const [view, setView] = useState<"invoices" | "entries">("invoices");
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const unfold = (id: string) => setUnfolded((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  const rank = new Map(order.map((id, n) => [id, n + 1]));
  const grid = useGrid<ARInvoice>("ar-batch-invoices", [
    { key: "select", label: "", kind: "selection", pin: "start",
      render: (i) => i.status === "draft" ? <SelectCell sel={sel} id={i.id} label={tr("receivables:batches.select", { number: i.invoice_number })} /> : <TableCell className="max-md:hidden" /> },
    amount("rank", tr("receivables:batches.col_rank"), (i) => rank.get(i.id) ?? 0),
    { key: "invoice", label: tr("receivables:batches.col_invoice"), kind: "primary", text: (i) => i.invoice_number,
      cell: (i) => <Button variant="link" className="h-auto min-h-11 p-0 md:min-h-0" onClick={(e) => onOpenInvoice(i, e.currentTarget)}>{i.invoice_number}</Button> },
    { key: "customer", label: tr("receivables:batches.col_customer"), wide: true, filter: "values", text: (i) => i.customer?.name, cell: (i) => i.customer?.name ?? "—" },
    day("date", tr("receivables:batches.col_date"), (i) => i.invoice_date),
    day("due", tr("receivables:batches.col_due"), (i) => i.due_date),
    amount("net", tr("receivables:batches.col_net"), (i) => i.subtotal),
    amount("tax", tr("receivables:batches.col_tax"), (i) => i.tax_amount),
    amount("total", tr("receivables:batches.col_total"), (i) => i.total),
    { key: "state", label: tr("receivables:batches.col_state"), wide: true, filter: "values", text: state,
      cell: (i) => <><StatusBadge status={i.status === "draft" ? (refused.has(i.id) ? "error" : "info") : "success"} label={state(i)} />
        {i.status === "draft" && refused.has(i.id) && <p role="alert" className="mt-1 max-w-md text-xs text-destructive">{refused.get(i.id)}</p>}</> },
    ...(seesAccounts ? [{ key: "accounts", label: tr("receivables:batches.col_accounts"), kind: "actions" as const, pin: "end" as const, cell: (i: ARInvoice) => {
      const open = unfolded.has(i.id), action = tr(open ? "receivables:batches.hide_accounts" : "receivables:batches.show_accounts");
      return <Button size="sm" variant="outline" className="gap-1 text-xs" aria-expanded={open} aria-label={tr("receivables:batches.accounts_of", { action, number: i.invoice_number })} onClick={() => unfold(i.id)}>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}{action}</Button>;
    } }] : []),
  ], rows);
  // Une facture masquée par un filtre ne reste pas dans une action groupée.
  const clearSelection = sel.clear, filterKey = grid.filterKey;
  useEffect(() => { clearSelection(); }, [filterKey, clearSelection]);
  const shown = grid.activeFilters > 0 ? batchTotals(grid.rows) : totals;

  return (
    <section aria-label={batch.batch_number} className="space-y-3">
      <div className="card-elevated space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => onOpenBatch(null)}><ArrowLeft className="h-3.5 w-3.5" /> {tr("receivables:batches.back")}</Button>
          <Layers className="h-4 w-4 text-primary" /><h2 className="text-sm font-semibold"><span className="font-mono">{batch.batch_number}</span> · {batchLabel(batch)}</h2>
          <BatchState batch={batch} />
          <span className="text-xs text-muted-foreground">{tr("receivables:batches.col_gl")} : </span><span className="text-xs"><GlBatches batch={batch} /></span>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite && <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={() => onNewInvoice(batch)}><Plus className="h-3.5 w-3.5" /> {tr("receivables:batches.add_invoice")}</Button>}
          {canWrite && drafts.length > 0 && <>
            <Button size="sm" variant="outline" className="gap-1.5 text-xs" disabled={post.isPending} onClick={() => void run(drafts.map((i) => i.id), true)}><CheckCircle className="h-3.5 w-3.5" /> {tr("receivables:batches.check")}</Button>
            <Button size="sm" className="gap-1.5 text-xs" disabled={post.isPending} onClick={() => void run(drafts.map((i) => i.id), false)}><Send className="h-3.5 w-3.5" /> {tr("receivables:batches.post_all", { count: drafts.length })}</Button>
          </>}
          {rows.length > 0 && <DocumentPrintButtons testId="ar-batch-print" build={() => ({
            title: tr("receivables:batches.print_title", { number: batch.batch_number }), fileName: batch.batch_number, currency, amountInWords: false, orientation: "landscape", draft: drafts.length > 0,
            header: [[tr("receivables:batches.col_description"), batchLabel(batch)], [tr("receivables:batches.col_invoices"), String(rows.length)],
              [tr("receivables:batches.col_drafts"), String(drafts.length)], [tr("receivables:batches.col_gl"), batch.gl_batches?.join(", ") || "—"]],
            columns: [{ label: tr("receivables:batches.col_invoice") }, { label: tr("receivables:batches.col_customer") }, { label: tr("receivables:batches.col_date") },
              { label: tr("receivables:batches.col_net"), align: "right" }, { label: tr("receivables:batches.col_tax"), align: "right" }, { label: tr("receivables:batches.col_total"), align: "right" }, { label: tr("receivables:batches.col_state") }],
            rows: rows.map((i) => [i.invoice_number, i.customer?.name ?? "", dateFr(i.invoice_date), fmt(i.subtotal), fmt(i.tax_amount), fmt(i.total), state(i)]),
            footer: [[tr("receivables:batches.col_net"), fmt(totals.net)], [tr("receivables:batches.col_tax"), fmt(totals.tax)], [tr("receivables:batches.col_total"), fmt(totals.total), true]],
          })} />}
          {canWrite && rows.length === 0 && Number(batch.invoice_count) === 0 && <Button size="sm" variant="ghost" className="gap-1.5 text-xs text-destructive" disabled={remove.isPending}
            onClick={async () => { if (await appConfirm(tr("receivables:batches.confirm_delete", { number: batch.batch_number }))) remove.mutate(batch.id, { onSuccess: () => onOpenBatch(null) }); }}>
            <Trash2 className="h-3.5 w-3.5" /> {tr("receivables:batches.delete")}</Button>}
        </div>
        <p className="text-xs text-muted-foreground">{tr("receivables:batches.effect")}</p>
      </div>
      {seesAccounts && rows.length > 0 && <div role="group" aria-label={tr("receivables:batches.view")} className="flex flex-wrap gap-2">
        {([["invoices", FileText, "receivables:batches.view_invoices"], ["entries", BookOpen, "receivables:batches.view_entries"]] as const).map(([id, Icon, label]) =>
          <Button key={id} size="sm" variant={view === id ? "default" : "outline"} aria-pressed={view === id} className="gap-1.5 text-xs" onClick={() => setView(id)}><Icon className="h-3.5 w-3.5" /> {tr(label)}</Button>)}
      </div>}
      {view === "entries" && seesAccounts && rows.length > 0 ? <BatchEntries batch={batch} rows={rows} currency={currency} /> :
      <div className="card-elevated @container overflow-x-auto">
        <div className="flex justify-end empty:hidden"><ClearGrid grid={grid} /></div>
        {canWrite && <BulkBar count={chosen.length} onClear={sel.clear} testId="ar-batch-bulk">
          <Button size="sm" className="h-7 text-xs" disabled={post.isPending} onClick={() => void run(chosen, false)}>{tr("receivables:batches.post_selection", { count: chosen.length })}</Button>
          <select aria-label={tr("receivables:batches.move")} className="h-7 rounded-md border border-input bg-background px-2 text-xs max-md:min-h-11 max-md:max-w-full" value="" disabled={move.isPending}
            onChange={(e) => move.mutate({ ids: chosen, batch: e.target.value === "auto" ? null : e.target.value }, { onSuccess: sel.clear })}>
            <option value="" disabled>{tr("receivables:batches.move")}</option>
            {!batch.auto_period && <option value="auto">{tr("receivables:batches.auto")}</option>}
            {batches.filter((b) => b.id !== batch.id && !b.auto_period).map((b) => <option key={b.id} value={b.id}>{b.batch_number} · {b.description}</option>)}
          </select>
        </BulkBar>}
        <Table className={DENSE} mobileColumns={grid.mobileColumns} aria-label={tr("receivables:batches.invoices_of", { number: batch.batch_number })}>
          <TableHeader><TableRow>{grid.heads({ select: <SelectAllHead sel={sel} pageIds={grid.rows.filter((i) => i.status === "draft").map((i) => i.id)} label={tr("receivables:batches.select_all")} /> })}</TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="py-8 text-center text-muted-foreground">{tr("receivables:batches.empty")}</TableCell></TableRow>}
            <GridNoMatch grid={grid} />
            {grid.rows.map((i) => (
              <Fragment key={i.id}>
                <TableRow data-testid="ar-batch-invoice">{grid.cells(i)}</TableRow>
                {unfolded.has(i.id) && <TableRow data-testid="ar-batch-accounts-of" className="bg-muted/20 hover:bg-muted/20"><TableCell colSpan={grid.span} className="md:!px-0">
                  {/* Le détail garde la largeur visible même si la liste défile. */}
                  <div className="md:sticky md:left-0 md:w-[100cqw] md:px-6"><InvoiceEntryPreview batchId={batch.id} invoiceId={i.id} /></div></TableCell></TableRow>}
              </Fragment>))}
          </TableBody>
        </Table>
        {grid.rows.length > 0 && <TotalBar testId="ar-batch-total"
          label={grid.activeFilters > 0 ? tr("receivables:batches.shown_total", { shown: grid.rows.length, count: rows.length, currency }) : tr("receivables:batches.totals", { currency })}
          values={[[tr("receivables:batches.col_net"), fmt(shown.net)], [tr("receivables:batches.col_tax"), fmt(shown.tax)], [tr("receivables:batches.col_total"), fmt(shown.total)]]} />}
      </div>}
    </section>
  );
}
