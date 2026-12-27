/*
 * Reprise des dettes fournisseurs (V330, BL-PRC-11, option A) : les factures non réglées à la date de reprise
 * deviennent des pièces ouvertes, réglables et lettrables, SANS écriture ; le 401 vient du solde d'ouverture du
 * grand livre. Le rapprochement montre la balance âgée à la date de reprise face au compte fournisseurs.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Download, FileUp, Loader2, Eye, XCircle, CheckCircle, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { SidePanelContent } from "@/components/ui/side-panel";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { StatusBadge } from "@/components/StatusBadge";
import { useMyAccess } from "@/hooks/use-my-access";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useAPAging, useAPGeneralSettings, useAPPayableLedger } from "@/hooks/use-ap-data";
import {
  useAPOpeningBatches, useAPOpeningBatchInvoices, useCancelAPOpeningBatch, useGlOpeningReference, useImportAPOpening,
  type APOpeningBatch, type APOpeningResult,
} from "@/hooks/use-ap-opening";
import {
  AP_OPENING_TEMPLATE_HEADERS, apOpeningFileIssues, apOpeningRows, apOpeningSummary, detectAPOpeningColumns, missingAPOpeningColumns,
  openingDateAllowed, openingGap, type APOpeningRow,
} from "@/lib/ap-opening";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";
import { dateFr } from "@/lib/document-pdf";
import { appPrompt } from "@/lib/app-dialogs";
import { GlOpeningConcordance } from "@/components/GlOpeningConcordance";

const today = () => new Date().toISOString().slice(0, 10);

function errorText(e: unknown) {
  return (e as { message?: string })?.message || tr("payables:opening.refused");
}

export function APOpeningBalances() {
  useTranslation(["payables", "maintenance"]);
  const base = useBaseCurrency();
  const money = (n: number) => `${formatNumber(n, { maximumFractionDigits: 2 })} ${base}`;
  const { data: access } = useMyAccess();
  const canImport = Boolean(access?.permissions.includes("ap.opening_import"));
  const [cutoff, setCutoff] = useState(today());
  // C-1 : la date proposée est celle des soldes repris au grand livre (veille de l'exercice), tant que
  // l'utilisateur n'a pas choisi la sienne ; sans reprise GL, aujourd'hui.
  const [cutoffChosen, setCutoffChosen] = useState(false);
  const { data: glRef = null, isError: glRefUnreadable } = useGlOpeningReference();
  // V393 : date imposée par la reprise GL (paramètre AP « opening_date_from_gl », actif par défaut).
  const { data: apGeneral } = useAPGeneralSettings();
  const dateImposed = Boolean(glRef) && apGeneral?.opening_date_from_gl !== false;
  const dateRefused = dateImposed && !openingDateAllowed(cutoff, glRef?.balanceDate ?? null);
  useEffect(() => { if (glRef && !cutoffChosen) setCutoff(glRef.balanceDate); }, [glRef, cutoffChosen]);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<APOpeningRow[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [result, setResult] = useState<APOpeningResult | null>(null);
  const [opened, setOpened] = useState<APOpeningBatch | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importer = useImportAPOpening();
  const cancel = useCancelAPOpeningBatch();
  const { data: batches = [], isPending: loadingBatches } = useAPOpeningBatches();
  const { data: aging = [] } = useAPAging(cutoff);
  const { data: ledger = 0 } = useAPPayableLedger(cutoff);
  const summary = useMemo(() => apOpeningSummary(rows), [rows]);
  const agingTotal = useMemo(() => aging.reduce((s, r) => s + Number(r.outstanding), 0), [aging]);
  const { gap, balanced } = openingGap(agingTotal, Number(ledger));

  const template = () => {
    const blank: Record<string, string> = Object.fromEntries(AP_OPENING_TEMPLATE_HEADERS.map((h) => [h, ""]));
    exportToXLSX([blank], AP_OPENING_TEMPLATE_HEADERS.map((h, i) => ({ key: h, header: h, width: i === 0 ? 30 : 16 })),
      "modele-reprise-dettes-fournisseurs", "Dettes fournisseurs");
  };

  const pick = async (f: File | undefined) => {
    setResult(null);
    if (!f) return;
    try {
      const t = await readTableFile(f);
      const m = detectAPOpeningColumns(t.headers);
      setFileName(t.name);
      setMissing(missingAPOpeningColumns(m));
      setIssues(apOpeningFileIssues(t.records, m));
      setRows(apOpeningRows(t.records, m));
    } catch {
      toast.error(tr("payables:opening.unreadable"));
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const run = () => importer.mutate({ cutoffDate: cutoff, fileName, rows }, {
    onSuccess: (r) => {
      setResult(r);
      if (!r.ok) toast.error(tr("payables:opening.file_refused", { count: r.anomalies.length }));
      else if (r.created === 0) toast.info(tr("payables:opening.nothing_new", { count: r.skipped }));
      else {
        toast.success(tr("payables:opening.taken_over", { count: r.created }) + (r.skipped ? `, ${tr("payables:opening.already_there", { count: r.skipped })}` : ""));
        setRows([]); setFileName("");
      }
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const cancelBatch = async (b: APOpeningBatch) => {
    const reason = await appPrompt(tr("payables:opening.cancel_reason", { number: b.batch_number }));
    if (reason === null) return;
    cancel.mutate({ batchId: b.id, reason }, {
      onSuccess: () => toast.success(tr("payables:opening.batch_cancelled", { number: b.batch_number })),
      onError: (e) => toast.error(errorText(e)),
    });
  };

  return (
    <div className="space-y-4" data-testid="ap-opening">
      <div className="rounded-md border border-border bg-card p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{tr("payables:opening.title")}</h2>
          <p className="text-xs text-muted-foreground mt-1">{tr("payables:opening.intro")}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="ap-opening-cutoff">{tr("payables:opening.cutoff")}</Label>
            <Input id="ap-opening-cutoff" type="date" className="h-11 w-full text-base sm:h-9 sm:w-auto sm:text-sm" value={cutoff} onChange={(e) => { setCutoffChosen(true); setCutoff(e.target.value); }} />
            {glRefUnreadable && (
              <p className="text-[11px] text-warning max-w-xs" data-testid="ap-opening-gl-date-hidden">{tr("payables:opening.gl_date_hidden")}</p>
            )}
            {glRef && (
              <p className="text-[11px] text-muted-foreground" data-testid="ap-opening-gl-date">
                {tr("payables:opening.gl_date", { date: dateFr(glRef.balanceDate) })}
                {cutoff !== glRef.balanceDate && (
                  <button type="button" className="ml-1 text-primary underline" onClick={() => { setCutoffChosen(false); setCutoff(glRef.balanceDate); }}>{tr("payables:opening.use_date")}</button>
                )}
              </p>
            )}
            {dateRefused && (
              <p className="text-[11px] text-destructive max-w-xs" data-testid="ap-opening-date-refused">{tr("payables:opening.date_refused")}</p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={template}><Download className="w-4 h-4 mr-1" />{tr("payables:opening.template")}</Button>
          <input ref={fileInput} type="file" accept={TABLE_FILE_ACCEPT} className="hidden" aria-label={tr("payables:opening.file_label")}
            onChange={(e) => pick(e.target.files?.[0])} />
          <Button variant="outline" size="sm" disabled={!canImport} title={canImport ? undefined : tr("payables:opening.right_required")}
            onClick={() => fileInput.current?.click()}>
            <FileUp className="w-4 h-4 mr-1" />{tr("payables:opening.choose_file")}
          </Button>
        </div>

        {fileName && (
          <div className="rounded-md border border-border p-3 text-sm space-y-2" data-testid="ap-opening-preview">
            <p><span className="font-medium">{fileName}</span> : {tr("payables:opening.summary", { count: summary.count, suppliers: summary.suppliers, total: money(summary.total) })}</p>
            {missing.length > 0 ? (
              <p className="text-destructive text-xs">{tr("payables:opening.missing_columns", { columns: missing.join(", ") })}</p>
            ) : issues.length > 0 ? (
              <ul className="text-destructive text-xs list-disc pl-4 space-y-0.5" data-testid="ap-opening-file-issues">
                {issues.map((x, i) => <li key={i}>{x}</li>)}
              </ul>
            ) : (
              <Button size="sm" disabled={!canImport || importer.isPending || summary.count === 0 || dateRefused} onClick={run}>
                {importer.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : tr("payables:opening.run")}
              </Button>
            )}
          </div>
        )}

        {result && !result.ok && (
          <div className="rounded-md border border-destructive/40 p-3" data-testid="ap-opening-anomalies">
            <p className="text-sm font-medium text-destructive flex items-center gap-1"><AlertTriangle className="w-4 h-4" />{tr("payables:opening.fix_lines")}</p>
            <Table aria-label={tr("payables:opening.anomalies")} mobileColumns={[{ label: tr("payables:opening.line") }, { label: tr("payables:opening.anomaly"), wide: true }]}>
              <TableHeader><TableRow><TableHead className="w-20">{tr("payables:opening.line")}</TableHead><TableHead>{tr("payables:opening.anomaly")}</TableHead></TableRow></TableHeader>
              <TableBody>
                {result.anomalies.map((a, i) => (
                  <TableRow key={i}><TableCell className="tabular-nums">{a.line}</TableCell><TableCell>{a.message}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <div className="rounded-md border border-border bg-card p-4 space-y-2" data-testid="ap-opening-reconciliation">
        <h3 className="text-xs font-semibold text-foreground">{tr("payables:opening.reconciliation", { date: dateFr(cutoff) })}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div><p className="text-xs text-muted-foreground">{tr("payables:opening.aging")}</p><p className="font-semibold tabular-nums">{money(agingTotal)}</p></div>
          <div><p className="text-xs text-muted-foreground">{tr("payables:opening.ledger")}</p><p className="font-semibold tabular-nums">{money(Number(ledger))}</p></div>
          <div>
            <p className="text-xs text-muted-foreground">{tr("payables:opening.gap")}</p>
            <p className={`font-semibold tabular-nums flex items-center gap-1 ${balanced ? "text-success" : "text-warning"}`}>
              {balanced ? <CheckCircle className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}{money(gap)}
            </p>
          </div>
        </div>
        {!balanced && (
          <p className="text-xs text-muted-foreground">{tr("payables:opening.gap_hint")}</p>
        )}
      </div>

      {/* C-1 (V369) : concordance du 401 repris au grand livre avec ces factures, seulement s'il y a une reprise GL
          (sans module GL ni reprise, il n'y a rien à concorder). Le grand livre ne la contrôle qu'à la
          validation de sa reprise : une reprise des dettes faite après n'est que signalée ici. */}
      {canImport && glRef && <GlOpeningConcordance balanceDate={glRef.balanceDate} importId={glRef.importId} />}

      <div className="rounded-md border border-border bg-card p-4 space-y-2">
        <h3 className="text-xs font-semibold text-foreground">{tr("payables:opening.batches")}</h3>
        <LedgerList<APOpeningBatch> id="ap-opening-batches" rows={batches} rowKey={(b) => b.id} rowTestId="ap-opening-batch-row" label={tr("payables:opening.batches")}
          empty={loadingBatches ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : tr("payables:opening.none")}
          columns={[
            text("lot", tr("payables:opening.batch"), (b) => b.batch_number, { kind: "primary", cellClassName: "font-medium" }),
            day("cutoff", tr("payables:opening.cutoff"), (b) => b.cutoff_date),
            text("file", tr("payables:opening.file"), (b) => b.file_name, { wide: true, cellClassName: "[overflow-wrap:anywhere]" }),
            amount("count", tr("payables:opening.invoices"), (b) => Number(b.item_count)),
            { ...amount<APOpeningBatch>("total", tr("payables:opening.taken"), (b) => Number(b.total_amount)), cell: (b) => money(Number(b.total_amount)) },
            { ...amount<APOpeningBatch>("outstanding", tr("payables:opening.due"), (b) => Number(b.outstanding)), cell: (b) => money(Number(b.outstanding)) },
            { key: "status", label: tr("payables:opening.state"), filter: "values", text: batchState, cell: (b) => <StatusBadge status={b.status === "imported" ? "open" : "cancelled"} label={batchState(b)} /> },
            { key: "actions", label: tr("payables:transactions.col_actions"), kind: "actions", pin: "end", cell: (b) => (
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={() => setOpened(b)} aria-label={tr("payables:opening.view_batch", { number: b.batch_number })}><Eye className="w-4 h-4" /></Button>
                {b.status === "imported" && canImport && (
                  <Button variant="ghost" size="sm" onClick={() => cancelBatch(b)} aria-label={tr("payables:opening.cancel_batch", { number: b.batch_number })}><XCircle className="w-4 h-4" /></Button>
                )}
              </div>) },
          ]} />
      </div>

      {opened && <BatchPanel batch={opened} onClose={() => setOpened(null)} money={money} />}
    </div>
  );
}

const batchState = (b: APOpeningBatch) => (b.status === "imported" ? tr("payables:opening.state_done") : tr("payables:opening.state_cancelled"));

function BatchPanel({ batch, onClose, money }: { batch: APOpeningBatch; onClose: () => void; money: (n: number) => string }) {
  const { data: invoices = [], isPending } = useAPOpeningBatchInvoices(batch.id);
  type Item = (typeof invoices)[number];
  const due = (i: Item) => Number(i.total) - Number(i.amount_paid);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent readOnly>
        <DialogHeader><DialogTitle>{tr("payables:opening.batch_title", { number: batch.batch_number })}</DialogTitle></DialogHeader>
        {batch.status === "cancelled" ? (
          <p className="text-sm text-muted-foreground">{tr("payables:opening.cancelled_on", { date: dateFr((batch.cancelled_at ?? "").slice(0, 10)), reason: batch.cancel_reason })}</p>
        ) : (
          <LedgerList<Item> id="ap-opening-invoices" rows={invoices} rowKey={(i) => i.id} label={tr("payables:opening.invoices_of", { number: batch.batch_number })}
            empty={isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : tr("payables:opening.no_invoice")}
            columns={[
              text("supplier", tr("payables:opening.supplier"), (i) => i.supplier_name, { wide: true }),
              text("invoice", tr("payables:opening.invoice"), (i) => i.invoice_number, { kind: "primary", cellClassName: "font-medium" }),
              day("date", tr("payables:opening.date"), (i) => i.invoice_date), day("due", tr("payables:opening.due_date"), (i) => i.due_date),
              { ...amount<Item>("total", tr("payables:opening.taken"), (i) => Number(i.total)), cell: (i) => money(Number(i.total)) },
              { ...amount<Item>("outstanding", tr("payables:opening.due"), due), cell: (i) => money(due(i)) },
            ]}
            total={(rows) => <TotalBar testId="ap-opening-invoices-total" label={tr("payables:transactions.col_total")} values={[[tr("payables:opening.taken"), money(rows.reduce((s, i) => s + Number(i.total), 0))], [tr("payables:opening.due"), money(rows.reduce((s, i) => s + due(i), 0))]]} />} />
        )}
      </SidePanelContent>
    </Dialog>
  );
}
