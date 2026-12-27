import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SidePanelContent } from "@/components/ui/side-panel";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Loader2 } from "lucide-react";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TreasuryAccountSelect } from "@/components/TreasuryAccountSelect";
import { useAPPaymentMethods } from "@/hooks/use-ap-data";
import { methodOptions } from "@/lib/ap-payment-planning";
import { useRecordSettlement } from "@/hooks/use-settlements";
import { autoAllocate, checkAllocations, itemCurrencies, openItems, withholdingEstimate, type OpenItemSource, type SettlementKind } from "@/lib/settlement";
import type { BankPrefill } from "@/lib/treasury-entry";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const L = (key: string, values?: Record<string, unknown>) => tr(`receivables:settlement.${key}`, values);
const select = "h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs";
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Règlement par tiers — en-tête (tiers, date, mode, référence, montant), lignes (SES pièces
 * ouvertes, montant imputé), pied (total imputé, reste à imputer). Le tiers vient d'abord : la
 * liste des factures en dépend, et la base refuse toute facture d'un autre tiers (V36).
 */
export function SettlementDialog({ kind, open, onClose, parties, invoices, initialPartyId, initialInvoiceId, prefill, returnFocusRef }: {
  kind: SettlementKind;
  open: boolean;
  onClose: () => void;
  parties: { id: string; name: string }[];
  invoices: OpenItemSource[];
  initialPartyId?: string;
  initialInvoiceId?: string;
  /** Ligne de relevé à l'origine du règlement (trésorerie) : date, montant, compte et référence repris. */
  prefill?: BankPrefill;
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  // Ouvert aussi depuis les écrans fournisseurs : le composant charge ses propres textes, sans suspendre la page.
  useTranslation("receivables", { useSuspense: false });
  const base = useBaseCurrency();
  const record = useRecordSettlement(kind);
  const [partyId, setPartyId] = useState("");
  const [date, setDate] = useState(today());
  // Fournisseurs : modes actifs des paramètres AP (le mode par défaut en tête) ; clients : les modes de la base.
  const apMethods = useAPPaymentMethods(kind === "ap" && open);
  const options = useMemo(() => methodOptions(kind === "ap" ? apMethods.data : undefined), [kind, apMethods.data]);
  const [methodValue, setMethodValue] = useState("");
  const chosen = options.find((o) => o.value === methodValue) ?? options.find((o) => o.method === prefill?.method) ?? options[0];
  const method = chosen?.method ?? "bank_transfer";
  const [reference, setReference] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [amount, setAmount] = useState("");
  const [entered, setEntered] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const [currency, setCurrency] = useState<string | null>(null);
  const [rate, setRate] = useState("");
  const allItems = useMemo(() => openItems(kind, invoices, partyId), [kind, invoices, partyId]);
  const currencies = useMemo(() => itemCurrencies(allItems), [allItems]);
  // Un règlement porte une seule devise : la liste ne montre que les pièces de la devise choisie (V124).
  const items = useMemo(() => allItems.filter((i) => i.docCurrency === currency), [allItems, currency]);
  useEffect(() => { if (currencies.length && !currencies.includes(currency)) setCurrency(currencies[0]); }, [currencies, currency]);
  const unit = currency ?? base;

  // Ouverture : tiers (et facture) présélectionnés depuis la ligne ou le panneau d'une facture.
  useEffect(() => {
    if (!open) return;
    setPartyId(initialPartyId ?? "");
    setDate(prefill?.date ?? today()); setMethodValue(""); setReference(prefill?.reference ?? ""); setBankAccount(prefill?.account ?? ""); setError(null);
    const pre = initialPartyId && initialInvoiceId
      ? openItems(kind, invoices, initialPartyId).find((i) => i.id === initialInvoiceId) : undefined;
    setAmount(pre ? String(pre.outstanding) : "");
    setEntered(pre ? { [pre.id]: String(pre.outstanding) } : {});
    setCurrency(pre ? pre.docCurrency : null); setRate("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPartyId, initialInvoiceId]);

  const choosePartie = (id: string) => {
    setPartyId(id); setEntered({}); setAmount(""); setError(null);
    if (!prefill || !id) return;
    // Montant de la banque réparti sur les pièces du tiers, la plus ancienne d'abord ; modifiable.
    const of = openItems(kind, invoices, id), wanted = prefill.currency === base ? null : prefill.currency;
    const payable = of.filter((i) => i.docCurrency === wanted);
    setCurrency(payable.length ? wanted : itemCurrencies(of)[0] ?? null);
    setAmount(String(prefill.amount));
    setEntered(Object.fromEntries(Object.entries(autoAllocate(prefill.amount, payable)).map(([k, v]) => [k, String(v)])));
  };
  const chooseCurrency = (c: string | null) => { setCurrency(c); setEntered({}); setAmount(""); setError(null); };
  const rateN = rate === "" ? null : Number(rate.replace(",", "."));
  const numbers = Object.fromEntries(Object.entries(entered).map(([k, v]) => [k, v === "" ? 0 : Number(v.replace(",", "."))]));
  const amountN = amount === "" ? 0 : Number(amount.replace(",", "."));
  const allocated = Object.values(numbers).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
  const totalOpen = items.reduce((s, i) => s + i.outstanding, 0);
  const withheld = withholdingEstimate(items, numbers);

  const repartir = () => {
    const a = autoAllocate(amountN, items);
    setEntered(Object.fromEntries(Object.entries(a).map(([k, v]) => [k, String(v)])));
    setError(null);
  };

  const submit = () => {
    if (!partyId) { setError(L(`party_first_${kind}`)); return; }
    const check = checkAllocations(items, numbers, amountN);
    if (check.error) { setError(check.error); return; }
    if (currency && rateN != null && (!Number.isFinite(rateN) || rateN <= 0)) { setError(L("rate_invalid")); return; }
    record.mutate(
      { partyId, paymentDate: date, paymentMethod: method, reference, allocations: check.allocations, bankAccountId: bankAccount || null,
        exchangeRate: currency ? rateN : null },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent returnFocusRef={returnFocusRef} size="document">
        <DialogHeader>
          <DialogTitle className="text-sm">{L(`title_${kind}`)}</DialogTitle>
          <DialogDescription className="text-xs">
            {L(`hint_${kind}`)}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="col-span-1 space-y-1.5 sm:col-span-2">
            <Label className="text-xs" htmlFor="st-party">{L(`party_${kind}`)}</Label>
            <select id="st-party" className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
              value={partyId} onChange={(e) => choosePartie(e.target.value)}>
              <option value="">{L("choose")}</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="st-date">{tr("receivables:transactions.col_date")}</Label>
            <Input id="st-date" type="date" className="h-8 text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="st-method">{L("method")}</Label>
            <select id="st-method" className={select}
              value={chosen?.value ?? ""} onChange={(e) => setMethodValue(e.target.value)}>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <TreasuryAccountSelect id="st-treasury" method={method} value={bankAccount} onChange={setBankAccount} />
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="st-ref">{tr("receivables:transactions.col_reference")}</Label>
            <Input id="st-ref" className="h-8 text-xs" value={reference} onChange={(e) => setReference(e.target.value)}
              placeholder={L(`reference_ph_${kind}`)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="st-amount">{L("amount", { currency: unit })}</Label>
            <div className="flex gap-2">
              <Input id="st-amount" inputMode="decimal" className="h-8 min-w-0 flex-1 text-xs text-right tabular-nums" value={amount}
                onChange={(e) => setAmount(e.target.value)} disabled={!partyId} />
              <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 text-xs" onClick={repartir}
                disabled={!partyId || amountN <= 0}>{L("allocate")}</Button>
            </div>
          </div>
        </div>

        {partyId && (currencies.length > 1 || currency) && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="settlement-currency">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="st-currency">{L("currency")}</Label>
              <select id="st-currency" className={select}
                value={currency ?? ""} onChange={(e) => chooseCurrency(e.target.value || null)}>
                {currencies.map((c) => <option key={c ?? ""} value={c ?? ""}>{c ?? L("company_currency", { currency: base })}</option>)}
              </select>
            </div>
            {currency && (
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="st-rate">{L("rate", { currency, base })}</Label>
                <Input id="st-rate" inputMode="decimal" className="h-8 text-xs text-right tabular-nums" value={rate} onChange={(e) => setRate(e.target.value)}
                  placeholder={L("rate_ph")} />
              </div>
            )}
            {currency && <p className="col-span-1 text-[11px] text-muted-foreground sm:col-span-2">{L("currency_note", { currency })}</p>}
          </div>
        )}

        {partyId && (
          <div className="min-w-0 rounded-md border border-border">
            <Table aria-label={L("open_items")} className="text-xs" mobileColumns={[{ label: L("invoice"), kind: "primary" }, { label: L("due") }, { label: L("total") }, { label: L("outstanding") }, { label: L("allocated"), wide: true }]}>
              <TableHeader><TableRow>
                <TableHead className="h-9 px-2">{L("invoice")}</TableHead><TableHead className="h-9 px-2">{L("due")}</TableHead>
                <TableHead className="h-9 px-2 text-right">{L("total")}</TableHead><TableHead className="h-9 px-2 text-right">{L("outstanding")}</TableHead>
                <TableHead className="h-9 px-2 text-right">{L("allocated")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {items.length === 0 ? (
                  <TableRow><TableCell colSpan={5} className="p-4 text-center text-muted-foreground">{L(`none_${kind}`)}</TableCell></TableRow>
                ) : items.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="p-2 font-medium tabular-nums">{i.invoice_number}</TableCell>
                    <TableCell className="p-2 tabular-nums text-muted-foreground">{i.due_date ? formatDate(i.due_date) : "—"}</TableCell>
                    <TableCell className="p-2 text-right tabular-nums max-md:text-left">{fmt(i.docTotal)}</TableCell>
                    <TableCell className="p-2 text-right tabular-nums max-md:text-left">{fmt(i.outstanding)}</TableCell>
                    <TableCell className="p-2 text-right">
                      <Input aria-label={L("allocated_n", { number: i.invoice_number })} inputMode="decimal"
                        className="h-8 text-right text-xs tabular-nums md:ml-auto md:w-28" value={entered[i.id] ?? ""}
                        onChange={(e) => setEntered((x) => ({ ...x, [i.id]: e.target.value }))} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <dl className="space-y-1.5 border-t border-border bg-muted/20 p-3 text-xs font-medium [&>div]:flex [&>div]:items-baseline [&>div]:justify-between [&>div]:gap-3 [&_dd]:shrink-0 [&_dd]:tabular-nums">
              <div><dt>{L(`total_open_${kind}`)}</dt><dd>{fmt(totalOpen)}</dd></div>
              <div><dt>{L("total_allocated")}</dt><dd data-testid="settlement-allocated">{fmt(allocated)}</dd></div>
              <div><dt>{L("remaining")}</dt>
                <dd className={Math.abs(amountN - allocated) < 0.005 ? "text-success" : "text-destructive"} data-testid="settlement-remaining">{fmt(amountN - allocated)}</dd></div>
              {kind === "ap" && withheld > 0 && (
                <div data-testid="settlement-withholding"><dt className="font-normal text-muted-foreground">{L("withholding")}</dt><dd>{fmt(withheld)}</dd></div>
              )}
            </dl>
          </div>
        )}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>{L("cancel")}</Button>
          <Button size="sm" className="text-xs" onClick={submit} disabled={record.isPending || !partyId}>
            {record.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{L("save")}
          </Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}
