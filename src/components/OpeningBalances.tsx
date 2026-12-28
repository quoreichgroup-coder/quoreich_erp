/*
 * Reprise des factures ouvertes d'un livre auxiliaire (V330 fournisseurs, V543 clients) : une seule vue, la source dit
 * quel livre, quels droits, quelles lectures. Les factures non réglées à la date de reprise deviennent des pièces
 * ouvertes, réglables et lettrables, SANS écriture ; le compte collectif vient du solde d'ouverture du grand livre.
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
import { useGlOpeningReference, type APOpeningBatch, type APOpeningInvoice, type APOpeningResult } from "@/hooks/use-ap-opening";
import {
  apOpeningFileIssues, apOpeningRows, apOpeningSummary, detectAPOpeningColumns, missingAPOpeningColumns, openingDateAllowed, openingGap,
  openingTemplateHeaders, type APOpeningRow,
} from "@/lib/ap-opening";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";
import { dateFr } from "@/lib/document-pdf";
import { appPrompt } from "@/lib/app-dialogs";
import { GlOpeningConcordance } from "@/components/GlOpeningConcordance";

const today = () => new Date().toISOString().slice(0, 10);

type Action<V, R> = { mutate: (v: V, o: { onSuccess: (r: R) => void; onError: (e: unknown) => void }) => void; isPending: boolean };

/** Livre auxiliaire repris. Une source est une constante de module : ses lectures gardent le même ordre à chaque rendu. */
export interface OpeningSource {
  kind: "ap" | "ar";
  /** Espace de traduction des libellés « opening.* ». */
  ns: "payables" | "receivables";
  permission: string;
  templateFile: string;
  useSettings: () => { data?: { opening_date_from_gl?: boolean } | null };
  /** Balance âgée et comptes collectifs du grand livre à la date de reprise. */
  useReconciliation: (date: string) => { aging: number; ledger: number };
  useBatches: () => { data?: APOpeningBatch[]; isPending: boolean };
  useInvoices: (batchId: string | null) => { data?: APOpeningInvoice[]; isPending: boolean };
  useImport: () => Action<{ cutoffDate: string; fileName: string; rows: APOpeningRow[] }, APOpeningResult>;
  useCancel: () => Action<{ batchId: string; reason: string }, unknown>;
}

export function OpeningBalances({ source }: { source: OpeningSource }) {
  const { kind, ns } = source;
  const t = (key: string, options?: Record<string, unknown>) => tr(`${ns}:opening.${key}`, options);
  const errorText = (e: unknown) => (e as { message?: string })?.message || t("refused");
  useTranslation([ns, "maintenance"]);
  const base = useBaseCurrency();
  const money = (n: number) => `${formatNumber(n, { maximumFractionDigits: 2 })} ${base}`;
  const { data: access } = useMyAccess();
  const canImport = Boolean(access?.permissions.includes(source.permission));
  const [cutoff, setCutoff] = useState(today());
  // C-1 : la date proposée est celle des soldes repris au grand livre (veille de l'exercice), tant que
  // l'utilisateur n'a pas choisi la sienne ; sans reprise GL, aujourd'hui.
  const [cutoffChosen, setCutoffChosen] = useState(false);
  const { data: glRef = null, isError: glRefUnreadable } = useGlOpeningReference();
  // V393 / V543 : date imposée par la reprise GL (paramètre « opening_date_from_gl » du livre, actif par défaut).
  const { data: general } = source.useSettings();
  const dateImposed = Boolean(glRef) && general?.opening_date_from_gl !== false;
  const dateRefused = dateImposed && !openingDateAllowed(cutoff, glRef?.balanceDate ?? null);
  useEffect(() => { if (glRef && !cutoffChosen) setCutoff(glRef.balanceDate); }, [glRef, cutoffChosen]);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<APOpeningRow[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [result, setResult] = useState<APOpeningResult | null>(null);
  const [opened, setOpened] = useState<APOpeningBatch | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importer = source.useImport();
  const cancel = source.useCancel();
  const { data: batches = [], isPending: loadingBatches } = source.useBatches();
  const { aging: agingTotal, ledger } = source.useReconciliation(cutoff);
  const summary = useMemo(() => apOpeningSummary(rows), [rows]);
  const { gap, balanced } = openingGap(agingTotal, ledger);

  const template = () => {
    const headers = openingTemplateHeaders(kind);
    const blank: Record<string, string> = Object.fromEntries(headers.map((h) => [h, ""]));
    exportToXLSX([blank], headers.map((h, i) => ({ key: h, header: h, width: i === 0 ? 30 : 16 })),
      source.templateFile, t("sheet"));
  };

  const pick = async (f: File | undefined) => {
    setResult(null);
    if (!f) return;
    try {
      const table = await readTableFile(f);
      const m = detectAPOpeningColumns(table.headers, kind);
      setFileName(table.name);
      setMissing(missingAPOpeningColumns(m, kind));
      setIssues(apOpeningFileIssues(table.records, m));
      setRows(apOpeningRows(table.records, m));
    } catch {
      toast.error(t("unreadable"));
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const run = () => importer.mutate({ cutoffDate: cutoff, fileName, rows }, {
    onSuccess: (r) => {
      setResult(r);
      if (!r.ok) toast.error(t("file_refused", { count: r.anomalies.length }));
      else if (r.created === 0) toast.info(t("nothing_new", { count: r.skipped }));
      else {
        toast.success(t("taken_over", { count: r.created }) + (r.skipped ? `, ${t("already_there", { count: r.skipped })}` : ""));
        setRows([]); setFileName("");
      }
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const cancelBatch = async (b: APOpeningBatch) => {
    const reason = await appPrompt(t("cancel_reason", { number: b.batch_number }));
    if (reason === null) return;
    cancel.mutate({ batchId: b.id, reason }, {
      onSuccess: () => toast.success(t("batch_cancelled", { number: b.batch_number })),
      onError: (e) => toast.error(errorText(e)),
    });
  };

  return (
    <div className="space-y-4" data-testid={`${kind}-opening`}>
      <div className="rounded-md border border-border bg-card p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{t("title")}</h2>
          <p className="text-xs text-muted-foreground mt-1">{t("intro")}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor={`${kind}-opening-cutoff`}>{t("cutoff")}</Label>
            <Input id={`${kind}-opening-cutoff`} type="date" className="h-11 w-full text-base sm:h-9 sm:w-auto sm:text-sm" value={cutoff} onChange={(e) => { setCutoffChosen(true); setCutoff(e.target.value); }} />
            {glRefUnreadable && (
              <p className="text-[11px] text-warning max-w-xs" data-testid={`${kind}-opening-gl-date-hidden`}>{t("gl_date_hidden")}</p>
            )}
            {glRef && (
              <p className="text-[11px] text-muted-foreground" data-testid={`${kind}-opening-gl-date`}>
                {t("gl_date", { date: dateFr(glRef.balanceDate) })}
                {cutoff !== glRef.balanceDate && (
                  <button type="button" className="ml-1 text-primary underline" onClick={() => { setCutoffChosen(false); setCutoff(glRef.balanceDate); }}>{t("use_date")}</button>
                )}
              </p>
            )}
            {dateRefused && (
              <p className="text-[11px] text-destructive max-w-xs" data-testid={`${kind}-opening-date-refused`}>{t("date_refused")}</p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={template}><Download className="w-4 h-4 mr-1" />{t("template")}</Button>
          <input ref={fileInput} type="file" accept={TABLE_FILE_ACCEPT} className="hidden" aria-label={t("file_label")}
            onChange={(e) => pick(e.target.files?.[0])} />
          <Button variant="outline" size="sm" disabled={!canImport} title={canImport ? undefined : t("right_required")}
            onClick={() => fileInput.current?.click()}>
            <FileUp className="w-4 h-4 mr-1" />{t("choose_file")}
          </Button>
        </div>

        {fileName && (
          <div className="rounded-md border border-border p-3 text-sm space-y-2" data-testid={`${kind}-opening-preview`}>
            <p><span className="font-medium">{fileName}</span> : {t("summary", { count: summary.count, parties: summary.suppliers, total: money(summary.total) })}</p>
            {missing.length > 0 ? (
              <p className="text-destructive text-xs">{t("missing_columns", { columns: missing.join(", ") })}</p>
            ) : issues.length > 0 ? (
              <ul className="text-destructive text-xs list-disc pl-4 space-y-0.5" data-testid={`${kind}-opening-file-issues`}>
                {issues.map((x, i) => <li key={i}>{x}</li>)}
              </ul>
            ) : (
              <Button size="sm" disabled={!canImport || importer.isPending || summary.count === 0 || dateRefused} onClick={run}>
                {importer.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : t("run")}
              </Button>
            )}
          </div>
        )}

        {result && !result.ok && (
          <div className="rounded-md border border-destructive/40 p-3" data-testid={`${kind}-opening-anomalies`}>
            <p className="text-sm font-medium text-destructive flex items-center gap-1"><AlertTriangle className="w-4 h-4" />{t("fix_lines")}</p>
            <Table aria-label={t("anomalies")} mobileColumns={[{ label: t("line") }, { label: t("anomaly"), wide: true }]}>
              <TableHeader><TableRow><TableHead className="w-20">{t("line")}</TableHead><TableHead>{t("anomaly")}</TableHead></TableRow></TableHeader>
              <TableBody>
                {result.anomalies.map((a, i) => (
                  <TableRow key={i}><TableCell className="tabular-nums">{a.line}</TableCell><TableCell>{a.message}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <div className="rounded-md border border-border bg-card p-4 space-y-2" data-testid={`${kind}-opening-reconciliation`}>
        <h3 className="text-xs font-semibold text-foreground">{t("reconciliation", { date: dateFr(cutoff) })}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div><p className="text-xs text-muted-foreground">{t("aging")}</p><p className="font-semibold tabular-nums">{money(agingTotal)}</p></div>
          <div><p className="text-xs text-muted-foreground">{t("ledger")}</p><p className="font-semibold tabular-nums">{money(ledger)}</p></div>
          <div>
            <p className="text-xs text-muted-foreground">{t("gap")}</p>
            <p className={`font-semibold tabular-nums flex items-center gap-1 ${balanced ? "text-success" : "text-warning"}`}>
              {balanced ? <CheckCircle className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}{money(gap)}
            </p>
          </div>
        </div>
        {!balanced && (
          <p className="text-xs text-muted-foreground">{t("gap_hint")}</p>
        )}
      </div>

      {/* C-1 (V369) : concordance du compte collectif repris au grand livre avec ces factures, seulement s'il y a une reprise GL
          (sans module GL ni reprise, il n'y a rien à concorder). Le grand livre ne la contrôle qu'à la
          validation de sa reprise : une reprise des factures faite après n'est que signalée ici. */}
      {canImport && glRef && <GlOpeningConcordance kind={kind} balanceDate={glRef.balanceDate} importId={glRef.importId} />}

      <div className="rounded-md border border-border bg-card p-4 space-y-2">
        <h3 className="text-xs font-semibold text-foreground">{t("batches")}</h3>
        <LedgerList<APOpeningBatch> id={`${kind}-opening-batches`} rows={batches} rowKey={(b) => b.id} rowTestId={`${kind}-opening-batch-row`} label={t("batches")}
          empty={loadingBatches ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : t("none")}
          columns={[
            text("lot", t("batch"), (b) => b.batch_number, { kind: "primary", cellClassName: "font-medium" }),
            day("cutoff", t("cutoff"), (b) => b.cutoff_date),
            text("file", t("file"), (b) => b.file_name, { wide: true, cellClassName: "[overflow-wrap:anywhere]" }),
            amount("count", t("invoices"), (b) => Number(b.item_count)),
            { ...amount<APOpeningBatch>("total", t("taken"), (b) => Number(b.total_amount)), cell: (b) => money(Number(b.total_amount)) },
            { ...amount<APOpeningBatch>("outstanding", t("due"), (b) => Number(b.outstanding)), cell: (b) => money(Number(b.outstanding)) },
            { key: "status", label: t("state"), filter: "values", text: (b) => batchState(ns, b), cell: (b) => <StatusBadge status={b.status === "imported" ? "open" : "cancelled"} label={batchState(ns, b)} /> },
            { key: "actions", label: t("actions"), kind: "actions", pin: "end", cell: (b) => (
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={() => setOpened(b)} aria-label={t("view_batch", { number: b.batch_number })}><Eye className="w-4 h-4" /></Button>
                {b.status === "imported" && canImport && (
                  <Button variant="ghost" size="sm" onClick={() => cancelBatch(b)} aria-label={t("cancel_batch", { number: b.batch_number })}><XCircle className="w-4 h-4" /></Button>
                )}
              </div>) },
          ]} />
      </div>

      {opened && <BatchPanel source={source} batch={opened} onClose={() => setOpened(null)} money={money} />}
    </div>
  );
}

const batchState = (ns: string, b: APOpeningBatch) => (b.status === "imported" ? tr(`${ns}:opening.state_done`) : tr(`${ns}:opening.state_cancelled`));

function BatchPanel({ source, batch, onClose, money }: { source: OpeningSource; batch: APOpeningBatch; onClose: () => void; money: (n: number) => string }) {
  const { kind, ns } = source;
  const t = (key: string, options?: Record<string, unknown>) => tr(`${ns}:opening.${key}`, options);
  const { data: invoices = [], isPending } = source.useInvoices(batch.id);
  type Item = (typeof invoices)[number];
  const due = (i: Item) => Number(i.total) - Number(i.amount_paid);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent readOnly>
        <DialogHeader><DialogTitle>{t("batch_title", { number: batch.batch_number })}</DialogTitle></DialogHeader>
        {batch.status === "cancelled" ? (
          <p className="text-sm text-muted-foreground">{t("cancelled_on", { date: dateFr((batch.cancelled_at ?? "").slice(0, 10)), reason: batch.cancel_reason })}</p>
        ) : (
          <LedgerList<Item> id={`${kind}-opening-invoices`} rows={invoices} rowKey={(i) => i.id} label={t("invoices_of", { number: batch.batch_number })}
            empty={isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : t("no_invoice")}
            columns={[
              text("party", t("party"), (i) => i.party_name, { wide: true }),
              text("invoice", t("invoice"), (i) => i.invoice_number, { kind: "primary", cellClassName: "font-medium" }),
              day("date", t("date"), (i) => i.invoice_date), day("due", t("due_date"), (i) => i.due_date),
              { ...amount<Item>("total", t("taken"), (i) => Number(i.total)), cell: (i) => money(Number(i.total)) },
              { ...amount<Item>("outstanding", t("due"), due), cell: (i) => money(due(i)) },
            ]}
            total={(rows) => <TotalBar testId={`${kind}-opening-invoices-total`} label={t("total")} values={[[t("taken"), money(rows.reduce((s, i) => s + Number(i.total), 0))], [t("due"), money(rows.reduce((s, i) => s + due(i), 0))]]} />} />
        )}
      </SidePanelContent>
    </Dialog>
  );
}
