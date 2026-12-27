import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, BookOpen, CheckCircle, ChevronDown, ChevronRight, FileText, Layers, Plus, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TableCell } from "@/components/ui/table";
import { AccountingAccess } from "@/components/AccountingAccess";
import { BatchEntries, InvoiceEntryView } from "@/components/BatchEntries";
import { SelectAllHead, SelectCell, useSelection, type Selection } from "@/components/BulkSelection";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { GlTransferSelection } from "@/components/GlTransferSelection";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { NewBatchDialog } from "@/components/NewBatchDialog";
import { StatusBadge } from "@/components/StatusBadge";
import { useAPBatchEntries, useAPInvoiceBatches, useCreateAPBatch, useDeleteAPBatch, useMoveAPInvoices, useSubmitAPBatch } from "@/hooks/use-ap-batches";
import type { APInvoice } from "@/hooks/use-ap-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { apBatchState, batchOrder, isSubmittable, type APInvoiceBatch, type BatchSubmitRow } from "@/lib/ap-batches";
import { batchTotals } from "@/lib/ar-batches";
import { canAccessPage } from "@/lib/module-access";
import { appConfirm } from "@/lib/app-dialogs";
import { dateFr } from "@/lib/document-pdf";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

/*
 * Fournisseurs → Transactions → « Lots » (V513), sur le modèle des lots clients. Le lot se soumet en une fois ; chaque
 * facture se comptabilise à son approbation. Une facture refusée reste dans le lot avec son motif, les autres passent.
 */
const T = (key: string, values?: Record<string, unknown>) => tr(`payables:batches.${key}`, values);
const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });
const LINK = "h-auto min-h-11 p-0 md:min-h-0";
export const apBatchLabel = (b: Pick<APInvoiceBatch, "description" | "auto_period">) => b.description
  ?? T("month_label", { month: formatDate(`${b.auto_period}-01`, undefined, { month: "long", year: "numeric" }) });
const datesOf = (b: APInvoiceBatch) => !b.first_date ? "" : b.first_date === b.last_date ? dateFr(b.first_date) : `${dateFr(b.first_date)} → ${dateFr(b.last_date ?? "")}`;
const STATE = { empty: "info", to_submit: "info", partial: "warning", waiting: "warning", posted: "success" } as const;
const stateLabel = (b: APInvoiceBatch) => T(`state_${apBatchState(b)}`, { posted: b.posted_count, submitted: Number(b.submitted_count), count: Number(b.invoice_count) });
const BatchState = ({ batch }: { batch: APInvoiceBatch }) => <StatusBadge status={STATE[apBatchState(batch)]} label={stateLabel(batch)} />;
const invoiceState = (i: APInvoice) => T(i.approval_status === "approved" ? "booked" : i.approval_status === "submitted" ? "submitted" : i.approval_status === "rejected" ? "rejected" : "draft");

function GlBatches({ batch }: { batch: APInvoiceBatch }) {
  if (!batch.gl_batches?.length) return <>—</>;
  return <span className="flex flex-wrap gap-x-2">{batch.gl_batches.map((n) => (
    <Link key={n} to={`/journal/transactions?lot=${encodeURIComponent(n)}`} onClick={(e) => e.stopPropagation()}
      className="inline-flex min-h-11 items-center whitespace-nowrap font-mono text-primary underline-offset-2 hover:underline md:min-h-0">{n}</Link>))}</span>;
}

type Props = {
  invoices: APInvoice[]; canWrite: boolean; openBatchId: string | null;
  onOpenBatch: (id: string | null) => void;
  onNewInvoice: (batch: APInvoiceBatch, trigger: HTMLButtonElement) => void;
  onOpenInvoice: (invoice: APInvoice, trigger: HTMLButtonElement) => void;
  /** Barre d'actions groupées de la page (soumettre, approuver, supprimer, exporter), complétée par le lot. */
  bulkBar: (sel: Selection<APInvoice>, submit: (ids: string[]) => void, extra: ReactNode) => ReactNode;
};

export function APInvoiceBatches(props: Props) {
  useTranslation(["payables", "maintenance"]);
  const { data: batches = [], isLoading, error } = useAPInvoiceBatches();
  const [creating, setCreating] = useState(false);
  const create = useCreateAPBatch();
  const newTrigger = useRef<HTMLButtonElement | null>(null);
  if (isLoading) return <p role="status" className="p-4 text-sm text-muted-foreground">{T("loading")}</p>;
  if (error) return <p role="alert" className="p-4 text-sm text-destructive">{(error as Error).message}</p>;
  const open = batches.find((b) => b.id === props.openBatchId);
  if (open) return <BatchDetail key={open.id} batch={open} batches={batches} {...props} />;
  return (
    <div className="space-y-3">
      <div className="card-elevated flex flex-wrap items-center gap-3 p-3">
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{T("hint")}</p>
        {props.canWrite && <Button ref={newTrigger} size="sm" className="gap-1.5 text-xs" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> {T("new")}</Button>}
      </div>
      <div className="card-elevated min-w-0">
        <LedgerList<APInvoiceBatch> id="ap-batches" rows={batches} rowKey={(b) => b.id} rowTestId="ap-batch-row" label={T("list")} empty={T("none")} onRow={(b) => props.onOpenBatch(b.id)}
          columns={[
            { key: "number", label: T("col_number"), kind: "primary", text: (b) => b.batch_number,
              cell: (b) => <Button variant="link" className={`${LINK} font-mono`} onClick={(e) => { e.stopPropagation(); props.onOpenBatch(b.id); }}>{b.batch_number}</Button> },
            { key: "description", label: T("col_description"), wide: true, text: apBatchLabel, cell: apBatchLabel },
            day("created", T("col_created"), (b) => b.created_at.slice(0, 10)),
            { key: "dates", label: T("col_dates"), cellClassName: "tabular-nums md:whitespace-nowrap", sort: (b) => b.first_date, text: datesOf, cell: (b) => datesOf(b) || "—" },
            amount("invoices", T("col_invoices"), (b) => b.invoice_count),
            amount("drafts", T("col_drafts"), (b) => b.draft_count),
            amount("total", T("col_total"), (b) => b.total),
            { key: "state", label: T("col_state"), text: stateLabel, cell: (b) => <BatchState batch={b} /> },
            { key: "gl", label: T("col_gl"), wide: true, text: (b) => b.gl_batches?.join(", "), cell: (b) => <GlBatches batch={b} /> },
          ]} />
      </div>
      <NewBatchDialog open={creating} onClose={() => setCreating(false)} onCreated={props.onOpenBatch} returnFocusRef={newTrigger} create={create} labels={{
        title: T("new"), hint: T("new_hint"), description: T("col_description"), placeholder: T("placeholder"), cancel: T("cancel"), create: T("create") }} />
    </div>
  );
}

/** Écriture d'une facture : réelle si elle est approuvée, prévue par la base sinon. */
export function APInvoiceEntryPreview(props: { batchId: string; invoiceId: string }) {
  return <AccountingAccess><EntryContent {...props} /></AccountingAccess>;
}
function EntryContent({ batchId, invoiceId }: { batchId: string; invoiceId: string }) {
  return <InvoiceEntryView {...useAPBatchEntries(batchId, [invoiceId])} />;
}
function Entries({ batch, rows, currency }: { batch: APInvoiceBatch; rows: APInvoice[]; currency: string }) {
  const query = useAPBatchEntries(batch.id, rows.map((i) => i.id));
  return <BatchEntries ns="payables" side="ap" partyLabel={T("col_supplier")} currency={currency} query={query}
    batch={{ ...batch, label: apBatchLabel(batch), dates: datesOf(batch) }} rows={rows.map((i) => ({ id: i.id, number: i.invoice_number, party: i.supplier?.name }))} />;
}

function BatchDetail({ batch, batches, invoices, canWrite, onOpenBatch, onNewInvoice, onOpenInvoice, bulkBar }: Props & { batch: APInvoiceBatch; batches: APInvoiceBatch[] }) {
  const currency = useTenantCurrency();
  const rows = batchOrder(invoices.filter((i) => i.entry_batch_id === batch.id));
  const byId = new Map(rows.map((i) => [i.id, i]));
  const drafts = rows.filter(isSubmittable);
  const sel = useSelection<APInvoice>(rows, (i) => i.id);
  const submit = useSubmitAPBatch(), move = useMoveAPInvoices(), remove = useDeleteAPBatch();
  const [checked, setChecked] = useState<BatchSubmitRow[]>([]);
  const refused = new Map(checked.filter((r) => r.code).map((r) => [r.invoice_id, r.message ?? r.code ?? ""]));
  const totals = batchTotals(rows);
  const movable = sel.chosen.filter(isSubmittable).map((i) => i.id);

  const run = async (ids: string[], simulate: boolean) => {
    if (!simulate && !(await appConfirm(T("confirm_submit", { count: ids.length, total: fmt(batchTotals(ids.map((id) => byId.get(id)!)).total), currency })))) return;
    setChecked([]);
    submit.mutate({ batch: batch.id, ids, simulate, onRows: setChecked }, { onSuccess: (result) => {
      const ko = result.filter((r) => r.code).length, ok = result.length - ko;
      if (ok) toast.success(T(simulate ? "checked_ok" : "submitted_ok", { count: ok }));
      if (ko) toast.error(T("refused", { count: ko }));
      if (!simulate) sel.clear();
    } });
  };

  const access = useMyAccess();
  const seesAccounts = access.isSuccess && canAccessPage("/journal", access.data);
  const canTransfer = !!access.data?.permissions.includes("accounting.transfer");
  // Écritures du lot qui attendent leur passage au grand livre : aucune tant que le module comptabilise directement.
  const { data: booked = [] } = useAPBatchEntries(batch.id, rows.filter((i) => i.approval_status === "approved").map((i) => i.id), seesAccounts && canTransfer);
  const waiting = booked.filter((e) => e.status === "pending" && e.entry_id).map((e) => ({ id: e.entry_id!, entry_number: byId.get(e.invoice_id)?.invoice_number ?? "",
    entry_date: e.entry_date ?? "", description: byId.get(e.invoice_id)?.supplier?.name ?? null }));
  const [view, setView] = useState<"invoices" | "entries">("invoices");
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const unfold = (id: string) => setUnfolded((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  const others = batches.filter((b) => b.id !== batch.id && !b.auto_period);

  return (
    <section aria-label={batch.batch_number} className="space-y-3">
      <div className="card-elevated space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => onOpenBatch(null)}><ArrowLeft className="h-3.5 w-3.5" /> {T("back")}</Button>
          <Layers className="h-4 w-4 text-primary" /><h2 className="text-sm font-semibold"><span className="font-mono">{batch.batch_number}</span> · {apBatchLabel(batch)}</h2>
          <BatchState batch={batch} />
          <span className="text-xs text-muted-foreground">{T("col_gl")} : </span><span className="text-xs"><GlBatches batch={batch} /></span>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite && <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={(e) => onNewInvoice(batch, e.currentTarget)}><Plus className="h-3.5 w-3.5" /> {T("add_invoice")}</Button>}
          {canWrite && drafts.length > 0 && <>
            <Button size="sm" variant="outline" className="gap-1.5 text-xs" disabled={submit.isPending} onClick={() => void run(drafts.map((i) => i.id), true)}><CheckCircle className="h-3.5 w-3.5" /> {T("check")}</Button>
            <Button size="sm" className="gap-1.5 text-xs" disabled={submit.isPending} onClick={() => void run(drafts.map((i) => i.id), false)}><Send className="h-3.5 w-3.5" /> {T("submit_all", { count: drafts.length })}</Button>
          </>}
          {waiting.length > 0 && <GlTransferSelection entries={waiting} testId="ap-batch-transfer" label={T("transfer", { count: waiting.length })} />}
          {rows.length > 0 && <DocumentPrintButtons testId="ap-batch-print" build={() => ({
            title: T("print_title", { number: batch.batch_number }), fileName: batch.batch_number, currency, amountInWords: false, orientation: "landscape", draft: drafts.length > 0,
            header: [[T("col_description"), apBatchLabel(batch)], [T("col_invoices"), String(rows.length)], [T("col_drafts"), String(drafts.length)], [T("col_gl"), batch.gl_batches?.join(", ") || "—"]],
            columns: [{ label: T("col_invoice") }, { label: T("col_supplier") }, { label: T("col_date") }, { label: T("col_net"), align: "right" }, { label: T("col_tax"), align: "right" },
              { label: T("col_total"), align: "right" }, { label: T("col_state") }],
            rows: rows.map((i) => [i.invoice_number, i.supplier?.name ?? "", dateFr(i.invoice_date), fmt(i.subtotal), fmt(i.tax_amount), fmt(i.total), invoiceState(i)]),
            footer: [[T("col_net"), fmt(totals.net)], [T("col_tax"), fmt(totals.tax)], [T("col_total"), fmt(totals.total), true]],
          })} />}
          {canWrite && rows.length === 0 && Number(batch.invoice_count) === 0 && <Button size="sm" variant="ghost" className="gap-1.5 text-xs text-destructive" disabled={remove.isPending}
            onClick={async () => { if (await appConfirm(T("confirm_delete", { number: batch.batch_number }))) remove.mutate(batch.id, { onSuccess: () => onOpenBatch(null) }); }}>
            <Trash2 className="h-3.5 w-3.5" /> {T("delete")}</Button>}
        </div>
        <p className="text-xs text-muted-foreground">{T("effect")}</p>
      </div>
      {seesAccounts && rows.length > 0 && <div role="group" aria-label={T("view")} className="flex flex-wrap gap-2">
        {([["invoices", FileText], ["entries", BookOpen]] as const).map(([id, Icon]) =>
          <Button key={id} size="sm" variant={view === id ? "default" : "outline"} aria-pressed={view === id} className="gap-1.5 text-xs" onClick={() => setView(id)}><Icon className="h-3.5 w-3.5" /> {T(`view_${id}`)}</Button>)}
      </div>}
      {view === "entries" && seesAccounts && rows.length > 0 ? <Entries batch={batch} rows={rows} currency={currency} /> :
      <div className="card-elevated @container min-w-0">
        {bulkBar(sel, (ids) => void run(ids, false), canWrite && movable.length > 0 && (
          <select aria-label={T("move")} className="h-7 rounded-md border border-input bg-background px-2 text-xs max-md:min-h-11 max-md:max-w-full" value="" disabled={move.isPending}
            onChange={(e) => move.mutate({ ids: movable, batch: e.target.value === "auto" ? null : e.target.value }, { onSuccess: sel.clear })}>
            <option value="" disabled>{T("move")}</option>
            {!batch.auto_period && <option value="auto">{T("auto")}</option>}
            {others.map((b) => <option key={b.id} value={b.id}>{b.batch_number} · {b.description}</option>)}
          </select>))}
        <LedgerList<APInvoice> id="ap-batch-invoices" rows={rows} rowKey={(i) => i.id} rowTestId="ap-batch-invoice" label={T("invoices_of", { number: batch.batch_number })} empty={T("empty")}
          onFilter={sel.clear} heads={(shown) => ({ select: <SelectAllHead sel={sel} pageIds={shown.map((i) => i.id)} label={T("select_all")} /> })}
          detail={(i) => unfolded.has(i.id) && <APInvoiceEntryPreview batchId={batch.id} invoiceId={i.id} />}
          columns={[
            { key: "select", label: "", kind: "selection", pin: "start", render: (i) => canWrite || i.approval_status === "submitted" ? <SelectCell sel={sel} id={i.id} label={T("select", { number: i.invoice_number })} /> : <TableCell className="max-md:hidden" /> },
            { key: "invoice", label: T("col_invoice"), kind: "primary", text: (i) => i.invoice_number, cell: (i) => <Button variant="link" className={LINK} onClick={(e) => onOpenInvoice(i, e.currentTarget)}>{i.invoice_number}</Button> },
            text("supplier", T("col_supplier"), (i) => i.supplier?.name, { wide: true, filter: "values" }),
            day("date", T("col_date"), (i) => i.invoice_date),
            day("due", T("col_due"), (i) => i.due_date),
            amount("net", T("col_net"), (i) => i.subtotal), amount("tax", T("col_tax"), (i) => i.tax_amount), amount("total", T("col_total"), (i) => i.total),
            { key: "state", label: T("col_state"), wide: true, filter: "values", text: invoiceState,
              cell: (i) => <><StatusBadge status={i.approval_status === "approved" ? "success" : i.approval_status === "submitted" ? "warning" : i.approval_status === "rejected" || refused.has(i.id) ? "error" : "info"} label={invoiceState(i)} />
                {isSubmittable(i) && refused.has(i.id) && <p role="alert" className="mt-1 max-w-md text-xs text-destructive">{refused.get(i.id)}</p>}</> },
            ...(seesAccounts ? [{ key: "accounts", label: T("col_accounts"), kind: "actions" as const, pin: "end" as const, cell: (i: APInvoice) => {
              const open = unfolded.has(i.id), action = T(open ? "hide_accounts" : "show_accounts");
              return <Button size="sm" variant="outline" className="gap-1 text-xs" aria-expanded={open} aria-label={T("accounts_of", { action, number: i.invoice_number })} onClick={() => unfold(i.id)}>
                {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}{action}</Button>;
            } }] : []),
          ]}
          total={(shown) => { const t = batchTotals(shown); return <TotalBar testId="ap-batch-total" label={shown.length === rows.length ? T("totals", { currency }) : T("shown_total", { shown: shown.length, count: rows.length, currency })}
            values={[[T("col_net"), fmt(t.net)], [T("col_tax"), fmt(t.tax)], [T("col_total"), fmt(t.total)]]} />; }} />
      </div>}
    </section>
  );
}
