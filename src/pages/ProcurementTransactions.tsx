import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { useDocumentPriceContext } from "@/hooks/use-document-item-price";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { decimalWireValue, documentPricesReady, priceSnapshot, restorePriceSnapshot, storedDocumentQuantity, type PriceContext } from "@/lib/document-item-price";
import { useWarehouses } from "@/hooks/use-inventory-data";
import { useWarehouseBins } from "@/hooks/use-warehouse-bins";
import { RfqPanel } from "@/components/Rfqs";
import { ApprovalDelegations } from "@/components/ApprovalDelegations";
import { ImportFiles } from "@/components/ImportFiles";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { exportToCSV } from "@/lib/csv-export";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, check, useBulkRun, useSelection, type Selection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { useEffect, useRef, useState } from "react";
import type React from "react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { BusinessProcessGuide } from "@/components/BusinessProcessGuide";
import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Download, Plus, ShoppingCart, Package, CheckCircle, Truck, FileSearch, BookOpen, Loader2, Undo2 } from "lucide-react";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import {
  useRequisitions, useProcurementWarehouses,
  useCreateRequisition,
  usePurchaseOrders,
  useCreatePurchaseOrder,
  useApprovalQueue,
  useUpdateProcurementDraft,
  useGoodsReceipts,
  useCreateGoodsReceipt,
  useCompleteGoodsReceipt,
  useConvertPRToPO,
  useMyProcurementRoles,
  useProcurementThresholds,
  useProcurementSettings,
} from "@/hooks/use-procurement-data";

import { useSuppliers } from "@/hooks/use-ap-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";
import { isReceivable, linesToReceive, validateReceipt } from "@/lib/goods-receipt";
import { DocumentLinesEditor } from "@/components/DocumentLinesEditor";
import { AnalyticSelectors } from "@/components/AnalyticSelectors";
import { useDocumentAnalytics, useLineAnalytics, type LineAnalytics } from "@/hooks/use-document-analytics";
import { LineAnalyticsEditor } from "@/components/LineAnalyticsEditor";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { dateFr } from "@/lib/document-pdf";
import { PurchaseOrderEditions } from "@/components/DocumentEditions";
import { ProcurementLifecycleActions } from "@/components/ProcurementLifecycleActions";
import { SupplierReturnDialog, SupplierReturnsList } from "@/components/SupplierReturns";
import { ReplenishmentProposalsPanel } from "@/components/Replenishment";
import { PurchaseFollowupPanel } from "@/components/PurchaseFollowup";
import { PurchaseRemainder } from "@/components/PurchaseRemainder";
import { INCOTERMS } from "@/lib/supplier";
import { useSupplierReturns } from "@/hooks/use-supplier-returns";
import { useMyAccess } from "@/hooks/use-my-access";
import { documentFooter, emptyDocLine, toLines, validateDocLines, type DraftDocLine } from "@/lib/document-lines";
import { apiDelete, apiGet, apiPost, isApiEnabled } from "@/api/client";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 3 });

type PoScope = "all" | "local" | "import";
const PO_SCOPE_KEY = "qerp.procurement.po-scope";
function readPoScope(): PoScope {
  try { const v = localStorage.getItem(PO_SCOPE_KEY); return v === "local" || v === "import" ? v : "all"; } catch { return "all"; }
}
const IMPORT_FILE_STATUS: Record<string, string> = lazyValue(() => ({ open: tr("procurement:shared.open"), in_transit: tr("procurement:shared.in_transit"), arrived: tr("procurement:shared.arrived"), cleared: tr("procurement:shared.cleared"), allocated: tr("procurement:transactions.costs_allocated"), closed: tr("procurement:shared.closed") }));

/** Vue des commandes : toutes, locales ou import (V188). */
function PoScopeSwitch({ value, counts, onChange }: { value: PoScope; counts: Record<PoScope, number>; onChange: (v: PoScope) => void }) {
  const { t } = useTranslation("procurement");
  const options: Array<[PoScope, string]> = [["all", t("transactions.all")], ["local", t("transactions.local")], ["import", t("transactions.import")]];
  return (
    <div role="radiogroup" aria-label={t("transactions.order_type")} className="flex flex-wrap gap-1 p-2 border-b border-border" data-testid="po-scope">
      {options.map(([key, label]) => (
        <Button key={key} type="button" size="sm" role="radio" aria-checked={value === key} variant={value === key ? "default" : "outline"}
          className="text-xs" onClick={() => onChange(key)}>{label} ({counts[key]})</Button>
      ))}
    </div>
  );
}

function ImportOrderCells({ po }: { po: any }) {
  const { t } = useTranslation("procurement");
  const file = po.import_file_orders?.[0]?.import_file;
  return <>
    <TableCell className="whitespace-nowrap">{po.currency ?? "—"}{po.incoterm ? ` · ${po.incoterm}` : ""}</TableCell>
    <TableCell className="whitespace-nowrap">{file ? <span><span className="font-mono">{file.file_number}</span> · {IMPORT_FILE_STATUS[file.status] ?? file.status}</span>
      : <span className="text-muted-foreground">{t("transactions.created_on_approval")}</span>}</TableCell>
    <TableCell className="whitespace-nowrap">{file?.eta ?? po.expected_date ?? "—"}</TableCell>
  </>;
}

const mobileColumns = lazyValue(() => ({
  requisitions: [
    { label: tr("procurement:transactions.selection"), kind: "selection" }, { label: tr("procurement:transactions.requisition_no"), kind: "primary" },
    { label: tr("procurement:shared.subject"), wide: true }, { label: tr("procurement:transactions.estimated_total") }, { label: tr("procurement:shared.status") },
    { label: tr("procurement:shared.order") }, { label: tr("procurement:shared.date") }, { label: tr("procurement:shared.actions"), kind: "actions" },
  ],
  orders: [
    { label: tr("procurement:transactions.selection"), kind: "selection" }, { label: tr("procurement:shared.order_no"), kind: "primary" },
    { label: tr("procurement:shared.supplier"), wide: true }, { label: tr("procurement:shared.total") }, { label: tr("procurement:shared.status") },
    { label: tr("procurement:shared.lines") }, { label: tr("procurement:shared.date") }, { label: tr("procurement:shared.actions"), kind: "actions" },
  ],
  ordersImport: [
    { label: tr("procurement:transactions.selection"), kind: "selection" }, { label: tr("procurement:shared.order_no"), kind: "primary" },
    { label: tr("procurement:shared.supplier"), wide: true }, { label: tr("procurement:shared.total") }, { label: tr("procurement:shared.status") },
    { label: tr("procurement:shared.lines") }, { label: tr("procurement:shared.date") }, { label: tr("procurement:transactions.currency_and_incoterm") }, { label: tr("procurement:shared.import_file") }, { label: tr("procurement:transactions.expected_arrival") },
    { label: tr("procurement:shared.actions"), kind: "actions" },
  ],
  receipts: [
    { label: tr("procurement:transactions.receipt_no"), kind: "primary" }, { label: tr("procurement:shared.order") },
    { label: tr("procurement:shared.supplier"), wide: true }, { label: tr("procurement:shared.date") }, { label: tr("procurement:shared.lines") }, { label: tr("procurement:shared.status") },
    { label: tr("procurement:shared.actions"), kind: "actions" },
  ],
} satisfies Record<string, MobileTableColumn[]>));

const statusBadge = (s: string) => {
  switch (s) {
    case "approved": case "converted": case "completed": return "bg-success/15 text-success border-success/20";
    case "draft": case "pending": return "bg-muted text-muted-foreground";
    default: return "bg-warning/15 text-warning border-warning/20";
  }
};

// ── Pièces d'achat : en-tête, lignes, pied ─────────────────────────────
// Le pied (total) est calculé à partir des lignes, jamais saisi ; la base le recalcule de même.

function useMyTenantId() {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<{ tenant_id: string } | null>("/api/v1/me");
      const { data } = await supabase.from("profiles").select("tenant_id").eq("id", user!.id).single();
      return data;
    },
    enabled: !!user,
  });
  return data?.tenant_id as string | undefined;
}

type LineWithAnalytics = DraftDocLine & { id?: string; analytics?: LineAnalytics };

const toDraftLines = (rows: any[] | undefined, price: string, original: PriceContext): LineWithAnalytics[] =>
  rows && rows.length
    ? rows.map((l) => {
      const quantity = storedDocumentQuantity(l);
      return { id: l.id, description: l.description ?? "", quantity,
        unitPrice: String(l.price_amount ?? l.currency_price_text ?? l.base_price_text ?? l[price] ?? ""),
        ...restorePriceSnapshot(l, original, quantity), requisition_line_id: l.requisition_line_id };
    })
    : [emptyDocLine()];

/** Lignes enregistrables (libellé renseigné), chacune avec ses sections. */
function withAnalytics(lines: DraftDocLine[]) {
  const kept = (lines as LineWithAnalytics[]).filter((l) => l.description.trim() !== "");
  return toLines(kept).map((l, i) => ({ ...l, id: kept[i].id, analytics: kept[i].analytics }));
}

/** En modification : sections de chaque ligne existante, reportées sur les lignes du formulaire (même ordre). */
function useEditLineAnalytics(kind: "PR" | "PO", rows: any[] | undefined, setLines: (f: (ls: DraftDocLine[]) => DraftDocLine[]) => void) {
  const ids = (rows ?? []).map((r) => r.id as string).filter(Boolean);
  const { data } = useLineAnalytics(kind, ids);
  useEffect(() => {
    if (!data || data.size === 0) return;
    setLines((ls) => ls.map((l, i) => (ids[i] && data.get(ids[i]) ? { ...l, analytics: data.get(ids[i]) } as DraftDocLine : l)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
}

function ProcurementPlanningFields({ prefix, warehouseId, requiredDate, onWarehouse, onDate }: {
  prefix: string; warehouseId: string; requiredDate: string;
  onWarehouse: (id: string) => void; onDate: (date: string) => void;
}) {
  const { t } = useTranslation("procurement");
  const warehouses = useProcurementWarehouses();
  const list = warehouses.data ?? [];
  return <div className="grid min-w-0 gap-3 sm:grid-cols-2">
    <div>
      <Label className="text-xs" htmlFor={prefix + "-warehouse"}>{t("transactions.destination_warehouse")}</Label>
      <select id={prefix + "-warehouse"} className="min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:min-h-9 sm:text-sm"
        value={warehouseId} onChange={event => onWarehouse(event.target.value)}>
        <option value="">{t("transactions.unassigned")}</option>
        {warehouseId && !list.some(w => w.id === warehouseId) && <option value={warehouseId}>{t("transactions.assigned_warehouse")}</option>}
        {list.map(w => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
      </select>
      {warehouses.isError && <Button size="sm" variant="outline" onClick={() => void warehouses.refetch()}>{t("transactions.reload_warehouses")}</Button>}
    </div>
    <div>
      <Label className="text-xs" htmlFor={prefix + "-required"}>{t("transactions.required_date")}</Label>
      <Input id={prefix + "-required"} type="date" className="min-h-11 sm:min-h-9" value={requiredDate} onChange={event => onDate(event.target.value)} />
    </div>
  </div>;
}

function CreateRequisitionDialog({ open, onOpenChange, edit, returnFocusRef }: { open: boolean; onOpenChange: (v: boolean) => void; edit?: any; returnFocusRef?: React.RefObject<HTMLElement | null> }) {
  const { t } = useTranslation("procurement");
  const { user } = useAuth();
  const tenantId = useMyTenantId();
  const createPR = useCreateRequisition();
  const updateDraft = useUpdateProcurementDraft();
  const [desc, setDesc] = useState(edit?.description ?? "");
  const [reqDate, setReqDate] = useState<string>(() => edit?.request_date ?? new Date().toISOString().slice(0, 10));
  const [warehouseId, setWarehouseId] = useState(edit?.warehouse_id ?? "");
  const [requiredDate, setRequiredDate] = useState(edit?.required_date ?? "");
  const scope = { warehouse_id: warehouseId || null, required_date: requiredDate || null };
  const priceContext = useDocumentPriceContext("procurement", reqDate, null, edit?.supplier_id ?? undefined);
  const [lines, setLines] = useState<DraftDocLine[]>(() => toDraftLines(edit?.lines, "estimated_unit_cost", priceContext));
  const [error, setError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<Record<string, string>>({});
  const saved = useDocumentAnalytics("PR", edit?.id);
  useEffect(() => { if (saved.data) setAnalytics(saved.data); }, [saved.data]);
  useEditLineAnalytics("PR", edit?.lines, setLines);
  const reset = () => { setDesc(""); setWarehouseId(""); setRequiredDate(""); setReqDate(new Date().toISOString().slice(0, 10)); setLines([emptyDocLine()]); setError(null); setAnalytics({}); };

  const handleSubmit = () => {
    if (!desc.trim()) { setError(t("transactions.subject_requisition_required")); return; }
    const problem = validateDocLines(lines) || (!documentPricesReady(lines, priceContext) && t("transactions.confirm_price_context_document"));
    if (problem) { setError(problem); return; }
    if (!tenantId || !user) { setError(t("transactions.profile_still_loading_please_try")); return; }
    const rows = withAnalytics(lines);
    const estimatedTotal = decimalWireValue(documentFooter(lines).totalText);
    if (edit) {
      updateDraft.mutate(
        { docType: "PR", id: edit.id, header: { ...scope, description: desc.trim(), request_date: reqDate, estimated_total: estimatedTotal }, lines: rows, analytics },
        { onSuccess: () => onOpenChange(false) });
      return;
    }
    createPR.mutate({
      description: desc.trim(),
      request_date: reqDate,
      ...scope,
      estimated_total: estimatedTotal,
      tenant_id: tenantId,
      requested_by: user.id,
      lines: rows.map((l) => ({ ...priceSnapshot(l), description: l.description, quantity: l.quantity, estimated_unit_cost: l.unitPrice, analytics: l.analytics })),
      analytics,
    }, { onSuccess: () => { onOpenChange(false); reset(); } });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="max-w-3xl" returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{edit ? t("transactions.edit_requisition", { pr_number: edit.pr_number }) : t("transactions.new_purchase_requisition")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-3"><Label className="text-xs" htmlFor="pr-desc">{t("transactions.subject_of_the_requisition")}</Label>
              <Input id="pr-desc" value={desc} onChange={e => setDesc(e.target.value)} placeholder={t("transactions.e_g_equipment_accounting_department")} /></div>
            <div><Label className="text-xs" htmlFor="pr-date">{t("transactions.requisition_date")}</Label>
              <Input id="pr-date" type="date" value={reqDate} onChange={e => setReqDate(e.target.value)} /></div>
          </div>
          <ProcurementPlanningFields prefix="pr" warehouseId={warehouseId} requiredDate={requiredDate} onWarehouse={setWarehouseId} onDate={setRequiredDate} />
          <DocumentLinesEditor priceContext={priceContext} lines={lines} onChange={setLines} priceLabel={t("transactions.estimated_cost")} smartNotes />
          <AnalyticSelectors date={reqDate} value={analytics} idPrefix="pr"
            onChange={(axis, value) => setAnalytics((a) => ({ ...a, [axis]: value }))} />
          <LineAnalyticsEditor lines={lines as LineWithAnalytics[]} onChange={(ls) => setLines(ls)} date={reqDate} idPrefix="pr" />
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
          <Button size="sm" onClick={handleSubmit} disabled={createPR.isPending}>
            {(createPR.isPending || updateDraft.isPending) && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{edit ? t("common:actions.save") : t("shared.create_requisition")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreatePODialog({ open, onOpenChange, edit, returnFocusRef }: { open: boolean; onOpenChange: (v: boolean) => void; edit?: any; returnFocusRef?: React.RefObject<HTMLElement | null> }) {
  const { t } = useTranslation("procurement");
  const { user } = useAuth();
  const tenantId = useMyTenantId();
  const createPO = useCreatePurchaseOrder();
  const updateDraft = useUpdateProcurementDraft();
  const { data: suppliers } = useSuppliers();
  const [supplierId, setSupplierId] = useState(edit?.supplier_id ?? "");
  const [orderDate, setOrderDate] = useState(() => edit?.order_date ?? new Date().toISOString().slice(0, 10));
  const [expectedDate, setExpectedDate] = useState<string>(edit?.expected_date ?? "");
  const [warehouseId, setWarehouseId] = useState(edit?.warehouse_id ?? "");
  const [requiredDate, setRequiredDate] = useState(edit?.required_date ?? "");
  const scope = { warehouse_id: warehouseId || null, required_date: requiredDate || null };
  const [incoterm, setIncoterm] = useState<string>(edit?.incoterm ?? "");
  // V188 : vide = la base propose « import » si le pays (ou la devise) du fournisseur est étranger.
  const [supplyType, setSupplyType] = useState<"" | "local" | "import">(edit?.supply_type ?? "");
  // Devise (V126) : celle du fournisseur est proposée ; les coûts saisis sont alors en devise, convertis par la base.
  const baseCurrency = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  const [currency, setCurrency] = useState<string>(edit?.currency ?? "");
  const [rate, setRate] = useState<string>(edit?.currency && edit?.exchange_rate != null ? String(edit.exchange_rate) : "");
  const priceContext = useDocumentPriceContext("procurement", orderDate, currency, supplierId);
  const [lines, setLines] = useState<DraftDocLine[]>(() => toDraftLines(edit?.lines, edit?.currency ? "fx_unit_cost" : "unit_cost", priceContext));
  const supplier: any = (suppliers || []).find((s: any) => s.id === supplierId);
  const foreign = Boolean(currency) && currency !== baseCurrency;
  const rateN = rate === "" ? null : Number(rate.replace(",", "."));
  const fx = { currency: foreign ? currency : null, exchange_rate: foreign ? rateN : null };
  const [error, setError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<Record<string, string>>({});
  const saved = useDocumentAnalytics("PO", edit?.id);
  useEffect(() => { if (saved.data) setAnalytics(saved.data); }, [saved.data]);
  useEditLineAnalytics("PO", edit?.lines, setLines);
  const reset = () => { setSupplierId(""); setWarehouseId(""); setRequiredDate(""); setLines([emptyDocLine()]); setError(null); setAnalytics({}); };

  const handleSubmit = () => {
    if (!supplierId) { setError(t("transactions.select_the_supplier")); return; }
    const problem = validateDocLines(lines) || (!documentPricesReady(lines, priceContext) && t("transactions.confirm_price_context_document"));
    if (problem) { setError(problem); return; }
    if (!tenantId || !user) { setError(t("transactions.profile_still_loading_please_try")); return; }
    if (foreign && rateN != null && (!Number.isFinite(rateN) || rateN <= 0)) { setError(t("transactions.invalid_order_exchange_rate")); return; }
    if (edit) {
      updateDraft.mutate(
        { docType: "PO", id: edit.id, header: { ...scope, supplier_id: supplierId, order_date: orderDate, expected_date: expectedDate || null, incoterm: incoterm || null, supply_type: supplyType || null, ...fx }, lines: withAnalytics(lines), analytics },
        { onSuccess: () => onOpenChange(false) });
      return;
    }
    createPO.mutate({
      supplier_id: supplierId,
      order_date: orderDate,
      expected_date: expectedDate || null,
      ...scope,
      incoterm: incoterm || null,
      supply_type: supplyType || null,
      ...fx,
      total: decimalWireValue(documentFooter(lines, foreign).totalText),
      tenant_id: tenantId,
      created_by: user.id,
      lines: withAnalytics(lines).map((l) => ({ ...priceSnapshot(l), description: l.description, quantity: l.quantity, unit_cost: l.unitPrice, analytics: l.analytics })),
      analytics,
    }, { onSuccess: () => { onOpenChange(false); reset(); } });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="max-w-3xl" returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{edit ? t("transactions.edit_order", { po_number: edit.po_number }) : t("transactions.new_purchase_order")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div><Label className="text-xs" htmlFor="po-supplier">{t("shared.supplier")}</Label>
              <select id="po-supplier" className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm"
                value={supplierId} onChange={(e) => {
                  setSupplierId(e.target.value);
                  const cur = (suppliers || []).find((s: any) => s.id === e.target.value)?.currency ?? "";
                  if (!edit) setCurrency(cur && cur !== baseCurrency ? cur : "");
                }}>
                <option value="">{t("shared.select")}</option>
                {(suppliers || []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div><Label className="text-xs" htmlFor="po-date">{t("shared.order_date")}</Label>
              <Input id="po-date" type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} /></div>
            <div><Label className="text-xs" htmlFor="po-expected">{t("transactions.expected_delivery")}</Label>
              <Input id="po-expected" type="date" min={orderDate} value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
              {!expectedDate && <p className="text-[10px] text-muted-foreground mt-0.5">{t("transactions.blank_order_date_day_supplier", { count: supplier?.lead_time_days ?? 0 })}</p>}</div>
            <div><Label className="text-xs" htmlFor="po-incoterm">{t("shared.incoterm")}</Label>
              <select id="po-incoterm" className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm" value={incoterm} onChange={(e) => setIncoterm(e.target.value)}>
                <option value="">{supplier?.default_incoterm ? t("transactions.supplier_default", { default_incoterm: supplier.default_incoterm }) : "—"}</option>
                {INCOTERMS.map((i) => <option key={i.code} value={i.code}>{i.code} — {i.label}</option>)}
              </select></div>
          </div>
          <ProcurementPlanningFields prefix="po" warehouseId={warehouseId} requiredDate={requiredDate} onWarehouse={setWarehouseId} onDate={setRequiredDate} />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" data-testid="po-currency">
            <div><Label className="text-xs" htmlFor="po-currency-select">{t("transactions.currency")}</Label>
              <select id="po-currency-select" className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm"
                value={currency || baseCurrency} onChange={(e) => setCurrency(e.target.value === baseCurrency ? "" : e.target.value)}>
                {currencyChoices(baseCurrency, rates, supplier?.currency ?? null).map((c) => <option key={c} value={c}>{c === baseCurrency ? t("transactions.company_currency", { currency: c }) : c}</option>)}
              </select></div>
            {foreign && <div><Label className="text-xs" htmlFor="po-rate">{t("transactions.rate_1_in", { currency, base_currency: baseCurrency })}</Label>
              <Input id="po-rate" inputMode="decimal" className="text-right" placeholder={t("transactions.blank_todays_rate")} value={rate} onChange={(e) => setRate(e.target.value)} /></div>}
            {foreign && <p className="text-[11px] text-muted-foreground self-end sm:col-span-2">{t("transactions.costs_entered_receipt_valued_cost", { currency })}</p>}
            <div><Label className="text-xs" htmlFor="po-supply-type">{t("transactions.order_type_2")}</Label>
              <select id="po-supply-type" className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm"
                value={supplyType} onChange={(e) => setSupplyType(e.target.value as "" | "local" | "import")}>
                <option value="">{t("transactions.automatic_supplier_country")}</option>
                <option value="local">{t("transactions.local_2")}</option>
                <option value="import">{t("transactions.import")}</option>
              </select>
              {supplyType === "import" || (!supplyType && supplier?.country && edit?.supply_type === "import")
                ? <p className="text-[10px] text-muted-foreground mt-0.5">{t("transactions.import_file_opened_approval_depending")}</p> : null}</div>
          </div>
          <DocumentLinesEditor priceContext={priceContext} lines={lines} onChange={setLines} foreign={foreign} />
          <AnalyticSelectors date={orderDate} value={analytics} idPrefix="po"
            onChange={(axis, value) => setAnalytics((a) => ({ ...a, [axis]: value }))} />
          <LineAnalyticsEditor lines={lines as LineWithAnalytics[]} onChange={(ls) => setLines(ls)} date={orderDate} idPrefix="po" />
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
          <Button size="sm" onClick={handleSubmit} disabled={createPO.isPending}>
            {(createPO.isPending || updateDraft.isPending) && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{edit ? t("common:actions.save") : t("transactions.create_order")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Main Component ──────────────────────────────────────────────────

// ── Create Goods Receipt Dialog ───────────────────────────────────────
// En-tête (commande, date) puis lignes (quantité reçue par ligne de commande, plafonnée au
// restant) ; la base crée la réception en attente, ajoute les lignes et la valide (V34).

function CreateReceiptDialog({ open, onOpenChange, pos, grs, returns = [], refreshing = false, returnFocusRef, initialPoId }: {
  returns?: { po_line_id: string; quantity: number; replacement_expected: boolean }[];
  open: boolean; onOpenChange: (v: boolean) => void; pos: any[]; grs: any[]; refreshing?: boolean;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  initialPoId?: string;
}) {
  const { t } = useTranslation("procurement");
  const { user } = useAuth();
  const cur = useBaseCurrency();
  const createGR = useCreateGoodsReceipt();
  const [supplierId, setSupplierId] = useState("");
  const [poId, setPoId] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [warehouseId, setWarehouseId] = useState("");
  const { data: receiptWarehouses = [] } = useProcurementWarehouses();
  // ST-26 (V371) : dans un dépôt géré par emplacement, l'emplacement de rangement se choisit par ligne ;
  // vide = emplacement fixe de l'article, sinon zone de réception du dépôt.
  const { data: allWarehouses = [] } = useWarehouses();
  const binManaged = !!allWarehouses.find((w) => w.id === warehouseId)?.bin_managed;
  const { data: warehouseBins = [] } = useWarehouseBins(binManaged ? warehouseId : undefined);
  const activeBins = binManaged ? warehouseBins.filter((b) => b.active) : [];
  const [binOf, setBinOf] = useState<Record<string, string>>({});
  const [qty, setQty] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  // Fournisseur d'abord (SAP MIGO, Sage X3 réception) : on ne réceptionne que ses commandes.
  const receivableAll = pos.filter((p) => isReceivable(p.status));
  const supplierOptions = Array.from(
    new Map(receivableAll.map((p) => [p.supplier_id, p.supplier?.name ?? "—"])).entries(),
  ).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  const receivable = receivableAll.filter((p) => p.supplier_id === supplierId);
  const po = receivable.find((p) => p.id === poId);
  const lines = po ? linesToReceive(po.id, po.lines ?? [], grs, returns) : [];

  // Pied de la réception : quantité et valeur (au coût de la ligne de commande) reçues maintenant.
  const parsedQtyOf = (id: string) => Number(String(qty[id] ?? "").replace(",", "."));
  const qtyOf = (id: string) => { const n = parsedQtyOf(id); return Number.isFinite(n) && n > 0 ? n : 0; };
  const receivedNow = lines.reduce((s, l) => s + qtyOf(l.id), 0);
  const receivedValue = lines.reduce((s, l) => s + qtyOf(l.id) * Number(l.unit_cost || 0), 0);
  const reset = () => { setSupplierId(""); setPoId(""); setWarehouseId(""); setQty({}); setBinOf({}); setError(null); };
  const chooseSupplier = (id: string) => { setSupplierId(id); setPoId(""); setWarehouseId(""); setQty({}); setBinOf({}); setError(null); };
  const choosePo = (id: string) => {
    setPoId(id);
    const p = receivable.find((x) => x.id === id);
    setWarehouseId(p?.warehouse_id ?? ""); setBinOf({});
    const l = p ? linesToReceive(p.id, p.lines ?? [], grs, returns) : [];
    setQty(Object.fromEntries(l.map((x) => [x.id, String(x.remaining)])));
    setError(null);
  };
  const initialized = useRef(false);
  useEffect(() => {
    if (!open) { initialized.current = false; return; }
    if (initialized.current) return;
    initialized.current = true;
    const initial = pos.find(p => p.id === initialPoId && isReceivable(p.status));
    setSupplierId(initial?.supplier_id ?? "");
    setPoId(initial?.id ?? "");
    setWarehouseId(initial?.warehouse_id ?? "");
    setQty(initial ? Object.fromEntries(linesToReceive(initial.id, initial.lines ?? [], grs, returns).map(l => [l.id, String(l.remaining)])) : {});
    setError(null);
  }, [open, initialPoId, pos, grs, returns]);
  // Réceptions rechargées pendant que la fenêtre est ouverte (réception précédente tout juste enregistrée, ou simple
  // rechargement en arrière-plan) : le restant est recalculé, mais une quantité déjà saisie est gardée tant qu'elle ne
  // dépasse pas ce restant (elle était écrasée par le restant complet).
  useEffect(() => {
    if (!poId) return;
    const p = receivable.find((x) => x.id === poId);
    const l = p ? linesToReceive(p.id, p.lines ?? [], grs, returns) : [];
    setQty((prev) => Object.fromEntries(l.map((x) => {
      const typed = prev[x.id];
      const n = typed == null || typed === "" ? NaN : Number(String(typed).replace(",", "."));
      return [x.id, Number.isFinite(n) && n <= Number(x.remaining) ? typed : String(x.remaining)];
    })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grs]);

  const submit = (complete: boolean) => {
    if (!po || !user) return;
    const entries = lines.map((l) => ({ po_line_id: l.id, item_id: l.item_id, quantity: parsedQtyOf(l.id), remaining: l.remaining }));
    const problem = validateReceipt(entries);
    if (problem) { setError(problem); return; }
    createGR.mutate({
      po_id: po.id,
      tenant_id: po.tenant_id,
      received_by: user.id,
      receipt_date: date,
      warehouse_id: warehouseId || null,
      complete,
      lines: entries.filter((e) => e.quantity > 0).map((e) => ({ po_line_id: e.po_line_id, item_id: e.item_id ?? undefined, quantity_received: e.quantity,
        ...(binManaged && binOf[e.po_line_id] ? { bin_id: binOf[e.po_line_id] } : {}) })),
    }, { onSuccess: () => { onOpenChange(false); reset(); } });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="max-w-2xl" returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{t("transactions.new_goods_receipt")}</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">{t("transactions.service_quantity_progress_achieved_0")}</p>
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <Label className="text-xs" htmlFor="gr-supplier">{t("shared.supplier")}</Label>
              <select id="gr-supplier" className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm" value={supplierId}
                onChange={(e) => chooseSupplier(e.target.value)}>
                <option value="">{t("shared.select")}</option>
                {supplierOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </div>
            <div>
              <Label className="text-xs" htmlFor="gr-po">{t("shared.order")}</Label>
              <select id="gr-po" className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm" value={poId}
                onChange={(e) => choosePo(e.target.value)} disabled={!supplierId}>
                <option value="">{supplierId ? t("shared.select") : t("transactions.select_the_supplier_first")}</option>
                {receivable.map((p) => <option key={p.id} value={p.id}>{p.po_number} · {p.order_date}</option>)}
              </select>
            </div>
            <div>
              <Label className="text-xs" htmlFor="gr-warehouse">{t("transactions.receiving_warehouse")}</Label>
              <select id="gr-warehouse" className="min-w-0 max-w-full w-full h-9 px-3 rounded-md border border-input bg-background text-sm" value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setBinOf({}); }}>
                <option value="">{t("transactions.unassigned")}</option>
                {warehouseId && !receiptWarehouses.some(w => w.id === warehouseId) && <option value={warehouseId}>{t("transactions.warehouse_stated_order")}</option>}
                {receiptWarehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}{w.kind === "consolidation" ? t("transactions.consolidation") : w.kind === "transit" ? t("transactions.transit") : ""}</option>)}
              </select>
            </div>
            <div>
              <Label className="text-xs" htmlFor="gr-date">{t("transactions.receipt_date")}</Label>
              <Input id="gr-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          {receivableAll.length === 0 && <p className="text-xs text-muted-foreground">{t("transactions.no_approved_order_receive")}</p>}
          {po && (
            <Table aria-label={t("transactions.receipt_lines")}><TableHeader><TableRow className="bg-muted/30">
              <TableHead className="text-xs">{t("shared.line")}</TableHead>
              <TableHead className="text-xs text-right">{t("transactions.ordered")}</TableHead>
              <TableHead className="text-xs text-right">{t("transactions.already_received")}</TableHead>
              <TableHead className="text-xs text-right">{t("transactions.remaining")}</TableHead>
              <TableHead className="text-xs text-right">{t("transactions.received_now")}</TableHead>
              {binManaged && <TableHead className="text-xs">{t("transactions.bin")}</TableHead>}
            </TableRow></TableHeader>
            <TableBody>
              {lines.map((l, i) => (
                <TableRow key={l.id} className="text-xs">
                  <TableCell>{l.description}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(l.quantity)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(l.received)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(l.remaining)}</TableCell>
                  <TableCell className="text-right">
                    <Input aria-label={t("transactions.quantity_received_line", { line: i + 1 })} inputMode="decimal" className="h-8 w-24 ml-auto text-right text-xs"
                      value={qty[l.id] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))} disabled={l.remaining === 0} />
                  </TableCell>
                  {binManaged && <TableCell>
                    <select aria-label={t("transactions.bin_line", { line: i + 1 })} className="h-8 w-full min-w-24 rounded-md border border-input bg-background px-2 text-xs"
                      value={binOf[l.id] ?? ""} onChange={(e) => setBinOf((b) => ({ ...b, [l.id]: e.target.value }))} disabled={l.remaining === 0}>
                      <option value="">{t("transactions.automatic")}</option>
                      {activeBins.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
                    </select>
                  </TableCell>}
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow className="text-xs font-medium">
                <TableCell colSpan={4}>{t("transactions.total_received_now_value_order")}</TableCell>
                <TableCell className="text-right tabular-nums" data-testid="gr-footer">
                  {fmt(receivedNow)} · {fmt(receivedValue)} {cur}
                </TableCell>
                {binManaged && <TableCell />}
              </TableRow>
            </TableFooter></Table>
          )}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => submit(false)} disabled={!po || createGR.isPending || refreshing}>{t("transactions.save_as_pending")}</Button>
          <Button size="sm" onClick={() => submit(true)} disabled={!po || createGR.isPending || refreshing}>
            {createGR.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{t("transactions.save_and_validate")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Lecture d'une pièce d'achat : en-tête, lignes, pied ───────────────

/* ──────── ACTIONS GROUPÉES (demandes, commandes) ──────── */
const STATUT_ACHAT: Record<string, string> = lazyValue(() => ({
  draft: tr("procurement:shared.draft"), pending_approval: tr("procurement:shared.pending_approval"), approved: tr("procurement:shared.approved"), rejected: tr("procurement:shared.rejected"), cancelled: tr("procurement:shared.cancelled"),
  converted: tr("procurement:shared.converted"), ordered: tr("procurement:shared.ordered"), partially_received: tr("procurement:transactions.partially_received"), received: tr("procurement:shared.received"), closed: tr("procurement:shared.closed_2"),
}));
const statutAchat = (s: string) => STATUT_ACHAT[s] ?? s;

function ProcurementBulkBar({ docType, sel, approvals }: { docType: "PR" | "PO"; sel: Selection<any>; approvals: any[] }) {
  const { t } = useTranslation("procurement");
  const bulk = useBulkRun();
  const db = supabase as any;
  const docs = sel.chosen;
  const pendingOf = (id: string) => approvals.filter((a) => a.doc_id === id && a.status === "pending").sort((a, b) => a.level_order - b.level_order)[0];
  const { data: access } = useMyAccess();
  const peutSaisir = (access?.permissions ?? []).includes(docType === "PR" ? "procurement.requisition" : "procurement.order");
  const editables = peutSaisir ? docs.filter((d) => d.status === "draft" || d.status === "rejected").map((d) => d.id) : [];
  const enApprobation = docs.filter((d) => d.status === "pending_approval" && pendingOf(d.id)).map((d) => d.id);
  const annulables = docs.filter((d) => !["cancelled", "converted", "received", "closed"].includes(d.status)).map((d) => d.id);
  const invalidate = ["purchase-requisitions", "purchase-orders", "procurement-approvals", "budget-status"];
  const nom = docType === "PR" ? t("transactions.requisition_s") : t("transactions.order_s");
  const go = async (ids: string[], question: string, done: string, run: (id: string) => Promise<void>) => {
    if (ids.length && (await appConfirm(question))) bulk.mutate({ ids, run, done, invalidate }, { onSuccess: sel.clear });
  };
  const cols = docType === "PR"
    ? [{ key: "numero", header: t("transactions.requisition_no") }, { key: "objet", header: t("shared.subject") }, { key: "total", header: t("transactions.estimated_total") }, { key: "statut", header: t("shared.status") }, { key: "date", header: t("shared.date") }]
    : [{ key: "numero", header: t("shared.order_no") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "total", header: t("shared.total") }, { key: "statut", header: t("shared.status") }, { key: "date", header: t("shared.date") }];
  const rows = docs.map((d) => docType === "PR"
    ? { numero: d.pr_number, objet: d.description ?? "", total: Number(d.estimated_total ?? 0), statut: statutAchat(d.status), date: d.request_date }
    : { numero: d.po_number, fournisseur: d.supplier?.name ?? "", total: Number(d.total ?? 0), statut: statutAchat(d.status), date: d.order_date });
  return (
    <BulkBar count={docs.length} onClear={sel.clear} testId={`bulk-bar-${docType.toLowerCase()}`}>
      <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportTable(f, rows as any[], cols as any, docType === "PR" ? "demandes-achat-selection" : "commandes-selection", docType === "PR" ? t("shared.purchase_requisitions") : t("transactions.purchase_orders"))}>{t("shared.export")}</ExportMenu>
      <BulkButton count={editables.length} label={t("shared.submit")} disabled={bulk.isPending}
        onClick={() => go(editables, t("transactions.submit_for_approval", { count: editables.length, noun: nom }), t("transactions.submitted", { noun: nom }),
          async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/procurement/documents/${docType}/${id}/submit`, {}); return; } check(await db.rpc("procurement_submit", { _doc_type: docType, _doc_id: id })); })} />
      <BulkButton count={enApprobation.length} label={t("transactions.approve_current_level")} disabled={bulk.isPending}
        onClick={() => go(enApprobation, t("transactions.approve_current_level_refused_your", { count: enApprobation.length, noun: nom }), t("transactions.step_s_approved"),
          async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/procurement/approvals/${pendingOf(id).id}/approve`, { comment: "Approbation groupée" }); return; }
            check(await db.rpc("approve_procurement_step", { _approval_id: pendingOf(id).id, _comment: "Approbation groupée" })); })} />
      <BulkButton count={annulables.length} label={t("common:actions.cancel")} disabled={bulk.isPending}
        onClick={async () => {
          const r = (await appPrompt(t("transactions.reason_for_cancelling", { count: annulables.length, noun: nom })));
          if (r && r.trim()) bulk.mutate({ ids: annulables, done: t("transactions.cancelled", { noun: nom }), invalidate,
            run: async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/procurement/documents/${docType}/${id}/cancel`, { reason: r.trim() }); return; }
              check(await db.rpc("procurement_cancel", { _doc_type: docType, _doc_id: id, _reason: r.trim() })); } }, { onSuccess: sel.clear });
        }} />
      <BulkButton count={editables.length} label={t("shared.delete")} danger disabled={bulk.isPending}
        onClick={() => go(editables, t("transactions.delete_draft_or_rejected", { count: editables.length, noun: nom }), t("transactions.deleted", { noun: nom }), async (id) => {
          if (isApiEnabled()) { await apiDelete(`/api/v1/procurement/documents/${docType}/${id}`); return; }
          const { data, error } = await db.from(docType === "PR" ? "purchase_requisitions" : "purchase_orders").delete().eq("id", id).select("id");
          if (error) throw new Error(error.message);
          if (!data?.length) throw new Error(t("shared.document_not_found_cannot_deleted"));
        })} />
    </BulkBar>
  );
}

const rowId = (r: any) => r.id as string;
type DocView = { kind: "pr" | "po" | "gr"; doc: any } | null;

function ProcurementDocDialog({ view, onClose, pos, grs, returns = [], suppliers = [], warehouses = [], canIssuePO = false, base = "XOF", guide, returnFocusRef, printSettings = null }: {
  view: DocView; base?: string; printSettings?: Record<string, unknown> | null; onClose: () => void; pos: any[]; grs: any[];
  returns?: { po_line_id: string; quantity: number; replacement_expected: boolean }[];
  suppliers?: any[]; warehouses?: any[];
  canIssuePO?: boolean;
  guide?: React.ReactNode;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useTranslation("procurement");
  if (!view) return null;
  const { kind, doc } = view;
  // Pièce non approuvée : filigrane « brouillon, sans valeur » pour qu'elle ne parte pas comme définitive.
  const unapproved = ["draft", "pending_approval", "rejected", "cancelled"].includes(doc.status);
  const d = (v?: string | null) => (v ? dateFr(v) : "—");
  const identity = (s: any): [string, string][] => s ? [
    [t("shared.supplier"), s.legal_name || s.name],
    [t("transactions.address"), [s.address, s.city, s.country].filter(Boolean).join(", ") || "—"],
    [t("transactions.ifu_nif_rccm"), [s.tax_id, s.rccm].filter(Boolean).join(" · ") || "—"],
  ] : [];
  let title = "", header: [string, React.ReactNode][] = [], columns: { label: string; align?: "right" }[] = [],
    rows: React.ReactNode[][] = [], footer: [string, React.ReactNode, boolean?][] = [], progress: React.ReactNode = null;
  let currency = base;
  const destination = warehouses.find(w => w.id === doc.warehouse_id)?.code ?? (doc.warehouse_id ? t("transactions.assigned") : t("transactions.unassigned"));
  if (kind === "pr") {
    const lines = doc.lines ?? [];
    title = t("transactions.purchase_requisition", { pr_number: doc.pr_number });
    header = [[t("shared.subject"), doc.description || "—"], [t("shared.status"), statutAchat(doc.status)], [t("transactions.requisition_date"), d(doc.request_date)], [t("transactions.required_date"), d(doc.required_date)], [t("transactions.destination_warehouse"), destination], [t("shared.order"), doc.po_id ? t("transactions.converted_to_order") : "—"]];
    columns = [{ label: t("shared.description") }, { label: t("shared.quantity"), align: "right" }, { label: t("transactions.estimated_unit_cost"), align: "right" }, { label: t("transactions.estimated_amount"), align: "right" }];
    rows = lines.map((l: any) => [l.description, fmt(Number(l.quantity)), fmt(Number(l.estimated_unit_cost ?? l.unit_price ?? 0)), fmt(Number(l.total))]);
    footer = [[t("shared.lines"), String(lines.length)], [t("transactions.estimated_total_excl_vat"), `${fmt(lines.reduce((s: number, l: any) => s + Number(l.total), 0))} ${base}`, true]];
  } else if (kind === "po") {
    const lines = linesToReceive(doc.id, doc.lines ?? [], grs, returns);
    const sup = suppliers.find((s) => s.id === doc.supplier_id) ?? doc.supplier;
    const foreign = !!doc.currency && doc.currency !== base;
    currency = foreign ? doc.currency : base;
    title = t("transactions.purchase_order", { po_number: doc.po_number });
    header = [...identity(sup), [t("shared.order_date"), d(doc.order_date)], [t("transactions.required_date"), d(doc.required_date)], [t("transactions.destination_warehouse"), destination], [t("transactions.expected_delivery"), d(doc.expected_date)],
      [t("shared.incoterm"), doc.incoterm || "—"], [t("transactions.payment_terms"), sup?.payment_terms ? t("transactions.day", { count: sup.payment_terms }) : "—"],
      ...(foreign ? [[t("transactions.currency_and_rate"), `${doc.currency} · 1 ${doc.currency} = ${formatNumber(Number(doc.exchange_rate), { maximumFractionDigits: 6 })} ${base}`] as [string, string]] : []),
      [t("shared.status"), statutAchat(doc.status)]];
    const pu = (l: any) => foreign ? Number(l.fx_unit_cost ?? Number(l.unit_cost) / Number(doc.exchange_rate || 1)) : Number(l.unit_cost);
    const amount = (l: any) => Math.round(Number(l.quantity) * pu(l) * 100) / 100;
    columns = [{ label: t("shared.description") }, { label: t("shared.quantity"), align: "right" }, { label: t("transactions.unit_price_excl_vat", { currency }), align: "right" }, { label: t("transactions.amount_excl_vat", { currency }), align: "right" }];
    rows = lines.map((l) => [l.description, fmt(Number(l.quantity)), fmt(pu(l)), fmt(amount(l))]);
    const total = lines.reduce((s, l) => s + Number(l.quantity) * Number(l.unit_cost), 0);
    const fxTotal = lines.reduce((s, l) => s + amount(l), 0);
    const recu = lines.reduce((s, l) => s + l.received * Number(l.unit_cost), 0);
    footer = foreign
      ? [[t("transactions.total_excl_vat", { currency }), `${fmt(Math.round(fxTotal * 100) / 100)} ${currency}`, true], [t("transactions.equivalent_excl_vat"), `${fmt(Math.round(total))} ${base}`]]
      : [[t("transactions.total_excl_vat_2"), `${fmt(total)} ${base}`, true]];
    // Suivi interne de la réception : affiché à l'écran, jamais imprimé sur la pièce envoyée au fournisseur.
    progress = (
      <p className="text-xs text-muted-foreground" data-testid="po-reception-progress">
        {t("transactions.receipt_received_still_receive", { received: fmt(recu), base, remaining: fmt(lines.reduce((s, l) => s + l.remaining * Number(l.unit_cost), 0)), detail: lines.length ? ` (${lines.map((l) => `${l.description} : ${fmt(l.received)} / ${fmt(Number(l.quantity))}`).join(" · ")})` : "" })}
        {lines.some((l) => Number(l.quantity_closed ?? 0) > 0) && <span className="block" data-testid="po-closed-remainder">
          {t("remainder.closed_lines", { detail: lines.filter((l) => Number(l.quantity_closed ?? 0) > 0).map((l) => `${l.description} : ${fmt(Number(l.quantity_closed))}`).join(" · ") })}
        </span>}
        {(doc.closures ?? []).map((c: any, i: number) => <span key={i} className="block">
          {t(c.event === "closed" ? "remainder.history_closed" : "remainder.history_reopened", { date: d(String(c.created_at).slice(0, 10)), reason: c.reason })}
        </span>)}
      </p>
    );
  } else {
    const po = pos.find((p) => p.id === doc.po_id);
    const poLines = new Map((po?.lines ?? []).map((l: any) => [l.id, l]));
    const lines = doc.lines ?? [];
    const wh = warehouses.find((w) => w.id === doc.warehouse_id);
    title = t("transactions.goods_receipt", { gr_number: doc.gr_number });
    header = [[t("shared.order"), doc.po?.po_number], [t("shared.supplier"), doc.po?.supplier?.name], [t("transactions.receipt_date"), d(doc.receipt_date)],
      [t("transactions.warehouse"), wh ? `${wh.code ? `${wh.code} — ` : ""}${wh.name}` : "—"],
      [t("shared.status"), doc.status === "completed" ? t("shared.completed") : doc.status === "pending" ? t("shared.pending") : statutAchat(doc.status)]];
    // V371 : colonne « Emplacement » seulement si une ligne a été rangée dans un emplacement choisi.
    const binned = lines.some((l: any) => l.bin?.code);
    columns = [{ label: t("shared.description") }, ...(binned ? [{ label: t("transactions.bin") }] : []), { label: t("transactions.quantity_received"), align: "right" as const }, { label: t("transactions.quantity_rejected"), align: "right" as const }, { label: t("transactions.value_at_order_cost"), align: "right" as const }];
    rows = lines.map((l: any) => {
      const pl: any = poLines.get(l.po_line_id);
      return [pl?.description ?? l.description ?? "—", ...(binned ? [l.bin?.code ?? "—"] : []), fmt(Number(l.quantity_received)), fmt(Number(l.quantity_rejected ?? 0)), fmt(Number(l.quantity_received) * Number(pl?.unit_cost ?? 0))];
    });
    const qte = lines.reduce((s: number, l: any) => s + Number(l.quantity_received), 0);
    const valeur = lines.reduce((s: number, l: any) => s + Number(l.quantity_received) * Number((poLines.get(l.po_line_id) as any)?.unit_cost ?? 0), 0);
    footer = [[t("transactions.quantity_received"), fmt(qte)], [t("transactions.value_at_order_cost"), `${fmt(valeur)} ${base}`, true]];
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-3xl" returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        {guide}
        <DocumentDetail header={header} columns={columns} rows={rows} footer={footer} title={title}
          attachments={{ docType: kind === "pr" ? "purchase_requisition" : kind === "po" ? "purchase_order" : "goods_receipt", docId: doc.id }}
          fileName={documentFileName(title)} print={{ amountInWords: false, currency, draft: kind !== "gr" && unapproved,
            notes: printNotes(printSettings, kind === "pr" ? "requisition" : kind === "po" ? "po" : "receipt", kind === "pr" ? doc.justification : doc.notes),
            signatures: printSignatures(printSettings, kind === "pr" ? "requisition" : kind === "po" ? "po" : "receipt") }} />
        {progress}
        {kind === "po" && <PurchaseOrderEditions poId={doc.id} status={doc.status} canIssue={canIssuePO} />}
      </DialogContent>
    </Dialog>
  );
}

export default function ProcurementTransactions() {
  const { t } = useTranslation("procurement");
  const { user } = useAuth();
  const { data: requisitions, isLoading: loadingPR } = useRequisitions();
  const { data: purchaseOrders, isLoading: loadingPO } = usePurchaseOrders();
  const { data: goodsReceipts, isLoading: loadingGR, isFetching: refreshingGR } = useGoodsReceipts();
  const { data: approvals = [] } = useApprovalQueue(undefined, "all");
  const [editPR, setEditPR] = useState<any | null>(null);
  const [editPO, setEditPO] = useState<any | null>(null);
  const completeGR = useCompleteGoodsReceipt();
  const { data: supplierReturns = [] } = useSupplierReturns();
  const returnLines = supplierReturns.flatMap((r) => r.lines);
  const { data: access } = useMyAccess();
  const canReturn = (access?.permissions ?? []).includes("procurement.return");
  const [returnGR, setReturnGR] = useState<any | null>(null);
  const returnTrigger = useRef<HTMLButtonElement | null>(null);

  const [showCreatePR, setShowCreatePR] = useState(false);
  const [showCreatePO, setShowCreatePO] = useState(false);
  const [showCreateGR, setShowCreateGR] = useState(false);
  const createPRTrigger = useRef<HTMLButtonElement>(null);
  const createPOTrigger = useRef<HTMLButtonElement>(null);
  const createGRTrigger = useRef<HTMLButtonElement>(null);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const convertTrigger = useRef<HTMLButtonElement | null>(null);
  const docTrigger = useRef<HTMLButtonElement | null>(null);
  const [receiptPoId, setReceiptPoId] = useState<string | undefined>();
  const [docView, setDocView] = useState<DocView>(null);
  const openDoc = (view: NonNullable<DocView>, trigger?: HTMLButtonElement) => {
    if (trigger) docTrigger.current = trigger;
    setDocView(view);
  };
  const openReceipt = (po: any, trigger: HTMLButtonElement) => {
    createGRTrigger.current = trigger;
    setReceiptPoId(po.id);
    setShowCreateGR(true);
  };
  const [tab, setTab] = useState("requisitions");
  // V188 : commandes locales et commandes import séparées ; la vue choisie est mémorisée sur le poste.
  const [poScope, setPoScopeState] = useState<PoScope>(() => readPoScope());
  const setPoScope = (scope: PoScope) => { setPoScopeState(scope); try { localStorage.setItem(PO_SCOPE_KEY, scope); } catch { /* stockage indisponible */ } };
  // Export de l'onglet affiché, avec les mêmes lignes que l'écran.
  const exportTab = (f: ExportFormat = "csv") => {
    if (tab === "po") exportTable(f, scopedPos.map((p: any) => ({ numero: p.po_number, fournisseur: p.supplier?.name ?? "", date: p.order_date, total: p.total, statut: statutAchat(p.status), lignes: p.lines?.length ?? 0 })),
      [{ key: "numero", header: t("shared.order_no") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "date", header: t("shared.date") }, { key: "total", header: t("shared.total") }, { key: "statut", header: t("shared.status") }, { key: "lignes", header: t("shared.lines") }], "commandes");
    else if (tab === "gr") exportTable(f, grs.map((g: any) => ({ numero: g.gr_number, commande: g.po?.po_number ?? "", fournisseur: g.po?.supplier?.name ?? "", date: g.receipt_date, statut: g.status === "completed" ? t("shared.completed") : g.status === "pending" ? t("shared.pending") : statutAchat(g.status), lignes: g.lines?.length ?? 0 })),
      [{ key: "numero", header: t("transactions.receipt_no") }, { key: "commande", header: t("shared.order") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "date", header: t("shared.date") }, { key: "statut", header: t("shared.status") }, { key: "lignes", header: t("shared.lines") }], "receptions");
    else if (tab === "returns") exportTable(f, supplierReturns.map(r => ({ numero: r.return_number, date: r.return_date, reception: r.gr_number, commande: r.po_number,
      fournisseur: r.supplier_name, motif: `${r.reason}${r.replacement_expected ? t("transactions.replacement_expected") : ""}`, valeur_ht: r.total_value, avoir: r.credit_note_number ?? t("transactions.to_be_received") })),
      [{ key: "numero", header: t("transactions.return_no") }, { key: "date", header: t("shared.date") }, { key: "reception", header: t("shared.receipt") }, { key: "commande", header: t("shared.order") },
        { key: "fournisseur", header: t("shared.supplier") }, { key: "motif", header: t("shared.reason") }, { key: "valeur_ht", header: t("transactions.value_excl_vat") }, { key: "avoir", header: t("transactions.credit_note") }], "retours-fournisseurs");
    else exportTable(f, prs.map((r: any) => ({ numero: r.pr_number, objet: r.description, total: r.estimated_total, statut: statutAchat(r.status), date: r.request_date, commande: r.po_id ? t("transactions.yes") : "" })),
      [{ key: "numero", header: t("transactions.requisition_no") }, { key: "objet", header: t("shared.subject") }, { key: "total", header: t("transactions.estimated_total") }, { key: "statut", header: t("shared.status") }, { key: "date", header: t("shared.date") }, { key: "commande", header: t("shared.converted") }], "demandes-achat");
  };
  const [convertPR, setConvertPR] = useState<any | null>(null);
  const { data: suppliers } = useSuppliers();
  const { data: docWarehouses = [] } = useWarehouses();
  const base = useBaseCurrency();
  const { data: printSettings } = useProcurementSettings();
  const { data: thresholds = [], isError: thresholdsError, refetch: refetchThresholds } = useProcurementThresholds();
  const convertMutation = useConvertPRToPO();
  const { data: perms } = useMyProcurementRoles();

  const [convertSupplier, setConvertSupplier] = useState<string>("");


  const prs = requisitions || [];
  const pos = purchaseOrders || [];
  const scopedPos = poScope === "all" ? pos : pos.filter((p: any) => (p.supply_type ?? "local") === poScope);
  const poCounts = { all: pos.length, local: pos.filter((p: any) => p.supply_type !== "import").length, import: pos.filter((p: any) => p.supply_type === "import").length };
  const selPR = useSelection<any>(prs, rowId);
  const selPO = useSelection<any>(pos, rowId);
  const grs = goodsReceipts || [];
  const currentView = docView && { ...docView, doc: (docView.kind === "pr" ? prs : docView.kind === "po" ? pos : grs).find((d: any) => d.id === docView.doc.id) ?? docView.doc };
  const renderGuide = (view: NonNullable<DocView>) => {
    const { kind, doc } = view;
    const status = kind === "gr" && doc.status === "completed" ? t("shared.completed") : kind === "gr" && doc.status === "pending" ? t("shared.pending") : statutAchat(doc.status);
    let next = t("transactions.document_can_still_viewed_related");
    let action: React.ReactNode;
    let related: React.ReactNode;
    if (kind !== "gr" && ["draft", "rejected", "pending_approval"].includes(doc.status)) {
      next = doc.status === "draft" ? t("transactions.check_document_then_submit_approval")
        : doc.status === "rejected" ? t("transactions.correct_document_before_submitting_again")
          : t("transactions.document_awaiting_decision_current_approval");
      action = <ProcurementLifecycleActions guidance docType={kind === "pr" ? "PR" : "PO"} doc={doc} approvals={approvals}
        onEdit={trigger => { editTrigger.current = trigger; if (kind === "pr") setEditPR(doc); else setEditPO(doc); }} />;
    }
    if (kind === "pr" && doc.po_id) {
      const linked = pos.find((p: any) => p.id === doc.po_id);
      next = t("transactions.order_created_has_own_approval");
      related = linked ? <Button variant="link" className="p-0 text-xs" onClick={() => openDoc({ kind: "po", doc: linked })}>{t("transactions.open_order", { po_number: linked.po_number })}</Button>
        : <span role="status">{loadingPO ? t("transactions.loading_order") : t("transactions.related_document_not_available_active")}</span>;
    } else if (kind === "pr" && doc.status === "approved") {
      next = perms?.canConvert ? t("transactions.select_supplier_prepare_draft_order")
        : t("transactions.authorised_user_can_create_purchase");
      if (perms?.canConvert) action = <Button size="sm" onClick={event => { convertTrigger.current = event.currentTarget; setConvertSupplier(doc.supplier_id ?? ""); setConvertPR(doc); }}>{t("transactions.create_purchase_order")}</Button>;
    }
    if (kind === "po" && isReceivable(doc.status)) {
      const remaining = linesToReceive(doc.id, doc.lines ?? [], grs, returnLines).some(l => l.remaining > 0);
      next = remaining ? (perms?.canReceive ? t("transactions.record_quantities_actually_received_order") : t("transactions.authorised_user_can_record_receipt")) : t("transactions.quantities_order_have_already_been");
      if (remaining && perms?.canReceive) action = <Button size="sm" onClick={event => openReceipt(doc, event.currentTarget)}>{t("transactions.receive")}</Button>;
    }
    if (kind === "gr") {
      const linked = pos.find((p: any) => p.id === doc.po_id);
      if (linked) related = <Button variant="link" className="p-0 text-xs" onClick={() => openDoc({ kind: "po", doc: linked })}>{t("transactions.open_order", { po_number: linked.po_number })}</Button>;
      if (doc.status === "pending") {
        next = perms?.canReceive ? t("transactions.validate_receipt_after_checking_quantities") : t("transactions.authorised_user_can_validate_receipt");
        if (perms?.canReceive) action = <Button size="sm" disabled={completeGR.isPending} onClick={() => completeGR.mutate(doc.id)}>{t("transactions.validate_receipt")}</Button>;
      } else if (doc.status === "completed") next = t("transactions.supplier_invoice_entered_accounts_payable");
    }
    if ((kind === "po" && doc.status === "received") || (kind === "gr" && doc.status === "completed")) related = <>{related}<Button asChild variant="link" className="p-0 text-xs"><Link to="/payables/transactions">{t("transactions.view_supplier_invoices")}</Link></Button></>;
    if (["cancelled", "closed"].includes(doc.status)) { next = t("transactions.no_further_action_expected_document"); action = undefined; }
    return <BusinessProcessGuide status={status} next={next} action={action} related={related} />;
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.finance") }, { label: t("shared.procurement"), href: "/procurement" }, { label: t("transactions.transactions") }]} />
      <GuidanceBanner title={t("transactions.purchasing_transactions")} description={t("transactions.requisitions_orders_receipts_invoice_matching")} />

      <PageHeader title={t("transactions.purchasing_transactions")} actions={<>
          <Button ref={createPRTrigger} size="sm" className="gap-1.5" disabled={!perms?.canRequisition} title={perms && !perms.canRequisition ? t("transactions.right_required_procurement_requisition") : undefined} onClick={() => setShowCreatePR(true)}><Plus className="w-3.5 h-3.5" />{t("shared.new_requisition")}</Button>
          <Button ref={createPOTrigger} size="sm" variant="outline" className="gap-1.5" disabled={!perms?.canOrder} title={perms && !perms.canOrder ? t("transactions.right_required_procurement_order") : undefined} onClick={() => setShowCreatePO(true)}><Package className="w-3.5 h-3.5" />{t("transactions.new_order")}</Button>
          <Button ref={createGRTrigger} size="sm" variant="outline" className="gap-1.5" disabled={!perms?.canReceive} title={perms && !perms.canReceive ? t("transactions.right_required_record_receipts") : undefined} onClick={event => { createGRTrigger.current = event.currentTarget; setReceiptPoId(undefined); setShowCreateGR(true); }}><Truck className="w-3.5 h-3.5" />{t("transactions.new_receipt")}</Button>
          {!["rfq", "followup", "replenishment"].includes(tab) && <ExportMenu size="sm" variant="outline" className="gap-1.5" data-testid="btn-export-csv" onPick={(f) => void exportTab(f)}><Download className="w-3.5 h-3.5" />{t("shared.export")}</ExportMenu>}
      </>} />

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {[
          { label: t("shared.purchase_requisitions"), value: prs.length, sub: t("transactions.draft", { count: prs.filter((r: any) => r.status === "draft").length }) },
          { label: t("shared.purchase_orders"), value: pos.length, sub: `${fmt(pos.reduce((s: number, p: any) => s + p.total, 0))} ${base}` },
          { label: t("shared.receipts"), value: grs.length, sub: t("transactions.validated", { count: grs.filter((g: any) => g.status === "completed").length }) },
          { label: t("shared.pending_approval"), value: prs.filter((r: any) => r.status === "pending_approval").length + pos.filter((p: any) => p.status === "pending_approval").length, sub: t("transactions.requisitions_and_orders_submitted") },
        ].map(k => (
          <div key={k.label} className="bg-card rounded-lg border border-border p-3">
            <span className="text-xs text-muted-foreground font-medium">{k.label}</span>
            <div className="text-lg font-semibold text-foreground tabular-nums mt-0.5">{k.value}</div>
          <span className="text-xs text-muted-foreground">{k.sub}</span>
          </div>
        ))}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="requisitions" className="gap-1.5"><ShoppingCart className="w-3.5 h-3.5" />{t("shared.purchase_requisitions_2", { count: prs.length })}</TabsTrigger>
          <TabsTrigger value="rfq">{t("shared.requests_for_quotation")}</TabsTrigger>
          <TabsTrigger value="po" className="gap-1.5"><Package className="w-3.5 h-3.5" />{t("shared.purchase_orders_2", { count: pos.length })}</TabsTrigger>
          <TabsTrigger value="gr" className="gap-1.5"><Truck className="w-3.5 h-3.5" />{t("transactions.receipts", { count: grs.length })}</TabsTrigger>
          <TabsTrigger value="returns" className="gap-1.5"><Undo2 className="w-3.5 h-3.5" />{t("transactions.returns", { count: supplierReturns.length })}</TabsTrigger>
          <TabsTrigger value="replenishment">{t("transactions.replenishment")}</TabsTrigger>
          <TabsTrigger value="followup">{t("shared.delivery_follow_up")}</TabsTrigger>
          <TabsTrigger value="imports">{t("transactions.import_files")}</TabsTrigger>
          <TabsTrigger value="workflow" className="gap-1.5"><CheckCircle className="w-3.5 h-3.5" />{t("shared.approval_workflow")}</TabsTrigger>
        </TabsList>

        {/* Requisitions Tab */}
        <TabsContent value="requisitions">
          <Card className="border-border"><CardContent className="p-0">
            {loadingPR ? (
              <div className="flex items-center justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
            ) : (
              <>
              <ProcurementBulkBar docType="PR" sel={selPR} approvals={approvals} />
              <Table mobileColumns={mobileColumns.requisitions} aria-label={t("shared.purchase_requisitions")}><TableHeader><TableRow className="bg-muted/30">
                <SelectAllHead sel={selPR} pageIds={prs.map((r: any) => r.id)} label={t("transactions.select_all_requisitions")} />
                <TableHead className="text-xs">{t("transactions.requisition_no")}</TableHead>
                <TableHead className="text-xs">{t("shared.subject")}</TableHead>
                <TableHead className="text-xs text-right">{t("transactions.estimated_total")}</TableHead>
                <TableHead className="text-xs">{t("shared.status")}</TableHead>
                <TableHead className="text-xs">{t("shared.order")}</TableHead>
                <TableHead className="text-xs">{t("shared.date")}</TableHead>
                <TableHead className="text-xs">{t("shared.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {prs.length === 0 ? (
                  <TableRow><TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-8">{t("shared.no_purchase_requisitions")}</TableCell></TableRow>
                ) : prs.map((pr: any) => (
                  <TableRow key={pr.id} className="text-xs">
                    <SelectCell sel={selPR} id={pr.id} label={t("transactions.select", { pr_number: pr.pr_number })} />
                    <TableCell className="font-mono text-primary">{pr.pr_number}</TableCell>
                    <TableCell className="font-medium max-w-[200px] truncate">{pr.description}</TableCell>
                    <TableCell className="text-right font-mono">{fmt(pr.estimated_total)}</TableCell>
                    <TableCell><Badge className={`text-[10px] ${statusBadge(pr.status)}`} variant="outline">{statutAchat(pr.status)}</Badge></TableCell>
                    <TableCell className="font-mono text-[10px]">{pr.po_id ? t("transactions.to_order") : "—"}</TableCell>
                    <TableCell>{pr.request_date}</TableCell>
                    <TableCell className="space-x-1">
                      <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={event => openDoc({ kind: "pr", doc: pr }, event.currentTarget)}>{t("transactions.view")}</Button>
                      <ProcurementLifecycleActions docType="PR" doc={pr} approvals={approvals} onEdit={trigger => { editTrigger.current = trigger; setEditPR(pr); }} />
                      {pr.status === "approved" && !pr.po_id && (
                        perms?.canConvert ? (
                          <Button size="sm" variant="ghost" className="h-6 text-[10px] text-primary"
                            onClick={event => { convertTrigger.current = event.currentTarget; setConvertSupplier(pr.supplier_id ?? ""); setConvertPR(pr); }}>
                            {t("transactions.create_purchase_order")}
                          </Button>
                        ) : (
                          <span className="text-[10px] text-muted-foreground" title={t("transactions.controller_l2_role_required")}>
                            {t("transactions.creation_restricted_authorised_users")}
                          </span>
                        )
                      )}

                    </TableCell>

                  </TableRow>
                ))}
              </TableBody></Table>
              </>
            )}
          </CardContent></Card>
        </TabsContent>

        {/* Purchase Orders Tab */}
        <TabsContent value="po">
          <Card className="border-border"><CardContent className="p-0">
            {loadingPO ? (
              <div className="flex items-center justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
            ) : (
              <>
              <PoScopeSwitch value={poScope} counts={poCounts} onChange={setPoScope} />
              <ProcurementBulkBar docType="PO" sel={selPO} approvals={approvals} />
              <Table mobileColumns={poScope === "import" ? mobileColumns.ordersImport : mobileColumns.orders} aria-label={t("transactions.purchase_orders")}><TableHeader><TableRow className="bg-muted/30">
                <SelectAllHead sel={selPO} pageIds={scopedPos.map((r: any) => r.id)} label={t("transactions.select_all_orders")} />
                <TableHead className="text-xs">{t("shared.order_no")}</TableHead>
                <TableHead className="text-xs">{t("shared.supplier")}</TableHead>
                <TableHead className="text-xs text-right">{t("shared.total")}</TableHead>
                <TableHead className="text-xs">{t("shared.status")}</TableHead>
                <TableHead className="text-xs">{t("shared.lines")}</TableHead>
                <TableHead className="text-xs">{t("shared.date")}</TableHead>
                {poScope === "import" && <>
                  <TableHead className="text-xs">{t("transactions.currency_and_incoterm")}</TableHead>
                  <TableHead className="text-xs">{t("shared.import_file")}</TableHead>
                  <TableHead className="text-xs">{t("transactions.expected_arrival")}</TableHead>
                </>}
                <TableHead className="text-xs">{t("shared.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {scopedPos.length === 0 ? (
                  <TableRow><TableCell colSpan={poScope === "import" ? 11 : 8} className="text-center text-xs text-muted-foreground py-8">{poScope === "import" ? t("transactions.no_import_orders") : poScope === "local" ? t("transactions.no_local_orders") : t("transactions.no_purchase_orders")}</TableCell></TableRow>
                ) : scopedPos.map((po: any) => (
                  <TableRow key={po.id} className="text-xs">
                    <SelectCell sel={selPO} id={po.id} label={t("transactions.select_2", { po_number: po.po_number })} />
                    <TableCell className="font-mono text-primary">{po.po_number}</TableCell>
                    <TableCell className="font-medium">{(po.supplier as any)?.name || "—"}{po.supply_type === "import" && poScope !== "import" && <Badge variant="outline" className="ml-1.5 text-[10px] border-info/40 text-info">{t("transactions.import")}</Badge>}</TableCell>
                    <TableCell className="text-right font-mono">{fmt(po.total)}</TableCell>
                    <TableCell><Badge className={`text-[10px] ${statusBadge(po.status)}`} variant="outline">{statutAchat(po.status)}</Badge></TableCell>
                    <TableCell className="text-[10px]">{t("transactions.line", { count: po.lines?.length || 0 })}</TableCell>
                    <TableCell>{po.order_date}</TableCell>
                    {poScope === "import" && <ImportOrderCells po={po} />}
                    <TableCell className="space-x-1">
                      <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={event => openDoc({ kind: "po", doc: po }, event.currentTarget)}>{t("transactions.view")}</Button>
                      <ProcurementLifecycleActions docType="PO" doc={po} approvals={approvals} onEdit={trigger => { editTrigger.current = trigger; setEditPO(po); }} />
                      {perms?.canReceive && isReceivable(po.status) && linesToReceive(po.id, po.lines ?? [], grs, returnLines).some(l => l.remaining > 0) && <Button size="sm" variant="outline" className="text-xs" onClick={event => openReceipt(po, event.currentTarget)}>{t("transactions.receive")}</Button>}
                      <PurchaseRemainder po={po} lines={linesToReceive(po.id, po.lines ?? [], grs, returnLines)} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody></Table>
              </>
            )}
          </CardContent></Card>
        </TabsContent>

        {/* Goods Receipt Tab */}
        <TabsContent value="gr">
          <Card className="border-border"><CardContent className="p-0">
            {loadingGR ? (
              <div className="flex items-center justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
            ) : (
              <Table mobileColumns={mobileColumns.receipts} aria-label={t("transactions.purchase_receipts")}><TableHeader><TableRow className="bg-muted/30">
                <TableHead className="text-xs">{t("transactions.gr")}</TableHead>
                <TableHead className="text-xs">{t("shared.po_ref")}</TableHead>
                <TableHead className="text-xs">{t("shared.supplier")}</TableHead>
                <TableHead className="text-xs">{t("shared.date")}</TableHead>
                <TableHead className="text-xs">{t("shared.lines")}</TableHead>
                <TableHead className="text-xs">{t("shared.status")}</TableHead>
                <TableHead className="text-xs">{t("shared.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {grs.length === 0 ? (
                  <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-8">{t("transactions.no_receipts")}</TableCell></TableRow>
                ) : grs.map((gr: any) => (
                  <TableRow key={gr.id} className="text-xs">
                    <TableCell className="font-mono text-primary">{gr.gr_number}</TableCell>
                    <TableCell className="font-mono">{(gr.po as any)?.po_number || "—"}</TableCell>
                    <TableCell className="font-medium">{(gr.po as any)?.supplier?.name || "—"}</TableCell>
                    <TableCell>{gr.receipt_date}</TableCell>
                    <TableCell className="text-[10px]">{t("transactions.line", { count: gr.lines?.length || 0 })}</TableCell>
                    <TableCell><Badge className={`text-[10px] ${statusBadge(gr.status)}`} variant="outline">{gr.status === "completed" ? t("shared.completed") : gr.status === "pending" ? t("shared.pending") : statutAchat(gr.status)}</Badge></TableCell>
                    <TableCell className="space-x-1">
                      <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={event => openDoc({ kind: "gr", doc: gr }, event.currentTarget)}>{t("transactions.view")}</Button>
                      {gr.status === "completed" && canReturn && (
                        <Button size="sm" variant="ghost" className="text-xs" onClick={event => { returnTrigger.current = event.currentTarget; setReturnGR(gr); }}>{t("shared.return")}</Button>
                      )}
                      {gr.status === "pending" && perms?.canReceive && (
                        <Button size="sm" variant="ghost" className="h-6 text-[10px] text-success"
                          onClick={() => completeGR.mutate(gr.id)}
                          disabled={completeGR.isPending}>
                          {t("transactions.validate_receipt")}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody></Table>
            )}
          </CardContent></Card>
        </TabsContent>

        {/* Retours fournisseurs (V52) */}
        <TabsContent value="returns">
          <Card className="border-border"><CardContent className="p-0">
            <SupplierReturnsList />
          </CardContent></Card>
        </TabsContent>

        {/* Réapprovisionnement (V54) */}
        {/* Demandes de prix et comparatif fournisseurs (V139) */}
        <TabsContent value="rfq">
          <RfqPanel suppliers={(suppliers ?? []) as any[]} requisitions={prs as any[]} />
        </TabsContent>

        <TabsContent value="replenishment">
          <Card className="border-border"><CardContent className="p-4"><ReplenishmentProposalsPanel /></CardContent></Card>
        </TabsContent>

        {/* Dossiers d'importation, frais d'approche, douane (V129) */}
        <TabsContent value="imports">
          <ImportFiles suppliers={(suppliers ?? []) as any[]} purchaseOrders={pos as any[]} />
        </TabsContent>

        {/* Suivi des livraisons (V56) */}
        <TabsContent value="followup">
          <Card className="border-border"><CardContent className="p-4"><PurchaseFollowupPanel renderActions={(id) => {
            const po = pos.find((p: any) => p.id === id);
            return po && <PurchaseRemainder po={po} lines={linesToReceive(po.id, po.lines ?? [], grs, returnLines)} />;
          }} /></CardContent></Card>
        </TabsContent>

        {/* Approval Workflow Tab */}
        <TabsContent value="workflow" className="space-y-4">
          <ApprovalDelegations />
          <Card className="border-border"><CardContent className="p-4 space-y-3">
            {/* Niveaux réellement paramétrés par la société (V39 / V108), par plafond croissant. */}
            {thresholdsError && <div className="flex flex-wrap items-center gap-2 text-xs text-destructive" role="alert">{t("transactions.approval_levels_could_not_read")}
              <Button size="sm" variant="outline" className="h-11 sm:h-8" onClick={() => void refetchThresholds()}>{t("common:actions.retry")}</Button></div>}
            {!thresholdsError && thresholds.length === 0 && <p className="text-xs text-muted-foreground">{t("shared.no_threshold_set_up_every")}</p>}
            {thresholds.map((w: any) => (
              <div key={w.id} className="flex flex-wrap items-center gap-4 p-3 rounded-lg border border-border bg-muted/20" data-testid="workflow-level">
                <div className="w-12 h-10 shrink-0 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold text-[11px]">{w.doc_type === "PR" ? t("shared.pr") : t("shared.po")}</div>
                <div className="min-w-0 flex-1"><div className="text-sm font-medium">{w.level}</div>
                  <div className="text-xs text-muted-foreground">{[w.approver, w.max_amount == null ? t("shared.no_ceiling") : t("shared.up_to", { max_amount: fmt(Number(w.max_amount)), base })].filter(Boolean).join(" · ")}</div></div>
                {w.sla_hours != null && <div className="text-xs font-medium">{t("shared.target_time_h", { sla_hours: w.sla_hours })}</div>}
              </div>
            ))}
            <Link to="/procurement/settings" className="inline-flex min-h-11 items-center text-xs text-primary underline md:min-h-0">{t("shared.edit_levels_settings")}</Link>
          </CardContent></Card>
        </TabsContent>
      </Tabs>

      {/* GL Posting Section */}
      <div className="space-y-4 mt-6">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">{t("transactions.posting_purchasing")}</h2>
        </div>
        <GLPostingKPIsLive module={t("transactions.procurement")} />
        <GLBatchHistoryLive module={t("transactions.procurement")} />
      </div>

      {/* Dialogs */}
      <CreateRequisitionDialog open={showCreatePR} onOpenChange={setShowCreatePR} returnFocusRef={createPRTrigger} />
      <CreatePODialog open={showCreatePO} onOpenChange={setShowCreatePO} returnFocusRef={createPOTrigger} />
      {editPR && <CreateRequisitionDialog open edit={editPR} onOpenChange={(o) => { if (!o) setEditPR(null); }} returnFocusRef={editTrigger} />}
      {editPO && <CreatePODialog open edit={editPO} onOpenChange={(o) => { if (!o) setEditPO(null); }} returnFocusRef={editTrigger} />}
      <CreateReceiptDialog open={showCreateGR} onOpenChange={setShowCreateGR} pos={pos} grs={grs} returns={returnLines} refreshing={refreshingGR} returnFocusRef={createGRTrigger} initialPoId={receiptPoId} />
      {returnGR && (
        <SupplierReturnDialog open gr={returnGR} onClose={() => setReturnGR(null)} returnFocusRef={returnTrigger}
          poLines={(pos.find((p: any) => p.id === returnGR.po_id)?.lines ?? []) as any[]} />
      )}
      <ProcurementDocDialog view={currentView} guide={currentView ? renderGuide(currentView) : undefined} returnFocusRef={docTrigger} onClose={() => setDocView(null)} pos={pos} grs={grs} returns={returnLines}
        suppliers={suppliers ?? []} warehouses={docWarehouses} base={base} printSettings={printSettings}
        canIssuePO={access?.permissions.includes("procurement.order") ?? false} />

      <Dialog open={!!convertPR} onOpenChange={(o) => { if (!o) { setConvertPR(null); setConvertSupplier(""); } }}>
        <DialogContent returnFocusRef={convertTrigger}>
          <DialogHeader><DialogTitle>{t("transactions.create_purchase_order_from", { pr_number: convertPR?.pr_number })}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="text-xs text-muted-foreground">{t("transactions.estimated_amount_2")} <span className="font-mono text-foreground">{fmt(convertPR?.estimated_total ?? 0)} {base}</span></div>
            <div>
              <Label className="text-xs">{t("shared.supplier")}</Label>
              <Select value={convertSupplier} onValueChange={setConvertSupplier}>
                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder={t("transactions.select_3")} /></SelectTrigger>
                <SelectContent>
                  {(suppliers ?? []).map((s: any) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setConvertPR(null)}>{t("common:actions.cancel")}</Button>
            <Button size="sm" disabled={!convertSupplier || convertMutation.isPending}
              onClick={async () => {
                await convertMutation.mutateAsync({ pr_id: convertPR.id, supplier_id: convertSupplier });
                setConvertPR(null); setConvertSupplier("");
              }}>
              {convertMutation.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{t("transactions.create_purchase_order")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>

  );
}
