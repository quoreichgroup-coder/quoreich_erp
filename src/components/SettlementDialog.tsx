import { Table } from "@/components/ui/table";
import { useEffect, useMemo, useState } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TreasuryAccountSelect } from "@/components/TreasuryAccountSelect";
import { useAPPaymentMethods } from "@/hooks/use-ap-data";
import { methodOptions } from "@/lib/ap-payment-planning";
import { useRecordSettlement } from "@/hooks/use-settlements";
import { autoAllocate, checkAllocations, itemCurrencies, openItems, withholdingEstimate, type OpenItemSource, type SettlementKind } from "@/lib/settlement";

const fmt = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Règlement par tiers — en-tête (tiers, date, mode, référence, montant), lignes (SES pièces
 * ouvertes, montant imputé), pied (total imputé, reste à imputer). Le tiers vient d'abord : la
 * liste des factures en dépend, et la base refuse toute facture d'un autre tiers (V36).
 */
export function SettlementDialog({ kind, open, onClose, parties, invoices, initialPartyId, initialInvoiceId, returnFocusRef }: {
  kind: SettlementKind;
  open: boolean;
  onClose: () => void;
  parties: { id: string; name: string }[];
  invoices: OpenItemSource[];
  initialPartyId?: string;
  initialInvoiceId?: string;
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const base = useBaseCurrency();
  const record = useRecordSettlement(kind);
  const tiers = kind === "ar" ? "Client" : "Fournisseur";
  const [partyId, setPartyId] = useState("");
  const [date, setDate] = useState(today());
  // Fournisseurs : modes actifs des paramètres AP (le mode par défaut en tête) ; clients : les modes de la base.
  const apMethods = useAPPaymentMethods(kind === "ap" && open);
  const options = useMemo(() => methodOptions(kind === "ap" ? apMethods.data : undefined), [kind, apMethods.data]);
  const [methodValue, setMethodValue] = useState("");
  const chosen = options.find((o) => o.value === methodValue) ?? options[0];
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
    setDate(today()); setMethodValue(""); setReference(""); setError(null);
    const pre = initialPartyId && initialInvoiceId
      ? openItems(kind, invoices, initialPartyId).find((i) => i.id === initialInvoiceId) : undefined;
    setAmount(pre ? String(pre.outstanding) : "");
    setEntered(pre ? { [pre.id]: String(pre.outstanding) } : {});
    setCurrency(pre ? pre.docCurrency : null); setRate("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPartyId, initialInvoiceId]);

  const choosePartie = (id: string) => { setPartyId(id); setEntered({}); setAmount(""); setError(null); };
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
    if (!partyId) { setError(`Choisissez d'abord le ${tiers.toLowerCase()}.`); return; }
    const check = checkAllocations(items, numbers, amountN);
    if (check.error) { setError(check.error); return; }
    if (currency && rateN != null && (!Number.isFinite(rateN) || rateN <= 0)) { setError("Cours du paiement invalide."); return; }
    record.mutate(
      { partyId, paymentDate: date, paymentMethod: method, reference, allocations: check.allocations, bankAccountId: bankAccount || null,
        exchangeRate: currency ? rateN : null },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{kind === "ar" ? "Encaissement client" : "Règlement fournisseur"}</DialogTitle>
          <DialogDescription className="text-xs">
            Choisissez le {tiers.toLowerCase()} : seules ses factures {kind === "ap" ? "approuvées " : ""}non soldées sont proposées.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="col-span-1 space-y-1.5 sm:col-span-2">
            <Label className="text-xs" htmlFor="st-party">{tiers} *</Label>
            <select id="st-party" className="w-full h-9 px-3 rounded-md border border-input bg-background text-sm"
              value={partyId} onChange={(e) => choosePartie(e.target.value)}>
              <option value="">— Sélectionner —</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="st-date">Date</Label>
            <Input id="st-date" type="date" className="h-8 text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="st-method">Mode de règlement</Label>
            <select id="st-method" className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
              value={chosen?.value ?? ""} onChange={(e) => setMethodValue(e.target.value)}>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <TreasuryAccountSelect id="st-treasury" method={method} value={bankAccount} onChange={setBankAccount} />
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="st-ref">Référence</Label>
            <Input id="st-ref" className="h-8 text-xs" value={reference} onChange={(e) => setReference(e.target.value)}
              placeholder={kind === "ar" ? "ex : VIR-BQ-20261114" : "ex : VIR-OUT-20261114"} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="st-amount">Montant du règlement ({unit})</Label>
            <div className="flex flex-wrap gap-2">
              <Input id="st-amount" inputMode="decimal" className="h-8 text-xs text-right tabular-nums" value={amount}
                onChange={(e) => setAmount(e.target.value)} disabled={!partyId} />
              <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={repartir}
                disabled={!partyId || amountN <= 0}>Répartir</Button>
            </div>
          </div>
        </div>

        {partyId && (currencies.length > 1 || currency) && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="settlement-currency">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="st-currency">Devise du règlement</Label>
              <select id="st-currency" className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                value={currency ?? ""} onChange={(e) => chooseCurrency(e.target.value || null)}>
                {currencies.map((c) => <option key={c ?? ""} value={c ?? ""}>{c ?? `${base} (devise de la société)`}</option>)}
              </select>
            </div>
            {currency && (
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="st-rate">Cours du paiement (1 {currency} en {base})</Label>
                <Input id="st-rate" inputMode="decimal" className="h-8 text-xs text-right tabular-nums" value={rate} onChange={(e) => setRate(e.target.value)}
                  placeholder="vide = cours enregistré du jour" />
              </div>
            )}
            {currency && <p className="col-span-1 text-[11px] text-muted-foreground sm:col-span-2">Montants en {currency}. La dette est soldée au cours de chaque facture ; la différence avec le décaissement au cours du paiement est passée en perte ou gain de change.</p>}
          </div>
        )}

        {partyId && (
          <div className="border border-border rounded-md overflow-hidden">
            <Table aria-label="Settlement Dialog" className="w-full text-xs">
              <thead className="bg-muted/30 text-muted-foreground">
                <tr>
                  <th className="text-left p-2">Facture</th><th className="text-left p-2">Échéance</th>
                  <th className="text-right p-2">Total</th><th className="text-right p-2">Restant dû</th>
                  <th className="text-right p-2">Imputé</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">Aucune facture ouverte pour ce {tiers.toLowerCase()}.</td></tr>
                ) : items.map((i) => (
                  <tr key={i.id} className="border-t border-border">
                    <td className="p-2 font-medium tabular-nums">{i.invoice_number}</td>
                    <td className="p-2 tabular-nums text-muted-foreground">{i.due_date}</td>
                    <td className="p-2 text-right tabular-nums">{fmt(i.docTotal)}</td>
                    <td className="p-2 text-right tabular-nums">{fmt(i.outstanding)}</td>
                    <td className="p-2 text-right">
                      <Input aria-label={`Montant imputé ${i.invoice_number}`} inputMode="decimal"
                        className="h-7 w-28 ml-auto text-right text-xs tabular-nums" value={entered[i.id] ?? ""}
                        onChange={(e) => setEntered((x) => ({ ...x, [i.id]: e.target.value }))} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-muted/20 font-medium">
                <tr className="border-t border-border">
                  <td className="p-2" colSpan={3}>Total ouvert du {tiers.toLowerCase()}</td>
                  <td className="p-2 text-right tabular-nums">{fmt(totalOpen)}</td>
                  <td className="p-2 text-right tabular-nums" data-testid="settlement-allocated">{fmt(allocated)}</td>
                </tr>
                <tr>
                  <td className="p-2" colSpan={4}>Reste à imputer</td>
                  <td className={`p-2 text-right tabular-nums ${Math.abs(amountN - allocated) < 0.005 ? "text-success" : "text-destructive"}`}
                    data-testid="settlement-remaining">{fmt(amountN - allocated)}</td>
                </tr>
                {kind === "ap" && withheld > 0 && (
                  <tr data-testid="settlement-withholding">
                    <td className="p-2 font-normal text-muted-foreground" colSpan={4}>Dont retenue à la source (estimée, déduite du décaissement)</td>
                    <td className="p-2 text-right tabular-nums">{fmt(withheld)}</td>
                  </tr>
                )}
              </tfoot>
            </Table>
          </div>
        )}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>Annuler</Button>
          <Button size="sm" className="text-xs" onClick={submit} disabled={record.isPending || !partyId}>
            {record.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}Enregistrer le règlement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
