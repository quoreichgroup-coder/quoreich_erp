import { useRef, useState, type RefObject } from "react";
import { dateFr } from "@/lib/document-pdf";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { SidePanelContent } from "@/components/ui/side-panel";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { useAPGeneralSettings, useAPInvoices, type APInvoice } from "@/hooks/use-ap-data";
import { useProcurementSettings } from "@/hooks/use-procurement-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { lineAccountChoices } from "@/lib/ap-invoice-defaults";
import { round2 } from "@/lib/invoice-lines";
import { tr } from "@/i18n";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import {
  useAPCreditNotes, useCreateAPCreditNote, useCreateSupplierReturn, useCreditSupplierReturn, useSupplierReturns,
  useAPCreditNoteDistribution, type APCreditNote, type CreditNoteAccount, type SupplierReturn,
} from "@/hooks/use-supplier-returns";
import { creditNoteRoom, creditTax, returnableLines, returnValue, validateSupplierReturn, type PoLineRef } from "@/lib/supplier-return";

/*
 * Retours et avoirs fournisseurs (V52 ; SAP retour de livraison + avoir MIRO, Sage « retour
 * fournisseur » puis « avoir fournisseur »). Le retour part d'une réception validée ; l'avoir cite
 * une facture approuvée de la même commande. La base numérote, sort le stock, comptabilise et impute.
 */
const fmt = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().split("T")[0];
const num = (s: string | undefined) => Number(String(s ?? "").replace(",", ".")) || 0;

/** Factures approuvées d'une commande, susceptibles d'être créditées. */
function useCreditableInvoices(poId: string | undefined): APInvoice[] {
  const { data: invoices = [] } = useAPInvoices();
  return invoices.filter((i: any) => i.po_id === poId && i.approval_status === "approved");
}

function InvoicePicker({ id, invoices, value, onChange, allowNone }: {
  id: string; invoices: APInvoice[]; value: string; onChange: (v: string) => void; allowNone: boolean;
}) {
  const base = useBaseCurrency();
  return (
    <select id={id} className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:h-8 sm:text-xs" value={value} onChange={(e) => onChange(e.target.value)}>
      {allowNone && <option value="">Aucune — avoir à recevoir plus tard</option>}
      {!allowNone && <option value="">Choisir la facture…</option>}
      {invoices.map((i) => <option key={i.id} value={i.id}>{i.invoice_number} — {fmt(i.total)} {base}</option>)}
    </select>
  );
}

export function SupplierReturnDialog({ gr, poLines, open, onClose, returnFocusRef }: {
  gr: { id: string; gr_number: string; po_id: string; receipt_date: string; lines?: any[] | null; po?: any };
  poLines: PoLineRef[]; open: boolean; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null>;
}) {
  const base = useBaseCurrency();
  const { data: returns = [] } = useSupplierReturns();
  const invoices = useCreditableInvoices(gr.po_id);
  const create = useCreateSupplierReturn();
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(today());
  const [replacement, setReplacement] = useState(false);
  const [invoiceId, setInvoiceId] = useState("");
  const [reference, setReference] = useState("");
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const done = returns.filter((r) => r.gr_id === gr.id).flatMap((r) => r.lines);
  const lines = returnableLines(gr.lines ?? [], poLines, done);
  const entries = lines.map((l) => ({ ...l, quantity: num(qtys[l.id]) }));
  const value = returnValue(entries);
  const invoice = invoices.find((i) => i.id === invoiceId);
  const error = validateSupplierReturn(entries, reason);

  const submit = () => create.mutate({
    grId: gr.id, reason: reason.trim(), date, replacement, invoiceId: invoiceId || null, supplierReference: reference.trim(),
    lines: entries.filter((e) => e.quantity > 0).map((e) => ({ gr_line_id: e.id, quantity: e.quantity })),
  }, { onSuccess: () => { setReason(""); setQtys({}); setInvoiceId(""); setReference(""); onClose(); } });

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">Retour fournisseur sur la réception {gr.gr_number}</DialogTitle>
          <DialogDescription className="text-xs">
            Les quantités retournées sortent du stock au coût de la commande. Avec une facture choisie, l'avoir fournisseur
            est comptabilisé aussitôt et réduit le reste à payer ; sinon il s'établira à réception de l'avoir du fournisseur.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="col-span-1 space-y-1.5 sm:col-span-2">
              <Label className="text-xs" htmlFor="return-reason">Motif (obligatoire)</Label>
              <Input id="return-reason" className="h-11 text-base sm:h-8 sm:text-xs" value={reason} onChange={(e) => setReason(e.target.value)}
                placeholder="Articles défectueux, erreur de référence, excédent livré…" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="return-date">Date du retour</Label>
              <Input id="return-date" type="date" className="h-11 text-base sm:h-8 sm:text-xs" min={gr.receipt_date} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div role="region" aria-label="Lignes à retourner" tabIndex={0} className="relative overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring">
          <Table scrollContainer={false} aria-label="Quantités à retourner au fournisseur" className="w-full min-w-[40rem] text-xs">
            <thead><tr className="text-muted-foreground border-b border-border">
              <th className="text-left py-1">Article</th><th className="text-right">Reçu</th><th className="text-right">Déjà retourné</th>
              <th className="text-right">Retournable</th><th className="text-right">Coût unitaire</th><th className="text-right w-28">À retourner</th>
            </tr></thead>
            <tbody>
              {lines.length === 0 ? (
                <tr><td colSpan={6} className="py-4 text-center text-muted-foreground">Aucune ligne reçue.</td></tr>
              ) : lines.map((l, i) => (
                <tr key={l.id} className="border-b border-border/50">
                  <td className="py-1">{l.description}</td>
                  <td className="text-right tabular-nums">{fmt(l.quantity_received)}</td>
                  <td className="text-right tabular-nums">{fmt(l.returned)}</td>
                  <td className="text-right tabular-nums">{fmt(l.returnable)}</td>
                  <td className="text-right tabular-nums">{fmt(l.unit_cost)}</td>
                  <td className="text-right">
                    <Input aria-label={`Quantité à retourner ligne ${i + 1}`} className="h-11 text-base text-right sm:h-8 sm:text-xs" inputMode="decimal"
                      disabled={l.returnable <= 0} value={qtys[l.id] ?? ""} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="font-medium"><td colSpan={5} className="text-right py-1">Valeur du retour (HT)</td>
              <td className="text-right tabular-nums" data-testid="return-value">{fmt(value)} {base}</td></tr></tfoot>
          </Table>
          </div>
          <label className="flex min-h-11 items-start gap-3 rounded-md border border-border bg-card px-3 py-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={replacement} onChange={(e) => setReplacement(e.target.checked)} />
            Remplacement attendu : les quantités retournées redeviennent à recevoir sur la commande
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="return-invoice">Facture fournisseur à créditer</Label>
              <InvoicePicker id="return-invoice" invoices={invoices} value={invoiceId} onChange={setInvoiceId} allowNone />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="return-reference">N° de l'avoir du fournisseur</Label>
              <Input id="return-reference" className="h-11 text-base sm:h-8 sm:text-xs" disabled={!invoiceId} value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
          </div>
          {invoice && (
            <p className="text-xs text-muted-foreground">
              Avoir : {fmt(value)} HT + {fmt(creditTax(value, invoice))} TVA (taux de la facture {invoice.invoice_number}).
            </p>
          )}
          {error && (reason || value > 0) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Annuler</Button>
          <Button size="sm" onClick={submit} disabled={!!error || create.isPending}>
            {create.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}Enregistrer le retour
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreditReturnDialog({ ret, onClose, returnFocusRef, completedFocusRef }: { ret: SupplierReturn | null; onClose: () => void; returnFocusRef?: RefObject<HTMLElement | null>; completedFocusRef?: RefObject<HTMLButtonElement | null> }) {
  const invoices = useCreditableInvoices(ret?.po_id);
  const base = useBaseCurrency();
  const credit = useCreditSupplierReturn();
  const [invoiceId, setInvoiceId] = useState("");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(today());
  if (!ret) return null;
  const invoice = invoices.find((i) => i.id === invoiceId);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">Avoir du retour {ret.return_number}</DialogTitle>
          <DialogDescription className="text-xs">Valeur retournée : {fmt(ret.total_value)} {base} HT, TVA au taux de la facture choisie.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="credit-return-invoice">Facture de la commande {ret.po_number}</Label>
            <InvoicePicker id="credit-return-invoice" invoices={invoices} value={invoiceId} onChange={setInvoiceId} allowNone={false} />
            {invoices.length === 0 && <p className="text-xs text-muted-foreground">Aucune facture approuvée sur cette commande.</p>}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="credit-return-reference">N° de l'avoir du fournisseur</Label>
              <Input id="credit-return-reference" className="h-11 text-base sm:h-8 sm:text-xs" value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="credit-return-date">Date de l'avoir</Label>
              <Input id="credit-return-date" type="date" className="h-11 text-base sm:h-8 sm:text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          {invoice && <p className="text-xs text-muted-foreground">TTC : {fmt(ret.total_value + creditTax(ret.total_value, invoice))} {base}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Annuler</Button>
          <Button size="sm" disabled={!invoice || credit.isPending}
            onClick={() => {
              if (!invoice) return;
              credit.mutate({ returnId: ret.id, invoiceId: invoice.id, supplierReference: reference.trim(), date }, { onSuccess: () => {
              // Le bouton d'avoir disparaît au succès ; la référence du retour reste.
              if (returnFocusRef && completedFocusRef?.current?.isConnected) returnFocusRef.current = completedFocusRef.current;
              onClose();
              } });
            }}>
            Comptabiliser l'avoir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SupplierReturnView({ ret, onClose, returnFocusRef }: { ret: SupplierReturn | null; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  const base = useBaseCurrency();
  const { data: printSettings } = useProcurementSettings();
  if (!ret) return null;
  const title = `Retour fournisseur ${ret.return_number}`;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-3xl">
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <DocumentDetail
          title={title} fileName={documentFileName(title)} attachments={{ docType: "supplier_return", docId: ret.id }}
          print={{ amountInWords: false, bankDetails: false, notes: printNotes(printSettings, "return"), signatures: printSignatures(printSettings, "return") }}
          header={[["Fournisseur", ret.supplier_name], ["Réception", ret.gr_number], ["Commande", ret.po_number], ["Date du retour", dateFr(ret.return_date)],
            ["Motif", ret.reason], ["Remplacement attendu", ret.replacement_expected ? "Oui" : "Non"],
            ["Avoir fournisseur", ret.credit_note_number ?? "À recevoir"]]}
          columns={[{ label: "Article" }, { label: "Quantité", align: "right" }, { label: "Coût unitaire", align: "right" }, { label: "Valeur", align: "right" }]}
          rows={ret.lines.map((l) => [l.description ?? "Ligne", fmt(l.quantity), fmt(l.unit_cost), fmt(Math.round(l.quantity * l.unit_cost * 100) / 100)])}
          footer={[["Valeur du retour (HT)", `${fmt(ret.total_value)} ${base}`, true]]}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Onglet « Retours » des achats. */
export function SupplierReturnsList() {
  const { data: returns = [], isLoading } = useSupplierReturns();
  const { data: access } = useMyAccess();
  const canCredit = (access?.permissions ?? []).includes("ap.credit_note");
  const [view, setView] = useState<SupplierReturn | null>(null);
  const [credit, setCredit] = useState<SupplierReturn | null>(null);
  const viewTrigger = useRef<HTMLButtonElement | null>(null);
  const creditTrigger = useRef<HTMLElement | null>(null);
  const creditedReturnTrigger = useRef<HTMLButtonElement | null>(null);
  const columns: MobileTableColumn[] = [
    { label: "N° retour", kind: "primary" }, { label: "Date" }, { label: "Réception" }, { label: "Commande" },
    { label: "Fournisseur", wide: true }, { label: "Motif", wide: true }, { label: "Valeur HT", wide: true }, { label: "Avoir", wide: true },
  ];
  return (
    <section aria-label="Retours fournisseurs" className="space-y-2">
      {returns.length === 0 ? (
        <p className="text-xs text-muted-foreground p-4">{isLoading ? "Chargement…" : "Aucun retour fournisseur. Un retour part d'une réception validée (bouton « Retour »)."}</p>
      ) : (
        <Table className="text-xs" mobileColumns={columns} aria-label="Retours fournisseurs">
          <TableHeader><TableRow>
            <TableHead>N° retour</TableHead><TableHead>Date</TableHead><TableHead>Réception</TableHead>
            <TableHead>Commande</TableHead><TableHead>Fournisseur</TableHead><TableHead>Motif</TableHead>
            <TableHead className="text-right">Valeur HT</TableHead><TableHead>Avoir</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {returns.map((r) => (
              <TableRow key={r.id} data-testid="supplier-return-row" className="cursor-pointer" onClick={event => { viewTrigger.current = event.currentTarget.querySelector<HTMLButtonElement>("button"); setView(r); }}>
                <TableCell className="px-3 py-2 font-mono"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left font-mono md:min-h-0 md:whitespace-nowrap" onClick={event => { event.stopPropagation(); viewTrigger.current = event.currentTarget; setView(r); }}><span className="min-w-0 break-words">{r.return_number}</span></Button></TableCell>
                <TableCell className="px-3 py-2 md:whitespace-nowrap">{dateFr(r.return_date)}</TableCell>
                <TableCell className="px-3 py-2 font-mono md:whitespace-nowrap">{r.gr_number}</TableCell>
                <TableCell className="px-3 py-2 font-mono md:whitespace-nowrap">{r.po_number}</TableCell>
                <TableCell className="px-3 py-2"><span className="block md:max-w-64 md:truncate" title={r.supplier_name}>{r.supplier_name}</span></TableCell>
                <TableCell className="px-3 py-2"><span className="block md:max-w-64 md:truncate" title={`${r.reason}${r.replacement_expected ? " · remplacement attendu" : ""}`}>{r.reason}{r.replacement_expected ? " · remplacement attendu" : ""}</span></TableCell>
                <TableCell className="px-3 py-2 text-right tabular-nums md:whitespace-nowrap">{fmt(r.total_value)}</TableCell>
                <TableCell className="px-3 py-2 max-md:border-t max-md:pt-3" onClick={(e) => e.stopPropagation()}>
                  {r.credit_note_number ? <span className="font-mono">{r.credit_note_number}</span>
                    : canCredit && r.total_value > 0 ? <Button size="sm" variant="outline" className="min-h-11 text-sm md:min-h-0 md:text-xs" onClick={event => {
                      creditTrigger.current = event.currentTarget;
                      creditedReturnTrigger.current = event.currentTarget.closest("tr")?.querySelector<HTMLButtonElement>("button") ?? null;
                      setCredit(r);
                    }}>Établir l'avoir</Button>
                    : <span className="text-muted-foreground">À recevoir</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <SupplierReturnView ret={view} onClose={() => setView(null)} returnFocusRef={viewTrigger} />
      {credit && <CreditReturnDialog ret={credit} onClose={() => setCredit(null)} returnFocusRef={creditTrigger} completedFocusRef={creditedReturnTrigger} />}
    </section>
  );
}

type SplitRow = Omit<CreditNoteAccount, "amount"> & { amount: string };
/** Comptes crédités par l'avoir : ceux de la facture, au prorata, modifiables ligne par ligne (V510, D2). */
function CreditSplit({ rows, onChange, modified, onReset }: { rows: SplitRow[]; onChange: (rows: SplitRow[]) => void; modified: boolean; onReset: () => void }) {
  const { data: accounts = [] } = useGLAccounts();
  const choices = lineAccountChoices(accounts);
  const set = (i: number, patch: Partial<SplitRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const L = (key: string, values?: Record<string, unknown>) => tr(`payables:credit_split.${key}`, values);
  return (
    <fieldset className="min-w-0 space-y-2 rounded-md border border-border p-3" data-testid="ap-credit-split">
      <legend className="px-1 text-xs font-medium">{L("title")}</legend>
      <p className="text-[11px] text-muted-foreground">{L("help")}</p>
      {rows.map((r, i) => (
        <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)_7rem_auto] items-center gap-2">
          <div className="min-w-0">
            <select aria-label={L("account_line", { line: i + 1 })} value={r.account_id} onChange={(e) => set(i, { account_id: e.target.value })}
              className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-1.5 text-xs">
              {!r.account_id && <option value="" />}
              {choices.map((g) => <optgroup key={g.label} label={g.label}>{g.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</optgroup>)}
              {r.account_id && !choices.some((g) => g.accounts.some((a) => a.id === r.account_id)) && <option value={r.account_id}>{r.account_code ? `${r.account_code} ${r.account_name ?? ""}` : L("current")}</option>}
            </select>
            {r.section_label && <p className="truncate text-[11px] text-muted-foreground">{L("sections")} : {r.section_label}</p>}
          </div>
          <Input aria-label={L("amount_line", { line: i + 1 })} className="h-8 text-right text-xs" inputMode="decimal" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} />
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 max-sm:min-h-11" aria-label={L("remove", { line: i + 1 })} disabled={rows.length < 2} onClick={() => onChange(rows.filter((_, j) => j !== i))}>×</Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs max-sm:min-h-11" onClick={() => onChange([...rows, { account_id: "", sections: "", amount: "" }])}>{L("add")}</Button>
        {modified && <Button type="button" variant="link" size="sm" className="h-7 px-0 text-xs max-sm:min-h-11" onClick={onReset}>{L("reset")}</Button>}
      </div>
    </fieldset>
  );
}

/** Avoir fournisseur saisi sur une facture approuvée (remise, erreur de prix, retour hors réception…). */
export function APCreditNoteDialog({ inv, open, onClose, returnFocusRef }: { inv: APInvoice; open: boolean; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  const { data: notes = [] } = useAPCreditNotes(open ? inv.id : undefined);
  const base = useBaseCurrency();
  const create = useCreateAPCreditNote();
  const room = creditNoteRoom(inv, notes);
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(today());
  const [sub, setSub] = useState("");
  const [tax, setTax] = useState("");
  const [reference, setReference] = useState("");
  const s = num(sub), t = num(tax);
  const { data: proposed = [], error: splitError } = useAPCreditNoteDistribution(open ? inv.id : undefined, s > 0 && s <= room.subtotal ? s : 0);
  // Répartition modifiée : gardée telle quelle ; sinon celle de la facture suit le montant saisi.
  const [custom, setCustom] = useState<SplitRow[] | null>(null);
  const rows: SplitRow[] = custom ?? (s > 0 ? proposed.map((p) => ({ ...p, amount: String(p.amount) })) : []);
  const splitSum = round2(rows.reduce((sum, r) => sum + num(r.amount), 0));
  const firstDate = (inv as { posting_date?: string | null }).posting_date ?? inv.invoice_date;
  const reset = () => { setReason(""); setSub(""); setTax(""); setReference(""); setCustom(null); };
  const error = !reason.trim() ? "Le motif est obligatoire."
    : date < firstDate ? tr("payables:credit_split.date_before", { date: dateFr(firstDate) })
    : s < 0 || t < 0 || s + t <= 0 ? "Saisissez un montant HT et / ou une TVA."
    : s > room.subtotal ? `HT au plus ${fmt(room.subtotal)} (HT de la facture moins les avoirs reçus).`
    : t > room.tax ? `TVA au plus ${fmt(room.tax)}.`
    : custom && s > 0 && (splitSum !== round2(s) || rows.some((r) => !r.account_id || num(r.amount) <= 0))
      ? tr("payables:credit_split.gap", { sum: fmt(splitSum), total: fmt(s) }) : null;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" returnFocusRef={returnFocusRef} className="max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11">
        <DialogHeader>
          <DialogTitle className="text-sm">Avoir fournisseur sur la facture {inv.invoice_number}</DialogTitle>
          <DialogDescription className="text-xs">
            Écriture inverse au journal des achats (Fournisseurs / Achats / TVA récupérable), imputée sur le reste à payer.
            Pour des marchandises renvoyées, passer plutôt par le retour sur la réception (le stock suit).
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="ap-credit-reason">Motif (obligatoire)</Label>
            <Input id="ap-credit-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Remise, erreur de prix, ristourne…" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ap-credit-subtotal">Montant HT (reste {fmt(room.subtotal)})</Label>
              <Input id="ap-credit-subtotal" className="h-8 text-xs text-right" inputMode="decimal" value={sub}
                onChange={(e) => { setSub(e.target.value); setTax(String(creditTax(num(e.target.value), inv))); }} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ap-credit-tax">TVA (reste {fmt(room.tax)})</Label>
              <Input id="ap-credit-tax" className="h-8 text-xs text-right" inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ap-credit-reference">N° de l'avoir du fournisseur</Label>
              <Input id="ap-credit-reference" className="h-8 text-xs" value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ap-credit-date">Date de l'avoir</Label>
              <Input id="ap-credit-date" type="date" className="h-8 text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          {s > 0 && <CreditSplit rows={rows} onChange={setCustom} modified={!!custom} onReset={() => setCustom(null)} />}
          {splitError && <p className="text-xs text-destructive" role="alert">{(splitError as Error).message}</p>}
          <p className="text-xs font-medium">Total TTC : {fmt(s + t)} {base}</p>
          {error && (reason || sub) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Annuler</Button>
          <Button size="sm" disabled={!!error || create.isPending}
            onClick={() => create.mutate({ invoiceId: inv.id, reason: reason.trim(), date, subtotal: s, tax: t, supplierReference: reference.trim(),
              accounts: custom && s > 0 ? rows.map((r) => ({ ...r, amount: num(r.amount) })) : undefined }, { onSuccess: () => { reset(); onClose(); } })}>
            Comptabiliser l'avoir
          </Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

function APCreditNoteView({ note, onClose, returnFocusRef }: { note: APCreditNote | null; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  const base = useBaseCurrency();
  const { data: apSettings } = useAPGeneralSettings();
  if (!note) return null;
  const title = `Avoir fournisseur ${note.credit_note_number}`;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent readOnly returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <DocumentDetail
          title={title} fileName={documentFileName(title)} attachments={{ docType: "ap_credit_note", docId: note.id }}
          print={{ amountInWords: false, bankDetails: false, notes: printNotes(apSettings, "credit_note"), signatures: printSignatures(apSettings, "credit_note") }}
          header={[["Fournisseur", note.supplier_name], ["Facture d'origine", note.invoice_number || tr("payables:credits.no_invoice")], ["Date de l'avoir", dateFr(note.credit_date)],
            ["Réf. fournisseur", note.supplier_reference ?? "—"], ["Retour", note.return_number ?? "—"], ["Motif", note.reason]]}
          columns={[{ label: "Libellé" }, { label: "Montant", align: "right" }]}
          rows={note.lines?.length ? [...note.lines].sort((a, b) => a.line_no - b.line_no).map((l) => [`${l.account?.code ?? ""} ${l.description}`.trim(), fmt(Number(l.net_amount))]).concat([["TVA récupérable", fmt(note.tax_amount)]])
            : [["Achats (HT)", fmt(note.subtotal)], ["TVA récupérable", fmt(note.tax_amount)]]}
          footer={[["Total TTC", `${fmt(note.total)} ${base}`, true], ["Imputé sur factures", `${fmt(note.amount_allocated)} ${base}`],
            ...(note.amount_refunded > 0 ? [[tr("payables:credits.refunded"), `${fmt(note.amount_refunded)} ${base}`] as [string, string]] : []),
            ["Crédit fournisseur non imputé", `${fmt(note.total - note.amount_allocated - note.amount_refunded)} ${base}`]]}
        />
      </SidePanelContent>
    </Dialog>
  );
}

/** Avoirs fournisseurs (d'une facture, ou de la société) ; clic → vue imprimable. */
export function APCreditNotesList({ invoiceId, title = "Avoirs fournisseurs", onRefund }: { invoiceId?: string; title?: string; onRefund?: (n: APCreditNote, trigger: HTMLElement) => void }) {
  const { data: notes = [], isLoading } = useAPCreditNotes(invoiceId);
  const base = useBaseCurrency();
  const [view, setView] = useState<APCreditNote | null>(null);
  const viewTrigger = useRef<HTMLButtonElement | null>(null);
  const section = useRef<HTMLElement>(null);
  const { t } = useTranslation(["payables", "maintenance"]);
  if (invoiceId && (isLoading || notes.length === 0)) return null;
  const free = (n: APCreditNote) => Number(n.total) - Number(n.amount_allocated) - Number(n.amount_refunded);
  return (
    <section ref={section} aria-label={title} className="min-w-0 space-y-2">
      <h3 className="text-xs font-semibold text-foreground">{title}</h3>
      <LedgerList<APCreditNote> id={invoiceId ? "ap-credit-notes-invoice" : "ap-credit-notes"} rows={notes} rowKey={(n) => n.id} rowTestId="ap-credit-note-row" label={title}
        empty={isLoading ? "Chargement…" : "Aucun avoir fournisseur."}
        onRow={(n) => { viewTrigger.current = section.current?.querySelector<HTMLButtonElement>(`[data-credit-note="${n.id}"]`) ?? null; setView(n); }}
        columns={[
          { key: "number", label: "N° avoir", kind: "primary", cellClassName: "font-mono", text: (n) => n.credit_note_number,
            cell: (n) => <Button type="button" variant="link" data-credit-note={n.id} className="h-auto min-h-11 max-w-full whitespace-normal break-words p-0 text-left font-mono md:min-h-0"
              onClick={event => { event.stopPropagation(); viewTrigger.current = event.currentTarget; setView(n); }}>{n.credit_note_number}</Button> },
          day("date", "Date", (n) => n.credit_date),
          ...(invoiceId ? [] : [
            text<APCreditNote>("invoice", "Facture", (n) => n.invoice_number || "—", { cellClassName: "font-mono" }),
            text<APCreditNote>("supplier", "Fournisseur", (n) => n.supplier_name, { wide: true })]),
          text("reference", "Réf. fournisseur", (n) => n.supplier_reference),
          text("reason", "Motif", (n) => n.reason, { wide: true }),
          amount("total", "TTC", (n) => Number(n.total)),
          amount("free", "Non imputé", free),
          ...(onRefund ? [{ key: "actions", label: tr("payables:transactions.col_actions"), kind: "actions" as const, pin: "end" as const,
            cell: (n: APCreditNote) => free(n) > 0 && <Button size="sm" variant="outline" className="h-11 text-xs md:h-7" aria-label={tr("payables:credits.refund_label", { number: n.credit_note_number })}
              onClick={(e) => { e.stopPropagation(); onRefund(n, e.currentTarget); }}>{tr("payables:credits.refund")}</Button> }] : []),
        ]}
        total={(rows) => <TotalBar testId={invoiceId ? "ap-credit-notes-invoice-total" : "ap-credit-notes-total"} label={t("payables:transactions.col_total")}
          values={[["TTC", `${fmt(rows.reduce((s, n) => s + Number(n.total), 0))} ${base}`], ["Non imputé", `${fmt(rows.reduce((s, n) => s + free(n), 0))} ${base}`]]} />} />
      <APCreditNoteView note={view} onClose={() => setView(null)} returnFocusRef={viewTrigger} />
    </section>
  );
}
