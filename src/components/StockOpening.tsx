import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle, Download, Eye, FileUp, Loader2, XCircle } from "lucide-react";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import {
  useCancelStockOpening, useImportStockOpening, useStockOpeningBatches, useStockOpeningGlDate, useStockOpeningLines, useStockOpeningPreview,
  type StockOpeningBatch, type StockOpeningFile, type StockOpeningLine, type StockOpeningResult,
} from "@/hooks/use-stock-opening";
import {
  dayAfter, detectStockOpeningColumns, missingStockOpeningColumns, stockOpeningFileIssues, stockOpeningHeaders, stockOpeningRows,
} from "@/lib/stock-opening";
import { appPrompt } from "@/lib/app-dialogs";
import { formatDate, formatMoney, formatNumber, localIsoDate } from "@/lib/locale-format";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";

const t = (key: string, options?: Record<string, unknown>) => tr(`inventory:opening.${key}`, options);
const message = (e: unknown) => (e as { message?: string })?.message || t("refused");
const state = (b: StockOpeningBatch) => t(b.status === "imported" ? "state_done" : "state_cancelled");

/** V571 : reprise du stock de départ par fichier, contrôlée et montrée avant d'être enregistrée. */
export function StockOpening() {
  useTranslation(["inventory", "maintenance"]);
  const { data: access } = useMyAccess();
  const canImport = Boolean(access?.permissions.includes("inventory.opening_import"));
  const currency = useTenantInfo().data?.currency;
  const money = (v: number) => (currency ? formatMoney(Number(v), currency) : formatNumber(Number(v)));
  const glDate = useStockOpeningGlDate(canImport);
  const [chosenDate, setChosenDate] = useState<string>();
  const proposed = glDate.data ? dayAfter(glDate.data) : localIsoDate();
  const cutoff = chosenDate ?? (proposed > localIsoDate() ? localIsoDate() : proposed);
  const [file, setFile] = useState<StockOpeningFile | null>(null);
  const [rejected, setRejected] = useState<{ name: string; issues: string[] } | null>(null);
  const [opened, setOpened] = useState<StockOpeningBatch | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const preview = useStockOpeningPreview(file, cutoff);
  const importer = useImportStockOpening();
  const cancel = useCancelStockOpening();
  const batches = useStockOpeningBatches();

  const template = () => {
    const headers = stockOpeningHeaders();
    exportToXLSX([Object.fromEntries(headers.map((h) => [h.key, ""]))], headers.map((h) => ({ key: h.key, header: h.header, width: h.width })), "modele-stock-de-depart", t("sheet"));
  };

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setFile(null); setRejected(null); importer.reset();
    try {
      const table = await readTableFile(f);
      const excel = /\.xlsx$/i.test(f.name);
      const columns = detectStockOpeningColumns(table.headers);
      const missing = missingStockOpeningColumns(columns);
      const issues = missing.length ? [t("missing_columns", { columns: missing.map((k) => t(k)).join(", ") })] : stockOpeningFileIssues(table.records, columns, excel);
      if (issues.length) setRejected({ name: table.name, issues });
      else setFile({ key: `${table.name}-${Date.now()}`, name: table.name, rows: stockOpeningRows(table.records, columns, excel) });
    } catch {
      toast.error(t("unreadable"));
    } finally {
      if (input.current) input.current.value = "";
    }
  };

  const run = () => file && importer.mutate({ cutoff, file }, {
    onSuccess: (r) => {
      if (!r.ok) { toast.error(t("file_refused", { count: r.anomalies.length })); void preview.refetch(); return; }
      toast.success(t("done", { number: r.batch_number, count: r.items }));
      setFile(null);
    },
    onError: (e) => toast.error(message(e)),
  });

  const cancelBatch = async (b: StockOpeningBatch) => {
    const reason = await appPrompt(t("cancel_reason", { number: b.batch_number }));
    if (reason === null) return;
    cancel.mutate({ id: b.id, reason }, { onSuccess: () => toast.success(t("cancelled", { number: b.batch_number })), onError: (e) => toast.error(message(e)) });
  };

  return <div className="space-y-4" data-testid="stock-opening">
    <section className="space-y-3 rounded-md border border-border bg-card p-4">
      <div>
        <h2 className="text-sm font-semibold text-foreground">{t("title")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t("intro")}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full space-y-1 sm:w-auto">
          <Label htmlFor="stock-opening-date">{t("date")}</Label>
          <Input id="stock-opening-date" type="date" max={localIsoDate()} value={cutoff} onChange={(e) => setChosenDate(e.target.value)} className="h-11 w-full text-base sm:h-9 sm:w-44 sm:text-sm" />
        </div>
        <Button variant="outline" size="sm" className="h-11 sm:h-9" onClick={template}><Download className="mr-1 h-4 w-4" />{t("template")}</Button>
        <input ref={input} type="file" accept={TABLE_FILE_ACCEPT} className="hidden" aria-label={t("file_label")} onChange={(e) => void pick(e.target.files?.[0])} />
        <Button size="sm" className="h-11 sm:h-9" disabled={!canImport} onClick={() => input.current?.click()}><FileUp className="mr-1 h-4 w-4" />{t("choose_file")}</Button>
      </div>
      {glDate.data && <p className="text-xs text-muted-foreground">{t("gl_date", { date: formatDate(glDate.data) })}</p>}
      {glDate.isError && <p className="text-xs text-warning">{t("gl_date_hidden")}</p>}
      {access && !canImport && <p className="text-xs text-muted-foreground">{t("right_required")}</p>}

      {rejected && <div role="alert" className="rounded-md border border-destructive/40 p-3 text-sm" data-testid="stock-opening-file-issues">
        <p className="font-medium [overflow-wrap:anywhere]">{rejected.name}</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-destructive">{rejected.issues.slice(0, 20).map((x) => <li key={x}>{x}</li>)}</ul>
      </div>}
      {file && <div className="space-y-3 rounded-md border border-border p-3" data-testid="stock-opening-preview">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{file.name}</p>
        {preview.isError ? <p role="alert" className="text-sm text-destructive">{message(preview.error)}</p>
          : !preview.data ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("checking")}</p>
          : <Preview result={preview.data} money={money} pending={importer.isPending || preview.isFetching} onRun={run} />}
      </div>}
    </section>

    <section className="space-y-2 rounded-md border border-border bg-card p-4">
      <h3 className="text-xs font-semibold text-foreground">{t("batches")}</h3>
      <LedgerList<StockOpeningBatch> id="stock-opening-batches" rows={batches.data ?? []} rowKey={(b) => b.id} rowTestId="stock-opening-batch" label={t("batches")}
        empty={batches.isError ? <span className="text-destructive">{message(batches.error)}</span> : batches.isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : t("none")}
        columns={[
          text("number", t("batch"), (b) => b.batch_number, { kind: "primary", cellClassName: "whitespace-nowrap font-medium" }),
          day("date", t("date"), (b) => b.cutoff_date),
          text("file", t("file"), (b) => b.file_name, { wide: true, cellClassName: "min-w-48 [overflow-wrap:anywhere]" }),
          amount("items", t("items"), (b) => Number(b.item_count)),
          { ...amount<StockOpeningBatch>("value", t("h_value"), (b) => Number(b.total_value)), cell: (b) => money(b.total_value) },
          { key: "status", label: t("state"), filter: "values", text: state, cell: (b) => <StatusBadge status={b.status === "imported" ? "posted" : "cancelled"} label={state(b)} /> },
          { key: "actions", label: t("actions"), kind: "actions", pin: "end", cell: (b) => <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setOpened(b)} aria-label={t("view", { number: b.batch_number })}><Eye className="h-4 w-4" /></Button>
            {b.status === "imported" && canImport && <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => void cancelBatch(b)} aria-label={t("cancel", { number: b.batch_number })}><XCircle className="h-4 w-4" /></Button>}
          </div> },
        ]} />
    </section>
    {opened && <BatchPanel batch={opened} money={money} onClose={() => setOpened(null)} />}
  </div>;
}

function Preview({ result, money, pending, onRun }: { result: StockOpeningResult; money: (v: number) => string; pending: boolean; onRun: () => void }) {
  if (!result.ok) return <div data-testid="stock-opening-anomalies">
    <p className="flex items-center gap-1 text-sm font-medium text-destructive"><AlertTriangle className="h-4 w-4 shrink-0" />{t("fix_lines", { count: result.anomalies.length })}</p>
    <Table aria-label={t("anomalies")} mobileColumns={[{ label: t("line") }, { label: t("anomaly"), wide: true }]}>
      <TableHeader><TableRow><TableHead className="w-20">{t("line")}</TableHead><TableHead>{t("anomaly")}</TableHead></TableRow></TableHeader>
      <TableBody>{result.anomalies.map((a, i) => <TableRow key={i}><TableCell className="tabular-nums">{a.line}</TableCell><TableCell>{a.message}</TableCell></TableRow>)}</TableBody>
    </Table>
  </div>;
  if (result.lines === 0) return <p className="text-sm text-muted-foreground">{t("nothing_new", { count: result.skipped })}</p>;
  const accounts = result.accounts ?? [];
  const controlled = result.concordance !== undefined && result.concordance !== "off";
  const blocked = result.concordance === "block" && result.concordant === false;
  const heads = ["account", "taken", "already", "ledger", ...(controlled ? ["gap"] : [])].map((k) => t(k));
  return <>
    <p className="text-sm">{t("summary", { lines: result.lines, items: result.items, total: money(result.total) })}{result.skipped > 0 && ` ${t("skipped", { count: result.skipped })}`}</p>
    <p className="text-xs text-muted-foreground">{result.counterpart ? t("with_entry", { account: `${result.counterpart.code} ${result.counterpart.name}`, total: money(result.total) })
      : accounts.length ? t("without_entry") : t("without_gl")}{" "}
      {accounts.length > 0 && <Link className="text-primary underline" to="/inventory/settings?tab=comptabilite">{t("change_setting")}</Link>}</p>
    {accounts.length > 0 && <Table aria-label={t("accounts")} mobileColumns={heads.map((label) => ({ label }))}>
      <TableHeader><TableRow>{heads.map((h, i) => <TableHead key={h} className={i ? "text-right" : ""}>{h}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{accounts.map((a) => <TableRow key={a.account_id}>
        <TableCell>{a.code} {a.name}</TableCell>
        {[a.taken, a.stock, a.ledger].map((v, i) => <TableCell key={i} className="text-right tabular-nums">{money(v)}</TableCell>)}
        {controlled && <TableCell className={`text-right font-medium tabular-nums ${Number(a.gap) === 0 ? "" : "text-destructive"}`}>{money(a.gap)}</TableCell>}
      </TableRow>)}</TableBody>
    </Table>}
    {controlled && accounts.length > 0 && <p className={`flex items-start gap-1 text-xs ${result.concordant ? "text-success" : blocked ? "text-destructive" : "text-warning"}`} data-testid="stock-opening-concordance">
      {result.concordant ? <CheckCircle className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
      {t(result.concordant ? "concordant" : blocked ? "gap_blocked" : "gap_warned")}</p>}
    <Button size="sm" className="h-11 sm:h-9" disabled={pending || blocked} onClick={onRun}>{pending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{t("run", { count: result.items })}</Button>
  </>;
}

function BatchPanel({ batch, money, onClose }: { batch: StockOpeningBatch; money: (v: number) => string; onClose: () => void }) {
  const lines = useStockOpeningLines(batch.id);
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
    <SidePanelContent readOnly>
      <DialogHeader>
        <DialogTitle>{t("batch_title", { number: batch.batch_number })}</DialogTitle>
        <DialogDescription>{batch.status === "cancelled" ? t("cancelled_on", { date: formatDate(batch.cancelled_at), reason: batch.cancel_reason })
          : batch.counterpart ? t("entry_against", { account: batch.counterpart }) : t("no_entry")}</DialogDescription>
      </DialogHeader>
      <LedgerList<StockOpeningLine> id="stock-opening-lines" rows={lines.data ?? []} rowKey={(l) => l.id} label={t("lines_of", { number: batch.batch_number })}
        empty={lines.isError ? <span className="text-destructive">{message(lines.error)}</span> : <Loader2 className="mx-auto h-4 w-4 animate-spin" />}
        columns={[
          text("item", t("h_item"), (l) => l.item_code, { kind: "primary", cellClassName: "font-medium" }),
          text("name", t("name"), (l) => l.item_name, { wide: true }),
          text("warehouse", t("h_warehouse"), (l) => l.warehouse_code),
          text("tracking", t("tracking"), (l) => [l.bin_code, l.batch_number, l.serial_numbers?.join(", ")].filter(Boolean).join(" · ")),
          { ...amount<StockOpeningLine>("quantity", t("h_quantity"), (l) => Number(l.quantity)), cell: (l) => `${formatNumber(Number(l.quantity))}${l.unit ? ` ${l.unit}` : ""}` },
          { ...amount<StockOpeningLine>("cost", t("h_unit_cost"), (l) => Number(l.unit_cost)), cell: (l) => money(l.unit_cost) },
          { ...amount<StockOpeningLine>("value", t("h_value"), (l) => Number(l.total_value)), cell: (l) => money(l.total_value) },
        ]}
        total={(rows) => <TotalBar testId="stock-opening-lines-total" label={t("total")} values={[[t("h_value"), money(rows.reduce((s, l) => s + Number(l.total_value), 0))]]} />} />
    </SidePanelContent>
  </Dialog>;
}
