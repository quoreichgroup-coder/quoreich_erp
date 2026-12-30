import { SupplierPortalAccess } from "@/components/SupplierPortalAccess";
import type { ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Pencil } from "lucide-react";
import { Attachments } from "@/components/Attachments";
import { amount, day, LedgerList, quantity, text } from "@/components/ledger-grid";
import { ScoreBadge, SupplierEvaluation } from "@/components/SupplierScores";
import { trackingLabel } from "@/components/ShipmentTracking";
import { StatusBadge } from "@/components/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { usePaymentTerms } from "@/hooks/use-ap-payments";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSupplierChangeLog, type Supplier } from "@/hooks/use-ap-data";
import { openAttachment, type Attachment } from "@/hooks/use-attachments";
import { useSupplierItems } from "@/hooks/use-replenishment";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useSupplierScores } from "@/hooks/use-purchase-contracts";
import { useSupplierOverview, type SupplierOverview } from "@/hooks/use-supplier-overview";
import { DOC_TYPE_LABELS, type AttachmentDocType } from "@/lib/attachments";
import { apEffectiveStatus } from "@/lib/ap-invoice-defaults";
import { SETTLEMENT_METHOD_LABELS } from "@/lib/ap-payment-planning";
import { apApprovalLabel, apApprovalTone, apStatusLabel, apStatusTone } from "@/lib/ap-status";
import { dateFr } from "@/lib/document-pdf";
import { formatDateTime, formatNumber, localIsoDate } from "@/lib/locale-format";
import { IMPORT_FILE_STATUS, purchaseStatus, purchaseStatusTone } from "@/lib/purchase-status";
import { bankStatus, SUPPLIER_FIELD_LABELS } from "@/lib/supplier";
import { cn } from "@/lib/utils";

/*
 * Fiche d'un fournisseur (V623) : ce que la société lui a commandé, lui doit et lui a payé, dossiers et documents compris.
 * Consultation seule : la modification garde son propre panneau. Une partie sans droit le dit, elle n'affiche jamais zéro.
 */
const SECTIONS = ["summary", "evaluation", "items", "orders", "files", "invoices", "payments", "documents", "history"] as const;
type Section = (typeof SECTIONS)[number];
type Rows<K extends "purchasing" | "payables", L extends string> = NonNullable<SupplierOverview[K]>[L & keyof NonNullable<SupplierOverview[K]>] extends (infer R)[] ? R : never;
type Order = Rows<"purchasing", "orders">;
type File = Rows<"purchasing", "files">;
type Invoice = Rows<"payables", "invoices">;
const Loading = () => { const { t } = useTranslation("procurement"); return <p role="status" className="p-4 text-sm text-muted-foreground">{t("shared.loading")}</p>; };

function Failed({ query }: { query: { error: Error | null; refetch: () => unknown } }) {
  const { t } = useTranslation("payables");
  return <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 p-3 text-sm text-destructive">{query.error?.message}
    <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={() => void query.refetch()}>{t("transactions.retry")}</Button></div>;
}

/** Tarif de ce fournisseur, saisi dans Approvisionnement → Données de base. */
function Items({ supplierId }: { supplierId: string }) {
  const { t } = useTranslation(["payables", "inventory"]);
  const query = useSupplierItems();
  if (query.isPending) return <Loading />;
  if (query.isError) return <Failed query={query} />;
  return <LedgerList<any> id="supplier-items" rows={(query.data ?? []).filter((r) => r.supplier_id === supplierId)} rowKey={(r) => r.id} rowTestId="supplier-price-row" label={t("payables:supplier_sheet.items")} empty={t("payables:supplier_sheet.no_items")} columns={[
    text("item", t("inventory:replenishment.item"), (r) => [r.item?.code, r.item?.name].filter(Boolean).join(" "), { kind: "primary" }),
    text("reference", t("inventory:replenishment.supplier_ref"), (r) => r.supplier_ref),
    { ...quantity<any>("price", t("inventory:replenishment.price"), (r) => r.unit_price_text ?? r.unit_price ?? 0),
      cell: (r) => r.price_needs_confirmation || (r.unit_price_text ?? r.unit_price) == null ? t("payables:supplier_sheet.price_to_confirm") : `${formatNumber(Number(r.unit_price_text ?? r.unit_price), { maximumFractionDigits: 6 })} ${r.currency ?? ""}` },
    quantity("lead", t("inventory:replenishment.lead_time_d"), (r) => r.lead_time_days ?? 0),
    quantity("minimum", t("inventory:replenishment.minimum"), (r) => r.min_order_qty_text ?? r.min_order_qty ?? 0),
    text("preferred", t("inventory:replenishment.preferred"), (r) => (r.is_preferred ? t("inventory:replenishment.yes") : null), { filter: "values" }),
  ]} />;
}

function History({ supplierId }: { supplierId: string }) {
  const { t } = useTranslation("payables");
  const query = useSupplierChangeLog(supplierId);
  if (query.isPending) return <Loading />;
  if (query.isError) return <Failed query={query} />;
  return <LedgerList<any> id="supplier-history" rows={query.data} rowKey={(r) => String(r.id)} rowTestId="supplier-history-row" label={t("suppliers.changes")} empty={t("supplier_sheet.no_history")} columns={[
    { key: "date", label: t("supplier_sheet.changed_on"), text: (r) => formatDateTime(r.changed_at), sort: (r) => r.changed_at },
    text("field", t("supplier_sheet.field"), (r) => SUPPLIER_FIELD_LABELS[r.field] ?? r.field, { kind: "primary", filter: "values" }),
    text("before", t("supplier_sheet.before"), (r) => r.old_value),
    text("after", t("supplier_sheet.after"), (r) => r.new_value),
  ]} />;
}

type Linked = SupplierOverview["documents"]["rows"][number];
type Payment = Rows<"payables", "payments">;

const LINK = "inline-flex min-h-11 items-center break-words font-medium text-primary underline-offset-4 hover:underline md:min-h-0";
const invoiceLink = (id: string) => `/payables/transactions?invoice=${id}`;

function Facts({ title, testId, facts }: { title: string; testId: string; facts: [string, ReactNode, string?][] }) {
  return <section className="space-y-2">
    <h3 className="text-sm font-semibold">{title}</h3>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-4" data-testid={testId}>
      {facts.map(([label, value, tone]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className={cn("break-words font-medium tabular-nums", tone)}>{value}</dd></div>)}
    </dl>
  </section>;
}

export function SupplierSheet({ supplier, section, onSection, onClose, onEdit, canSeeHistory, returnFocusRef }: {
  supplier: Supplier; section: string | null; onSection: (section: string) => void; onClose: () => void; onEdit?: () => void; canSeeHistory: boolean; returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const { data: terms } = usePaymentTerms();
  const { t } = useTranslation(["payables", "procurement", "platform", "maintenance"]);
  const base = useBaseCurrency();
  const overview = useSupplierOverview(supplier.id);
  const buy = overview.data?.purchasing;
  const owe = overview.data?.payables;
  const score = useSupplierScores(supplier.id, !!buy).data?.[0];
  // Standard EAM : un onglet sans droit n'existe pas ; le résumé dit pourquoi la partie manque.
  const visible = SECTIONS.filter((s) => (["evaluation", "items", "orders", "files"].includes(s) ? !!buy : ["invoices", "payments"].includes(s) ? !!owe : s !== "history" || canSeeHistory));
  const tab: Section = visible.find((s) => s === section) ?? "summary";
  const today = localIsoDate();
  const money = (n: number) => `${formatNumber(Number(n), { maximumFractionDigits: 2 })} ${base}`;
  const bank = bankStatus(supplier);
  const noRight = <p className="rounded-md border border-border p-4 text-sm text-muted-foreground">{t("payables:supplier_sheet.no_right")}</p>;
  const bounded = (shown: number, total: number) => total > shown && <p role="status" className="mb-2 text-xs text-muted-foreground">{t("payables:supplier_sheet.bounded", { shown, total })}</p>;
  // Même calcul du retard que la liste des factures : le statut enregistré ne change qu'au paiement.
  const invoiceStatus = (i: Invoice) => apEffectiveStatus({ ...i, amount_paid: Number(i.total) - Number(i.outstanding) }, today);
  const counts: Partial<Record<Section, number | undefined>> = { orders: buy?.orders_total, files: buy?.files_total, invoices: owe?.invoices_total, payments: owe?.payments_total, documents: overview.data?.documents.total };

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <SidePanelContent size="wide" readOnly returnFocusRef={returnFocusRef} data-testid="supplier-sheet">
      <DialogHeader>
        <div className="flex flex-wrap items-center gap-3 pr-10">
          <DialogTitle className="min-w-0 break-words">{supplier.name}</DialogTitle>
          <StatusBadge status={supplier.status === "active" ? "success" : "neutral"} label={t(supplier.status === "active" ? "payables:suppliers.active" : "payables:suppliers.inactive")} />
          {buy && <ScoreBadge score={score} />}
          {onEdit && <Button size="sm" variant="outline" className="gap-1.5" onClick={onEdit}><Pencil className="size-3.5" aria-hidden />{t("payables:supplier_sheet.edit")}</Button>}
        </div>
        <DialogDescription className="text-xs">{[supplier.legal_name, supplier.city, supplier.country, supplier.tax_id].filter(Boolean).join(" · ") || t("payables:supplier_sheet.description")}</DialogDescription>
      </DialogHeader>
      {overview.isPending && <Loading />}
      {overview.isError && <Failed query={overview} />}
      {overview.data && <Tabs value={tab} onValueChange={onSection}>
        <TabsList className="mb-4 h-auto flex-wrap justify-start">
          {visible.map((s) => <TabsTrigger key={s} value={s}>{t(`payables:supplier_sheet.${s}`)}{counts[s] !== undefined ? ` (${counts[s]})` : ""}</TabsTrigger>)}
        </TabsList>

        <TabsContent value="summary" className="space-y-6">
          <Facts testId="supplier-facts" title={t("payables:supplier_sheet.terms")} facts={[
            [t("payables:suppliers.contact"), [supplier.contact_name, supplier.phone, supplier.email].filter(Boolean).join(" · ") || "—"],
            [t("payables:suppliers.payment_terms"), terms?.find((x) => x.id === supplier.payment_term_id)?.label ?? supplier.payment_terms ?? "—"],
            [t("payables:suppliers.incoterm"), supplier.default_incoterm || "—"],
            [t("payables:suppliers.lead_time"), supplier.lead_time_days ?? "—"],
            [t("payables:suppliers.currency"), supplier.currency || base],
            [t("payables:suppliers.bank_details"), bank === "none" ? "—" : `${supplier.bank_account ?? ""} ${t(bank === "verified" ? "payables:suppliers.bank_verified" : "payables:suppliers.bank_pending")}`.trim(), bank === "pending" ? "text-destructive" : undefined],
          ]} />
          <SupplierPortalAccess supplierId={supplier.id} currency={supplier.currency} />
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{t("payables:supplier_sheet.purchasing")}</h3>
            {!buy ? noRight : <Facts testId="supplier-purchasing" title="" facts={[
              [t("payables:supplier_sheet.ordered_12m"), money(buy.ordered_12m)],
              [t("payables:supplier_sheet.open_orders"), buy.open_orders],
              [t("payables:supplier_sheet.open_value"), money(buy.open_value)],
              [t("payables:supplier_sheet.late_orders"), buy.late_orders, buy.late_orders > 0 ? "text-destructive" : undefined],
              [t("payables:supplier_sheet.average_lead"), buy.average_lead_days == null ? "—" : t("payables:supplier_sheet.lead_days", { days: formatNumber(buy.average_lead_days) })],
              [t("payables:supplier_sheet.on_time_rate"), buy.on_time_rate == null ? "—" : `${formatNumber(buy.on_time_rate)} %`],
            ]} />}
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{t("payables:supplier_sheet.payables")}</h3>
            {!owe ? noRight : <Facts testId="supplier-payables" title="" facts={[
              [t("payables:supplier_sheet.invoices_due"), money(owe.invoices_due)],
              [t("payables:supplier_sheet.overdue"), money(owe.overdue), owe.overdue > 0 ? "text-destructive" : undefined],
              [t("payables:supplier_sheet.credit_notes"), money(owe.credit_notes)],
              [t("payables:supplier_sheet.advances"), money(owe.advances)],
              [t("payables:supplier_sheet.net_balance"), money(owe.net_balance)],
              [t("payables:supplier_sheet.to_approve"), owe.to_approve],
              [t("payables:supplier_sheet.last_payment"), owe.last_payment ? dateFr(owe.last_payment) : "—"],
            ]} />}
          </div>
        </TabsContent>

        <TabsContent value="evaluation"><SupplierEvaluation supplierId={supplier.id} /></TabsContent>

        <TabsContent value="items"><Items supplierId={supplier.id} /></TabsContent>

        <TabsContent value="orders">{buy && <>{bounded(buy.orders.length, buy.orders_total)}
          <LedgerList<Order> id="supplier-orders" rows={buy.orders} rowKey={(o) => o.id} rowTestId="supplier-order-row" label={t("payables:supplier_sheet.orders")} empty={t("payables:supplier_sheet.no_orders")} columns={[
            { key: "number", label: t("procurement:shared.order_no"), kind: "primary", text: (o) => o.po_number, cell: (o) => <Link className={LINK} to={`/procurement/transactions?tab=po&po=${o.id}`}>{o.po_number}</Link> },
            day("date", t("procurement:shared.date"), (o) => o.order_date),
            day("promised", t("procurement:followup.promised_delivery"), (o) => o.promised_date),
            { key: "status", label: t("procurement:shared.status"), filter: "values", text: (o) => purchaseStatus(o.status), cell: (o) => <span className="flex flex-wrap gap-1">
              <Badge variant="outline" className={`text-xs ${purchaseStatusTone(o.status)}`}>{purchaseStatus(o.status)}</Badge>
              {o.followup_state === "late" && <StatusBadge status="error" label={t("payables:supplier_sheet.late_days", { count: o.days_late ?? 0 })} />}</span> },
            amount("total", `${t("procurement:shared.total")} (${base})`, (o) => Number(o.total)),
            amount("remaining", t("procurement:followup.still_to_receive"), (o) => Number(o.value_remaining), true),
          ]} /></>}</TabsContent>

        <TabsContent value="files">{buy && <>{bounded(buy.files.length, buy.files_total)}
          <LedgerList<File> id="supplier-files" rows={buy.files} rowKey={(f) => f.id} rowTestId="supplier-file-row" label={t("payables:supplier_sheet.files")} empty={t("payables:supplier_sheet.no_files")} columns={[
            { key: "number", label: t("procurement:shared.import_file"), kind: "primary", text: (f) => f.file_number, cell: (f) => <Link className={LINK} to={`/procurement/transactions?tab=imports&file=${f.id}`}>{f.file_number}</Link> },
            text("role", t("payables:supplier_sheet.role"), (f) => t(f.as_supplier ? "procurement:shared.supplier" : "procurement:import_files.forwarder"), { filter: "values" }),
            text("status", t("procurement:shared.status"), (f) => IMPORT_FILE_STATUS[f.status] ?? f.status, { filter: "values" }),
            text("tracking", t("procurement:import_files.tracking"), (f) => trackingLabel(f.tracking_state), { filter: "values" }),
            day("departure", t("payables:supplier_sheet.departure"), (f) => f.departure_date),
            day("eta", t("procurement:import_files.eta"), (f) => f.eta),
          ]} /></>}</TabsContent>

        <TabsContent value="invoices">{owe && <>{bounded(owe.invoices.length, owe.invoices_total)}
          <LedgerList<Invoice> id="supplier-invoices" rows={owe.invoices} rowKey={(i) => i.id} rowTestId="supplier-invoice-row" label={t("payables:supplier_sheet.invoices")} empty={t("payables:supplier_sheet.no_invoices")} columns={[
            { key: "number", label: t("payables:transactions.col_invoice_no"), kind: "primary", text: (i) => i.invoice_number, cell: (i) => <Link className={LINK} to={invoiceLink(i.id)}>{i.invoice_number}</Link> },
            day("date", t("payables:transactions.col_date"), (i) => i.invoice_date),
            day("due", t("payables:transactions.col_due"), (i) => i.due_date),
            amount("total", `${t("payables:transactions.col_total")} (${base})`, (i) => Number(i.total)),
            amount("outstanding", t("payables:transactions.col_remaining"), (i) => Number(i.outstanding)),
            { key: "status", label: t("payables:transactions.col_status"), filter: "values", text: (i) => apStatusLabel(invoiceStatus(i)), cell: (i) => <StatusBadge status={apStatusTone(invoiceStatus(i))} label={apStatusLabel(invoiceStatus(i))} /> },
            { key: "approval", label: t("payables:transactions.col_approval"), filter: "values", text: (i) => apApprovalLabel(i.approval_status), cell: (i) => <StatusBadge status={apApprovalTone(i.approval_status)} label={apApprovalLabel(i.approval_status)} /> },
          ]} /></>}</TabsContent>

        <TabsContent value="payments">{owe && <>{bounded(owe.payments.length, owe.payments_total)}
          <LedgerList<Payment> id="supplier-payments" rows={owe.payments} rowKey={(p) => p.id} rowTestId="supplier-payment-row" label={t("payables:supplier_sheet.payments")} empty={t("payables:supplier_sheet.no_payments")} columns={[
            day("date", t("payables:transactions.col_date"), (p) => p.paid_date),
            { key: "document", label: t("payables:supplier_sheet.document"), kind: "primary", text: (p) => p.document_number, cell: (p) => p.invoice_id ? <Link className={LINK} to={invoiceLink(p.invoice_id)}>{p.document_number}</Link> : p.document_number },
            text("kind", t("payables:supplier_sheet.kind"), (p) => t(p.reversal ? "payables:transactions.reversal" : p.kind === "advance" ? "payables:supplier_sheet.kind_advance" : "payables:supplier_sheet.kind_payment"), { filter: "values" }),
            text("method", t("payables:transactions.col_method"), (p) => (SETTLEMENT_METHOD_LABELS as Record<string, string>)[p.payment_method ?? ""] ?? p.payment_method, { filter: "values" }),
            text("reference", t("payables:transactions.col_reference"), (p) => p.reference),
            amount("amount", `${t("payables:transactions.col_amount")} (${base})`, (p) => Number(p.amount)),
          ]} /></>}</TabsContent>

        <TabsContent value="documents" className="space-y-6">
          <Attachments docType="supplier" docId={supplier.id} compact />
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{t("payables:supplier_sheet.linked_documents")}</h3>
            {bounded(overview.data.documents.rows.length, overview.data.documents.total)}
            <LedgerList<Linked> id="supplier-documents" rows={overview.data.documents.rows} rowKey={(d) => d.id} rowTestId="supplier-document-row" label={t("payables:supplier_sheet.linked_documents")} empty={t("payables:supplier_sheet.no_documents")} columns={[
              { key: "file", label: t("payables:supplier_sheet.file_name"), kind: "primary", text: (d) => d.file_name, cell: (d) => <Button variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal break-all p-0 text-left md:min-h-0" onClick={() => void openAttachment(d as unknown as Attachment)}>{d.file_name}</Button> },
              text("type", t("payables:supplier_sheet.document"), (d) => `${DOC_TYPE_LABELS[d.doc_type as AttachmentDocType] ?? d.doc_type} ${d.number}`),
              text("category", t("payables:suppliers.category"), (d) => d.category_label, { filter: "values" }),
              day("date", t("payables:supplier_sheet.filed_on"), (d) => d.uploaded_at.slice(0, 10)),
            ]} />
          </section>
        </TabsContent>

        <TabsContent value="history"><History supplierId={supplier.id} /></TabsContent>
      </Tabs>}
    </SidePanelContent>
  </Dialog>;
}
