import { useDocumentPriceContext } from "@/hooks/use-document-item-price";
import { appConfirm } from "@/lib/app-dialogs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { DocumentDrawer } from "@/components/DocumentDrawer";
import { BusinessProcessGuide } from "@/components/BusinessProcessGuide";
import { InvoiceSupplierAdvances, SupplierAdvanceDialog, SupplierAdvancesList } from "@/components/SupplierAdvances";
import { WithholdingSelect } from "@/components/Withholding";
import { APOpeningBalances } from "@/components/APOpeningBalances";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { exportToCSV } from "@/lib/csv-export";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, check, useBulkRun, useSelection, type Selection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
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
import { JournalEntryPreview } from "@/components/JournalEntryPreview";
import { APCreditNoteDialog, APCreditNotesList } from "@/components/SupplierReturns";
import { usePurchaseOrders } from "@/hooks/use-procurement-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";
import { useAPInvoiceLines, usePOLinesToInvoice, useSaveAPInvoiceWithLines, type POLineToInvoice } from "@/hooks/use-ap-invoice-lines";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { decimalPrice, decimalWireValue, documentPricesReady, invoicePriceFromOrder, restorePriceSnapshot, storedDocumentQuantity, type PriceContext } from "@/lib/document-item-price";
import { apDueDate, isPristineAPLines, apTermsDate, resolveTermsDateBasis, TERMS_DATE_BASIS_LABELS, apEffectiveStatus, apInvoiceDaysOverdue, isTermsDateBasis } from "@/lib/ap-invoice-defaults";
import { useTenantId } from "@/hooks/use-tenant";
import { CommercialLinesEditor, CommercialTotals, toSalesLines } from "@/components/CommercialLinesEditor";
import { multiplyDecimalText } from "@/lib/decimal-text";
import { formatDecimalText } from "@/lib/locale-format";
import { AnalyticSelectors } from "@/components/AnalyticSelectors";
import { useDocumentAnalytics, useLineAnalytics, type LineAnalytics } from "@/hooks/use-document-analytics";
import { LineAnalyticsEditor } from "@/components/LineAnalyticsEditor";
import { LineAccountEditor } from "@/components/LineAccountEditor";
import { emptyLine, invoiceTotals, type DraftLine } from "@/lib/invoice-lines";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { toast } from "sonner";
import {
  useAPInvoices, useSuppliers,
  useAPInvoiceApprovals, useSubmitAPInvoice, useDecideAPInvoice, useDeleteAPInvoiceDraft,
  type APInvoice, type APInvoiceApproval,
  useAPGeneralSettings,
} from "@/hooks/use-ap-data";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { apiDelete, apiGet, apiPost, isApiEnabled } from "@/api/client";


const financeMobileColumns = {
  "invoices": [
    {
      "label": "Sélection",
      "kind": "selection"
    },
    {
      "label": "N° facture",
      "kind": "primary"
    },
    {
      "label": "Fournisseur",
      "wide": true
    },
    {
      "label": "Date"
    },
    {
      "label": "Échéance"
    },
    {
      "label": "Total"
    },
    {
      "label": "Restant"
    },
    {
      "label": "Statut"
    },
    {
      "label": "Approbation"
    },
    {
      "label": "Actions",
      "kind": "actions"
    }
  ],
  "payments": [
    {
      "label": "Date"
    },
    {
      "label": "Référence",
      "kind": "primary"
    },
    {
      "label": "Fournisseur",
      "wide": true
    },
    {
      "label": "Facture",
      "wide": true
    },
    {
      "label": "Mode"
    },
    {
      "label": "Montant"
    },
    {
      "label": "État",
      "wide": true
    },
    {
      "label": "Actions",
      "kind": "actions"
    }
  ],
  "pending": [
    {
      "label": "Facture",
      "kind": "primary"
    },
    {
      "label": "Fournisseur",
      "wide": true
    },
    {
      "label": "Date"
    },
    {
      "label": "TTC"
    },
    {
      "label": "Niveau et actions",
      "kind": "actions"
    }
  ],
  "decisions": [
    {
      "label": "Facture",
      "kind": "primary"
    },
    {
      "label": "Niveau"
    },
    {
      "label": "Décision"
    },
    {
      "label": "Date"
    },
    {
      "label": "Commentaire",
      "wide": true
    }
  ]
} satisfies Record<string, MobileTableColumn[]>;

const fmt = (n: number) => n.toLocaleString("fr-FR");
const todayIso = () => new Date().toISOString().slice(0, 10);

function statusLabel(s: string) {
  const map: Record<string, string> = { draft: "Brouillon", open: "À payer", partially_paid: "Partiellement réglée", paid: "Réglée", overdue: "En retard", cancelled: "Annulée" };
  return map[s] || s;
}
function statusType(s: string) {
  const map: Record<string, string> = { draft: "info", open: "info", partially_paid: "warning", paid: "success", overdue: "error" };
  return map[s] || "info";
}
function approvalLabel(s: string) {
  const map: Record<string, string> = { draft: "Brouillon", pending: "Brouillon", submitted: "Soumise", approved: "Approuvée", rejected: "Rejetée" };
  return map[s] || s;
}
function approvalType(s: string) {
  const map: Record<string, string> = { draft: "info", pending: "info", submitted: "warning", approved: "success", rejected: "error" };
  return map[s] || "info";
}

/* ──────── CREATE INVOICE DIALOG ──────── */
// Facture à lignes (V72) : lignes libres ou reprises de la commande (reçu non facturé, au prix commandé),
// pied calculé, montant TTC de contrôle (celui de la facture papier) vérifié à la soumission.
type APDraftLine = DraftLine & { poLineId: string | null; analytics?: LineAnalytics; accountId?: string | null };
const orderDraftLines = (rows: POLineToInvoice[], context: PriceContext): APDraftLine[] => rows.filter(line => line.remaining > 0).map(line => ({
  ...invoicePriceFromOrder(line, context), description: line.description, quantity: String(line.remaining),
  discountPct: "", taxCodeId: "", poLineId: line.po_line_id,
}));
function CreateInvoiceDialog({ open, onClose, edit, returnFocusRef }: { open: boolean; onClose: () => void; edit?: APInvoice; returnFocusRef?: React.RefObject<HTMLButtonElement | null> }) {
  const suppliersQuery = useSuppliers();
  const { data: suppliers = [] } = suppliersQuery;
  const { data: purchaseOrders = [] } = usePurchaseOrders();
  const { data: taxCodes = [] } = useTaxCodes();
  const { data: editLines = [], isFetched: linesLoaded } = useAPInvoiceLines(edit?.id ?? null);
  const save = useSaveAPInvoiceWithLines();
  const baseCurrency = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  const [form, setForm] = useState({
    currency: (edit as any)?.currency ?? "",
    exchange_rate: (edit as any)?.currency && (edit as any)?.exchange_rate != null ? String((edit as any).exchange_rate) : "",
    supplier_id: edit?.supplier_id ?? "",
    po_id: (edit as any)?.po_id ?? "",
    invoice_number: edit?.invoice_number ?? "",
    invoice_date: edit?.invoice_date ?? new Date().toISOString().split("T")[0],
    control_total: String(edit?.control_total_text ?? (edit as any)?.control_total ?? ""),
    withholding_rate_id: (edit as any)?.withholding_rate_id ?? "",
    invoice_received_date: (edit as any)?.invoice_received_date ?? "",
    goods_received_date: (edit as any)?.goods_received_date ?? "",
  });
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
  const termsInputs = [form.supplier_id, form.invoice_date, form.po_id, form.invoice_received_date, form.goods_received_date].join("|");
  const [initialTermsInputs] = useState(termsInputs);
  const storedDueDate = edit?.due_date && termsInputs === initialTermsInputs ? edit.due_date : null;
  const dueDate = dueDateOverride ?? storedDueDate ?? apDueDate(terms.termsDate, supplier?.payment_terms);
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
    setLines(editLines.length ? editLines.map((l) => {
      const quantity = storedDocumentQuantity(l);
      return { ...restorePriceSnapshot(l, { module: "ap", date: edit.invoice_date, supplierId: edit.supplier_id,
        currency: edit.currency || "" }, quantity), description: l.description, quantity,
        unitPrice: String(l.price_amount ?? l.currency_price_text ?? l.base_price_text ?? l.fx_unit_price ?? l.unit_price),
        discountPct: l.discount_pct ? String(l.discount_pct) : "", taxCodeId: l.tax_code_id ?? "", poLineId: l.po_line_id, accountId: l.expense_account_id ?? null };
    })
      // Facture saisie en en-tête seul avant V72 : reprise en une ligne.
      : [{ description: "Montant facturé", quantity: "1", unitPrice: String(edit.subtotal_text ?? edit.subtotal), discountPct: "", taxCodeId: "", poLineId: null }]);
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
    if (!open.length) { toast.error("Aucune quantité reçue non facturée sur cette commande"); return; }
    // Commande et facture dans la même devise (V126) : coût en devise repris, sinon coût converti de la commande.
    setImportRequest(null);
    setLines(orderDraftLines(open, priceContext));
  };

  const handleCreate = async () => {
    if (!form.supplier_id) { toast.error("Choisissez le fournisseur"); return; }
    if (!form.invoice_number.trim()) { toast.error("Saisissez le numéro inscrit sur la facture du fournisseur"); return; }
    if (!totals.allValid || !documentPricesReady(lines, priceContext)) { toast.error("Chaque ligne a un libellé, une quantité positive et un prix"); return; }
    if (foreign && rateN != null && (!Number.isFinite(rateN) || rateN <= 0)) { toast.error("Cours de la facture invalide"); return; }
    try {
      await save.mutateAsync({
        id: edit?.id,
        header: { supplier_id: form.supplier_id, po_id: form.po_id || null, invoice_number: form.invoice_number.trim(), invoice_date: form.invoice_date,
          due_date: dueDate, control_total: control, currency: foreign ? form.currency : null, exchange_rate: foreign ? rateN : null,
          withholding_rate_id: form.withholding_rate_id || null, due_date_manual: dueDateOverride !== null,
          invoice_received_date: form.invoice_received_date || null,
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
      <DialogContent returnFocusRef={returnFocusRef} className="min-w-0 max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{edit ? "Modifier la facture " + edit.invoice_number : "Nouvelle facture fournisseur"}</DialogTitle>
        </DialogHeader>
        <div className="max-w-full min-w-0 space-y-3">
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-invoice-field-1" className="text-xs">Fournisseur *</Label>
              <select id="ap-invoice-field-1" disabled={suppliersQuery.isLoading || suppliersQuery.isError} className="max-w-full min-w-0 w-full h-11 sm:h-9 px-3 rounded-md border border-input bg-background text-sm" value={form.supplier_id} onChange={e => {
                const sup = (suppliers as any[]).find((s) => s.id === e.target.value);
                const cur = sup?.currency ?? "";
                setImportRequest(null);
                setLines((ls) => ls.map((l) => ({ ...l, poLineId: null })));
                setForm(f => ({ ...f, supplier_id: e.target.value, po_id: "", currency: edit ? f.currency : (cur && cur !== baseCurrency ? cur : ""),
                  withholding_rate_id: edit ? f.withholding_rate_id : (sup?.withholding_rate_id ?? "") }));
              }}>
                <option value="">— Sélectionner —</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {suppliersQuery.isError && <div role="alert" className="space-y-1 text-xs text-destructive">Fournisseurs indisponibles.
                <Button type="button" size="sm" variant="outline" disabled={suppliersQuery.isFetching} onClick={() => void suppliersQuery.refetch()}>Réessayer</Button></div>}
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label className="text-xs" htmlFor="ap-po">Commande d'origine</Label>
              <select id="ap-po" className="max-w-full min-w-0 w-full h-11 sm:h-9 px-3 rounded-md border border-input bg-background text-sm" value={form.po_id}
                onChange={e => {
                  const po = supplierOrders.find((p: any) => p.id === e.target.value);
                  setImportRequest(po && isPristineAPLines(lines) ? { poId: po.id, supplierId: form.supplier_id } : null);
                  setForm(f => ({ ...f, po_id: e.target.value, ...(po && !edit ? { currency: po.currency ?? "", exchange_rate: "" } : {}) }));
                  setLines((ls) => ls.map((l) => ({ ...l, poLineId: null })));
                }} disabled={!form.supplier_id}>
                <option value="">{form.supplier_id ? (supplierOrders.length ? "— Aucune —" : "Aucune commande de ce fournisseur") : "Choisissez d'abord le fournisseur"}</option>
                {supplierOrders.map((p) => <option key={p.id} value={p.id}>{p.po_number} · {p.order_date} · {Number(p.total).toLocaleString("fr-FR")} {baseCurrency}</option>)}
              </select>
            </div>
          </div>
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-invoice-field-2" className="text-xs">N° Facture</Label>
              <Input id="ap-invoice-field-2" aria-required="true" placeholder="Numéro du fournisseur" className="h-11 sm:h-8 text-base sm:text-xs" value={form.invoice_number} onChange={e => setForm(f => ({ ...f, invoice_number: e.target.value }))} />
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-invoice-field-3" className="text-xs">Date</Label>
              <Input id="ap-invoice-field-3" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={form.invoice_date} onChange={e => setForm(f => ({ ...f, invoice_date: e.target.value }))} />
            </div>
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label htmlFor="ap-invoice-field-4" className="text-xs">Échéance</Label>
              <Input id="ap-invoice-field-4" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={dueDate} onChange={e => setDueDateOverride(e.target.value)} />
              <p className="text-[11px] text-muted-foreground" data-testid="ap-due-date-basis">{dueDateOverride === null
                ? `${TERMS_DATE_BASIS_LABELS[termsBasis]}${termsBasis === "goods_received" && acceptanceDays > 0 ? ` + ${acceptanceDays} j d'acceptation` : ""} + ${supplier?.payment_terms ?? 30} jour(s).${terms.provisional ? (poLinked ? " Provisoire : la dernière réception validée des lignes facturées sera retenue à l'enregistrement." : " Aucune réception saisie : départ provisoire à la date de facture.") : ""}`
                : "Échéance personnalisée conservée."}</p>
              {dueDateOverride !== null && <Button type="button" size="sm" variant="link" className="h-auto whitespace-normal px-0 text-xs" onClick={() => setDueDateOverride(null)}>Reprendre le délai fournisseur</Button>}
            </div>
            {termsBasis === "invoice_received" && (
              <div className="max-w-full min-w-0 space-y-1.5">
                <Label htmlFor="ap-invoice-received" className="text-xs">Réception de la facture</Label>
                <Input id="ap-invoice-received" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={form.invoice_received_date} onChange={e => setForm(f => ({ ...f, invoice_received_date: e.target.value }))} />
              </div>
            )}
            {termsBasis === "goods_received" && !poLinked && (
              <div className="max-w-full min-w-0 space-y-1.5">
                <Label htmlFor="ap-goods-received" className="text-xs">Réception des marchandises</Label>
                <Input id="ap-goods-received" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={form.goods_received_date} onChange={e => setForm(f => ({ ...f, goods_received_date: e.target.value }))} />
              </div>
            )}
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label className="text-xs" htmlFor="ap-control">Montant TTC de la facture</Label>
              <Input id="ap-control" inputMode="decimal" className="h-11 sm:h-8 text-base sm:text-xs text-right" placeholder="contrôle" value={form.control_total} onChange={e => setForm(f => ({ ...f, control_total: e.target.value }))} />
            </div>
            <WithholdingSelect id="ap-withholding" value={form.withholding_rate_id} onChange={(v) => setForm((f) => ({ ...f, withholding_rate_id: v ?? "" }))} />
          </div>
          <div className="max-w-full min-w-0 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="ap-invoice-currency">
            <div className="max-w-full min-w-0 space-y-1.5">
              <Label className="text-xs" htmlFor="ap-currency">Devise</Label>
              <select id="ap-currency" className="max-w-full min-w-0 w-full h-11 sm:h-8 px-2 rounded-md border border-input bg-background text-base sm:text-xs"
                value={form.currency || baseCurrency} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value === baseCurrency ? "" : e.target.value }))}>
                {currencies.map((c) => <option key={c} value={c}>{c === baseCurrency ? `${c} (devise de la société)` : c}</option>)}
              </select>
            </div>
            {foreign && (
              <div className="max-w-full min-w-0 space-y-1.5">
                <Label className="text-xs" htmlFor="ap-rate">Cours (1 {form.currency} en {baseCurrency})</Label>
                <Input id="ap-rate" inputMode="decimal" className="h-11 sm:h-8 text-base sm:text-xs text-right" placeholder="vide = cours du jour de la facture"
                  value={form.exchange_rate} onChange={(e) => setForm((f) => ({ ...f, exchange_rate: e.target.value }))} />
              </div>
            )}
            {foreign && (
              <p className="col-span-1 sm:col-span-2 text-[11px] text-muted-foreground self-end">Prix et montant TTC saisis en {form.currency}. Chaque ligne est convertie
                en {baseCurrency} au cours de la facture, figé à l'approbation{approximateBaseTotal ? ` (≈ ${formatDecimalText(approximateBaseTotal, "fr-FR")} ${baseCurrency})` : ""}.</p>
            )}
          </div>
          {form.po_id && (
            <div className="max-w-full min-w-0 space-y-2 text-xs bg-muted/30 rounded p-2">
              {poLinesQuery.isError ? <div role="alert" className="space-y-1 text-destructive">Lignes de commande indisponibles.
                <Button type="button" size="sm" variant="outline" disabled={loadingPO} onClick={() => void poLinesQuery.refetch()}>Réessayer</Button></div> : <>
                <p className="text-muted-foreground">{loadingPO ? "Chargement des lignes reçues…" : `Commande : ${toInvoice.map((l) => `${l.description} ${fmt(l.remaining)} à facturer`).join(" · ") || "Aucune quantité reçue non facturée."}`}</p>
                <p className="text-muted-foreground">Une facture vide reprend automatiquement les quantités reçues non facturées et leurs prix. Les lignes déjà modifiées sont conservées. Vérifiez la TVA et la référence de la facture fournisseur.</p>
                <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-xs" disabled={loadingPO} onClick={reprendre}>Reprendre les lignes reçues non facturées</Button>
              </>}
            </div>
          )}
          <div className="min-w-0 max-w-full"><CommercialLinesEditor priceContext={priceContext} lines={lines} onChange={(ls) => setLines(ls.map((l) => ({ ...l, poLineId: (l as APDraftLine).poLineId ?? null, analytics: (l as APDraftLine).analytics, accountId: (l as APDraftLine).accountId ?? null })))}
            taxCodes={taxCodes} testId="ap-invoice-lines" linePrefix="ap-invoice-line" /></div>
          <CommercialTotals priceContext={priceContext} lines={lines} taxCodes={taxCodes} />
          <AnalyticSelectors date={form.invoice_date} value={analytics} idPrefix="ap-invoice"
            onChange={(axis, value) => { setAnalyticsTouched(true); setAnalytics((a) => ({ ...a, [axis]: value })); }} />
          {form.po_id && !analyticsTouched && !edit && <p className="text-[11px] text-muted-foreground">Sans choix, les sections analytiques de la commande (en-tête et lignes) sont reprises.</p>}
          <LineAnalyticsEditor lines={lines} onChange={setLines} date={form.invoice_date} idPrefix="ap-invoice" />
          <LineAccountEditor lines={lines} onChange={setLines} idPrefix="ap-invoice" />
          {!controlOk && <p className="text-xs text-destructive" role="alert">Le total des lignes ({formatDecimalText(totals.totalText, "fr-FR")} {foreign ? form.currency : baseCurrency}) diffère du montant TTC de la facture ({formatDecimalText(roundedControl, "fr-FR")} {foreign ? form.currency : baseCurrency}).</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>Annuler</Button>
          <Button size="sm" className="text-xs" onClick={handleCreate} disabled={save.isPending || !loaded || suppliersQuery.isError || !!(form.po_id && (loadingPO || poLinesQuery.isError))}>
            {save.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : edit ? "Enregistrer" : "Créer"}
          </Button>
        </DialogFooter>
      </DialogContent>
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
  return (
    <DocumentDrawer title={`Facture ${inv.invoice_number}`} description={inv.supplier?.name} status={<StatusBadge status={approvalType(inv.approval_status)} label={approvalLabel(inv.approval_status)} />} onClose={onClose} returnFocusRef={returnFocusRef} footer={<>

          {inv.approval_status === "approved" && canCredit && (
            <Button ref={creditTrigger} size="sm" variant="outline" className="text-xs" onClick={() => setCreditOpen(true)}>Créer un avoir</Button>
          )}
          <APCreditNoteDialog inv={inv} open={creditOpen} onClose={() => setCreditOpen(false)} returnFocusRef={creditTrigger} />

        </>}>

          <BusinessProcessGuide status={`${approvalLabel(inv.approval_status)} · ${statusLabel(inv.status)}`}
            next={inv.status === "cancelled" ? "Aucune action de progression n'est attendue pour cette facture annulée."
              : inv.status === "paid" ? "Cette facture est réglée ; ses règlements restent consultables."
              : inv.approval_status === "rejected" ? "Corrigez la facture avant de la soumettre à nouveau."
                : ["draft", "pending"].includes(inv.approval_status) ? "Vérifiez la facture et sa commande d'origine, puis soumettez-la à l'approbation."
                  : inv.approval_status === "submitted" ? "La facture attend la décision du niveau d'approbation en cours."
                    : inv.approval_status === "approved" ? (canPay ? "Enregistrez le règlement effectué au fournisseur." : "Un utilisateur habilité peut enregistrer le règlement.")
                      : "Cette facture reste consultable avec ses documents associés."}
            action={["paid", "cancelled"].includes(inv.status) ? undefined : inv.approval_status === "approved"
              ? canPay && <Button size="sm" onClick={onCreatePayment}>Enregistrer un règlement</Button>
              : <APInvoiceActions guidance inv={inv} approvals={approvals} onEdit={onEdit} />} />
          <DocumentDetail
            title={`Facture fournisseur ${inv.invoice_number}`}
            attachments={{ docType: "ap_invoice", docId: inv.id }}
            fileName={documentFileName(`facture-fournisseur-${inv.invoice_number}`)}
            print={{ currency: (inv as any).currency ?? base, amountInWords: false, signatures: printSignatures(apSettings, "invoice") }}
            header={[
              ["Fournisseur", (inv.supplier as any)?.legal_name || inv.supplier?.name], ["Statut", `${statusLabel(apEffectiveStatus(inv, todayIso()))} · ${approvalLabel(inv.approval_status)}`],
              ["Adresse", [(inv.supplier as any)?.address, (inv.supplier as any)?.city, (inv.supplier as any)?.country].filter(Boolean).join(", ") || "—"],
              ["IFU / NIF · RCCM", [(inv.supplier as any)?.tax_id, (inv.supplier as any)?.rccm].filter(Boolean).join(" · ") || "—"],
              ["Date facture", inv.invoice_date], ["Échéance", inv.due_date],
              ["Départ du délai", (inv as any).due_date_manual ? "Échéance saisie"
                : `${isTermsDateBasis((inv as any).terms_date_basis) ? TERMS_DATE_BASIS_LABELS[(inv as any).terms_date_basis as keyof typeof TERMS_DATE_BASIS_LABELS] : "Date de la facture"} : ${(inv as any).terms_date ?? inv.invoice_date}${(inv as any).terms_date_basis === "goods_received" && !(inv as any).goods_received_date ? " (provisoire, aucune réception)" : ""}`],
              ...(apInvoiceDaysOverdue(inv, todayIso()) > 0 ? [["Retard", `${apInvoiceDaysOverdue(inv, todayIso())} jour(s)`] as [string, string]] : []),
              ...((inv as any).currency ? [["Devise et cours", `${(inv as any).currency} · 1 ${(inv as any).currency} = ${Number((inv as any).exchange_rate).toLocaleString("fr-FR", { maximumFractionDigits: 6 })} XOF`] as [string, string]] : []),
            ]}
            columns={(inv as any).currency
              ? [{ label: "Libellé" }, { label: "Quantité", align: "right" }, { label: `Prix unitaire (${(inv as any).currency})`, align: "right" }, { label: `Montant HT (${(inv as any).currency})`, align: "right" }, { label: "Montant HT (XOF)", align: "right" }, { label: "TVA (XOF)", align: "right" }]
              : [{ label: "Libellé" }, { label: "Quantité", align: "right" }, { label: "Prix unitaire", align: "right" }, { label: "Montant HT", align: "right" }, { label: "TVA", align: "right" }]}
            rows={panelLines.map((l) => (inv as any).currency
              ? [l.description, fmt(Number(l.quantity)), fmt(Number((l as any).fx_unit_price)), fmt(Number((l as any).fx_net_amount)), fmtCurrency(Number(l.net_amount)), fmtCurrency(Number(l.tax_amount))]
              : [l.description, fmt(Number(l.quantity)), fmt(Number(l.unit_price)), fmtCurrency(Number(l.net_amount)), fmtCurrency(Number(l.tax_amount))])}
            emptyLines="Facture saisie en en-tête seul (avant les factures à lignes)."
            footer={[
              ["Total HT", fmtCurrency(inv.subtotal)], ["TVA déductible", fmtCurrency(inv.tax_amount)],
              ["Total TTC", fmtCurrency(inv.total), true],
              ...((inv as any).currency ? [[`Total TTC en ${(inv as any).currency}`, `${fmt(Number((inv as any).fx_total))} ${(inv as any).currency}`, true] as [string, string, boolean],
                [`Reste à payer en ${(inv as any).currency}`, `${fmt(Math.round(outstanding / Number((inv as any).exchange_rate) * 100) / 100)} ${(inv as any).currency}`] as [string, string]] : []),
              ...(Number((inv as any).withholding_amount) > 0 ? [[`Retenue à la source (${Number((inv as any).withholding_rate_pct)} %), prélevée au paiement`, fmtCurrency(Number((inv as any).withholding_amount))] as [string, string]] : []),
              ["Déjà payé", fmtCurrency(inv.amount_paid)],
              ["Reste à payer", fmtCurrency(outstanding), true],
            ]}
          />
          <JournalEntryPreview entryId={(inv as any).journal_entry_id} />
          <APCreditNotesList invoiceId={inv.id} title="Avoirs sur cette facture" />
          <InvoiceSupplierAdvances invoice={inv as any} canApply={canPay} />

      </DocumentDrawer>
  );
}

/* ──────── CYCLE DE VIE (V41) ──────── */
const apId = (i: APInvoice) => i.id;
/* ──────── ACTIONS GROUPÉES (factures fournisseurs) ──────── */
function APBulkBar({ sel, approvals }: { sel: Selection<APInvoice>; approvals: APInvoiceApproval[] }) {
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
        { key: "numero", header: "N° facture" }, { key: "fournisseur", header: "Fournisseur" }, { key: "date", header: "Date" }, { key: "echeance", header: "Échéance" },
        { key: "total", header: "Total TTC" }, { key: "reste", header: "Reste à payer" }, { key: "statut", header: "Statut" }, { key: "approbation", header: "Approbation" },
      ], "factures-fournisseurs-selection", "Factures fournisseurs")}>Exporter</ExportMenu>
      <BulkButton count={editables.length} label="Soumettre" disabled={bulk.isPending}
        onClick={() => go(editables, `Soumettre ${editables.length} facture(s) à l'approbation ? (contrôles commande / réception appliqués à chacune)`, "facture(s) soumise(s)",
          async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/ap/invoices/${id}/submit`, {}); return; } check(await db.rpc("ap_invoice_submit", { _id: id })); })} />
      <BulkButton count={aDecider.length} label="Approuver le niveau en cours" disabled={bulk.isPending}
        onClick={() => go(aDecider, `Approuver le niveau en cours de ${aDecider.length} facture(s) ? (refusé pour vos propres factures et sans le droit du niveau)`, "approbation(s) enregistrée(s)",
          async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/ap/invoice-approvals/${pendingOf(id)!.id}/decision`, { approve: true, comment: "Approbation groupée" }); return; }
            check(await db.rpc("ap_invoice_decide", { _approval_id: pendingOf(id)!.id, _approve: true, _comment: "Approbation groupée" })); })} />
      <BulkButton count={editables.length} label="Supprimer" danger disabled={bulk.isPending}
        onClick={() => go(editables, `Supprimer ${editables.length} facture(s) non soumise(s) ?`, "facture(s) supprimée(s)", async (id) => {
          if (isApiEnabled()) { await apiDelete(`/api/v1/ap/invoices/${id}`); return; }
          const { data, error } = await db.from("ap_invoices").delete().eq("id", id).select("id");
          if (error) throw new Error(error.message);
          if (!data?.length) throw new Error("Facture introuvable ou non supprimable.");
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
  const decide = useDecideAPInvoice();
  const remove = useDeleteAPInvoiceDraft();
  const [rejet, setRejet] = useState(false);
  const [motif, setMotif] = useState("");
  const s = inv.approval_status;
  const isCreator = user?.id === inv.created_by;
  const pending = approvals.filter((a) => a.invoice_id === inv.id && a.status === "pending").sort((a, b) => a.level_order - b.level_order)[0];
  const dejaDecide = approvals.some((a) => a.invoice_id === inv.id && a.status === "approved" && a.decided_by === user?.id);
  const peutDecider = !!pending && !isCreator && !dejaDecide
    && (access?.permissions ?? []).includes(`ap.approve_l${Math.min(pending.level_order, 4)}`);
  // Même droit que la base (V416) : sans lui, modifier, soumettre et supprimer seraient refusés.
  const peutSaisir = (access?.permissions ?? []).includes("ap.invoice");
  const b = "h-7 text-[10px]";
  return (
    <>
      {peutSaisir && (s === "draft" || s === "pending" || s === "rejected") && (
        <>
          {(!guidance || s === "rejected") && <Button size="sm" variant={guidance ? "default" : "ghost"} className={b} onClick={event => onEdit(event.currentTarget)}>{guidance ? "Corriger la facture" : "Modifier"}</Button>}
          {(!guidance || s !== "rejected") && <Button size="sm" variant={guidance ? "default" : "outline"} className={b} disabled={submit.isPending} onClick={() => submit.mutate(inv.id)}>{guidance ? "Soumettre à l'approbation" : "Soumettre"}</Button>}
          {!guidance && <Button size="sm" variant="ghost" className={`${b} text-destructive`} disabled={remove.isPending}
            onClick={async () => { if ((await appConfirm("Supprimer cette facture ?"))) remove.mutate(inv.id); }}>Supprimer</Button>}
        </>
      )}
      {s === "submitted" && pending && (
        <>
          <span className="text-[10px] text-muted-foreground" data-testid="ap-approval-level">
            {pending.level_label}{isCreator ? " · vous êtes l'auteur" : ""}
          </span>
          {peutDecider && (
            <>
              <Button size="sm" variant={guidance ? "default" : "outline"} className={guidance ? b : `${b} text-success`} disabled={decide.isPending}
                onClick={() => decide.mutate({ approvalId: pending.id, approve: true })}>
                <CheckCircle className="w-3 h-3 mr-1" /> Approuver
              </Button>
              {!guidance && <Button ref={rejectTrigger} size="sm" variant="ghost" className={`${b} text-destructive`} onClick={() => { setMotif(""); setRejet(true); }}>Rejeter</Button>}
            </>
          )}
        </>
      )}
      <Dialog open={rejet} onOpenChange={setRejet}>
        <DialogContent returnFocusRef={rejectTrigger} className="max-w-md">
          <DialogHeader><DialogTitle className="text-sm">Rejeter la facture {inv.invoice_number}</DialogTitle></DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="ap-reject-reason">Motif (obligatoire)</Label>
            <Input id="ap-reject-reason" value={motif} onChange={(e) => setMotif(e.target.value)} />
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setRejet(false)}>Retour</Button>
            <Button size="sm" variant="destructive" disabled={!motif.trim() || decide.isPending}
              onClick={() => pending && decide.mutate({ approvalId: pending.id, approve: false, comment: motif.trim() }, { onSuccess: () => setRejet(false) })}>
              Rejeter
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ──────── MAIN ──────── */
/* ──────── RÈGLEMENTS (onglet) ──────── */
const METHOD_LABELS: Record<string, string> = { bank_transfer: "Virement", cash: "Espèces", check: "Chèque", mobile_money: "Mobile money" };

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
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["ap-payments", "all"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/ap/payments");
      const { data, error } = await (supabase as any).from("payments")
        .select("id, payment_date, amount, cash_amount, withholding_amount, currency, fx_amount, payment_method, reference, reversal_of, reversal_reason, ap_invoice_id, invoice:ap_invoices(invoice_number, invoice_date, supplier:suppliers(name, legal_name))")
        .eq("payment_type", "ap_payment").order("payment_date", { ascending: false }).order("created_at", { ascending: false }).limit(1000);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
  // Annulation d'un paiement : contre-passation motivée (V42, droit ap.reverse_payment).
  const reverse = useMutation({
    mutationFn: async ({ id, motif }: { id: string; motif: string }) => {
      if (isApiEnabled()) { await apiPost(`/api/v1/ap/payments/${id}/reversal`, { reason: motif, reversal_date: new Date().toISOString().split("T")[0] }); return; }
      const { error } = await (supabase as any).rpc("reverse_settlement", { _payment_id: id, _reason: motif, _reversal_date: new Date().toISOString().split("T")[0] });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of ["ap-payments", "ap-invoices"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success("Paiement annulé (écriture contre-passée)");
      setTarget(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const reversed = new Set(rows.filter((r) => r.reversal_of).map((r) => r.reversal_of));
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => !q || `${r.reference ?? ""} ${r.invoice?.invoice_number ?? ""} ${r.invoice?.supplier?.name ?? ""}`.toLowerCase().includes(q));
  const total = shown.reduce((t, r) => t + Number(r.amount), 0);
  // Avis de paiement : un règlement = les paiements du même fournisseur, même date, même mode et même référence
  // (record_settlement écrit une ligne par facture imputée, V36).
  const settlementKey = (r: any) => [r.invoice?.supplier?.name ?? "", r.payment_date, r.payment_method, r.reference ?? ""].join("|");
  const paymentAdvice = (r: any) => {
    const group = rows.filter((x) => !x.reversal_of && settlementKey(x) === settlementKey(r));
    const supplier = r.invoice?.supplier;
    const net = (x: any) => Number(x.cash_amount ?? Number(x.amount) - Number(x.withholding_amount ?? 0));
    const sum = (f: (x: any) => number) => Math.round(group.reduce((t, x) => t + f(x), 0) * 100) / 100;
    const title = `Avis de paiement ${r.reference || dateFr(r.payment_date)}`;
    return {
      title, fileName: documentFileName(`${title} ${supplier?.name ?? ""}`),
      header: [["Fournisseur", supplier?.legal_name || supplier?.name || "—"], ["Date du paiement", dateFr(r.payment_date)],
        ["Mode de règlement", METHOD_LABELS[r.payment_method] ?? r.payment_method], ["Référence", r.reference || "—"]] as [string, string][],
      columns: [{ label: "Facture" }, { label: "Date de la facture" }, { label: `Montant réglé (${base})`, align: "right" as const },
        { label: `Retenue à la source (${base})`, align: "right" as const }, { label: `Net payé (${base})`, align: "right" as const }],
      rows: group.map((x) => [x.invoice?.invoice_number ?? "—", x.invoice?.invoice_date ? dateFr(x.invoice.invoice_date) : "—",
        fmt(Number(x.amount)), fmt(Number(x.withholding_amount ?? 0)), fmt(net(x))]),
      footer: [["Total réglé", fmtCurrency(sum((x) => Number(x.amount)))], ["Retenues à la source", fmtCurrency(sum((x) => Number(x.withholding_amount ?? 0)))],
        ["Net décaissé", fmtCurrency(sum(net)), true]] as [string, string, boolean?][],
      currency: base, amountInWords: false, bankDetails: false,
      notes: printNotes(apSettings, "payment_advice", "Ce règlement solde, à hauteur des montants indiqués, les factures listées ci-dessus."),
      signatures: printSignatures(apSettings, "payment_advice"),
    };
  };
  return (
    <div className="space-y-3">
      <div className="card-elevated p-3 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-0 basis-60">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input type="text" aria-label="Rechercher un paiement" placeholder="Rechercher par référence, facture ou fournisseur..."
            className="w-full h-9 pl-9 pr-3 rounded-md border border-input bg-background text-sm" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <ExportMenu variant="outline" size="sm" className="text-xs gap-1.5" onPick={(f) => exportTable(f, shown.map((r) => ({
          date: r.payment_date, reference: r.reference ?? "", fournisseur: r.invoice?.supplier?.name ?? "", facture: r.invoice?.invoice_number ?? "",
          montant: Number(r.amount), mode: METHOD_LABELS[r.payment_method] ?? r.payment_method,
          etat: r.reversal_of ? "Annulation" : reversed.has(r.id) ? "Annulé" : "Enregistré",
        })), [{ key: "date", header: "Date" }, { key: "reference", header: "Référence" }, { key: "fournisseur", header: "Fournisseur" },
          { key: "facture", header: "Facture" }, { key: "montant", header: "Montant" }, { key: "mode", header: "Mode" }, { key: "etat", header: "État" }], "paiements-fournisseurs")}>
          <Download className="w-3.5 h-3.5" /> Exporter
        </ExportMenu>
        <span className="text-xs text-muted-foreground ml-auto tabular-nums">{shown.length} paiements · Net : {fmtCurrency(total)}</span>
      </div>
      <div className="card-elevated overflow-hidden">
        <div className="overflow-x-auto">
          <Table className="data-table" mobileColumns={financeMobileColumns.payments} aria-label="Paiements fournisseurs">
            <TableHeader><TableRow><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Date</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Référence</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Fournisseur</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Facture</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Mode</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case text-right">Montant</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">État</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case"/></TableRow></TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={8} className="max-md:border-b-0 px-4 py-2.5 text-center py-8"><Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></TableCell></TableRow>
              ) : shown.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="max-md:border-b-0 px-4 py-2.5 text-center py-8 text-muted-foreground">Aucun paiement</TableCell></TableRow>
              ) : shown.map((r) => (
                <TableRow key={r.id} data-testid="ap-payment-row" className="cursor-pointer" title="Ouvrir la facture" onClick={() => r.ap_invoice_id && onOpenInvoice(r.ap_invoice_id)}>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 tabular-nums md:whitespace-nowrap">{r.payment_date}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 md:whitespace-nowrap">{r.reference || "—"}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5"><span className="block md:max-w-64 md:truncate" title={r.invoice?.supplier?.name ?? "—"}>{r.invoice?.supplier?.name ?? "—"}</span></TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 font-mono"><Button type="button" variant="link" disabled={!r.ap_invoice_id} className="h-auto min-h-11 max-w-full md:min-h-0 md:whitespace-nowrap whitespace-normal break-words p-0 text-left font-mono" onClick={event => { event.stopPropagation(); if (r.ap_invoice_id) onOpenInvoice(r.ap_invoice_id, event.currentTarget); }}>{r.invoice?.invoice_number ?? "—"}</Button></TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5">{METHOD_LABELS[r.payment_method] ?? r.payment_method}</TableCell>
                  <TableCell className={cn("max-md:border-b-0 px-4 py-2.5", cn("text-right tabular-nums", Number(r.amount) < 0 && "text-destructive"))}>{fmt(Number(r.amount))}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 text-xs text-muted-foreground">{r.reversal_of ? `Annulation${r.reversal_reason ? ` · ${r.reversal_reason}` : ""}` : reversed.has(r.id) ? "Annulé" : "Enregistré"}</TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()} className="max-md:border-b-0 px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                    {!r.reversal_of && <Button size="sm" variant="outline" className="h-11 text-[10px] md:h-6" data-testid="ap-payment-advice"
                      aria-label={`Imprimer l'avis de paiement ${r.reference || r.payment_date}`} onClick={() => void exportDocument("pdf", paymentAdvice(r))}>Avis</Button>}
                    {canReverse && !r.reversal_of && !reversed.has(r.id) && (
                      <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" onClick={event => { reversalTrigger.current = event.currentTarget; setTarget(r); setReason(""); }}>Annuler</Button>
                    )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
      <Dialog open={!!target} onOpenChange={(o) => { if (!o) setTarget(null); }}>
        <DialogContent returnFocusRef={reversalTrigger} className="max-w-md">
          <DialogHeader><DialogTitle className="text-sm">Annuler le paiement {target?.reference || ""}</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">L'écriture fournisseur / banque est contre-passée et la facture redevient à payer. Le paiement d'origine reste visible.</p>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="ap-reversal-reason">Motif (obligatoire)</Label>
            <Input id="ap-reversal-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setTarget(null)}>Retour</Button>
            <Button size="sm" variant="destructive" disabled={!reason.trim() || reverse.isPending}
              onClick={() => target && reverse.mutate({ id: target.id, motif: reason.trim() })}>Annuler le paiement</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ──────── APPROBATIONS (onglet) : factures soumises, niveau en cours, historique ──────── */
function ApprovalsTab({ invoices, approvals, onOpenInvoice, onEdit }: {
  invoices: APInvoice[]; approvals: APInvoiceApproval[]; onOpenInvoice: (inv: APInvoice, trigger?: HTMLButtonElement) => void; onEdit: (inv: APInvoice, trigger: HTMLButtonElement) => void;
}) {
  const soumises = invoices.filter((i) => i.approval_status === "submitted");
  const byId = new Map(invoices.map((i) => [i.id, i]));
  const decisions = approvals.filter((a) => a.status === "approved" || a.status === "rejected")
    .sort((a, b) => String(b.decided_at ?? "").localeCompare(String(a.decided_at ?? ""))).slice(0, 50);
  const STATUT: Record<string, string> = { approved: "Approuvé", rejected: "Rejeté" };
  return (
    <div className="space-y-4">
      <div className="card-elevated overflow-hidden">
        <div className="px-4 py-2 border-b border-border text-xs font-semibold">À approuver ({soumises.length})</div>
        <div className="overflow-x-auto">
          <Table className="data-table" mobileColumns={financeMobileColumns.pending} aria-label="Factures à approuver">
            <TableHeader><TableRow><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Facture</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Fournisseur</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Date</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case text-right">TTC</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Niveau et actions</TableHead></TableRow></TableHeader>
            <TableBody>
              {soumises.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="max-md:border-b-0 px-4 py-2.5 text-center py-6 text-muted-foreground">Aucune facture en attente d'approbation</TableCell></TableRow>
              ) : soumises.map((inv) => (
                <TableRow key={inv.id} data-testid="ap-approval-row" className="cursor-pointer" onClick={() => onOpenInvoice(inv)}>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 font-mono"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full md:min-h-0 md:whitespace-nowrap whitespace-normal break-words p-0 text-left font-medium" onClick={event => { event.stopPropagation(); onOpenInvoice(inv, event.currentTarget); }}>{inv.invoice_number}</Button></TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5"><span className="block md:max-w-64 md:truncate" title={inv.supplier?.name ?? "—"}>{inv.supplier?.name ?? "—"}</span></TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 tabular-nums md:whitespace-nowrap">{inv.invoice_date}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 text-right tabular-nums">{fmt(inv.total)}</TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()} className="max-md:border-b-0 px-4 py-2.5"><div className="flex items-center gap-1"><APInvoiceActions inv={inv} approvals={approvals} onEdit={trigger => onEdit(inv, trigger)} /></div></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
      <div className="card-elevated overflow-hidden">
        <div className="px-4 py-2 border-b border-border text-xs font-semibold">Dernières décisions</div>
        <div className="overflow-x-auto">
          <Table className="data-table" mobileColumns={financeMobileColumns.decisions} aria-label="Décisions d’approbation">
            <TableHeader><TableRow><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Facture</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Niveau</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Décision</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Date</TableHead><TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Commentaire</TableHead></TableRow></TableHeader>
            <TableBody>
              {decisions.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="max-md:border-b-0 px-4 py-2.5 text-center py-6 text-muted-foreground">Aucune décision enregistrée</TableCell></TableRow>
              ) : decisions.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 font-mono">{byId.get(a.invoice_id)?.invoice_number ?? "—"}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5">{a.level_label}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5">{STATUT[a.status] ?? a.status}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 tabular-nums md:whitespace-nowrap">{a.decided_at ? String(a.decided_at).slice(0, 10) : "—"}</TableCell>
                  <TableCell className="max-md:border-b-0 px-4 py-2.5 text-muted-foreground">{a.comment ?? ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

export default function APTransactions() {
  const { data: tenantId } = useTenantId();
  return <APTransactionsContent key={tenantId ?? "pending"} />;
}

function APTransactionsContent() {
  const base = useBaseCurrency();
  const fmtCurrency = (n: number) => `${fmt(n)} ${base}`;
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const openEditInvoice = (inv: APInvoice, trigger: HTMLButtonElement) => { editTrigger.current = trigger; setEditInv(inv); };
  const invoiceTrigger = useRef<HTMLButtonElement | null>(null);
  const createTrigger = useRef<HTMLButtonElement | null>(null);
  const settlementTrigger = useRef<HTMLButtonElement | null>(null);
  const advanceTrigger = useRef<HTMLButtonElement | null>(null);
  const openInvoice = (inv: APInvoice, trigger: HTMLButtonElement | null = null) => { invoiceTrigger.current = trigger; setSelectedInv(inv); };
  const { data: invoices = [], isLoading } = useAPInvoices();
  const { data: suppliers = [] } = useSuppliers();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [approvalFilter, setApprovalFilter] = useState("all");
  const [showFilters, setShowFilters] = useState(false);
  const [selectedInv, setSelectedInv] = useState<APInvoice | null>(null);
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [paymentInv, setPaymentInv] = useState<APInvoice | null>(null);
  const [showCreateInvoice, setShowCreateInvoice] = useState(false);
  const [editInv, setEditInv] = useState<APInvoice | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const TABS = ["invoices", "payments", "credit-notes", "approvals", "opening", "posting"];
  const tab = TABS.includes(searchParams.get("tab") ?? "") ? searchParams.get("tab")! : "invoices";
  const { data: approvals = [] } = useAPInvoiceApprovals();
  const { data: myAccess } = useMyAccess();
  // V42 : un paiement demande le droit ap.pay (contrôlé en base).
  const canPay = (myAccess?.permissions ?? []).includes("ap.pay");
  const [advanceOpen, setAdvanceOpen] = useState(false);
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

  const totalPayable = filtered.filter(i => i.status !== "paid").reduce((s, i) => s + (i.total - i.amount_paid), 0);


  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Achats et fournisseurs", href: "/" }, { label: "Comptes fournisseurs", href: "/payables" }, { label: "Transactions" }]} />

      <PageHeader title="Comptes fournisseurs — Transactions" description="Factures fournisseurs, règlements, approbations, comptabilisation" actions={<>
          <Button size="sm" className="text-xs gap-1.5" ref={createTrigger} onClick={() => setShowCreateInvoice(true)}><Plus className="w-3.5 h-3.5" /> Nouvelle facture fournisseur</Button>
          {canPay && <Button variant="outline" size="sm" className="text-xs gap-1.5" onClick={event => { settlementTrigger.current = event.currentTarget; setPaymentInv(null); setSettlementOpen(true); }}><CreditCard className="w-3.5 h-3.5" /> Règlement fournisseur</Button>}
          {canPay && <Button ref={advanceTrigger} variant="outline" size="sm" className="text-xs gap-1.5" onClick={() => setAdvanceOpen(true)}>Avance fournisseur</Button>}
          <SupplierAdvanceDialog open={advanceOpen} onClose={() => setAdvanceOpen(false)} suppliers={(suppliersForAdvance ?? []) as any[]} returnFocusRef={advanceTrigger} />
          <ExportMenu variant="outline" size="sm" className="text-xs gap-1.5" data-testid="btn-export-csv" onPick={(f) => exportTable(f,
            filtered.map(i => ({ numero: i.invoice_number, fournisseur: i.supplier?.name ?? "", date: i.invoice_date, echeance: i.due_date,
              ht: i.subtotal, tva: i.tax_amount, ttc: i.total, paye: i.amount_paid, reste: i.total - i.amount_paid, statut: i.status, approbation: i.approval_status })),
            [{ key: "numero", header: "N° facture" }, { key: "fournisseur", header: "Fournisseur" }, { key: "date", header: "Date" }, { key: "echeance", header: "Échéance" },
             { key: "ht", header: "HT" }, { key: "tva", header: "TVA" }, { key: "ttc", header: "TTC" }, { key: "paye", header: "Payé" }, { key: "reste", header: "Reste" },
             { key: "statut", header: "Statut" }, { key: "approbation", header: "Approbation" }], "factures-fournisseurs")}><Download className="w-3.5 h-3.5" /> Exporter</ExportMenu></>} />

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: "Reste à payer", value: fmtCurrency(totalPayable), color: "text-foreground" },
          { label: "En attente d'approbation", value: invoices.filter(i => i.approval_status === "submitted").length.toString(), color: "text-warning" },
          { label: "Approuvées", value: invoices.filter(i => i.approval_status === "approved").length.toString(), color: "text-success" },
          { label: "Réglées", value: invoices.filter(i => i.status === "paid").length.toString(), color: "text-primary" },
        ].map(k => (
          <div key={k.label} className="bg-card rounded-lg border border-border p-3">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{k.label}</p>
            <p className={cn("text-xl font-semibold tabular-nums mt-1", k.color)}>{k.value}</p>
          </div>
        ))}
      </div>

      {/* Une pièce par onglet, comme Approvisionnement (standard de présentation des modules). */}
      <Tabs value={tab} onValueChange={(v) => setSearchParams((sp) => { sp.set("tab", v); return sp; }, { replace: true })}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="invoices">Factures ({invoices.length})</TabsTrigger>
          <TabsTrigger value="payments">Règlements</TabsTrigger>
          <TabsTrigger value="credit-notes">Avoirs</TabsTrigger>
          <TabsTrigger value="approvals">Approbations ({invoices.filter((i) => i.approval_status === "submitted").length})</TabsTrigger>
          <TabsTrigger value="opening">Reprise des dettes</TabsTrigger>
          <TabsTrigger value="posting">Comptabilisation</TabsTrigger>
        </TabsList>

        <TabsContent value="invoices" className="space-y-3">
      {/* Toolbar */}
      <div className="card-elevated p-3 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-0 basis-60">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input type="text" aria-label="Rechercher une facture fournisseur" placeholder="Rechercher par facture ou fournisseur..." className="w-full h-9 pl-9 pr-3 rounded-md border border-input bg-background text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Button variant="outline" type="button" onClick={() => setShowFilters(!showFilters)} className={cn("btn-outline text-xs flex items-center gap-1.5 px-3 py-2 rounded-md border border-input hover:bg-muted", showFilters && "bg-muted")}>
          <Filter className="w-3.5 h-3.5" /> Filters
        </Button>
        <span className="text-xs text-muted-foreground ml-auto tabular-nums">{filtered.length} factures · Payable: {fmtCurrency(totalPayable)}</span>
      </div>

      {showFilters && (
        <div className="card-elevated p-3 flex items-center gap-4 flex-wrap">
          <label className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Statut</span>
            <select className="h-8 px-2 rounded border border-input bg-background text-xs" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              {statusOptions.map(s => <option key={s} value={s}>{s === "all" ? "Tous" : statusLabel(s)}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Approbation</span>
            <select className="h-8 px-2 rounded border border-input bg-background text-xs" value={approvalFilter} onChange={e => setApprovalFilter(e.target.value)}>
              {approvalOptions.map(s => <option key={s} value={s}>{s === "all" ? "Tous" : approvalLabel(s)}</option>)}
            </select>
          </label>
        </div>
      )}

      {/* Data Table */}
      <div className="card-elevated overflow-hidden">
        <APBulkBar sel={selAP} approvals={approvals} />
        <div className="overflow-x-auto">
          <Table className="data-table" mobileColumns={financeMobileColumns.invoices} aria-label="Factures fournisseurs">
            <TableHeader>
              <TableRow>
                <SelectAllHead sel={selAP} pageIds={filtered.map((i) => i.id)} label="Sélectionner toutes les factures" />
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">N° Facture</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Fournisseur</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Date</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Échéance</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case text-right">Total</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case text-right">Restant</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Statut</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Approbation</TableHead>
                <TableHead className="h-auto bg-muted/50 py-2.5 text-xs uppercase tracking-wider max-md:normal-case">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={10} className="max-md:border-b-0 px-4 py-2.5 text-center py-8"><Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></TableCell></TableRow>
              ) : filtered.length === 0 ? (
                <TableRow><TableCell colSpan={10} className="max-md:border-b-0 px-4 py-2.5 text-center py-8 text-muted-foreground">
                  {invoices.length === 0 ? "Aucune facture — créez votre première facture fournisseur" : "Aucun résultat"}
                </TableCell></TableRow>
              ) : (
                filtered.map(inv => {
                  const outstanding = inv.total - inv.amount_paid;
                  return (
                    <TableRow key={inv.id} className="cursor-pointer" onClick={() => openInvoice(inv)}>
                      <SelectCell sel={selAP} id={inv.id} label={`Sélectionner ${inv.invoice_number}`} />
                      <TableCell className="max-md:border-b-0 px-4 py-2.5 font-medium text-foreground tabular-nums"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full md:min-h-0 md:whitespace-nowrap whitespace-normal break-words p-0 text-left font-medium" onClick={event => { event.stopPropagation(); openInvoice(inv, event.currentTarget); }}>{inv.invoice_number}</Button></TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5"><span className="block md:max-w-64 md:truncate" title={inv.supplier?.name || "—"}>{inv.supplier?.name || "—"}</span></TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5 tabular-nums text-muted-foreground md:whitespace-nowrap">{inv.invoice_date}</TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5 tabular-nums text-muted-foreground md:whitespace-nowrap">{inv.due_date}</TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5 text-right tabular-nums font-medium">{fmt(inv.total)}</TableCell>
                      <TableCell className={cn("max-md:border-b-0 px-4 py-2.5", cn("text-right tabular-nums font-medium", outstanding === 0 ? "text-success" : "text-foreground"))}>{fmt(outstanding)}</TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5"><StatusBadge status={statusType(apEffectiveStatus(inv, todayIso()))} label={statusLabel(apEffectiveStatus(inv, todayIso()))} /></TableCell>
                      <TableCell className="max-md:border-b-0 px-4 py-2.5"><StatusBadge status={approvalType(inv.approval_status)} label={approvalLabel(inv.approval_status)} /></TableCell>
                      <TableCell onClick={e => e.stopPropagation()} className="max-md:border-b-0 px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <APInvoiceActions inv={inv} approvals={approvals} onEdit={trigger => openEditInvoice(inv, trigger)} />
                          {inv.approval_status === "approved" && inv.status !== "paid" && canPay && (
                            <Button size="sm" variant="outline" className="h-7 text-[10px]" onClick={event => { settlementTrigger.current = event.currentTarget; setPaymentInv(inv); setSettlementOpen(true); }}>
                              <CreditCard className="w-3 h-3 mr-1" /> Pay
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

        </TabsContent>

        <TabsContent value="payments" className="space-y-3">
          <PaymentsTab onOpenInvoice={(id, trigger) => { const inv = invoices.find((i) => i.id === id); if (inv) openInvoice(inv, trigger); }} />
          <h3 className="text-xs font-semibold text-foreground pt-2">Avances fournisseurs</h3>
          <SupplierAdvancesList />
        </TabsContent>

        <TabsContent value="credit-notes">
          <div className="rounded-md border border-border bg-card p-4">
            <APCreditNotesList />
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
            <h2 className="text-sm font-semibold text-foreground">Comptabilisation — journaux et lots des comptes fournisseurs</h2>
          </div>
          <GLPostingKPIsLive module="AP" />
          <GLBatchHistoryLive module="AP" />
        </TabsContent>
      </Tabs>

      {/* Dialogs */}
      {showCreateInvoice && <CreateInvoiceDialog returnFocusRef={createTrigger} open onClose={() => setShowCreateInvoice(false)} />}
      {editInv && <CreateInvoiceDialog returnFocusRef={editTrigger} open edit={editInv} onClose={() => setEditInv(null)} />}

      {selectedInv && (
        <InvoicePanel
          returnFocusRef={invoiceTrigger}
          approvals={approvals}
          onEdit={trigger => openEditInvoice(invoices.find(i => i.id === selectedInv.id) ?? selectedInv, trigger)}
          inv={invoices.find((i) => i.id === selectedInv.id) ?? selectedInv}
          onClose={() => setSelectedInv(null)}
          onCreatePayment={() => { settlementTrigger.current = invoiceTrigger.current; invoiceTrigger.current = null; setPaymentInv(selectedInv); setSettlementOpen(true); setSelectedInv(null); }}
        />
      )}

      <SettlementDialog
        returnFocusRef={settlementTrigger}
        kind="ap"
        open={settlementOpen}
        onClose={() => { setSettlementOpen(false); setPaymentInv(null); }}
        parties={suppliers}
        invoices={invoices}
        initialPartyId={paymentInv?.supplier_id}
        initialInvoiceId={paymentInv?.id}
      />
    </PageShell>
  );
}
