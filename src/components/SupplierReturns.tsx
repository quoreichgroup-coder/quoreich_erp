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
import { PurchaseEntries } from "@/components/PurchaseEntries";
import { useAPGeneralSettings, useAPInvoices, type APInvoice } from "@/hooks/use-ap-data";
import { useProcurementSettings } from "@/hooks/use-procurement-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";
import { ListSearch, MissingDocument } from "@/components/ListSearch";
import { ExportMenu } from "@/components/ExportMenu";
import { rowButton, useAddress } from "@/hooks/use-address";
import { matchesText } from "@/lib/search-text";
import { exportTable } from "@/lib/table-export";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { lineAccountChoices } from "@/lib/ap-invoice-defaults";
import { round2 } from "@/lib/invoice-lines";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import {
  useAPCreditNotes, useCreateAPCreditNote, useCreateSupplierReturn, useCreditSupplierReturn, useSupplierReturns,
  useAPCreditNoteDistribution, type APCreditNote, type CreditNoteAccount, type SupplierReturn,
} from "@/hooks/use-supplier-returns";
import { RETURN_CAUSES } from "@/lib/purchase-contracts";
import { creditNoteRoom, creditTax, returnableLines, returnValue, validateSupplierReturn, type PoLineRef } from "@/lib/supplier-return";

/*
 * Retours et avoirs fournisseurs (V52 ; SAP retour de livraison + avoir MIRO, Sage « retour
 * fournisseur » puis « avoir fournisseur »). Le retour part d'une réception validée ; l'avoir cite
 * une facture approuvée de la même commande. La base numérote, sort le stock, comptabilise et impute.
 */
const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });
const today = () => localIsoDate();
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
      {allowNone && <option value="">{tr("payables:returns.invoice_none")}</option>}
      {!allowNone && <option value="">{tr("payables:returns.invoice_choose")}</option>}
      {invoices.map((i) => <option key={i.id} value={i.id}>{i.invoice_number} — {fmt(i.total)} {base}</option>)}
    </select>
  );
}

export function SupplierReturnDialog({ gr, poLines, open, onClose, returnFocusRef }: {
  gr: { id: string; gr_number: string; po_id: string; receipt_date: string; lines?: any[] | null; po?: any };
  poLines: PoLineRef[]; open: boolean; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null>;
}) {
  useTranslation("payables");
  const base = useBaseCurrency();
  const { data: returns = [] } = useSupplierReturns();
  const invoices = useCreditableInvoices(gr.po_id);
  const create = useCreateSupplierReturn();
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(today());
  const [cause, setCause] = useState("");
  const [replacement, setReplacement] = useState(false);
  const [invoiceId, setInvoiceId] = useState("");
  const [reference, setReference] = useState("");
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const done = returns.filter((r) => r.gr_id === gr.id).flatMap((r) => r.lines);
  const lines = returnableLines(gr.lines ?? [], poLines, done);
  const entries = lines.map((l) => ({ ...l, quantity: num(qtys[l.id]) }));
  const value = returnValue(entries);
  const invoice = invoices.find((i) => i.id === invoiceId);
  const error = validateSupplierReturn(entries, reason) ?? (cause ? null : tr("payables:returns.cause_required"));

  const submit = () => create.mutate({
    grId: gr.id, reason: reason.trim(), cause, date, replacement, invoiceId: invoiceId || null, supplierReference: reference.trim(),
    lines: entries.filter((e) => e.quantity > 0).map((e) => ({ gr_line_id: e.id, quantity: e.quantity })),
  }, { onSuccess: () => { setReason(""); setCause(""); setQtys({}); setInvoiceId(""); setReference(""); onClose(); } });

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="document" returnFocusRef={returnFocusRef}>
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("payables:returns.title_receipt", { number: gr.gr_number })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("payables:returns.intro")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="col-span-1 space-y-1.5 sm:col-span-2">
              <Label className="text-xs" htmlFor="return-reason">{tr("payables:returns.reason_field")}</Label>
              <Input id="return-reason" className="h-11 text-base sm:h-8 sm:text-xs" value={reason} onChange={(e) => setReason(e.target.value)}
                placeholder={tr("payables:returns.reason_ph")} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="return-date">{tr("payables:returns.return_date")}</Label>
              <Input id="return-date" type="date" className="h-11 text-base sm:h-8 sm:text-xs" min={gr.receipt_date} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label className="text-xs" htmlFor="return-cause">{tr("payables:returns.cause")}</Label>
              <select id="return-cause" aria-describedby="return-cause-help" className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:h-8 sm:text-xs" value={cause} onChange={(e) => setCause(e.target.value)}>
                <option value="">{tr("payables:returns.cause_choose")}</option>
                {RETURN_CAUSES.map((c) => <option key={c} value={c}>{tr(`payables:returns.cause_${c}`)}</option>)}
              </select>
              <p id="return-cause-help" className="text-xs text-muted-foreground">{tr("payables:returns.cause_help")}</p>
            </div>
          </div>
          <div role="region" aria-label={tr("payables:returns.lines_region")} tabIndex={0} className="relative overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring">
          <Table scrollContainer={false} aria-label={tr("payables:returns.lines_table")} className="w-full min-w-[40rem] text-xs">
            <thead><tr className="text-muted-foreground border-b border-border">
              <th className="text-left py-1">{tr("payables:returns.item")}</th><th className="text-right">{tr("payables:returns.received")}</th><th className="text-right">{tr("payables:returns.already")}</th>
              <th className="text-right">{tr("payables:returns.returnable")}</th><th className="text-right">{tr("payables:returns.unit_cost")}</th><th className="text-right w-28">{tr("payables:returns.to_return")}</th>
            </tr></thead>
            <tbody>
              {lines.length === 0 ? (
                <tr><td colSpan={6} className="py-4 text-center text-muted-foreground">{tr("payables:returns.no_line")}</td></tr>
              ) : lines.map((l, i) => (
                <tr key={l.id} className="border-b border-border/50">
                  <td className="py-1">{l.description}</td>
                  <td className="text-right tabular-nums">{fmt(l.quantity_received)}</td>
                  <td className="text-right tabular-nums">{fmt(l.returned)}</td>
                  <td className="text-right tabular-nums">{fmt(l.returnable)}</td>
                  <td className="text-right tabular-nums">{fmt(l.unit_cost)}</td>
                  <td className="text-right">
                    <Input aria-label={tr("payables:returns.quantity_line", { line: i + 1 })} className="h-11 text-base text-right sm:h-8 sm:text-xs" inputMode="decimal"
                      disabled={l.returnable <= 0} value={qtys[l.id] ?? ""} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="font-medium"><td colSpan={5} className="text-right py-1">{tr("payables:returns.value_net")}</td>
              <td className="text-right tabular-nums" data-testid="return-value">{fmt(value)} {base}</td></tr></tfoot>
          </Table>
          </div>
          <label className="flex min-h-11 items-start gap-3 rounded-md border border-border bg-card px-3 py-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={replacement} onChange={(e) => setReplacement(e.target.checked)} />{tr("payables:returns.replacement_field")}</label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="return-invoice">{tr("payables:returns.invoice_field")}</Label>
              <InvoicePicker id="return-invoice" invoices={invoices} value={invoiceId} onChange={setInvoiceId} allowNone />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="return-reference">{tr("payables:returns.supplier_credit_no")}</Label>
              <Input id="return-reference" className="h-11 text-base sm:h-8 sm:text-xs" disabled={!invoiceId} value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
          </div>
          {invoice && (
            <p className="text-xs text-muted-foreground">{tr("payables:returns.credit_preview", { net: fmt(value), tax: fmt(creditTax(value, invoice)), invoice: invoice.invoice_number })}</p>
          )}
          {error && (reason || value > 0) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("payables:returns.cancel")}</Button>
          <Button size="sm" onClick={submit} disabled={!!error || create.isPending}>
            {create.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}{tr("payables:returns.save")}
          </Button>
        </DialogFooter>
      </SidePanelContent>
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
          <DialogTitle className="text-sm">{tr("payables:returns.credit_title", { number: ret.return_number })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("payables:returns.credit_hint", { value: fmt(ret.total_value), currency: base })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="credit-return-invoice">{tr("payables:returns.order_invoice", { number: ret.po_number })}</Label>
            <InvoicePicker id="credit-return-invoice" invoices={invoices} value={invoiceId} onChange={setInvoiceId} allowNone={false} />
            {invoices.length === 0 && <p className="text-xs text-muted-foreground">{tr("payables:returns.no_approved")}</p>}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="credit-return-reference">{tr("payables:returns.supplier_credit_no")}</Label>
              <Input id="credit-return-reference" className="h-11 text-base sm:h-8 sm:text-xs" value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="credit-return-date">{tr("payables:returns.credit_date")}</Label>
              <Input id="credit-return-date" type="date" className="h-11 text-base sm:h-8 sm:text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          {invoice && <p className="text-xs text-muted-foreground">{invoice.currency ? tr("payables:returns.credit_rate_hint", { currency: invoice.currency })
            : tr("payables:returns.total_line", { total: fmt(ret.total_value + creditTax(ret.total_value, invoice)), currency: base })}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("payables:returns.cancel")}</Button>
          <Button size="sm" disabled={!invoice || credit.isPending}
            onClick={() => {
              if (!invoice) return;
              credit.mutate({ returnId: ret.id, invoiceId: invoice.id, supplierReference: reference.trim(), date }, { onSuccess: () => {
              // Le bouton d'avoir disparaît au succès ; la référence du retour reste.
              if (returnFocusRef && completedFocusRef?.current?.isConnected) returnFocusRef.current = completedFocusRef.current;
              onClose();
              } });
            }}>
            {tr("payables:returns.post_credit")}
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
  const title = tr("payables:returns.title", { number: ret.return_number });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="document" readOnly returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <DocumentDetail
          title={title} fileName={documentFileName(title)} attachments={{ docType: "supplier_return", docId: ret.id }}
          print={{ amountInWords: false, bankDetails: false, notes: printNotes(printSettings, "return"), signatures: printSignatures(printSettings, "return") }}
          header={[[tr("payables:returns.supplier"), ret.supplier_name], [tr("payables:returns.receipt"), ret.gr_number], [tr("payables:returns.order"), ret.po_number], [tr("payables:returns.return_date"), dateFr(ret.return_date)],
            [tr("payables:returns.reason"), ret.reason], [tr("payables:returns.replacement"), ret.replacement_expected ? tr("payables:returns.yes") : tr("payables:returns.no")],
            [tr("payables:returns.credit"), ret.credit_note_number ?? tr("payables:returns.awaited")]]}
          columns={[{ label: tr("payables:returns.item") }, { label: tr("payables:returns.quantity"), align: "right" }, { label: tr("payables:returns.unit_cost"), align: "right" }, { label: tr("payables:returns.value"), align: "right" }]}
          rows={ret.lines.map((l) => [l.description ?? tr("payables:returns.line"), fmt(l.quantity), fmt(l.unit_cost), fmt(Math.round(l.quantity * l.unit_cost * 100) / 100)])}
          footer={[[tr("payables:returns.value_net"), `${fmt(ret.total_value)} ${base}`, true]]}
        />
        <PurchaseEntries kind="return" id={ret.id} />
      </SidePanelContent>
    </Dialog>
  );
}

/** Onglet « Retours » des achats. */
export function SupplierReturnsList() {
  useTranslation(["payables", "procurement", "maintenance"]);
  const base = useBaseCurrency();
  const { data: returns = [], isPending: isLoading, isFetching } = useSupplierReturns();
  const { data: access } = useMyAccess();
  const canCredit = (access?.permissions ?? []).includes("ap.credit_note");
  const [address, setAddress] = useAddress();
  const [search, setSearch] = useState("");
  const [credit, setCredit] = useState<SupplierReturn | null>(null);
  const viewTrigger = useRef<HTMLButtonElement | null>(null);
  const creditTrigger = useRef<HTMLElement | null>(null);
  const creditedReturnTrigger = useRef<HTMLButtonElement | null>(null);
  const view = returns.find((r) => r.id === address.get("return")) ?? null;
  const open = (r: SupplierReturn, trigger: HTMLButtonElement | null = null) => { viewTrigger.current = trigger ?? rowButton(r.return_number); setAddress({ return: r.id }); };
  const reasonOf = (r: SupplierReturn) => `${r.reason}${r.replacement_expected ? ` · ${tr("payables:returns.replacement_note")}` : ""}`;
  const shown = returns.filter((r) => matchesText(search, [r.return_number, r.gr_number, r.po_number, r.supplier_name, r.credit_note_number]));
  return (
    <section aria-label={tr("payables:returns.list")}>
      <MissingDocument requested={address.get("return")} found={!!view} reading={isLoading || isFetching} />
      <ListSearch value={search} onChange={setSearch} label={tr("procurement:lists.search_return")} />
      <LedgerList<SupplierReturn> id="supplier-returns" rows={shown} scope={search} rowKey={(r) => r.id} rowTestId="supplier-return-row" label={tr("payables:returns.list")} onRow={(r) => open(r)}
        empty={isLoading ? tr("payables:returns.loading") : returns.length ? tr("procurement:lists.no_match") : tr("payables:returns.none")}
        columns={[
          { key: "number", label: tr("payables:returns.number"), kind: "primary", text: (r) => r.return_number,
            cell: (r) => <Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal break-words p-0 text-left font-mono md:min-h-0 md:whitespace-nowrap"
              onClick={(event) => { event.stopPropagation(); open(r, event.currentTarget); }}>{r.return_number}</Button> },
          day("date", tr("payables:returns.date"), (r) => r.return_date),
          text("receipt", tr("payables:returns.receipt"), (r) => r.gr_number, { cellClassName: "font-mono break-words" }),
          text("order", tr("payables:returns.order"), (r) => r.po_number, { cellClassName: "font-mono break-words" }),
          text("supplier", tr("payables:returns.supplier"), (r) => r.supplier_name, { wide: true, cellClassName: "break-words" }),
          text("reason", tr("payables:returns.reason"), reasonOf, { wide: true, cellClassName: "break-words" }),
          { ...amount<SupplierReturn>("value", tr("payables:returns.value_ht"), (r) => r.total_value), wide: true },
          { key: "credit", label: tr("payables:returns.credit_short"), wide: true, text: (r) => r.credit_note_number ?? tr("payables:returns.awaited"), cell: (r) => <div onClick={(event) => event.stopPropagation()}>
            {r.credit_note_number ? <span className="font-mono">{r.credit_note_number}</span>
              : canCredit && r.total_value > 0 ? <Button size="sm" variant="outline" className="min-h-11 text-sm md:min-h-0 md:text-xs" onClick={(event) => {
                creditTrigger.current = event.currentTarget;
                creditedReturnTrigger.current = event.currentTarget.closest("tr")?.querySelector<HTMLButtonElement>("button") ?? null;
                setCredit(r);
              }}>{tr("payables:returns.make_credit")}</Button>
              : <span className="text-muted-foreground">{tr("payables:returns.awaited")}</span>}</div> },
        ]}
        tools={(all) => <ExportMenu size="sm" variant="outline" className="text-xs" data-testid="btn-export-csv" onPick={(f) => exportTable(f, all.map((r) => ({ numero: r.return_number, date: r.return_date, reception: r.gr_number,
          commande: r.po_number, fournisseur: r.supplier_name, motif: reasonOf(r), valeur_ht: r.total_value, avoir: r.credit_note_number ?? tr("payables:returns.awaited") })),
          [{ key: "numero", header: tr("payables:returns.number") }, { key: "date", header: tr("payables:returns.date") }, { key: "reception", header: tr("payables:returns.receipt") }, { key: "commande", header: tr("payables:returns.order") },
            { key: "fournisseur", header: tr("payables:returns.supplier") }, { key: "motif", header: tr("payables:returns.reason") }, { key: "valeur_ht", header: tr("payables:returns.value_ht") }, { key: "avoir", header: tr("payables:returns.credit_short") }],
          "retours-fournisseurs")}>{tr("procurement:shared.export")}</ExportMenu>}
        total={(all) => <TotalBar testId="supplier-returns-total" label={tr("procurement:shared.total")} values={[[tr("payables:returns.value_ht"), `${fmt(all.reduce((sum, r) => sum + r.total_value, 0))} ${base}`]]} />} />
      <SupplierReturnView ret={view} onClose={() => setAddress({ return: null })} returnFocusRef={viewTrigger} />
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
  const error = !reason.trim() ? tr("payables:returns.reason_required")
    : date < firstDate ? tr("payables:credit_split.date_before", { date: dateFr(firstDate) })
    : s < 0 || t < 0 || s + t <= 0 ? tr("payables:returns.amount_required")
    : s > room.subtotal ? tr("payables:returns.net_max", { max: fmt(room.subtotal) })
    : t > room.tax ? tr("payables:returns.tax_max", { max: fmt(room.tax) })
    : custom && s > 0 && (splitSum !== round2(s) || rows.some((r) => !r.account_id || num(r.amount) <= 0))
      ? tr("payables:credit_split.gap", { sum: fmt(splitSum), total: fmt(s) }) : null;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" returnFocusRef={returnFocusRef} className="max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11">
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("payables:returns.credit_on_invoice", { number: inv.invoice_number })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("payables:returns.credit_intro")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="ap-credit-reason">{tr("payables:returns.reason_field")}</Label>
            <Input id="ap-credit-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("payables:returns.credit_reason_ph")} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ap-credit-subtotal">{tr("payables:returns.net_field", { left: fmt(room.subtotal) })}</Label>
              <Input id="ap-credit-subtotal" className="h-8 text-xs text-right" inputMode="decimal" value={sub}
                onChange={(e) => { setSub(e.target.value); setTax(String(creditTax(num(e.target.value), inv))); }} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ap-credit-tax">{tr("payables:returns.tax_field", { left: fmt(room.tax) })}</Label>
              <Input id="ap-credit-tax" className="h-8 text-xs text-right" inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ap-credit-reference">{tr("payables:returns.supplier_credit_no")}</Label>
              <Input id="ap-credit-reference" className="h-8 text-xs" value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ap-credit-date">{tr("payables:returns.credit_date")}</Label>
              <Input id="ap-credit-date" type="date" className="h-8 text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          {s > 0 && <CreditSplit rows={rows} onChange={setCustom} modified={!!custom} onReset={() => setCustom(null)} />}
          {splitError && <p className="text-xs text-destructive" role="alert">{(splitError as Error).message}</p>}
          <p className="text-xs font-medium">{tr("payables:returns.total_line", { total: fmt(s + t), currency: base })}</p>
          {error && (reason || sub) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("payables:returns.cancel")}</Button>
          <Button size="sm" disabled={!!error || create.isPending}
            onClick={() => create.mutate({ invoiceId: inv.id, reason: reason.trim(), date, subtotal: s, tax: t, supplierReference: reference.trim(),
              accounts: custom && s > 0 ? rows.map((r) => ({ ...r, amount: num(r.amount) })) : undefined }, { onSuccess: () => { reset(); onClose(); } })}>
            {tr("payables:returns.post_credit")}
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
  const title = tr("payables:returns.credit_view", { number: note.credit_note_number });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent readOnly returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <DocumentDetail
          title={title} fileName={documentFileName(title)} attachments={{ docType: "ap_credit_note", docId: note.id }}
          print={{ amountInWords: false, bankDetails: false, notes: printNotes(apSettings, "credit_note"), signatures: printSignatures(apSettings, "credit_note") }}
          header={[[tr("payables:returns.supplier"), note.supplier_name], [tr("payables:returns.origin_invoice"), note.invoice_number || tr("payables:credits.no_invoice")], [tr("payables:returns.credit_date"), dateFr(note.credit_date)],
            [tr("payables:returns.supplier_ref"), note.supplier_reference ?? "—"], [tr("payables:returns.return"), note.return_number ?? "—"], [tr("payables:returns.reason"), note.reason]]}
          columns={[{ label: tr("payables:returns.label") }, { label: tr("payables:returns.amount"), align: "right" }]}
          rows={note.lines?.length ? [...note.lines].sort((a, b) => a.line_no - b.line_no).map((l) => [`${l.account?.code ?? ""} ${l.description}`.trim(), fmt(Number(l.net_amount))]).concat([[tr("payables:returns.recoverable_vat"), fmt(note.tax_amount)]])
            : [[tr("payables:returns.purchases_net"), fmt(note.subtotal)], [tr("payables:returns.recoverable_vat"), fmt(note.tax_amount)]]}
          footer={[[tr("payables:returns.total"), `${fmt(note.total)} ${base}`, true], [tr("payables:returns.applied"), `${fmt(note.amount_allocated)} ${base}`],
            ...(note.amount_refunded > 0 ? [[tr("payables:credits.refunded"), `${fmt(note.amount_refunded)} ${base}`] as [string, string]] : []),
            [tr("payables:returns.unapplied"), `${fmt(note.total - note.amount_allocated - note.amount_refunded)} ${base}`]]}
        />
      </SidePanelContent>
    </Dialog>
  );
}

/** Avoirs fournisseurs (d'une facture, ou de la société) ; clic → vue imprimable. */
export function APCreditNotesList({ invoiceId, title: given, onRefund }: { invoiceId?: string; title?: string; onRefund?: (n: APCreditNote, trigger: HTMLElement) => void }) {
  const { data: notes = [], isLoading } = useAPCreditNotes(invoiceId);
  const base = useBaseCurrency();
  const [view, setView] = useState<APCreditNote | null>(null);
  const viewTrigger = useRef<HTMLButtonElement | null>(null);
  const section = useRef<HTMLElement>(null);
  const { t } = useTranslation(["payables", "procurement", "maintenance"]);
  const title = given ?? tr("payables:returns.credits");
  if (invoiceId && (isLoading || notes.length === 0)) return null;
  const free = (n: APCreditNote) => Number(n.total) - Number(n.amount_allocated) - Number(n.amount_refunded);
  return (
    <section ref={section} aria-label={title} className="min-w-0 space-y-2">
      <h3 className="text-xs font-semibold text-foreground">{title}</h3>
      <LedgerList<APCreditNote> id={invoiceId ? "ap-credit-notes-invoice" : "ap-credit-notes"} rows={notes} rowKey={(n) => n.id} rowTestId="ap-credit-note-row" label={title}
        empty={isLoading ? tr("payables:returns.loading") : tr("payables:returns.no_credit")}
        onRow={(n) => { viewTrigger.current = section.current?.querySelector<HTMLButtonElement>(`[data-credit-note="${n.id}"]`) ?? null; setView(n); }}
        columns={[
          { key: "number", label: tr("payables:returns.credit_number"), kind: "primary", cellClassName: "font-mono", text: (n) => n.credit_note_number,
            cell: (n) => <Button type="button" variant="link" data-credit-note={n.id} className="h-auto min-h-11 max-w-full whitespace-normal break-words p-0 text-left font-mono md:min-h-0 md:whitespace-nowrap"
              onClick={event => { event.stopPropagation(); viewTrigger.current = event.currentTarget; setView(n); }}>{n.credit_note_number}</Button> },
          day("date", tr("payables:returns.date"), (n) => n.credit_date),
          ...(invoiceId ? [] : [
            text<APCreditNote>("invoice", tr("payables:returns.invoice"), (n) => n.invoice_number || "—", { cellClassName: "font-mono" }),
            text<APCreditNote>("supplier", tr("payables:returns.supplier"), (n) => n.supplier_name, { wide: true })]),
          text("reference", tr("payables:returns.supplier_ref"), (n) => n.supplier_reference),
          text("reason", tr("payables:returns.reason"), (n) => n.reason, { wide: true }),
          amount("total", tr("payables:returns.gross"), (n) => Number(n.total)),
          amount("free", tr("payables:returns.free"), free),
          ...(onRefund ? [{ key: "actions", label: tr("payables:transactions.col_actions"), kind: "actions" as const, pin: "end" as const,
            cell: (n: APCreditNote) => free(n) > 0 && <Button size="sm" variant="outline" className="h-11 text-xs md:h-7" aria-label={tr("payables:credits.refund_label", { number: n.credit_note_number })}
              onClick={(e) => { e.stopPropagation(); onRefund(n, e.currentTarget); }}>{tr("payables:credits.refund")}</Button> }] : []),
        ]}
        total={(rows) => <TotalBar testId={invoiceId ? "ap-credit-notes-invoice-total" : "ap-credit-notes-total"} label={t("payables:transactions.col_total")}
          values={[[tr("payables:returns.gross"), `${fmt(rows.reduce((s, n) => s + Number(n.total), 0))} ${base}`], [tr("payables:returns.free"), `${fmt(rows.reduce((s, n) => s + free(n), 0))} ${base}`]]} />} />
      <APCreditNoteView note={view} onClose={() => setView(null)} returnFocusRef={viewTrigger} />
    </section>
  );
}
