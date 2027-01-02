import { TreasuryAccountSelect } from "@/components/TreasuryAccountSelect";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { ARListState } from "@/components/ARListState";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { advanceToSettle } from "@/lib/settlement";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import type { BankPrefill } from "@/lib/treasury-entry";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { useCustomers, type ARInvoice } from "@/hooks/use-ar-data";
import { useAdvanceOrderOptions, useApplyCredit, useCustomerCredits, useRecordAdvance, useRefundCredit, type CustomerCredit } from "@/hooks/use-ar-credits";

/*
 * Acomptes et crédits clients (V49). L'acompte est encaissé en banque et logé au compte 4191
 * (avances reçues) ; il s'impute plus tard sur une facture du même client ou se rembourse. Le
 * surplus d'un avoir (facture déjà réglée) suit la même logique.
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const L = (key: string, values?: Record<string, unknown>) => tr(`receivables:credits.${key}`, values);
const today = () => localIsoDate();
const num = (s: string) => Number(String(s).replace(",", ".").replace(/\s/g, "")) || 0;
/** Montant d'un crédit en devise, à son cours ; vide pour un crédit dans la devise de la société. */
const inCurrency = (c: CustomerCredit, value: number) => (c.currency && c.exchange_rate ? `${fmt(value / c.exchange_rate)} ${c.currency}` : "");
const METHODS = lazyValue(() => ["bank_transfer", "cash", "check", "mobile_money"].map((m) => [m, tr(`receivables:common.method_${m}`)] as const));
const select = "h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs";

export function AdvanceDialog({ open, onClose, prefill, returnFocusRef }: { open: boolean; onClose: () => void; prefill?: BankPrefill; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  useTranslation("receivables");
  const base = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  const { data: customers = [] } = useCustomers();
  const record = useRecordAdvance();
  const [f, setF] = useState({ customerId: "", date: today(), method: "bank_transfer", reference: "", amount: "", salesOrderId: "", bankAccountId: "", currency: "", rate: "" });
  // Ligne de relevé à l'origine de l'acompte (trésorerie) : date, montant, compte et référence repris.
  useEffect(() => {
    if (open && prefill) setF({ customerId: "", date: prefill.date, method: prefill.method, reference: prefill.reference, amount: String(prefill.amount), salesOrderId: "", bankAccountId: prefill.account, currency: prefill.currency, rate: "" });
  }, [open, prefill]);
  const customerCurrency = customers.find((c) => c.id === f.customerId)?.currency ?? null;
  const foreign = Boolean(f.currency) && f.currency !== base;
  const currency = foreign ? f.currency : base;
  const { data: ordersOf = [] } = useAdvanceOrderOptions(open ? f.customerId : "");
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent returnFocusRef={returnFocusRef} size="form" className="max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base">
        <DialogHeader>
          <DialogTitle className="text-sm">{L("advance_title")}</DialogTitle>
          <DialogDescription className="text-xs">
            {L("advance_hint")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="col-span-1 space-y-1.5 sm:col-span-2">
            <Label className="text-xs" htmlFor="advance-customer">{L("client_required")}</Label>
            <select id="advance-customer" className={select} value={f.customerId}
              onChange={(e) => {
                const c = customers.find((x) => x.id === e.target.value)?.currency ?? "";
                setF({ ...f, customerId: e.target.value, salesOrderId: "", currency: prefill ? f.currency : c !== base ? c : "", rate: "" });
              }}>
              <option value="">{L("choose")}</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="advance-currency">{L("currency")}</Label>
            <select id="advance-currency" className={select} value={currency} onChange={(e) => setF({ ...f, currency: e.target.value === base ? "" : e.target.value, rate: "" })}>
              {currencyChoices(base, rates, customerCurrency).map((c) => <option key={c} value={c}>{c === base ? L("company_currency", { currency: c }) : c}</option>)}
            </select>
          </div>
          {foreign && (
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="advance-rate">{L("rate", { currency, base })}</Label>
              <Input id="advance-rate" inputMode="decimal" className="h-8 text-xs" placeholder={L("rate_ph")} value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="advance-amount">{L("amount_required", { currency })}</Label>
            <Input id="advance-amount" inputMode="decimal" className="h-8 text-xs" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="advance-date">{tr("receivables:transactions.col_date")}</Label>
            <Input id="advance-date" type="date" className="h-8 text-xs" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="advance-method">{L("method")}</Label>
            <select id="advance-method" className={select} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <TreasuryAccountSelect id="advance-treasury" method={f.method} value={f.bankAccountId} onChange={(v) => setF((p) => ({ ...p, bankAccountId: v }))} />
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="advance-reference">{tr("receivables:transactions.col_reference")}</Label>
            <Input id="advance-reference" className="h-8 text-xs" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
          </div>
          {f.customerId && (
            <div className="col-span-1 space-y-1.5 sm:col-span-2">
              <Label className="text-xs" htmlFor="advance-order">{L("order")}</Label>
              <select id="advance-order" className={select} value={f.salesOrderId} onChange={(e) => setF({ ...f, salesOrderId: e.target.value })}>
                <option value="">{L("no_order")}</option>
                {ordersOf.map((o) => <option key={o.id} value={o.id}>{o.so_number}</option>)}
              </select>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{L("cancel")}</Button>
          <Button size="sm" disabled={!f.customerId || num(f.amount) <= 0 || record.isPending}
            onClick={() => record.mutate({ ...f, amount: num(f.amount), currency: foreign ? f.currency : null, rate: num(f.rate) || null }, { onSuccess: () => { setF({ ...f, amount: "", reference: "", rate: "" }); onClose(); } })}>
            {record.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : L("save_advance")}
          </Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

/** Dans le panneau d'une facture : crédits disponibles DU client, à imputer. */
export function InvoiceCredits({ inv, canApply }: { inv: ARInvoice & { currency?: string | null; exchange_rate?: number | null }; canApply: boolean }) {
  useTranslation("receivables");
  const { data: credits = [] } = useCustomerCredits(inv.customer_id);
  const apply = useApplyCredit();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const reste = inv.total - inv.amount_paid;
  if (credits.length === 0 || reste <= 0 || ["draft", "cancelled"].includes(inv.status)) return null;
  return (
    <section aria-label={L("invoice_region")} className="space-y-2 rounded border border-border p-3">
      <h3 className="text-xs font-semibold text-foreground">{L("invoice_title")}</h3>
      {credits.map((c) => {
        // Crédit et facture de la même devise : ce qu'il faut du crédit, à son cours, pour solder la facture (V818).
        const def = Math.min(c.available, advanceToSettle(reste, inv, c));
        return (
          <div key={c.id} className="flex min-w-0 flex-wrap items-center gap-2 text-xs" data-testid="invoice-credit-row">
            <span className="min-w-0 basis-full break-words sm:basis-auto sm:flex-1">{c.number} · {c.label} · {L("available_amount", { amount: fmt(c.available) })}{c.currency ? ` (${inCurrency(c, c.available)})` : ""}</span>
            {canApply && (
              <>
                <Input aria-label={L("apply_amount", { number: c.number })} inputMode="decimal" className="h-11 w-28 text-base text-right sm:h-7 sm:text-xs"
                  value={amounts[c.id] ?? String(def)} onChange={(e) => setAmounts({ ...amounts, [c.id]: e.target.value })} />
                <Button size="sm" variant="outline" className="text-xs" disabled={apply.isPending}
                  onClick={() => apply.mutate({ invoiceId: inv.id, kind: c.kind, sourceId: c.id, amount: num(amounts[c.id] ?? String(def)), date: today() })}>
                  {L("apply")}
                </Button>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Liste des crédits clients disponibles de la société, avec remboursement. */
export function CustomerCreditsList({ canRefund }: { canRefund: boolean }) {
  useTranslation(["receivables", "maintenance"]);
  const { data: credits = [], isLoading, error } = useCustomerCredits();
  const [target, setTarget] = useState<CustomerCredit | null>(null);
  const refundTrigger = useRef<HTMLElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement | null>(null);
  return (
    <section aria-label={L("list")} className="min-w-0 space-y-2">
      <h3 ref={listHeading} tabIndex={-1} className="text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">{L("list_title")}</h3>
      <LedgerList<CustomerCredit> id="ar-credits" label={L("list")} rows={error ? [] : credits} rowKey={(c) => c.id} rowTestId="customer-credit-row"
        empty={<ARListState loading={isLoading} error={error}>{L("none")}</ARListState>}
        total={(rows) => <TotalBar testId="ar-credits-total" label={tr("receivables:common.total")} values={[[tr("receivables:transactions.col_amount"), fmt(rows.reduce((t, c) => t + c.total, 0))], [L("available"), fmt(rows.reduce((t, c) => t + c.available, 0))]]} />}
        columns={[
          text("number", L("document"), (c) => c.number, { kind: "primary", cellClassName: "font-mono md:whitespace-nowrap" }),
          day("date", tr("receivables:transactions.col_date"), (c) => c.date),
          text("client", tr("receivables:transactions.col_client"), (c) => c.customer_name, { wide: true }),
          text("nature", L("nature"), (c) => c.label, { wide: true }),
          amount("total", tr("receivables:transactions.col_amount"), (c) => c.total),
          { ...amount<CustomerCredit>("available", L("available"), (c) => c.available), cell: (c) => <>{fmt(c.available)}{c.currency ? ` (${inCurrency(c, c.available)})` : ""}</> },
          ...(canRefund ? [{ key: "actions", label: L("actions"), kind: "actions" as const, pin: "end" as const, cellClassName: "text-right",
            cell: (c: CustomerCredit) => <Button size="sm" variant="outline" className="text-xs" onClick={(event) => { refundTrigger.current = event.currentTarget; setTarget(c); }}>{L("refund")}</Button> }] : []),
        ]} />
      <RefundDialog credit={target} onClose={() => setTarget(null)} returnFocusRef={refundTrigger} fallbackFocusRef={listHeading} />
    </section>
  );
}

function RefundDialog({ credit, onClose, returnFocusRef, fallbackFocusRef }: { credit: CustomerCredit | null; onClose: () => void; returnFocusRef?: RefObject<HTMLElement | null>; fallbackFocusRef?: RefObject<HTMLElement | null> }) {
  const currency = useBaseCurrency();
  const refund = useRefundCredit();
  const [f, setF] = useState({ amount: "", date: today(), method: "bank_transfer", reference: "", bankAccountId: "", rate: "" });
  if (!credit) return null;
  const value = f.amount === "" ? credit.available : num(f.amount);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-md max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base">
        <DialogHeader>
          <DialogTitle className="text-sm">{L("refund_title", { number: credit.number })}</DialogTitle>
          <DialogDescription className="text-xs">{L(credit.kind === "advance" ? "refund_hint_advance" : "refund_hint_credit", { name: credit.customer_name, amount: fmt(credit.available), currency })}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="refund-amount">{tr("receivables:transactions.col_amount")}</Label>
            <Input id="refund-amount" inputMode="decimal" className="h-8 text-xs" placeholder={String(credit.available)} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="refund-date">{tr("receivables:transactions.col_date")}</Label>
            <Input id="refund-date" type="date" className="h-8 text-xs" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="refund-method">{L("method")}</Label>
            <select id="refund-method" className={select} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <TreasuryAccountSelect id="refund-treasury" method={f.method} value={f.bankAccountId} onChange={(v) => setF((p) => ({ ...p, bankAccountId: v }))} />
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="refund-reference">{tr("receivables:transactions.col_reference")}</Label>
            <Input id="refund-reference" className="h-8 text-xs" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
          {credit.currency && <div className="space-y-1.5"><Label className="text-xs" htmlFor="refund-rate">{L("rate", { currency: credit.currency, base: currency })}</Label>
            <Input id="refund-rate" inputMode="decimal" className="h-8 text-xs" placeholder={L("rate_ph")} value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></div>}
          {credit.currency && <p className="text-xs text-muted-foreground sm:col-span-2">{L("refund_fx_hint", { amount: inCurrency(credit, value) })}</p>}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{L("back")}</Button>
          <Button size="sm" disabled={value <= 0 || refund.isPending}
            onClick={() => refund.mutate({ kind: credit.kind, sourceId: credit.id, amount: value, date: f.date, method: f.method, reference: f.reference, bankAccountId: f.bankAccountId, rate: credit.currency ? num(f.rate) || null : null }, { onSuccess: () => {
              // Un remboursement total retire sa ligne : revenir au titre stable.
              if (value >= credit.available && returnFocusRef && fallbackFocusRef?.current) returnFocusRef.current = fallbackFocusRef.current;
              onClose();
            } })}>
            {credit.currency ? L("refund_fx", { amount: inCurrency(credit, value) }) : L("refund_amount", { amount: fmt(value), currency })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
