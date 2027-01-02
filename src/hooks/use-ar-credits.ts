import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { withCatalog, loadCatalog } from "@/lib/catalog-message";

/*
 * Crédits clients (V49) : acomptes reçus (compte 4191) et surplus d'avoirs non imputés ; imputation
 * sur une facture du même client, remboursement ; lettrage des factures soldées. Toutes les
 * écritures passent par les fonctions contrôlées de la base. Sur site : à venir (API).
 */
const sb = supabase as any;

export interface CustomerCredit {
  kind: "advance" | "credit_note";
  id: string;
  number: string;
  customer_id: string;
  customer_name: string;
  date: string;
  total: number;
  available: number;
  /** Crédit en devise (V818) : total et available restent dans la devise de la société, au cours du crédit. */
  currency: string | null;
  exchange_rate: number | null;
  label: string;
}

type CreditRow = Omit<CustomerCredit, "label"> & { detail: string };
const creditLabel = (kind: CustomerCredit["kind"], detail: string) =>
  kind === "credit_note" ? tr("receivables:messages.credit_note_open", { reason: detail })
    : detail ? tr("receivables:messages.credit_advance_ref", { reference: detail }) : tr("receivables:messages.credit_advance");

export function useAdvanceOrderOptions(customerId: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["ar-advance-orders", tenantId, customerId],
    enabled: !!tenantId && !!customerId,
    queryFn: async (): Promise<{ id: string; so_number: string }[]> => {
      if (isApiEnabled()) return apiGet(`/api/v1/ar/customers/${customerId}/advance-orders`);
      const { data, error } = await sb.rpc("ar_advance_order_options", { _customer_id: customerId });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Tous les acomptes reçus, utilisés ou non : l'argent est entré à leur date de réception. */
export function useCustomerAdvancesReceived() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["customer-credits", tenantId, "received"],
    enabled: !!tenantId,
    queryFn: async (): Promise<{ received_date: string; amount: number }[]> => {
      if (isApiEnabled()) return (await apiGet<{ advances: any[] }>("/api/v1/ar/customer-credits")).advances;
      const { data, error } = await readAll(sb.from("ar_customer_advances").select("received_date, amount").eq("tenant_id", tenantId).order("received_date", { ascending: false }));
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useCustomerCredits(customerId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["customer-credits", tenantId, customerId ?? "all"],
    enabled: !!tenantId,
    queryFn: async (): Promise<CreditRow[]> => {
      let qa = sb.from("ar_customer_advances").select("id, advance_number, customer_id, received_date, amount, amount_applied, amount_refunded, reference, currency, exchange_rate, customer:customers(name)")
        .eq("tenant_id", tenantId).order("received_date");
      let qc = sb.from("ar_credit_notes").select("id, credit_note_number, customer_id, credit_date, total, amount_allocated, amount_refunded, reason, invoice:ar_invoices(currency, exchange_rate), customer:customers(name)")
        .eq("tenant_id", tenantId).order("credit_date");
      if (customerId) { qa = qa.eq("customer_id", customerId); qc = qc.eq("customer_id", customerId); }
      const viaApi = async () => { const r = await apiGet<{ advances: any[]; creditNotes: any[] }>(`/api/v1/ar/customer-credits${customerId ? `?customerId=${customerId}` : ""}`);
        return [{ data: r.advances, error: null }, { data: r.creditNotes, error: null }] as const; };
      const [{ data: adv, error: ea }, { data: cns, error: ec }] = isApiEnabled() ? await viaApi() : await Promise.all([readAll(qa), readAll(qc)]);
      if (ea) throw ea;
      if (ec) throw ec;
      await loadCatalog("receivables");
      const out: CreditRow[] = [];
      for (const a of adv ?? []) {
        const available = Number(a.amount) - Number(a.amount_applied) - Number(a.amount_refunded);
        if (available > 0) out.push({ kind: "advance", id: a.id, number: a.advance_number, customer_id: a.customer_id, customer_name: a.customer?.name ?? "",
          date: a.received_date, total: Number(a.amount), available, currency: a.currency ?? null, exchange_rate: a.currency ? Number(a.exchange_rate) : null, detail: a.reference ?? "" });
      }
      for (const c of cns ?? []) {
        const available = Number(c.total) - Number(c.amount_allocated) - Number(c.amount_refunded);
        if (available > 0) out.push({ kind: "credit_note", id: c.id, number: c.credit_note_number, customer_id: c.customer_id, customer_name: c.customer?.name ?? "",
          date: c.credit_date, total: Number(c.total), available, currency: c.invoice?.currency ?? null, exchange_rate: c.invoice?.currency ? Number(c.invoice.exchange_rate) : null, detail: c.reason });
      }
      return out.sort((x, y) => x.date.localeCompare(y.date));
    },
    // Libellé composé à la lecture : il suit la langue sans relire la base.
    select: (rows): CustomerCredit[] => rows.map(({ detail, ...row }) => ({ ...row, label: creditLabel(row.kind, detail) })),
  });
}

/**
 * Codes de lettrage des factures soldées (invoice_id → code). `paidKey` = identifiants des factures
 * soldées : la liste se relit dès qu'une facture devient soldée, quel que soit le moyen (encaissement,
 * imputation, avoir), ou redevient due.
 */
export function useARLetterings(paidKey = "") {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["ar-letterings", tenantId, paidKey],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/ar/letterings"), error: null } : await readAll(sb.from("ar_letterings").select("invoice_id, code, gl_lettered").eq("tenant_id", tenantId));
      if (error) throw error;
      return new Map<string, { code: string; gl: boolean }>((data ?? []).map((l: any) => [l.invoice_id, { code: l.code, gl: l.gl_lettered }]));
    },
  });
}

function useCreditMutation<T>(fn: (i: T) => Promise<unknown>, success: () => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const k of ["customer-credits", "ar-invoices", "ar-payments", "ar-letterings", "ar-credit-notes", "customer-statement", "customer-exposure"]) {
        qc.invalidateQueries({ queryKey: [k] });
      }
      invalidateTreasury(qc);
      withCatalog("receivables", () => toast.success(success()));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

const rpc = async (name: string, args: Record<string, unknown>) => {
  if (isApiEnabled()) return apiPost<any>(`/api/v1/ar/actions/${name}`, args);
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  return data;
};

export const useRecordAdvance = () => useCreditMutation(
  (i: { customerId: string; date: string; method: string; reference: string; amount: number; salesOrderId?: string | null; bankAccountId?: string | null; currency?: string | null; rate?: number | null }) =>
    rpc("record_customer_advance", { _customer_id: i.customerId, _received_date: i.date, _payment_method: i.method,
      _reference: i.reference || null, _amount: i.currency ? null : i.amount, _sales_order_id: i.salesOrderId || null, ...(i.bankAccountId ? { _bank_account_id: i.bankAccountId } : {}),
      ...(i.currency ? { _currency: i.currency, _fx_amount: i.amount, _exchange_rate: i.rate ?? null } : {}) }),
  () => tr("receivables:messages.advance_saved"));

export const useApplyCredit = () => useCreditMutation(
  (i: { invoiceId: string; kind: "advance" | "credit_note"; sourceId: string; amount: number; date: string }) =>
    rpc("apply_customer_credit", { _invoice_id: i.invoiceId, _source_type: i.kind, _source_id: i.sourceId, _amount: i.amount, _apply_date: i.date }),
  () => tr("receivables:messages.credit_applied"));

export const useRefundCredit = () => useCreditMutation(
  (i: { kind: "advance" | "credit_note"; sourceId: string; amount: number; date: string; method: string; reference: string; bankAccountId?: string | null; rate?: number | null }) =>
    rpc("refund_customer_credit", { _source_type: i.kind, _source_id: i.sourceId, _amount: i.amount, _refund_date: i.date,
      _payment_method: i.method, _reference: i.reference || null, ...(i.bankAccountId ? { _bank_account_id: i.bankAccountId } : {}), ...(i.rate ? { _exchange_rate: i.rate } : {}) }),
  () => tr("receivables:messages.refund_saved"));
