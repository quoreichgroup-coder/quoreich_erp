import { moduleRpc } from "@/api/rpc";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { toast } from "sonner";
import { allPages } from "@/lib/all-pages";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";

/* Sur site (VITE_QERP_API_URL), chaque accès passe par l'API Java /api/v1/ap (lot 3) ; sinon par Supabase. */
const AP = "/api/v1/ap";

// ─── Types ───
export interface Supplier {
  id: string;
  tenant_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  tax_id: string | null;
  payment_terms: number | null;
  status: string;
  created_at: string;
  // V56 — fiche complète
  legal_name?: string | null;
  rccm?: string | null;
  tax_regime?: string | null;
  category?: string | null;
  contact_name?: string | null;
  city?: string | null;
  country?: string | null;
  currency?: string;
  default_incoterm?: string | null;
  default_forwarder_id?: string | null;
  default_transport_mode?: string | null;
  /** V625 : condition de paiement (échéances et escompte). */
  payment_term_id?: string | null;
  lead_time_days?: number;
  bank_name?: string | null;
  bank_account?: string | null;
  bank_swift?: string | null;
  bank_verified?: boolean;
  bank_changed_by?: string | null;
  bank_changed_at?: string | null;
  bank_verified_at?: string | null;
  notes?: string | null;
}

export interface APInvoice {
  control_total_text?: string | null;
  subtotal_text?: string;
  currency?: string | null;
  id: string;
  tenant_id: string;
  invoice_number: string;
  supplier_id: string;
  invoice_date: string;
  due_date: string;
  /** V392 : date du règlement qui a soldé la facture (date de compensation), tenue par la base. */
  paid_on?: string | null;
  subtotal: number;
  tax_amount: number;
  total: number;
  amount_paid: number;
  status: string;
  approval_status: string;
  created_by: string;
  created_at: string;
  po_id?: string | null;
  /** V610 : personnes qui ont modifié la pièce ; V612 : dérogation au rapprochement à trois voies. */
  edited_by?: string[] | null;
  match_waived_by?: string | null;
  match_waived_at?: string | null;
  match_waiver_reason?: string | null;
  /** V625, V626 : condition de paiement et escompte figés sur la facture. */
  payment_term_id?: string | null;
  discount_pct?: number | null;
  discount_until?: string | null;
  /** V513 : lot de saisie (vide sur les factures antérieures et les dettes reprises). */
  entry_batch_id?: string | null;
  /** V476 : dépassement de budget signalé à la soumission (facture sans commande) et dérogation accordée. */
  budget_warning?: string | null;
  budget_override_reason?: string | null;
  budget_override_at?: string | null;
  supplier?: { id: string; name: string; payment_terms: number | null };
}

// tenant_id is now fetched dynamically via fetchTenantId()

// ─── Suppliers ───
export function useSuppliers() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["suppliers", tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: !!tenantId, retry: false, retryOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Supplier[]>(`${AP}/suppliers`);
      return allPages<Supplier>((from, to) => supabase
        .from("suppliers")
        .select("*")
        .eq("tenant_id", tenantId!)
        .order("name").order("id")
        .range(from, to).retry(false));
    },
  });
}

/** Fournisseurs à choisir dans un autre module : nom et statut seulement. */
export function useSupplierChoices() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["suppliers", tenantId, "choices"],
    enabled: !!tenantId, retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Pick<Supplier, "id" | "name" | "status">[]>(`${AP}/suppliers/choices`);
      return allPages<Pick<Supplier, "id" | "name" | "status">>((from, to) => supabase
        .from("suppliers").select("id, name, status").eq("tenant_id", tenantId!)
        .order("name").order("id").range(from, to).retry(false));
    },
  });
}

export function useCreateSupplier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (s: Omit<Supplier, "id" | "tenant_id" | "created_at">) => {
      if (isApiEnabled()) return apiPost<Supplier>(`${AP}/suppliers`, s);
      const tenant_id = await fetchTenantId();
      const { data, error } = await (supabase as any).from("suppliers").insert({
        ...s,
        tenant_id,
      }).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      withCatalog("payables", () => toast.success(tr("payables:messages.supplier_created")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

export function useUpdateSupplier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Supplier> & { id: string }) => {
      if (isApiEnabled()) { await apiPatch(`${AP}/suppliers/${id}`, updates); return; }
      const { data, error } = await (supabase as any).from("suppliers").update(updates).eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("payables", () => tr("payables:messages.supplier_change_refused"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      withCatalog("payables", () => toast.success(tr("payables:messages.supplier_updated")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/** Double contrôle des coordonnées bancaires (V56) : validées par une autre personne que leur auteur. */
export function useVerifySupplierBank() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiPost(`${AP}/suppliers/${id}/verify-bank`, {}); return; }
      const { error } = await (supabase as any).rpc("verify_supplier_bank_details", { _supplier_id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      qc.invalidateQueries({ queryKey: ["supplier-change-log"] });
      withCatalog("payables", () => toast.success(tr("payables:messages.bank_validated")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/** Compte bancaire complet (V616, droit suppliers.view_bank) : lu à la demande, jamais gardé en cache. */
export function useRevealSupplierAccount() {
  return useMutation({
    gcTime: 0,
    mutationFn: async (id: string): Promise<string | null> => {
      if (isApiEnabled()) return apiGet<string | null>(`${AP}/suppliers/${id}/bank-account`);
      const { data, error } = await (supabase as any).rpc("reveal_supplier_account", { _supplier_id: id });
      if (error) throw error;
      return data;
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/** Journal des changements sensibles d'une fiche (lisible par l'administrateur et le comptable). */
export function useSupplierChangeLog(supplierId?: string) {
  return useQuery({
    queryKey: ["supplier-change-log", supplierId],
    enabled: !!supplierId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<{ id: number; field: string; old_value: string | null; new_value: string | null; changed_at: string }[]>(`${AP}/suppliers/${supplierId}/change-log`);
      const { data, error } = await (supabase as any).from("supplier_change_log").select("*")
        .eq("supplier_id", supplierId).order("id", { ascending: false }).limit(50);
      if (error) throw error;
      return (data ?? []) as { id: number; field: string; old_value: string | null; new_value: string | null; changed_at: string }[];
    },
  });
}

export function useDeleteSupplier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`${AP}/suppliers/${id}`); return; }
      const { data, error } = await (supabase as any).from("suppliers").delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("payables", () => tr("payables:messages.supplier_delete_refused"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      withCatalog("payables", () => toast.success(tr("payables:messages.supplier_deleted")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

// ─── AP Invoices ───
export function useAPInvoices() {
  return useQuery({
    queryKey: ["ap-invoices"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<APInvoice[]>(`${AP}/invoices`);
      // Toutes les pages (GAP-013) : PostgREST plafonne une réponse, et la planification, les relevés et les
      // contrôles additionnent cette liste. Ordre total (date puis id) pour que les pages ne se chevauchent pas.
      const PAGE = 1000;
      const rows: APInvoice[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from("ap_invoices")
          .select("*, control_total_text:control_total::text, subtotal_text:subtotal::text, supplier:suppliers(id, name, payment_terms, legal_name, address, city, country, tax_id, rccm)")
          .order("created_at", { ascending: false }).order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...((data || []) as unknown as APInvoice[]));
        if (!data || data.length < PAGE) break;
      }
      return rows;
    },
  });
}

export function useCreateAPInvoice() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (inv: {
      invoice_number: string;
      supplier_id: string;
      invoice_date: string;
      due_date: string;
      subtotal: number;
      tax_amount: number;
      total: number;
      po_id?: string | null;
    }) => {
      if (isApiEnabled()) return apiPost<APInvoice>(`${AP}/invoices`, inv);
      const tenant_id = await fetchTenantId();
      const { data, error } = await supabase.from("ap_invoices").insert({
        ...inv,
        tenant_id,
        created_by: user!.id,
        status: "draft",
        approval_status: "draft",
        amount_paid: 0,
      }).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ap-invoices"] });
      withCatalog("payables", () => toast.success(tr("payables:messages.ap_invoice_created")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

export function useUpdateAPInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; status?: string; approval_status?: string; amount_paid?: number }) => {
      if (isApiEnabled()) { await apiPatch(`${AP}/invoices/${id}`, updates); return; }
      const { error } = await supabase.from("ap_invoices").update(updates).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ap-invoices"] }),
    onError: (err: any) => toast.error(err.message),
  });
}

// ─── AP Payments ───
export function useRecordAPPayment() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (payment: {
      ap_invoice_id: string;
      amount: number;
      payment_date: string;
      payment_method: string;
      reference: string;
    }) => {
      // DB triggers handle JE posting + invoice recompute. Approval guard enforced server-side.
      if (isApiEnabled()) { await apiPost(`${AP}/payments`, payment); return; }
      const tenant_id = await fetchTenantId();
      const { error: payError } = await supabase.from("payments").insert({
        ...payment,
        tenant_id,
        payment_type: "ap_payment",
        created_by: user!.id,
      });
      if (payError) throw payError;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ap-invoices"] });
      withCatalog("payables", () => toast.success(tr("payables:messages.payment_saved")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

export interface APPaymentRow {
  id: string; payment_date: string; amount: number; cash_amount: number | null; withholding_amount: number | null; currency: string | null; fx_amount: number | null;
  payment_method: string; reference: string | null; reversal_of: string | null; reversal_reason: string | null; ap_invoice_id: string | null;
  invoice: { invoice_number: string; invoice_date?: string; supplier: { name: string; legal_name?: string | null } | null } | null;
}
/** Tous les règlements fournisseurs, annulations comprises : liste, tableau de bord. */
export function useAPPayments() {
  return useQuery({
    queryKey: ["ap-payments", "all"],
    queryFn: async (): Promise<APPaymentRow[]> => {
      if (isApiEnabled()) return apiGet<APPaymentRow[]>(`${AP}/payments`);
      const rows: APPaymentRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await (supabase as any).from("payments")
          .select("id, payment_date, amount, cash_amount, withholding_amount, currency, fx_amount, payment_method, reference, reversal_of, reversal_reason, ap_invoice_id, invoice:ap_invoices(invoice_number, invoice_date, supplier:suppliers(name, legal_name))")
          .eq("payment_type", "ap_payment").order("payment_date", { ascending: false }).order("created_at", { ascending: false }).order("id").range(from, from + 999);
        if (error) throw error;
        rows.push(...((data ?? []) as APPaymentRow[]));
        if (!data || data.length < 1000) return rows;
      }
    },
  });
}

// ============================================================
//  AP CONFIG & CONTROL HOOKS — DB-driven
// ============================================================

const sb = supabase as any;

async function ensureAPSeed() {
  const tenant_id = await fetchTenantId();
  await sb.rpc("seed_ap_defaults", { _tenant_id: tenant_id });
  return tenant_id;
}

// General settings
export function useAPGeneralSettings() {
  return useQuery({
    queryKey: ["ap-general-settings"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any>(`${AP}/settings/general`);
      const tenant_id = await ensureAPSeed();
      const { data, error } = await sb.from("ap_general_settings").select("*").eq("tenant_id", tenant_id).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}
export function useUpdateAPGeneralSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (updates: any) => {
      if (isApiEnabled()) { await apiPut(`${AP}/settings/general`, updates); return; }
      const tenant_id = await fetchTenantId();
      const { data, error } = await sb.from("ap_general_settings").update({ ...updates, updated_at: new Date().toISOString() }).eq("tenant_id", tenant_id).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("payables", () => tr("payables:messages.settings_refused"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ap-general-settings"] }); qc.invalidateQueries({ queryKey: ["ap-payment-methods"] }); withCatalog("payables", () => toast.success(tr("payables:messages.settings_updated"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

// Payment methods
export function useAPPaymentMethods(enabled = true) {
  return useQuery({
    queryKey: ["ap-payment-methods"],
    enabled,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${AP}/settings/payment-methods`);
      await ensureAPSeed();
      const { data, error } = await sb.from("ap_payment_methods").select("*").order("code");
      if (error) throw error;
      return data || [];
    },
  });
}
export function useUpsertAPPaymentMethod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (m: any) => {
      if (isApiEnabled()) { await apiPut(`${AP}/settings/payment-methods`, m); return; }
      const tenant_id = await fetchTenantId();
      const { error } = await sb.from("ap_payment_methods").upsert({ ...m, tenant_id }, { onConflict: "tenant_id,code" });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ap-payment-methods"] }); withCatalog("payables", () => toast.success(tr("payables:messages.method_saved"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

// Withholding
export function useAPWithholdingRates() {
  return useQuery({
    queryKey: ["ap-withholding-rates"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${AP}/settings/withholding-rates`);
      await ensureAPSeed();
      const { data, error } = await sb.from("ap_withholding_rates").select("*").order("category");
      if (error) throw error;
      return data || [];
    },
  });
}
export function useUpsertAPWithholdingRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (r: any): Promise<any> => {
      if (isApiEnabled()) return r.id ? apiPatch(`${AP}/settings/withholding-rates/${r.id}`, r) : apiPost(`${AP}/settings/withholding-rates`, r);
      const tenant_id = await fetchTenantId();
      const { data, error } = r.id
        ? await sb.from("ap_withholding_rates").update(r).eq("id", r.id).select("*")
        : await sb.from("ap_withholding_rates").insert({ ...r, tenant_id }).select("*");
      if (error) throw error;
      if (!data?.length) throw await catalogError("payables", () => tr("payables:messages.withholding_refused"));
      return data[0];
    },
    // La ligne enregistrée entre aussitôt dans la liste : un rechargement lancé en même temps peut encore la manquer.
    onSuccess: (row: any) => {
      const saved = Array.isArray(row) ? row[0] : row;
      if (saved?.id) qc.setQueryData<any[]>(["ap-withholding-rates"], (old = []) =>
        [...old.filter((x) => x.id !== saved.id), saved].sort((x, y) => String(x.category).localeCompare(String(y.category))));
      qc.invalidateQueries({ queryKey: ["ap-withholding-rates"] });
      withCatalog("payables", () => toast.success(tr("payables:messages.rate_saved")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

// Approval thresholds
export function useAPApprovalThresholds() {
  return useQuery({
    queryKey: ["ap-approval-thresholds"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${AP}/settings/approval-thresholds`);
      await ensureAPSeed();
      const { data, error } = await sb.from("ap_approval_thresholds").select("*").order("sla_hours");
      if (error) throw error;
      return data || [];
    },
  });
}

/** A9 : lignes de toutes les factures fournisseurs (compte de charge, hors taxes), toutes les pages. */
export function useAPInvoiceLinesForAnalysis() {
  return useQuery({
    queryKey: ["ap-invoice-lines-analysis"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<{ invoice_id: string; net_amount: number; expense_account_id: string | null }[]>(`${AP}/invoice-lines`);
      const PAGE = 1000;
      const rows: { invoice_id: string; net_amount: number; expense_account_id: string | null }[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await sb
          .from("ap_invoice_lines")
          .select("invoice_id, net_amount, expense_account_id")
          .order("invoice_id", { ascending: true }).order("line_no", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < PAGE) break;
      }
      return rows;
    },
  });
}

export function useAPAuditTrail(limit = 100) {
  return useQuery({
    queryKey: ["ap-audit-trail", limit],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${AP}/audit-trail?limit=${limit}`);
      const { data, error } = await sb
        .from("gl_audit_logs")
        .select("*")
        // GAP-015 : les lots s'appellent GLB-AP-<date> (factures, règlements), GLB-AP_C / GLB-AP_A (avoirs, avances).
        .ilike("batch_id", "GLB-AP%")
        .order("seq", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },
  });
}

// Balance âgée fournisseurs à date (V240) : factures approuvées et avoirs non imputés, solde compté avec les
// seuls règlements datés jusqu'au jour demandé. Les tranches sont choisies par l'écran (`agingBuckets`).
export interface APAgingRow {
  kind: "invoice" | "credit_note";
  document_id: string;
  document_number: string;
  supplier_id: string;
  supplier_name: string | null;
  document_date: string;
  due_date: string;
  total: number;
  settled: number;
  outstanding: number;
  days_overdue: number;
  currency: string | null;
  fx_total: number | null;
}
export function useAPAging(asOf: string) {
  return useQuery({
    queryKey: ["ap-aging", asOf],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<APAgingRow[]>(`${AP}/aging?asOf=${encodeURIComponent(asOf)}`);
      // Réponse plafonnée par PostgREST (1 000 lignes sur Supabase) : on lit toutes les pages, sinon le total
      // de la balance âgée est faux dès qu'une reprise dépasse ce nombre de pièces.
      const out: APAgingRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.rpc("ap_aging_at", { _as_of: asOf })
          .order("kind").order("document_id").order("due_date").range(from, from + 999);
        if (error) throw error;
        out.push(...((data || []) as APAgingRow[]));
        if (!data || data.length < 1000) return out;
      }
    },
    retry: false,
  });
}

/** Solde créditeur des comptes du rôle « Compte fournisseurs » à la même date (V240). */
export function useAPPayableLedger(asOf: string) {
  return useQuery({
    queryKey: ["ap-payable-ledger", asOf],
    queryFn: async () => {
      if (isApiEnabled()) return Number((await apiGet<{ ledger: number }>(`${AP}/aging/ledger?asOf=${encodeURIComponent(asOf)}`))?.ledger ?? 0);
      const { data, error } = await sb.rpc("ap_payable_ledger_at", { _as_of: asOf });
      if (error) throw error;
      return Number(data ?? 0);
    },
    retry: false,
  });
}

export type APLedger = { payable: number; payable_pending: number };
/** Comptes fournisseurs à une date, part en attente de transfert à part (V510) ; null quand le grand livre n'est pas actif. */
export function useAPLedgerAt(asOf: string) {
  return useQuery({
    queryKey: ["ap-payable-ledger", "detail", asOf],
    queryFn: async (): Promise<APLedger | null> => {
      let row: any;
      if (isApiEnabled()) row = await apiGet<any>(`${AP}/aging/ledger?asOf=${encodeURIComponent(asOf)}`);
      else {
        const { data, error } = await sb.rpc("ap_ledger_at", { _as_of: asOf });
        if (error) throw error;
        row = data?.[0];
      }
      return row?.payable == null ? null : { payable: Number(row.payable), payable_pending: Number(row.payable_pending) };
    },
    retry: false,
  });
}

/** Date comptable d'une facture, ou celle qu'elle prendrait si elle était approuvée maintenant (V510). */
export function useAPInvoicePostingDate(invoiceId: string | null) {
  return useQuery({
    queryKey: ["ap-invoices", "posting-date", invoiceId],
    enabled: !!invoiceId,
    queryFn: async (): Promise<string | null> => {
      if (isApiEnabled()) return (await apiGet<{ posting_date: string | null }>(`${AP}/invoices/${invoiceId}/posting-date`))?.posting_date ?? null;
      const { data, error } = await sb.rpc("ap_invoice_expected_posting_date", { _id: invoiceId });
      if (error) throw error;
      return data ?? null;
    },
    retry: false,
  });
}

// ── Cycle de vie des factures fournisseurs (V41) ─────────────────────────
// Brouillon → soumise (contrôles des paramètres : bon de commande, réception, rapprochement à 3
// voies ; niveaux selon les seuils) → approuvée par des tiers habilités (ap.approve_l<n>) →
// comptabilisée ; ou rejetée (motif), de nouveau modifiable. La base refuse toute approbation
// directe : ces fonctions sont le seul chemin.

function invalidateAP(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["ap-invoices"] });
  qc.invalidateQueries({ queryKey: ["ap-invoice-approvals"] });
  qc.invalidateQueries({ queryKey: ["journal-entries"] });
  qc.invalidateQueries({ queryKey: ["gl-batches"] });
}

export type APInvoiceApproval = {
  id: string; invoice_id: string; level_order: number; level_label: string; approver_label: string | null;
  amount: number; status: "pending" | "approved" | "rejected" | "skipped"; decided_by: string | null; on_behalf_of?: string | null; decided_at?: string | null; comment: string | null;
};

export function useAPInvoiceApprovals() {
  return useQuery({
    queryKey: ["ap-invoice-approvals"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<APInvoiceApproval[]>(`${AP}/invoice-approvals`);
      const { data, error } = await (supabase as any).from("ap_invoice_approvals").select("*").order("level_order");
      if (error) throw error;
      return (data ?? []) as APInvoiceApproval[];
    },
  });
}

export function useSubmitAPInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) return apiPost<number>(`${AP}/invoices/${id}/submit`, {});
      const { data, error } = await (supabase as any).rpc("ap_invoice_submit", { _id: id });
      if (error) throw error;
      return data as number;
    },
    onSuccess: (levels) => { invalidateAP(qc); withCatalog("payables", () => toast.success(tr("payables:messages.invoice_submitted", { count: Number(levels) }))); },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Rappel en brouillon d'une facture soumise, par son auteur (V615). */
export function useRecallAPInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiPost(`${AP}/invoices/${id}/recall`, {}); return; }
      const { error } = await (supabase as any).rpc("ap_invoice_recall", { _id: id });
      if (error) throw error;
    },
    onSuccess: () => { invalidateAP(qc); withCatalog("payables", () => toast.success(tr("payables:messages.invoice_recalled"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Écart de rapprochement accepté sur une facture, avant sa soumission, par une autre personne (V612). */
export function useWaiveAPMatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await moduleRpc("ap", "ap_invoice_waive_match", { _id: id, _reason: reason });
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateAP(qc); qc.invalidateQueries({ queryKey: ["match-decisions"] });
      withCatalog("payables", () => toast.success(tr("payables:messages.variance_accepted")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useDecideAPInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ approvalId, approve, comment }: { approvalId: string; approve: boolean; comment?: string }) => {
      if (isApiEnabled()) { await apiPost(`${AP}/invoice-approvals/${approvalId}/decision`, { approve, comment: comment ?? null }); return approve; }
      const { error } = await (supabase as any).rpc("ap_invoice_decide", {
        _approval_id: approvalId, _approve: approve, _comment: comment ?? null,
      });
      if (error) throw error;
      return approve;
    },
    onSuccess: (approve) => { invalidateAP(qc); withCatalog("payables", () => toast.success(approve ? tr("payables:messages.level_approved") : tr("payables:messages.invoice_rejected"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Suppression d'une facture en brouillon ou rejetée (la base refuse au-delà). */
export function useDeleteAPInvoiceDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`${AP}/invoices/${id}`); return; }
      const { data, error } = await (supabase as any).from("ap_invoices").delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw await catalogError("payables", () => tr("payables:messages.invoice_not_deletable"));
    },
    onSuccess: () => { invalidateAP(qc); withCatalog("payables", () => toast.success(tr("payables:messages.invoice_deleted"))); },
    onError: (e: any) => toast.error(e.message),
  });
}
