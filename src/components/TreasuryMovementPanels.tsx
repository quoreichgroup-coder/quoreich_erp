import { useMemo, useState, type RefObject } from "react";
import { Link } from "react-router-dom";
import { Loader2, Plus } from "lucide-react";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { JournalEntryPreview } from "@/components/JournalEntryPreview";
import { TreasuryEntryLines } from "@/components/TreasuryEntryLines";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useMovementLines, useRecordTreasuryEntry } from "@/hooks/use-treasury-entries";
import { useTransferTreasury, useTreasuryAccounts, type TreasuryMovement } from "@/hooks/use-treasury-accounts";
import { defaultTransfer, KIND_LABEL, SOURCE_LABEL, type TreasuryAccount } from "@/lib/treasury-accounts";
import { entryPayload, entryReady, entryTotals, newLine, parseAmount, type Direction } from "@/lib/treasury-entry";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const today = () => new Date().toISOString().slice(0, 10);
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const select = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs";
const TOUCH = "max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base";
type PanelProps = { onClose: () => void; returnFocusRef?: RefObject<HTMLElement | null> };

/** Cours d'un compte en devise : vide, la base prend le cours du jour enregistré dans la société. */
function RateField({ id, currency, base, value, onChange }: { id: string; currency: string; base: string; value: string; onChange: (v: string) => void }) {
  return <div className="space-y-1.5"><Label className="text-xs" htmlFor={id}>{tr("treasury:fx.rate_of", { currency, base })}</Label>
    <Input id={id} inputMode="decimal" className="h-9 text-right text-xs tabular-nums" placeholder={tr("treasury:fx.rate_auto")} value={value} onChange={(e) => onChange(e.target.value)} /></div>;
}
const rateOf = (v: string) => (parseAmount(v) > 0 ? parseAmount(v) : null);

export function MovementPanel({ onClose, returnFocusRef }: PanelProps) {
  const { data: accounts = [] } = useTreasuryAccounts();
  const base = useBaseCurrency();
  const record = useRecordTreasuryEntry();
  const active = accounts.filter((a) => a.is_active);
  const [f, setF] = useState({ account: active.find((a) => a.is_default)?.id ?? active[0]?.id ?? "", direction: "out" as Direction, date: today(), description: "", reference: "", rate: "" });
  const [lines, setLines] = useState(() => [newLine()]);
  const account = active.find((a) => a.id === f.account);
  const currency = account?.currency ?? base;
  const ok = !!account && entryReady(lines) && entryTotals(lines, () => 0).total > 0 && !!f.description.trim() && !!f.date;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" className={TOUCH} returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:transactions.new_movement")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:transactions.movement_help")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="mv-account">{tr("treasury:common.treasury_account")}</Label>
            <select id="mv-account" className={select} value={f.account} onChange={(e) => setF({ ...f, account: e.target.value, rate: "" })}>
              {active.map((a) => <option key={a.id} value={a.id}>{a.name} ({KIND_LABEL[a.account_type]})</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="mv-direction">{tr("treasury:transactions.direction")}</Label>
            <select id="mv-direction" className={select} value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value as Direction })}>
              <option value="out">{tr("treasury:transactions.out")}</option><option value="in">{tr("treasury:transactions.in")}</option>
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="mv-date">{tr("treasury:common.date")}</Label>
            <Input id="mv-date" type="date" className="h-9 text-xs" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="mv-ref">{tr("treasury:common.reference")}</Label>
            <Input id="mv-ref" className="h-9 text-xs" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor="mv-label">{tr("treasury:common.description")}</Label>
            <Input id="mv-label" className="h-9 text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          {currency !== base && <RateField id="mv-rate" currency={currency} base={base} value={f.rate} onChange={(rate) => setF({ ...f, rate })} />}
        </div>
        <TreasuryEntryLines idPrefix="mv" lines={lines} onChange={setLines} date={f.date} currency={currency} />
        <p className="text-xs text-muted-foreground">{tr("treasury:entry.party_help")}</p>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!ok || record.isPending} onClick={() => record.mutate({ account: f.account, date: f.date, description: f.description.trim(), reference: f.reference.trim(),
            lines: entryPayload(lines, f.direction), rate: currency !== base ? rateOf(f.rate) : null }, { onSuccess: onClose })}>{tr("treasury:common.save")}</Button></DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

export function TransferPanel({ onClose, returnFocusRef }: PanelProps) {
  const { data: accounts = [] } = useTreasuryAccounts();
  const base = useBaseCurrency();
  const transfer = useTransferTreasury();
  const active = accounts.filter((a) => a.is_active);
  // Par défaut : banque principale → caisse principale (approvisionnement de caisse, cas le plus courant).
  const [f, setF] = useState(() => {
    const d = defaultTransfer(active);
    const toCash = active.find((x) => x.id === d.to)?.account_type === "cash";
    return { ...d, amount: "", received: "", rate: "", date: today(), description: toCash ? tr("treasury:transactions.default_cash") : tr("treasury:transactions.new_transfer"), reference: "" };
  });
  const [fees, setFees] = useState<ReturnType<typeof newLine>[]>([]);
  const a = active.find((x) => x.id === f.from), b = active.find((x) => x.id === f.to);
  const err = !a || !b ? tr("treasury:transactions.err_two") : a.id === b.id ? tr("treasury:transactions.err_same") : null;
  const exchange = !!a && !!b && a.currency !== b.currency;
  const foreign = [a, b].find((x) => x && x.currency !== base)?.currency;
  const amount = parseAmount(f.amount), received = parseAmount(f.received);
  const ok = !err && amount > 0 && (!exchange || received > 0) && (fees.length === 0 || entryReady(fees));
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" className={TOUCH} returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:transactions.new_transfer")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:transactions.transfer_help")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-from">{tr("treasury:transactions.debited")}</Label>
            <select id="tr-from" className={select} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}>
              {active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-to">{tr("treasury:transactions.credited")}</Label>
            <select id="tr-to" className={select} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>
              {active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-amount">{exchange ? tr("treasury:fx.sent", { currency: a!.currency }) : tr("treasury:common.amount")}</Label>
            <Input id="tr-amount" inputMode="decimal" className="h-9 text-right text-xs tabular-nums" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          {exchange && <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-received">{tr("treasury:fx.received", { currency: b!.currency })}</Label>
            <Input id="tr-received" inputMode="decimal" className="h-9 text-right text-xs tabular-nums" value={f.received} onChange={(e) => setF({ ...f, received: e.target.value })} /></div>}
          {!err && foreign && <RateField id="tr-rate" currency={foreign} base={base} value={f.rate} onChange={(rate) => setF({ ...f, rate })} />}
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-date">{tr("treasury:common.date")}</Label>
            <Input id="tr-date" type="date" className="h-9 text-xs" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-ref">{tr("treasury:common.reference")}</Label>
            <Input id="tr-ref" className="h-9 text-xs" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="tr-label">{tr("treasury:common.description")}</Label>
            <Input id="tr-label" className="h-9 text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        </div>
        {exchange && <p className="text-xs text-muted-foreground">{tr("treasury:fx.transfer_help", { base })}</p>}
        {fees.length === 0
          ? <Button type="button" size="sm" variant="outline" className="gap-1 self-start text-xs max-md:min-h-11" onClick={() => setFees([newLine()])}><Plus className="h-3.5 w-3.5" />{tr("treasury:entry.add_fees")}</Button>
          : <section aria-label={tr("treasury:entry.fees")} className="space-y-3 border-t border-border pt-3">
              <div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold">{tr("treasury:entry.fees_on", { account: a?.name ?? "" })}</h3>
                <Button type="button" size="sm" variant="ghost" className="text-xs max-md:min-h-11" onClick={() => setFees([])}>{tr("treasury:entry.no_fees")}</Button></div>
              <TreasuryEntryLines idPrefix="fee" lines={fees} onChange={setFees} date={f.date} currency={a?.currency ?? base} amountLabel={tr("treasury:entry.fee_amount")} /></section>}
        {err && <p className="text-xs text-destructive" role="alert">{err}</p>}
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!ok || transfer.isPending} onClick={() => transfer.mutate({ from: f.from, to: f.to, date: f.date, amount, description: f.description, reference: f.reference,
            received: exchange ? received : null, rate: foreign ? rateOf(f.rate) : null, fees: entryPayload(fees, "out") }, { onSuccess: onClose })}>{tr("treasury:transactions.save_transfer")}</Button></DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

/** Mouvement consulté : en-tête, contreparties, écriture ; un règlement s'annule dans son module. */
export function MovementDetail({ movement: m, account, canReverse, canSensitive, onReverse, onClose, returnFocusRef }: PanelProps & {
  movement: TreasuryMovement; account: TreasuryAccount | undefined; canReverse: boolean; canSensitive: boolean; onReverse: () => void;
}) {
  const base = useBaseCurrency();
  const { data: lines = [], isLoading } = useMovementLines(m.id);
  const currency = account?.currency ?? base;
  const title = tr("treasury:entry.detail_title", { piece: m.journal_entry?.piece_number ?? m.reference ?? formatDate(m.transaction_date) });
  const money = (n: number) => (canSensitive ? fmt(n) : "•••••");
  const header = useMemo<[string, string][]>(() => [
    [tr("treasury:common.treasury_account"), account?.name ?? "—"], [tr("treasury:common.date"), formatDate(m.transaction_date)],
    [tr("treasury:transactions.origin"), SOURCE_LABEL[m.source] ?? m.source], [tr("treasury:common.reference"), m.reference ?? "—"],
    [tr("treasury:common.description"), m.description ?? "—"], [tr("treasury:transactions.reconciled"), m.is_reconciled ? tr("treasury:common.yes") : tr("treasury:common.no")],
    ...(m.base_amount != null ? [[tr("treasury:fx.rate"), fmt(Number(m.exchange_rate))], [tr("treasury:fx.value_in", { base }), money(Number(m.base_amount))]] as [string, string][] : []),
    ...(m.reversal_reason ? [[tr("treasury:entry.reversal"), m.reversal_reason]] as [string, string][] : []),
  ], [m, account, base, canSensitive]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="document" readOnly returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <DocumentDetail title={title} fileName={documentFileName(title)} print={{ amountInWords: false, currency }}
          header={header}
          columns={[{ label: tr("treasury:transactions.counter") }, { label: tr("treasury:common.description") }, { label: tr("treasury:entry.tax") }, { label: tr("treasury:common.amount"), align: "right" }]}
          rows={lines.map((l) => [l.gl_account ? `${l.gl_account.code} ${l.gl_account.name}` : "—", l.description ?? "", l.tax_code ? `${l.tax_code.code} (${fmt(Number(l.tax_code.rate))} %)` : "", money(Number(l.amount))])}
          footer={[[tr("treasury:entry.total_label", { currency }), money(Number(m.amount)), true]]} />}
        <JournalEntryPreview entryId={m.journal_entry_id} />
        {m.source === "payment" && <Link className="text-sm text-primary underline-offset-2 hover:underline" to={Number(m.amount) > 0 ? "/receivables/transactions?tab=receipts" : "/payables/transactions?tab=payments"}>{tr("treasury:entry.see_settlements")}</Link>}
        {canReverse && <DialogFooter><Button size="sm" variant="outline" className="text-destructive" onClick={onReverse}>{tr("treasury:entry.reverse")}</Button></DialogFooter>}
      </SidePanelContent>
    </Dialog>
  );
}
