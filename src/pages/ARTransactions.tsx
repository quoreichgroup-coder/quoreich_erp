import { useDocumentPriceContext } from "@/hooks/use-document-item-price";
import { appConfirm } from "@/lib/app-dialogs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { DocumentDrawer } from "@/components/DocumentDrawer";
import { BusinessProcessGuide } from "@/components/BusinessProcessGuide";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { useEffect, useMemo, useRef, useState } from "react";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { StatusBadge } from "@/components/StatusBadge";
import { cn } from "@/lib/utils";
import {
  Search, Download, Plus, Filter, CreditCard, Send, FileText,
  Eye, CheckCircle, ChevronDown, X, Users, Clock, AlertTriangle,
  MessageSquare, UserCheck, BookOpen, Receipt, Loader2,
} from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { SettlementDialog } from "@/components/SettlementDialog";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { DocumentEditions } from "@/components/DocumentEditions";
import { invoicePrintModel, type PrintableInvoice } from "@/lib/ar-invoice-print";
import { invoiceMentions, joinMentions } from "@/lib/print-mentions";
import { JournalEntryPreview } from "@/components/JournalEntryPreview";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { emissionOrder } from "@/lib/ar-emission-order";
import { toast } from "sonner";
import {
  useARInvoices, useARInvoiceLines, useCreateARInvoice, useCustomers, useARInvoicePayments,
  useReverseARReceipt, useEmitARInvoice, useDeleteARDraft, useSetARDraftLineTax, useBulkARDrafts,
  type ARInvoice, type Payment,
} from "@/hooks/use-ar-data";
import { useARGeneralSettings } from "@/hooks/use-ar-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { ARInvoiceBatches, batchLabel, InvoiceEntryPreview } from "@/components/ARInvoiceBatches";
import { useARInvoiceBatches } from "@/hooks/use-ar-batches";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { CreditNoteDialog, CreditNotesList } from "@/components/ARCreditNotes";
import { CustomerStatementDialog } from "@/components/CustomerStatement";
import { AdvanceDialog, CustomerCreditsList, InvoiceCredits } from "@/components/ARCustomerCredits";
import { useARLetterings } from "@/hooks/use-ar-credits";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber, localIsoDate, parseDecimalInput } from "@/lib/locale-format";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { apiDownloadCsv, apiGet, isApiEnabled } from "@/api/client";
import { AnalyticSelectors } from "@/components/AnalyticSelectors";
import { useAnalyticsSetup, useCustomerAnalyticDefaults } from "@/hooks/use-analytics-setup";
import { useAccountingSetup } from "@/hooks/use-accounting-setup";
import { requiredAxisIds } from "@/lib/analytics-setup";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { emptyLine, invoiceTotals, type DraftLine } from "@/lib/invoice-lines";
import { decimalWireValue, documentPricesReady } from "@/lib/document-item-price";
import { CommercialLinesEditor, CommercialTotals, toSalesLines } from "@/components/CommercialLinesEditor";


const financeMobileColumns = lazyValue(() => ({
  "invoices": [
    {
      "label": tr("receivables:transactions.col_selection"),
      "kind": "selection"
    },
    {
      "label": tr("receivables:transactions.col_invoice_no"),
      "kind": "primary"
    },
    {
      "label": tr("receivables:transactions.col_client"),
      "wide": true
    },
    {
      "label": tr("receivables:transactions.col_date")
    },
    {
      "label": tr("receivables:transactions.col_due")
    },
    {
      "label": tr("receivables:transactions.col_total")
    },
    {
      "label": tr("receivables:transactions.col_remaining")
    },
    {
      "label": tr("receivables:transactions.col_status")
    },
    {
      "label": tr("receivables:transactions.col_lettering")
    }
  ],
  "receipts": [
    {
      "label": tr("receivables:transactions.col_date")
    },
    {
      "label": tr("receivables:transactions.col_reference"),
      "kind": "primary"
    },
    {
      "label": tr("receivables:transactions.col_client"),
      "wide": true
    },
    {
      "label": tr("receivables:transactions.col_invoice"),
      "wide": true
    },
    {
      "label": tr("receivables:transactions.col_method")
    },
    {
      "label": tr("receivables:transactions.col_amount")
    },
    {
      "label": tr("receivables:transactions.col_state"),
      "wide": true
    }
  ]
} satisfies Record<string, MobileTableColumn[]>));

/* ──────── HELPERS ──────── */
const fmt = (n: number) => formatNumber(n);
/** Total avec la devise, sans arrondir aux décimales ISO : il doit rester égal à la somme de la colonne. */
const withCurrency = (n: number, currency: string) => `${fmt(n)} ${currency}`;

function statusLabel(s: string) {
  const map: Record<string, string> = {
    draft: tr("receivables:transactions.status_draft"), sent: tr("receivables:transactions.status_issued"), open: tr("receivables:transactions.status_issued"), posted: tr("receivables:transactions.status_issued"),
    partially_paid: tr("receivables:transactions.status_partially_paid"), paid: tr("receivables:transactions.status_paid"),
    overdue: tr("receivables:transactions.status_overdue"), cancelled: tr("receivables:transactions.status_cancelled"),
  };
  return map[s] || s;
}
function statusType(s: string) {
  const map: Record<string, string> = { draft: "info", sent: "info", open: "info", posted: "info", partially_paid: "warning", paid: "success", overdue: "error", cancelled: "error" };
  return map[s] || "info";
}
const addDays = (iso: string, days: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().split("T")[0];
};

/* ──────── CREATE INVOICE DIALOG ──────── */
function CreateInvoiceDialog({ open, onClose, returnFocusRef, batchId }: { open: boolean; onClose: () => void; batchId?: string; returnFocusRef?: React.RefObject<HTMLButtonElement | null> }) {
  const { data: customers = [] } = useCustomers();
  const createInvoice = useCreateARInvoice();
  const { data: batches = [] } = useARInvoiceBatches();
  const [entryBatch, setEntryBatch] = useState(batchId ?? "");
  const baseCurrency = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  const currencies = currencyChoices(baseCurrency, rates);
  const [form, setForm] = useState({
    currency: "",
    exchange_rate: "",
    customer_id: "",
    invoice_number: "",
    // Date locale : en UTC, une saisie du soir ou du matin portait la date de la veille ou du lendemain.
    invoice_date: localIsoDate(),
    due_date: addDays(localIsoDate(), 30),
  });

  // Lignes (V21) : l'aperçu reproduit le calcul de la base, qui fait foi.
  const { data: taxCodes = [] } = useTaxCodes();
  const priceContext = useDocumentPriceContext("ar", form.invoice_date, form.currency);
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);
  const { subtotalText, taxText, totalText, allValid } = invoiceTotals(lines, taxCodes, priceContext);

  // Analytique : sections par défaut du client, puis choix de l'utilisateur (prioritaire).
  const analyticsSetup = useAnalyticsSetup();
  const accountingSetup = useAccountingSetup();
  const customerDefaults = useCustomerAnalyticDefaults(form.customer_id || undefined);
  const [analytics, setAnalytics] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Set<string>>(new Set());
  useEffect(() => {
    // Nouveau client : ses défauts remplacent ceux du précédent, sauf sur les axes déjà choisis à la main.
    const defaults = Object.fromEntries((customerDefaults.data ?? []).map((d) => [d.axisId, d.valueId]));
    setAnalytics((prev) => {
      const next: Record<string, string> = { ...defaults };
      for (const axis of touched) next[axis] = prev[axis] ?? "";
      return next;
    });
  }, [customerDefaults.data, form.customer_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const salesAccount = accountingSetup.data?.roles.find((r) => r.roleCode === "SALES_REVENUE")?.accountCode;
  const required = useMemo(() => requiredAxisIds(analyticsSetup.data, salesAccount), [analyticsSetup.data, salesAccount]);

  const handleCreate = async (draft: boolean) => {
    if (!form.customer_id) { toast.error(tr("receivables:transactions.choose_client")); return; }
    if (!allValid || !documentPricesReady(lines, priceContext)) { toast.error(tr("receivables:transactions.lines_invalid")); return; }
    if (totalText === "0.00") { toast.error(tr("receivables:transactions.total_positive")); return; }
    const foreign = Boolean(form.currency) && form.currency !== baseCurrency;
    const rateN = form.exchange_rate === "" ? null : parseDecimalInput(form.exchange_rate);
    if (foreign && rateN != null && (!Number.isFinite(rateN) || rateN <= 0)) { toast.error(tr("receivables:transactions.rate_invalid")); return; }
    const missing = (analyticsSetup.data?.axes ?? []).filter((a) => required.has(a.id) && !analytics[a.id]);
    if (missing.length > 0) {
      toast.error(tr("receivables:transactions.section_required", { account: salesAccount, sections: missing.map((a) => a.name).join(", ") }));
      return;
    }
    try {
      const { currency: _c, exchange_rate: _r, ...header } = form;
      await createInvoice.mutateAsync({
        ...header, subtotal: decimalWireValue(subtotalText), tax_amount: decimalWireValue(taxText), total: decimalWireValue(totalText), analytics,
        currency: foreign ? form.currency : null, exchange_rate: foreign ? rateN : null,
        entry_batch_id: entryBatch || null, draft,
        lines: toSalesLines(lines).map((l) => ({ ...l, tax_code_id: l.tax_code_id ?? undefined })),
      });
      onClose();
    } catch {
      /* le refus est déjà affiché par la mutation ; la saisie reste ouverte pour correction */
    }
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent returnFocusRef={returnFocusRef} className="min-w-0 max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("receivables:transactions.new_invoice")}</DialogTitle>
        </DialogHeader>
        <div className="max-w-full min-w-0 space-y-3">
          <div className="max-w-full min-w-0 space-y-1.5">
            <Label htmlFor="ar-invoice-field-1" className="text-xs">{tr("receivables:transactions.client_required")}</Label>
            <select id="ar-invoice-field-1" className="max-w-full min-w-0 w-full h-11 sm:h-9 px-3 rounded-md border border-input bg-background text-sm" value={form.customer_id} onChange={e => {
              const id = e.target.value;
              // Échéance = date de facture + conditions de paiement du client (modifiable).
              // Zéro jour = comptant : seule une condition absente prend 30 jours.
              const days = Number(customers.find(c => c.id === id)?.payment_terms ?? 30);
              const terms = Number.isFinite(days) ? days : 30;
              setForm(f => ({ ...f, customer_id: id, due_date: addDays(f.invoice_date, terms) }));
            }}>
              <option value="">{tr("receivables:transactions.select")}</option>
              {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label className="text-xs" htmlFor="invoice-number">{tr("receivables:transactions.invoice_no")}</Label>
              <Input id="invoice-number" className="h-11 sm:h-8 text-base sm:text-xs" placeholder={tr("receivables:transactions.assigned_at_issue")} value={form.invoice_number} onChange={e => setForm(f => ({ ...f, invoice_number: e.target.value }))} />
              <p className="text-[11px] text-muted-foreground">{tr("receivables:transactions.numbering_hint")}</p>
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ar-invoice-field-2" className="text-xs">{tr("receivables:transactions.col_date")}</Label>
              <Input id="ar-invoice-field-2" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={form.invoice_date} onChange={e => setForm(f => ({ ...f, invoice_date: e.target.value }))} />
            </div>
          </div>
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ar-invoice-field-3" className="text-xs">{tr("receivables:transactions.col_due")}</Label>
              <Input id="ar-invoice-field-3" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={form.due_date} onChange={e => setForm(f => ({ ...f, due_date: e.target.value }))} />
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ar-invoice-batch" className="text-xs">{tr("receivables:batches.field")}</Label>
              <select id="ar-invoice-batch" className="max-w-full min-w-0 w-full h-11 sm:h-8 px-2 rounded-md border border-input bg-background text-base sm:text-xs" value={entryBatch} onChange={(e) => setEntryBatch(e.target.value)}>
                <option value="">{tr("receivables:batches.field_auto")}</option>
                {batches.filter((b) => !b.auto_period).map((b) => <option key={b.id} value={b.id}>{b.batch_number} · {batchLabel(b)}</option>)}
              </select>
            </div>
          </div>
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="ar-invoice-currency">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label className="text-xs" htmlFor="ar-currency">{tr("receivables:transactions.currency")}</Label>
              <select id="ar-currency" className="max-w-full min-w-0 w-full h-11 sm:h-8 px-2 rounded-md border border-input bg-background text-base sm:text-xs"
                value={form.currency || baseCurrency} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value === baseCurrency ? "" : e.target.value }))}>
                {currencies.map((c) => <option key={c} value={c}>{c === baseCurrency ? tr("receivables:transactions.company_currency", { currency: c }) : c}</option>)}
              </select>
            </div>
            {form.currency && form.currency !== baseCurrency && (
              <>
                <div className="max-w-full min-w-0 space-y-1.5">
                  <Label className="text-xs" htmlFor="ar-rate">{tr("receivables:transactions.rate_label", { currency: form.currency, base: baseCurrency })}</Label>
                  <Input id="ar-rate" inputMode="decimal" className="h-11 sm:h-8 text-base sm:text-xs text-right" placeholder={tr("receivables:transactions.rate_placeholder")}
                    value={form.exchange_rate} onChange={(e) => setForm((f) => ({ ...f, exchange_rate: e.target.value }))} />
                </div>
                <p className="col-span-1 sm:col-span-2 text-[11px] text-muted-foreground self-end">{tr("receivables:transactions.fx_hint", { currency: form.currency, base: baseCurrency })}</p>
              </>
            )}
          </div>
          <div className="min-w-0 max-w-full"><CommercialLinesEditor priceContext={priceContext} lines={lines} onChange={setLines} taxCodes={taxCodes} /></div>
          <AnalyticSelectors
            date={form.invoice_date}
            value={analytics}
            required={required}
            idPrefix="invoice"
            onChange={(axisId, valueId) => {
              setTouched((t) => new Set(t).add(axisId));
              setAnalytics((a) => ({ ...a, [axisId]: valueId }));
            }}
          />
          <CommercialTotals priceContext={priceContext} lines={lines} taxCodes={taxCodes} />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>{tr("receivables:transactions.cancel")}</Button>
          <Button variant={batchId ? "default" : "outline"} size="sm" className="text-xs" onClick={() => void handleCreate(true)} disabled={createInvoice.isPending}>{tr("receivables:batches.save_draft")}</Button>
          <Button variant={batchId ? "outline" : "default"} size="sm" className="text-xs" onClick={() => void handleCreate(false)} disabled={createInvoice.isPending}>
            {createInvoice.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : tr("receivables:transactions.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ──────── PAYMENT RECORDING DIALOG ──────── */
const fmtNum = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

/* ──────── SIDE PANEL ──────── */
/* Règlements de la facture : encaissements et annulations (V42, contre-passation motivée). */
function InvoicePayments({ inv, canReverse }: { inv: ARInvoice; canReverse: boolean }) {
  const { data: payments = [], isLoading, error } = useARInvoicePayments(inv.id);
  const reverse = useReverseARReceipt();
  const [target, setTarget] = useState<Payment | null>(null);
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(localIsoDate());
  const reversed = new Set(payments.filter((p) => p.reversal_of).map((p) => p.reversal_of));
  // Encaissements et imputations d'avoir (V45).
  if (error) return <p role="alert" className="text-xs text-destructive">{tr("receivables:common.unavailable", { message: (error as Error).message })}</p>;
  if (isLoading || payments.length === 0) return null;
  return (
    <section aria-label={tr("receivables:transactions.payments")} className="space-y-2">
      <h3 className="text-xs font-semibold text-foreground">{tr("receivables:transactions.payments")}</h3>
      <Table aria-label={tr("receivables:transactions.payments")} className="w-full text-xs">
        <thead><tr className="text-muted-foreground"><th className="text-left">{tr("receivables:transactions.col_date")}</th><th className="text-left">{tr("receivables:transactions.col_reference")}</th>
          <th className="text-right">{tr("receivables:transactions.col_amount")}</th><th /></tr></thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id} data-testid="ar-payment-row" className={cn(p.reversal_of && "text-muted-foreground")}>
              <td className="tabular-nums">{formatDate(p.payment_date)}</td>
              <td>{p.reference || "—"}{p.reversal_reason ? ` · ${p.reversal_reason}` : ""}</td>
              <td className="text-right tabular-nums">{fmt(Number(p.amount))}</td>
              <td className="text-right">
                {p.payment_type === "ar_credit" ? <span>{tr("receivables:transactions.credit_note")}</span>
                  : p.payment_type === "ar_advance" ? <span>{tr("receivables:transactions.advance")}</span>
                  : p.reversal_of ? <span>{tr("receivables:transactions.reversal")}</span>
                  : reversed.has(p.id) ? <span>{tr("receivables:transactions.reversed")}</span>
                  : canReverse ? (
                    <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive"
                      onClick={() => { setTarget(p); setReason(""); setDate(localIsoDate()); }}>{tr("receivables:transactions.cancel")}</Button>
                  ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Dialog open={!!target} onOpenChange={(o) => { if (!o) setTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">{tr("receivables:transactions.reverse_title", { reference: target?.reference || "" })}</DialogTitle>
            <DialogDescription className="text-xs">
              {tr("receivables:transactions.reverse_hint")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ar-reversal-reason">{tr("receivables:transactions.reason_required")}</Label>
              <Input id="ar-reversal-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("receivables:transactions.reason_ph")} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="ar-reversal-date">{tr("receivables:transactions.reverse_date")}</Label>
              <Input id="ar-reversal-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setTarget(null)}>{tr("receivables:transactions.back")}</Button>
            <Button size="sm" variant="destructive" disabled={!reason.trim() || reverse.isPending}
              onClick={() => target && reverse.mutate({ invoiceId: inv.id, paymentId: target.id, reason: reason.trim(), date },
                { onSuccess: () => setTarget(null) })}>
              {tr("receivables:transactions.reverse")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/* Brouillon (préparé depuis une livraison, V42) : codes TVA par ligne, puis émission. */
function DraftActions({ inv, onDone }: { inv: ARInvoice; onDone: () => void }) {
  const lines = useARInvoiceLines(inv.id);
  const { data: taxCodes = [] } = useTaxCodes();
  const setTax = useSetARDraftLineTax();
  const emit = useEmitARInvoice();
  const remove = useDeleteARDraft();
  const sansCode = (lines.data ?? []).filter((l) => !l.tax_code_id).length;
  return (
    <section aria-label={tr("receivables:transactions.status_draft")} className="space-y-2 rounded border border-border p-3">
      <h3 className="text-xs font-semibold text-foreground">{tr("receivables:transactions.draft_title")}</h3>
      <p className="text-[11px] text-muted-foreground">
        {tr("receivables:transactions.draft_hint")}
      </p>
      {(lines.data ?? []).map((l) => (
        <div key={l.id ?? l.line_no} className="flex items-center gap-2 text-xs">
          <span className="flex-1 truncate">{l.line_no}. {l.description}</span>
          <select aria-label={tr("receivables:transactions.vat_line", { line: l.line_no })} className="h-7 rounded border border-input bg-background px-2 text-xs"
            value={l.tax_code_id ?? ""} disabled={!l.id || setTax.isPending}
            onChange={(e) => l.id && setTax.mutate({ lineId: l.id, taxCodeId: e.target.value || null })}>
            <option value="">{tr("receivables:transactions.no_vat")}</option>
            {taxCodes.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.code} — {fmtNum(t.rate)} %</option>)}
          </select>
        </div>
      ))}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" className="text-xs gap-1.5" disabled={emit.isPending}
          onClick={async () => {
            if (sansCode > 0 && !(await appConfirm(tr("receivables:transactions.confirm_no_vat", { n: sansCode })))) return;
            emit.mutate(inv.id, { onSuccess: onDone });
          }}>
          <Send className="w-3.5 h-3.5" /> {tr("receivables:transactions.issue")}
        </Button>
        <Button size="sm" variant="ghost" className="text-xs text-destructive" disabled={remove.isPending}
          onClick={async () => { if ((await appConfirm(tr("receivables:transactions.confirm_delete_draft")))) remove.mutate(inv.id, { onSuccess: onDone }); }}>
          {tr("receivables:transactions.delete_draft")}
        </Button>
      </div>
    </section>
  );
}

function InvoicePanel({ inv, onClose, onRecordPayment, returnFocusRef }: { inv: ARInvoice; onClose: () => void; onRecordPayment: () => void; returnFocusRef: React.RefObject<HTMLButtonElement | null> }) {
  const lines = useARInvoiceLines(inv.id);
  const base = useBaseCurrency();
  const printModel = invoicePrintModel(inv as PrintableInvoice, lines.data ?? [], base);
  const { data: arSettings } = useARGeneralSettings();
  // L'API ne joint pas les conditions du client à la facture (0) : la fiche client les donne, sinon la mention manquait à l'impression.
  const { data: customers = [] } = useCustomers();
  const paymentTerms = customers.find((x) => x.id === inv.customer_id)?.payment_terms ?? inv.customer?.payment_terms;
  const mentions = invoiceMentions({ paymentTerms, lateInterestPct: arSettings?.late_payment_interest_pct,
    graceDays: arSettings?.grace_period_days, terms: arSettings?.print_invoice_terms });
  const { data: access } = useMyAccess();
  const perms = new Set(access?.permissions ?? []);
  const isWriter = (access?.permissions ?? []).includes("ar.invoice");
  const [creditOpen, setCreditOpen] = useState(false);
  const creditTrigger = useRef<HTMLButtonElement | null>(null);

  return (
    <DocumentDrawer title={tr("receivables:transactions.invoice_title", { number: inv.invoice_number })} description={inv.customer?.name} status={<StatusBadge status={statusType(inv.status)} label={statusLabel(inv.status)} />} onClose={onClose} returnFocusRef={returnFocusRef} footer={<>

          {!["draft", "cancelled"].includes(inv.status) && perms.has("ar.credit_note") && (
            <Button ref={creditTrigger} size="sm" variant="outline" className="text-xs gap-1.5" onClick={() => setCreditOpen(true)}>
              <FileText className="w-3.5 h-3.5" /> {tr("receivables:transactions.create_credit")}
            </Button>
          )}
          <CreditNoteDialog inv={inv} open={creditOpen} onClose={() => setCreditOpen(false)} returnFocusRef={creditTrigger} />

        </>}>

          <BusinessProcessGuide status={statusLabel(inv.status)}
            next={inv.status === "draft" ? (isWriter ? tr("receivables:transactions.next_draft") : tr("receivables:transactions.next_draft_other"))
              : ["paid", "cancelled"].includes(inv.status) ? tr("receivables:transactions.next_done")
                : perms.has("ar.receipt") ? tr("receivables:transactions.next_receive") : tr("receivables:transactions.next_receive_other")}
            action={!["paid", "draft", "cancelled"].includes(inv.status) && perms.has("ar.receipt") ? <Button size="sm" onClick={onRecordPayment}>{tr("receivables:transactions.record_receipt")}</Button> : undefined} />
          <DocumentDetail
            title={printModel.title}
            attachments={{ docType: "ar_invoice", docId: inv.id }}
            fileName={documentFileName(`facture-${inv.invoice_number}`)}
            print={{ currency: printModel.currency, notes: mentions, draft: printModel.draft, taxSummary: printModel.taxSummary }}
            header={printModel.header}
            columns={printModel.columns}
            rows={printModel.rows}
            emptyLines={lines.isLoading ? tr("receivables:transactions.loading_lines") : tr("receivables:transactions.header_only")}
            footer={printModel.footer}
          />
          {!["draft", "cancelled"].includes(inv.status) && <DocumentEditions key={inv.id} invoiceId={inv.id} canIssue={isWriter} />}
          {inv.status === "draft" && isWriter && <DraftActions inv={inv} onDone={onClose} />}
          <InvoicePayments inv={inv} canReverse={perms.has("ar.reverse_receipt")} />
          {<InvoiceCredits inv={inv} canApply={perms.has("ar.receipt")} />}
          <CreditNotesList invoiceId={inv.id} />
          {inv.status === "draft" && inv.entry_batch_id
            ? <InvoiceEntryPreview batchId={inv.entry_batch_id} invoiceId={inv.id} />
            : <JournalEntryPreview entryId={(inv as any).journal_entry_id} />}

      </DocumentDrawer>
  );
}

/* ──────── ENCAISSEMENTS (onglet) ──────── */
const METHOD_LABELS = lazyValue<Record<string, string>>(() => ({
  bank_transfer: tr("receivables:transactions.method_bank_transfer"), cash: tr("receivables:common.method_cash"),
  check: tr("receivables:common.method_check"), mobile_money: tr("receivables:common.method_mobile_money"), card: tr("receivables:common.method_card"),
}));
/** Plafond de lecture des encaissements (API et Supabase) : au-delà, la liste et le net sont partiels et l'écran le dit. */
const RECEIPTS_LIMIT = 1000;

function ReceiptsTab({ onOpenInvoice }: { onOpenInvoice: (invoiceId: string, trigger?: HTMLButtonElement) => void }) {
  const [search, setSearch] = useState("");
  const currency = useTenantCurrency();
  const { data: rows = [], isLoading, error } = useQuery({
    queryKey: ["ar-payments", "all-receipts"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/ar/receipts");
      const { data, error } = await (supabase as any).from("payments")
        .select("id, payment_date, amount, payment_method, reference, reversal_of, reversal_reason, ar_invoice_id, invoice:ar_invoices(invoice_number, customer:customers(name))")
        .eq("payment_type", "ar_receipt").order("payment_date", { ascending: false }).order("created_at", { ascending: false }).limit(RECEIPTS_LIMIT);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
  const reversed = new Set(rows.filter((r) => r.reversal_of).map((r) => r.reversal_of));
  const receiptState = (r: any) => r.reversal_of ? tr("receivables:transactions.reversal") : reversed.has(r.id) ? tr("receivables:transactions.reversed") : tr("receivables:transactions.recorded");
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => !q || `${r.reference ?? ""} ${r.invoice?.invoice_number ?? ""} ${r.invoice?.customer?.name ?? ""}`.toLowerCase().includes(q));
  const total = shown.reduce((s2, r) => s2 + Number(r.amount), 0);
  return (
    <div className="space-y-3">
      <div className="card-elevated p-3 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-0 basis-60">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input type="text" aria-label={tr("receivables:transactions.search_receipt")} placeholder={tr("receivables:transactions.search_receipt_ph")}
            className="w-full h-9 pl-9 pr-3 rounded-md border border-input bg-background text-sm" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <ExportMenu variant="outline" size="sm" className="text-xs gap-1.5" onPick={(f) => exportTable(f, shown.map((r) => ({
          date: r.payment_date, reference: r.reference ?? "", client: r.invoice?.customer?.name ?? "", facture: r.invoice?.invoice_number ?? "",
          montant: Number(r.amount), mode: METHOD_LABELS[r.payment_method] ?? r.payment_method,
          etat: receiptState(r),
        })), [{ key: "date", header: tr("receivables:transactions.col_date") }, { key: "reference", header: tr("receivables:transactions.col_reference") }, { key: "client", header: tr("receivables:transactions.col_client") },
          { key: "facture", header: tr("receivables:transactions.col_invoice") }, { key: "montant", header: tr("receivables:transactions.col_amount") }, { key: "mode", header: tr("receivables:transactions.col_method") }, { key: "etat", header: tr("receivables:transactions.col_state") }], "encaissements-clients", tr("receivables:transactions.receipts_title"))}>
          <Download className="w-3.5 h-3.5" /> {tr("receivables:transactions.export")}
        </ExportMenu>
        <span className="text-xs text-muted-foreground ml-auto tabular-nums">{tr("receivables:transactions.receipts_total", { count: shown.length, amount: withCurrency(total, currency) })}</span>
      </div>
      {rows.length >= RECEIPTS_LIMIT && <p role="status" className="text-xs text-warning">{tr("receivables:transactions.receipts_truncated", { limit: formatNumber(RECEIPTS_LIMIT) })}</p>}
      <div className="card-elevated overflow-hidden">
        <div className="overflow-x-auto">
          <Table className="data-table" mobileColumns={financeMobileColumns.receipts} aria-label={tr("receivables:transactions.receipts_title")}>
            <TableHeader><TableRow><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_date")}</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_reference")}</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_client")}</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_invoice")}</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_method")}</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case text-right">{tr("receivables:transactions.col_amount")}</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_state")}</TableHead></TableRow></TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={7} className="max-md:border-b-0 px-4 py-2.5 text-center py-8"><Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></TableCell></TableRow>
              ) : error ? (
                <TableRow><TableCell colSpan={7} role="alert" className="max-md:border-b-0 px-4 text-center py-8 text-destructive">{tr("receivables:common.unavailable", { message: (error as Error).message })}</TableCell></TableRow>
              ) : shown.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="max-md:border-b-0 px-4 py-2.5 text-center py-8 text-muted-foreground">{tr("receivables:transactions.no_receipt")}</TableCell></TableRow>
              ) : shown.map((r) => (
                <TableRow key={r.id} data-testid="receipt-row" className="cursor-pointer" title={tr("receivables:transactions.open_invoice")} onClick={() => r.ar_invoice_id && onOpenInvoice(r.ar_invoice_id)}>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 tabular-nums md:whitespace-nowrap">{formatDate(r.payment_date)}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 md:whitespace-nowrap">{r.reference || "—"}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5"><span className="block md:max-w-64 md:truncate" title={r.invoice?.customer?.name ?? "—"}>{r.invoice?.customer?.name ?? "—"}</span></TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 font-mono"><Button type="button" variant="link" disabled={!r.ar_invoice_id} className="h-auto min-h-11 max-w-full md:min-h-0 md:whitespace-nowrap whitespace-normal break-words p-0 text-left font-mono" onClick={event => { event.stopPropagation(); if (r.ar_invoice_id) onOpenInvoice(r.ar_invoice_id, event.currentTarget); }}>{r.invoice?.invoice_number ?? "—"}</Button></TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5">{METHOD_LABELS[r.payment_method] ?? r.payment_method}</TableCell>
                  <TableCell className={cn("max-md:border-b-0 px-4 py-2.5", cn("text-right tabular-nums", Number(r.amount) < 0 && "text-destructive"))}>{fmt(Number(r.amount))}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 text-xs text-muted-foreground">{receiptState(r)}{r.reversal_of && r.reversal_reason ? ` · ${r.reversal_reason}` : ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

/* ──────── MAIN ──────── */
export default function ARTransactions() {
  const invoiceTrigger = useRef<HTMLButtonElement | null>(null);
  const createTrigger = useRef<HTMLButtonElement | null>(null);
  // « maintenance » : libellés des en-têtes de tableau communs (tri, filtre, déplacement).
  useTranslation(["receivables", "maintenance"]);
  const settlementTrigger = useRef<HTMLButtonElement | null>(null);
  const advanceTrigger = useRef<HTMLButtonElement | null>(null);
  const openInvoice = (inv: ARInvoice, trigger: HTMLButtonElement | null = null) => { invoiceTrigger.current = trigger; setSelectedInv(inv); };
  const { data: invoices = [], isLoading, error } = useARInvoices();
  const currency = useTenantCurrency();
  const { data: customers = [] } = useCustomers();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedInv, setSelectedInv] = useState<ARInvoice | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [paymentInv, setPaymentInv] = useState<ARInvoice | null>(null);
  const [showCreateInvoice, setShowCreateInvoice] = useState(false);
  const [newInvoiceBatch, setNewInvoiceBatch] = useState<string>();
  const [statementOpen, setStatementOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const TABS = ["invoices", "batches", "receipts", "credit-notes", "credits", "posting"];
  const tab = TABS.includes(searchParams.get("tab") ?? "") ? searchParams.get("tab")! : "invoices";
  const requestedInvoiceId = searchParams.get("invoice");
  // Aucune lecture par identifiant : seuls les résultats déjà autorisés peuvent ouvrir une pièce.
  const linkedInvoice = requestedInvoiceId ? invoices.find(inv => inv.id === requestedInvoiceId) : undefined;
  const viewedInvoice = selectedInv ? invoices.find(inv => inv.id === selectedInv.id) ?? selectedInv : linkedInvoice;
  const closeInvoice = () => {
    setSelectedInv(null);
    if (requestedInvoiceId) setSearchParams(params => { const next = new URLSearchParams(params); next.delete("invoice"); return next; }, { replace: true });
  };
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const { data: letterings } = useARLetterings(invoices.filter((i) => i.status === "paid").map((i) => i.id).sort().join(","));
  const bulk = useBulkARDrafts();

  const statusOptions = ["all", "draft", "sent", "partially_paid", "paid", "overdue"];
  const { data: access } = useMyAccess();
  const canReceive = (access?.permissions ?? []).includes("ar.receipt");
  const isWriter = (access?.permissions ?? []).includes("ar.invoice");

  const filtered = invoices.filter(inv => {
    if (statusFilter !== "all" && inv.status !== statusFilter) return false;
    if (search && !inv.invoice_number.toLowerCase().includes(search.toLowerCase()) && !(inv.customer?.name || "").toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  // Avec l'API, l'export est celui du serveur (périmètre société garanti côté serveur, AR-REC) :
  // il couvre toutes les factures visibles, pas seulement le filtre affiché. Sans API, on
  // exporte les lignes filtrées déjà chargées.
  const handleExport = async (f: ExportFormat = "csv") => {
    try {
      if (isApiEnabled() && f === "csv") {
        await apiDownloadCsv("/api/v1/ar/invoices/export", "factures-clients.csv");
        return;
      }
      exportTable(f,
        filtered.map((i) => ({
          invoice_number: i.invoice_number,
          customer: i.customer?.name ?? "",
          invoice_date: i.invoice_date,
          due_date: i.due_date,
          total: i.total,
          amount_paid: i.amount_paid,
          balance: i.total - i.amount_paid,
          status: statusLabel(i.status),
        })),
        [
          { key: "invoice_number", header: tr("receivables:transactions.col_number") },
          { key: "customer", header: tr("receivables:transactions.col_client") },
          { key: "invoice_date", header: tr("receivables:transactions.col_date") },
          { key: "due_date", header: tr("receivables:transactions.col_due") },
          { key: "total", header: tr("receivables:transactions.total_ttc") },
          { key: "amount_paid", header: tr("receivables:transactions.received") },
          { key: "balance", header: tr("receivables:transactions.balance") },
          { key: "status", header: tr("receivables:transactions.col_status") },
        ],
        "factures-clients", tr("receivables:transactions.invoices_title"),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tr("receivables:transactions.export_failed"));
    }
  };

  const toggleSelect = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };
  // Par appartenance, pas par nombre : un filtre changé peut montrer autant de lignes, mais pas les mêmes.
  const allSelected = filtered.length > 0 && filtered.every(i => selectedIds.has(i.id));
  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(filtered.map(i => i.id)));
  };

  // Un brouillon ou une facture annulée n'est pas une créance.
  const totalOutstanding = filtered.filter(i => !["draft", "cancelled"].includes(i.status)).reduce((s, i) => s + (i.total - i.amount_paid), 0);

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("receivables:transactions.crumb_sales"), href: "/" }, { label: tr("receivables:common.module"), href: "/receivables" }, { label: tr("receivables:transactions.crumb") }]} />

      <PageHeader title={tr("receivables:transactions.title")} description={tr("receivables:transactions.description")} actions={<>
          {isWriter && <Button size="sm" className="text-xs gap-1.5" ref={createTrigger} onClick={() => { setNewInvoiceBatch(undefined); setShowCreateInvoice(true); }}><Plus className="w-3.5 h-3.5" /> {tr("receivables:transactions.new_invoice")}</Button>}
          {canReceive && <Button variant="outline" size="sm" className="text-xs gap-1.5" onClick={event => { settlementTrigger.current = event.currentTarget; setPaymentInv(null); setSettlementOpen(true); }}><CreditCard className="w-3.5 h-3.5" /> {tr("receivables:transactions.customer_receipt")}</Button>}
          {canReceive && <Button ref={advanceTrigger} variant="outline" size="sm" className="text-xs gap-1.5" onClick={() => setAdvanceOpen(true)}><Receipt className="w-3.5 h-3.5" /> {tr("receivables:transactions.customer_advance")}</Button>}
          <Button variant="outline" size="sm" className="text-xs gap-1.5" onClick={() => setStatementOpen(true)}><BookOpen className="w-3.5 h-3.5" /> {tr("receivables:transactions.statement")}</Button>
          <ExportMenu variant="outline" size="sm" className="text-xs gap-1.5" data-testid="btn-export-csv" onPick={(f) => void handleExport(f)}><Download className="w-3.5 h-3.5" /> {tr("receivables:transactions.export")}</ExportMenu></>} />

      {/* Une pièce par onglet, comme Approvisionnement (standard de présentation des modules). */}
      {requestedInvoiceId && !isLoading && !linkedInvoice && <p role="status" className="mb-4 rounded-md border border-border p-3 text-sm text-muted-foreground">{tr("receivables:transactions.linked_unavailable")}</p>}
      <Tabs value={tab} onValueChange={(v) => setSearchParams((sp) => { sp.set("tab", v); sp.delete("batch"); return sp; }, { replace: true })}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="invoices">{tr("receivables:transactions.tab_invoices", { n: invoices.length })}</TabsTrigger>
          <TabsTrigger value="batches">{tr("receivables:batches.tab")}</TabsTrigger>
          <TabsTrigger value="receipts">{tr("receivables:transactions.tab_receipts")}</TabsTrigger>
          <TabsTrigger value="credit-notes">{tr("receivables:transactions.tab_credit_notes")}</TabsTrigger>
          {<TabsTrigger value="credits">{tr("receivables:transactions.tab_credits")}</TabsTrigger>}
          <TabsTrigger value="posting">{tr("receivables:transactions.tab_posting")}</TabsTrigger>
        </TabsList>

        <TabsContent value="invoices" className="space-y-3">
      {/* Toolbar */}
      <div className="card-elevated p-3 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-0 basis-60">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            type="text"
            aria-label={tr("receivables:transactions.search_invoice")}
            placeholder={tr("receivables:transactions.search_invoice_ph")}
            className="w-full h-9 pl-9 pr-3 rounded-md border border-input bg-background text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <select aria-label={tr("receivables:transactions.status_filter")} className="h-9 px-3 rounded-md border border-input bg-background text-sm" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          {statusOptions.map(s => <option key={s} value={s}>{s === "all" ? tr("receivables:transactions.all") : statusLabel(s)}</option>)}
        </select>
        <span className="text-xs text-muted-foreground ml-auto tabular-nums">{tr("receivables:transactions.invoices_total", { count: filtered.length, amount: withCurrency(totalOutstanding, currency) })}</span>
      </div>

      {/* Actions groupées sur la sélection */}
      {selectedIds.size > 0 && (() => {
        const choix = invoices.filter((i) => selectedIds.has(i.id));
        const brouillons = emissionOrder(choix.filter((i) => i.status === "draft"));
        return (
          <div className="flex flex-wrap items-center gap-2 mb-2 px-3 py-2 rounded-md border border-border bg-muted/30 text-xs" data-testid="ar-bulk-bar">
            <span className="font-medium">{tr("receivables:transactions.selected", { n: choix.length })}</span>
            <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportTable(f, choix.map((i) => ({
              numero: i.invoice_number, client: i.customer?.name ?? "", date: i.invoice_date, echeance: i.due_date,
              ht: i.subtotal, tva: i.tax_amount, ttc: i.total, regle: i.amount_paid, reste: i.total - i.amount_paid, statut: statusLabel(i.status),
            })), [{ key: "numero", header: tr("receivables:transactions.col_invoice_no") }, { key: "client", header: tr("receivables:transactions.col_client") }, { key: "date", header: tr("receivables:transactions.col_date") },
              { key: "echeance", header: tr("receivables:transactions.col_due") }, { key: "ht", header: tr("receivables:transactions.net") }, { key: "tva", header: tr("receivables:transactions.vat") }, { key: "ttc", header: tr("receivables:transactions.ttc") },
              { key: "regle", header: tr("receivables:transactions.settled") }, { key: "reste", header: tr("receivables:transactions.still_due") }, { key: "statut", header: tr("receivables:transactions.col_status") }], "factures-clients-selection", tr("receivables:transactions.invoices_title"))}>
              {tr("receivables:transactions.export_selection")}
            </ExportMenu>
            {isWriter && brouillons.length > 0 && (
              <>
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={bulk.isPending}
                  onClick={async () => { if ((await appConfirm(tr("receivables:transactions.confirm_issue", { n: brouillons.length })))) bulk.mutate({ ids: brouillons, action: "emit" }, { onSuccess: () => setSelectedIds(new Set()) }); }}>
                  {tr("receivables:transactions.issue_drafts", { n: brouillons.length })}
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" disabled={bulk.isPending}
                  onClick={async () => { if ((await appConfirm(tr("receivables:transactions.confirm_delete", { n: brouillons.length })))) bulk.mutate({ ids: brouillons, action: "delete" }, { onSuccess: () => setSelectedIds(new Set()) }); }}>
                  {tr("receivables:transactions.delete_drafts", { n: brouillons.length })}
                </Button>
              </>
            )}
            <span className="text-muted-foreground">{tr("receivables:transactions.bulk_hint")}</span>
            <Button size="sm" variant="ghost" className="h-7 text-xs ml-auto" onClick={() => setSelectedIds(new Set())}>{tr("receivables:transactions.clear_selection")}</Button>
          </div>
        );
      })()}

      {/* Data Table */}
      <div className="card-elevated overflow-hidden">
        <div className="overflow-x-auto">
          <Table className="data-table" mobileColumns={financeMobileColumns.invoices} aria-label={tr("receivables:transactions.invoices_title")}>
            <TableHeader>
              <TableRow>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case w-10"><input type="checkbox" aria-label={tr("receivables:transactions.select_all")} className="rounded border-input" checked={allSelected} onChange={toggleAll} /></TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.invoice_no")}</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_client")}</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_date")}</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_due")}</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case text-right">{tr("receivables:transactions.col_total")}</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case text-right">{tr("receivables:transactions.col_remaining")}</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_status")}</TableHead>
                <TableHead title={tr("receivables:transactions.lettering_hint")} className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">{tr("receivables:transactions.col_lettering")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={9} className="max-md:border-b-0 px-4 py-2.5 text-center py-8"><Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></TableCell></TableRow>
              ) : error ? (
                <TableRow><TableCell colSpan={9} role="alert" className="max-md:border-b-0 px-4 text-center py-8 text-destructive">{tr("receivables:common.unavailable", { message: (error as Error).message })}</TableCell></TableRow>
              ) : filtered.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="max-md:border-b-0 px-4 py-2.5 text-center py-8 text-muted-foreground">
                  {invoices.length === 0 ? tr("receivables:transactions.empty") : tr("receivables:transactions.no_result")}
                </TableCell></TableRow>
              ) : (
                filtered.map(inv => {
                  const outstanding = inv.total - inv.amount_paid;
                  return (
                    <TableRow key={inv.id} className="cursor-pointer" onClick={() => openInvoice(inv)}>
                      <TableCell onClick={e => e.stopPropagation()} className="max-md:border-b-0 px-4 py-2.5">
                        <input type="checkbox" aria-label={tr("receivables:transactions.select_invoice", { number: inv.invoice_number })} className="rounded border-input" checked={selectedIds.has(inv.id)} onChange={() => toggleSelect(inv.id)} />
                      </TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5 font-medium text-foreground tabular-nums"><Button type="button" variant="link" ref={element => { if (element && requestedInvoiceId === inv.id && !selectedInv) invoiceTrigger.current = element; }} className="h-auto min-h-11 max-w-full md:min-h-0 md:whitespace-nowrap whitespace-normal break-words p-0 text-left font-medium" onClick={event => { event.stopPropagation(); openInvoice(inv, event.currentTarget); }}>{inv.invoice_number}</Button></TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5"><span className="block md:max-w-64 md:truncate" title={inv.customer?.name || "—"}>{inv.customer?.name || "—"}</span></TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5 tabular-nums text-muted-foreground md:whitespace-nowrap">{formatDate(inv.invoice_date)}</TableCell>
                      <TableCell className={cn("md:whitespace-nowrap", cn("max-md:border-b-0 px-4 py-2.5", cn("tabular-nums", inv.status === "overdue" ? "text-destructive font-medium" : "text-muted-foreground")))}>{formatDate(inv.due_date)}</TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5 text-right tabular-nums">{fmt(inv.total)}</TableCell>
                      <TableCell className={cn("max-md:border-b-0 px-4 py-2.5", cn("text-right tabular-nums font-medium", outstanding === 0 ? "text-success" : "text-foreground"))}>{fmt(outstanding)}</TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5">
                        <StatusBadge status={statusType(inv.status)} label={statusLabel(inv.status)} />
                      </TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5 font-mono text-xs text-muted-foreground" data-testid="ar-lettering">{letterings?.get(inv.id)?.code ?? ""}</TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

        </TabsContent>

        <TabsContent value="batches">
          {isLoading ? <p role="status" className="p-4 text-sm text-muted-foreground">{tr("receivables:batches.loading")}</p> : <ARInvoiceBatches invoices={invoices} canWrite={isWriter} openBatchId={searchParams.get("batch")}
            onOpenBatch={(id) => setSearchParams((sp) => { if (id) sp.set("batch", id); else sp.delete("batch"); return sp; }, { replace: true })}
            onNewInvoice={(b) => { setNewInvoiceBatch(b.auto_period ? undefined : b.id); setShowCreateInvoice(true); }}
            onOpenInvoice={openInvoice} />}
        </TabsContent>

        <TabsContent value="receipts">
          <ReceiptsTab onOpenInvoice={(id, trigger) => { const inv = invoices.find((i) => i.id === id); if (inv) openInvoice(inv, trigger); }} />
        </TabsContent>

        <TabsContent value="credit-notes">
          <div className="rounded-md border border-border bg-card p-4">
            <CreditNotesList title={tr("receivables:transactions.credit_notes_title")} />
          </div>
        </TabsContent>

        <TabsContent value="credits">
          <div className="rounded-md border border-border bg-card p-4">
            <CustomerCreditsList canRefund={(access?.permissions ?? []).includes("ar.refund")} />
          </div>
        </TabsContent>

        <TabsContent value="posting" className="space-y-4">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">{tr("receivables:transactions.posting_title")}</h2>
          </div>
          <GLPostingKPIsLive module="AR" />
          <GLBatchHistoryLive module="AR" />
        </TabsContent>
      </Tabs>

      {/* Dialogs */}
      <CreateInvoiceDialog key={newInvoiceBatch ?? "auto"} batchId={newInvoiceBatch} returnFocusRef={createTrigger} open={showCreateInvoice} onClose={() => setShowCreateInvoice(false)} />
      <CustomerStatementDialog open={statementOpen} onClose={() => setStatementOpen(false)} />
      <AdvanceDialog open={advanceOpen} onClose={() => setAdvanceOpen(false)} returnFocusRef={advanceTrigger} />

      {viewedInvoice && (
        <InvoicePanel
          returnFocusRef={invoiceTrigger}
          // La facture à jour (après un encaissement, une imputation, un avoir), pas la copie du clic.
          inv={viewedInvoice}
          onClose={closeInvoice}
          onRecordPayment={() => { settlementTrigger.current = invoiceTrigger.current; invoiceTrigger.current = null; setPaymentInv(viewedInvoice); setSettlementOpen(true); closeInvoice(); }}
        />
      )}

      <SettlementDialog
        returnFocusRef={settlementTrigger}
        kind="ar"
        open={settlementOpen}
        onClose={() => { setSettlementOpen(false); setPaymentInv(null); }}
        parties={customers}
        invoices={invoices}
        initialPartyId={paymentInv?.customer_id}
        initialInvoiceId={paymentInv?.id}
      />
    </PageShell>
  );
}
