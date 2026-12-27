import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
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
import { LedgerList, day, RIGHT, text } from "@/components/ledger-grid";
import { CashCounts } from "@/components/CashCounts";
import { MovementDetail, MovementPanel, TransferPanel } from "@/components/TreasuryMovementPanels";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { CashForecastPanel } from "@/components/CashForecastPanel";
import { useMyTreasuryRoles } from "@/hooks/use-treasury-data";
import { useReverseTreasuryMovement, useTreasuryAccounts, useTreasuryMovements, type TreasuryMovement } from "@/hooks/use-treasury-accounts";
import { canDo } from "@/lib/treasury-roles";
import { KIND_LABEL, SOURCE_LABEL, reversibleMovement } from "@/lib/treasury-accounts";
import { appPrompt } from "@/lib/app-dialogs";

/*
 * Trésorerie → Transactions (V70) : mouvements réels de chaque compte de trésorerie — règlements,
 * acomptes, remboursements (créés par les pièces), mouvements manuels (frais, intérêts…) et virements
 * internes, chacun avec sa pièce comptable BQ. Saisie manuelle : droit treasury.create_txn.
 */
const TABS = lazyValue<[string, string][]>(() => [["all", tr("treasury:transactions.movements")], ["transfer", tr("treasury:transactions.tab_transfers")],
  ["manual", tr("treasury:transactions.tab_manual")], ["cash", tr("treasury:cash.title")], ["forecast", tr("treasury:transactions.tab_forecast")]]);
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);

const moveId = (m: { id: string }) => m.id;

export default function TreasuryTransactions() {
  useTranslation(["treasury", "gl"]);
  const [params, setParams] = useSearchParams();
  const wanted = params.get("tab") ?? "all";
  const tab = TABS.some(([v]) => v === wanted) ? wanted : "all";
  const setTab = (v: string) => setParams((p) => { p.set("tab", v); return p; }, { replace: true });
  const [viewing, setViewing] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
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
  const exportRows = (list: TreasuryMovement[]) => list.map((m) => ({
    date: m.transaction_date, compte: byId.get(m.bank_account_id)?.name ?? "", origine: SOURCE_LABEL[m.source] ?? m.source, libelle: m.description ?? "",
    reference: m.reference ?? "", piece: m.journal_entry?.piece_number ?? "",
    entree: canSensitive && Number(m.amount) > 0 ? Number(m.amount) : canSensitive ? "" : "•••••",
    sortie: canSensitive && Number(m.amount) < 0 ? -Number(m.amount) : canSensitive ? "" : "•••••", rapproche: m.is_reconciled ? tr("treasury:common.yes") : tr("treasury:common.no"),
  }));

  const chosen = sel.chosen;
  const base = useBaseCurrency();
  const selectable = canSensitive && canExport;
  const foreign = accounts.some((a) => a.currency !== base);
  const viewed = moves.find((m) => m.id === viewing);
  const open = (m: TreasuryMovement, from: HTMLElement | null = null) => { trigger.current = from; setViewing(m.id); };
  // Ordre de virement quand la sélection n'est faite que de virements entre comptes ; sinon bordereau des mouvements
  // (totaux par devise, banque et numéro de compte sur l'ordre : src/lib/treasury-print.ts).
  const slip = () => treasurySlip(chosen.map((m) => ({ ...m, amount: Number(m.amount) })), byId as Map<string, PrintableTreasuryAccount>, SOURCE_LABEL, base);

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("treasury:common.finance") }, { label: tr("treasury:common.treasury"), href: "/treasury" }, { label: tr("treasury:common.transactions") }]} />
      <PageHeader title={tr("treasury:transactions.title")} />
      <GuidanceBanner title={tr("treasury:transactions.title")} description={tr("treasury:transactions.description")} />
      <Tabs value={tab} onValueChange={setTab} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("treasury:transactions.views")} className="flex gap-1 border-b border-border max-w-full overflow-x-auto" role="tablist">
        {TABS.map(([v, l]) => (
          <TabsTrigger value={v} key={v}
            className={cn("px-3 py-2 text-xs border-b-2 -mb-px", tab === v ? "border-primary text-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>{l}</TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={tab} className="space-y-4">
      {tab === "forecast" ? <CashForecastPanel /> : tab === "cash" ? <CashCounts /> : <>

      <div className="flex flex-wrap items-end gap-2">
        <div className="relative w-full sm:w-56"><Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-muted-foreground" />
          <Input aria-label={tr("treasury:transactions.search")} placeholder={tr("treasury:transactions.search_placeholder")} className="pl-8 h-8 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <select aria-label={tr("treasury:common.treasury_account")} className="w-full min-w-0 sm:w-auto sm:max-w-xs h-8 rounded-md border border-input bg-background px-2 text-xs" value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
          <option value="">{tr("treasury:transactions.all_accounts")}</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({KIND_LABEL[a.account_type]})</option>)}
        </select>
        <div className="ml-auto flex gap-2 flex-wrap">
          {canCreate && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={accounts.length === 0} onClick={(e) => { trigger.current = e.currentTarget; setDialog("movement"); }}>{tr("treasury:transactions.new_movement")}</Button>}
          {canCreate && <Button size="sm" className="h-8 text-xs" disabled={accounts.filter((a) => a.is_active).length < 2} onClick={(e) => { trigger.current = e.currentTarget; setDialog("transfer"); }}>{tr("treasury:transactions.new_transfer")}</Button>}
        </div>
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>}

      {la || lm ? <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div> : (
        <div className="card-elevated min-w-0">
          {selectable && (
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
          <LedgerList<TreasuryMovement> id="treasury-movements" rows={shown} scope={`${tab}|${accountFilter}|${search}`} rowKey={moveId} testId="treasury-movements" rowTestId="treasury-movement-row" label={tr("treasury:transactions.title")}
            onRow={(m) => open(m)} onFilter={sel.clear} empty={accounts.length === 0 ? tr("treasury:transactions.none_accounts") : tr("treasury:transactions.none")}
            heads={(list) => ({ select: <SelectAllHead sel={sel} pageIds={list.map(moveId)} label={tr("treasury:transactions.select_all")} /> })}
            tools={(list) => <div className="p-2"><ExportButtons label={tr("treasury:transactions.export")} disabled={!canExport} rows={exportRows(list)} filename={`mouvements-tresorerie-${today()}`} sheetName={tr("treasury:transactions.movements")}
            columns={[{ key: "date", header: tr("treasury:common.date"), width: 12 }, { key: "compte", header: tr("treasury:common.account"), width: 24 }, { key: "origine", header: tr("treasury:transactions.origin"), width: 18 },
              { key: "libelle", header: tr("treasury:common.description"), width: 40 }, { key: "reference", header: tr("treasury:common.reference"), width: 16 }, { key: "piece", header: tr("treasury:common.document"), width: 16 },
              { key: "entree", header: tr("treasury:transactions.in"), width: 14 }, { key: "sortie", header: tr("treasury:transactions.out"), width: 14 }, { key: "rapproche", header: tr("treasury:transactions.reconciled"), width: 10 }]} /></div>}
            columns={[
              ...(selectable ? [{ key: "select", label: tr("treasury:matching.selection"), kind: "selection" as const, pin: "start" as const,
                render: (m: TreasuryMovement) => <SelectCell sel={sel} id={m.id} label={tr("treasury:transactions.select_row", { label: m.reference ?? m.description ?? "" })} /> }] : []),
              day("date", tr("treasury:common.date"), (m) => m.transaction_date),
              text("account", tr("treasury:common.account"), (m) => byId.get(m.bank_account_id)?.name, { filter: "values" }),
              text("origin", tr("treasury:transactions.origin"), (m) => SOURCE_LABEL[m.source] ?? m.source, { filter: "values" }),
              { key: "label", label: tr("treasury:common.description"), kind: "primary", wide: true, text: (m) => m.description, cell: (m) => <>
                <Button type="button" variant="link" className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left md:min-h-0" onClick={(e) => { e.stopPropagation(); open(m, e.currentTarget); }}>{m.description || "—"}</Button>
                {reversed.has(m.id) && <span className="ml-2"><StatusBadge status="neutral" label={tr("treasury:transactions.reversed")} /></span>}
                {m.reversal_reason && <span className="block text-muted-foreground">{tr("treasury:transactions.reason", { reason: m.reversal_reason })}</span>}</> },
              text("reference", tr("treasury:common.reference"), (m) => m.reference, { cellClassName: "font-mono" }),
              text("piece", tr("treasury:common.document"), (m) => m.journal_entry?.piece_number, { cellClassName: "font-mono md:whitespace-nowrap" }),
              ...(canSensitive ? [
                { key: "in", label: tr("treasury:transactions.in"), ...RIGHT, text: (m: TreasuryMovement) => (Number(m.amount) > 0 ? fmt(m.amount) : ""), sort: (m: TreasuryMovement) => Math.max(Number(m.amount), 0),
                  cell: (m: TreasuryMovement) => <span className="text-success">{Number(m.amount) > 0 ? fmt(m.amount) : ""}</span> },
                { key: "out", label: tr("treasury:transactions.out"), ...RIGHT, text: (m: TreasuryMovement) => (Number(m.amount) < 0 ? fmt(-m.amount) : ""), sort: (m: TreasuryMovement) => Math.max(-Number(m.amount), 0),
                  cell: (m: TreasuryMovement) => <span className="text-destructive">{Number(m.amount) < 0 ? fmt(-m.amount) : ""}</span> },
                ...(foreign ? [{ key: "base", label: tr("treasury:fx.value_in", { base }), ...RIGHT, text: (m: TreasuryMovement) => fmt(m.base_amount ?? m.amount), sort: (m: TreasuryMovement) => Number(m.base_amount ?? m.amount),
                  cell: (m: TreasuryMovement) => fmt(m.base_amount ?? m.amount) }] : [])] : []),
              { key: "reconciled", label: tr("treasury:transactions.reconciled"), filter: "values", text: (m) => (m.is_reconciled ? tr("treasury:common.yes") : tr("treasury:common.no")),
                cell: (m) => (m.is_reconciled ? <StatusBadge status="success" label={tr("treasury:transactions.reconciled")} /> : <span className="text-muted-foreground">—</span>) },
              ...(canReverse ? [{ key: "actions", label: tr("treasury:common.action"), kind: "actions" as const, pin: "end" as const, cellClassName: "text-right", cell: (m: TreasuryMovement) => reversibleMovement(m, reversed) && (
                <Button size="sm" variant="ghost" className="text-destructive max-md:min-h-11 md:h-7" disabled={reverse.isPending}
                  aria-label={tr("treasury:transactions.reverse_row", { label: m.reference ?? m.description ?? "" })} onClick={(e) => { e.stopPropagation(); void cancelMovement(m); }}>{tr("treasury:transactions.reverse")}</Button>) }] : []),
            ]} />
        </div>
      )}

      <div className="space-y-4 mt-6">
        <div className="flex items-center gap-2"><BookOpen className="w-4 h-4 text-primary" /><h2 className="text-sm font-semibold text-foreground">{tr("treasury:transactions.posting")}</h2></div>
        <GLPostingKPIsLive module="Treasury" />
        <GLBatchHistoryLive module="Treasury" />
      </div>
      {dialog === "movement" && <MovementPanel onClose={() => setDialog(null)} returnFocusRef={trigger} />}
      {dialog === "transfer" && <TransferPanel onClose={() => setDialog(null)} returnFocusRef={trigger} />}
      {viewed && <MovementDetail movement={viewed} account={byId.get(viewed.bank_account_id)} canSensitive={canSensitive} canReverse={canReverse && reversibleMovement(viewed, reversed)}
        onReverse={() => void cancelMovement(viewed)} onClose={() => setViewing(null)} returnFocusRef={trigger} />}
      </>}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}
