import { useDocumentPriceContext } from "@/hooks/use-document-item-price";
import { BudgetOverrideAction } from "@/components/BudgetOverrideAction";
import { decisionAuthority, wroteDocument } from "@/lib/approval-separation";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { PageHeader } from "@/components/PageHeader";
import { DocumentDrawer } from "@/components/DocumentDrawer";
import { BusinessProcessGuide } from "@/components/BusinessProcessGuide";
import { SupplierAdvanceDialog, SupplierAdvancesList } from "@/components/SupplierAdvances";
import { APInvoiceBatches, apBatchLabel, APInvoiceEntryPreview } from "@/components/APInvoiceBatches";
import { useAPInvoiceBatches } from "@/hooks/use-ap-batches";
import { InvoiceSupplierCredits, RefundSupplierCreditDialog, SupplierCreditNoteDialog, type SupplierCredit } from "@/components/SupplierCredits";
import { WithholdingSelect } from "@/components/Withholding";
import { APOpeningBalances } from "@/components/APOpeningBalances";
import { amount, ClearGrid, day, LedgerList, LedgerTable, text, TotalBar, useLedgerPage } from "@/components/ledger-grid";
import { useGrid } from "@/components/maintenance/common/grid";
import { SidePanelContent } from "@/components/ui/side-panel";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { exportToCSV } from "@/lib/csv-export";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, check, useBulkRun, useSelection, type Selection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { useMemo, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAddress } from "@/hooks/use-address";
import { MissingDocument } from "@/components/ListSearch";
import { PaymentProposals } from "@/components/payables/PaymentProposals";
import { useInvoiceInstallments, usePaymentTerms } from "@/hooks/use-ap-payments";
import { termSchedule, type Installment } from "@/lib/ap-payments";
import { apApprovalLabel as approvalLabel, apApprovalTone as approvalType, apStatusLabel as statusLabel, apStatusTone as statusType } from "@/lib/ap-status";
import { backToStatement, readPrefill } from "@/lib/treasury-entry";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { StatusBadge } from "@/components/StatusBadge";
import { cn } from "@/lib/utils";
import {
  Search, Download, Plus, Filter, FileText, CreditCard,
  Eye, CheckCircle, X, Clock, BookOpen, Loader2, AlertTriangle,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { SettlementDialog } from "@/components/SettlementDialog";
import { DocumentDetail, documentFileName, exportDocument } from "@/components/DocumentDetail";
import { dateFr } from "@/lib/document-pdf";
import { PortalSubmissions, usePortalTab } from "@/components/SupplierPortalAccess";
import { APPriceVariances } from "@/components/APPriceVariances";
import { JournalEntryPreview } from "@/components/JournalEntryPreview";
import { APCreditNoteDialog, APCreditNotesList } from "@/components/SupplierReturns";
import { usePurchaseOrders } from "@/hooks/use-procurement-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";
import { useAPInvoiceLines, usePOLinesToInvoice, useSaveAPInvoiceWithLines, type POLineToInvoice } from "@/hooks/use-ap-invoice-lines";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { decimalPrice, decimalWireValue, documentPricesReady, inEntryUnit, invoicePriceFromOrder, measureLabel, orderLineToInvoice, restorePriceSnapshot, storedDocumentQuantity, type PriceContext } from "@/lib/document-item-price";
import { apDueDate, isPristineAPLines, apTermsDate, resolveTermsDateBasis, TERMS_DATE_BASIS_LABELS, apEffectiveStatus, apInvoiceDaysOverdue, isTermsDateBasis } from "@/lib/ap-invoice-defaults";
import { useTenantId } from "@/hooks/use-tenant";
import { CommercialLinesEditor, CommercialTotals, toSalesLines } from "@/components/CommercialLinesEditor";
import { multiplyDecimalText } from "@/lib/decimal-text";
import { localIsoDate, formatDecimalText, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { AnalyticSelectors } from "@/components/AnalyticSelectors";
import { useDocumentAnalytics, useLineAnalytics, type LineAnalytics } from "@/hooks/use-document-analytics";
import { LineAnalyticsEditor } from "@/components/LineAnalyticsEditor";
import { LineAccountEditor } from "@/components/LineAccountEditor";
import { emptyLine, invoiceTotals, type DraftLine } from "@/lib/invoice-lines";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { toast } from "sonner";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import {
  useAPInvoices, useSuppliers,
  useAPInvoiceApprovals, useRecallAPInvoice, useSubmitAPInvoice, useWaiveAPMatch, useDecideAPInvoice, useDeleteAPInvoiceDraft,
  type APInvoice, type APInvoiceApproval,
  useAPGeneralSettings, useAPInvoicePostingDate, useAPPayments,
} from "@/hooks/use-ap-data";
import { useAuth } from "@/contexts/AuthContext";
import { ApprovalDelegations } from "@/components/ApprovalDelegations";
import { useMyDelegatedApprovals } from "@/hooks/use-approval-delegations";
import { useMemberName } from "@/hooks/use-member-name";
import { useMyAccess } from "@/hooks/use-my-access";
import { apiDelete, apiGet, apiPost, isApiEnabled } from "@/api/client";


/** Référence qui ouvre la pièce : cible tactile au téléphone, une ligne sur ordinateur. */
const LINK = "h-auto min-h-11 max-w-full justify-start whitespace-normal break-words p-0 text-left font-medium md:min-h-0";
const Loading = () => <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />;
const fmt = (n: number) => formatNumber(n);
const todayIso = () => localIsoDate();


/* ──────── CREATE INVOICE DIALOG ──────── */
// Facture à lignes (V72) : lignes libres ou reprises de la commande (reçu non facturé, au prix commandé),
// pied calculé, montant TTC de contrôle (celui de la facture papier) vérifié à la soumission.
type APDraftLine = DraftLine & { poLineId: string | null; analytics?: LineAnalytics; accountId?: string | null };
const orderDraftLines = (rows: POLineToInvoice[], context: PriceContext): APDraftLine[] => rows.filter(line => line.remaining > 0).map(orderLineToInvoice).map(line => ({
  ...invoicePriceFromOrder(line, context), description: line.description, quantity: String(line.remaining),
  discountPct: "", taxCodeId: "", poLineId: line.po_line_id,
}));
function CreateInvoiceDialog({ open, onClose, edit, batchId, returnFocusRef }: { open: boolean; onClose: () => void; edit?: APInvoice; batchId?: string; returnFocusRef?: React.RefObject<HTMLButtonElement | null> }) {
  const suppliersQuery = useSuppliers();
  const { data: suppliers = [] } = suppliersQuery;
  const { data: purchaseOrders = [] } = usePurchaseOrders();
  const { data: taxCodes = [] } = useTaxCodes();
  const { data: editLines = [], isFetched: linesLoaded } = useAPInvoiceLines(edit?.id ?? null);
  const save = useSaveAPInvoiceWithLines();
  const { data: batches = [] } = useAPInvoiceBatches();
  const namedBatches = batches.filter((b) => !b.auto_period);
  // Sans choix, le lot reste celui de la facture : la base la range dans le lot de son mois.
  const [chosenBatch, setChosenBatch] = useState<string | null>(batchId ?? null);
  const entryBatch = chosenBatch ?? namedBatches.find((b) => b.id === edit?.entry_batch_id)?.id ?? "";
  const baseCurrency = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  const [form, setForm] = useState({
    currency: (edit as any)?.currency ?? "",
    exchange_rate: (edit as any)?.currency && (edit as any)?.exchange_rate != null ? String((edit as any).exchange_rate) : "",
    supplier_id: edit?.supplier_id ?? "",
    po_id: (edit as any)?.po_id ?? "",
    invoice_number: edit?.invoice_number ?? "",
    invoice_date: edit?.invoice_date ?? localIsoDate(),
    control_total: String(edit?.control_total_text ?? (edit as any)?.control_total ?? ""),
    withholding_rate_id: (edit as any)?.withholding_rate_id ?? "",
    posting_date: (edit as any)?.posting_date ?? "",
    invoice_received_date: (edit as any)?.invoice_received_date ?? "",
    goods_received_date: (edit as any)?.goods_received_date ?? "",
    payment_term_id: edit?.payment_term_id ?? "",
  });
  const { data: paymentTerms = [] } = usePaymentTerms();
  // V390 : l'échéance se calcule depuis une date de base ; seule une échéance saisie est conservée telle quelle.
  const [dueDateOverride, setDueDateOverride] = useState<string | null>((edit as any)?.due_date_manual ? edit?.due_date ?? null : null);
  const supplier = suppliers.find(value => value.id === form.supplier_id);
  const { data: apSettings } = useAPGeneralSettings();
  const termsBasis = resolveTermsDateBasis((supplier as any)?.terms_date_basis, apSettings?.terms_date_basis);
  const acceptanceDays = Number(apSettings?.receipt_acceptance_days ?? 0);
  const poLinked = Boolean(form.po_id);
  const terms = apTermsDate(termsBasis, {
    invoiceDate: form.invoice_date,
    goodsReceivedDate: poLinked ? (edit as any)?.goods_received_date ?? null : form.goods_received_date || null,
    invoiceReceivedDate: form.invoice_received_date || null,
    entryDate: String((edit as any)?.created_at ?? new Date().toISOString()).slice(0, 10),
    acceptanceDays,
  });
  // Un brouillon rouvert garde l'échéance enregistrée par la base tant que ses données de calcul ne changent pas.
  const termsInputs = [form.supplier_id, form.invoice_date, form.po_id, form.invoice_received_date, form.goods_received_date, form.payment_term_id].join("|");
  const [initialTermsInputs] = useState(termsInputs);
  const storedDueDate = edit?.due_date && termsInputs === initialTermsInputs ? edit.due_date : null;
  // V625 : la condition de la facture, sinon celle du fournisseur si elle est active ; la base refait le calcul.
  // Une facture déjà enregistrée sans condition n'en reçoit pas une à la relecture : son échéance affichée changerait sans le dire.
  const keepsNoTerm = !!edit && edit.supplier_id === form.supplier_id;
  const paymentTerm = paymentTerms.find((x) => x.id === form.payment_term_id)
    ?? (keepsNoTerm ? undefined : paymentTerms.find((x) => x.id === supplier?.payment_term_id && x.is_active));
  const schedule = termSchedule(paymentTerm, terms.termsDate);
  const dueDate = dueDateOverride ?? storedDueDate ?? schedule[0]?.due ?? apDueDate(terms.termsDate, supplier?.payment_terms);
  const priceContext = useDocumentPriceContext("ap", form.invoice_date, form.currency, form.supplier_id);
  const [lines, setLines] = useState<APDraftLine[]>([{ ...emptyLine(), poLineId: null }]);
  const [importRequest, setImportRequest] = useState<{ poId: string; supplierId: string } | null>(null);
  const [loaded, setLoaded] = useState(!edit);
  // Sections analytiques : envoyées seulement si l'utilisateur en choisit (sinon reprise de la commande par la base).
  const [analytics, setAnalytics] = useState<Record<string, string>>({});
  const [analyticsTouched, setAnalyticsTouched] = useState(false);
  const savedAnalytics = useDocumentAnalytics("AP", edit?.id);
  useEffect(() => { if (savedAnalytics.data && !analyticsTouched) setAnalytics(savedAnalytics.data); }, [savedAnalytics.data, analyticsTouched]);
  const { data: savedLineAnalytics } = useLineAnalytics("AP", editLines.map((l) => l.id));
  useEffect(() => {
    if (!savedLineAnalytics || savedLineAnalytics.size === 0 || !loaded) return;
    setLines((ls) => ls.map((l, i) => (editLines[i] && savedLineAnalytics.get(editLines[i].id) ? { ...l, analytics: savedLineAnalytics.get(editLines[i].id) } : l)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedLineAnalytics, loaded]);
  useEffect(() => {
    if (!edit || loaded || !linesLoaded) return;
    setLines(editLines.length ? editLines.map(inEntryUnit).map((l) => {
      const quantity = storedDocumentQuantity(l);
      return { ...restorePriceSnapshot(l, { module: "ap", date: edit.invoice_date, supplierId: edit.supplier_id,
        currency: edit.currency || "" }, quantity), description: l.description, quantity,
        unitPrice: String(l.price_amount ?? l.currency_price_text ?? l.base_price_text ?? l.fx_unit_price ?? l.unit_price),
        discountPct: l.discount_pct ? String(l.discount_pct) : "", taxCodeId: l.tax_code_id ?? "", poLineId: l.po_line_id, accountId: l.expense_account_id ?? null };
    })
      // Facture saisie en en-tête seul avant V72 : reprise en une ligne.
      : [{ description: tr("payables:transactions.invoiced_amount"), quantity: "1", unitPrice: String(edit.subtotal_text ?? edit.subtotal), discountPct: "", taxCodeId: "", poLineId: null }]);
    setLoaded(true);
  }, [edit, linesLoaded, editLines, loaded]);
  const poLinesQuery = usePOLinesToInvoice(form.po_id || null, edit?.id ?? null);
  const { data: toInvoice = [], isFetching: loadingPO } = poLinesQuery;
  useEffect(() => {
    if (!importRequest || importRequest.poId !== form.po_id || importRequest.supplierId !== form.supplier_id
      || loadingPO || !poLinesQuery.isSuccess || poLinesQuery.isError || !priceContext.currency) return;
    setImportRequest(null);
    if (!isPristineAPLines(lines)) return;
    const inherited = orderDraftLines(toInvoice, priceContext);
    if (inherited.length) setLines(inherited);
  }, [importRequest, form.po_id, form.supplier_id, loadingPO, poLinesQuery.isSuccess, poLinesQuery.isError, toInvoice, lines, priceContext]);
  const totals = invoiceTotals(lines, taxCodes, priceContext);
  // Facture en devise (V124) : lignes et montant de contrôle dans la devise ; la base convertit au cours.
  const foreign = Boolean(form.currency) && form.currency !== baseCurrency;
  const rateN = form.exchange_rate === "" ? null : Number(form.exchange_rate.replace(",", "."));
  const supplierCurrency = (suppliers as any[]).find((s) => s.id === form.supplier_id)?.currency ?? null;
  const currencies = currencyChoices(baseCurrency, rates, supplierCurrency);
  const controlText = decimalPrice(form.control_total);
  const control = form.control_total === "" ? null : controlText ? decimalWireValue(controlText) : Number(form.control_total.replace(",", "."));
  const roundedControl = multiplyDecimalText(controlText || String(control), "1", 2);
  const controlOk = control == null || roundedControl === totals.totalText;
  const approximateBaseTotal = rateN ? multiplyDecimalText(totals.totalText, decimalPrice(form.exchange_rate), 0) : "";

  // Commandes du fournisseur choisi seulement (la base refuse une commande d'un autre, V36).
  const supplierOrders = (purchaseOrders as any[]).filter((p) => p.supplier_id === form.supplier_id
    && ["approved", "ordered", "partially_received", "received"].includes(p.status));
  const reprendre = () => {
    const open = toInvoice.filter((l) => l.remaining > 0);
    if (!open.length) { toast.error(tr("payables:transactions.no_received_left")); return; }
    // Commande et facture dans la même devise (V126) : coût en devise repris, sinon coût converti de la commande.
    setImportRequest(null);
    setLines(orderDraftLines(open, priceContext));
  };

  const handleCreate = async () => {
    if (!form.supplier_id) { toast.error(tr("payables:transactions.choose_supplier")); return; }
    if (!form.invoice_number.trim()) { toast.error(tr("payables:transactions.enter_number")); return; }
    if (!totals.allValid || !documentPricesReady(lines, priceContext)) { toast.error(tr("payables:transactions.lines_invalid")); return; }
    if (foreign && rateN != null && (!Number.isFinite(rateN) || rateN <= 0)) { toast.error(tr("payables:transactions.rate_invalid")); return; }
    try {
      await save.mutateAsync({
        id: edit?.id,
        header: { supplier_id: form.supplier_id, po_id: form.po_id || null, invoice_number: form.invoice_number.trim(), invoice_date: form.invoice_date,
          due_date: dueDate, control_total: control, currency: foreign ? form.currency : null, exchange_rate: foreign ? rateN : null,
          withholding_rate_id: form.withholding_rate_id || null, due_date_manual: dueDateOverride !== null,
          payment_term_id: paymentTerm?.id ?? null, invoice_received_date: form.invoice_received_date || null, posting_date: form.posting_date || null,
          ...(chosenBatch === null ? {} : { entry_batch_id: chosenBatch || null }),
          ...(poLinked ? {} : { goods_received_date: form.goods_received_date || null }) },
        lines: toSalesLines(lines).map((l, index) => ({ ...l,
          fx_unit_price: foreign ? l.unit_price : null, po_line_id: form.po_id ? lines[index].poLineId : null, expense_account_id: lines[index].accountId ?? null, analytics: lines[index].analytics })),
        analytics: analyticsTouched ? analytics : undefined,
      });
      onClose();
    } catch {
      // Le refus est déjà affiché par le hook (toast) ; le formulaire reste ouvert pour corriger.
    }
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <SidePanelContent returnFocusRef={returnFocusRef} size="document">
        <DialogHeader>
          <DialogTitle className="text-sm">{edit ? tr("payables:transactions.edit_title", { number: edit.invoice_number }) : tr("payables:transactions.new_invoice")}</DialogTitle>
        </DialogHeader>
        <div className="max-w-full min-w-0 space-y-3">
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-invoice-field-1" className="text-xs">{tr("payables:transactions.supplier_required")}</Label>
              <select id="ap-invoice-field-1" disabled={suppliersQuery.isLoading || suppliersQuery.isError} className="max-w-full min-w-0 w-full h-11 sm:h-9 px-3 rounded-md border border-input bg-background text-sm" value={form.supplier_id} onChange={e => {
                const sup = (suppliers as any[]).find((s) => s.id === e.target.value);
                const cur = sup?.currency ?? "";
                setImportRequest(null);
                setLines((ls) => ls.map((l) => ({ ...l, poLineId: null })));
                setForm(f => ({ ...f, supplier_id: e.target.value, po_id: "", currency: edit ? f.currency : (cur && cur !== baseCurrency ? cur : ""),
                  withholding_rate_id: edit ? f.withholding_rate_id : (sup?.withholding_rate_id ?? "") }));
              }}>
                <option value="">{tr("payables:transactions.select")}</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {suppliersQuery.isError && <div role="alert" className="space-y-1 text-xs text-destructive">{tr("payables:transactions.suppliers_unavailable")}
                <Button type="button" size="sm" variant="outline" disabled={suppliersQuery.isFetching} onClick={() => void suppliersQuery.refetch()}>{tr("payables:transactions.retry")}</Button></div>}
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label className="text-xs" htmlFor="ap-po">{tr("payables:transactions.source_po")}</Label>
              <select id="ap-po" className="max-w-full min-w-0 w-full h-11 sm:h-9 px-3 rounded-md border border-input bg-background text-sm" value={form.po_id}
                onChange={e => {
                  const po = supplierOrders.find((p: any) => p.id === e.target.value);
                  setImportRequest(po && isPristineAPLines(lines) ? { poId: po.id, supplierId: form.supplier_id } : null);
                  setForm(f => ({ ...f, po_id: e.target.value, ...(po && !edit ? { currency: po.currency ?? "", exchange_rate: "" } : {}) }));
                  setLines((ls) => ls.map((l) => ({ ...l, poLineId: null })));
                }} disabled={!form.supplier_id}>
                <option value="">{form.supplier_id ? (supplierOrders.length ? tr("payables:transactions.none") : tr("payables:transactions.no_supplier_po")) : tr("payables:transactions.choose_supplier_first")}</option>
                {supplierOrders.map((p) => <option key={p.id} value={p.id}>{p.po_number} · {dateFr(p.order_date)} · {fmt(Number(p.total))} {baseCurrency}</option>)}
              </select>
            </div>
          </div>
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-invoice-field-2" className="text-xs">{tr("payables:transactions.invoice_no")}</Label>
              <Input id="ap-invoice-field-2" aria-required="true" placeholder={tr("payables:transactions.supplier_number")} className="h-11 sm:h-8 text-base sm:text-xs" value={form.invoice_number} onChange={e => setForm(f => ({ ...f, invoice_number: e.target.value }))} />
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-invoice-field-3" className="text-xs">{tr("payables:transactions.col_date")}</Label>
              <Input id="ap-invoice-field-3" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={form.invoice_date} onChange={e => setForm(f => ({ ...f, invoice_date: e.target.value }))} />
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-invoice-field-4" className="text-xs">{tr("payables:transactions.col_due")}</Label>
              <Input id="ap-invoice-field-4" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={dueDate} onChange={e => setDueDateOverride(e.target.value)} />
              <p className="text-[11px] text-muted-foreground" data-testid="ap-due-date-basis">{dueDateOverride === null
                ? [TERMS_DATE_BASIS_LABELS[termsBasis],
                  termsBasis === "goods_received" && acceptanceDays > 0 ? tr("payables:transactions.acceptance_days", { count: acceptanceDays }) : null,
                  paymentTerm ? paymentTerm.label : tr("payables:transactions.terms_days", { count: supplier?.payment_terms ?? 30 })].filter(Boolean).join(" + ")
                  + (terms.provisional ? " " + (poLinked ? tr("payables:transactions.provisional_po") : tr("payables:transactions.provisional_none")) : "")
                : tr("payables:transactions.custom_due")}</p>
              {dueDateOverride !== null && <Button type="button" size="sm" variant="link" className="h-auto whitespace-normal px-0 text-xs" onClick={() => setDueDateOverride(null)}>{tr("payables:transactions.reset_terms")}</Button>}
              {dueDateOverride === null && schedule.length > 1 && <ul className="text-[11px] text-muted-foreground" data-testid="ap-term-schedule">
                {schedule.map((s, i) => <li key={i}>{tr("payables:payment_settings.schedule_line", { pct: formatNumber(s.percentage, { maximumFractionDigits: 4 }), date: dateFr(s.due) })}</li>)}</ul>}
            </div>
            {paymentTerms.length > 0 && <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-payment-term" className="text-xs">{tr("payables:payment_settings.term")}</Label>
              <select id="ap-payment-term" className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base sm:h-8 sm:text-xs" value={paymentTerm?.id ?? ""}
                onChange={e => { setForm(f => ({ ...f, payment_term_id: e.target.value })); setDueDateOverride(null); }}>
                {!paymentTerm && <option value="">{tr("payables:payment_settings.simple_delay")}</option>}
                {paymentTerms.filter((x) => x.is_active || x.id === paymentTerm?.id).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </div>}
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-posting-date" className="text-xs">{tr("payables:transactions.posting_date")}</Label>
              <Input id="ap-posting-date" type="date" min={form.invoice_date} className="h-11 sm:h-8 text-base sm:text-xs" value={form.posting_date || form.invoice_date}
                aria-describedby="ap-posting-date-help" onChange={e => setForm(f => ({ ...f, posting_date: e.target.value === f.invoice_date ? "" : e.target.value }))} />
              <p id="ap-posting-date-help" className="text-[11px] text-muted-foreground">{tr("payables:transactions.posting_date_help")}</p>
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-entry-batch" className="text-xs">{tr("payables:batches.field")}</Label>
              <select id="ap-entry-batch" className="w-full min-w-0 h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={entryBatch} onChange={(e) => setChosenBatch(e.target.value)}>
                <option value="">{tr("payables:batches.field_auto")}</option>
                {namedBatches.map((b) => <option key={b.id} value={b.id}>{b.batch_number} · {apBatchLabel(b)}</option>)}
              </select>
            </div>
            {termsBasis === "invoice_received" && (
              <div className="max-w-full min-w-0 space-y-1.5">
                <Label htmlFor="ap-invoice-received" className="text-xs">{tr("payables:transactions.invoice_received")}</Label>
                <Input id="ap-invoice-received" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={form.invoice_received_date} onChange={e => setForm(f => ({ ...f, invoice_received_date: e.target.value }))} />
              </div>
            )}
            {termsBasis === "goods_received" && !poLinked && (
              <div className="max-w-full min-w-0 space-y-1.5">
                <Label htmlFor="ap-goods-received" className="text-xs">{tr("payables:transactions.goods_received")}</Label>
                <Input id="ap-goods-received" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={form.goods_received_date} onChange={e => setForm(f => ({ ...f, goods_received_date: e.target.value }))} />
              </div>
            )}
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label className="text-xs" htmlFor="ap-control">{tr("payables:transactions.control_total")}</Label>
              <Input id="ap-control" inputMode="decimal" className="h-11 sm:h-8 text-base sm:text-xs text-right" placeholder={tr("payables:transactions.control")} value={form.control_total} onChange={e => setForm(f => ({ ...f, control_total: e.target.value }))} />
            </div>
            <WithholdingSelect id="ap-withholding" value={form.withholding_rate_id} onChange={(v) => setForm((f) => ({ ...f, withholding_rate_id: v ?? "" }))} />
          </div>
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="ap-invoice-currency">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label className="text-xs" htmlFor="ap-currency">{tr("payables:transactions.currency")}</Label>
              <select id="ap-currency" className="max-w-full min-w-0 w-full h-11 sm:h-8 px-2 rounded-md border border-input bg-background text-base sm:text-xs"
                value={form.currency || baseCurrency} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value === baseCurrency ? "" : e.target.value }))}>
                {currencies.map((c) => <option key={c} value={c}>{c === baseCurrency ? tr("payables:transactions.company_currency", { currency: c }) : c}</option>)}
              </select>
            </div>
            {foreign && (
              <div className="max-w-full min-w-0 space-y-1.5">
                <Label className="text-xs" htmlFor="ap-rate">{tr("payables:transactions.rate_label", { currency: form.currency, base: baseCurrency })}</Label>
                <Input id="ap-rate" inputMode="decimal" className="h-11 sm:h-8 text-base sm:text-xs text-right" placeholder={tr("payables:transactions.rate_placeholder")}
                  value={form.exchange_rate} onChange={(e) => setForm((f) => ({ ...f, exchange_rate: e.target.value }))} />
              </div>
            )}
            {foreign && (
              <p className="col-span-1 sm:col-span-2 text-[11px] text-muted-foreground self-end">{tr("payables:transactions.fx_hint", { currency: form.currency, base: baseCurrency })}{approximateBaseTotal ? ` (≈ ${formatDecimalText(approximateBaseTotal)} ${baseCurrency})` : ""}</p>
            )}
          </div>
          {form.po_id && (
            <div className="max-w-full min-w-0 space-y-2 text-xs bg-muted/30 rounded p-2">
              {poLinesQuery.isError ? <div role="alert" className="space-y-1 text-destructive">{tr("payables:transactions.po_lines_unavailable")}
                <Button type="button" size="sm" variant="outline" disabled={loadingPO} onClick={() => void poLinesQuery.refetch()}>{tr("payables:transactions.retry")}</Button></div> : <>
                <p className="text-muted-foreground">{loadingPO ? tr("payables:transactions.loading_received") : tr("payables:transactions.po_summary", { lines: toInvoice.map((l) => tr("payables:transactions.to_invoice", { description: l.description, quantity: fmt(l.remaining) })).join(" · ") || tr("payables:transactions.nothing_to_invoice") })}</p>
                <p className="text-muted-foreground">{tr("payables:transactions.po_hint")}</p>
                <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-xs" disabled={loadingPO} onClick={reprendre}>{tr("payables:transactions.take_lines")}</Button>
              </>}
            </div>
          )}
          <div className="min-w-0 max-w-full"><CommercialLinesEditor priceContext={priceContext} lines={lines} onChange={(ls) => setLines(ls.map((l) => ({ ...l, poLineId: (l as APDraftLine).poLineId ?? null, analytics: (l as APDraftLine).analytics, accountId: (l as APDraftLine).accountId ?? null })))}
            taxCodes={taxCodes} testId="ap-invoice-lines" linePrefix="ap-invoice-line" /></div>
          <CommercialTotals priceContext={priceContext} lines={lines} taxCodes={taxCodes} />
          <AnalyticSelectors date={form.invoice_date} value={analytics} idPrefix="ap-invoice"
            onChange={(axis, value) => { setAnalyticsTouched(true); setAnalytics((a) => ({ ...a, [axis]: value })); }} />
          {form.po_id && !analyticsTouched && !edit && <p className="text-[11px] text-muted-foreground">{tr("payables:transactions.analytics_hint")}</p>}
          <LineAnalyticsEditor lines={lines} onChange={setLines} date={form.invoice_date} idPrefix="ap-invoice" />
          <LineAccountEditor lines={lines} onChange={setLines} idPrefix="ap-invoice" />
          {!controlOk && <p className="text-xs text-destructive" role="alert">{tr("payables:transactions.control_mismatch", { lines: formatDecimalText(totals.totalText), control: formatDecimalText(roundedControl), currency: foreign ? form.currency : baseCurrency })}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>{tr("payables:transactions.cancel")}</Button>
          <Button size="sm" className="text-xs" onClick={handleCreate} disabled={save.isPending || !loaded || suppliersQuery.isError || !!(form.po_id && (loadingPO || poLinesQuery.isError))}>
            {save.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : edit ? tr("payables:transactions.save") : tr("payables:transactions.create")}
          </Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

/* ──────── PAYMENT DIALOG ──────── */
/* ──────── SIDE PANEL ──────── */
function InvoicePanel({ inv, onClose, onCreatePayment, returnFocusRef, approvals, onEdit }: { inv: APInvoice; onClose: () => void; onCreatePayment: () => void; returnFocusRef: React.RefObject<HTMLButtonElement | null>; approvals: APInvoiceApproval[]; onEdit: (trigger: HTMLButtonElement) => void }) {
  const base = useBaseCurrency();
  const { data: apSettings } = useAPGeneralSettings();
  const fmtCurrency = (n: number) => `${fmt(n)} ${base}`;
  const outstanding = inv.total - inv.amount_paid;
  const { data: panelLines = [] } = useAPInvoiceLines(inv.id);
  const { data: access } = useMyAccess();
  const canPay = (access?.permissions ?? []).includes("ap.pay");
  const canCredit = (access?.permissions ?? []).includes("ap.credit_note");
  const [creditOpen, setCreditOpen] = useState(false);
  const creditTrigger = useRef<HTMLButtonElement | null>(null);
  const { data: postingDate } = useAPInvoicePostingDate(inv.id);
  return (
    <DocumentDrawer title={tr("payables:transactions.invoice_title", { number: inv.invoice_number })} description={inv.supplier?.name} status={<StatusBadge status={approvalType(inv.approval_status)} label={approvalLabel(inv.approval_status)} />} onClose={onClose} returnFocusRef={returnFocusRef} footer={<>

          {inv.approval_status === "approved" && canCredit && (
            <Button ref={creditTrigger} size="sm" variant="outline" className="text-xs" onClick={() => setCreditOpen(true)}>{tr("payables:transactions.create_credit")}</Button>
          )}
          <APCreditNoteDialog inv={inv} open={creditOpen} onClose={() => setCreditOpen(false)} returnFocusRef={creditTrigger} />

        </>}>

          <BusinessProcessGuide status={`${approvalLabel(inv.approval_status)} · ${statusLabel(inv.status)}`}
            next={inv.status === "cancelled" ? tr("payables:transactions.next_cancelled")
              : inv.status === "paid" ? tr("payables:transactions.next_paid")
              : inv.approval_status === "rejected" ? tr("payables:transactions.next_rejected")
                : ["draft", "pending"].includes(inv.approval_status) ? tr("payables:transactions.next_draft")
                  : inv.approval_status === "submitted" ? tr("payables:transactions.next_submitted")
                    : inv.approval_status === "approved" ? (canPay ? tr("payables:transactions.next_pay") : tr("payables:transactions.next_pay_other"))
                      : tr("payables:transactions.next_other")}
            action={["paid", "cancelled"].includes(inv.status) ? undefined : inv.approval_status === "approved"
              ? canPay && <Button size="sm" onClick={onCreatePayment}>{tr("payables:transactions.record_payment")}</Button>
              : <APInvoiceActions guidance inv={inv} approvals={approvals} onEdit={onEdit} />} />
          <DocumentDetail
            title={tr("payables:transactions.supplier_invoice_title", { number: inv.invoice_number })}
            attachments={{ docType: "ap_invoice", docId: inv.id }}
            fileName={documentFileName(`facture-fournisseur-${inv.invoice_number}`)}
            print={{ currency: (inv as any).currency ?? base, amountInWords: false, signatures: printSignatures(apSettings, "invoice") }}
            header={[
              [tr("payables:transactions.col_supplier"), (inv.supplier as any)?.legal_name || inv.supplier?.name], [tr("payables:transactions.col_status"), `${statusLabel(apEffectiveStatus(inv, todayIso()))} · ${approvalLabel(inv.approval_status)}`],
              [tr("payables:transactions.address"), [(inv.supplier as any)?.address, (inv.supplier as any)?.city, (inv.supplier as any)?.country].filter(Boolean).join(", ") || "—"],
              [tr("payables:transactions.tax_ids"), [(inv.supplier as any)?.tax_id, (inv.supplier as any)?.rccm].filter(Boolean).join(" · ") || "—"],
              [tr("payables:transactions.invoice_date"), dateFr(inv.invoice_date)], [tr("payables:transactions.col_due"), dateFr(inv.due_date)],
              ...(postingDate ? [[tr("payables:transactions.posting_date"), inv.approval_status === "approved" ? dateFr(postingDate) : tr("payables:transactions.posting_date_expected", { date: dateFr(postingDate) })] as [string, string]] : []),
              [tr("payables:transactions.terms_start"), (inv as any).due_date_manual ? tr("payables:transactions.due_entered")
                : `${isTermsDateBasis((inv as any).terms_date_basis) ? TERMS_DATE_BASIS_LABELS[(inv as any).terms_date_basis as keyof typeof TERMS_DATE_BASIS_LABELS] : TERMS_DATE_BASIS_LABELS.invoice} : ${dateFr((inv as any).terms_date ?? inv.invoice_date)}${(inv as any).terms_date_basis === "goods_received" && !(inv as any).goods_received_date ? tr("payables:transactions.provisional_suffix") : ""}`],
              ...(apInvoiceDaysOverdue(inv, todayIso()) > 0 ? [[tr("payables:transactions.late"), tr("payables:transactions.days_count", { count: apInvoiceDaysOverdue(inv, todayIso()) })] as [string, string]] : []),
              ...(inv.discount_pct ? [[tr("payables:payment_settings.discount"), tr("payables:payment_settings.discount_until", { pct: formatNumber(Number(inv.discount_pct)), date: dateFr(inv.discount_until!) })] as [string, string]] : []),
              ...(inv.match_waived_by ? [[tr("payables:transactions.variance_accepted"), `${inv.match_waived_at ? `${dateFr(inv.match_waived_at.slice(0, 10))} · ` : ""}${inv.match_waiver_reason ?? ""}`] as [string, string]] : []),
              ...((inv as any).currency ? [[tr("payables:transactions.currency_rate"), `${(inv as any).currency} · 1 ${(inv as any).currency} = ${formatNumber(Number((inv as any).exchange_rate), { maximumFractionDigits: 6 })} ${base}`] as [string, string]] : []),
            ]}
            columns={(inv as any).currency
              ? [{ label: tr("payables:transactions.line_label") }, { label: tr("payables:transactions.quantity"), align: "right" }, { label: tr("payables:transactions.unit_price_cur", { currency: (inv as any).currency }), align: "right" }, { label: tr("payables:transactions.net_cur", { currency: (inv as any).currency }), align: "right" }, { label: tr("payables:transactions.net_cur", { currency: base }), align: "right" }, { label: tr("payables:transactions.vat_cur", { currency: base }), align: "right" }]
              : [{ label: tr("payables:transactions.line_label") }, { label: tr("payables:transactions.quantity"), align: "right" }, { label: tr("payables:transactions.unit_price"), align: "right" }, { label: tr("payables:transactions.net"), align: "right" }, { label: tr("payables:transactions.vat"), align: "right" }]}
            rows={panelLines.map((l) => (inv as any).currency
              ? [l.description, measureLabel(l, fmt), fmt(Number((l as any).entry_unit_price ?? (l as any).fx_unit_price)), fmt(Number((l as any).fx_net_amount)), fmtCurrency(Number(l.net_amount)), fmtCurrency(Number(l.tax_amount))]
              : [l.description, measureLabel(l, fmt), fmt(Number((l as any).entry_unit_price ?? l.unit_price)), fmtCurrency(Number(l.net_amount)), fmtCurrency(Number(l.tax_amount))])}
            emptyLines={tr("payables:transactions.header_only")}
            footer={[
              [tr("payables:transactions.total_net"), fmtCurrency(inv.subtotal)], [tr("payables:transactions.vat_deductible"), fmtCurrency(inv.tax_amount)],
              [tr("payables:transactions.total_ttc"), fmtCurrency(inv.total), true],
              ...((inv as any).currency ? [[tr("payables:transactions.total_ttc_in", { currency: (inv as any).currency }), `${fmt(Number((inv as any).fx_total))} ${(inv as any).currency}`, true] as [string, string, boolean],
                [tr("payables:transactions.outstanding_in", { currency: (inv as any).currency }), `${fmt(Math.round(outstanding / Number((inv as any).exchange_rate) * 100) / 100)} ${(inv as any).currency}`] as [string, string]] : []),
              ...(Number((inv as any).withholding_amount) > 0 ? [[tr("payables:transactions.withholding_line", { rate: formatNumber(Number((inv as any).withholding_rate_pct)) }), fmtCurrency(Number((inv as any).withholding_amount))] as [string, string]] : []),
              [tr("payables:transactions.already_paid"), fmtCurrency(inv.amount_paid)],
              [tr("payables:transactions.outstanding"), fmtCurrency(outstanding), true],
            ]}
          />
          {!(inv as any).journal_entry_id && inv.entry_batch_id ? <APInvoiceEntryPreview batchId={inv.entry_batch_id} invoiceId={inv.id} /> : <JournalEntryPreview entryId={(inv as any).journal_entry_id} />}
          <InvoiceInstallments invoiceId={inv.id} />
          <APPriceVariances invoiceId={inv.id} money={fmtCurrency} />
          <APCreditNotesList invoiceId={inv.id} title={tr("payables:transactions.credits_on_invoice")} />
          <InvoiceSupplierCredits invoice={inv as any} canApply={canPay} />

      </DocumentDrawer>
  );
}

/* ──────── CYCLE DE VIE (V41) ──────── */
const apId = (i: APInvoice) => i.id;
/* ──────── ACTIONS GROUPÉES (factures fournisseurs) ──────── */
/** `onSubmit` et `extra` : dans un lot de saisie, la soumission rend un motif par facture et une facture change de lot. */
function APBulkBar({ sel, approvals, onSubmit, extra }: { sel: Selection<APInvoice>; approvals: APInvoiceApproval[]; onSubmit?: (ids: string[]) => void; extra?: React.ReactNode }) {
  const bulk = useBulkRun();
  const db = supabase as any;
  const docs = sel.chosen;
  const pendingOf = (id: string) => approvals.filter((a) => a.invoice_id === id && a.status === "pending").sort((a, b) => a.level_order - b.level_order)[0];
  const { data: access } = useMyAccess();
  const peutSaisir = (access?.permissions ?? []).includes("ap.invoice");
  const editables = peutSaisir ? docs.filter((d) => ["draft", "pending", "rejected"].includes(d.approval_status)).map((d) => d.id) : [];
  const aDecider = docs.filter((d) => d.approval_status === "submitted" && pendingOf(d.id)).map((d) => d.id);
  const invalidate = ["ap-invoices", "ap-invoice-approvals", "ap-aging", "journal-entries"];
  const go = async (ids: string[], question: string, done: string, run: (id: string) => Promise<void>) => {
    if (ids.length && (await appConfirm(question))) bulk.mutate({ ids, run, done, invalidate }, { onSuccess: sel.clear });
  };
  const rows = docs.map((d) => ({ numero: d.invoice_number, fournisseur: d.supplier?.name ?? "", date: d.invoice_date, echeance: d.due_date,
    total: Number(d.total), reste: Number(d.total) - Number(d.amount_paid), statut: statusLabel(d.status), approbation: approvalLabel(d.approval_status) }));
  return (
    <BulkBar count={docs.length} onClear={sel.clear} testId="bulk-bar-ap">
      <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportTable(f, rows, [
        { key: "numero", header: tr("payables:transactions.col_invoice_no") }, { key: "fournisseur", header: tr("payables:transactions.col_supplier") }, { key: "date", header: tr("payables:transactions.col_date") }, { key: "echeance", header: tr("payables:transactions.col_due") },
        { key: "total", header: tr("payables:transactions.total_ttc") }, { key: "reste", header: tr("payables:transactions.outstanding") }, { key: "statut", header: tr("payables:transactions.col_status") }, { key: "approbation", header: tr("payables:transactions.col_approval") },
      ], "factures-fournisseurs-selection", tr("payables:transactions.supplier_invoices"))}>{tr("payables:transactions.export")}</ExportMenu>
      <BulkButton count={editables.length} label={tr("payables:transactions.submit")} disabled={bulk.isPending}
        onClick={() => onSubmit ? onSubmit(editables) : go(editables, tr("payables:transactions.bulk_submit_q", { count: editables.length }), tr("payables:transactions.bulk_submitted"),
          async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/ap/invoices/${id}/submit`, {}); return; } check(await db.rpc("ap_invoice_submit", { _id: id })); })} />
      <BulkButton count={aDecider.length} label={tr("payables:transactions.approve_level")} disabled={bulk.isPending}
        onClick={() => go(aDecider, tr("payables:transactions.bulk_approve_q", { count: aDecider.length }), tr("payables:transactions.bulk_approved"),
          async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/ap/invoice-approvals/${pendingOf(id)!.id}/decision`, { approve: true, comment: "Approbation groupée" }); return; }
            check(await db.rpc("ap_invoice_decide", { _approval_id: pendingOf(id)!.id, _approve: true, _comment: "Approbation groupée" })); })} />
      {extra}
      <BulkButton count={editables.length} label={tr("payables:transactions.delete")} danger disabled={bulk.isPending}
        onClick={() => go(editables, tr("payables:transactions.bulk_delete_q", { count: editables.length }), tr("payables:transactions.bulk_deleted"), async (id) => {
          if (isApiEnabled()) { await apiDelete(`/api/v1/ap/invoices/${id}`); return; }
          const { data, error } = await db.from("ap_invoices").delete().eq("id", id).select("id");
          if (error) throw new Error(error.message);
          if (!data?.length) throw new Error(tr("payables:transactions.not_deletable"));
        })} />
    </BulkBar>
  );
}

// Brouillon / rejetée → Modifier, Soumettre, Supprimer ; soumise → niveau en cours, et pour un tiers
// habilité Approuver / Rejeter. La base applique paramètres, seuils, ordre et séparation des tâches.
function APInvoiceActions({ inv, approvals, onEdit, guidance = false }: { inv: APInvoice; approvals: APInvoiceApproval[]; onEdit: (trigger: HTMLButtonElement) => void; guidance?: boolean }) {
  const rejectTrigger = useRef<HTMLButtonElement | null>(null);
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const submit = useSubmitAPInvoice();
  const recall = useRecallAPInvoice();
  const waive = useWaiveAPMatch();
  const { data: settings } = useAPGeneralSettings();
  const decide = useDecideAPInvoice();
  const remove = useDeleteAPInvoiceDraft();
  const [rejet, setRejet] = useState(false);
  const [motif, setMotif] = useState("");
  const s = inv.approval_status;
  const isCreator = user?.id === inv.created_by;
  const pending = approvals.filter((a) => a.invoice_id === inv.id && a.status === "pending").sort((a, b) => a.level_order - b.level_order)[0];
  const { data: delegated } = useMyDelegatedApprovals();
  const nomMembre = useMemberName();
  const aSaisi = wroteDocument(settings?.approval_separation, user?.id, inv.created_by, inv.edited_by);
  const aModifie = !isCreator && aSaisi;
  const auNomDe = pending ? decisionAuthority({ userId: user?.id, permissions: access?.permissions ?? [], delegated, kind: "AP", level: pending.level_order,
    rule: settings?.approval_separation, author: inv.created_by, editors: inv.edited_by, steps: approvals.filter((a) => a.invoice_id === inv.id) }) : null;
  const peutDecider = auNomDe !== null;
  // Même droit que la base (V416) : sans lui, modifier, soumettre et supprimer seraient refusés.
  const peutSaisir = (access?.permissions ?? []).includes("ap.invoice");
  // Règle fixe de la base, indépendante du réglage : personne n'accepte l'écart de sa propre saisie.
  const peutAccepterEcart = guidance && !!inv.po_id && !inv.match_waived_by && settings?.three_way_match !== false
    && !wroteDocument("author_and_editors", user?.id, inv.created_by, inv.edited_by) && (access?.permissions ?? []).includes("procurement.3wm");
  const b = "h-7 text-[10px]";
  return (
    <>
      {peutAccepterEcart && (s === "draft" || s === "pending" || s === "rejected") && (
        <Button size="sm" variant="outline" className={b} disabled={waive.isPending}
          onClick={async () => { const r = await appPrompt(tr("payables:transactions.accept_variance_q")); if (r?.trim()) waive.mutate({ id: inv.id, reason: r.trim() }); }}>
          {tr("payables:transactions.accept_variance")}
        </Button>
      )}
      {peutSaisir && (s === "draft" || s === "pending" || s === "rejected") && (
        <>
          {(!guidance || s === "rejected") && <Button size="sm" variant={guidance ? "default" : "ghost"} className={b} onClick={event => onEdit(event.currentTarget)}>{guidance ? tr("payables:transactions.correct") : tr("payables:transactions.edit")}</Button>}
          {(!guidance || s !== "rejected") && <Button size="sm" variant={guidance ? "default" : "outline"} className={b} disabled={submit.isPending} onClick={() => submit.mutate(inv.id)}>{guidance ? tr("payables:transactions.submit_approval") : tr("payables:transactions.submit")}</Button>}
          {!guidance && <Button size="sm" variant="ghost" className={`${b} text-destructive`} disabled={remove.isPending}
            onClick={async () => { if ((await appConfirm(tr("payables:transactions.delete_q")))) remove.mutate(inv.id); }}>{tr("payables:transactions.delete")}</Button>}
        </>
      )}
      {guidance && <BudgetOverrideAction docType="AP" doc={inv} editable={s === "draft" || s === "rejected"} />}
      {s === "submitted" && pending && (
        <>
          <span className="text-[10px] text-muted-foreground" data-testid="ap-approval-level">
            {pending.level_label}{isCreator ? tr("payables:transactions.you_author") : aModifie ? tr("payables:transactions.you_edited") : ""}
            {peutDecider && auNomDe !== user?.id ? tr("payables:transactions.on_behalf_of", { name: nomMembre(auNomDe) }) : ""}
          </span>
          {isCreator && <Button size="sm" variant="outline" className={b} disabled={recall.isPending}
            onClick={async () => { if (await appConfirm(tr("payables:transactions.recall_q"))) recall.mutate(inv.id); }}>{tr("payables:transactions.recall")}</Button>}
          {peutDecider && (
            <>
              <Button size="sm" variant={guidance ? "default" : "outline"} className={guidance ? b : `${b} text-success`} disabled={decide.isPending}
                onClick={() => decide.mutate({ approvalId: pending.id, approve: true })}>
                <CheckCircle className="w-3 h-3 mr-1" /> {tr("payables:transactions.approve")}
              </Button>
              {!guidance && <Button ref={rejectTrigger} size="sm" variant="ghost" className={`${b} text-destructive`} onClick={() => { setMotif(""); setRejet(true); }}>{tr("payables:transactions.reject")}</Button>}
            </>
          )}
        </>
      )}
      <Dialog open={rejet} onOpenChange={setRejet}>
        <DialogContent returnFocusRef={rejectTrigger} className="max-w-md">
          <DialogHeader><DialogTitle className="text-sm">{tr("payables:transactions.reject_title", { number: inv.invoice_number })}</DialogTitle></DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="ap-reject-reason">{tr("payables:transactions.reason_required")}</Label>
            <Input id="ap-reject-reason" value={motif} onChange={(e) => setMotif(e.target.value)} />
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setRejet(false)}>{tr("payables:transactions.back")}</Button>
            <Button size="sm" variant="destructive" disabled={!motif.trim() || decide.isPending}
              onClick={() => pending && decide.mutate({ approvalId: pending.id, approve: false, comment: motif.trim() }, { onSuccess: () => setRejet(false) })}>
              {tr("payables:transactions.reject")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ──────── MAIN ──────── */
/* ──────── AVANCES ET AVOIRS : listes, remboursement, avoir sans facture ──────── */
function SupplierCreditsTab({ view }: { view: "advances" | "credit-notes" }) {
  const { data: access } = useMyAccess();
  const can = (p: string) => (access?.permissions ?? []).includes(p);
  const [refund, setRefund] = useState<SupplierCredit | null>(null);
  const [direct, setDirect] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const open = (c: SupplierCredit, el: HTMLElement) => { trigger.current = el; setRefund(c); };
  return (
    <div className="space-y-3">
      {view === "advances"
        ? <SupplierAdvancesList onRefund={can("ap.refund") ? (a, el) => open({ kind: "advance", id: a.id, number: a.advance_number, supplier_id: a.supplier_id, supplier_name: a.supplier_name ?? "", date: a.paid_date, available: Number(a.available), currency: a.currency, exchange_rate: a.exchange_rate }, el) : undefined} />
        : <>
          {can("ap.credit_note") && <div className="flex justify-end"><Button size="sm" className="text-xs max-sm:min-h-11" onClick={(e) => { trigger.current = e.currentTarget; setDirect(true); }}>{tr("payables:credits.direct")}</Button></div>}
          <APCreditNotesList onRefund={can("ap.refund") ? (c, el) => open({ kind: "credit_note", id: c.id, number: c.credit_note_number, supplier_id: c.supplier_id, supplier_name: c.supplier_name, date: c.credit_date,
            available: Math.round((c.total - c.amount_allocated - c.amount_refunded) * 100) / 100, currency: c.currency, exchange_rate: c.exchange_rate }, el) : undefined} />
        </>}
      {refund && <RefundSupplierCreditDialog credit={refund} onClose={() => setRefund(null)} returnFocusRef={trigger} />}
      {direct && <SupplierCreditNoteDialog onClose={() => setDirect(false)} returnFocusRef={trigger} />}
    </div>
  );
}

/* ──────── RÈGLEMENTS (onglet) ──────── */
const METHOD_LABELS = lazyValue((): Record<string, string> => ({ bank_transfer: tr("payables:transactions.method_bank_transfer"), cash: tr("payables:transactions.method_cash"),
  check: tr("payables:transactions.method_check"), mobile_money: tr("payables:transactions.method_mobile_money") }));

function PaymentsTab({ onOpenInvoice }: { onOpenInvoice: (invoiceId: string, trigger?: HTMLButtonElement) => void }) {
  const base = useBaseCurrency();
  const { data: apSettings } = useAPGeneralSettings();
  const fmtCurrency = (n: number) => `${fmt(n)} ${base}`;
  const qc = useQueryClient();
  const { data: access } = useMyAccess();
  const canReverse = (access?.permissions ?? []).includes("ap.reverse_payment");
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<any | null>(null);
  const reversalTrigger = useRef<HTMLButtonElement | null>(null);
  const [reason, setReason] = useState("");
  const { data: rows = [], isLoading } = useAPPayments();
  // Annulation d'un paiement : contre-passation motivée (V42, droit ap.reverse_payment).
  const reverse = useMutation({
    mutationFn: async ({ id, motif }: { id: string; motif: string }) => {
      if (isApiEnabled()) { await apiPost(`/api/v1/ap/payments/${id}/reversal`, { reason: motif, reversal_date: localIsoDate() }); return; }
      const { error } = await (supabase as any).rpc("reverse_settlement", { _payment_id: id, _reason: motif, _reversal_date: localIsoDate() });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of ["ap-payments", "ap-invoices"]) qc.invalidateQueries({ queryKey: [k] });
      invalidateTreasury(qc);
      toast.success(tr("payables:transactions.payment_reversed"));
      setTarget(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const reversed = new Set(rows.filter((r) => r.reversal_of).map((r) => r.reversal_of));
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => !q || `${r.reference ?? ""} ${r.invoice?.invoice_number ?? ""} ${r.invoice?.supplier?.name ?? ""}`.toLowerCase().includes(q));
  const stateOf = (r: any) => r.reversal_of ? tr("payables:transactions.reversal") : reversed.has(r.id) ? tr("payables:transactions.reversed") : tr("payables:transactions.recorded");
  const grid = useGrid<any>("ap-payments", [
    day("date", tr("payables:transactions.col_date"), (r) => r.payment_date),
    text("reference", tr("payables:transactions.col_reference"), (r) => r.reference, { kind: "primary" }),
    text("supplier", tr("payables:transactions.col_supplier"), (r) => r.invoice?.supplier?.name, { wide: true }),
    { key: "invoice", label: tr("payables:transactions.col_invoice"), wide: true, text: (r) => r.invoice?.invoice_number,
      cell: (r) => <Button type="button" variant="link" disabled={!r.ap_invoice_id} title={tr("payables:transactions.open_invoice")} className={cn(LINK, "font-mono")}
        onClick={event => { event.stopPropagation(); if (r.ap_invoice_id) onOpenInvoice(r.ap_invoice_id, event.currentTarget); }}>{r.invoice?.invoice_number ?? "—"}</Button> },
    text("method", tr("payables:transactions.col_method"), (r) => METHOD_LABELS[r.payment_method] ?? r.payment_method, { filter: "values" }),
    { ...amount<any>("amount", tr("payables:transactions.col_amount"), (r) => Number(r.amount)),
      cell: (r) => <span className={cn(Number(r.amount) < 0 && "text-destructive")}>{fmt(Number(r.amount))}</span> },
    { key: "state", label: tr("payables:transactions.col_state"), wide: true, filter: "values", cellClassName: "text-muted-foreground", text: stateOf,
      cell: (r) => <>{stateOf(r)}{r.reversal_of && r.reversal_reason ? ` · ${r.reversal_reason}` : ""}</> },
    { key: "actions", label: tr("payables:transactions.col_actions"), kind: "actions", pin: "end", cell: (r) => (
      <div className="flex flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
        {!r.reversal_of && <Button size="sm" variant="outline" className="h-11 text-[10px] md:h-6" data-testid="ap-payment-advice"
          aria-label={tr("payables:transactions.print_advice", { ref: r.reference || dateFr(r.payment_date) })} onClick={() => void exportDocument("pdf", paymentAdvice(r))}>{tr("payables:transactions.advice")}</Button>}
        {canReverse && !r.reversal_of && !reversed.has(r.id) && (
          <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" onClick={event => { reversalTrigger.current = event.currentTarget; setTarget(r); setReason(""); }}>{tr("payables:transactions.cancel")}</Button>
        )}
      </div>) },
  ], shown);
  const page = useLedgerPage(grid, q);
  const total = grid.rows.reduce((t, r) => t + Number(r.amount), 0);
  // Avis de paiement : un règlement = les paiements du même fournisseur, même date, même mode et même référence
  // (record_settlement écrit une ligne par facture imputée, V36).
  const settlementKey = (r: any) => [r.invoice?.supplier?.name ?? "", r.payment_date, r.payment_method, r.reference ?? ""].join("|");
  const paymentAdvice = (r: any) => {
    const group = rows.filter((x) => !x.reversal_of && settlementKey(x) === settlementKey(r));
    const supplier = r.invoice?.supplier;
    const net = (x: any) => Number(x.cash_amount ?? Number(x.amount) - Number(x.withholding_amount ?? 0));
    const sum = (f: (x: any) => number) => Math.round(group.reduce((t, x) => t + f(x), 0) * 100) / 100;
    const title = tr("payables:transactions.advice_title", { ref: r.reference || dateFr(r.payment_date) });
    return {
      title, fileName: documentFileName(`${title} ${supplier?.name ?? ""}`),
      header: [[tr("payables:transactions.col_supplier"), supplier?.legal_name || supplier?.name || "—"], [tr("payables:transactions.payment_date"), dateFr(r.payment_date)],
        [tr("payables:transactions.payment_method"), METHOD_LABELS[r.payment_method] ?? r.payment_method], [tr("payables:transactions.col_reference"), r.reference || "—"]] as [string, string][],
      columns: [{ label: tr("payables:transactions.col_invoice") }, { label: tr("payables:transactions.invoice_date_long") }, { label: tr("payables:transactions.paid_cur", { currency: base }), align: "right" as const },
        { label: tr("payables:transactions.withholding_cur", { currency: base }), align: "right" as const }, { label: tr("payables:transactions.net_paid_cur", { currency: base }), align: "right" as const }],
      rows: group.map((x) => [x.invoice?.invoice_number ?? "—", x.invoice?.invoice_date ? dateFr(x.invoice.invoice_date) : "—",
        fmt(Number(x.amount)), fmt(Number(x.withholding_amount ?? 0)), fmt(net(x))]),
      footer: [[tr("payables:transactions.total_paid"), fmtCurrency(sum((x) => Number(x.amount)))], [tr("payables:transactions.withholdings"), fmtCurrency(sum((x) => Number(x.withholding_amount ?? 0)))],
        [tr("payables:transactions.net_disbursed"), fmtCurrency(sum(net)), true]] as [string, string, boolean?][],
      currency: base, amountInWords: false, bankDetails: false,
      notes: printNotes(apSettings, "payment_advice", tr("payables:transactions.advice_note")),
      signatures: printSignatures(apSettings, "payment_advice"),
    };
  };
  return (
    <div className="space-y-3">
      <div className="card-elevated p-3 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-0 basis-60">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input type="text" aria-label={tr("payables:transactions.search_payment")} placeholder={tr("payables:transactions.search_payment_ph")}
            className="w-full h-9 pl-9 pr-3 rounded-md border border-input bg-background text-sm" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <ExportMenu variant="outline" size="sm" className="text-xs gap-1.5" onPick={(f) => exportTable(f, grid.rows.map((r) => ({
          date: r.payment_date, reference: r.reference ?? "", fournisseur: r.invoice?.supplier?.name ?? "", facture: r.invoice?.invoice_number ?? "",
          montant: Number(r.amount), mode: METHOD_LABELS[r.payment_method] ?? r.payment_method,
          etat: stateOf(r),
        })), [{ key: "date", header: tr("payables:transactions.col_date") }, { key: "reference", header: tr("payables:transactions.col_reference") }, { key: "fournisseur", header: tr("payables:transactions.col_supplier") },
          { key: "facture", header: tr("payables:transactions.col_invoice") }, { key: "montant", header: tr("payables:transactions.col_amount") }, { key: "mode", header: tr("payables:transactions.col_method") }, { key: "etat", header: tr("payables:transactions.col_state") }], "paiements-fournisseurs")}>
          <Download className="w-3.5 h-3.5" /> {tr("payables:transactions.export")}
        </ExportMenu>
        <ClearGrid grid={grid} />
        <span className="text-xs text-muted-foreground ml-auto tabular-nums">{tr("payables:transactions.payments_count", { count: grid.rows.length, total: fmtCurrency(total) })}</span>
      </div>
      <div className="card-elevated min-w-0">
        <LedgerTable grid={grid} page={page} label={tr("payables:transactions.payments_table")} rowKey={(r) => r.id} rowTestId="ap-payment-row"
          onRow={(r) => { if (r.ap_invoice_id) onOpenInvoice(r.ap_invoice_id); }} empty={isLoading ? <Loading /> : tr("payables:transactions.no_payment")} />
        {grid.rows.length > 0 && <TotalBar testId="ap-payments-total" label={tr("payables:transactions.col_total")} values={[[tr("payables:transactions.col_amount"), fmtCurrency(total)]]} />}
      </div>
      <Dialog open={!!target} onOpenChange={(o) => { if (!o) setTarget(null); }}>
        <DialogContent returnFocusRef={reversalTrigger} className="max-w-md">
          <DialogHeader><DialogTitle className="text-sm">{tr("payables:transactions.cancel_payment_title", { ref: target?.reference || "" })}</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">{tr("payables:transactions.cancel_payment_hint")}</p>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="ap-reversal-reason">{tr("payables:transactions.reason_required")}</Label>
            <Input id="ap-reversal-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setTarget(null)}>{tr("payables:transactions.back")}</Button>
            <Button size="sm" variant="destructive" disabled={!reason.trim() || reverse.isPending}
              onClick={() => target && reverse.mutate({ id: target.id, motif: reason.trim() })}>{tr("payables:transactions.cancel_payment")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Échéances d'une facture (V625) : ce qui est dû, réglé et restant à chaque date. Une seule échéance se lit déjà dans l'en-tête. */
function InvoiceInstallments({ invoiceId }: { invoiceId: string }) {
  const { data: rows = [], error } = useInvoiceInstallments(invoiceId);
  if (error) return <p role="alert" className="text-xs text-destructive">{(error as Error).message}</p>;
  if (rows.length < 2) return null;
  return <section className="min-w-0 space-y-2" data-testid="ap-installments"><h3 className="text-xs font-semibold">{tr("payables:payment_settings.installments")}</h3>
    <LedgerList<Installment> id="ap-invoice-installments" rows={rows} rowKey={(r) => String(r.installment_no)} label={tr("payables:payment_settings.installments")} empty="" sortable={false}
      columns={[day("due", tr("payables:transactions.col_due"), (r) => r.due_date), amount("amount", tr("payables:transactions.col_amount"), (r) => Number(r.amount)),
        amount("settled", tr("payables:transactions.already_paid"), (r) => Number(r.settled)), amount("outstanding", tr("payables:transactions.col_remaining"), (r) => Number(r.outstanding))]} /></section>;
}

/* ──────── APPROBATIONS (onglet) : factures soumises, niveau en cours, historique ──────── */
function ApprovalsTab({ invoices, approvals, onOpenInvoice, onEdit }: {
  invoices: APInvoice[]; approvals: APInvoiceApproval[]; onOpenInvoice: (inv: APInvoice, trigger?: HTMLButtonElement) => void; onEdit: (inv: APInvoice, trigger: HTMLButtonElement) => void;
}) {
  const base = useBaseCurrency();
  const fmtCurrency = (n: number) => `${fmt(n)} ${base}`;
  const soumises = invoices.filter((i) => i.approval_status === "submitted");
  const nomMembre = useMemberName();
  const byId = new Map(invoices.map((i) => [i.id, i]));
  const decisions = approvals.filter((a) => a.status === "approved" || a.status === "rejected")
    .sort((a, b) => String(b.decided_at ?? "").localeCompare(String(a.decided_at ?? ""))).slice(0, 50);
  const STATUT: Record<string, string> = { approved: tr("payables:transactions.decision_approved"), rejected: tr("payables:transactions.decision_rejected") };
  return (
    <div className="space-y-4">
      <ApprovalDelegations />
      <div className="card-elevated min-w-0">
        <div className="px-4 py-2 border-b border-border text-xs font-semibold">{tr("payables:transactions.to_approve", { count: soumises.length })}</div>
        <LedgerList<APInvoice> id="ap-approvals" rows={soumises} rowKey={apId} rowTestId="ap-approval-row" label={tr("payables:transactions.to_approve_table")}
          empty={tr("payables:transactions.none_pending")} onRow={(inv) => onOpenInvoice(inv)}
          columns={[
            { key: "invoice", label: tr("payables:transactions.col_invoice"), kind: "primary", text: (inv) => inv.invoice_number,
              cell: (inv) => <Button type="button" variant="link" className={LINK} onClick={event => { event.stopPropagation(); onOpenInvoice(inv, event.currentTarget); }}>{inv.invoice_number}</Button> },
            text("supplier", tr("payables:transactions.col_supplier"), (inv) => inv.supplier?.name, { wide: true }),
            day("date", tr("payables:transactions.col_date"), (inv) => inv.invoice_date),
            amount("total", tr("payables:transactions.col_ttc"), (inv) => inv.total),
            { key: "actions", label: tr("payables:transactions.col_level_actions"), kind: "actions", pin: "end", cell: (inv) => (
              <div className="flex flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}><APInvoiceActions inv={inv} approvals={approvals} onEdit={trigger => onEdit(inv, trigger)} /></div>) },
          ]}
          total={(rows) => <TotalBar testId="ap-approvals-total" label={tr("payables:transactions.col_total")} values={[[tr("payables:transactions.col_ttc"), fmtCurrency(rows.reduce((s, inv) => s + inv.total, 0))]]} />} />
      </div>
      <div className="card-elevated min-w-0">
        <div className="px-4 py-2 border-b border-border text-xs font-semibold">{tr("payables:transactions.last_decisions")}</div>
        <LedgerList<APInvoiceApproval> id="ap-approval-decisions" rows={decisions} rowKey={(a) => a.id} label={tr("payables:transactions.decisions_table")}
          empty={tr("payables:transactions.no_decision")}
          columns={[
            text("invoice", tr("payables:transactions.col_invoice"), (a) => byId.get(a.invoice_id)?.invoice_number, { kind: "primary", cellClassName: "font-mono" }),
            text("level", tr("payables:transactions.col_level"), (a) => a.level_label, { filter: "values" }),
            text("by", tr("payables:transactions.col_decided_by"), (a) => nomMembre(a.decided_by) + (a.on_behalf_of ? tr("payables:transactions.on_behalf_of", { name: nomMembre(a.on_behalf_of) }) : "")),
            text("decision", tr("payables:transactions.col_decision"), (a) => STATUT[a.status] ?? a.status, { filter: "values" }),
            day("date", tr("payables:transactions.col_date"), (a) => (a.decided_at ? String(a.decided_at).slice(0, 10) : null)),
            { key: "comment", label: tr("payables:transactions.col_comment"), wide: true, cellClassName: "text-muted-foreground", text: (a) => a.comment, cell: (a) => a.comment ?? "" },
          ]} />
      </div>
    </div>
  );
}

const DEPOSITED: ["invoice"] = ["invoice"];

export default function APTransactions() {
  const { data: tenantId } = useTenantId();
  return <APTransactionsContent key={tenantId ?? "pending"} />;
}

function APTransactionsContent() {
  useTranslation(["payables", "maintenance"]);
  const base = useBaseCurrency();
  const fmtCurrency = (n: number) => `${fmt(n)} ${base}`;
  // La facture ouverte est dans l'adresse : une alerte, la fiche du fournisseur ou un rechargement la retrouvent.
  const [searchParams, setAddress] = useAddress();
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const openEditInvoice = (inv: APInvoice, trigger: HTMLButtonElement) => { editTrigger.current = trigger; setEditInv(inv); };
  const invoiceTrigger = useRef<HTMLButtonElement | null>(null);
  const createTrigger = useRef<HTMLButtonElement | null>(null);
  const settlementTrigger = useRef<HTMLButtonElement | null>(null);
  const advanceTrigger = useRef<HTMLButtonElement | null>(null);
  const openInvoice = (inv: APInvoice, trigger: HTMLButtonElement | null = null) => { invoiceTrigger.current = trigger; setAddress({ invoice: inv.id }); };
  const { data: invoices = [], isLoading, isFetching } = useAPInvoices();
  const selectedInv = invoices.find((i) => i.id === searchParams.get("invoice"));
  const { data: suppliers = [] } = useSuppliers();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [approvalFilter, setApprovalFilter] = useState("all");
  const [showFilters, setShowFilters] = useState(false);
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [paymentInv, setPaymentInv] = useState<APInvoice | null>(null);
  const [showCreateInvoice, setShowCreateInvoice] = useState(false);
  const [newInvoiceBatch, setNewInvoiceBatch] = useState<string>();
  const [editInv, setEditInv] = useState<APInvoice | null>(null);
  const TABS = ["invoices", "portal", "batches", "payments", "proposals", "credit-notes", "approvals", "opening", "posting"];
  const tab = TABS.includes(searchParams.get("tab") ?? "") ? searchParams.get("tab")! : "invoices";
  const { data: approvals = [] } = useAPInvoiceApprovals();
  const { data: myAccess } = useMyAccess();
  // V42 : un paiement demande le droit ap.pay (contrôlé en base).
  const canPay = (myAccess?.permissions ?? []).includes("ap.pay");
  // V627 : l'onglet n'existe que pour ceux qui préparent ou approuvent des paiements.
  const canProposals = canPay || (myAccess?.permissions ?? []).includes("ap.pay_approve");
  const portal = usePortalTab(DEPOSITED);
  const [advanceOpen, setAdvanceOpen] = useState(false);
  // Ligne de relevé envoyée par la trésorerie (V515, D4) : le règlement ou l'acompte s'ouvre prérempli.
  const fromBank = useMemo(() => readPrefill(searchParams), [searchParams]);
  const navigate = useNavigate();
  const bankAction = canPay ? fromBank?.action : undefined;
  const leaveBank = () => { if (fromBank) navigate(backToStatement(fromBank.prefill)); };
  const { data: suppliersForAdvance } = useSuppliers();

  const statusOptions = ["all", "draft", "open", "partially_paid", "paid", "overdue"];
  const approvalOptions = ["all", "pending", "approved", "rejected"];

  const filtered = invoices.filter(inv => {
    if (statusFilter !== "all" && apEffectiveStatus(inv, todayIso()) !== statusFilter) return false;
    if (approvalFilter !== "all" && inv.approval_status !== approvalFilter) return false;
    if (search && !inv.invoice_number.toLowerCase().includes(search.toLowerCase()) && !(inv.supplier?.name || "").toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });
  const selAP = useSelection<APInvoice>(filtered, apId);

  const effective = (i: APInvoice) => apEffectiveStatus(i, todayIso());
  const outstandingOf = (i: APInvoice) => i.total - i.amount_paid;
  const grid = useGrid<APInvoice>("ap-invoices", [
    { key: "select", label: tr("payables:transactions.col_selection"), kind: "selection", pin: "start",
      render: (inv) => <SelectCell sel={selAP} id={inv.id} label={tr("payables:transactions.select_row", { number: inv.invoice_number })} /> },
    { key: "number", label: tr("payables:transactions.col_invoice_no"), kind: "primary", cellClassName: "tabular-nums", text: (inv) => inv.invoice_number,
      cell: (inv) => <Button type="button" variant="link" className={LINK} onClick={event => { event.stopPropagation(); openInvoice(inv, event.currentTarget); }}>{inv.invoice_number}</Button> },
    text("supplier", tr("payables:transactions.col_supplier"), (inv) => inv.supplier?.name, { wide: true, cellClassName: "break-words" }),
    day("date", tr("payables:transactions.col_date"), (inv) => inv.invoice_date),
    day("due", tr("payables:transactions.col_due"), (inv) => inv.due_date),
    amount("total", tr("payables:transactions.col_total"), (inv) => inv.total),
    { ...amount<APInvoice>("remaining", tr("payables:transactions.col_remaining"), outstandingOf),
      cell: (inv) => <span className={cn("font-medium", outstandingOf(inv) === 0 && "text-success")}>{fmt(outstandingOf(inv))}</span> },
    { key: "status", label: tr("payables:transactions.col_status"), filter: "values", text: (inv) => statusLabel(effective(inv)),
      cell: (inv) => <StatusBadge status={statusType(effective(inv))} label={statusLabel(effective(inv))} /> },
    { key: "approval", label: tr("payables:transactions.col_approval"), filter: "values", text: (inv) => approvalLabel(inv.approval_status),
      cell: (inv) => <StatusBadge status={approvalType(inv.approval_status)} label={approvalLabel(inv.approval_status)} /> },
    { key: "actions", label: tr("payables:transactions.col_actions"), kind: "actions", pin: "end", cell: (inv) => (
      <div className="flex flex-wrap items-center gap-1 md:max-w-40" onClick={e => e.stopPropagation()}>
        <APInvoiceActions inv={inv} approvals={approvals} onEdit={trigger => openEditInvoice(inv, trigger)} />
        {inv.approval_status === "approved" && inv.status !== "paid" && canPay && (
          <Button size="sm" variant="outline" className="h-7 text-[10px]" onClick={event => { settlementTrigger.current = event.currentTarget; setPaymentInv(inv); setSettlementOpen(true); }}>
            <CreditCard className="w-3 h-3 mr-1" /> {tr("payables:transactions.pay")}
          </Button>
        )}
      </div>) },
  ], filtered);
  const page = useLedgerPage(grid, `${search}|${statusFilter}|${approvalFilter}`);
  // Une facture masquée par la recherche ou un filtre ne reste pas dans une action groupée.
  const { clear } = selAP, view = `${grid.filterKey}|${search}|${statusFilter}|${approvalFilter}`;
  useEffect(() => { clear(); }, [view, clear]);

  // Une facture non approuvée n'est pas encore une dette : même règle que la balance âgée et le tableau de bord.
  const totalPayable = grid.rows.filter(i => i.approval_status === "approved").reduce((s, i) => s + outstandingOf(i), 0);

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("payables:transactions.breadcrumb_purchasing"), href: "/" }, { label: tr("payables:transactions.breadcrumb_payables"), href: "/payables" }, { label: tr("payables:transactions.breadcrumb_transactions") }]} />

      <PageHeader title={tr("payables:transactions.title")} description={tr("payables:transactions.description")} actions={<>
          <Button size="sm" className="text-xs gap-1.5" onClick={(e) => { createTrigger.current = e.currentTarget; setNewInvoiceBatch(undefined); setShowCreateInvoice(true); }}><Plus className="w-3.5 h-3.5" /> {tr("payables:transactions.new_invoice")}</Button>
          {canPay && <Button variant="outline" size="sm" className="text-xs gap-1.5" onClick={event => { settlementTrigger.current = event.currentTarget; setPaymentInv(null); setSettlementOpen(true); }}><CreditCard className="w-3.5 h-3.5" /> {tr("payables:transactions.supplier_payment")}</Button>}
          {canPay && <Button ref={advanceTrigger} variant="outline" size="sm" className="text-xs gap-1.5" onClick={() => setAdvanceOpen(true)}>{tr("payables:transactions.supplier_advance")}</Button>}
          <SupplierAdvanceDialog open={advanceOpen || bankAction === "advance"} prefill={bankAction === "advance" ? fromBank?.prefill : undefined} onClose={() => { setAdvanceOpen(false); leaveBank(); }} suppliers={(suppliersForAdvance ?? []) as any[]} returnFocusRef={advanceTrigger} />
          <ExportMenu variant="outline" size="sm" className="text-xs gap-1.5" data-testid="btn-export-csv" onPick={(f) => exportTable(f,
            grid.rows.map(i => ({ numero: i.invoice_number, fournisseur: i.supplier?.name ?? "", date: i.invoice_date, echeance: i.due_date,
              ht: i.subtotal, tva: i.tax_amount, ttc: i.total, paye: i.amount_paid, reste: i.total - i.amount_paid, statut: statusLabel(apEffectiveStatus(i, todayIso())), approbation: approvalLabel(i.approval_status) })),
            [{ key: "numero", header: tr("payables:transactions.col_invoice_no") }, { key: "fournisseur", header: tr("payables:transactions.col_supplier") }, { key: "date", header: tr("payables:transactions.col_date") }, { key: "echeance", header: tr("payables:transactions.col_due") },
             { key: "ht", header: tr("payables:transactions.ht") }, { key: "tva", header: tr("payables:transactions.vat") }, { key: "ttc", header: tr("payables:transactions.col_ttc") }, { key: "paye", header: tr("payables:transactions.paid_col") }, { key: "reste", header: tr("payables:transactions.rest") },
             { key: "statut", header: tr("payables:transactions.col_status") }, { key: "approbation", header: tr("payables:transactions.col_approval") }], "factures-fournisseurs")}><Download className="w-3.5 h-3.5" /> {tr("payables:transactions.export")}</ExportMenu></>} />

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { key: "payable", label: tr("payables:transactions.outstanding"), value: fmtCurrency(totalPayable), color: "text-foreground" },
          { key: "waiting", label: tr("payables:transactions.kpi_waiting"), value: invoices.filter(i => i.approval_status === "submitted").length.toString(), color: "text-warning" },
          { key: "approved", label: tr("payables:transactions.kpi_approved"), value: invoices.filter(i => i.approval_status === "approved").length.toString(), color: "text-success" },
          { key: "paid", label: tr("payables:transactions.kpi_paid"), value: invoices.filter(i => i.status === "paid").length.toString(), color: "text-primary" },
        ].map(k => (
          <div key={k.key} className="bg-card rounded-lg border border-border p-3">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{k.label}</p>
            <p className={cn("text-xl font-semibold tabular-nums mt-1", k.color)}>{k.value}</p>
          </div>
        ))}
      </div>

      {/* Une pièce par onglet, comme Approvisionnement (standard de présentation des modules). */}
      <MissingDocument requested={searchParams.get("invoice")} found={!!selectedInv} reading={isLoading || isFetching} />
      <Tabs value={tab} onValueChange={(v) => setAddress({ tab: v, batch: null })}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="invoices">{tr("payables:transactions.tab_invoices", { count: invoices.length })}</TabsTrigger>
          {portal.visible && <TabsTrigger value="portal">{tr("payables:transactions.tab_deposited")}{portal.pending > 0 && ` (${portal.pending})`}</TabsTrigger>}
          <TabsTrigger value="batches">{tr("payables:batches.tab")}</TabsTrigger>
          <TabsTrigger value="payments">{tr("payables:transactions.tab_payments")}</TabsTrigger>
          {canProposals && <TabsTrigger value="proposals">{tr("payables:proposals.tab")}</TabsTrigger>}
          <TabsTrigger value="credit-notes">{tr("payables:transactions.tab_credits")}</TabsTrigger>
          <TabsTrigger value="approvals">{tr("payables:transactions.tab_approvals", { count: invoices.filter((i) => i.approval_status === "submitted").length })}</TabsTrigger>
          <TabsTrigger value="opening">{tr("payables:transactions.tab_opening")}</TabsTrigger>
          <TabsTrigger value="posting">{tr("payables:transactions.tab_posting")}</TabsTrigger>
        </TabsList>

        <TabsContent value="portal"><PortalSubmissions kinds={DEPOSITED} /></TabsContent>
        <TabsContent value="invoices" className="space-y-3">
      {/* Toolbar */}
      <div className="card-elevated p-3 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-0 basis-60">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input type="text" aria-label={tr("payables:transactions.search_invoice")} placeholder={tr("payables:transactions.search_invoice_ph")} className="w-full h-9 pl-9 pr-3 rounded-md border border-input bg-background text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Button variant="outline" type="button" onClick={() => setShowFilters(!showFilters)} className={cn("btn-outline text-xs flex items-center gap-1.5 px-3 py-2 rounded-md border border-input hover:bg-muted", showFilters && "bg-muted")}>
          <Filter className="w-3.5 h-3.5" /> {tr("payables:transactions.filters")}
        </Button>
        <ClearGrid grid={grid} />
        <span className="text-xs text-muted-foreground ml-auto tabular-nums">{tr("payables:transactions.invoices_count", { count: grid.rows.length, total: fmtCurrency(totalPayable) })}</span>
      </div>

      {showFilters && (
        <div className="card-elevated p-3 flex items-center gap-4 flex-wrap">
          <label className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{tr("payables:transactions.col_status")}</span>
            <select className="h-8 px-2 rounded border border-input bg-background text-xs" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              {statusOptions.map(s => <option key={s} value={s}>{s === "all" ? tr("payables:transactions.all") : statusLabel(s)}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{tr("payables:transactions.col_approval")}</span>
            <select className="h-8 px-2 rounded border border-input bg-background text-xs" value={approvalFilter} onChange={e => setApprovalFilter(e.target.value)}>
              {approvalOptions.map(s => <option key={s} value={s}>{s === "all" ? tr("payables:transactions.all") : approvalLabel(s)}</option>)}
            </select>
          </label>
        </div>
      )}

      {/* Data Table */}
      <div className="card-elevated min-w-0">
        <APBulkBar sel={selAP} approvals={approvals} />
        <LedgerTable grid={grid} page={page} label={tr("payables:transactions.supplier_invoices")} rowKey={apId} rowTestId="ap-invoice-row" onRow={(inv) => openInvoice(inv)}
          heads={{ select: <SelectAllHead sel={selAP} pageIds={grid.rows.map(apId)} label={tr("payables:transactions.select_all")} /> }}
          empty={isLoading ? <Loading /> : invoices.length === 0 ? tr("payables:transactions.empty") : tr("payables:transactions.no_result")} />
        {grid.rows.length > 0 && <TotalBar testId="ap-invoices-total" label={tr("payables:transactions.col_total")} values={[
          [tr("payables:transactions.total_ttc"), fmtCurrency(grid.rows.reduce((s, i) => s + i.total, 0))],
          [tr("payables:transactions.outstanding"), fmtCurrency(totalPayable)]]} />}
      </div>

        </TabsContent>

        <TabsContent value="batches">
          {isLoading ? <p role="status" className="p-4 text-sm text-muted-foreground">{tr("payables:batches.loading")}</p> : <APInvoiceBatches invoices={invoices} canWrite={(myAccess?.permissions ?? []).includes("ap.invoice")}
            openBatchId={searchParams.get("batch")} onOpenInvoice={openInvoice}
            onOpenBatch={(id) => setAddress({ batch: id ?? null })}
            onNewInvoice={(b, trigger) => { createTrigger.current = trigger; setNewInvoiceBatch(b.auto_period ? undefined : b.id); setShowCreateInvoice(true); }}
            bulkBar={(sel, submit, extra) => <APBulkBar sel={sel} approvals={approvals} onSubmit={submit} extra={extra} />} />}
        </TabsContent>

        <TabsContent value="payments" className="space-y-3">
          <PaymentsTab onOpenInvoice={(id, trigger) => { const inv = invoices.find((i) => i.id === id); if (inv) openInvoice(inv, trigger); }} />
          <h3 className="text-xs font-semibold text-foreground pt-2">{tr("payables:transactions.advances")}</h3>
          <SupplierCreditsTab view="advances" />
        </TabsContent>

        <TabsContent value="proposals">{canProposals && <PaymentProposals />}</TabsContent>

        <TabsContent value="credit-notes">
          <div className="rounded-md border border-border bg-card p-4">
            <SupplierCreditsTab view="credit-notes" />
          </div>
        </TabsContent>

        <TabsContent value="approvals">
          <ApprovalsTab invoices={invoices} approvals={approvals} onOpenInvoice={openInvoice} onEdit={openEditInvoice} />
        </TabsContent>

        <TabsContent value="opening">
          <APOpeningBalances />
        </TabsContent>

        <TabsContent value="posting" className="space-y-4">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">{tr("payables:transactions.posting_title")}</h2>
          </div>
          <GLPostingKPIsLive module="AP" />
          <GLBatchHistoryLive module="AP" />
        </TabsContent>
      </Tabs>

      {/* Dialogs */}
      {showCreateInvoice && <CreateInvoiceDialog batchId={newInvoiceBatch} returnFocusRef={createTrigger} open onClose={() => setShowCreateInvoice(false)} />}
      {editInv && <CreateInvoiceDialog returnFocusRef={editTrigger} open edit={editInv} onClose={() => setEditInv(null)} />}

      {selectedInv && (
        <InvoicePanel
          returnFocusRef={invoiceTrigger}
          approvals={approvals}
          onEdit={trigger => openEditInvoice(selectedInv, trigger)}
          inv={selectedInv}
          onClose={() => setAddress({ invoice: null })}
          onCreatePayment={() => { settlementTrigger.current = invoiceTrigger.current; invoiceTrigger.current = null; setPaymentInv(selectedInv); setSettlementOpen(true); setAddress({ invoice: null }); }}
        />
      )}

      <SettlementDialog
        returnFocusRef={settlementTrigger}
        kind="ap"
        open={settlementOpen || bankAction === "settlement"}
        prefill={bankAction === "settlement" ? fromBank?.prefill : undefined}
        onClose={() => { setSettlementOpen(false); setPaymentInv(null); leaveBank(); }}
        parties={suppliers}
        invoices={invoices}
        initialPartyId={paymentInv?.supplier_id}
        initialInvoiceId={paymentInv?.id}
      />
    </PageShell>
  );
}
