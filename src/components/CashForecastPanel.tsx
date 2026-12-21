import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { Loader2, Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { appConfirm } from "@/lib/app-dialogs";
import { useTenantId } from "@/hooks/use-tenant";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { deleteCashflowForecast, insertCashflowForecast, useCashflowForecastRows, useUpsertCashflowForecast, useMyTreasuryRoles, type CashflowForecastRow } from "@/hooks/use-treasury-data";
import { useTreasuryAccounts } from "@/hooks/use-treasury-accounts";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { canDo } from "@/lib/treasury-roles";
import { money } from "@/lib/ar-invoice-print";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate } from "@/lib/locale-format";
import { forecastImportRows, forecastIssue, isUsableForecast, summarizeForecasts, mondayOf, parseAmount, type ForecastDraft } from "@/lib/treasury-forecast";

type Row = CashflowForecastRow;
const selectionColumn = lazyValue(() => ({ label: tr("treasury:forecast.selection"), kind: "selection" as const }));
const columns = lazyValue(() => [{ label: tr("treasury:forecast.week_of") }, { label: tr("treasury:forecast.category"), kind: "primary" as const }, { label: tr("treasury:common.direction") }, { label: tr("treasury:forecast.planned") }, { label: tr("treasury:forecast.actual") }, { label: tr("treasury:forecast.notes"), wide: true }, { label: tr("treasury:forecast.actions"), kind: "actions" as const }]);

const DIRECTION = lazyValue(() => ({ inflow: tr("treasury:forecast.inflow"), outflow: tr("treasury:forecast.outflow") }));
/** Date du fichier exporté : format fixe, relu tel quel par l'import quelle que soit la langue. */
const fileDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);

/**
 * Prévisions de trésorerie par semaine : elles alimentent l'horizon de 13 semaines du tableau de bord. Saisie et
 * correction avec le droit treasury.edit_forecast ; montants dans la devise de la société.
 */
export function CashForecastPanel() {
  useTranslation("treasury");
  const { data: rows = [], isPending, error, refetch, isFetching } = useCashflowForecastRows();
  const perms = useMyTreasuryRoles();
  const canEdit = canDo(perms, "edit_forecast");
  const base = useBaseCurrency();
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const { ins, outs } = summarizeForecasts(rows, today);
  const invalidCount = rows.filter(row => !isUsableForecast(row)).length;
  const { data: tenantId } = useTenantId();
  const sel = useSelection<Row>(rows, (r) => r.id);
  const bulk = useBulkRun();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const keys = ["cashflow-forecasts", "treasury-13w-forecast"];

  // Export = modèle d'import : mêmes colonnes, ré-importable tel quel.
  const exportRows = (format: Parameters<typeof exportTable>[0], list: Row[], name: string) => exportTable(format, list.map((r) => ({
    semaine: fileDate(r.week_start), categorie: r.category, sens: DIRECTION[r.direction], prevu: Number(r.amount_forecast),
    realise: r.amount_actual == null ? "" : Number(r.amount_actual), notes: r.notes ?? "" })), [
    { key: "semaine", header: tr("treasury:forecast.week_of") }, { key: "categorie", header: tr("treasury:forecast.category") }, { key: "sens", header: tr("treasury:common.direction") },
    { key: "prevu", header: tr("treasury:forecast.planned_in", { currency: base }) }, { key: "realise", header: tr("treasury:forecast.actual_in", { currency: base }) }, { key: "notes", header: tr("treasury:forecast.notes") }], name, tr("treasury:forecast.title"));

  const importFile = async (file: File) => {
    try {
      const { headers, records } = await readTableFile(file);
      const { rows: toCreate, errors, missing } = forecastImportRows(headers, records);
      if (missing.length) { toast.error(tr("treasury:forecast.columns_missing", { columns: missing.join(", ") }), { description: tr("treasury:forecast.use_export") }); return; }
      if (errors.length) { toast.error(tr("treasury:forecast.lines_to_fix", { lines: errors.length }), { description: errors.slice(0, 5).join(" · ") }); return; }
      if (!toCreate.length) { toast.error(tr("treasury:forecast.file_empty")); return; }
      if (!tenantId || !(await appConfirm(tr("treasury:forecast.confirm_import", { lines: toCreate.length, file: file.name })))) return;
      const byLine = new Map(toCreate.map((r) => [String(r.line), r]));
      bulk.mutate({ ids: [...byLine.keys()], done: tr("treasury:forecast.imported"), invalidate: keys,
        run: async (line) => { const { line: _l, ...row } = byLine.get(line)!; await insertCashflowForecast(tenantId, row); } });
    } catch (e) { toast.error(e instanceof Error ? e.message : tr("treasury:forecast.unreadable")); }
  };

  return (
    <section aria-labelledby="cash-forecast-title" className="card-elevated min-w-0 space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0 flex-1 basis-64">
          <h2 id="cash-forecast-title" className="text-sm font-semibold text-foreground">{tr("treasury:forecast.title")}</h2>
          <p className="text-xs text-muted-foreground">{tr("treasury:forecast.help")}</p>
        </div>
        <ExportMenu size="sm" variant="outline" className="text-xs" data-testid="forecast-export" disabled={isPending || !!error}
          onPick={(f) => exportRows(f, rows, "previsions-tresorerie")}>{tr("treasury:common.export")}</ExportMenu>
        {canEdit && <>
          <input ref={fileInput} type="file" accept={TABLE_FILE_ACCEPT} className="hidden" aria-label={tr("treasury:forecast.file_label")}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
          <Button size="sm" variant="outline" className="text-xs gap-1.5" disabled={bulk.isPending} onClick={() => fileInput.current?.click()}>
            <Upload className="w-3.5 h-3.5" /> {tr("treasury:forecast.import")}</Button>
          <Button ref={trigger} size="sm" className="text-xs gap-1.5" onClick={(e) => { trigger.current = e.currentTarget; setEditing("new"); }}>
            <Plus className="w-3.5 h-3.5" /> {tr("treasury:forecast.new")}</Button></>}
      </div>
      {!error && !isPending && <p className="text-xs text-muted-foreground" data-testid="forecast-summary">
        {tr("treasury:forecast.sum_in")} <span className="font-medium text-foreground tabular-nums">{money(ins, base)} {base}</span>
        {" · "}{tr("treasury:forecast.sum_out")} <span className="font-medium text-foreground tabular-nums">{money(outs, base)} {base}</span>
        {" · "}{tr("treasury:forecast.sum_net")} <span className="font-medium text-foreground tabular-nums">{money(ins - outs, base)} {base}</span>
      </p>}
      {!error && invalidCount > 0 && <p role="status" className="text-sm text-destructive">{tr("treasury:forecast.invalid", { lines: invalidCount })}</p>}
      {error ? <div role="alert"><p className="text-sm text-destructive">{tr("treasury:forecast.load_error", { message: error.message })}</p><Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>{tr("treasury:common.retry")}</Button></div> : isPending ? <p role="status" className="flex justify-center gap-2 py-6 text-sm"><Loader2 aria-hidden="true" className="w-5 h-5 animate-spin text-muted-foreground" />{tr("treasury:forecast.loading")}</p> : (
          <div className="min-w-0">
          <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-forecasts">
            <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportRows(f, sel.chosen, "previsions-tresorerie-selection")}>{tr("treasury:common.export")}</ExportMenu>
            {canEdit && <BulkButton count={sel.chosen.length} label={tr("treasury:common.delete")} danger disabled={bulk.isPending} onClick={async () => {
              if (!tenantId || !(await appConfirm(tr("treasury:forecast.confirm_delete", { lines: sel.chosen.length })))) return;
              bulk.mutate({ ids: sel.chosen.map((r) => r.id), done: tr("treasury:forecast.deleted"), invalidate: keys, run: (id) => deleteCashflowForecast(id, tenantId) },
                { onSuccess: () => sel.clear() });
            }} />}
          </BulkBar>
          <Table mobileColumns={[selectionColumn, ...columns]} aria-label={tr("treasury:forecast.title")} className="w-full text-xs">
            <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
              <SelectAllHead sel={sel} pageIds={rows.map((r) => r.id)} label={tr("treasury:forecast.select_all")} />
              <TableHead className="text-left p-2">{tr("treasury:forecast.week_of")}</TableHead><TableHead className="text-left">{tr("treasury:forecast.category")}</TableHead><TableHead className="text-left">{tr("treasury:common.direction")}</TableHead>
              <TableHead className="text-right">{tr("treasury:forecast.planned_in", { currency: base })}</TableHead><TableHead className="text-right">{tr("treasury:forecast.actual_in", { currency: base })}</TableHead><TableHead className="text-left pl-3">{tr("treasury:forecast.notes")}</TableHead><TableHead>{tr("treasury:forecast.actions")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={8} className="p-4 text-center text-muted-foreground">{tr("treasury:forecast.none")}</TableCell></TableRow>}
              {rows.map((r) => (
                <TableRow key={r.id} className="border-b border-border/50" data-testid="forecast-row">
                  <SelectCell sel={sel} id={r.id} label={tr("treasury:forecast.select_row", { category: r.category, date: formatDate(r.week_start) })} />
                  <TableCell className="p-2 tabular-nums">{formatDate(r.week_start)}</TableCell><TableCell>{r.category}</TableCell><TableCell>{DIRECTION[r.direction]}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(Number(r.amount_forecast), base)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.amount_actual == null ? "—" : money(Number(r.amount_actual), base)}</TableCell>
                  <TableCell className="break-words text-muted-foreground">{r.notes ?? ""}</TableCell>
                  <TableCell className="text-right pr-1">{canEdit && <Button size="sm" variant="outline" className="text-xs"
                    aria-label={tr("treasury:forecast.edit_named", { category: r.category })} onClick={(e) => { trigger.current = e.currentTarget; setEditing(r); }}>{tr("treasury:common.edit")}</Button>}</TableCell>
                </TableRow>))}
            </TableBody>
          </Table>
          </div>
        )}
      {editing && <ForecastDialog row={editing === "new" ? null : editing} base={base} returnFocusRef={trigger} onClose={() => setEditing(null)} />}
    </section>
  );
}

function ForecastDialog({ row, base, onClose, returnFocusRef }: { row: Row | null; base: string; onClose: () => void; returnFocusRef: React.RefObject<HTMLButtonElement | null> }) {
  const accountsQuery = useTreasuryAccounts();
  const accounts = accountsQuery.data ?? [];
  const save = useUpsertCashflowForecast();
  const sending = useRef(false);
  const [f, setF] = useState<ForecastDraft & { account: string; notes: string }>({
    week: row?.week_start ?? new Date().toISOString().slice(0, 10), category: row?.category ?? "", direction: row?.direction ?? "",
    amount: row ? String(row.amount_forecast).replace(".", ",") : "", account: row?.bank_account_id ?? "", notes: row?.notes ?? "",
  });
  const issue = forecastIssue(f);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (issue || sending.current) return;
    sending.current = true;
    save.mutate({ id: row?.id, week_start: mondayOf(f.week), category: f.category.trim(), direction: f.direction as "inflow" | "outflow",
      amount_forecast: parseAmount(f.amount), bank_account_id: f.account || null, source: row?.source ?? "manual", notes: f.notes.trim() || null },
    { onSuccess: onClose, onSettled: () => { sending.current = false; } });
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !sending.current) onClose(); }}>
      <DialogContent className="max-w-lg" returnFocusRef={returnFocusRef}>
        <DialogHeader>
          <DialogTitle className="text-sm">{row ? tr("treasury:forecast.edit_title") : tr("treasury:forecast.new_title")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:forecast.dialog_help", { currency: base })}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={save.isPending} className="grid min-w-0 grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1"><Label htmlFor="fc-week" className="text-xs">{tr("treasury:forecast.week_label")}</Label>
            <Input id="fc-week" type="date" className="text-xs" value={f.week} onChange={(e) => setF({ ...f, week: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fc-direction" className="text-xs">{tr("treasury:common.direction")}</Label>
            <Select value={f.direction} onValueChange={value => setF({ ...f, direction: value as ForecastDraft["direction"] })}>
              <SelectTrigger id="fc-direction"><SelectValue placeholder={tr("treasury:forecast.choose_direction")} /></SelectTrigger>
              <SelectContent><SelectItem value="inflow">{tr("treasury:forecast.inflow")}</SelectItem><SelectItem value="outflow">{tr("treasury:forecast.outflow")}</SelectItem></SelectContent>
            </Select></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="fc-category" className="text-xs">{tr("treasury:forecast.category")}</Label>
            <Input id="fc-category" className="text-xs" placeholder={tr("treasury:forecast.category_example")} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fc-amount" className="text-xs">{tr("treasury:forecast.amount_in", { currency: base })}</Label>
            <Input id="fc-amount" inputMode="decimal" className="text-xs text-right" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fc-account" className="text-xs">{tr("treasury:forecast.account_optional")}</Label>
            <Select value={f.account || "none"} disabled={accountsQuery.isPending || !!accountsQuery.error} onValueChange={value => setF({ ...f, account: value === "none" ? "" : value })}>
              <SelectTrigger id="fc-account"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">{tr("treasury:forecast.no_link")}</SelectItem>{accounts.filter(a => a.is_active || a.id === f.account).map(a => <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency}){!a.is_active && tr("treasury:forecast.inactive")}</SelectItem>)}</SelectContent>
            </Select>
            {accountsQuery.error && <p className="text-xs text-destructive">{tr("treasury:forecast.no_accounts")} <Button type="button" variant="link" size="sm" onClick={() => void accountsQuery.refetch()}>{tr("treasury:common.retry")}</Button></p>}</div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="fc-notes" className="text-xs">{tr("treasury:forecast.notes")}</Label>
            <Input id="fc-notes" className="text-xs" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
        </fieldset>
        {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
        {issue && <p className="text-xs text-muted-foreground" role="status">{issue}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" type="button" disabled={save.isPending} onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" type="submit" disabled={!!issue || save.isPending}>{save.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : tr("treasury:common.save")}</Button>
        </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
