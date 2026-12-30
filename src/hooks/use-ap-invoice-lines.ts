import { priceSnapshot, type PriceSnapshot } from "@/lib/document-item-price";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { saveDocumentDraft } from "@/lib/document-draft";
import { type LineAnalytics } from "@/hooks/use-document-analytics";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";

const db = supabase as any;

export type APLineInput = PriceSnapshot & {
  description: string; quantity: number | string; unit_price: number | string; discount_pct: number | string; tax_code_id: string | null;
  po_line_id: string | null; expense_account_id?: string | null; analytics?: LineAnalytics;
  /** Facture en devise (V124) : prix unitaire en devise ; la base calcule la contre-valeur au cours de la facture. */
  fx_unit_price?: number | string | null;
};
export type APInvoiceHeader = {
  supplier_id: string; po_id: string | null; invoice_number: string; invoice_date: string; due_date: string; control_total: number | string | null;
  /** Devise de la facture (vide = devise de la société) et cours (vide = cours enregistré à la date de la facture). */
  currency?: string | null; exchange_rate?: number | null;
  /** Catégorie de retenue à la source (V136 ; vide à la création = celle du fournisseur). */
  withholding_rate_id?: string | null;
  /** V390 : échéance saisie (sinon la base la calcule depuis la date de base) et dates de réception. */
  /** V625 : condition de paiement (vide = celle du fournisseur). */
  payment_term_id?: string | null;
  due_date_manual?: boolean;
  invoice_received_date?: string | null;
  goods_received_date?: string | null;
  /** V510 : date comptable (vide = date de facture, ou premier jour ouvert à l'approbation). */
  posting_date?: string | null;
  /** V513 : lot de saisie (vide = lot automatique du mois). */
  entry_batch_id?: string | null;
};
export type APInvoiceLine = Omit<APLineInput, "analytics" | "quantity" | "discount_pct"> & {
  base_price_text?: string; currency_price_text?: string; quantity_text?: string; quantity: number; discount_pct: number;
  id: string; line_no: number; net_amount: number; tax_amount: number; grni_cleared: number;
};
export type POLineToInvoice = PriceSnapshot & { entry_unit_code?: string | null; base_unit_code?: string | null; entry_quantity?: number | null; entry_unit_price?: string | null; base_unit_cost_text?: string; currency?: string | null; fx_unit_cost?: string | number | null; po_line_id: string; description: string; unit_cost: number; ordered: number; received: number; invoiced: number; remaining: number };

export function useAPInvoiceLines(invoiceId: string | null) {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["ap-invoice-lines", invoiceId, tenant],
    enabled: !!tenant && !!invoiceId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<APInvoiceLine[]>(`/api/v1/ap/invoices/${invoiceId}/lines`);
      const { data, error } = await db.from("ap_invoice_lines").select("*, base_price_text:unit_price::text, currency_price_text:fx_unit_price::text, quantity_text:quantity::text").eq("invoice_id", invoiceId).order("line_no");
      if (error) throw error;
      return (data ?? []) as APInvoiceLine[];
    },
  });
}

/** V574 : écart de prix d'une facture, par réception. */
export type APPriceVariance = { id: string; credit_note_id: string | null; variance: number; to_stock: number; effective_date: string; note: "period" | "stock" | null;
  receipt?: { gr_number: string } | null; item?: { code: string; name: string } | null; entry?: { piece_number: string } | null };

export function useAPPriceVariances(invoiceId: string) {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["ap-invoice-lines", "price-variances", invoiceId, tenant],
    enabled: !!tenant,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<APPriceVariance[]>(`/api/v1/ap/invoices/${invoiceId}/price-variances`);
      const { data, error } = await db.from("ap_price_variances").select("*, receipt:goods_receipts(gr_number), item:items(code, name), entry:journal_entries(piece_number)")
        .eq("invoice_id", invoiceId).order("created_at").order("id");
      if (error) throw error;
      return (data ?? []) as APPriceVariance[];
    },
  });
}

export function usePOLinesToInvoice(poId: string | null, exceptInvoice?: string | null) {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["ap-po-lines-to-invoice", poId, tenant, exceptInvoice ?? null],
    enabled: !!tenant && !!poId,
    retry: false,
    queryFn: async () => {
      const { data, error } = isApiEnabled()
        ? { data: await apiGet<any[]>(`/api/v1/ap/purchase-orders/${poId}/lines-to-invoice${exceptInvoice ? `?except=${exceptInvoice}` : ""}`), error: null }
        : await db.rpc("ap_po_lines_to_invoice", { _po: poId, _except: exceptInvoice ?? null }).retry(false);
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, ordered: Number(r.ordered), received: Number(r.received),
        invoiced: Number(r.invoiced), remaining: Number(r.remaining) })) as POLineToInvoice[];
    },
  });
}

export function useSaveAPInvoiceWithLines() {
  const qc = useQueryClient();
  const { data: tenant } = useTenantId();
  return useMutation({
    mutationFn: async (v: { id?: string; header: APInvoiceHeader; lines: APLineInput[]; analytics?: Record<string, string> }) => {
      if (v.lines.length === 0) throw await catalogError("payables", () => tr("payables:messages.line_required"));
      const body = { header: { ...v.header, tenant_id: tenant }, analytics: v.analytics ?? null, lines: v.lines.map((l) => ({ ...priceSnapshot(l), description: l.description.trim(), quantity: l.quantity,
          unit_price: l.unit_price, discount_pct: l.discount_pct || 0, tax_code_id: l.tax_code_id || null, po_line_id: l.po_line_id || null,
          expense_account_id: l.expense_account_id || null, fx_unit_price: l.fx_unit_price ?? null, analytics: l.analytics ?? null })) };
      if (isApiEnabled()) {
        const r = v.id ? await apiPut<{ id: string }>(`/api/v1/ap/invoices/${v.id}/with-lines`, body) : await apiPost<{ id: string }>("/api/v1/ap/invoices/with-lines", body);
        return r.id;
      }
      const draft = await saveDocumentDraft("AP", v.id ?? null, tenant, v.header, body.lines, v.analytics);
      return draft.id as string;
    },
    onSuccess: (_d, v) => {
      for (const k of ["ap-invoices", "ap-invoice-lines", "ap-po-lines-to-invoice", "document-analytics"]) qc.invalidateQueries({ queryKey: [k] });
      withCatalog("payables", () => toast.success(v.id ? tr("payables:messages.supplier_invoice_updated") : tr("payables:messages.supplier_invoice_created")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
