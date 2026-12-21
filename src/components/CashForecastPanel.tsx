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
import { forecastImportRows, forecastIssue, isUsableForecast, summarizeForecasts, mondayOf, parseAmount, type ForecastDraft } from "@/lib/treasury-forecast";

type Row = CashflowForecastRow;
const selectionColumn = { label: "Sélection", kind: "selection" as const };
const columns = [{ label: "Semaine du" }, { label: "Catégorie", kind: "primary" as const }, { label: "Sens" }, { label: "Prévu" }, { label: "Réalisé" }, { label: "Notes", wide: true }, { label: "Actions", kind: "actions" as const }];

const DIRECTION = { inflow: "Encaissement", outflow: "Décaissement" } as const;
const frDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);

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
    semaine: frDate(r.week_start), categorie: r.category, sens: DIRECTION[r.direction], prevu: Number(r.amount_forecast),
    realise: r.amount_actual == null ? "" : Number(r.amount_actual), notes: r.notes ?? "" })), [
    { key: "semaine", header: "Semaine du" }, { key: "categorie", header: "Catégorie" }, { key: "sens", header: "Sens" },
    { key: "prevu", header: `Prévu (${base})` }, { key: "realise", header: `Réalisé (${base})` }, { key: "notes", header: "Notes" }], name, "Prévisions de trésorerie");

  const importFile = async (file: File) => {
    try {
      const { headers, records } = await readTableFile(file);
      const { rows: toCreate, errors, missing } = forecastImportRows(headers, records);
      if (missing.length) { toast.error(`Colonne(s) introuvable(s) : ${missing.join(", ")}`, { description: "Partez de l'export des prévisions : il sert de modèle." }); return; }
      if (errors.length) { toast.error(`${errors.length} ligne(s) à corriger, rien n'a été importé`, { description: errors.slice(0, 5).join(" · ") }); return; }
      if (!toCreate.length) { toast.error("Aucune prévision dans le fichier"); return; }
      if (!tenantId || !(await appConfirm(`Importer ${toCreate.length} prévision(s) depuis « ${file.name} » ?`))) return;
      const byLine = new Map(toCreate.map((r) => [String(r.line), r]));
      bulk.mutate({ ids: [...byLine.keys()], done: "prévision(s) importée(s)", invalidate: keys,
        run: async (line) => { const { line: _l, ...row } = byLine.get(line)!; await insertCashflowForecast(tenantId, row); } });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Fichier illisible"); }
  };

  return (
    <section aria-labelledby="cash-forecast-title" className="card-elevated min-w-0 space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0 flex-1 basis-64">
          <h2 id="cash-forecast-title" className="text-sm font-semibold text-foreground">Prévisions de trésorerie</h2>
          <p className="text-xs text-muted-foreground">Ajoutez les flux attendus hors factures clients et fournisseurs, déjà intégrées automatiquement. Montants dans la devise de la société.</p>
        </div>
        <ExportMenu size="sm" variant="outline" className="text-xs" data-testid="forecast-export" disabled={isPending || !!error}
          onPick={(f) => exportRows(f, rows, "previsions-tresorerie")}>Exporter</ExportMenu>
        {canEdit && <>
          <input ref={fileInput} type="file" accept={TABLE_FILE_ACCEPT} className="hidden" aria-label="Fichier de prévisions à importer"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
          <Button size="sm" variant="outline" className="text-xs gap-1.5" disabled={bulk.isPending} onClick={() => fileInput.current?.click()}>
            <Upload className="w-3.5 h-3.5" /> Importer</Button>
          <Button ref={trigger} size="sm" className="text-xs gap-1.5" onClick={(e) => { trigger.current = e.currentTarget; setEditing("new"); }}>
            <Plus className="w-3.5 h-3.5" /> Nouvelle prévision</Button></>}
      </div>
      {!error && !isPending && <p className="text-xs text-muted-foreground" data-testid="forecast-summary">
        Prévisions manuelles à 13 semaines : encaissements <span className="font-medium text-foreground tabular-nums">{money(ins, base)} {base}</span>
        {" · "}décaissements <span className="font-medium text-foreground tabular-nums">{money(outs, base)} {base}</span>
        {" · "}net <span className="font-medium text-foreground tabular-nums">{money(ins - outs, base)} {base}</span>
      </p>}
      {!error && invalidCount > 0 && <p role="status" className="text-sm text-destructive">{invalidCount} prévision(s) historique(s) à corriger, exclue(s) du récapitulatif.</p>}
      {error ? <div role="alert"><p className="text-sm text-destructive">Impossible de charger les prévisions : {error.message}</p><Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>Réessayer</Button></div> : isPending ? <p role="status" className="flex justify-center gap-2 py-6 text-sm"><Loader2 aria-hidden="true" className="w-5 h-5 animate-spin text-muted-foreground" />Chargement des prévisions…</p> : (
          <div className="min-w-0">
          <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-forecasts">
            <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportRows(f, sel.chosen, "previsions-tresorerie-selection")}>Exporter</ExportMenu>
            {canEdit && <BulkButton count={sel.chosen.length} label="Supprimer" danger disabled={bulk.isPending} onClick={async () => {
              if (!tenantId || !(await appConfirm(`Supprimer ${sel.chosen.length} prévision(s) ?`))) return;
              bulk.mutate({ ids: sel.chosen.map((r) => r.id), done: "prévision(s) supprimée(s)", invalidate: keys, run: (id) => deleteCashflowForecast(id, tenantId) },
                { onSuccess: () => sel.clear() });
            }} />}
          </BulkBar>
          <Table mobileColumns={[selectionColumn, ...columns]} aria-label="Prévisions de trésorerie" className="w-full text-xs">
            <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
              <SelectAllHead sel={sel} pageIds={rows.map((r) => r.id)} label="Sélectionner toutes les prévisions" />
              <TableHead className="text-left p-2">Semaine du</TableHead><TableHead className="text-left">Catégorie</TableHead><TableHead className="text-left">Sens</TableHead>
              <TableHead className="text-right">Prévu ({base})</TableHead><TableHead className="text-right">Réalisé ({base})</TableHead><TableHead className="text-left pl-3">Notes</TableHead><TableHead>Actions</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={8} className="p-4 text-center text-muted-foreground">Aucune prévision saisie.</TableCell></TableRow>}
              {rows.map((r) => (
                <TableRow key={r.id} className="border-b border-border/50" data-testid="forecast-row">
                  <SelectCell sel={sel} id={r.id} label={`Sélectionner la prévision ${r.category} du ${frDate(r.week_start)}`} />
                  <TableCell className="p-2 tabular-nums">{frDate(r.week_start)}</TableCell><TableCell>{r.category}</TableCell><TableCell>{DIRECTION[r.direction]}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(Number(r.amount_forecast), base)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.amount_actual == null ? "—" : money(Number(r.amount_actual), base)}</TableCell>
                  <TableCell className="break-words text-muted-foreground">{r.notes ?? ""}</TableCell>
                  <TableCell className="text-right pr-1">{canEdit && <Button size="sm" variant="outline" className="text-xs"
                    aria-label={`Modifier la prévision ${r.category}`} onClick={(e) => { trigger.current = e.currentTarget; setEditing(r); }}>Modifier</Button>}</TableCell>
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
          <DialogTitle className="text-sm">{row ? "Modifier la prévision" : "Nouvelle prévision de trésorerie"}</DialogTitle>
          <DialogDescription className="text-xs">La prévision est rattachée au lundi de la semaine choisie. Montant en {base}, quelle que soit la devise du compte associé.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={save.isPending} className="grid min-w-0 grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1"><Label htmlFor="fc-week" className="text-xs">Semaine (une date de la semaine)</Label>
            <Input id="fc-week" type="date" className="text-xs" value={f.week} onChange={(e) => setF({ ...f, week: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fc-direction" className="text-xs">Sens</Label>
            <Select value={f.direction} onValueChange={value => setF({ ...f, direction: value as ForecastDraft["direction"] })}>
              <SelectTrigger id="fc-direction"><SelectValue placeholder="Choisir le sens" /></SelectTrigger>
              <SelectContent><SelectItem value="inflow">Encaissement</SelectItem><SelectItem value="outflow">Décaissement</SelectItem></SelectContent>
            </Select></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="fc-category" className="text-xs">Catégorie</Label>
            <Input id="fc-category" className="text-xs" placeholder="Salaires, impôts, loyers…" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fc-amount" className="text-xs">Montant prévu ({base})</Label>
            <Input id="fc-amount" inputMode="decimal" className="text-xs text-right" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fc-account" className="text-xs">Compte de trésorerie (facultatif)</Label>
            <Select value={f.account || "none"} disabled={accountsQuery.isPending || !!accountsQuery.error} onValueChange={value => setF({ ...f, account: value === "none" ? "" : value })}>
              <SelectTrigger id="fc-account"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">Sans compte associé</SelectItem>{accounts.filter(a => a.is_active || a.id === f.account).map(a => <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency}){!a.is_active && " — inactif"}</SelectItem>)}</SelectContent>
            </Select>
            {accountsQuery.error && <p className="text-xs text-destructive">Comptes indisponibles. <Button type="button" variant="link" size="sm" onClick={() => void accountsQuery.refetch()}>Réessayer</Button></p>}</div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="fc-notes" className="text-xs">Notes</Label>
            <Input id="fc-notes" className="text-xs" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
        </fieldset>
        {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
        {issue && <p className="text-xs text-muted-foreground" role="status">{issue}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" type="button" disabled={save.isPending} onClick={onClose}>Annuler</Button>
          <Button size="sm" type="submit" disabled={!!issue || save.isPending}>{save.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : "Enregistrer"}</Button>
        </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
