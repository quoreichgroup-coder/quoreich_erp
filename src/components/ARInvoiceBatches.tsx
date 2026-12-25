import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CheckCircle, Layers, Plus, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { BulkBar, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { useARInvoiceBatches, useCreateARBatch, useDeleteARBatch, useMoveARInvoices, usePostARBatch } from "@/hooks/use-ar-batches";
import type { ARInvoice } from "@/hooks/use-ar-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { batchState, batchTotals, refusals, type ARInvoiceBatch, type BatchPostingRow } from "@/lib/ar-batches";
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

function BatchState({ batch }: { batch: ARInvoiceBatch }) {
  const state = batchState(batch);
  const label = { empty: tr("receivables:batches.state_empty"), to_post: tr("receivables:batches.state_to_post"),
    partial: tr("receivables:batches.state_partial", { posted: batch.posted_count, count: Number(batch.invoice_count) }), posted: tr("receivables:batches.state_posted") }[state];
  return <StatusBadge status={stateType[state]} label={label} />;
}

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
  useTranslation("receivables");
  const { data: batches = [], isLoading, error } = useARInvoiceBatches();
  const [creating, setCreating] = useState(false);
  const newTrigger = useRef<HTMLButtonElement | null>(null);
  if (isLoading) return <p role="status" className="p-4 text-sm text-muted-foreground">{tr("receivables:batches.loading")}</p>;
  if (error) return <p role="alert" className="p-4 text-sm text-destructive">{(error as Error).message}</p>;
  const open = batches.find((b) => b.id === props.openBatchId);
  if (open) return <BatchDetail key={open.id} batch={open} batches={batches} {...props} />;

  const columns = [
    { label: tr("receivables:batches.col_number"), kind: "primary" }, { label: tr("receivables:batches.col_description"), wide: true },
    { label: tr("receivables:batches.col_invoices") }, { label: tr("receivables:batches.col_drafts") }, { label: tr("receivables:batches.col_total") },
    { label: tr("receivables:batches.col_state") }, { label: tr("receivables:batches.col_gl"), wide: true },
  ] satisfies MobileTableColumn[];
  return (
    <div className="space-y-3">
      <div className="card-elevated flex flex-wrap items-center gap-3 p-3">
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{tr("receivables:batches.hint")}</p>
        {props.canWrite && <Button ref={newTrigger} size="sm" className="gap-1.5 text-xs" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> {tr("receivables:batches.new")}</Button>}
      </div>
      <div className="card-elevated overflow-x-auto">
        <Table mobileColumns={columns} aria-label={tr("receivables:batches.list")}>
          <TableHeader><TableRow>{columns.map((c, i) => <TableHead key={c.label} className={i >= 2 && i <= 4 ? "text-right" : ""}>{c.label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {batches.length === 0 ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">{tr("receivables:batches.none")}</TableCell></TableRow>
              : batches.map((b) => (
                <TableRow key={b.id} data-testid="ar-batch-row" className="cursor-pointer" onClick={() => props.onOpenBatch(b.id)}>
                  <TableCell><Button variant="link" className="h-auto min-h-11 p-0 font-mono md:min-h-0" onClick={(e) => { e.stopPropagation(); props.onOpenBatch(b.id); }}>{b.batch_number}</Button></TableCell>
                  <TableCell>{batchLabel(b)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(b.invoice_count)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(b.draft_count)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(b.total)}</TableCell>
                  <TableCell><BatchState batch={b} /></TableCell>
                  <TableCell><GlBatches batch={b} /></TableCell>
                </TableRow>))}
          </TableBody>
        </Table>
      </div>
      <NewBatchDialog open={creating} onClose={() => setCreating(false)} onCreated={props.onOpenBatch} returnFocusRef={newTrigger} />
    </div>
  );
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
  const columns = [
    { label: "", kind: "selection" }, { label: tr("receivables:batches.col_invoice"), kind: "primary" }, { label: tr("receivables:batches.col_customer"), wide: true },
    { label: tr("receivables:batches.col_date") }, { label: tr("receivables:batches.col_net") }, { label: tr("receivables:batches.col_tax") },
    { label: tr("receivables:batches.col_total") }, { label: tr("receivables:batches.col_state"), wide: true },
  ] satisfies MobileTableColumn[];
  const state = (i: ARInvoice) => i.status === "draft" ? tr("receivables:batches.draft") : tr("receivables:batches.booked");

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
      <div className="card-elevated overflow-x-auto">
        {canWrite && <BulkBar count={chosen.length} onClear={sel.clear} testId="ar-batch-bulk">
          <Button size="sm" className="h-7 text-xs" disabled={post.isPending} onClick={() => void run(chosen, false)}>{tr("receivables:batches.post_selection", { count: chosen.length })}</Button>
          <select aria-label={tr("receivables:batches.move")} className="h-7 rounded-md border border-input bg-background px-2 text-xs max-md:min-h-11 max-md:max-w-full" value="" disabled={move.isPending}
            onChange={(e) => move.mutate({ ids: chosen, batch: e.target.value === "auto" ? null : e.target.value }, { onSuccess: sel.clear })}>
            <option value="" disabled>{tr("receivables:batches.move")}</option>
            {!batch.auto_period && <option value="auto">{tr("receivables:batches.auto")}</option>}
            {batches.filter((b) => b.id !== batch.id && !b.auto_period).map((b) => <option key={b.id} value={b.id}>{b.batch_number} · {b.description}</option>)}
          </select>
        </BulkBar>}
        <Table mobileColumns={columns} aria-label={tr("receivables:batches.invoices_of", { number: batch.batch_number })}>
          <TableHeader><TableRow><SelectAllHead sel={sel} pageIds={drafts.map((i) => i.id)} label={tr("receivables:batches.select_all")} />
            {columns.slice(1).map((c, i) => <TableHead key={c.label} className={i >= 3 && i <= 5 ? "text-right" : ""}>{c.label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={8} className="py-8 text-center text-muted-foreground">{tr("receivables:batches.empty")}</TableCell></TableRow>}
            {rows.map((i) => (
              <TableRow key={i.id} data-testid="ar-batch-invoice">
                {i.status === "draft" ? <SelectCell sel={sel} id={i.id} label={tr("receivables:batches.select", { number: i.invoice_number })} /> : <TableCell />}
                <TableCell><Button variant="link" className="h-auto min-h-11 p-0 md:min-h-0" onClick={(e) => onOpenInvoice(i, e.currentTarget)}>{i.invoice_number}</Button></TableCell>
                <TableCell>{i.customer?.name ?? "—"}</TableCell>
                <TableCell className="tabular-nums md:whitespace-nowrap">{dateFr(i.invoice_date)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(i.subtotal)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(i.tax_amount)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(i.total)}</TableCell>
                <TableCell><StatusBadge status={i.status === "draft" ? (refused.has(i.id) ? "error" : "info") : "success"} label={state(i)} />
                  {i.status === "draft" && refused.has(i.id) && <p role="alert" className="mt-1 max-w-md text-xs text-destructive">{refused.get(i.id)}</p>}</TableCell>
              </TableRow>))}
            {rows.length > 0 && <TableRow data-testid="ar-batch-total" className="font-semibold"><TableCell /><TableCell colSpan={3}>{tr("receivables:batches.totals", { currency })}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(totals.net)}</TableCell><TableCell className="text-right tabular-nums">{fmt(totals.tax)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(totals.total)}</TableCell><TableCell /></TableRow>}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
