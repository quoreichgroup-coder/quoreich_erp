import { useMemo, useState, type RefObject } from "react";
import { Loader2, Plus } from "lucide-react";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { ExportMenu } from "@/components/ExportMenu";
import { amount, day, LedgerList, text } from "@/components/ledger-grid";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { useCancelCashCount, useCashCounts, useRecordCashCount, type CashCount } from "@/hooks/use-treasury-entries";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTreasuryAccounts, useTreasuryMovements, useTreasurySettingsRow } from "@/hooks/use-treasury-accounts";
import { appPrompt } from "@/lib/app-dialogs";
import { exportTable } from "@/lib/table-export";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { balanceAt, cashTotal } from "@/lib/treasury-entry";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

/* Arrêtés de caisse (V519) : comptage par coupures, écart motivé et comptabilisé, procès-verbal imprimable. */
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const DEFAULT_DENOMINATIONS = [10000, 5000, 2000, 1000, 500, 250, 200, 100, 50, 25, 10, 5, 1];
const stateOf = (c: CashCount) => (c.cancelled_at ? tr("treasury:cash.state_cancelled") : Number(c.difference) === 0 ? tr("treasury:cash.state_exact") : tr("treasury:cash.state_gap"));

export function CashCounts() {
  const { data: counts = [], isPending, error } = useCashCounts();
  const { data: accounts = [] } = useTreasuryAccounts();
  const { data: access } = useMyAccess();
  const can = (code: string) => (access?.permissions ?? []).includes(code);
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const cash = accounts.filter((a) => a.is_active && a.account_type === "cash");
  const shown = counts.find((c) => c.id === viewing);
  // Seul le dernier arrêté valable de chaque caisse s'annule ; la liste arrive du plus récent au plus ancien.
  const last = (c: CashCount) => counts.find((x) => x.bank_account_id === c.bank_account_id && !x.cancelled_at)?.id === c.id;
  if (error) return <p role="alert" className="text-xs text-destructive">{(error as Error).message}</p>;
  return (
    <section aria-label={tr("treasury:cash.title")} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">{tr("treasury:cash.help")}</p>
        {can("treasury.cash_count") && <Button size="sm" className="gap-1 text-xs max-md:min-h-11" disabled={cash.length === 0} onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" />{tr("treasury:cash.new")}</Button>}</div>
      <div className="card-elevated min-w-0">
        <LedgerList<CashCount> id="treasury-cash-counts" rows={counts} rowKey={(c) => c.id} rowTestId="cash-count-row" testId="cash-counts" label={tr("treasury:cash.title")} onRow={(c) => setViewing(c.id)}
          empty={isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : cash.length === 0 ? tr("treasury:cash.no_cash") : tr("treasury:cash.none")}
          tools={(rows) => can("treasury.export") && rows.length > 0 && <div className="p-2"><ExportMenu size="sm" variant="outline" className="text-xs" onPick={(f) => exportTable(f, rows.map((c) => ({ numero: c.count_number, date: formatDate(c.count_date), caisse: c.bank_account?.name ?? "",
            theorique: Number(c.book_balance), compte: Number(c.counted), ecart: Number(c.difference), etat: stateOf(c), motif: c.reason ?? "" })), [{ key: "numero", header: tr("treasury:cash.number") }, { key: "date", header: tr("treasury:common.date") },
            { key: "caisse", header: tr("treasury:cash.cash") }, { key: "theorique", header: tr("treasury:cash.book") }, { key: "compte", header: tr("treasury:cash.counted") }, { key: "ecart", header: tr("treasury:cash.gap") },
            { key: "etat", header: tr("treasury:cash.state") }, { key: "motif", header: tr("treasury:cash.reason") }], "arretes-de-caisse", tr("treasury:cash.title"))}>{tr("treasury:common.export")}</ExportMenu></div>}
          columns={[
            text("number", tr("treasury:cash.number"), (c) => c.count_number, { kind: "primary", cellClassName: "font-mono md:whitespace-nowrap",
              cell: (c) => <Button type="button" variant="link" className="h-auto min-h-11 p-0 font-mono md:min-h-0" onClick={(e) => { e.stopPropagation(); setViewing(c.id); }}>{c.count_number}</Button> }),
            day("date", tr("treasury:common.date"), (c) => c.count_date),
            text("cash", tr("treasury:cash.cash"), (c) => c.bank_account?.name, { filter: "values" }),
            amount("book", tr("treasury:cash.book"), (c) => Number(c.book_balance)), amount("counted", tr("treasury:cash.counted"), (c) => Number(c.counted)), amount("gap", tr("treasury:cash.gap"), (c) => Number(c.difference)),
            { key: "state", label: tr("treasury:cash.state"), filter: "values", text: stateOf, cell: (c) => <StatusBadge status={c.cancelled_at ? "neutral" : Number(c.difference) === 0 ? "success" : "warning"} label={stateOf(c)} /> },
            text("reason", tr("treasury:cash.reason"), (c) => c.cancel_reason ?? c.reason, { wide: true }),
          ]} />
      </div>
      {creating && <CashCountPanel onClose={() => setCreating(false)} />}
      {shown && <CashCountView count={shown} canCancel={can("treasury.reverse_txn") && last(shown)} onClose={() => setViewing(null)} />}
    </section>
  );
}

function CashCountPanel({ onClose, returnFocusRef }: { onClose: () => void; returnFocusRef?: RefObject<HTMLElement | null> }) {
  const { data: accounts = [] } = useTreasuryAccounts();
  const { data: moves = [], isPending } = useTreasuryMovements();
  const { query: settings } = useTreasurySettingsRow();
  const record = useRecordCashCount();
  const cash = accounts.filter((a) => a.is_active && a.account_type === "cash");
  const [account, setAccount] = useState((cash.find((a) => a.is_default) ?? cash[0])?.id ?? "");
  const [date, setDate] = useState(today());
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const current = cash.find((a) => a.id === account);
  const values: number[] = settings.data?.cash_denominations?.length ? settings.data.cash_denominations.map(Number) : DEFAULT_DENOMINATIONS;
  const rows = values.map((value) => ({ value, quantity: Number(quantities[value] || 0) }));
  const counted = cashTotal(rows);
  const book = useMemo(() => (current ? balanceAt(current, moves, date) : 0), [current, moves, date]);
  const gap = Math.round((counted - book) * 100) / 100;
  const valid = !!current && !!date && rows.every((r) => Number.isInteger(r.quantity) && r.quantity >= 0) && (gap === 0 || !!reason.trim());
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" returnFocusRef={returnFocusRef} className="max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base">
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:cash.new")}</DialogTitle><DialogDescription className="text-xs">{tr("treasury:cash.panel_help")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="cc-account">{tr("treasury:cash.cash")}</Label>
            <select id="cc-account" className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value={account} onChange={(e) => setAccount(e.target.value)}>
              {cash.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="cc-date">{tr("treasury:common.date")}</Label>
            <Input id="cc-date" type="date" max={today()} className="h-9 text-xs" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>
        <fieldset className="rounded-md border border-border p-3"><legend className="px-1 text-xs font-semibold">{tr("treasury:cash.denominations")}</legend>
          <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {rows.map((r) => <div key={r.value} className="grid grid-cols-[minmax(4rem,1fr)_5rem_minmax(5rem,1fr)] items-center gap-2 text-xs">
              <Label className="text-right tabular-nums" htmlFor={`cc-${r.value}`}>{fmt(r.value)} ×</Label>
              <Input id={`cc-${r.value}`} aria-label={tr("treasury:cash.quantity_of", { value: fmt(r.value) })} inputMode="numeric" className="h-8 text-right text-xs tabular-nums" value={quantities[r.value] ?? ""}
                onChange={(e) => setQuantities({ ...quantities, [r.value]: e.target.value.replace(/\D/g, "") })} />
              <span className="text-right tabular-nums">{r.quantity ? fmt(r.value * r.quantity) : ""}</span></div>)}
          </div></fieldset>
        <dl className="space-y-1.5 rounded-md bg-muted/30 p-3 text-xs [&>div]:flex [&>div]:justify-between [&_dd]:tabular-nums" data-testid="cash-count-summary">
          <div><dt>{tr("treasury:cash.counted")}</dt><dd className="font-semibold">{fmt(counted)} {current?.currency}</dd></div>
          <div><dt>{tr("treasury:cash.book_at", { date: formatDate(date) })}</dt><dd>{isPending ? "…" : fmt(book)} {current?.currency}</dd></div>
          <div className={cn("font-semibold", gap === 0 ? "text-success" : "text-destructive")}><dt>{tr("treasury:cash.gap")}</dt><dd>{fmt(gap)} {current?.currency}</dd></div></dl>
        {gap !== 0 && <div className="space-y-1.5"><Label className="text-xs" htmlFor="cc-reason">{tr("treasury:cash.reason_required")}</Label>
          <Input id="cc-reason" className="h-9 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="text-xs text-muted-foreground">{gap < 0 ? tr("treasury:cash.shortage_help") : tr("treasury:cash.surplus_help")}</p></div>}
        <DialogFooter><Button size="sm" variant="outline" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!valid || isPending || record.isPending} onClick={() => record.mutate({ account, date, details: rows, reason: gap === 0 ? "" : reason.trim() }, { onSuccess: onClose })}>{tr("treasury:cash.submit")}</Button></DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

function CashCountView({ count: c, canCancel, onClose }: { count: CashCount; canCancel: boolean; onClose: () => void }) {
  const cancel = useCancelCashCount();
  const currency = c.bank_account?.currency ?? "";
  const title = tr("treasury:cash.report", { number: c.count_number });
  const ask = async () => {
    const reason = await appPrompt(tr("treasury:cash.cancel_reason"));
    if (reason?.trim()) cancel.mutate({ id: c.id, reason: reason.trim() });
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="document" readOnly>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <DocumentDetail title={title} fileName={documentFileName(title)} print={{ amountInWords: true, currency, draft: !!c.cancelled_at, signatures: [tr("treasury:cash.sign_cashier"), tr("treasury:cash.sign_controller")] }}
          header={[[tr("treasury:cash.cash"), c.bank_account?.name ?? "—"], [tr("treasury:common.date"), formatDate(c.count_date)], [tr("treasury:cash.by"), c.author?.full_name ?? "—"], [tr("treasury:cash.state"), stateOf(c)],
            ...(c.reason ? [[tr("treasury:cash.reason"), c.reason]] as [string, string][] : []), ...(c.cancel_reason ? [[tr("treasury:cash.cancel_reason_label"), c.cancel_reason]] as [string, string][] : [])]}
          columns={[{ label: tr("treasury:cash.denomination"), align: "right" }, { label: tr("treasury:cash.quantity"), align: "right" }, { label: tr("treasury:common.amount"), align: "right" }]}
          rows={c.details.filter((r) => Number(r.quantity) > 0).map((r) => [fmt(Number(r.value)), fmt(Number(r.quantity)), fmt(Number(r.value) * Number(r.quantity))])}
          footer={[[tr("treasury:cash.book"), fmt(Number(c.book_balance))], [tr("treasury:cash.gap"), fmt(Number(c.difference))], [tr("treasury:cash.counted"), fmt(Number(c.counted)), true]]} />
        {canCancel && <DialogFooter><Button size="sm" variant="outline" className="text-destructive" disabled={cancel.isPending} onClick={() => void ask()}>{tr("treasury:cash.cancel")}</Button></DialogFooter>}
      </SidePanelContent>
    </Dialog>
  );
}
