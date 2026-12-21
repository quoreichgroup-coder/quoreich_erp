import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { BulkBar, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { treasurySlip, type PrintableTreasuryAccount } from "@/lib/treasury-print";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { BookOpen, Loader2, Search } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { CashForecastPanel } from "@/components/CashForecastPanel";
import { useMyTreasuryRoles } from "@/hooks/use-treasury-data";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useRecordTreasuryMovement, useReverseTreasuryMovement, useTransferTreasury, useTreasuryAccounts, useTreasuryMovements } from "@/hooks/use-treasury-accounts";
import { canDo } from "@/lib/treasury-roles";
import { KIND_LABEL, SOURCE_LABEL, defaultTransfer, reversibleMovement } from "@/lib/treasury-accounts";
import { appPrompt } from "@/lib/app-dialogs";

/*
 * Trésorerie → Transactions (V70) : mouvements réels de chaque compte de trésorerie — règlements,
 * acomptes, remboursements (créés par les pièces), mouvements manuels (frais, intérêts…) et virements
 * internes, chacun avec sa pièce comptable BQ. Saisie manuelle : droit treasury.create_txn.
 */
const TABS = lazyValue<[string, string][]>(() => [["all", tr("treasury:transactions.movements")], ["transfer", tr("treasury:transactions.tab_transfers")],
  ["manual", tr("treasury:transactions.tab_manual")], ["forecast", tr("treasury:transactions.tab_forecast")]]);
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);

const moveId = (m: { id: string }) => m.id;

export default function TreasuryTransactions() {
  useTranslation(["treasury", "gl"]);
  const [tab, setTab] = useState("all");
  const [search, setSearch] = useState("");
  const [accountFilter, setAccountFilter] = useState("");
  const [dialog, setDialog] = useState<"movement" | "transfer" | null>(null);
  const { data: accounts = [], isPending: la } = useTreasuryAccounts();
  const { data: moves = [], isPending: lm, error } = useTreasuryMovements();
  const perms = useMyTreasuryRoles();
  const canCreate = canDo(perms, "create_txn");
  const canExport = canDo(perms, "export");
  const canSensitive = canDo(perms, "view_sensitive");
  const canReverse = canDo(perms, "reverse_txn");
  const reverse = useReverseTreasuryMovement();
  const reversed = useMemo(() => new Set(moves.map((m) => m.reversal_of).filter(Boolean)), [moves]);
  const cancelMovement = async (m: (typeof moves)[number]) => {
    const reason = await appPrompt(m.source === "transfer"
      ? tr("treasury:transactions.reason_transfer")
      : tr("treasury:transactions.reason_movement"));
    if (reason?.trim()) reverse.mutate({ id: m.id, date: m.transaction_date > today() ? m.transaction_date : today(), reason: reason.trim() });
  };
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const shown = moves.filter((m) => (tab === "all" || m.source === tab) && (!accountFilter || m.bank_account_id === accountFilter)
    && `${m.description ?? ""} ${m.reference ?? ""} ${m.journal_entry?.piece_number ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const sel = useSelection<(typeof shown)[number]>(shown, moveId);
  const rows = shown.map((m) => ({
    date: m.transaction_date, compte: byId.get(m.bank_account_id)?.name ?? "", origine: SOURCE_LABEL[m.source] ?? m.source, libelle: m.description ?? "",
    reference: m.reference ?? "", piece: m.journal_entry?.piece_number ?? "",
    entree: canSensitive && Number(m.amount) > 0 ? Number(m.amount) : canSensitive ? "" : "•••••",
    sortie: canSensitive && Number(m.amount) < 0 ? -Number(m.amount) : canSensitive ? "" : "•••••", rapproche: m.is_reconciled ? tr("treasury:common.yes") : tr("treasury:common.no"),
  }));

  const chosen = sel.chosen;
  const base = useBaseCurrency();
  const transferts = chosen.filter((m) => m.source === "transfer");
  // Ordre de virement quand la sélection n'est faite que de virements entre comptes ; sinon bordereau des mouvements
  // (totaux par devise, banque et numéro de compte sur l'ordre : src/lib/treasury-print.ts).
  const slip = () => treasurySlip(chosen.map((m) => ({ ...m, amount: Number(m.amount) })), byId as Map<string, PrintableTreasuryAccount>, SOURCE_LABEL, base);

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("treasury:common.finance") }, { label: tr("treasury:common.treasury"), href: "/treasury" }, { label: tr("treasury:common.transactions") }]} />
      <PageHeader title={tr("treasury:transactions.title")} />
      <GuidanceBanner title={tr("treasury:transactions.title")} description={tr("treasury:transactions.description")} />
      <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("treasury:transactions.views")} className="flex gap-1 border-b border-border max-w-full overflow-x-auto" role="tablist">
        {TABS.map(([v, l]) => (
          <TabsTrigger value={v} key={v}
            className={cn("px-3 py-2 text-xs border-b-2 -mb-px", tab === v ? "border-primary text-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>{l}</TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={tab} className="space-y-4">
      {tab === "forecast" ? <CashForecastPanel /> : <>

      <div className="flex flex-wrap items-end gap-2">
        <div className="relative w-full sm:w-56"><Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-muted-foreground" />
          <Input aria-label={tr("treasury:transactions.search")} placeholder={tr("treasury:transactions.search_placeholder")} className="pl-8 h-8 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <select aria-label={tr("treasury:common.treasury_account")} className="w-full min-w-0 sm:w-auto sm:max-w-xs h-8 rounded-md border border-input bg-background px-2 text-xs" value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
          <option value="">{tr("treasury:transactions.all_accounts")}</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({KIND_LABEL[a.account_type]})</option>)}
        </select>
        <div className="ml-auto flex gap-2 flex-wrap">
          <ExportButtons label={tr("treasury:transactions.export")} disabled={!canExport} rows={rows} filename={`mouvements-tresorerie-${today()}`} sheetName={tr("treasury:transactions.movements")}
            columns={[{ key: "date", header: tr("treasury:common.date"), width: 12 }, { key: "compte", header: tr("treasury:common.account"), width: 24 }, { key: "origine", header: tr("treasury:transactions.origin"), width: 18 },
              { key: "libelle", header: tr("treasury:common.description"), width: 40 }, { key: "reference", header: tr("treasury:common.reference"), width: 16 }, { key: "piece", header: tr("treasury:common.document"), width: 16 },
              { key: "entree", header: tr("treasury:transactions.in"), width: 14 }, { key: "sortie", header: tr("treasury:transactions.out"), width: 14 }, { key: "rapproche", header: tr("treasury:transactions.reconciled"), width: 10 }]} />
          {canCreate && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={accounts.length === 0} onClick={() => setDialog("movement")}>{tr("treasury:transactions.new_movement")}</Button>}
          {canCreate && <Button size="sm" className="h-8 text-xs" disabled={accounts.filter((a) => a.is_active).length < 2} onClick={() => setDialog("transfer")}>{tr("treasury:transactions.new_transfer")}</Button>}
        </div>
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>}

      {la || lm ? <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div> : (
        <div className="card-elevated overflow-x-auto">
          {canSensitive && canExport && (
            <BulkBar count={chosen.length} onClear={sel.clear} testId="bulk-bar-treasury">
              <DocumentPrintButtons testId="treasury-slip-print" build={slip} />
              <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportTable(f, chosen.map((m) => ({
                date: m.transaction_date, compte: byId.get(m.bank_account_id)?.name ?? "", origine: SOURCE_LABEL[m.source] ?? m.source, libelle: m.description ?? "",
                reference: m.reference ?? "", piece: m.journal_entry?.piece_number ?? "", montant: Number(m.amount) })), [
                { key: "date", header: tr("treasury:common.date") }, { key: "compte", header: tr("treasury:common.account") }, { key: "origine", header: tr("treasury:transactions.origin") }, { key: "libelle", header: tr("treasury:common.description") },
                { key: "reference", header: tr("treasury:common.reference") }, { key: "piece", header: tr("treasury:common.document") }, { key: "montant", header: tr("treasury:transactions.amount_signed") }],
                "mouvements-tresorerie-selection", tr("treasury:transactions.title"))}>{tr("treasury:common.export")}</ExportMenu>
            </BulkBar>
          )}
          <Table aria-label={tr("treasury:transactions.title")} className="w-full text-xs [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2" data-testid="treasury-movements">
            <thead><tr className="bg-muted/30 text-muted-foreground">
              {canSensitive && canExport && <SelectAllHead sel={sel} pageIds={shown.map((m) => m.id)} label={tr("treasury:transactions.select_all")} />}
              <th className="text-left p-2">{tr("treasury:common.date")}</th><th className="text-left">{tr("treasury:common.account")}</th><th className="text-left">{tr("treasury:transactions.origin")}</th><th className="text-left">{tr("treasury:common.description")}</th>
              <th className="text-left">{tr("treasury:common.reference")}</th><th className="text-left">{tr("treasury:common.document")}</th>
              {canSensitive && <><th className="text-right">{tr("treasury:transactions.in")}</th><th className="text-right">{tr("treasury:transactions.out")}</th></>}<th className="text-left pl-3">{tr("treasury:transactions.reconciled")}</th>{canReverse && <th className="text-right pr-2">{tr("treasury:common.action")}</th>}
            </tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={11} className="p-6 text-center text-muted-foreground">{accounts.length === 0 ? tr("treasury:transactions.none_accounts") : tr("treasury:transactions.none")}</td></tr>}
              {shown.map((m) => (
                <tr key={m.id} data-testid="treasury-movement-row" className="border-t border-border/50">
                  {canSensitive && canExport && <SelectCell sel={sel} id={m.id} label={tr("treasury:transactions.select_row", { label: m.reference ?? m.description ?? "" })} />}
                  <td className="p-2 whitespace-nowrap">{formatDate(m.transaction_date)}</td>
                  <td>{byId.get(m.bank_account_id)?.name ?? "—"}</td><td>{SOURCE_LABEL[m.source] ?? m.source}</td><td>{m.description}
                    {reversed.has(m.id) && <span className="ml-2"><StatusBadge status="neutral" label={tr("treasury:transactions.reversed")} /></span>}
                    {m.reversal_reason && <span className="block text-muted-foreground">{tr("treasury:transactions.reason", { reason: m.reversal_reason })}</span>}</td>
                  <td className="font-mono">{m.reference ?? ""}</td><td className="font-mono">{m.journal_entry?.piece_number ?? ""}</td>
                  {canSensitive && <><td className="text-right tabular-nums text-success">{Number(m.amount) > 0 ? fmt(m.amount) : ""}</td>
                    <td className="text-right tabular-nums text-destructive">{Number(m.amount) < 0 ? fmt(-m.amount) : ""}</td></>}
                  <td className="pl-3">{m.is_reconciled ? <StatusBadge status="success" label={tr("treasury:transactions.reconciled")} /> : <span className="text-muted-foreground">—</span>}</td>
                  {canReverse && <td className="text-right pr-2">{reversibleMovement(m, reversed) && (
                    <Button size="sm" variant="ghost" className="sm:h-7 text-xs text-destructive" disabled={reverse.isPending}
                      aria-label={tr("treasury:transactions.reverse_row", { label: m.reference ?? m.description ?? "" })} onClick={() => cancelMovement(m)}>{tr("treasury:transactions.reverse")}</Button>)}</td>}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      <div className="space-y-4 mt-6">
        <div className="flex items-center gap-2"><BookOpen className="w-4 h-4 text-primary" /><h2 className="text-sm font-semibold text-foreground">{tr("treasury:transactions.posting")}</h2></div>
        <GLPostingKPIsLive module="Treasury" />
        <GLBatchHistoryLive module="Treasury" />
      </div>
      {dialog === "movement" && <MovementDialog onClose={() => setDialog(null)} />}
      {dialog === "transfer" && <TransferDialog onClose={() => setDialog(null)} />}
      </>}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}

function MovementDialog({ onClose }: { onClose: () => void }) {
  const { data: accounts = [] } = useTreasuryAccounts();
  const { data: gl = [] } = useGLAccounts();
  const record = useRecordTreasuryMovement();
  const active = accounts.filter((a) => a.is_active);
  const treasuryGl = new Set(accounts.map((a) => a.gl_account_id));
  const counters = (gl as any[]).filter((g) => g.is_active && !g.is_header && !treasuryGl.has(g.id));
  const [f, setF] = useState({ account: active.find((a) => a.is_default)?.id ?? active[0]?.id ?? "", direction: "out", amount: "", counter: "", date: today(), description: "", reference: "" });
  const n = Number(f.amount);
  const ok = f.account && f.counter && n > 0 && f.description.trim();
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:transactions.new_movement")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:transactions.movement_help")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="mv-account">{tr("treasury:common.treasury_account")}</Label>
            <select id="mv-account" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })}>
              {active.map((a) => <option key={a.id} value={a.id}>{a.name} ({KIND_LABEL[a.account_type]})</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="mv-direction">{tr("treasury:transactions.direction")}</Label>
            <select id="mv-direction" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}>
              <option value="out">{tr("treasury:transactions.out")}</option><option value="in">{tr("treasury:transactions.in")}</option>
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="mv-amount">{tr("treasury:common.amount")}</Label>
            <Input id="mv-amount" type="number" step="0.01" min="0" className="h-8 text-xs" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="mv-counter">{tr("treasury:transactions.counter")}</Label>
            <select id="mv-counter" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.counter} onChange={(e) => setF({ ...f, counter: e.target.value })}>
              <option value="">{tr("treasury:transactions.choose_gl")}</option>
              {counters.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="mv-date">{tr("treasury:common.date")}</Label>
            <Input id="mv-date" type="date" className="h-8 text-xs" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="mv-ref">{tr("treasury:common.reference")}</Label>
            <Input id="mv-ref" className="h-8 text-xs" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="mv-label">{tr("treasury:common.description")}</Label>
            <Input id="mv-label" className="h-8 text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        </div>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!ok || record.isPending} onClick={() => record.mutate({ account: f.account, date: f.date, amount: f.direction === "out" ? -n : n, counter: f.counter,
            description: f.description.trim(), reference: f.reference }, { onSuccess: onClose })}>{tr("treasury:common.save")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TransferDialog({ onClose }: { onClose: () => void }) {
  const { data: accounts = [] } = useTreasuryAccounts();
  const transfer = useTransferTreasury();
  const active = accounts.filter((a) => a.is_active);
  // Par défaut : banque principale → caisse principale (approvisionnement de caisse, cas le plus courant).
  const [f, setF] = useState(() => {
    const d = defaultTransfer(active);
    const toCash = active.find((x) => x.id === d.to)?.account_type === "cash";
    return { ...d, amount: "", date: today(), description: toCash ? tr("treasury:transactions.default_cash") : tr("treasury:transactions.new_transfer"), reference: "" };
  });
  const a = active.find((x) => x.id === f.from), b = active.find((x) => x.id === f.to);
  const err = !a || !b ? tr("treasury:transactions.err_two") : a.id === b.id ? tr("treasury:transactions.err_same") : a.currency !== b.currency ? tr("treasury:transactions.err_currency") : null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:transactions.new_transfer")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:transactions.transfer_help")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-from">{tr("treasury:transactions.debited")}</Label>
            <select id="tr-from" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}>
              {active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-to">{tr("treasury:transactions.credited")}</Label>
            <select id="tr-to" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>
              {active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-amount">{tr("treasury:common.amount")}</Label>
            <Input id="tr-amount" type="number" step="0.01" min="0" className="h-8 text-xs" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-date">{tr("treasury:common.date")}</Label>
            <Input id="tr-date" type="date" className="h-8 text-xs" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-ref">{tr("treasury:common.reference")}</Label>
            <Input id="tr-ref" className="h-8 text-xs" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-label">{tr("treasury:common.description")}</Label>
            <Input id="tr-label" className="h-8 text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        </div>
        {err && <p className="text-xs text-destructive" role="alert">{err}</p>}
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!!err || !(Number(f.amount) > 0) || transfer.isPending} onClick={() => transfer.mutate({ from: f.from, to: f.to, date: f.date, amount: Number(f.amount),
            description: f.description, reference: f.reference }, { onSuccess: onClose })}>{tr("treasury:transactions.save_transfer")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
