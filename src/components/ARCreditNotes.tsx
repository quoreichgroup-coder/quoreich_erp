import { useRef, useState, type RefObject } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SidePanelContent } from "@/components/ui/side-panel";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { ARListState } from "@/components/ARListState";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { money, pct, qty, taxSummaryOf, withCode } from "@/lib/ar-invoice-print";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useARGeneralSettings } from "@/hooks/use-ar-data";
import {
  useARCreditNotes, useARInvoiceLines, useCreateARCreditNote, type ARCreditNote, type ARInvoice,
} from "@/hooks/use-ar-data";

/*
 * Avoirs clients (V45) : seule façon de corriger une facture émise. L'avoir cite la facture, porte un
 * motif, crédite tout ou partie de ses lignes (jamais plus que le facturé non encore crédité) ; la
 * base le numérote, passe l'écriture miroir au journal des ventes et l'impute sur le reste dû.
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const L = (key: string, values?: Record<string, unknown>) => tr(`receivables:credit.${key}`, values);
const NUMBER = "px-2 py-1.5 text-right tabular-nums max-md:text-left";
const today = () => new Date().toISOString().split("T")[0];

export function CreditNoteDialog({ inv, open, onClose, returnFocusRef }: { inv: ARInvoice; open: boolean; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  useTranslation("receivables");
  const currency = useBaseCurrency();
  const lines = useARInvoiceLines(open ? inv.id : undefined);
  const create = useCreateARCreditNote();
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(today());
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const rows = lines.data ?? [];
  const headerOnly = !lines.isLoading && rows.length === 0;
  const rest = (l: (typeof rows)[number]) => Number(l.quantity) - Number(l.credited_quantity ?? 0);
  const num = (s: string | undefined) => Number(String(s ?? "").replace(",", ".")) || 0;
  const net = rows.reduce((s, l) => s + Math.round(num(qtys[l.id ?? ""]) * l.unit_price * (1 - l.discount_pct / 100) * 100) / 100, 0);
  const chosen = rows.filter((l) => l.id && num(qtys[l.id]) > 0).map((l) => ({ invoice_line_id: l.id!, quantity: num(qtys[l.id!]) }));

  const submit = () => create.mutate(
    { invoiceId: inv.id, reason: reason.trim(), date, lines: headerOnly ? null : chosen },
    { onSuccess: () => { setReason(""); setQtys({}); onClose(); } },
  );

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent returnFocusRef={returnFocusRef} size="document" className="max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base">
        <DialogHeader>
          <DialogTitle className="text-sm">{L("dialog_title", { number: inv.invoice_number })}</DialogTitle>
          <DialogDescription className="text-xs">
            {L("dialog_hint")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="col-span-1 space-y-1.5 sm:col-span-2">
              <Label className="text-xs" htmlFor="credit-reason">{L("reason_required")}</Label>
              <Input id="credit-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)}
                placeholder={L("reason_ph")} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="credit-date">{L("date")}</Label>
              <Input id="credit-date" type="date" className="h-8 text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          {lines.isLoading ? (
            <p className="text-xs text-muted-foreground">{L("loading_lines")}</p>
          ) : headerOnly ? (
            <p className="text-xs" data-testid="credit-header-only">
              {L("header_only", { amount: fmt(inv.total), currency })}
            </p>
          ) : (
            <div className="space-y-2" data-testid="credit-lines">
              <div className="flex flex-wrap justify-end">
                <Button type="button" size="sm" variant="outline" className="h-7 text-[10px]"
                  onClick={() => setQtys(Object.fromEntries(rows.filter((l) => l.id && rest(l) > 0).map((l) => [l.id!, String(rest(l))])))}>
                  {L("credit_all")}
                </Button>
              </div>
              <div className="min-w-0 rounded-md border border-border">
              <Table aria-label={L("lines")} className="text-xs" mobileColumns={[{ label: L("label"), kind: "primary" }, { label: L("unit_price") }, { label: L("discount") }, { label: L("vat") },
                { label: L("invoiced") }, { label: L("credited") }, { label: L("to_credit"), wide: true }]}>
                <TableHeader><TableRow>
                  <TableHead className="h-9 px-2">{L("label")}</TableHead><TableHead className="h-9 px-2 text-right">{L("unit_price")}</TableHead><TableHead className="h-9 px-2 text-right">{L("discount")}</TableHead>
                  <TableHead className="h-9 px-2 text-right">{L("vat")}</TableHead><TableHead className="h-9 px-2 text-right">{L("invoiced")}</TableHead><TableHead className="h-9 px-2 text-right">{L("credited")}</TableHead>
                  <TableHead className="h-9 w-28 px-2 text-right">{L("to_credit")}</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {rows.map((l) => (
                    <TableRow key={l.id ?? l.line_no}>
                      <TableCell className="px-2 py-1.5">{l.description}</TableCell>
                      <TableCell className={NUMBER}>{fmt(l.unit_price)}</TableCell>
                      <TableCell className={NUMBER}>{l.discount_pct ? `${fmt(l.discount_pct)} %` : "—"}</TableCell>
                      <TableCell className={NUMBER}>{l.tax_code ?? "—"}</TableCell>
                      <TableCell className={NUMBER}>{fmt(l.quantity)}</TableCell>
                      <TableCell className={NUMBER}>{fmt(Number(l.credited_quantity ?? 0))}</TableCell>
                      <TableCell className="px-2 py-1.5 text-right">
                        <Input aria-label={L("quantity_n", { n: l.line_no })} inputMode="decimal" className="h-8 text-right text-xs"
                          disabled={!l.id || rest(l) <= 0} placeholder="0" value={qtys[l.id ?? ""] ?? ""}
                          onChange={(e) => l.id && setQtys((q) => ({ ...q, [l.id!]: e.target.value }))} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </div>
              <p className="text-xs text-right" data-testid="credit-preview">{L("preview")} <strong>{fmt(net)} {currency}</strong> {L("preview_vat")}</p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{L("back")}</Button>
          <Button size="sm" disabled={!reason.trim() || create.isPending || (!headerOnly && chosen.length === 0)} onClick={submit}>
            {create.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : L("issue")}
          </Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

export function CreditNoteView({ note, onClose, returnFocusRef }: { note: ARCreditNote | null; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  useTranslation("receivables");
  // Les hooks précèdent le retour anticipé (même ordre d'appel à chaque rendu).
  const base = useBaseCurrency();
  const { data: arSettings } = useARGeneralSettings();
  if (!note) return null;
  const title = L("view_title", { number: note.credit_note_number });
  const discount = note.lines.some((l) => Number(l.discount_pct) > 0);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent returnFocusRef={returnFocusRef} size="document" readOnly>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <DocumentDetail
          title={title} fileName={documentFileName(title)} attachments={{ docType: "ar_credit_note", docId: note.id }}
          header={[[tr("receivables:common.client"), note.customer_name], [L("date"), formatDate(note.credit_date)], [L("address"), note.customer_address || "—"],
            [L("origin"), note.invoice_number], [L("tax_id"), note.customer_tax_id || "—"], [L("reason"), note.reason]]}
          columns={[{ label: L("description") }, { label: L("qty"), align: "right" }, { label: L("unit_price_net", { currency: base }), align: "right" },
            ...(discount ? [{ label: L("discount"), align: "right" as const }] : []), { label: L("vat"), align: "right" }, { label: L("net_amount", { currency: base }), align: "right" }]}
          rows={note.lines.map((l) => [l.description, qty(l.quantity), money(l.unit_price, base), ...(discount ? [l.discount_pct ? pct(l.discount_pct) : ""] : []),
            l.tax_rate != null ? pct(Number(l.tax_rate)) : (l.tax_code ?? "—"), money(l.net_amount, base)])}
          print={{ currency: base, taxSummary: taxSummaryOf(note.lines, base), bankDetails: false, notes: arSettings?.print_credit_note_terms ?? null }}
          footer={[[L("total_net"), withCode(note.subtotal, base)], [L("vat"), withCode(note.tax_amount, base)], [L("total_gross"), withCode(note.total, base), true],
            [L("allocated"), withCode(note.amount_allocated, base)], [L("unallocated_credit"), withCode(note.total - note.amount_allocated, base)]]}
        />
      </SidePanelContent>
    </Dialog>
  );
}

/** Liste des avoirs (d'une facture, ou de la société) ; clic → vue détaillée imprimable. */
export function CreditNotesList({ invoiceId, title }: { invoiceId?: string; title?: string }) {
  useTranslation(["receivables", "maintenance"]);
  const { data: notes = [], isLoading, error } = useARCreditNotes(invoiceId);
  const [view, setView] = useState<ARCreditNote | null>(null);
  const viewTrigger = useRef<HTMLButtonElement | null>(null);
  const section = useRef<HTMLElement | null>(null);
  if (invoiceId && (isLoading || notes.length === 0)) return null;
  const name = title ?? L("list");
  // Le focus revient sur la référence de l'avoir, que l'on ait cliqué la ligne ou le numéro.
  const open = (note: ARCreditNote) => { viewTrigger.current = section.current?.querySelector<HTMLButtonElement>(`[data-note="${note.id}"]`) ?? null; setView(note); };
  const reference = (n: ARCreditNote) => <Button type="button" variant="link" data-note={n.id} className="h-auto min-h-11 max-w-full justify-start whitespace-normal break-words p-0 text-left font-mono md:min-h-0 md:whitespace-nowrap"
    onClick={(event) => { event.stopPropagation(); open(n); }}>{n.credit_note_number}</Button>;
  return (
    <section ref={section} aria-label={name} className="min-w-0 space-y-2">
      <h3 className="text-xs font-semibold text-foreground">{name}</h3>
      {invoiceId ? (
        <Table className="text-xs" aria-label={name} mobileColumns={[{ label: L("number"), kind: "primary" }, { label: tr("receivables:transactions.col_date") }, { label: L("reason"), wide: true }, { label: L("gross") }, { label: L("unallocated") }]}>
          <TableHeader><TableRow><TableHead className="h-9 px-3">{L("number")}</TableHead><TableHead className="h-9 px-3">{tr("receivables:transactions.col_date")}</TableHead><TableHead className="h-9 px-3">{L("reason")}</TableHead>
            <TableHead className="h-9 px-3 text-right">{L("gross")}</TableHead><TableHead className="h-9 px-3 text-right">{L("unallocated")}</TableHead></TableRow></TableHeader>
          <TableBody>{notes.map((n) => (
            <TableRow key={n.id} data-testid="credit-note-row" className="cursor-pointer" onClick={() => open(n)}>
              <TableCell className="px-3 py-2 font-mono">{reference(n)}</TableCell><TableCell className="px-3 py-2 md:whitespace-nowrap">{formatDate(n.credit_date)}</TableCell>
              <TableCell className="px-3 py-2">{n.reason}</TableCell><TableCell className="px-3 py-2 text-right tabular-nums">{fmt(n.total)}</TableCell><TableCell className="px-3 py-2 text-right tabular-nums">{fmt(n.total - n.amount_allocated)}</TableCell>
            </TableRow>))}</TableBody>
        </Table>
      ) : (
        <LedgerList<ARCreditNote> id="ar-credit-notes" label={name} rows={error ? [] : notes} rowKey={(n) => n.id} rowTestId="credit-note-row" onRow={open}
          empty={<ARListState loading={isLoading} error={error}>{L("none")}</ARListState>}
          total={(rows) => <TotalBar testId="ar-credit-notes-total" label={tr("receivables:common.total")} values={[[L("gross"), fmt(rows.reduce((t, n) => t + Number(n.total), 0))], [L("unallocated"), fmt(rows.reduce((t, n) => t + n.total - n.amount_allocated, 0))]]} />}
          columns={[
            { key: "number", label: L("number"), kind: "primary", cellClassName: "font-mono", text: (n) => n.credit_note_number, cell: reference },
            day("date", tr("receivables:transactions.col_date"), (n) => n.credit_date),
            text("invoice", tr("receivables:transactions.col_invoice"), (n) => n.invoice_number, { cellClassName: "font-mono md:whitespace-nowrap" }),
            text("client", tr("receivables:transactions.col_client"), (n) => n.customer_name, { wide: true }),
            text("reason", L("reason"), (n) => n.reason, { wide: true }),
            amount("total", L("gross"), (n) => Number(n.total)),
            amount("left", L("unallocated"), (n) => n.total - n.amount_allocated),
          ]} />
      )}
      <CreditNoteView note={view} onClose={() => setView(null)} returnFocusRef={viewTrigger} />
    </section>
  );
}
