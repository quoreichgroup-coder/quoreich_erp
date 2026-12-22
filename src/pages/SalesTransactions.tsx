import { SalesDeliveryDialog } from "@/components/SalesDeliveryDialog";
import { appConfirm } from "@/lib/app-dialogs";
import { useEffect, useRef, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { BusinessProcessGuide } from "@/components/BusinessProcessGuide";
import { Link, useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TableHead,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
  type MobileTableColumn,
 } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Download,
  Plus,
  FileText,
  ShoppingBag,
  Truck,
  BookOpen,
  Loader2,
  ArrowRight,
  CheckCircle2,
  Receipt,
  Lock,
} from "lucide-react";
import { useTableFeatures } from "@/hooks/use-table-features";
import { SortableHead, FilterBar, PaginationBar } from "@/components/DataTableControls";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import {
  useQuotations,
  useSalesOrders,
  useDeliveryNotes,
  useCreateQuotation,
  useCreateSalesOrder,
  useConvertQuoteToSO,
  useConfirmSO,
  usePostDelivery,
  useInvoiceFromDelivery,
  useMySalesRoles,
  useSoLines,
  useQuoteLines,
  useDnLines,
  useCustomerExposure,
  useCreateOrderFromQuote,
  useUpdateQuotation,
  useDeleteQuotation,
  useUpdateSalesOrder,
  useDeleteSalesOrder,
  useBulkSales,
  useCustomerReturns,
  useCreateCustomerReturn,
  useCreditCustomerReturn,
  type CustomerReturn,
  type SalesLine,
} from "@/hooks/use-sales-data";
import { useCustomers } from "@/hooks/use-ar-data";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { emptyLine, invoiceTotals, type DraftLine } from "@/lib/invoice-lines";
import { documentPricesReady, restorePriceSnapshot, storedDocumentQuantity } from "@/lib/document-item-price";
import { useDocumentPriceContext } from "@/hooks/use-document-item-price";
import { CommercialLinesEditor, CommercialTotals, toSalesLines } from "@/components/CommercialLinesEditor";
import { useMyAccess } from "@/hooks/use-my-access";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { salesDocPrintModel, type PrintableSalesLine } from "@/lib/sales-doc-print";
import { joinMentions } from "@/lib/print-mentions";
import { useSalesSettings } from "@/hooks/use-sales-data";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import { toast } from "sonner";
import { SALES_ROLE_HINTS } from "@/lib/sales-roles";
import { SalesEmptyState } from "@/components/SalesEmptyState";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";


const salesStatusLabel = lazyValue((): Record<string, string> => ({
  draft: tr("sales:transactions.status_draft"),
  sent: tr("sales:transactions.status_sent"),
  accepted: tr("sales:transactions.status_accepted"),
  expired: tr("sales:transactions.status_expired"),
  converted: tr("sales:transactions.status_converted"),
  partially_converted: tr("sales:transactions.status_partially_converted"),
  confirmed: tr("sales:transactions.status_confirmed"),
  in_production: tr("sales:transactions.status_in_production"),
  partially_delivered: tr("sales:transactions.status_partially_delivered"),
  delivered: tr("sales:transactions.status_delivered"),
  completed: tr("sales:transactions.status_completed"),
  cancelled: tr("sales:transactions.status_cancelled"),
  pending: tr("sales:transactions.status_pending"),
  pending_approval: tr("sales:transactions.status_pending_approval"),
  approved: tr("sales:transactions.status_approved"),
  validated: tr("sales:transactions.status_validated"),
  posted: tr("sales:transactions.status_posted"),
  rejected: tr("sales:transactions.status_rejected"),
}));

// Trois décimales au plus, comme l'affichage d'origine (quantités fractionnaires).
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 3 });

// Construit dans le composant : la devise est celle de la société et les libellés suivent la langue.
const buildMobileColumns = (currency: string) => ({
  quotations: [
    { label: tr("sales:transactions.col_selection"), kind: "selection" }, { label: tr("sales:transactions.col_quote_no"), kind: "primary", sortable: true },
    { label: tr("sales:transactions.date"), sortable: true }, { label: tr("sales:transactions.customer"), wide: true, sortable: true },
    { label: tr("sales:transactions.col_total_ttc", { currency }), sortable: true }, { label: tr("sales:transactions.col_valid_until"), sortable: true },
    { label: tr("sales:transactions.status"), sortable: true }, { label: tr("sales:transactions.actions"), kind: "actions" },
  ],
  orders: [
    { label: tr("sales:transactions.col_selection"), kind: "selection" }, { label: tr("sales:transactions.col_order_no"), kind: "primary", sortable: true },
    { label: tr("sales:transactions.date"), sortable: true }, { label: tr("sales:transactions.customer"), wide: true, sortable: true },
    { label: tr("sales:transactions.col_quote_ref"), sortable: true }, { label: tr("sales:transactions.col_total_ttc", { currency }), sortable: true },
    { label: tr("sales:transactions.status"), sortable: true }, { label: tr("sales:transactions.actions"), kind: "actions" },
  ],
  deliveries: [
    { label: tr("sales:transactions.col_selection"), kind: "selection" }, { label: tr("sales:transactions.col_delivery_no"), kind: "primary", sortable: true },
    { label: tr("sales:transactions.order"), sortable: true }, { label: tr("sales:transactions.date"), sortable: true },
    { label: tr("sales:transactions.customer"), wide: true, sortable: true }, { label: tr("sales:transactions.status"), sortable: true },
    { label: tr("sales:transactions.actions"), kind: "actions" },
  ],
} satisfies Record<string, MobileTableColumn[]>);

const EXPORT_HINT_ID = "sales-tx-export-hint";

const statusStyle = (s: string) => {
  switch (s) {
    case "accepted":
    case "converted":
    case "delivered":
    case "completed":
      return "bg-success/15 text-success border-success/20";
    case "sent":
    case "confirmed":
    case "in_production":
    case "partially_delivered":
      return "bg-info/15 text-info border-info/20";
    case "expired":
    case "cancelled":
      return "bg-destructive/15 text-destructive border-destructive/20";
    case "pending_approval":
      return "bg-warning/15 text-warning border-warning/20";
    default:
      return "bg-muted text-muted-foreground";
  }
};

/* ──────── CLIENT CHOISI : ENCOURS ET LIMITE ──────── */
// Affiché dès le choix du client (devis, commande) : on voit ce qu'il doit avant de s'engager.
function CustomerExposureBanner({ customerId }: { customerId: string }) {
  const { t } = useTranslation("sales");
  const base = useBaseCurrency();
  const { data: customers = [] } = useCustomers();
  const { data: exp } = useCustomerExposure(customerId || undefined);
  if (!customerId || !exp) return null;
  const limit = Number((customers.find((c) => c.id === customerId) as { credit_limit?: number } | undefined)?.credit_limit ?? 0);
  const over = limit > 0 && exp.outstanding > limit;
  return (
    <div className="rounded border border-border bg-muted/30 p-2 text-xs flex flex-wrap gap-x-6 gap-y-1" data-testid="customer-exposure">
      <span>{t("transactions.exposure_outstanding")} <strong className="tabular-nums">{fmt(exp.outstanding)} {base}</strong> {t("transactions.exposure_open_invoices", { count: exp.invoices })}</span>
      <span className={exp.overdue > 0 ? "text-destructive" : "text-muted-foreground"}>{t("transactions.exposure_overdue")} <span className="tabular-nums">{fmt(exp.overdue)} {base}</span></span>
      <span className={over ? "text-destructive" : "text-muted-foreground"}>{t("transactions.exposure_credit_limit")} {limit > 0 ? `${fmt(limit)} ${base}` : t("transactions.exposure_none")}</span>
    </div>
  );
}

const OPEN_QUOTE = new Set(["draft", "sent", "accepted", "partially_converted"]);

/* ──────── LIGNES D'UN DEVIS À COMMANDER (V44) ──────── */
function QuoteLinesPicker({ quoteId, qtys, onChange }: {
  quoteId: string; qtys: Record<string, string>; onChange: (q: Record<string, string>) => void;
}) {
  const { data: lines = [], isLoading } = useQuoteLines(quoteId);
  const { t } = useTranslation("sales");
  const remaining = (l: SalesLine) => Number(l.quantity) - Number(l.quantity_ordered ?? 0);
  const open = lines.filter((l) => remaining(l) > 0);
  if (isLoading) return <p className="text-xs text-muted-foreground">{t("transactions.loading_lines")}</p>;
  const allOn = open.length > 0 && open.every((l) => Number(qtys[l.id] ?? 0) > 0);
  return (
    <div className="space-y-2" data-testid="quote-lines-picker">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-xs font-medium">{t("transactions.quote_lines")}</p>
        <Button type="button" size="sm" variant="outline" className="h-7 text-[10px]"
          onClick={() => onChange(allOn ? {} : Object.fromEntries(open.map((l) => [l.id, String(remaining(l))])))}>
          {allOn ? t("transactions.deselect_all") : t("transactions.take_all")}
        </Button>
      </div>
      <Table aria-label={t("transactions.sales_doc_lines_aria")} className="w-full text-xs">
        <thead><tr className="text-muted-foreground border-b border-border">
          <th className="w-8" /><th className="text-left py-1">{t("transactions.col_label")}</th><th className="text-right">{t("transactions.col_unit_price")}</th><th className="text-right">{t("transactions.col_discount")}</th>
          <th className="text-right">{t("transactions.col_vat")}</th><th className="text-right">{t("transactions.col_quoted")}</th><th className="text-right">{t("transactions.col_already_ordered")}</th><th className="text-right w-24">{t("transactions.col_to_order")}</th>
        </tr></thead>
        <tbody>
          {lines.map((l, i) => {
            const rest = remaining(l);
            const on = Number(qtys[l.id] ?? 0) > 0;
            return (
              <tr key={l.id} className="border-b border-border/50">
                <td><input type="checkbox" aria-label={t("transactions.choose_line", { n: i + 1 })} disabled={rest <= 0} checked={on}
                  onChange={(e) => onChange({ ...qtys, [l.id]: e.target.checked ? String(rest) : "" })} /></td>
                <td className="py-1">{l.description}</td>
                <td className="text-right tabular-nums">{fmt(Number(l.unit_price))}</td>
                <td className="text-right tabular-nums">{Number(l.discount_pct) ? `${Number(l.discount_pct)} %` : ""}</td>
                <td className="text-right">{l.tax_code?.code ?? "—"}</td>
                <td className="text-right tabular-nums">{fmt(Number(l.quantity))}</td>
                <td className="text-right tabular-nums">{fmt(Number(l.quantity_ordered ?? 0))}</td>
                <td className="text-right">
                  <Input aria-label={t("transactions.qty_to_order_line", { n: i + 1 })} inputMode="decimal" className="h-7 text-xs text-right"
                    disabled={rest <= 0} value={qtys[l.id] ?? ""} placeholder={rest > 0 ? String(rest) : "0"}
                    onChange={(e) => onChange({ ...qtys, [l.id]: e.target.value })} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}

/* ──────── VUE D'UNE PIÈCE : EN-TÊTE, LIGNES, PIED ; EXPORTER, IMPRIMER ──────── */
type SalesView = { kind: "qt" | "so" | "dn"; doc: any } | null;

function SalesDocDialog({ view, onClose, returnFocusRef, guide }: { view: SalesView; onClose: () => void; returnFocusRef?: React.RefObject<HTMLElement | null>; guide?: React.ReactNode }) {
  const qt = useQuoteLines(view?.kind === "qt" ? view.doc.id : undefined);
  const so = useSoLines(view?.kind === "so" ? view.doc.id : undefined);
  const dn = useDnLines(view?.kind === "dn" ? view.doc.id : undefined);
  const { t } = useTranslation("sales");
  const base = useBaseCurrency();
  const { data: salesSettings } = useSalesSettings();
  if (!view) return null;
  const st = (salesSettings ?? {}) as Record<string, any>;
  const signatures = st.print_signatures !== false;
  const { kind, doc } = view;
  const lines = ((kind === "qt" ? qt.data : kind === "so" ? so.data : dn.data) ?? []) as SalesLine[];
  const model = salesDocPrintModel(kind, doc, lines as unknown as PrintableSalesLine[], base);
  const { title } = model;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl" returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        {guide}
        {kind === "so" && doc.credit_override_reason && (
          <p className="rounded-md border border-warning/40 bg-warning/5 p-2 text-xs">{t("transactions.credit_override_granted", { reason: doc.credit_override_reason })}</p>
        )}
        <DocumentDetail header={model.header} columns={model.columns} rows={model.rows} footer={model.footer} title={title} fileName={documentFileName(title)}
          attachments={{ docType: kind === "qt" ? "quotation" : kind === "so" ? "sales_order" : "delivery_note", docId: doc.id }}
          emptyLines={t("transactions.loading_lines")}
          print={kind === "dn" ? { amountInWords: false, draft: model.draft, notes: joinMentions(st.print_delivery_terms),
              signatures: signatures ? [t("transactions.sig_delivered_by"), t("transactions.sig_received_by_customer")] : undefined }
            : kind === "qt" ? { currency: model.currency, draft: model.draft, taxSummary: model.taxSummary,
              notes: joinMentions(doc.valid_until ? t("transactions.quote_valid_until_note", { date: formatDate(doc.valid_until) }) : null, st.print_quote_terms),
              signatures: signatures ? [t("transactions.sig_customer_agreement")] : undefined }
            : { currency: model.currency, draft: model.draft, taxSummary: model.taxSummary, notes: joinMentions(st.print_order_terms),
              signatures: signatures ? [t("transactions.sig_the_customer"), t("transactions.sig_the_company")] : undefined }} />
      </DialogContent>
    </Dialog>
  );
}

/* ──────── RETOUR CLIENT SUR LIVRAISON (V50) ──────── */
function ReturnDialog({ dn, onClose }: { dn: any | null; onClose: () => void }) {
  const { data: lines = [] } = useDnLines(dn?.id);
  const create = useCreateCustomerReturn();
  const { t } = useTranslation("sales");
  const { data: access } = useMyAccess();
  const canCredit = (access?.permissions ?? []).includes("ar.credit_note");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [withCredit, setWithCredit] = useState(true);
  if (!dn) return null;
  const rest = (l: SalesLine) => Number(l.quantity) - Number(l.quantity_returned ?? 0);
  const chosen = lines.map((l) => ({ dn_line_id: l.id, quantity: Number(String(qtys[l.id] ?? "").replace(",", ".")) || 0 })).filter((l) => l.quantity > 0);
  const invoiced = !!dn.ar_invoice_id;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{t("transactions.return_dialog_title", { number: dn.dn_number })}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          {t("transactions.return_stock_note")}{" "}{invoiced ? t("transactions.return_invoiced_note") : t("transactions.return_not_invoiced_note")}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs" htmlFor="return-reason">{t("transactions.reason_required")}</Label>
            <Input id="return-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("transactions.return_reason_placeholder")} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="return-date">{t("transactions.return_date")}</Label>
            <Input id="return-date" type="date" className="h-8 text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <Table aria-label={t("transactions.return_lines_aria")} className="w-full text-xs">
          <thead><tr className="text-muted-foreground border-b border-border">
            <th className="text-left py-1">{t("transactions.col_label")}</th><th className="text-right">{t("transactions.col_delivered")}</th><th className="text-right">{t("transactions.col_already_returned")}</th><th className="text-right w-28">{t("transactions.col_to_return")}</th>
          </tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.id} className="border-b border-border/50">
                <td className="py-1">{l.description}</td>
                <td className="text-right tabular-nums">{fmt(Number(l.quantity))}</td>
                <td className="text-right tabular-nums">{fmt(Number(l.quantity_returned ?? 0))}</td>
                <td className="text-right">
                  <Input aria-label={t("transactions.qty_returned_line", { n: i + 1 })} inputMode="decimal" className="h-7 text-xs text-right" placeholder="0"
                    disabled={rest(l) <= 0} value={qtys[l.id] ?? ""} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
        {invoiced && (
          <label className="min-h-11 flex items-center gap-2 text-xs">
            <input type="checkbox" checked={withCredit && canCredit} disabled={!canCredit} onChange={(e) => setWithCredit(e.target.checked)} />
            {t("transactions.issue_linked_credit_now")}{" "}{canCredit ? "" : t("transactions.credit_right_required")}
          </label>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>{t("transactions.cancel")}</Button>
          <Button size="sm" className="text-xs" disabled={!reason.trim() || chosen.length === 0 || create.isPending}
            onClick={() => create.mutate({ dnId: dn.id, reason: reason.trim(), date, lines: chosen, withCreditNote: invoiced && withCredit && canCredit },
              { onSuccess: () => { setReason(""); setQtys({}); onClose(); } })}>
            {create.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : t("transactions.save_return")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReturnsTab() {
  const { data: returns = [], isLoading } = useCustomerReturns();
  const credit = useCreditCustomerReturn();
  const { t } = useTranslation("sales");
  const base = useBaseCurrency();
  const { data: access } = useMyAccess();
  const canCredit = (access?.permissions ?? []).includes("ar.credit_note");
  const [view, setView] = useState<CustomerReturn | null>(null);
  const { data: salesSettings } = useSalesSettings();
  const returnSignatures = (salesSettings as any)?.print_signatures !== false;
  const returnDetailTrigger = useRef<HTMLButtonElement | null>(null);
  return (
    <Card className="border-border">
      <CardContent className="p-0">
        {isLoading ? (
          <div className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></div>
        ) : returns.length === 0 ? (
          <p className="p-6 text-center text-xs text-muted-foreground">{t("transactions.no_returns")}</p>
        ) : (
          <Table aria-label={t("transactions.returns_aria")}>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.col_return_no")}</TableHead>
                <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.date")}</TableHead>
                <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.customer")}</TableHead>
                <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.delivery")}</TableHead>
                <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.reason")}</TableHead>
                <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.credit_note")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {returns.map((r) => (
                <TableRow key={r.id} className="text-xs cursor-pointer hover:bg-muted/40" data-testid="return-row" onClick={event => { returnDetailTrigger.current = event.currentTarget.querySelector("button"); setView(r); }}>
                  <TableCell className="font-mono text-primary"><Button variant="link" size="sm" className="h-auto whitespace-normal px-0 text-left" onClick={event => { event.stopPropagation(); returnDetailTrigger.current = event.currentTarget; setView(r); }}>{r.return_number}</Button></TableCell>
                  <TableCell>{r.return_date}</TableCell>
                  <TableCell className="font-medium">{r.customer?.name}</TableCell>
                  <TableCell className="font-mono text-muted-foreground">{r.delivery?.dn_number}</TableCell>
                  <TableCell className="truncate max-w-[16rem]">{r.reason}</TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    {r.credit_note ? <span className="font-mono">{r.credit_note.credit_note_number}</span>
                      : r.deducted_from_invoice ? <span className="text-muted-foreground">{t("transactions.deducted_from_invoice")}</span>
                      : r.delivery?.ar_invoice_id && canCredit ? (
                        <Button size="sm" variant="ghost" className="h-6 text-[10px]" disabled={credit.isPending} onClick={() => credit.mutate(r.id)}>{t("transactions.issue_credit_note")}</Button>
                      ) : <span className="text-muted-foreground">{r.delivery?.ar_invoice_id ? t("transactions.credit_to_issue") : t("transactions.not_invoiced")}</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      {view && (
        <Dialog open onOpenChange={(o) => { if (!o) setView(null); }}>
          <DialogContent className="max-w-3xl" returnFocusRef={returnDetailTrigger}>
            <DialogHeader><DialogTitle className="text-sm">{t("transactions.return_title", { number: view.return_number })}</DialogTitle></DialogHeader>
            <DocumentDetail title={t("transactions.customer_return_title", { number: view.return_number })} fileName={documentFileName(`retour-${view.return_number}`)}
              attachments={{ docType: "customer_return", docId: view.id }}
              header={[[t("transactions.customer"), view.customer?.name], [t("transactions.return_date"), view.return_date], [t("transactions.original_delivery"), view.delivery?.dn_number],
                [t("transactions.credit_note"), view.credit_note?.credit_note_number ?? "—"], [t("transactions.reason"), view.reason]]}
              columns={[{ label: t("transactions.col_designation") }, { label: t("transactions.col_qty_returned"), align: "right" }, { label: t("transactions.col_unit_price_ht", { currency: base }), align: "right" },
                { label: t("transactions.col_value_ht", { currency: base }), align: "right" }]}
              rows={(view.lines ?? []).map((l) => [l.description, fmt(Number(l.quantity)), fmt(Number(l.unit_price)),
                fmt(Number(l.quantity) * Number(l.unit_price))])}
              // Le coût de rentrée en stock est une donnée interne : il reste à l'écran des stocks, pas sur la pièce remise au client.
              print={{ amountInWords: false, signatures: returnSignatures ? [t("transactions.sig_returned_by_customer"), t("transactions.sig_received_by_warehouse")] : undefined }}
              footer={[[t("transactions.qty_returned_total"), fmt((view.lines ?? []).reduce((s, l) => s + Number(l.quantity), 0))],
                [t("transactions.sales_value_ht"), `${fmt((view.lines ?? []).reduce((s, l) => s + Number(l.quantity) * Number(l.unit_price), 0))} ${base}`, true]]} />
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

/* ──────── ACTIONS GROUPÉES ──────── */
function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: React.ReactNode }) {
  const { t } = useTranslation("sales");
  if (count === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border bg-muted/30 text-xs" data-testid="sales-bulk-bar">
      <span className="font-medium">{t("transactions.selected_docs", { count })}</span>
      {children}
      <Button size="sm" variant="ghost" className="h-7 text-xs ml-auto" onClick={onClear}>{t("transactions.clear_selection")}</Button>
    </div>
  );
}

function SelectBox({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <TableCell onClick={(e) => e.stopPropagation()} className="w-8">
      <input type="checkbox" aria-label={label} className="rounded border-input" checked={checked} onChange={onChange} />
    </TableCell>
  );
}

/* ──────── MODIFIER UN DEVIS OU UNE COMMANDE LIBRE (V46) ──────── */
type EditTarget = { kind: "qt"; doc: any } | { kind: "so"; doc: any } | null;

function EditSalesDocDialog({ target, onClose }: { target: EditTarget; onClose: () => void }) {
  const { data: customers = [] } = useCustomers();
  const { data: taxCodes = [] } = useTaxCodes();
  const qtLines = useQuoteLines(target?.kind === "qt" ? target.doc.id : undefined);
  const soLines = useSoLines(target?.kind === "so" ? target.doc.id : undefined);
  const updQ = useUpdateQuotation();
  const updO = useUpdateSalesOrder();
  const { t } = useTranslation("sales");
  const [form, setForm] = useState({ customer_id: "", date: "", valid_until: "" });
  const [lines, setLines] = useState<DraftLine[] | null>(null);
  const source = (target?.kind === "qt" ? qtLines.data : soLines.data) as SalesLine[] | undefined;
  useEffect(() => {
    if (!target) { setLines(null); return; }
    setForm({
      customer_id: target.doc.customer_id,
      date: target.kind === "qt" ? target.doc.quote_date : target.doc.order_date,
      valid_until: target.kind === "qt" ? target.doc.valid_until ?? "" : "",
    });
  }, [target]);
  useEffect(() => {
    if (target && source && lines === null) {
      setLines(source.map((l) => {
        const quantity = storedDocumentQuantity(l);
        return {
          ...restorePriceSnapshot(l, { module: "sales", date: target.kind === "qt" ? target.doc.quote_date : target.doc.order_date,
            currency: target.doc.currency || "" }, quantity),
          description: l.description, quantity, unitPrice: String(l.price_amount ?? l.currency_price_text ?? l.base_price_text ?? (l as any).fx_unit_price ?? l.unit_price),
          discountPct: Number(l.discount_pct) ? String(Number(l.discount_pct)) : "", taxCodeId: l.tax_code_id ?? "",
        };
      }));
    }
  }, [target, source, lines]);
  const priceContext = useDocumentPriceContext("sales", form.date, target?.doc.currency);
  if (!target) return null;
  const current = lines ?? [];
  const allValid = invoiceTotals(current, taxCodes, priceContext).allValid && documentPricesReady(current, priceContext);
  const pending = updQ.isPending || updO.isPending;
  const title = target.kind === "qt" ? t("transactions.edit_quote_title", { number: target.doc.quote_number }) : t("transactions.edit_order_title", { number: target.doc.so_number });
  const save = async () => {
    if (!allValid) { toast.error(t("transactions.lines_incomplete")); return; }
    if (target.kind === "qt") {
      await updQ.mutateAsync({ id: target.doc.id, customer_id: form.customer_id, quote_date: form.date,
        valid_until: form.valid_until, lines: toSalesLines(current) });
    } else {
      await updO.mutateAsync({ id: target.doc.id, order_date: form.date, lines: toSalesLines(current) });
    }
    setLines(null);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) { setLines(null); onClose(); } }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="edit-customer">{t("transactions.customer")}</Label>
              <select id="edit-customer" className="min-w-0 max-w-full w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                value={form.customer_id} disabled={target.kind === "so"}
                onChange={(e) => setForm((f) => ({ ...f, customer_id: e.target.value }))}>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="edit-date">{t("transactions.date")}</Label>
              <Input id="edit-date" type="date" className="h-8 text-xs" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
            </div>
            {target.kind === "qt" && (
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="edit-validity">{t("transactions.validity")}</Label>
                <Input id="edit-validity" type="date" className="h-8 text-xs" value={form.valid_until} onChange={(e) => setForm((f) => ({ ...f, valid_until: e.target.value }))} />
              </div>
            )}
          </div>
          {lines === null ? (
            <p className="text-xs text-muted-foreground">{t("transactions.loading_lines")}</p>
          ) : (
            <>
              <CommercialLinesEditor priceContext={priceContext} lines={current} onChange={setLines} taxCodes={taxCodes} testId="sales-lines" linePrefix="sales-line" />
              <CommercialTotals priceContext={priceContext} lines={current} taxCodes={taxCodes} testId="sales-totals" />
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={() => { setLines(null); onClose(); }}>{t("transactions.cancel")}</Button>
          <Button size="sm" className="text-xs" disabled={pending || lines === null} onClick={save}>
            {pending ? <Loader2 className="w-3 h-3 animate-spin" /> : t("transactions.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CreateQuotationDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: customers = [] } = useCustomers();
  const create = useCreateQuotation();
  const { t } = useTranslation("sales");
  const base = useBaseCurrency();
  const [form, setForm] = useState({
    customer_id: "",
    quote_date: new Date().toISOString().split("T")[0],
    valid_until: new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0],
  });
  const { data: taxCodes = [] } = useTaxCodes();
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);
  const customerCurrency = (customers.find(c => c.id === form.customer_id) as { currency?: string } | undefined)?.currency;
  const priceContext = useDocumentPriceContext("sales", form.quote_date, customerCurrency);
  const allValid = invoiceTotals(lines, taxCodes, priceContext).allValid && documentPricesReady(lines, priceContext);

  const handleCreate = async () => {
    if (!form.customer_id || !allValid) {
      toast.error(t("transactions.customer_and_lines_incomplete"));
      return;
    }
    await create.mutateAsync({
      customer_id: form.customer_id,
      quote_date: form.quote_date,
      valid_until: form.valid_until,
      lines: toSalesLines(lines),
    });
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{t("transactions.new_quote")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {(() => { const c = (customers as any[]).find((x) => x.id === form.customer_id); return c?.currency
            ? <p className="text-[11px] text-muted-foreground" data-testid="sales-doc-currency">{t("transactions.prices_in_customer_currency", { currency: c.currency, base })}</p> : null; })()}
          <CustomerExposureBanner customerId={form.customer_id} />
          <div className="space-y-1.5">
            <Label className="text-xs">{t("transactions.customer_required")}</Label>
            <select aria-label={t("transactions.customer_required")}
              className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm"
              value={form.customer_id}
              onChange={(e) => setForm((f) => ({ ...f, customer_id: e.target.value }))}
            >
              <option value="">{t("transactions.select_placeholder")}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{t("transactions.quote_no_field")}</Label>
              <Input aria-label={t("transactions.quote_no_field")}
                className="h-8 text-xs"
                readOnly
                placeholder={t("transactions.assigned_on_creation")}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("transactions.date")}</Label>
              <Input aria-label={t("transactions.date")}
                type="date"
                className="h-8 text-xs"
                value={form.quote_date}
                onChange={(e) => setForm((f) => ({ ...f, quote_date: e.target.value }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{t("transactions.validity")}</Label>
              <Input aria-label={t("transactions.validity")}
                type="date"
                className="h-8 text-xs"
                value={form.valid_until}
                onChange={(e) => setForm((f) => ({ ...f, valid_until: e.target.value }))}
              />
            </div>
          </div>
          <CommercialLinesEditor priceContext={priceContext} lines={lines} onChange={setLines} taxCodes={taxCodes} testId="sales-lines" linePrefix="sales-line" />
          <CommercialTotals priceContext={priceContext} lines={lines} taxCodes={taxCodes} testId="sales-totals" />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>
            {t("transactions.cancel")}
          </Button>
          <Button size="sm" className="text-xs" onClick={handleCreate} disabled={create.isPending}>
            {create.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : t("transactions.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateOrderDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: customers = [] } = useCustomers();
  const create = useCreateSalesOrder();
  const { t } = useTranslation("sales");
  const base = useBaseCurrency();
  const fromQuote = useCreateOrderFromQuote();
  const { data: quotations = [] } = useQuotations();
  const [quoteId, setQuoteId] = useState("");
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    customer_id: "",
    order_date: new Date().toISOString().split("T")[0],
  });
  const { data: taxCodes = [] } = useTaxCodes();
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);
  const customerCurrency = (customers.find(c => c.id === form.customer_id) as { currency?: string } | undefined)?.currency;
  const priceContext = useDocumentPriceContext("sales", form.order_date, customerCurrency);
  const allValid = invoiceTotals(lines, taxCodes, priceContext).allValid && documentPricesReady(lines, priceContext);

  const handleCreate = async () => {
    if (quoteId) {
      const chosen = Object.entries(qtys).map(([id, q]) => ({ quote_line_id: id, quantity: Number(String(q).replace(",", ".")) }))
        .filter((l) => l.quantity > 0);
      if (chosen.length === 0) { toast.error(t("transactions.choose_quote_line")); return; }
      await fromQuote.mutateAsync({ quoteId, orderDate: form.order_date, lines: chosen });
      onClose();
      return;
    }
    if (!form.customer_id || !allValid) {
      toast.error(t("transactions.customer_and_lines_incomplete"));
      return;
    }
    await create.mutateAsync({
      customer_id: form.customer_id,
      order_date: form.order_date,
      lines: toSalesLines(lines),
    });
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{t("transactions.new_order")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">{t("transactions.customer_required")}</Label>
            <select aria-label={t("transactions.customer_required")}
              className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm"
              value={form.customer_id}
              onChange={(e) => { setForm((f) => ({ ...f, customer_id: e.target.value })); setQuoteId(""); setQtys({}); }}
            >
              <option value="">{t("transactions.select_placeholder")}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {(() => { const c = (customers as any[]).find((x) => x.id === form.customer_id); return c?.currency
            ? <p className="text-[11px] text-muted-foreground" data-testid="sales-doc-currency">{t("transactions.prices_in_customer_currency", { currency: c.currency, base })}</p> : null; })()}
          <CustomerExposureBanner customerId={form.customer_id} />
          {form.customer_id && (
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="order-source-quote">{t("transactions.customer_open_quote")}</Label>
              <select id="order-source-quote" className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm"
                value={quoteId} onChange={(e) => { setQuoteId(e.target.value); setQtys({}); }}>
                <option value="">{t("transactions.no_quote_free_lines")}</option>
                {quotations
                  .filter((q) => q.customer_id === form.customer_id && OPEN_QUOTE.has(q.status)
                    && (!q.valid_until || q.valid_until >= new Date().toISOString().split("T")[0]))
                  .map((q) => (
                    <option key={q.id} value={q.id}>
                      {t(q.status === "partially_converted" ? "transactions.quote_option_partial" : "transactions.quote_option",
                        { number: q.quote_number, date: q.quote_date, amount: fmt(Number(q.total_ttc ?? q.total)), currency: base })}
                    </option>
                  ))}
              </select>
              <p className="text-[11px] text-muted-foreground">{t("transactions.open_quotes_hint")}</p>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{t("transactions.order_no_field")}</Label>
              <Input aria-label={t("transactions.order_no_field")}
                className="h-8 text-xs"
                readOnly
                placeholder={t("transactions.assigned_on_creation")}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("transactions.date")}</Label>
              <Input aria-label={t("transactions.date")}
                type="date"
                className="h-8 text-xs"
                value={form.order_date}
                onChange={(e) => setForm((f) => ({ ...f, order_date: e.target.value }))}
              />
            </div>
          </div>
          {quoteId ? (
            <QuoteLinesPicker quoteId={quoteId} qtys={qtys} onChange={setQtys} />
          ) : (
            <>
              <CommercialLinesEditor priceContext={priceContext} lines={lines} onChange={setLines} taxCodes={taxCodes} testId="sales-lines" linePrefix="sales-line" />
              <CommercialTotals priceContext={priceContext} lines={lines} taxCodes={taxCodes} testId="sales-totals" />
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>
            {t("transactions.cancel")}
          </Button>
          <Button size="sm" className="text-xs" onClick={handleCreate} disabled={create.isPending || fromQuote.isPending}>
            {create.isPending || fromQuote.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : t("transactions.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { SalesDeliveryDialog as DeliverDialog } from "@/components/SalesDeliveryDialog";

export default function SalesTransactions() {
  const navigate = useNavigate();
  const { t } = useTranslation("sales");
  const base = useBaseCurrency();
  const mobileColumns = buildMobileColumns(base);
  const { data: quotations = [], isLoading: loadingQt } = useQuotations();
  const { data: orders = [], isLoading: loadingSo } = useSalesOrders();
  const { data: deliveries = [], isLoading: loadingDn } = useDeliveryNotes();
  const { data: customers = [] } = useCustomers();
  const { data: perms } = useMySalesRoles();
  const convert = useConvertQuoteToSO();
  const confirmSo = useConfirmSO();
  const invoice = useInvoiceFromDelivery();

  const [showNewQuote, setShowNewQuote] = useState(false);
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [confirmConvertId, setConfirmConvertId] = useState<string | null>(null);
  const [confirmSoId, setConfirmSoId] = useState<string | null>(null);
  const [creditBlock, setCreditBlock] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const { data: myAccess } = useMyAccess();
  const canOverride = (myAccess?.permissions ?? []).includes("sales.credit_override");
  const deliveryTrigger = useRef<HTMLButtonElement | null>(null);
  const [deliverSoId, setDeliverSoId] = useState<string | null>(null);
  const [salesView, setSalesView] = useState<SalesView>(null);
  const salesViewTrigger = useRef<HTMLButtonElement | null>(null);
  const openSalesView = (view: NonNullable<SalesView>, trigger?: HTMLButtonElement | null) => {
    if (trigger !== undefined) salesViewTrigger.current = trigger;
    setSalesView(view);
  };
  const [returnDn, setReturnDn] = useState<any | null>(null);
  const [editTarget, setEditTarget] = useState<EditTarget>(null);
  const deleteQuote = useDeleteQuotation();
  const bulk = useBulkSales();
  const [selQt, setSelQt] = useState<Set<string>>(new Set());
  const [selSo, setSelSo] = useState<Set<string>>(new Set());
  const [selDn, setSelDn] = useState<Set<string>>(new Set());
  const flip = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const runBulk = async (action: Parameters<typeof bulk.mutate>[0]["action"], ids: string[], question: string, clear: () => void) => {
    if (ids.length === 0) return;
    if ((await appConfirm(question))) bulk.mutate({ action, ids }, { onSuccess: clear });
  };
  const deleteOrder = useDeleteSalesOrder();
  const [confirmInvoiceDnId, setConfirmInvoiceDnId] = useState<string | null>(null);

  // Global filters: période + client + onglet actif (pour export CSV)
  const today = new Date().toISOString().slice(0, 10);
  const ninetyAgo = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  const [dateFrom, setDateFrom] = useState(ninetyAgo);
  const [dateTo, setDateTo] = useState(today);
  const [customerId, setCustomerId] = useState<string>("");
  const [activeTab, setActiveTab] = useState<"quotations" | "orders" | "deliveries">("quotations");

  const inRange = (d?: string | null) =>
    !d || ((!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo));
  const matchCustomer = (cid?: string | null) => !customerId || cid === customerId;

  const fQuotations = quotations.filter(
    (q) => inRange(q.quote_date) && matchCustomer(q.customer_id)
  );
  const fOrders = orders.filter(
    (o) => inRange(o.order_date) && matchCustomer(o.customer_id)
  );
  const fDeliveries = deliveries.filter(
    (d) => inRange(d.delivery_date) && matchCustomer(d.customer_id)
  );

  const customerOptions = customers.map((c) => c.name);

  const qtRows = fQuotations.map((q) => ({
    raw: q,
    id: q.quote_number,
    quoteId: q.id,
    date: q.quote_date,
    customer: q.customer?.name || "—",
    total: Number((q as { total_ttc?: number }).total_ttc ?? q.total),
    validUntil: q.valid_until || "—",
    status: q.status,
  }));

  const soRows = fOrders.map((o) => ({
    raw: o,
    id: o.so_number,
    soId: o.id,
    date: o.order_date,
    customer: o.customer?.name || "—",
    qtRef: o.quotation?.quote_number || "—",
    total: Number((o as { total_ttc?: number }).total_ttc ?? o.total),
    status: o.status,
  }));

  const dnRows = fDeliveries.map((d) => ({
    raw: d,
    id: d.dn_number,
    dnId: d.id,
    soRef: d.sales_order?.so_number || "—",
    date: d.delivery_date,
    customer: d.customer?.name || "—",
    status: d.status,
    invoiced: !!d.ar_invoice_id,
  }));

  const qtTable = useTableFeatures({
    data: qtRows,
    pageSize: 10,
    searchableKeys: ["id", "customer"],
    filterConfigs: [
      {
        key: "status",
        label: t("transactions.status"),
        options: ["draft", "sent", "accepted", "expired", "converted"],
      },
      { key: "customer", label: t("transactions.customer"), options: customerOptions },
    ],
  });
  const soTable = useTableFeatures({
    data: soRows,
    pageSize: 10,
    searchableKeys: ["id", "customer"],
    filterConfigs: [
      {
        key: "status",
        label: t("transactions.status"),
        options: ["draft", "confirmed", "partially_delivered", "delivered", "cancelled"],
      },
      { key: "customer", label: t("transactions.customer"), options: customerOptions },
    ],
  });
  const dnTable = useTableFeatures({
    data: dnRows,
    pageSize: 10,
    searchableKeys: ["id", "customer", "soRef"],
    filterConfigs: [
      { key: "status", label: t("transactions.status"), options: ["draft", "completed", "cancelled"] },
      { key: "customer", label: t("transactions.customer"), options: customerOptions },
    ],
  });

  const canConfirm = perms?.canConfirm;
  const canDeliver = perms?.canDeliver;
  const canInvoice = perms?.canInvoice;
  const noSalesRole = perms && !perms.isAdmin && (perms.roles?.length ?? 0) === 0;
  const currentSalesView = salesView && { ...salesView, doc: (salesView.kind === "qt" ? quotations : salesView.kind === "so" ? orders : deliveries).find(doc => doc.id === salesView.doc.id) ?? salesView.doc };
  const renderSalesGuide = (view: NonNullable<SalesView>) => {
    const { kind, doc } = view;
    let next = t("transactions.guide_default");
    let action: React.ReactNode;
    let related: React.ReactNode;
    if (kind === "qt") {
      const linked = orders.filter(order => order.quotation_id === doc.id);
      related = linked.length ? linked.map(order => <Button key={order.id} variant="link" className="p-0 text-xs" onClick={() => openSalesView({ kind: "so", doc: order })}>{t("transactions.open_order", { number: order.so_number })}</Button>) : undefined;
      if (OPEN_QUOTE.has(doc.status)) {
        next = canConfirm ? t("transactions.guide_quote_create_order") : t("transactions.guide_quote_authorised");
        if (canConfirm) action = <Button size="sm" onClick={() => setConfirmConvertId(doc.id)}>{t("transactions.create_sales_order")}</Button>;
      } else if (doc.status === "expired") next = t("transactions.guide_quote_expired");
      else if (doc.status === "converted") next = t("transactions.guide_quote_converted");
    } else if (kind === "so") {
      const quote = quotations.find(quote => quote.id === doc.quotation_id);
      const linked = deliveries.filter(delivery => delivery.so_id === doc.id);
      related = quote || linked.length ? <>{quote && <Button variant="link" className="p-0 text-xs" onClick={() => openSalesView({ kind: "qt", doc: quote })}>{t("transactions.open_quote", { number: quote.quote_number })}</Button>}{linked.map(delivery => <Button key={delivery.id} variant="link" className="p-0 text-xs" onClick={() => openSalesView({ kind: "dn", doc: delivery })}>{t("transactions.open_delivery", { number: delivery.dn_number })}</Button>)}</> : undefined;
      if (doc.status === "draft") {
        next = canConfirm ? t("transactions.guide_order_confirm") : t("transactions.guide_order_authorised_confirm");
        if (canConfirm) action = <Button size="sm" onClick={() => setConfirmSoId(doc.id)}>{t("transactions.confirm_order")}</Button>;
      } else if (["confirmed", "partially_delivered"].includes(doc.status)) {
        next = canDeliver ? t("transactions.guide_order_deliver") : t("transactions.guide_order_authorised_deliver");
        if (canDeliver) action = <Button size="sm" onClick={(event) => { deliveryTrigger.current = event.currentTarget; setDeliverSoId(doc.id); }}>{t("transactions.record_delivery")}</Button>;
      } else if (doc.status === "delivered") next = t("transactions.guide_order_delivered");
    } else {
      const order = orders.find(order => order.id === doc.so_id);
      if (order) related = <Button variant="link" className="p-0 text-xs" onClick={() => openSalesView({ kind: "so", doc: order })}>{t("transactions.open_order", { number: order.so_number })}</Button>;
      if (doc.ar_invoice_id) {
        next = t("transactions.guide_delivery_invoiced");
        action = <Button asChild size="sm"><Link to={`/receivables/transactions?invoice=${encodeURIComponent(doc.ar_invoice_id)}`}>{t("transactions.open_invoice")}</Link></Button>;
      } else if (doc.status === "completed") {
        next = canInvoice ? t("transactions.guide_delivery_prepare") : t("transactions.guide_delivery_authorised");
        if (canInvoice) action = <Button size="sm" onClick={() => setConfirmInvoiceDnId(doc.id)}>{t("transactions.prepare_invoice")}</Button>;
      }
    }
    if (doc.status === "cancelled") { next = t("transactions.guide_cancelled"); action = undefined; }
    return <BusinessProcessGuide status={salesStatusLabel[doc.status] ?? doc.status} next={next} action={action} related={related} />;
  };

  const customerName = customerId
    ? customers.find((c) => c.id === customerId)?.name ?? "—"
    : t("transactions.all_short");
  const filterSummary = (statusFilter?: string) =>
    statusFilter
      ? t("transactions.filter_summary_status", { from: dateFrom, to: dateTo, customer: customerName, status: statusFilter })
      : t("transactions.filter_summary", { from: dateFrom, to: dateTo, customer: customerName });

  const handleExport = () => {
    if (!perms?.canExport) {
      toast.error(t("transactions.export_denied"));
      return;
    }
    const rowsByTab = {
      quotations: qtTable.processedData,
      orders: soTable.processedData,
      deliveries: dnTable.processedData,
    } as const;
    if (rowsByTab[activeTab].length === 0) {
      toast.info(t("transactions.nothing_to_export"));
      return;
    }
    if (activeTab === "quotations") {

      exportToCSV(
        qtTable.processedData,
        [
          { key: "id", header: t("transactions.quote") },
          { key: "date", header: t("transactions.date") },
          { key: "customer", header: t("transactions.customer") },
          { key: "total", header: t("transactions.col_total_cur", { currency: base }) },
          { key: "validUntil", header: t("transactions.col_valid_until") },
          { key: "status", header: t("transactions.status") },
        ],
        `quotations-${dateFrom}-${dateTo}`
      );
    } else if (activeTab === "orders") {
      exportToCSV(
        soTable.processedData,
        [
          { key: "id", header: t("transactions.order") },
          { key: "date", header: t("transactions.date") },
          { key: "customer", header: t("transactions.customer") },
          { key: "qtRef", header: t("transactions.quote") },
          { key: "total", header: t("transactions.col_total_cur", { currency: base }) },
          { key: "status", header: t("transactions.status") },
        ],
        `sales-orders-${dateFrom}-${dateTo}`
      );
    } else {
      exportToCSV(
        dnTable.processedData,
        [
          { key: "id", header: t("transactions.col_dn_short") },
          { key: "date", header: t("transactions.date") },
          { key: "customer", header: t("transactions.customer") },
          { key: "soRef", header: t("transactions.order") },
          { key: "status", header: t("transactions.status") },
          { key: "invoiced", header: t("transactions.invoice_prepared") },
        ],
        `deliveries-${dateFrom}-${dateTo}`
      );
    }
  };

  const handleExportPdf = () => {
    if (!perms?.canExport) {
      toast.error(t("transactions.export_denied"));
      return;
    }
    const rowsByTab = {
      quotations: qtTable.processedData,
      orders: soTable.processedData,
      deliveries: dnTable.processedData,
    } as const;
    const columnsByTab = {
      quotations: [
        { key: "id", header: t("transactions.quote") }, { key: "date", header: t("transactions.date") },
        { key: "customer", header: t("transactions.customer") }, { key: "total", header: t("transactions.col_total_plain", { currency: base }) },
        { key: "validUntil", header: t("transactions.col_valid_until") }, { key: "status", header: t("transactions.status") },
      ],
      orders: [
        { key: "id", header: t("transactions.order") }, { key: "date", header: t("transactions.date") },
        { key: "customer", header: t("transactions.customer") }, { key: "qtRef", header: t("transactions.quote") },
        { key: "total", header: t("transactions.col_total_plain", { currency: base }) }, { key: "status", header: t("transactions.status") },
      ],
      deliveries: [
        { key: "id", header: t("transactions.delivery_note") }, { key: "date", header: t("transactions.date") },
        { key: "customer", header: t("transactions.customer") }, { key: "soRef", header: t("transactions.order") },
        { key: "status", header: t("transactions.status") }, { key: "invoiced", header: t("transactions.invoice_prepared") },
      ],
    };
    const rows = rowsByTab[activeTab];
    if (rows.length === 0) {
      toast.info(t("transactions.nothing_to_export"));
      return;
    }
    exportToPDF({
      filename: `${activeTab}-${dateFrom}-${dateTo}.pdf`,
      title: activeTab === "quotations" ? t("transactions.pdf_title_quotes") : activeTab === "orders" ? t("transactions.orders_aria") : t("transactions.pdf_title_deliveries"),
      subtitle: t("transactions.pdf_subtitle", { count: rows.length, summary: filterSummary() }),
      columns: columnsByTab[activeTab],
      rows: rows as unknown as Record<string, unknown>[],
    });
  };


  return (
    <PageShell>
      <Breadcrumb
        items={[{ label: t("transactions.bc_finance") }, { label: t("transactions.bc_sales"), href: "/sales" }, { label: t("transactions.bc_transactions") }]}
      />
      <GuidanceBanner
        title={t("transactions.page_title")}
        description={t("transactions.page_description")}
      />

      {noSalesRole && (
        <Card className="border-warning/30 bg-warning/5 mb-4">
          <CardContent className="p-3 flex items-start gap-2">
            <Lock className="w-4 h-4 text-warning mt-0.5" />
            <p className="text-xs text-muted-foreground">
              {t("transactions.read_only_notice")}{" "}
              <strong>{t("transactions.read_only_path")}</strong>.
            </p>
          </CardContent>
        </Card>
      )}

      <PageHeader title={t("transactions.page_title")} actions={<>
          {perms?.canCreate && (
            <>
              <Button size="sm" className="gap-1.5" onClick={() => setShowNewQuote(true)}>
                <Plus className="w-3.5 h-3.5" />
                {t("transactions.new_quote")}
              </Button>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setShowNewOrder(true)}>
                <ShoppingBag className="w-3.5 h-3.5" />
                {t("transactions.new_order")}
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={handleExport}
            disabled={!perms?.canExport}
            aria-label={
              perms?.canExport
                ? t("transactions.export_tab_csv_aria", { tab: activeTab })
                : t("transactions.export_csv_disabled_aria", { hint: SALES_ROLE_HINTS.export })
            }
            aria-describedby={!perms?.canExport ? EXPORT_HINT_ID : undefined}
            title={
              perms?.canExport
                ? t("transactions.export_tab_csv_title", { tab: activeTab, summary: filterSummary() })
                : SALES_ROLE_HINTS.export
            }
          >
            {perms?.canExport ? (
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {t("transactions.export_csv")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={handleExportPdf}
            disabled={!perms?.canExport}
            aria-label={t("transactions.export_pdf_aria")}
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {t("transactions.export_pdf")}
          </Button>
          {!perms?.canExport && (
            <span id={EXPORT_HINT_ID} className="sr-only">
              {SALES_ROLE_HINTS.export}
            </span>
          )}

      </>} />

      {/* Global filters: période + client */}
      <Card className="border-border mb-4">
        <CardContent className="p-3 flex flex-wrap items-end gap-3">
          <div>
            <Label className="text-[10px] uppercase text-muted-foreground">{t("transactions.from")}</Label>
            <Input aria-label={t("transactions.from")}
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-8 text-xs w-36"
            />
          </div>
          <div>
            <Label className="text-[10px] uppercase text-muted-foreground">{t("transactions.to")}</Label>
            <Input aria-label={t("transactions.to")}
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-8 text-xs w-36"
            />
          </div>
          <div className="min-w-[200px]">
            <Label className="text-[10px] uppercase text-muted-foreground">{t("transactions.customer")}</Label>
            <select aria-label={t("transactions.customer")}
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className="min-w-0 max-w-full h-8 text-xs w-full border border-border rounded-md bg-background px-2"
            >
              <option value="">{t("transactions.all_customers")}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {(dateFrom !== ninetyAgo || dateTo !== today || customerId) && (
            <Button
              size="sm"
              variant="ghost"
              className="text-xs h-8"
              onClick={() => {
                setDateFrom(ninetyAgo);
                setDateTo(today);
                setCustomerId("");
              }}
            >
              {t("transactions.reset")}
            </Button>
          )}
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
        <TabsList className="mb-4">
          <TabsTrigger value="quotations" className="gap-1.5">
            <FileText className="w-3.5 h-3.5" />
            {t("transactions.tab_quotes", { n: fQuotations.length })}
          </TabsTrigger>
          <TabsTrigger value="orders" className="gap-1.5">
            <ShoppingBag className="w-3.5 h-3.5" />
            {t("transactions.tab_orders", { n: fOrders.length })}
          </TabsTrigger>
          <TabsTrigger value="deliveries" className="gap-1.5">
            <Truck className="w-3.5 h-3.5" />
            {t("transactions.tab_deliveries", { n: fDeliveries.length })}
          </TabsTrigger>
          <TabsTrigger value="returns" className="gap-1.5">
            <Truck className="w-3.5 h-3.5 rotate-180" />
            {t("transactions.tab_returns")}
          </TabsTrigger>
        </TabsList>


        {/* QUOTATIONS */}
        <TabsContent value="quotations">
          <Card className="border-border">
            <CardContent className="p-0">
              {(() => {
                const choix = qtRows.filter((q) => selQt.has(q.quoteId));
                const supprimables = choix.filter((q) => ["draft", "sent", "accepted", "expired"].includes(q.status)).map((q) => q.quoteId);
                return (
                  <BulkBar count={choix.length} onClear={() => setSelQt(new Set())}>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => exportToCSV(choix.map((q) => ({ numero: q.id, date: q.date, client: q.customer, ttc: q.total, validite: q.validUntil, statut: q.status })),
                      [{ key: "numero", header: t("transactions.col_quote_no") }, { key: "date", header: t("transactions.date") }, { key: "client", header: t("transactions.customer") }, { key: "ttc", header: t("transactions.total_ttc") }, { key: "validite", header: t("transactions.validity") }, { key: "statut", header: t("transactions.status") }], "devis-selection")}>{t("transactions.export_selection")}</Button>
                    {perms?.canCreate && supprimables.length > 0 && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" disabled={bulk.isPending}
                        onClick={() => runBulk("deleteQuotes", supprimables, t("transactions.confirm_bulk_delete_quotes", { count: supprimables.length }), () => setSelQt(new Set()))}>
                        {t("transactions.delete_n", { n: supprimables.length })}
                      </Button>
                    )}
                  </BulkBar>
                );
              })()}
              <FilterBar
                search={qtTable.search}
                onSearch={qtTable.setSearch}
                filters={qtTable.filters}
                onFilter={qtTable.setFilter}
                onClear={qtTable.clearFilters}
                filterConfigs={qtTable.filterConfigs}
                activeCount={qtTable.activeFilterCount}
                searchPlaceholder={t("transactions.search_quotes")}
              />
              {loadingQt ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : qtTable.pagedData.length === 0 ? (
                <div className="p-4">
                  <SalesEmptyState
                    title={
                      quotations.length === 0
                        ? t("transactions.no_quotes")
                        : t("transactions.no_quotes_match")
                    }
                    filterSummary={filterSummary(qtTable.filters.status as string | undefined)}
                    hint={
                      quotations.length > 0
                        ? t("transactions.empty_hint")
                        : undefined
                    }
                    missingRoleFor={!perms?.canCreate ? "create" : undefined}
                  />
                </div>


              ) : (
                <Table mobileColumns={mobileColumns.quotations} aria-label={t("transactions.quotes_aria")}>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="w-8"><input type="checkbox" aria-label={t("transactions.select_all_quotes")} className="rounded border-input"
                        checked={qtTable.pagedData.length > 0 && qtTable.pagedData.every((q) => selQt.has(q.quoteId))}
                        onChange={(e) => setSelQt(e.target.checked ? new Set(qtTable.pagedData.map((q) => q.quoteId)) : new Set())} /></TableHead>
                      <SortableHead label={t("transactions.col_quote_no")} sortKey="id" sort={qtTable.sort} onSort={qtTable.toggleSort} />
                      <SortableHead label={t("transactions.date")} sortKey="date" sort={qtTable.sort} onSort={qtTable.toggleSort} />
                      <SortableHead label={t("transactions.customer")} sortKey="customer" sort={qtTable.sort} onSort={qtTable.toggleSort} />
                      <SortableHead label={t("transactions.col_total_ttc", { currency: base })} sortKey="total" sort={qtTable.sort} onSort={qtTable.toggleSort} className="text-right" />
                      <SortableHead label={t("transactions.col_valid_until")} sortKey="validUntil" sort={qtTable.sort} onSort={qtTable.toggleSort} />
                      <SortableHead label={t("transactions.status")} sortKey="status" sort={qtTable.sort} onSort={qtTable.toggleSort} />
                      <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {qtTable.pagedData.map((q) => (
                      <TableRow key={q.id} className="text-xs cursor-pointer hover:bg-muted/40" data-testid="sales-row" title={t("transactions.view_detail")} onClick={() => openSalesView({ kind: "qt", doc: q.raw })}>
                        <SelectBox checked={selQt.has(q.quoteId)} onChange={() => setSelQt((s) => flip(s, q.quoteId))} label={t("transactions.select_quote", { number: q.id })} />
                        <TableCell className="font-mono text-primary"><Button type="button" variant="link" size="compact"
                          className="h-auto max-w-full whitespace-normal p-0 text-left font-mono max-md:min-h-11 max-md:text-base"
                          onClick={(event) => { event.stopPropagation(); openSalesView({ kind: "qt", doc: q.raw }, event.currentTarget); }}>{q.id}</Button></TableCell>
                        <TableCell>{q.date}</TableCell>
                        <TableCell className="font-medium">{q.customer}</TableCell>
                        <TableCell className="text-right font-mono">{fmt(Number((q as { total_ttc?: number }).total_ttc ?? q.total))}</TableCell>
                        <TableCell className="text-muted-foreground">{q.validUntil}</TableCell>
                        <TableCell>
                          <Badge className={`text-[10px] ${statusStyle(q.status)}`} variant="outline">
                            {salesStatusLabel[q.status] ?? q.status}
                          </Badge>
                        </TableCell>
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <div className="flex gap-1">
                          {perms?.canCreate && ["draft", "sent", "accepted"].includes(q.status) && (
                            <>
                              <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEditTarget({ kind: "qt", doc: q.raw })}>{t("transactions.edit")}</Button>
                              <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" disabled={deleteQuote.isPending}
                                onClick={async () => { if ((await appConfirm(t("transactions.confirm_delete_quote", { number: q.id })))) deleteQuote.mutate(q.quoteId); }}>{t("transactions.delete")}</Button>
                            </>
                          )}
                          {OPEN_QUOTE.has(q.status) ? (
                            canConfirm ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 text-[10px] gap-1"
                                onClick={() => setConfirmConvertId(q.quoteId)}
                              >
                                <ArrowRight className="w-3 h-3" />
                                {t("transactions.create_sales_order")}
                              </Button>
                            ) : (
                              <Badge variant="outline" className="text-[10px] gap-1" role="img" aria-label={t("transactions.action_locked", { hint: SALES_ROLE_HINTS.confirm })} title={SALES_ROLE_HINTS.confirm}>
                                <Lock className="w-3 h-3" />
                                {t("transactions.confirmation_reserved")}
                              </Badge>
                            )
                          ) : (
                            <span className="text-[10px] text-muted-foreground">—</span>
                          )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <PaginationBar
                page={qtTable.page}
                totalPages={qtTable.totalPages}
                totalItems={qtTable.totalItems}
                pageSize={qtTable.pageSize}
                onPageChange={qtTable.setPage}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* SALES ORDERS */}
        <TabsContent value="orders">
          <Card className="border-border">
            <CardContent className="p-0">
              {(() => {
                const choix = soRows.filter((o) => selSo.has(o.soId));
                const brouillons = choix.filter((o) => o.status === "draft").map((o) => o.soId);
                return (
                  <BulkBar count={choix.length} onClear={() => setSelSo(new Set())}>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => exportToCSV(choix.map((o) => ({ numero: o.id, date: o.date, client: o.customer, devis: o.qtRef, ttc: o.total, statut: o.status })),
                      [{ key: "numero", header: t("transactions.col_order_no") }, { key: "date", header: t("transactions.date") }, { key: "client", header: t("transactions.customer") }, { key: "devis", header: t("transactions.quote") }, { key: "ttc", header: t("transactions.total_ttc") }, { key: "statut", header: t("transactions.status") }], "commandes-selection")}>{t("transactions.export_selection")}</Button>
                    {canConfirm && brouillons.length > 0 && (
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={bulk.isPending}
                        onClick={() => runBulk("confirmOrders", brouillons, t("transactions.confirm_bulk_confirm_orders", { count: brouillons.length }), () => setSelSo(new Set()))}>
                        {t("transactions.confirm_n", { n: brouillons.length })}
                      </Button>
                    )}
                    {perms?.canCreate && brouillons.length > 0 && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" disabled={bulk.isPending}
                        onClick={() => runBulk("deleteOrders", brouillons, t("transactions.confirm_bulk_delete_orders", { count: brouillons.length }), () => setSelSo(new Set()))}>
                        {t("transactions.delete_n", { n: brouillons.length })}
                      </Button>
                    )}
                  </BulkBar>
                );
              })()}
              <FilterBar
                search={soTable.search}
                onSearch={soTable.setSearch}
                filters={soTable.filters}
                onFilter={soTable.setFilter}
                onClear={soTable.clearFilters}
                filterConfigs={soTable.filterConfigs}
                activeCount={soTable.activeFilterCount}
                searchPlaceholder={t("transactions.search_orders")}
              />
              {loadingSo ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : soTable.pagedData.length === 0 ? (
                <div className="p-4">
                  <SalesEmptyState
                    title={
                      orders.length === 0
                        ? t("transactions.no_orders")
                        : t("transactions.no_orders_match")
                    }
                    filterSummary={filterSummary(soTable.filters.status as string | undefined)}
                    hint={
                      orders.length > 0
                        ? t("transactions.empty_hint")
                        : undefined
                    }
                    missingRoleFor={!canConfirm ? "confirm" : undefined}
                  />
                </div>


              ) : (
                <Table mobileColumns={mobileColumns.orders} aria-label={t("transactions.orders_aria")}>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="w-8"><input type="checkbox" aria-label={t("transactions.select_all_orders")} className="rounded border-input"
                        checked={soTable.pagedData.length > 0 && soTable.pagedData.every((o) => selSo.has(o.soId))}
                        onChange={(e) => setSelSo(e.target.checked ? new Set(soTable.pagedData.map((o) => o.soId)) : new Set())} /></TableHead>
                      <SortableHead label={t("transactions.col_order_no")} sortKey="id" sort={soTable.sort} onSort={soTable.toggleSort} />
                      <SortableHead label={t("transactions.date")} sortKey="date" sort={soTable.sort} onSort={soTable.toggleSort} />
                      <SortableHead label={t("transactions.customer")} sortKey="customer" sort={soTable.sort} onSort={soTable.toggleSort} />
                      <SortableHead label={t("transactions.col_quote_ref")} sortKey="qtRef" sort={soTable.sort} onSort={soTable.toggleSort} />
                      <SortableHead label={t("transactions.col_total_ttc", { currency: base })} sortKey="total" sort={soTable.sort} onSort={soTable.toggleSort} className="text-right" />
                      <SortableHead label={t("transactions.status")} sortKey="status" sort={soTable.sort} onSort={soTable.toggleSort} />
                      <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {soTable.pagedData.map((so) => (
                      <TableRow key={so.id} className="text-xs cursor-pointer hover:bg-muted/40" data-testid="sales-row" title={t("transactions.view_detail")} onClick={() => openSalesView({ kind: "so", doc: so.raw })}>
                        <SelectBox checked={selSo.has(so.soId)} onChange={() => setSelSo((s) => flip(s, so.soId))} label={t("transactions.select_order", { number: so.id })} />
                        <TableCell className="font-mono text-primary"><Button type="button" variant="link" size="compact"
                          className="h-auto max-w-full whitespace-normal p-0 text-left font-mono max-md:min-h-11 max-md:text-base"
                          onClick={(event) => { event.stopPropagation(); openSalesView({ kind: "so", doc: so.raw }, event.currentTarget); }}>{so.id}</Button></TableCell>
                        <TableCell>{so.date}</TableCell>
                        <TableCell className="font-medium">{so.customer}</TableCell>
                        <TableCell className="font-mono text-muted-foreground">{so.qtRef}</TableCell>
                        <TableCell className="text-right font-mono">{fmt(Number((so as { total_ttc?: number }).total_ttc ?? so.total))}</TableCell>
                        <TableCell>
                          <Badge className={`text-[10px] ${statusStyle(so.status)}`} variant="outline">
                            {salesStatusLabel[so.status] ?? so.status}
                          </Badge>
                        </TableCell>
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <div className="flex gap-1">
                            {so.status === "draft" && perms?.canCreate && (
                              <>
                                {!so.raw.quotation_id && (
                                  <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEditTarget({ kind: "so", doc: so.raw })}>{t("transactions.edit")}</Button>
                                )}
                                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" disabled={deleteOrder.isPending}
                                  onClick={async () => { if ((await appConfirm(t(so.raw.quotation_id ? "transactions.confirm_delete_order_from_quote" : "transactions.confirm_delete_order", { number: so.id })))) deleteOrder.mutate(so.soId); }}>{t("transactions.delete")}</Button>
                              </>
                            )}
                            {so.status === "draft" &&
                              (canConfirm ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 text-[10px] gap-1"
                                  onClick={() => setConfirmSoId(so.soId)}
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  {t("transactions.confirm")}
                                </Button>
                              ) : (
                                <Badge variant="outline" className="text-[10px] gap-1" role="img" aria-label={t("transactions.action_locked", { hint: SALES_ROLE_HINTS.confirm })} title={SALES_ROLE_HINTS.confirm}>
                                  <Lock className="w-3 h-3" />
                                  {t("transactions.confirmation_reserved")}
                                </Badge>
                              ))}
                            {(so.status === "confirmed" || so.status === "partially_delivered") &&
                              (canDeliver ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 text-[10px] gap-1"
                                  onClick={(event) => { deliveryTrigger.current = event.currentTarget; setDeliverSoId(so.soId); }}
                                >
                                  <Truck className="w-3 h-3" />
                                  {t("transactions.deliver")}
                                </Button>
                              ) : (
                                <Badge variant="outline" className="text-[10px] gap-1" role="img" aria-label={t("transactions.action_locked", { hint: SALES_ROLE_HINTS.deliver })} title={SALES_ROLE_HINTS.deliver}>
                                  <Lock className="w-3 h-3" />
                                  {t("transactions.delivery_reserved")}
                                </Badge>
                              ))}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <PaginationBar
                page={soTable.page}
                totalPages={soTable.totalPages}
                totalItems={soTable.totalItems}
                pageSize={soTable.pageSize}
                onPageChange={soTable.setPage}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* DELIVERIES */}
        <TabsContent value="deliveries">
          <Card className="border-border">
            <CardContent className="p-0">
              {(() => {
                const choix = dnRows.filter((d) => selDn.has(d.dnId));
                const aFacturer = choix.filter((d) => d.status === "completed" && !d.invoiced).map((d) => d.dnId);
                return (
                  <BulkBar count={choix.length} onClear={() => setSelDn(new Set())}>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => exportToCSV(choix.map((d) => ({ numero: d.id, commande: d.soRef, date: d.date, client: d.customer, statut: d.status, facture: d.invoiced ? t("transactions.yes") : t("transactions.no") })),
                      [{ key: "numero", header: t("transactions.col_delivery_no") }, { key: "commande", header: t("transactions.order") }, { key: "date", header: t("transactions.date") }, { key: "client", header: t("transactions.customer") }, { key: "statut", header: t("transactions.status") }, { key: "facture", header: t("transactions.invoice_prepared") }], "livraisons-selection")}>{t("transactions.export_selection")}</Button>
                    {canInvoice && aFacturer.length > 0 && (
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={bulk.isPending}
                        onClick={() => runBulk("invoiceDeliveries", aFacturer, t("transactions.confirm_bulk_invoice", { count: aFacturer.length }), () => setSelDn(new Set()))}>
                        {t("transactions.prepare_invoices_n", { n: aFacturer.length })}
                      </Button>
                    )}
                  </BulkBar>
                );
              })()}
              <FilterBar
                search={dnTable.search}
                onSearch={dnTable.setSearch}
                filters={dnTable.filters}
                onFilter={dnTable.setFilter}
                onClear={dnTable.clearFilters}
                filterConfigs={dnTable.filterConfigs}
                activeCount={dnTable.activeFilterCount}
                searchPlaceholder={t("transactions.search_deliveries")}
              />
              {loadingDn ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : dnTable.pagedData.length === 0 ? (
                <div className="p-4">
                  <SalesEmptyState
                    title={
                      deliveries.length === 0
                        ? t("transactions.no_deliveries")
                        : t("transactions.no_deliveries_match")
                    }
                    filterSummary={filterSummary(dnTable.filters.status as string | undefined)}
                    hint={
                      deliveries.length > 0
                        ? t("transactions.empty_hint")
                        : undefined
                    }
                    missingRoleFor={
                      !canDeliver ? "deliver" : !canInvoice ? "invoice" : undefined
                    }
                  />
                </div>


              ) : (
                <Table mobileColumns={mobileColumns.deliveries} aria-label={t("transactions.deliveries_aria")}>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="w-8"><input type="checkbox" aria-label={t("transactions.select_all_deliveries")} className="rounded border-input"
                        checked={dnTable.pagedData.length > 0 && dnTable.pagedData.every((d) => selDn.has(d.dnId))}
                        onChange={(e) => setSelDn(e.target.checked ? new Set(dnTable.pagedData.map((d) => d.dnId)) : new Set())} /></TableHead>
                      <SortableHead label={t("transactions.col_delivery_no")} sortKey="id" sort={dnTable.sort} onSort={dnTable.toggleSort} />
                      <SortableHead label={t("transactions.order")} sortKey="soRef" sort={dnTable.sort} onSort={dnTable.toggleSort} />
                      <SortableHead label={t("transactions.date")} sortKey="date" sort={dnTable.sort} onSort={dnTable.toggleSort} />
                      <SortableHead label={t("transactions.customer")} sortKey="customer" sort={dnTable.sort} onSort={dnTable.toggleSort} />
                      <SortableHead label={t("transactions.status")} sortKey="status" sort={dnTable.sort} onSort={dnTable.toggleSort} />
                      <TableHead className="text-[11px] font-medium text-muted-foreground">{t("transactions.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dnTable.pagedData.map((d) => (
                      <TableRow key={d.id} className="text-xs cursor-pointer hover:bg-muted/40" data-testid="sales-row" title={t("transactions.view_detail")} onClick={() => openSalesView({ kind: "dn", doc: d.raw })}>
                        <SelectBox checked={selDn.has(d.dnId)} onChange={() => setSelDn((s) => flip(s, d.dnId))} label={t("transactions.select_delivery", { number: d.id })} />
                        <TableCell className="font-mono text-primary"><Button type="button" variant="link" size="compact"
                          className="h-auto max-w-full whitespace-normal p-0 text-left font-mono max-md:min-h-11 max-md:text-base"
                          onClick={(event) => { event.stopPropagation(); openSalesView({ kind: "dn", doc: d.raw }, event.currentTarget); }}>{d.id}</Button></TableCell>
                        <TableCell className="font-mono text-muted-foreground">{d.soRef}</TableCell>
                        <TableCell>{d.date}</TableCell>
                        <TableCell className="font-medium">{d.customer}</TableCell>
                        <TableCell>
                          <Badge className={`text-[10px] ${statusStyle(d.status)}`} variant="outline">
                            {salesStatusLabel[d.status] ?? d.status}
                          </Badge>
                        </TableCell>
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <div className="flex gap-1 items-center">
                          {d.status === "completed" && canDeliver && (
                            <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setReturnDn(d.raw)}>{t("transactions.return_action")}</Button>
                          )}
                          {d.invoiced ? (
                            <Button asChild size="sm" variant="outline" className="h-auto text-xs"><Link to={`/receivables/transactions?invoice=${encodeURIComponent(d.raw.ar_invoice_id!)}`}>{t("transactions.open_invoice")}</Link></Button>
                          ) : d.status === "completed" ? (
                            canInvoice ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 text-[10px] gap-1"
                                onClick={() => setConfirmInvoiceDnId(d.dnId)}
                              >
                                <Receipt className="w-3 h-3" />
                                {t("transactions.prepare_invoice")}
                              </Button>
                            ) : (
                              <Badge variant="outline" className="text-[10px] gap-1" role="img" aria-label={t("transactions.action_locked", { hint: SALES_ROLE_HINTS.invoice })} title={SALES_ROLE_HINTS.invoice}>
                                <Lock className="w-3 h-3" />
                                {t("transactions.preparation_reserved")}
                              </Badge>
                            )
                          ) : (
                            <span className="text-[10px] text-muted-foreground">—</span>
                          )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <PaginationBar
                page={dnTable.page}
                totalPages={dnTable.totalPages}
                totalItems={dnTable.totalItems}
                pageSize={dnTable.pageSize}
                onPageChange={dnTable.setPage}
              />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="returns">
          <ReturnsTab />
        </TabsContent>
      </Tabs>

      <div className="space-y-4 mt-6">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">{t("transactions.posting_title")}</h2>
        </div>
        <GLPostingKPIsLive module="Sales" />
        <GLBatchHistoryLive module="Sales" />
      </div>

      <CreateQuotationDialog open={showNewQuote} onClose={() => setShowNewQuote(false)} />
      <CreateOrderDialog open={showNewOrder} onClose={() => setShowNewOrder(false)} />
      <SalesDeliveryDialog returnFocusRef={deliveryTrigger} soId={deliverSoId} onClose={() => setDeliverSoId(null)} />
      <SalesDocDialog view={currentSalesView} guide={currentSalesView ? renderSalesGuide(currentSalesView) : undefined} onClose={() => setSalesView(null)} returnFocusRef={salesViewTrigger} />
      <ReturnDialog dn={returnDn} onClose={() => setReturnDn(null)} />
      <EditSalesDocDialog target={editTarget} onClose={() => setEditTarget(null)} />

      <AlertDialog open={!!confirmConvertId} onOpenChange={(o) => !o && setConfirmConvertId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("transactions.create_sales_order_q")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("transactions.create_sales_order_desc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("transactions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (confirmConvertId) await convert.mutateAsync(confirmConvertId);
                setConfirmConvertId(null);
              }}
            >
              {convert.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : t("transactions.create_sales_order")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!confirmSoId} onOpenChange={(o) => !o && setConfirmSoId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("transactions.confirm_order_q")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("transactions.confirm_order_desc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {creditBlock && (
            <div className="space-y-1.5" data-testid="credit-block">
              <p className="text-xs text-destructive">{creditBlock}</p>
              {canOverride ? (
                <>
                  <Label className="text-xs" htmlFor="credit-override-reason">{t("transactions.override_reason_required")}</Label>
                  <Input id="credit-override-reason" className="h-8 text-xs" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{t("transactions.ask_override")}</p>
              )}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => { setCreditBlock(null); setOverrideReason(""); }}>{t("transactions.cancel")}</AlertDialogCancel>
            <Button
              size="sm"
              disabled={confirmSo.isPending || (!!creditBlock && (!canOverride || !overrideReason.trim()))}
              onClick={async () => {
                if (!confirmSoId) return;
                try {
                  await confirmSo.mutateAsync({ soId: confirmSoId, reason: creditBlock ? overrideReason.trim() : undefined });
                  setConfirmSoId(null);
                  setCreditBlock(null);
                  setOverrideReason("");
                } catch (e) {
                  const err = e as { code?: string; message?: string };
                  if (err.code === "QG010" && /Limite de crédit/.test(err.message ?? "")) setCreditBlock(err.message ?? "");
                  else setConfirmSoId(null);
                }
              }}
            >
              {confirmSo.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : creditBlock ? t("transactions.confirm_despite_overrun") : t("transactions.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!confirmInvoiceDnId}
        onOpenChange={(o) => !o && setConfirmInvoiceDnId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("transactions.prepare_invoice_q")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("transactions.prepare_invoice_desc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("transactions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                const invoiceId = confirmInvoiceDnId ? await invoice.mutateAsync(confirmInvoiceDnId) : null;
                setConfirmInvoiceDnId(null);
                if (typeof invoiceId === "string") navigate(`/receivables/transactions?invoice=${encodeURIComponent(invoiceId)}`);
              }}
            >
              {invoice.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : t("transactions.prepare_invoice")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
