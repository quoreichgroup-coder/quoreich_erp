import { localIsoDate } from "@/lib/locale-format";
import type { PriceSnapshot } from "@/lib/document-item-price";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { moduleCan, useMyAccess } from "@/hooks/use-my-access";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { toast } from "sonner";
import { useTenantRoleMembers } from "@/hooks/use-role-members";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { allPages, readAll } from "@/lib/all-pages";
import { isIssuedInvoice, remainingToDeliver, revenueEntries, type BacklogLine, type ReportCreditNote, type ReportInvoice } from "@/lib/sales-reporting";
import { useInventoryRows } from "@/hooks/use-inventory-read";
import { customerExposure } from "@/lib/customer-exposure";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";
import { lazyValue } from "@/i18n/lazy-value";

/** Sales reads its own delivery lookup; no Inventory module permission is needed. */
export function useSalesDeliveryWarehouses() {
  return useInventoryRows<{ id: string; code: string; name: string }>({ key: "sales-delivery-warehouses", table: "warehouses",
    endpoint: "/api/v1/sales/warehouses", select: "id, code, name", filters: [["status", "eq", "active"], ["purpose", "eq", "stock"]], order: [["code"], ["id"]] });
}

// ===== Types =====
export interface Quotation {
  id: string;
  quote_number: string;
  quote_date: string;
  customer_id: string;
  total: number;
  status: string;
  valid_until: string | null;
  tax_amount?: number;
  total_ttc?: number;
  created_at: string;
  created_by: string;
  customer?: { name: string };
}

export interface SalesOrder {
  id: string;
  so_number: string;
  order_date: string;
  customer_id: string;
  quotation_id: string | null;
  total: number;
  tax_amount?: number;
  total_ttc?: number;
  credit_override_reason?: string | null;
  status: string;
  created_at: string;
  created_by: string;
  customer?: { name: string };
  quotation?: { quote_number: string } | null;
}

export interface DeliveryNote {
  id: string;
  dn_number: string;
  so_id: string;
  customer_id: string;
  delivery_date: string;
  status: string;
  ar_invoice_id: string | null;
  notes: string | null;
  created_at: string;
  customer?: { name: string };
  sales_order?: { so_number: string };
}

/**
 * Fonctions de la base des ventes : par l'API Java sur site (/api/v1/sales/actions), sinon par Supabase.
 * Même contrat { data, error } dans les deux cas : un refus de l'API devient `error` (les actions groupées
 * collectent les refus au lieu de s'arrêter).
 */
async function salesRpc(name: string, args: Record<string, unknown>): Promise<{ data: any; error: { message: string } | null }> {
  if (!isApiEnabled()) return (supabase as any).rpc(name, args);
  try {
    return { data: await apiPost<any>(`/api/v1/sales/actions/${name}`, args), error: null };
  } catch (e) {
    return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
  }
}

export const SALES_ROLES = ["sales_rep", "sales_manager", "sales_controller"] as const;
export type SalesRole = (typeof SALES_ROLES)[number];

// ===== Queries =====
export function useQuotations() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["quotations", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Quotation[]>("/api/v1/sales/quotations");
      return allPages<Quotation>((from, to) => supabase
        .from("quotations")
        .select("*, customer:customers(name, address, tax_id)")
        .eq("tenant_id", tenantId!)
        .order("created_at", { ascending: false }).order("id").range(from, to));
    },
  });
}

export function useSalesOrders() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["sales-orders", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<SalesOrder[]>("/api/v1/sales/orders");
      return allPages<SalesOrder>((from, to) => supabase
        .from("sales_orders")
        .select("*, customer:customers(name, address, tax_id), quotation:quotations(quote_number)")
        .eq("tenant_id", tenantId!)
        .order("created_at", { ascending: false }).order("id").range(from, to));
    },
  });
}

export function useSoLines(soId?: string) {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["so-lines", soId, tenant],
    enabled: !!tenant && !!soId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/sales/orders/${soId}/lines`), error: null } : await (supabase as any).from("so_lines").select(LINE_SELECT).eq("so_id", soId!).order("created_at");
      if (error) throw error;
      return data || [];
    },
  });
}

/** Ligne d'une pièce de vente (devis, commande, livraison) — V43 / V44. */
export interface SalesLine extends PriceSnapshot {
  base_price_text?: string;
  currency_price_text?: string;
  quantity_text?: string;
  id: string;
  description: string;
  quantity: number;
  unit_price: number;
  discount_pct: number;
  tax_amount: number;
  total: number;
  tax_code_id: string | null;
  quantity_ordered?: number;
  quantity_delivered?: number;
  quantity_returned?: number;
  tax_code?: { code: string } | null;
}

const LINE_SELECT = "*, base_price_text:unit_price::text, currency_price_text:fx_unit_price::text, quantity_text:quantity::text, tax_code:tax_codes(code, rate)";

export function useQuoteLines(quoteId?: string) {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["quote-lines", quoteId, tenant],
    enabled: !!tenant && !!quoteId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/sales/quotations/${quoteId}/lines`), error: null } : await (supabase as any).from("quote_lines").select(LINE_SELECT)
        .eq("quotation_id", quoteId!).order("created_at");
      if (error) throw error;
      return (data || []) as SalesLine[];
    },
  });
}

export function useDnLines(dnId?: string) {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["dn-lines", dnId, tenant],
    enabled: !!tenant && !!dnId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/sales/deliveries/${dnId}/lines`), error: null } : await (supabase as any).from("dn_lines").select("*, bin:warehouse_bins(code), base_price_text:unit_price::text, tax_code:tax_codes(code, rate)")
        .eq("dn_id", dnId!).order("created_at");
      if (error) throw error;
      return (data || []) as SalesLine[];
    },
  });
}

/** Encours d'un client, même calcul que le contrôle de crédit (customer_credit_exposure) : factures émises non soldées, moins les acomptes et avoirs non imputés. */
export function useCustomerExposure(customerId?: string) {
  return useQuery({
    queryKey: ["customer-exposure", customerId],
    enabled: !!customerId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/sales/customers/${customerId}/exposure`), error: null } : await supabase.from("ar_invoices").select("total, amount_paid, status, due_date")
        .eq("customer_id", customerId!).not("status", "in", "(draft,paid,cancelled)");
      if (error) throw error;
      const credits = isApiEnabled() ? await apiGet<{ advances: any[]; creditNotes: any[] }>(`/api/v1/sales/customers/${customerId}/credits`) : await (async () => {
        const [a, n] = await Promise.all([
          readAll((supabase as any).from("ar_customer_advances").select("amount, amount_applied, amount_refunded").eq("customer_id", customerId!), "id"),
          readAll((supabase as any).from("ar_credit_notes").select("total, amount_allocated, amount_refunded").eq("customer_id", customerId!), "id"),
        ]);
        if (a.error) throw a.error;
        if (n.error) throw n.error;
        return { advances: (a.data ?? []) as any[], creditNotes: (n.data ?? []) as any[] };
      })();
      return customerExposure(data || [], credits.advances, credits.creditNotes, localIsoDate());
    },
  });
}

export function useDeliveryNotes() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["delivery-notes", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<DeliveryNote[]>("/api/v1/sales/deliveries");
      return allPages<DeliveryNote>((from, to) => supabase
        .from("delivery_notes")
        .select("*, customer:customers(name, address, tax_id), sales_order:sales_orders(so_number)")
        .eq("tenant_id", tenantId!)
        .order("created_at", { ascending: false }).order("id").range(from, to));
    },
  });
}

export function useSalesPipeline() {
  return useQuery({
    queryKey: ["sales-pipeline"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/sales/views/pipeline"), error: null } : await supabase.from("sales_pipeline_view").select("*");
      if (error) throw error;
      return data || [];
    },
  });
}

export function useSalesSLA() {
  return useQuery({
    queryKey: ["sales-sla"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/sales/views/sla"), error: null } : await readAll(supabase.from("sales_sla_view").select("*"), "so_id");
      if (error) throw error;
      return data || [];
    },
  });
}

export function useSalesKPIs() {
  return useQuery({
    queryKey: ["sales-kpis"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/sales/views/kpis"), error: null } : await supabase.from("sales_kpis_view").select("*").maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export function useSalesAudit() {
  return useQuery({
    queryKey: ["sales-audit"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/sales/views/audit"), error: null } : await supabase
        .from("sales_audit_view")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return data || [];
    },
  });
}

export function useSalesSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["sales-settings", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/sales/settings"), error: null } : await supabase
        .from("sales_settings")
        .select("*")
        .eq("tenant_id", tenantId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export function useUpdateSalesSettings() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (updates: Record<string, unknown>) => {
      if (isApiEnabled()) { await apiPut("/api/v1/sales/settings", updates); return; }
      const { data, error } = await supabase
        .from("sales_settings")
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq("tenant_id", tenantId!)
        .select("tenant_id")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw await catalogError("sales", () => tr("sales:messages.settings_refused"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sales-settings"] });
      withCatalog("sales", () => toast.success(tr("sales:messages.settings_saved")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type SalesNumberingSeries = {
  tenant_id: string;
  doc_type: "quotation" | "sales_order" | "delivery_note";
  prefix: string;
  format: string;
  next_number: number;
  reset_frequency: "yearly" | "never";
};

export function useSalesNumberingSeries() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["sales-numbering-series", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/sales/numbering"), error: null } : await supabase.from("sales_numbering_series" as never)
        .select("tenant_id, doc_type, prefix, format, next_number, reset_frequency")
        .eq("tenant_id", tenantId)
        .order("doc_type");
      if (error) throw error;
      return (data ?? []) as SalesNumberingSeries[];
    },
  });
}

export function useUpdateSalesNumberingSeries() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (series: Pick<SalesNumberingSeries, "doc_type" | "prefix" | "format" | "reset_frequency">) => {
      if (isApiEnabled()) { await apiPut(`/api/v1/sales/numbering/${series.doc_type}`, { prefix: series.prefix.trim(), format: series.format.trim(), reset_frequency: series.reset_frequency }); return; }
      const { error } = await supabase.from("sales_numbering_series" as never)
        .update({ prefix: series.prefix.trim(), format: series.format.trim(), reset_frequency: series.reset_frequency, updated_at: new Date().toISOString() } as never)
        .eq("tenant_id", tenantId)
        .eq("doc_type", series.doc_type);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sales-numbering-series", tenantId] });
      withCatalog("sales", () => toast.success(tr("sales:messages.series_saved")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useMySalesRoles() {
  // Droits dits par la base (my_access, V27) ; export et paramètres : droits du catalogue (V58).
  const q = useMyAccess();
  const can = moduleCan(q.data, "sales");
  const roles = new Set(q.data?.roles ?? []);
  return {
    ...q,
    data: q.data && {
      isAdmin: roles.has("admin"),
      canCreate: can("create"),
      canConfirm: can("confirm"),
      canDeliver: can("deliver"),
      canInvoice: can("invoice"),
      canExport: can("export"),
      canSettings: can("settings"),
      roles: Array.from(roles),
    },
  };
}

// ===== Mutations =====
export function useCreateQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      customer_id: string;
      quote_date: string;
      valid_until: string;
      lines: SalesLineInput[];
    }) => {
      const { error } = await salesRpc("create_sales_quotation", {
        _customer_id: input.customer_id,
        _quote_date: input.quote_date,
        _valid_until: input.valid_until,
        _lines: input.lines,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quotations"] });
      withCatalog("sales", () => toast.success(tr("sales:messages.quote_created")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useCreateSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      customer_id: string;
      order_date: string;
      lines: SalesLineInput[];
    }) => {
      const { error } = await salesRpc("create_sales_order", {
        _customer_id: input.customer_id,
        _order_date: input.order_date,
        _lines: input.lines,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sales-orders"] });
      withCatalog("sales", () => toast.success(tr("sales:messages.order_created")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Commande depuis les lignes choisies d'un devis du client (V44). */
export function useCreateOrderFromQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { quoteId: string; orderDate: string; lines: { quote_line_id: string; quantity: number }[] }) => {
      const { data, error } = await salesRpc("create_sales_order_from_quote", {
        _quote_id: input.quoteId, _lines: input.lines, _order_date: input.orderDate,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quotations"] });
      qc.invalidateQueries({ queryKey: ["quote-lines"] });
      qc.invalidateQueries({ queryKey: ["sales-orders"] });
      withCatalog("sales", () => toast.success(tr("sales:messages.order_from_quote")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** V46 : modifier / supprimer un devis ou une commande tant qu'ils ne sont pas engagés. */
type SalesLineInput = PriceSnapshot & { description: string; quantity: number | string; unit_price: number | string; discount_pct?: number | string; tax_code_id?: string | null };

function salesMutation<T>(fn: (input: T) => Promise<void>, success: () => string, keys: string[]) {
  return function useIt() {
    const qc = useQueryClient();
    return useMutation({
      mutationFn: fn,
      onSuccess: () => {
        for (const k of keys) qc.invalidateQueries({ queryKey: [k] });
        withCatalog("sales", () => toast.success(success()));
      },
      onError: (e: Error) => toast.error(e.message),
    });
  };
}

const rpc = async (name: string, args: Record<string, unknown>) => {
  const { error } = await salesRpc(name, args);
  if (error) throw error;
};

export const useUpdateQuotation = salesMutation(
  (i: { id: string; customer_id: string; quote_date: string; valid_until: string; lines: SalesLineInput[] }) =>
    rpc("update_sales_quotation", { _quote_id: i.id, _customer_id: i.customer_id, _quote_date: i.quote_date, _valid_until: i.valid_until, _lines: i.lines }),
  () => tr("sales:messages.quote_updated"), ["quotations", "quote-lines"]);
export const useDeleteQuotation = salesMutation(
  (id: string) => rpc("delete_sales_quotation", { _quote_id: id }), () => tr("sales:messages.quote_deleted"), ["quotations"]);
export const useUpdateSalesOrder = salesMutation(
  (i: { id: string; order_date: string; lines: SalesLineInput[] }) =>
    rpc("update_sales_order", { _so_id: i.id, _order_date: i.order_date, _lines: i.lines }),
  () => tr("sales:messages.order_updated"), ["sales-orders", "so-lines"]);
export const useDeleteSalesOrder = salesMutation(
  (id: string) => rpc("delete_sales_order", { _so_id: id }), () => tr("sales:messages.order_deleted"), ["sales-orders", "quotations", "quote-lines"]);

/**
 * Actions groupées sur les pièces de vente (une fonction contrôlée par pièce ; un refus n'arrête pas
 * les suivantes et il est rapporté avec le message de la base).
 */
const BULK = {
  deleteQuotes: { rpc: "delete_sales_quotation", arg: "_quote_id", done: (count: number) => tr("sales:messages.bulk_quotes_deleted", { count }), keys: ["quotations"] },
  confirmOrders: { rpc: "confirm_so", arg: "_so_id", done: (count: number) => tr("sales:messages.bulk_orders_confirmed", { count }), keys: ["sales-orders", "stock-projection", "replenishment-rule-scope"] },
  deleteOrders: { rpc: "delete_sales_order", arg: "_so_id", done: (count: number) => tr("sales:messages.bulk_orders_deleted", { count }), keys: ["sales-orders", "quotations", "quote-lines", "stock-projection", "replenishment-rule-scope"] },
  invoiceDeliveries: { rpc: "invoice_from_delivery", arg: "_dn_id", done: (count: number) => tr("sales:messages.bulk_invoices_prepared", { count }), keys: ["delivery-notes", "ar-invoices"] },
} as const;

export function useBulkSales() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, ids }: { action: keyof typeof BULK; ids: string[] }) => {
      const b = BULK[action];
      const echecs: string[] = [];
      let ok = 0;
      for (const id of ids) {
        const { error } = await salesRpc(b.rpc, { [b.arg]: id });
        if (error) echecs.push(error.message); else ok++;
      }
      return { ok, echecs };
    },
    onSuccess: ({ ok, echecs }, v) => {
      for (const k of BULK[v.action].keys) qc.invalidateQueries({ queryKey: [k] });
      withCatalog("sales", () => {
        if (ok) toast.success(BULK[v.action].done(ok));
        if (echecs.length) toast.error(tr("sales:messages.refusals", { count: echecs.length }), { description: [...new Set(echecs)].join(" · ") });
      });
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ===== Retours clients (V50) =====
export interface CustomerReturn {
  id: string;
  return_number: string;
  dn_id: string;
  customer_id: string;
  return_date: string;
  reason: string;
  credit_note_id: string | null;
  /** V452 : la facture de la livraison a été préparée après ce retour, qui en est déjà déduit. */
  deducted_from_invoice?: boolean;
  customer?: { name: string };
  delivery?: { dn_number: string; ar_invoice_id: string | null };
  credit_note?: { credit_note_number: string } | null;
  lines?: { description: string; quantity: number; unit_price: number; unit_cost: number }[];
}

// ===== Livré non facturé (V452) =====
export interface DeliveredNotInvoiced {
  dn_id: string;
  dn_number: string;
  delivery_date: string;
  customer_id: string;
  customer_name: string;
  so_number: string | null;
  quantity: number;
  amount: number;
  invoice_id: string | null;
  invoice_number: string | null;
  invoice_status: string | null;
}

/** Livraisons validées sans facture émise à la date : le coût est sorti, le produit n'est pas au grand livre. */
export function useDeliveredNotInvoiced(asOf: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["sales-delivered-not-invoiced", tenantId, asOf],
    enabled: !!tenantId && !!asOf,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return await apiGet<DeliveredNotInvoiced[]>(`/api/v1/sales/delivered-not-invoiced?asOf=${asOf}`);
      const { data, error } = await (supabase as any).rpc("sales_delivered_not_invoiced", { _as_of: asOf });
      if (error) throw error;
      return (data || []) as DeliveredNotInvoiced[];
    },
  });
}

export function useCustomerReturns() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["customer-returns", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/sales/returns"), error: null } : await readAll((supabase as any).from("customer_returns")
        .select("*, customer:customers(name), delivery:delivery_notes(dn_number, ar_invoice_id), credit_note:ar_credit_notes(credit_note_number),"
          + " lines:customer_return_lines(description, quantity, unit_price, unit_cost)")
        .eq("tenant_id", tenantId).order("created_at", { ascending: false }));
      if (error) throw error;
      return (data || []) as CustomerReturn[];
    },
  });
}

const RETURN_KEYS = [...INVENTORY_QUERY_KEYS, "customer-returns", "delivery-notes", "dn-lines", "ar-invoices", "ar-credit-notes", "ar-payments", "customer-credits"];

export function useCreateCustomerReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (i: { dnId: string; reason: string; date: string; lines: { dn_line_id: string; quantity: number }[]; withCreditNote: boolean }) => {
      const { data, error } = await salesRpc("create_customer_return", {
        _dn_id: i.dnId, _reason: i.reason, _return_date: i.date, _lines: i.lines, _with_credit_note: i.withCreditNote,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: (_d, v) => {
      for (const k of RETURN_KEYS) qc.invalidateQueries({ queryKey: [k] });
      withCatalog("sales", () => toast.success(v.withCreditNote ? tr("sales:messages.return_saved_credited") : tr("sales:messages.return_saved")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useCreditCustomerReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (returnId: string) => {
      const { error } = await salesRpc("credit_customer_return", { _return_id: returnId });
      if (error) throw error;
    },
    onSuccess: () => { for (const k of RETURN_KEYS) qc.invalidateQueries({ queryKey: [k] }); withCatalog("sales", () => toast.success(tr("sales:messages.return_credited"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ===== Secured RPCs =====
export function useConvertQuoteToSO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (quoteId: string) => {
      const { data, error } = await salesRpc("confirm_quote_to_so", { _quote_id: quoteId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quotations"] });
      qc.invalidateQueries({ queryKey: ["sales-orders"] });
      withCatalog("sales", () => toast.success(tr("sales:messages.quote_converted")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useConfirmSO() {
  const qc = useQueryClient();
  return useMutation({
    // V43 : au-delà de la limite de crédit, refus QG010 ; un motif lève le blocage (droit requis).
    mutationFn: async ({ soId, reason }: { soId: string; reason?: string }) => {
      const { error } = await salesRpc("confirm_so", { _so_id: soId, _override_reason: reason ?? null });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sales-orders"] });
      qc.invalidateQueries({ queryKey: ["stock-projection"] });
      qc.invalidateQueries({ queryKey: ["replenishment-rule-scope"] });
      withCatalog("sales", () => toast.success(tr("sales:messages.order_confirmed")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function usePostDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      so_id: string;
      lines: Array<{ so_line_id: string; quantity: number; warehouse_id?: string | null; bin_id?: string | null }>;
      /** V452 : date de la livraison (AAAA-MM-JJ) ; absente = aujourd'hui. */
      delivery_date?: string;
    }) => {
      const { data, error } = await salesRpc("post_delivery", {
        _so_id: input.so_id,
        _lines: input.lines as unknown as never,
        ...(input.delivery_date ? { _delivery_date: input.delivery_date } : {}),
      });

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sales-orders"] });
      qc.invalidateQueries({ queryKey: ["delivery-notes"] });
      qc.invalidateQueries({ queryKey: ["so-lines"] });
      for (const key of INVENTORY_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] });
      withCatalog("sales", () => toast.success(tr("sales:messages.delivery_saved")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useInvoiceFromDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (dnId: string) => {
      const { data, error } = await salesRpc("invoice_from_delivery", { _dn_id: dnId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["delivery-notes"] });
      qc.invalidateQueries({ queryKey: ["ar-invoices"] });
      withCatalog("sales", () => toast.success(tr("sales:messages.invoice_created")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export const SALES_ROLE_LABELS: { value: SalesRole; label: string }[] = lazyValue(() => [
  { value: "sales_rep" as const, label: tr("sales:messages.role_rep") },
  { value: "sales_manager" as const, label: tr("sales:messages.role_manager") },
  { value: "sales_controller" as const, label: tr("sales:messages.role_controller") },
]);

export function useTenantSalesRoles() {
  return useTenantRoleMembers("tenant-sales-roles", SALES_ROLES);
}

export function useSalesRoleAudit() {
  return useQuery({
    queryKey: ["sales-role-audit"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/sales/role-audit"), error: null } : await supabase
        .from("sales_role_audit")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useAssignSalesRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      target_user: string;
      role: SalesRole;
      action: "assign" | "revoke";
      comment?: string;
    }) => {
      const { error } = await salesRpc("assign_sales_role", {
        _target_user: input.target_user,
        _role: input.role,
        _action: input.action,
        _comment: input.comment || null,
      });
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["sales-audit"] });
      qc.invalidateQueries({ queryKey: ["sales-role-audit"] });
      qc.invalidateQueries({ queryKey: ["tenant-sales-roles"] });
      // Droits de l'utilisateur (my_access, V27) et matrice de /settings : le rôle y est recopié.
      qc.invalidateQueries({ queryKey: ["my-access"] });
      qc.invalidateQueries({ queryKey: ["authorizations"] });
      withCatalog("sales", () => toast.success(v.action === "assign" ? tr("sales:messages.role_assigned") : tr("sales:messages.role_revoked")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ===== Reporting aggregation =====
type CogsMovement = { movement_date: string; total_value: number | null; movement_type: string; reference_type: string | null };

export function useSalesReportingData(opts?: { from?: string; to?: string }) {
  const { from, to } = opts ?? {};
  const { data: quotations = [], isLoading: loadingQ } = useQuotations();
  const { data: orders = [], isLoading: loadingO } = useSalesOrders();
  const { data: arInvoices = [], isLoading: loadingI } = useQuery({
    queryKey: ["ar-invoices-for-sales"],
    queryFn: async () => {
      if (isApiEnabled()) return ((await apiGet<any>(`/api/v1/sales/reporting`)).invoices ?? []) as (ReportInvoice & { total: number })[];
      return allPages<ReportInvoice & { total: number }>((from, to) => supabase
        .from("ar_invoices")
        .select("subtotal, total, amount_paid, status, invoice_date, customer:customers(name)")
        .order("invoice_date", { ascending: false }).order("id").range(from, to));
    },
  });
  const { data: creditNotes = [], isLoading: loadingN } = useQuery({
    queryKey: ["ar-credit-notes-for-sales"],
    queryFn: async () => {
      if (isApiEnabled()) return ((await apiGet<any>(`/api/v1/sales/reporting`)).credit_notes ?? []) as ReportCreditNote[];
      return allPages<ReportCreditNote>((from, to) => (supabase as any).from("ar_credit_notes").select("subtotal, credit_date, customer:customers(name)")
        .order("id").range(from, to));
    },
  });
  const openOrderIds = orders.filter((o) => ["confirmed", "partially_delivered"].includes(o.status)).map((o) => o.id).sort();
  const { data: backlogLines = [], isLoading: loadingB } = useQuery({
    queryKey: ["sales-backlog-lines", openOrderIds.join(",")],
    enabled: !loadingO,
    queryFn: async () => {
      if (isApiEnabled()) return ((await apiGet<any>(`/api/v1/sales/reporting`)).backlog_lines ?? []) as BacklogLine[];
      const rows: BacklogLine[] = [];
      for (let i = 0; i < openOrderIds.length; i += 100) {
        rows.push(...await allPages<BacklogLine>((from, to) => (supabase as any).from("so_lines").select("so_id, quantity, quantity_delivered, unit_price, discount_pct")
          .in("so_id", openOrderIds.slice(i, i + 100)).order("id").range(from, to)));
      }
      return rows;
    },
  });
  const { data: cogsMovements = [], isLoading: loadingC } = useQuery({
    queryKey: ["sales-cogs-movements"],
    queryFn: async () => {
      if (isApiEnabled()) return ((await apiGet<any>(`/api/v1/sales/reporting`)).cogs ?? []) as CogsMovement[];
      return allPages<CogsMovement>((from, to) => supabase
        .from("stock_movements")
        .select("movement_date, total_value, movement_type, reference_type")
        .or("movement_type.in.(delivery,sale,issue,customer_return),reference_type.eq.delivery_note").order("id").range(from, to));
    },
  });
  const isLoading = loadingQ || loadingO || loadingI || loadingC || loadingN || loadingB;


  const inRange = (d?: string | null) => {
    if (!d) return true;
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  };

  const fQuotes = quotations.filter((q) => inRange(q.quote_date));
  const fOrders = orders.filter((o) => inRange(o.order_date));
  // Audit 58 : factures émises seulement, hors taxes, avoirs déduits (les brouillons ne sont pas au grand livre).
  const fInvoices = arInvoices.filter((i) => isIssuedInvoice(i.status) && inRange(i.invoice_date));
  const revenue = revenueEntries(arInvoices, creditNotes).filter((entry) => inRange(entry.date));

  const revenueByCustomer: Record<string, { orders: number; revenue: number }> = {};
  for (const entry of revenue) {
    if (!revenueByCustomer[entry.customer]) revenueByCustomer[entry.customer] = { orders: 0, revenue: 0 };
    if (entry.invoice) revenueByCustomer[entry.customer].orders++;
    revenueByCustomer[entry.customer].revenue += entry.amount;
  }
  const salesByCustomer = Object.entries(revenueByCustomer)
    .map(([customer, d]) => ({ customer, ...d }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10);

  // Monthly revenue (YYYY-MM) from AR invoices
  const byMonth: Record<string, { revenue: number; count: number }> = {};
  for (const entry of revenue) {
    if (!entry.date) continue;
    const m = entry.date.slice(0, 7);
    if (!byMonth[m]) byMonth[m] = { revenue: 0, count: 0 };
    byMonth[m].revenue += entry.amount;
    if (entry.invoice) byMonth[m].count++;
  }
  const monthlyRevenue = Object.entries(byMonth)
    .map(([month, d]) => ({ month, ...d }))
    .sort((a, b) => a.month.localeCompare(b.month));

  const totalQuotes = fQuotes.length;
  const sentQuotes = fQuotes.filter((q) => q.status !== "draft").length;
  const acceptedQuotes = fQuotes.filter(
    (q) => q.status === "accepted" || q.status === "converted"
  ).length;
  const totalOrders = fOrders.length;
  const deliveredOrders = fOrders.filter((o) => o.status === "delivered").length;
  const paidInvoices = fInvoices.filter((i) => Number(i.amount_paid) > 0).length;

  const quoteTotal = fQuotes.reduce((s, q) => s + Number(q.total), 0);
  const sentTotal = fQuotes
    .filter((q) => q.status !== "draft")
    .reduce((s, q) => s + Number(q.total), 0);
  const acceptedTotal = fQuotes
    .filter((q) => q.status === "accepted" || q.status === "converted")
    .reduce((s, q) => s + Number(q.total), 0);
  const orderTotal = fOrders.reduce((s, o) => s + Number(o.total), 0);
  const deliveredTotal = fOrders
    .filter((o) => o.status === "delivered")
    .reduce((s, o) => s + Number(o.total), 0);
  // Réglé : règlements partiels compris (montant TTC imputé aux factures émises de la période).
  const paidTotal = fInvoices.reduce((s, i) => s + Number(i.amount_paid || 0), 0);

  // Backlog = orders confirmed/partially delivered (carnet de commandes)
  const backlogOrders = fOrders.filter((o) =>
    ["confirmed", "partially_delivered"].includes(o.status)
  );
  // Carnet = reste à livrer hors taxes, pas la commande entière.
  const backlogRemaining = remainingToDeliver(backlogLines);
  const backlogValue = backlogOrders.reduce((s, o) => s + (backlogRemaining[o.id] ?? 0), 0);

  // Marge brute réelle : CA facturé - coût réel des sorties de stock (valorisées au CMP)
  const { revenue: invoicedRevenue, cogs, grossMargin, grossMarginPct } = computeRealGrossMargin(
    [revenue.reduce((s, entry) => s + entry.amount, 0)],
    cogsMovements.filter((m) => m.movement_type !== "customer_return" && inRange(m.movement_date)).map((m) => m.total_value),
    cogsMovements.filter((m) => m.movement_type === "customer_return" && inRange(m.movement_date)).map((m) => m.total_value),
  );

  const conversionFunnel = [
    { stage: "Quotes Created", count: totalQuotes, value: quoteTotal },
    { stage: "Quotes Sent", count: sentQuotes, value: sentTotal },
    { stage: "Quotes Accepted", count: acceptedQuotes, value: acceptedTotal },
    { stage: "Orders Created", count: totalOrders, value: orderTotal },
    { stage: "Orders Delivered", count: deliveredOrders, value: deliveredTotal },
    { stage: "Invoiced & Paid", count: paidInvoices, value: paidTotal },
  ];

  return {
    isLoading,
    salesByCustomer,
    conversionFunnel,
    monthlyRevenue,
    quotations: fQuotes,
    orders: fOrders,
    arInvoices: fInvoices,
    backlogOrders,
    backlogValue,
    backlogRemaining,
    paidRevenue: paidTotal,
    grossMargin,
    grossMarginPct,
    cogs,
    invoicedRevenue,
  };
}



/** Marge brute réelle : CA facturé moins coût réel (valeur absolue des sorties de stock au CMP). */
export function computeRealGrossMargin(invoiceTotals: number[], cogsValues: (number | null | undefined)[],
  returnValues: (number | null | undefined)[] = []) {
  const revenue = invoiceTotals.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
  // A missing, zero/default or invalid valuation must never imply free inventory.
  const hasRealCost = cogsValues.length > 0 && cogsValues.every(
    (value) => typeof value === "number" && Number.isFinite(value) && value !== 0,
  );
  if (!hasRealCost) return { revenue, cogs: null, grossMargin: null, grossMarginPct: null };
  // Un retour client remet son coût en stock : il réduit le coût des ventes.
  const cogs = cogsValues.reduce<number>((sum, value) => sum + Math.abs(value ?? 0), 0)
    - returnValues.reduce<number>((sum, value) => sum + Math.abs(value ?? 0), 0);
  const grossMargin = revenue - cogs;
  const grossMarginPct = revenue > 0 ? (grossMargin / revenue) * 100 : 0;
  return { revenue, cogs, grossMargin, grossMarginPct };
}
