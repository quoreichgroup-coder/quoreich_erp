import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { dateFr } from "@/lib/document-pdf";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { useARInvoices, useCustomers } from "@/hooks/use-ar-data";
import { customerStatement, type StatementMovement } from "@/lib/customer-statement";

/*
 * Relevé de compte client (livre auxiliaire clients) : factures émises au débit, encaissements et
 * avoirs au crédit, annulations d'encaissement au débit, solde progressif. C'est le compte du client
 * dans le livre auxiliaire ; la somme des soldes des clients est le solde du compte collectif 411.
 */
const fmt = (n: number) => formatNumber(n);
const firstOfYear = () => `${new Date().getFullYear()}-01-01`;
const today = () => localIsoDate();
const L = (key: string, values?: Record<string, unknown>) => tr(`receivables:statement.${key}`, values);

function useMovements(customerId: string) {
  const { data: invoices = [] } = useARInvoices();
  // Une facture annulée n'est plus due : elle n'est ni dans la balance âgée, ni dans le relevé.
  const mine = invoices.filter((i) => i.customer_id === customerId && i.status !== "draft" && i.status !== "cancelled");
  const sources = useQuery({
    queryKey: ["customer-statement", customerId, mine.map((i) => `${i.id}:${i.amount_paid}`).join(","), isApiEnabled() ? "api" : "supabase"],
    enabled: !!customerId,
    queryFn: async (): Promise<{ payments: any[]; creditNotes: any[]; advances: any[]; refunds: any[]; exchange: any[] }> => {
      if (isApiEnabled()) return apiGet(`/api/v1/ar/customers/${customerId}/statement-sources`);
      const db = supabase as any;
      const pages = async (query: () => any) => {
        const out: any[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await query().order("id").range(from, from + 999);
          if (error) throw error;
          out.push(...(data ?? []));
          if ((data ?? []).length < 1000) return out;
        }
      };
      const [payments, creditNotes, advances, refunds, exchange] = await Promise.all([
        pages(() => db.from("payments").select("id, amount, payment_date, reference, invoice:ar_invoices!inner(invoice_number, customer_id)").eq("payment_type", "ar_receipt").eq("invoice.customer_id", customerId)),
        pages(() => db.from("ar_credit_notes").select("id, credit_note_number, credit_date, total, reason, invoice:ar_invoices(invoice_number)").eq("customer_id", customerId)),
        pages(() => db.from("ar_customer_advances").select("id, advance_number, received_date, amount, reference").eq("customer_id", customerId)),
        pages(() => db.from("ar_customer_refunds").select("id, refund_date, amount, reference, source_type").eq("customer_id", customerId)),
        pages(() => db.from("payments").select("id, amount, cash_amount, payment_date, reference, invoice:ar_invoices!inner(invoice_number, customer_id)").in("payment_type", ["ar_advance", "ar_credit"]).not("cash_amount", "is", null).eq("invoice.customer_id", customerId)),
      ]);
      const numbered = (rows: any[]) => rows.map((p) => ({ ...p, invoice_number: p.invoice?.invoice_number }));
      return { payments: numbered(payments), creditNotes, advances, refunds, exchange: numbered(exchange) };
    },
  });
  // L'imputation d'un acompte ou d'un avoir est un virement interne : sans effet sur la position du client,
  // sauf l'écart de change quand le crédit et la facture sont en devise à deux cours différents (V818).
  const s = sources.data;
  const movements: StatementMovement[] = !s ? [] : [
    ...mine.map((i) => ({ date: i.invoice_date, piece: i.invoice_number, label: L("l_invoice"), debit: Number(i.total), credit: 0 })),
    ...s.payments.map((p) => {
      const amount = Number(p.amount);
      return { date: p.payment_date, piece: p.reference || "—", label: L(amount < 0 ? "l_reversal" : "l_receipt", { number: p.invoice_number }), debit: Math.max(-amount, 0), credit: Math.max(amount, 0) };
    }),
    ...s.creditNotes.map((n) => ({ date: n.credit_date, piece: n.credit_note_number, label: L("l_credit_note", { number: n.invoice?.invoice_number ?? "", reason: n.reason }), debit: 0, credit: Number(n.total) })),
    ...s.advances.map((a) => ({ date: a.received_date, piece: a.advance_number, label: `${L("l_advance")}${a.reference ? ` (${a.reference})` : ""}`, debit: 0, credit: Number(a.amount) })),
    ...s.refunds.map((r) => ({ date: r.refund_date, piece: r.reference || "—", label: L(r.source_type === "advance" ? "l_refund_advance" : "l_refund_credit"), debit: Number(r.amount), credit: 0 })),
    ...(s.exchange ?? []).map((p) => {
      const gap = Number(p.amount) - Number(p.cash_amount);
      return { date: p.payment_date, piece: p.reference || "—", label: L("l_exchange", { number: p.invoice_number }), debit: Math.max(-gap, 0), credit: Math.max(gap, 0) };
    }),
  ];
  return { movements, isLoading: sources.isLoading, error: sources.error as Error | null };
}

export function CustomerStatementDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useTranslation("receivables");
  const currency = useTenantCurrency();
  const { data: customers = [] } = useCustomers();
  const [customerId, setCustomerId] = useState("");
  const [from, setFrom] = useState(firstOfYear());
  const [to, setTo] = useState(today());
  const { movements, isLoading, error } = useMovements(customerId);
  const st = customerStatement(movements, from, to);
  const client = customers.find((c) => c.id === customerId);
  const title = L("doc_title", { name: client?.name ?? "" }).trim();
  const money = (n: number) => `${fmt(n)} ${currency}`;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="wide" readOnly>
        <DialogHeader><DialogTitle className="text-sm">{L("title")}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="statement-customer">{tr("receivables:common.client")}</Label>
            <select id="statement-customer" className="w-full min-w-0 h-8 px-2 rounded-md border border-input bg-background text-xs" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">{L("choose")}</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="statement-from">{L("from")}</Label>
            <Input id="statement-from" type="date" className="h-8 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="statement-to">{L("to")}</Label>
            <Input id="statement-to" type="date" className="h-8 text-xs" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        {!customerId ? (
          <p className="text-xs text-muted-foreground py-4">{L("hint")}</p>
        ) : error ? (
          <p role="alert" className="py-4 text-xs text-destructive">{tr("receivables:common.unavailable", { message: error.message })}</p>
        ) : (
          <DocumentDetail
            title={title} fileName={documentFileName(`releve-${client?.name ?? "client"}-${from}-${to}`)}
            header={[[tr("receivables:common.client"), client?.name], [L("period"), L("period_value", { from: dateFr(from), to: dateFr(to) })], [L("opening"), money(st.opening)],
              [L("terms"), client ? L("terms_days", { count: client.payment_terms ?? 30 }) : "—"]]}
            columns={[{ label: L("col_date") }, { label: L("col_piece") }, { label: L("col_label") }, { label: L("col_debit"), align: "right" }, { label: L("col_credit"), align: "right" }, { label: L("col_balance"), align: "right" }]}
            rows={st.rows.map((r) => [dateFr(r.date), r.piece, r.label, r.debit ? fmt(r.debit) : "", r.credit ? fmt(r.credit) : "", fmt(r.balance)])}
            emptyLines={isLoading ? tr("receivables:common.loading") : L("none")}
            footer={[[L("opening"), money(st.opening)], [L("total_debit"), money(st.debit)], [L("total_credit"), money(st.credit)],
              [L(st.closing >= 0 ? "due" : "in_favour"), money(Math.abs(st.closing)), true]]}
          />
        )}
      </SidePanelContent>
    </Dialog>
  );
}
