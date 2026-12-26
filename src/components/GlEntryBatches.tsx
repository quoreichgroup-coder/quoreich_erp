import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, BookOpen, CheckCircle, FileText, Layers, Plus, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { GlEntryList, GlLotLines } from "@/components/GlEntryList";
import { NewBatchDialog } from "@/components/NewBatchDialog";
import { StatusBadge } from "@/components/StatusBadge";
import { amount, LedgerList } from "@/components/ledger-grid";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { useCreateGlEntryBatch, useDeleteGlEntryBatch, useGlEntryBatches } from "@/hooks/use-gl-entry-batches";
import { MissingRight } from "@/components/GlEntryScope";
import { useEntryRights } from "@/hooks/use-entry-rights";
import { usePostManualEntries, type ManualPosting } from "@/hooks/use-post-manual-entries";
import { appConfirm } from "@/lib/app-dialogs";
import { dateFr } from "@/lib/document-pdf";
import { entryAmount, isPostableDraft, type GlEntry } from "@/lib/gl-entries";
import { entryBatchState, newEntryInBatchPath, type GlEntryBatch } from "@/lib/gl-entry-batches";
import { entriesPrintout } from "@/lib/gl-printouts";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

/*
 * Grand livre → Transactions → « Lots de saisie » (V495). Un lot nommé regroupe des écritures manuelles ; on les
 * comptabilise ensemble, par sélection ou une à une. Une écriture refusée reste dans le lot avec son motif.
 */
const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });
const idOf = (b: GlEntryBatch) => b.id;
const stateType = { empty: "info", to_post: "warning", partial: "warning", posted: "success" } as const;
const stateLabel = (b: GlEntryBatch) => ({ empty: tr("gl:entry_batches.state_empty"), to_post: tr("gl:entry_batches.state_to_post"),
  partial: tr("gl:entry_batches.state_partial", { posted: b.booked_count, count: Number(b.entry_count) }), posted: tr("gl:entry_batches.state_posted") })[entryBatchState(b)];
const datesOf = (b: GlEntryBatch) => !b.first_date ? "" : b.first_date === b.last_date ? dateFr(b.first_date) : `${dateFr(b.first_date)} → ${dateFr(b.last_date ?? "")}`;

function State({ batch }: { batch: GlEntryBatch }) {
  return <span className="inline-flex flex-wrap gap-1"><StatusBadge status={stateType[entryBatchState(batch)]} label={stateLabel(batch)} />
    {Number(batch.submitted_count) > 0 && <StatusBadge status="warning" label={tr("gl:entry_batches.submitted_n", { count: Number(batch.submitted_count) })} />}</span>;
}

function GlLots({ batch }: { batch: GlEntryBatch }) {
  if (!batch.gl_batches?.length) return <>—</>;
  return <span className="flex flex-wrap gap-x-2">{batch.gl_batches.map((n) => (
    <Link key={n} to={`/journal/transactions?lot=${encodeURIComponent(n)}`} onClick={(e) => e.stopPropagation()}
      className="inline-flex min-h-11 items-center whitespace-nowrap font-mono text-primary underline-offset-2 hover:underline md:min-h-0">{n}</Link>))}</span>;
}

type Props = { entries: GlEntry[]; currency: string; openId: string | null; onOpen: (id: string | null) => void; onEntry: (e: GlEntry) => void };

export function GlEntryBatches(props: Props) {
  const { data: batches = [], isPending, error } = useGlEntryBatches();
  const { canEnter } = useEntryRights();
  const [creating, setCreating] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const create = useCreateGlEntryBatch();
  if (error) return <p role="alert" className="p-4 text-sm text-destructive">{(error as Error).message}</p>;
  if (isPending) return <p role="status" className="p-4 text-sm text-muted-foreground">{tr("gl:batches.loading")}</p>;
  const open = batches.find((b) => b.id === props.openId);
  if (open) return <BatchDetail key={open.id} batch={open} {...props} />;
  return (
    <div className="space-y-3">
      <div className="card-elevated flex flex-wrap items-center gap-3 p-3">
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{tr("gl:entry_batches.hint")}</p>
        {canEnter && <Button ref={trigger} size="sm" className="gap-1.5 text-xs" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> {tr("gl:entry_batches.new")}</Button>}
      </div>
      <div className="card-elevated min-w-0">
        <LedgerList<GlEntryBatch> id="gl-entry-batches" rows={batches} rowKey={idOf} rowTestId="gl-entry-batch-row" onRow={(b) => props.onOpen(b.id)}
          label={tr("gl:entry_batches.list")} empty={tr("gl:entry_batches.none")} columns={[
            { key: "number", label: tr("gl:batches.number"), kind: "primary", text: (b) => b.batch_number,
              cell: (b) => <Button variant="link" className="h-auto min-h-11 p-0 font-mono md:min-h-0" onClick={(e) => { e.stopPropagation(); props.onOpen(b.id); }}>{b.batch_number}</Button> },
            { key: "description", label: tr("gl:entry_batches.description"), wide: true, text: (b) => b.description, cell: (b) => b.description },
            { key: "dates", label: tr("gl:entry_batches.dates"), cellClassName: "tabular-nums", sort: (b) => b.first_date, text: datesOf, cell: (b) => datesOf(b) || "—" },
            amount("entries", tr("gl:batches.entries"), (b) => b.entry_count),
            amount("drafts", tr("gl:entry_batches.drafts"), (b) => b.draft_count),
            amount("debit", tr("gl:batches.total_debit"), (b) => b.total_debit),
            amount("credit", tr("gl:batches.total_credit"), (b) => b.total_credit),
            { key: "state", label: tr("gl:entry_batches.state"), filter: "values", text: stateLabel, cell: (b) => <State batch={b} /> },
            { key: "gl", label: tr("gl:entry_batches.gl_lots"), wide: true, text: (b) => b.gl_batches?.join(", "), cell: (b) => <GlLots batch={b} /> },
          ]} />
      </div>
      <NewBatchDialog open={creating} onClose={() => setCreating(false)} onCreated={props.onOpen} returnFocusRef={trigger} create={create} labels={{
        title: tr("gl:entry_batches.new"), hint: tr("gl:entry_batches.new_hint"), description: tr("gl:entry_batches.description"),
        placeholder: tr("gl:entry_batches.placeholder"), cancel: tr("gl:entry_batches.cancel"), create: tr("gl:entry_batches.create") }} />
    </div>
  );
}

const VIEWS = [["entries", FileText, "gl:entries.view_entries"], ["lines", BookOpen, "gl:entries.view_lines"]] as const;

function BatchDetail({ batch, entries, currency, onOpen, onEntry }: Props & { batch: GlEntryBatch }) {
  const { canEnter, canPost } = useEntryRights();
  const rows = entries.filter((e) => e.entry_batch_id === batch.id);
  const drafts = rows.filter(isPostableDraft);
  const post = usePostManualEntries();
  const remove = useDeleteGlEntryBatch();
  const { data: settings } = useGlDocumentSettings();
  const [refusals, setRefusals] = useState<ManualPosting[]>([]);
  const [view, setView] = useState<"entries" | "lines">("entries");
  const run = async (simulate: boolean) => {
    const total = fmt(drafts.reduce((t, e) => t + entryAmount(e, "debit"), 0));
    if (!simulate && !(await appConfirm(tr("gl:entries.confirm_post", { count: drafts.length, total, currency })))) return;
    setRefusals([]);
    post.mutate({ ids: drafts.map((e) => e.id), simulate }, { onSuccess: (r) => setRefusals(r.filter((x) => x.outcome === "refused")) });
  };
  const print = (shown: GlEntry[]) => <DocumentPrintButtons testId="gl-entry-batch-print" disabled={shown.length === 0} build={() => entriesPrintout(shown, {
    title: tr("gl:entry_batches.print_title", { number: batch.batch_number }), fileName: batch.batch_number, currency, settings, first: [tr("gl:entry_batches.description"), batch.description] })} />;
  return (
    <section aria-label={batch.batch_number} className="space-y-3">
      <div className="card-elevated space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => onOpen(null)}><ArrowLeft className="h-3.5 w-3.5" /> {tr("gl:entry_batches.back")}</Button>
          <Layers className="h-4 w-4 text-primary" /><h2 className="min-w-0 break-words text-sm font-semibold"><span className="font-mono">{batch.batch_number}</span> · {batch.description}</h2>
          <State batch={batch} />
          {!!batch.gl_batches?.length && <><span className="text-xs text-muted-foreground">{tr("gl:entry_batches.gl_lots")} : </span><span className="text-xs"><GlLots batch={batch} /></span></>}
        </div>
        <div className="flex flex-wrap gap-2">
          {canEnter && <Button asChild size="sm" variant="outline" className="gap-1.5 text-xs"><Link to={newEntryInBatchPath(batch.id)}><Plus className="h-3.5 w-3.5" /> {tr("gl:entry_batches.add_entry")}</Link></Button>}
          {(canEnter || canPost) && drafts.length > 0 && <>
            <Button size="sm" variant="outline" className="gap-1.5 text-xs" disabled={post.isPending || !canPost} title={canPost ? undefined : tr("gl:scope.missing_post_right")} onClick={() => void run(true)}><CheckCircle className="h-3.5 w-3.5" /> {tr("gl:entry_batches.check")}</Button>
            <Button size="sm" className="gap-1.5 text-xs" disabled={post.isPending || !canPost} title={canPost ? undefined : tr("gl:scope.missing_post_right")} onClick={() => void run(false)}><Send className="h-3.5 w-3.5" /> {tr("gl:entry_batches.post_all", { count: drafts.length })}</Button>
            {!canPost && <MissingRight />}
          </>}
          {canEnter && rows.length === 0 && Number(batch.entry_count) === 0 && <Button size="sm" variant="ghost" className="gap-1.5 text-xs text-destructive" disabled={remove.isPending}
            onClick={async () => { if (await appConfirm(tr("gl:entry_batches.confirm_delete", { number: batch.batch_number }))) remove.mutate(batch.id, { onSuccess: () => onOpen(null) }); }}>
            <Trash2 className="h-3.5 w-3.5" /> {tr("gl:entry_batches.delete")}</Button>}
        </div>
        <p className="text-xs text-muted-foreground">{tr("gl:entry_batches.effect")}</p>
      </div>
      {rows.length > 0 && <div role="group" aria-label={tr("gl:entries.view")} className="flex flex-wrap gap-2">
        {VIEWS.map(([id, Icon, text]) =>
          <Button key={id} type="button" size="sm" variant={view === id ? "default" : "outline"} aria-pressed={view === id} className="gap-1.5 text-xs" onClick={() => setView(id)}><Icon className="h-3.5 w-3.5" /> {tr(text)}</Button>)}
      </div>}
      {view === "lines" && rows.length > 0 ? <GlLotLines lot={batch.batch_number} rows={rows} currency={currency} tools={(shown) => print([...new Set(shown.map((l) => l.entry))])} />
        : <GlEntryList id="gl-entry-batch" rows={rows} currency={currency} label={tr("gl:entry_batches.entries_of", { number: batch.batch_number })} empty={tr("gl:entry_batches.empty")}
            refusals={refusals} onOpen={onEntry} tools={(grid, chosen) => print(chosen.length ? chosen : grid.rows)} />}
    </section>
  );
}
