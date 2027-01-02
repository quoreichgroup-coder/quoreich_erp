import { readAll } from "@/lib/all-pages";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";

/*
 * Retours et avoirs fournisseurs (V52). Les tables sont en lecture seule pour l'application :
 * tout passe par create_supplier_return, credit_supplier_return et create_ap_credit_note, qui
 * numérotent, mouvementent le stock, comptabilisent et imputent sur la facture.
 */

export type SupplierReturnLine = {
  id: string; gr_line_id: string; po_line_id: string; item_id: string | null; description: string | null;
  quantity: number; unit_cost: number; replacement_expected: boolean;
};
export type SupplierReturn = {
  id: string; return_number: string; gr_id: string; po_id: string; supplier_id: string; return_date: string; reason: string; cause: string | null;
  replacement_expected: boolean; total_value: number; credit_note_id: string | null;
  supplier_name: string; gr_number: string; po_number: string; credit_note_number: string | null;
  lines: SupplierReturnLine[];
};
export type APCreditNoteLine = { line_no: number; description: string; net_amount: number; tax_amount: number; account: { code: string; name: string } | null };
export type APCreditNote = {
  id: string; credit_note_number: string; invoice_id: string | null; invoice_number: string; supplier_id: string; supplier_name: string;
  supplier_reference: string | null; credit_date: string; reason: string; subtotal: number; tax_amount: number; total: number;
  amount_allocated: number; amount_refunded: number; return_number: string | null; lines?: APCreditNoteLine[];
  /** Devise et cours de la facture corrigée : ceux de l'avoir (V819). */
  currency?: string | null; exchange_rate?: number | null;
};

const INVALIDER = [...INVENTORY_QUERY_KEYS, "supplier-returns", "goods-receipts", "purchase-orders", "purchase-followup", "items", "ap-invoices", "ap-payments",
  "ap-credit-notes", "journal-entries", "procurement-kpis", "gl-batches"];

export function useSupplierReturns() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["supplier-returns", tenantId],
    enabled: !!tenantId,
    queryFn: async (): Promise<SupplierReturn[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/procurement/supplier-returns"), error: null } : await readAll((supabase as any).from("supplier_returns")
        .select("*, supplier:suppliers(name), gr:goods_receipts(gr_number), po:purchase_orders(po_number),"
          + " credit_note:ap_credit_notes!supplier_returns_credit_note_id_fkey(credit_note_number), lines:supplier_return_lines(*)")
        .order("return_date", { ascending: false }).order("created_at", { ascending: false }));
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        ...r, total_value: Number(r.total_value), supplier_name: r.supplier?.name ?? "", gr_number: r.gr?.gr_number ?? "",
        po_number: r.po?.po_number ?? "", credit_note_number: r.credit_note?.credit_note_number ?? null,
        lines: (r.lines ?? []).map((l: any) => ({ ...l, quantity: Number(l.quantity), unit_cost: Number(l.unit_cost) })),
      }));
    },
  });
}

export function useCreateSupplierReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: {
      grId: string; reason: string; cause: string; date: string; lines: { gr_line_id: string; quantity: number }[];
      replacement: boolean; invoiceId: string | null; supplierReference: string;
    }) => {
      if (isApiEnabled()) return apiPost<string>("/api/v1/procurement/supplier-returns", { gr_id: p.grId, reason: p.reason, cause: p.cause, return_date: p.date, lines: p.lines,
        replacement_expected: p.replacement, ap_invoice_id: p.invoiceId, supplier_reference: p.supplierReference || null });
      const { data, error } = await (supabase as any).rpc("create_supplier_return", {
        _gr_id: p.grId, _reason: p.reason, _return_date: p.date, _lines: p.lines, _replacement_expected: p.replacement,
        _ap_invoice_id: p.invoiceId, _supplier_reference: p.supplierReference || null, _cause: p.cause,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: (_d, p) => {
      for (const k of [...INVALIDER, "supplier-scores", "purchase-contracts"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(p.invoiceId ? tr("payables:returns.saved_credited") : tr("payables:returns.saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useCreditSupplierReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { returnId: string; invoiceId: string; supplierReference: string; date: string }) => {
      if (isApiEnabled()) { await apiPost(`/api/v1/procurement/supplier-returns/${p.returnId}/credit`, { invoice_id: p.invoiceId,
        supplier_reference: p.supplierReference || null, credit_date: p.date }); return; }
      const { error } = await (supabase as any).rpc("credit_supplier_return", {
        _return_id: p.returnId, _invoice_id: p.invoiceId, _supplier_reference: p.supplierReference || null, _credit_date: p.date,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of INVALIDER) qc.invalidateQueries({ queryKey: [k] });
      toast.success(tr("payables:returns.credited"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useAPCreditNotes(invoiceId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["ap-credit-notes", tenantId, invoiceId ?? "all"],
    enabled: !!tenantId,
    queryFn: async (): Promise<APCreditNote[]> => {
      if (isApiEnabled()) {
        const data = await apiGet<any[]>(`/api/v1/ap/credit-notes${invoiceId ? `?invoiceId=${invoiceId}` : ""}`);
        return data.map((r: any) => ({ ...r, subtotal: Number(r.subtotal), tax_amount: Number(r.tax_amount), total: Number(r.total),
          amount_allocated: Number(r.amount_allocated), amount_refunded: Number(r.amount_refunded ?? 0), invoice_number: r.invoice?.invoice_number ?? "", supplier_name: r.supplier?.name ?? "",
          currency: r.invoice?.currency ?? null, exchange_rate: r.invoice?.exchange_rate == null ? null : Number(r.invoice.exchange_rate), return_number: r.supplier_return?.return_number ?? null }));
      }
      let q = (supabase as any).from("ap_credit_notes")
        .select("*, invoice:ap_invoices(invoice_number, currency, exchange_rate), supplier:suppliers(name),"
          + " supplier_return:supplier_returns!ap_credit_notes_supplier_return_id_fkey(return_number), lines:ap_credit_note_lines(line_no, description, net_amount, tax_amount, account:gl_accounts(code, name))")
        .order("credit_date", { ascending: false }).order("created_at", { ascending: false });
      if (invoiceId) q = q.eq("invoice_id", invoiceId);
      const { data, error } = await readAll(q);
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        ...r, subtotal: Number(r.subtotal), tax_amount: Number(r.tax_amount), total: Number(r.total),
        amount_allocated: Number(r.amount_allocated), amount_refunded: Number(r.amount_refunded ?? 0), invoice_number: r.invoice?.invoice_number ?? "",
        supplier_name: r.supplier?.name ?? "", currency: r.invoice?.currency ?? null, exchange_rate: r.invoice?.exchange_rate == null ? null : Number(r.invoice.exchange_rate), return_number: r.supplier_return?.return_number ?? null,
      }));
    },
  });
}

/** Part du HT d'un avoir : compte et sections analytiques (identifiants séparés par des virgules). */
export type CreditNoteAccount = { account_id: string; account_code?: string | null; account_name?: string | null; sections: string; section_label?: string | null; amount: number };
/** Répartition proposée par la base : comptes et sections de la facture, au prorata (V510). */
export function useAPCreditNoteDistribution(invoiceId: string | undefined, subtotal: number) {
  return useQuery({
    queryKey: ["ap-credit-note-distribution", invoiceId, subtotal],
    enabled: !!invoiceId && subtotal > 0,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<CreditNoteAccount[]> => {
      let rows: any[];
      if (isApiEnabled()) rows = await apiGet<any[]>(`/api/v1/ap/invoices/${invoiceId}/credit-notes/distribution?subtotal=${subtotal}`);
      else {
        const { data, error } = await (supabase as any).rpc("ap_credit_note_distribution", { _invoice_id: invoiceId, _subtotal: subtotal });
        if (error) throw error;
        rows = data ?? [];
      }
      return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
    },
    retry: false,
  });
}

export function useCreateAPCreditNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { invoiceId: string; reason: string; date: string; subtotal: number; tax: number; supplierReference: string; accounts?: CreditNoteAccount[] }) => {
      const accounts = p.accounts?.map((a) => ({ account_id: a.account_id, sections: a.sections, amount: a.amount })) ?? null;
      if (isApiEnabled()) { await apiPost(`/api/v1/ap/invoices/${p.invoiceId}/credit-notes`, { reason: p.reason, credit_date: p.date, subtotal: p.subtotal,
        tax_amount: p.tax, supplier_reference: p.supplierReference || null, accounts }); return; }
      const { error } = await (supabase as any).rpc("create_ap_credit_note", {
        _invoice_id: p.invoiceId, _reason: p.reason, _credit_date: p.date, _subtotal: p.subtotal, _tax_amount: p.tax,
        _supplier_reference: p.supplierReference || null, _accounts: accounts,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of INVALIDER) qc.invalidateQueries({ queryKey: [k] });
      toast.success(tr("payables:returns.credited"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
