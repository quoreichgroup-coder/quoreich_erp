import { readAll } from "@/lib/all-pages";
import { priceSnapshot, type PriceSnapshot } from "@/lib/document-item-price";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { toast } from "sonner";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import { ApiHttpError, apiDelete, apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";
import type { ApiSchemas } from "@/api";
import { toARInvoice } from "@/lib/ar-api-mapping";
import type { ARAgingDocument, ARLedger } from "@/lib/ar-aging";
import { tr } from "@/i18n";
import { withCatalog, catalogError, loadCatalog } from "@/lib/catalog-message";

// ============================================================
//  AR CONFIG HOOKS — DB-driven (no mocks)
// ============================================================

const sb = supabase as any;

// ─── Payment Terms ───
export interface ARPaymentTerm {
  id: string;
  tenant_id: string;
  code: string;
  label: string;
  days: number;
  discount_percent: number;
  is_active: boolean;
}

/** Supabase ne signale pas une écriture filtrée par les droits : zéro ligne touchée est un refus, pas un succès. */
async function assertTouched(rows: unknown[] | null) {
  if (!rows?.length) throw await catalogError("receivables", () => tr("receivables:messages.write_refused"));
}

export function useARPaymentTerms() {
  return useQuery({
    queryKey: ["ar-payment-terms"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/ar/settings/payment-terms"), error: null } : await sb.from("ar_payment_terms").select("*").order("days");
      if (error) throw error;
      return (data || []) as ARPaymentTerm[];
    },
  });
}

export function useUpsertARPaymentTerm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (term: Partial<ARPaymentTerm> & { code: string; label: string; days: number }) => {
      if (isApiEnabled()) { await apiPut("/api/v1/ar/settings/payment-terms", term); return; }
      const tenant_id = await fetchTenantId();
      const { error } = await sb.from("ar_payment_terms").upsert({ ...term, tenant_id }, { onConflict: "tenant_id,code" });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ar-payment-terms"] }); withCatalog("receivables", () => toast.success(tr("receivables:messages.term_saved"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Suppression d'un paramètre AR (V48 : administrateur ou comptable ; zéro ligne touchée = refus). */
function useDeleteARSetting(table: string, key: string, label: () => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) {
        const kind = table === "ar_payment_terms" ? "payment-terms" : table === "ar_dunning_rules" ? "dunning-rules" : "notification-rules";
        try { await apiDelete(`/api/v1/ar/settings/${kind}/${id}`); } catch (e) { if (e instanceof ApiHttpError && e.code === "23503") throw await catalogError("receivables", () => tr("receivables:messages.setting_in_use", { label: label() })); throw e; }
        return;
      }
      const { data, error } = await sb.from(table).delete().eq("id", id).select("id");
      if (error) {
        if (error.code === "23503") throw await catalogError("receivables", () => tr("receivables:messages.setting_in_use", { label: label() }));
        throw error;
      }
      if (!data || data.length === 0) throw await catalogError("receivables", () => tr("receivables:messages.settings_right"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: [key] }); withCatalog("receivables", () => toast.success(tr("receivables:messages.setting_deleted", { label: label() }))); },
    onError: (e: any) => toast.error(e.message),
  });
}
export const useDeleteARPaymentTerm = () => useDeleteARSetting("ar_payment_terms", "ar-payment-terms", () => tr("receivables:messages.payment_term"));
export const useDeleteARDunningRule = () => useDeleteARSetting("ar_dunning_rules", "ar-dunning-rules", () => tr("receivables:messages.dunning_level"));
export const useDeleteARNotificationRule = () => useDeleteARSetting("ar_notification_rules", "ar-notification-rules", () => tr("receivables:messages.notification_rule"));

// ─── Numbering Series ───
export interface ARNumberingSeries {
  id: string;
  tenant_id: string;
  doc_type: string;
  prefix: string;
  format: string;
  next_number: number;
  reset_frequency: string;
}

export function useARNumberingSeries() {
  return useQuery({
    queryKey: ["ar-numbering-series"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/ar/numbering"), error: null } : await sb.from("ar_numbering_series").select("*").order("doc_type");
      if (error) throw error;
      return (data || []) as ARNumberingSeries[];
    },
  });
}

export function useUpdateARNumberingSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<ARNumberingSeries> & { id: string }) => {
      if (isApiEnabled()) { await apiPatch(`/api/v1/ar/numbering/${id}`, updates); return; }
      const { data: touched, error } = await sb.from("ar_numbering_series").update(updates).eq("id", id).select("id");
      if (error) throw error;
      await assertTouched(touched);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ar-numbering-series"] }); withCatalog("receivables", () => toast.success(tr("receivables:messages.series_updated"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

// ─── Dunning Rules ───
export interface ARDunningRule {
  id: string;
  tenant_id: string;
  level: number;
  days_overdue: number;
  action: string;
  fee_amount: number;
  template: string | null;
  is_active: boolean;
}

export function useARDunningRules() {
  return useQuery({
    queryKey: ["ar-dunning-rules"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/ar/settings/dunning-rules"), error: null } : await sb.from("ar_dunning_rules").select("*").order("level");
      if (error) throw error;
      return (data || []) as ARDunningRule[];
    },
  });
}

export function useUpsertARDunningRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rule: Partial<ARDunningRule> & { level: number; days_overdue: number; action: string }) => {
      if (isApiEnabled()) { await apiPut("/api/v1/ar/settings/dunning-rules", rule); return; }
      const tenant_id = await fetchTenantId();
      const { error } = await sb.from("ar_dunning_rules").upsert({ ...rule, tenant_id }, { onConflict: "tenant_id,level" });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ar-dunning-rules"] }); withCatalog("receivables", () => toast.success(tr("receivables:messages.dunning_saved"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

// ─── Notification Rules ───
export interface ARNotificationRule {
  id: string;
  tenant_id: string;
  trigger_condition: string;
  channel: string;
  recipients: string;
  is_active: boolean;
  last_triggered_at: string | null;
  trigger_count: number;
}

export function useARNotificationRules() {
  return useQuery({
    queryKey: ["ar-notification-rules"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/ar/settings/notification-rules"), error: null } : await sb.from("ar_notification_rules").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return (data || []) as ARNotificationRule[];
    },
  });
}

export function useUpsertARNotificationRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rule: Partial<ARNotificationRule> & { trigger_condition: string; channel: string; recipients: string }) => {
      if (isApiEnabled()) { await apiPut("/api/v1/ar/settings/notification-rules", rule); return; }
      const tenant_id = await fetchTenantId();
      const { error } = await sb.from("ar_notification_rules").upsert({ ...rule, tenant_id });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ar-notification-rules"] }); withCatalog("receivables", () => toast.success(tr("receivables:messages.rule_saved"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useToggleARNotificationRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      if (isApiEnabled()) { await apiPut("/api/v1/ar/settings/notification-rules", { id, is_active }); return; }
      const { data: touched, error } = await sb.from("ar_notification_rules").update({ is_active }).eq("id", id).select("id");
      if (error) throw error;
      await assertTouched(touched);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ar-notification-rules"] }),
    onError: (e: any) => toast.error(e.message),
  });
}

// ─── Notification Log ───
export interface ARNotificationLogEntry {
  id: string;
  tenant_id: string;
  rule_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  channel: string;
  detail: string | null;
  status: string;
  sent_at: string;
}

export function useARNotificationLog(limit = 50) {
  return useQuery({
    queryKey: ["ar-notification-log", limit],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/ar/notification-log?limit=${limit}`), error: null } : await sb.from("ar_notification_log").select("*").order("sent_at", { ascending: false }).limit(limit);
      if (error) throw error;
      return (data || []) as ARNotificationLogEntry[];
    },
  });
}

// ─── Period Locks ───
export interface PeriodLock {
  id: string;
  tenant_id: string;
  period: string;
  module: string;
  status: string;
  closed_by: string | null;
  closed_at: string | null;
}

export function usePeriodLocks(module?: string) {
  return useQuery({
    queryKey: ["period-locks", module],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<PeriodLock[]>(`/api/v1/period-locks${module ? `?module=${module}` : ""}`);
      let q = sb.from("period_locks").select("*").order("period", { ascending: false });
      if (module) q = q.eq("module", module);
      const { data, error } = await q;
      if (error) throw error;
      return (data || []) as PeriodLock[];
    },
  });
}

/**
 * Clôture d'une période pour un module, par le calendrier fiscal central (V33) : la base vérifie
 * le droit, l'exercice et l'ordre de clôture. La réouverture, qui exige un motif, se fait dans
 * Paramètres → Exercices et périodes. (Avant V33 l'écran écrivait directement dans period_locks,
 * ce que n'importe quel membre de la société pouvait faire.)
 */
export function useTogglePeriodLock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ period, module, close, reason }: { period: string; module: string; close: boolean; reason?: string }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/fiscal-calendar/period-status", { period, module, status: close ? "closed" : "open", reason: reason ?? null }); return; }
      const { error } = await sb.rpc("set_period_status", {
        _period: period, _module: module, _status: close ? "closed" : "open", _reason: reason ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["period-locks"] });
      qc.invalidateQueries({ queryKey: ["fiscal-calendar"] });
      withCatalog("receivables", () => toast.success(tr("receivables:messages.period_updated")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

// ─── AR General Settings ───
export interface ARGeneralSettings {
  /** Seuils de retard du score de risque, en jours (V426). */
  risk_medium_days?: number;
  risk_high_days?: number;
  tenant_id: string;
  default_payment_term_code: string;
  default_currency: string;
  default_credit_limit: number;
  auto_numbering: boolean;
  late_payment_interest_pct: number;
  grace_period_days: number;
  auto_lettering?: boolean;
  close_control?: string;
  /** V543 : reprise des créances à la date des soldes du grand livre. */
  opening_date_from_gl?: boolean;
  /** V158 : mentions imprimées sur les factures et avoirs (texte libre de la société, rien d'imposé). */
  print_invoice_terms?: string | null;
  print_credit_note_terms?: string | null;
}

export function useARGeneralSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["ar-general-settings", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/ar/general-settings"), error: null } : await sb.from("ar_general_settings").select("*").maybeSingle();
      if (error) throw error;
      return data as ARGeneralSettings | null;
    },
  });
}

export function useUpdateARGeneralSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (updates: Partial<ARGeneralSettings>) => {
      if (isApiEnabled()) { await apiPut("/api/v1/ar/general-settings", updates); return; }
      const tenant_id = await fetchTenantId();
      const { error } = await sb.from("ar_general_settings").upsert({ tenant_id, ...updates });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ar-general-settings"] }); withCatalog("receivables", () => toast.success(tr("receivables:messages.settings_saved"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

// ─── Credit Exposure ───
export interface ARCreditExposureRow {
  tenant_id: string;
  customer_id: string;
  customer_name: string;
  credit_limit: number;
  outstanding: number;
  overdue: number;
  dso: number;
  risk_score: number;
}

/** Piste d'audit des lots clients : GLB-AR (factures, encaissements), GLB-AR_C (avoirs), GLB-AR_A (acomptes), GLB-AR_R (remboursements). */
export function useARAuditTrail(limit = 100) {
  return useQuery({
    queryKey: ["ar-audit-trail", limit],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`/api/v1/ar/audit-trail?limit=${limit}`);
      const { data, error } = await (supabase as any)
        .from("gl_audit_logs")
        .select("id, seq, batch_id, action, user_name, details, snapshot, created_at")
        .ilike("batch_id", "GLB-AR%")
        .order("seq", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },
  });
}

export function useARCreditExposure() {
  return useQuery({
    queryKey: ["ar-credit-exposure"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/ar/credit-exposure"), error: null } : await readAll(sb.from("ar_credit_exposure_view").select("*").order("outstanding", { ascending: false }), "customer_id");
      if (error) throw error;
      return (data || []) as ARCreditExposureRow[];
    },
  });
}

// ─── Report Templates ───
export interface ReportTemplate {
  id: string;
  tenant_id: string;
  module: string;
  name: string;
  data_source: string;
  columns: string[];
  filters: Record<string, any>;
  group_by: string | null;
  status: string;
  permission: string | null;
  created_by: string | null;
  created_at: string;
}

export function useReportTemplates(module: string) {
  return useQuery({
    queryKey: ["report-templates", module],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/report-templates?module=${module}`), error: null } : await sb.from("report_templates").select("*").eq("module", module).order("created_at", { ascending: false });
      if (error) throw error;
      return (data || []) as ReportTemplate[];
    },
  });
}

export function useSaveReportTemplate() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (tpl: Partial<ReportTemplate> & { module: string; name: string; data_source: string }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/report-templates", tpl); return; }
      const tenant_id = await fetchTenantId();
      const { error } = await sb.from("report_templates").insert({ ...tpl, tenant_id, created_by: user?.id });
      if (error) throw error;
    },
    onSuccess: (_, vars) => { qc.invalidateQueries({ queryKey: ["report-templates", vars.module] }); withCatalog("receivables", () => toast.success(tr("receivables:messages.template_saved"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useDeleteReportTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`/api/v1/report-templates/${id}`); return; }
      const { data: touched, error } = await sb.from("report_templates").delete().eq("id", id).select("id");
      if (error) throw error;
      await assertTouched(touched);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["report-templates"] }); withCatalog("receivables", () => toast.success(tr("receivables:messages.template_deleted"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

// ─── Types ───
export interface ARInvoice {
  id: string;
  tenant_id: string;
  invoice_number: string;
  customer_id: string;
  invoice_date: string;
  due_date: string;
  subtotal: number;
  tax_amount: number;
  total: number;
  amount_paid: number;
  status: string;
  created_by: string;
  created_at: string;
  customer?: { id: string; name: string; credit_limit: number; payment_terms: number };
  /** Lot de saisie (V492) ; vide pour une facture émise avant les lots. */
  entry_batch_id?: string | null;
}

export interface Customer {
  id: string;
  tenant_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  tax_id: string | null;
  credit_limit: number;
  payment_terms: number;
  status: string;
  created_at: string;
  /** V105 : jeu de comptes (vide = comptes par défaut). */
  account_set_id?: string | null;
  /** V126 : devise par défaut des devis, commandes et factures (vide = devise de la société). */
  currency?: string | null;
}

export interface Payment {
  id: string;
  tenant_id: string;
  payment_type: string;
  ar_invoice_id: string | null;
  amount: number;
  payment_date: string;
  payment_method: string;
  reference: string | null;
  created_by: string;
  created_at: string;
  /** V42 : une annulation est une ligne négative liée au règlement d'origine. */
  reversal_of?: string | null;
  reversal_reason?: string | null;
  /** V124 : montant encaissé au cours du paiement ; `amount` est la part de facture réglée au cours de la facture. */
  cash_amount?: number | null;
  currency?: string | null;
}

// tenant_id is now fetched dynamically via fetchTenantId()

/** Toutes les pages : Supabase plafonne une réponse à 1 000 lignes, un total calculé sur la première serait faux. */
async function allPages<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// ─── AR Invoices ───
export function useARInvoices() {
  return useQuery({
    // L'origine des données fait partie de la clé : basculer VITE_QERP_API_URL ne doit pas
    // servir au front le cache de l'autre source.
    queryKey: ["ar-invoices", isApiEnabled() ? "api" : "supabase"],
    queryFn: async () => {
      if (isApiEnabled()) {
        const [invoices, customers] = await Promise.all([
          apiGet<ApiSchemas["ArInvoiceView"][]>("/api/v1/ar/invoices"),
          apiGet<ApiSchemas["CustomerView"][]>("/api/v1/customers"),
        ]);
        const byId = new Map(customers.map((c) => [c.id, c]));
        return invoices.map((i) => toARInvoice(i, byId)) as ARInvoice[];
      }
      return await allPages<any>((from, to) => supabase
        .from("ar_invoices")
        .select("*, customer:customers(id, name, credit_limit, payment_terms, address, tax_id, phone, email)")
        .order("created_at", { ascending: false }).order("id").range(from, to)) as ARInvoice[];
    },
  });
}

export function useCreateARInvoice() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (inv: {
      invoice_number: string;
      customer_id: string;
      invoice_date: string;
      due_date: string;
      subtotal: number | string;
      tax_amount: number | string;
      total: number | string;
      /** Section choisie par axe ({ axisId: valueId }) ; l'emporte sur le défaut du client. */
      analytics?: Record<string, string>;
      /** Lignes (V21) : la base calcule HT et TVA ; l'en-tête devient leur somme. */
      lines?: (PriceSnapshot & { description: string; quantity: number | string; unit_price: number | string; discount_pct: number | string; tax_code_id?: string })[];
      /** Devise (V125) : prix saisis dans cette devise ; vide = devise de la société. Cours vide = cours du jour. */
      currency?: string | null;
      exchange_rate?: number | null;
      /** Lot de saisie (V492) ; vide = lot du mois de la facture. */
      entry_batch_id?: string | null;
      /** Enregistrer en brouillon : ni numéro légal ni écriture avant la comptabilisation. */
      draft?: boolean;
    }) => {
      const { analytics: chosen = {}, lines = [], currency = null, exchange_rate = null, draft: asDraft = false, ...given } = inv;
      // Numéro facultatif (V22) : en numérotation automatique, la base attribue le définitif à
      // l'émission ; un brouillon sans numéro reçoit un numéro provisoire unique.
      const fields = {
        ...given,
        invoice_number: given.invoice_number.trim() || `BROUILLON-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      };
      const analytics = Object.entries(chosen).filter(([, valueId]) => Boolean(valueId));
      if (isApiEnabled()) {
        // Le total est recalculé côté base (HT + TVA) : on n'envoie que les composantes.
        return apiPost("/api/v1/ar/invoices", {
          invoiceNumber: inv.invoice_number.trim() || null,
          customerId: inv.customer_id,
          invoiceDate: inv.invoice_date,
          dueDate: inv.due_date,
          subtotal: inv.subtotal,
          taxAmount: inv.tax_amount,
          currency: currency || null,
          exchangeRate: currency ? exchange_rate : null,
          entryBatchId: inv.entry_batch_id || null,
          draft: asDraft,
          analytics: analytics.map(([axisId, valueId]) => ({ axisId, valueId })),
          ...(lines.length > 0 ? {
            lines: lines.map((l) => ({
              itemId: l.item_id, priceCurrency: l.price_currency, priceUnit: l.price_unit, priceSource: l.price_source, supplierItemId: l.supplier_item_id,
              description: l.description, quantity: l.quantity, unitPrice: l.unit_price,
              discountPct: l.discount_pct, taxCodeId: l.tax_code_id || null,
            })),
          } : {}),
        });
      }
      const tenant_id = await fetchTenantId();
      const fx = currency ? { currency, exchange_rate } : {};
      if (analytics.length > 0 || lines.length > 0) {
        // Les sections se posent sur une facture en brouillon (V19), lues à l'émission. Sans
        // transaction entre appels PostgREST, un refus à l'émission (section inactive, règle)
        // laisserait un brouillon orphelin : on le retire avant de rendre l'erreur d'origine.
        const { data: draft, error: draftError } = await (supabase as any).from("ar_invoices").insert({
          ...fields, ...fx, tenant_id, created_by: user!.id, status: "draft", amount_paid: 0,
          ...(currency && lines.length === 0 ? { fx_subtotal: given.subtotal, fx_tax_amount: given.tax_amount } : {}),
          // Avec des lignes, l'en-tête part de zéro : la base le recalcule à chaque ligne.
          ...(lines.length > 0 ? { subtotal: 0, tax_amount: 0, total: 0 } : {}),
        }).select().single();
        if (draftError) throw draftError;
        const db = supabase as any;
        const { error: lineError } = lines.length > 0
          ? await db.from("ar_invoice_lines").insert(lines.map((l, i) => ({
              ...priceSnapshot(l), tenant_id, invoice_id: draft.id, line_no: i + 1, description: l.description, quantity: l.quantity,
              unit_price: l.unit_price, discount_pct: l.discount_pct, tax_code_id: l.tax_code_id || null,
              ...(currency ? { fx_unit_price: l.unit_price } : {}),
            })))
          : { error: null };
        const { error: anaError } = lineError
          ? { error: lineError }
          : analytics.length > 0
            ? await db.from("ar_invoice_analytics").insert(
                analytics.map(([axis_id, value_id]) => ({ tenant_id, invoice_id: draft.id, axis_id, value_id })))
            : { error: null };
        const { data: sent, error: sentError } = anaError
          ? { data: null, error: anaError }
          : asDraft ? { data: draft, error: null }
          : await supabase.from("ar_invoices").update({ status: "sent" }).eq("id", draft.id).select().single();
        if (anaError || sentError) {
          await supabase.from("ar_invoices").delete().eq("id", draft.id);
          throw anaError ?? sentError;
        }
        return sent;
      }
      // status='sent' triggers the JE auto-post (DR 4110 / CR 4000 + 4310)
      const { data, error } = await (supabase as any).from("ar_invoices").insert({
        ...fields,
        ...fx,
        ...(currency ? { fx_subtotal: given.subtotal, fx_tax_amount: given.tax_amount } : {}),
        tenant_id,
        created_by: user!.id,
        status: asDraft ? "draft" : "sent",
        amount_paid: 0,
      }).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: (_data, inv) => {
      qc.invalidateQueries({ queryKey: ["ar-invoices"] });
      withCatalog("receivables", () => toast.success(inv.draft ? tr("receivables:messages.draft_in_batch") : tr("receivables:messages.invoice_created")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/* V42 : une facture émise est figée en base ; seul un brouillon s'émet, se complète ou se supprime. */
export function useEmitARInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiPost(`/api/v1/ar/drafts/${id}/emit`, {}); return; }
      const { data: touched, error } = await supabase.from("ar_invoices").update({ status: "sent" }).eq("id", id).eq("status", "draft").select("id");
      if (error) throw error;
      await assertTouched(touched);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ar-invoices"] });
      qc.invalidateQueries({ queryKey: ["ar-invoice-lines"] });
      withCatalog("receivables", () => toast.success(tr("receivables:messages.invoice_issued")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

export function useDeleteARDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`/api/v1/ar/drafts/${id}`); return; }
      const { data: touched, error } = await supabase.from("ar_invoices").delete().eq("id", id).eq("status", "draft").select("id");
      if (error) throw error;
      await assertTouched(touched);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ar-invoices"] });
      withCatalog("receivables", () => toast.success(tr("receivables:messages.draft_deleted")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/**
 * Actions groupées sur des brouillons de facture : émettre (numéro légal et écriture, une facture
 * après l'autre : un refus n'arrête pas les suivantes et il est rapporté) ou supprimer.
 */
export function useBulkARDrafts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, action }: { ids: string[]; action: "emit" | "delete" }) => {
      const echecs: string[] = [];
      let ok = 0;
      for (const id of ids) {
        if (isApiEnabled()) {
          try { await (action === "emit" ? apiPost(`/api/v1/ar/drafts/${id}/emit`, {}) : apiDelete(`/api/v1/ar/drafts/${id}`)); ok++; }
          catch (e) { echecs.push(e instanceof Error ? e.message : String(e)); }
          continue;
        }
        const { data, error } = action === "emit"
          ? await supabase.from("ar_invoices").update({ status: "sent" }).eq("id", id).eq("status", "draft").select("invoice_number")
          : await supabase.from("ar_invoices").delete().eq("id", id).eq("status", "draft").select("invoice_number");
        if (error) echecs.push(error.message);
        else if (!data || data.length === 0) { await loadCatalog("receivables"); echecs.push(tr("receivables:messages.draft_missing")); }
        else ok++;
      }
      return { ok, echecs };
    },
    onSuccess: ({ ok, echecs }, v) => {
      qc.invalidateQueries({ queryKey: ["ar-invoices"] });
      withCatalog("receivables", () => {
        if (ok) toast.success(v.action === "emit" ? tr("receivables:messages.bulk_issued", { count: ok }) : tr("receivables:messages.bulk_deleted", { count: ok }));
        if (echecs.length) toast.error(tr("receivables:messages.refusals", { count: echecs.length }), { description: [...new Set(echecs)].join(" · ") });
      });
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/** Code TVA d'une ligne de brouillon : la base recalcule la ligne et le pied (V21). */
export function useSetARDraftLineTax() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lineId, taxCodeId }: { lineId: string; taxCodeId: string | null }) => {
      if (isApiEnabled()) { await apiPatch(`/api/v1/ar/draft-lines/${lineId}/tax`, { tax_code_id: taxCodeId }); return; }
      const { data: touched, error } = await (supabase as any).from("ar_invoice_lines").update({ tax_code_id: taxCodeId }).eq("id", lineId).select("id");
      if (error) throw error;
      await assertTouched(touched);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ar-invoices"] });
      qc.invalidateQueries({ queryKey: ["ar-invoice-lines"] });
    },
    onError: (err: any) => toast.error(err.message),
  });
}

// ─── Payments ───
export function useARPayments(invoiceId?: string) {
  return useQuery({
    queryKey: ["ar-payments", invoiceId],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Payment[]>(`/api/v1/ar/payments${invoiceId ? `?invoiceId=${invoiceId}` : ""}`);
      return await allPages<any>((from, to) => {
        let q = supabase.from("payments").select("*").eq("payment_type", "ar_receipt");
        if (invoiceId) q = q.eq("ar_invoice_id", invoiceId);
        return q.order("created_at", { ascending: false }).order("id").range(from, to);
      }) as Payment[];
    },
    enabled: !!invoiceId || invoiceId === undefined,
  });
}

/** Règlements d'une facture, annulations comprises (API sur site, sinon Supabase). */
export function useARInvoicePayments(invoiceId: string | undefined) {
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["ar-payments", invoiceId, source],
    enabled: !!invoiceId,
    queryFn: async (): Promise<Payment[]> => {
      if (source === "api") {
        const rows = await apiGet<ApiSchemas["ArPaymentView"][]>(`/api/v1/ar/invoices/${invoiceId}/payments`);
        return rows.map((r) => ({
          id: r.id, tenant_id: "", ar_invoice_id: invoiceId ?? null,
          amount: Number(r.amount), payment_date: r.paymentDate, payment_method: r.paymentMethod,
          reference: r.reference ?? null, created_by: "", created_at: r.paymentDate,
          reversal_of: r.reversalOf ?? null, reversal_reason: r.reversalReason ?? null,
          payment_type: r.paymentType,
        }));
      }
      const { data, error } = await supabase.from("payments").select("*")
        .in("payment_type", ["ar_receipt", "ar_credit", "ar_advance"]).eq("ar_invoice_id", invoiceId!).order("created_at");
      if (error) throw error;
      return (data || []) as unknown as Payment[];
    },
  });
}

/** Annulation d'un encaissement (V42) : contre-passation, motif obligatoire. */
export function useReverseARReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ invoiceId, paymentId, reason, date }: { invoiceId: string; paymentId: string; reason: string; date: string }) => {
      if (isApiEnabled()) {
        await apiPost(`/api/v1/ar/invoices/${invoiceId}/payments/${paymentId}/reversal`, { reason, reversalDate: date });
        return;
      }
      const { error } = await (supabase as any).rpc("reverse_settlement", {
        _payment_id: paymentId, _reason: reason, _reversal_date: date,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ar-invoices"] });
      qc.invalidateQueries({ queryKey: ["ar-payments"] });
      invalidateTreasury(qc);
      withCatalog("receivables", () => toast.success(tr("receivables:messages.receipt_cancelled")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

// ─── Avoirs clients (V45) ───
export interface ARCreditNote {
  id: string;
  credit_note_number: string;
  invoice_id: string;
  invoice_number: string;
  customer_id: string;
  customer_name: string;
  credit_date: string;
  reason: string;
  subtotal: number;
  tax_amount: number;
  total: number;
  amount_allocated: number;
  lines: { line_no: number; description: string; quantity: number; unit_price: number; discount_pct: number;
    tax_code: string | null; net_amount: number; tax_amount: number; tax_rate?: number | null }[];
  customer_address?: string | null;
  customer_tax_id?: string | null;
}

export function useARCreditNotes(invoiceId?: string) {
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["ar-credit-notes", invoiceId ?? "all", source],
    queryFn: async (): Promise<ARCreditNote[]> => {
      if (source === "api") {
        const rows = await apiGet<ApiSchemas["ArCreditNoteView"][]>(
          `/api/v1/ar/invoices/credit-notes${invoiceId ? `?invoiceId=${invoiceId}` : ""}`);
        return rows.map((r) => ({
          id: r.id, credit_note_number: r.creditNoteNumber, invoice_id: r.invoiceId, invoice_number: r.invoiceNumber,
          customer_id: r.customerId, customer_name: r.customerName, credit_date: r.creditDate, reason: r.reason,
          subtotal: Number(r.subtotal), tax_amount: Number(r.taxAmount), total: Number(r.total),
          amount_allocated: Number(r.amountAllocated),
          customer_address: r.customerAddress ?? null, customer_tax_id: r.customerTaxId ?? null,
          lines: r.lines.map((l) => ({
            line_no: Number(l.lineNo), description: l.description, quantity: Number(l.quantity), unit_price: Number(l.unitPrice),
            discount_pct: Number(l.discountPct), tax_code: l.taxCode ?? null, net_amount: Number(l.netAmount), tax_amount: Number(l.taxAmount),
            tax_rate: l.taxRate ?? null,
          })),
        }));
      }
      let q = (supabase as any).from("ar_credit_notes")
        .select("*, invoice:ar_invoices(invoice_number), customer:customers(name, address, tax_id), lines:ar_credit_note_lines(line_no, description, quantity, unit_price, discount_pct, net_amount, tax_amount, tax_code:tax_codes(code, rate))")
        .order("credit_date", { ascending: false });
      if (invoiceId) q = q.eq("invoice_id", invoiceId);
      const { data, error } = await readAll(q);
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        id: r.id, credit_note_number: r.credit_note_number, invoice_id: r.invoice_id, invoice_number: r.invoice?.invoice_number ?? "",
        customer_id: r.customer_id, customer_name: r.customer?.name ?? "", credit_date: r.credit_date, reason: r.reason,
        subtotal: Number(r.subtotal), tax_amount: Number(r.tax_amount), total: Number(r.total), amount_allocated: Number(r.amount_allocated),
        customer_address: r.customer?.address ?? null, customer_tax_id: r.customer?.tax_id ?? null,
        lines: (r.lines ?? []).sort((a: any, b: any) => a.line_no - b.line_no).map((l: any) => ({
          line_no: l.line_no, description: l.description, quantity: Number(l.quantity), unit_price: Number(l.unit_price),
          discount_pct: Number(l.discount_pct), tax_code: l.tax_code?.code ?? null, net_amount: Number(l.net_amount), tax_amount: Number(l.tax_amount),
          tax_rate: l.tax_code?.rate ?? null,
        })),
      }));
    },
  });
}

/** Émission d'un avoir : motif, date, lignes [{invoice_line_id, quantity}] ou rien (tout le reste). */
export function useCreateARCreditNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ invoiceId, reason, date, lines }: {
      invoiceId: string; reason: string; date: string; lines: { invoice_line_id: string; quantity: number }[] | null;
    }) => {
      if (isApiEnabled()) {
        await apiPost(`/api/v1/ar/invoices/${invoiceId}/credit-notes`, {
          reason, creditDate: date,
          lines: lines ? lines.map((l) => ({ invoiceLineId: l.invoice_line_id, quantity: l.quantity })) : null,
        });
        return;
      }
      const { error } = await (supabase as any).rpc("create_ar_credit_note", {
        _invoice_id: invoiceId, _reason: reason, _credit_date: date, _lines: lines,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of ["ar-invoices", "ar-payments", "ar-credit-notes", "ar-invoice-lines"]) qc.invalidateQueries({ queryKey: [k] });
      withCatalog("receivables", () => toast.success(tr("receivables:messages.credit_note_issued")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

export function useRecordARPayment() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (payment: {
      ar_invoice_id: string;
      amount: number;
      payment_date: string;
      payment_method: string;
      reference: string;
    }) => {
      if (isApiEnabled()) {
        await apiPost(`/api/v1/ar/invoices/${payment.ar_invoice_id}/payments`, {
          amount: payment.amount,
          paymentDate: payment.payment_date,
          paymentMethod: payment.payment_method,
          reference: payment.reference,
        });
        return;
      }
      // Insert payment — DB triggers will:
      //  • post the bank/clients JE (on_ap_payment_recorded)
      //  • recompute invoice amount_paid + status (recompute_ar_invoice_from_payment)
      const tenant_id = await fetchTenantId();
      const { error: payError } = await supabase.from("payments").insert({
        ...payment,
        tenant_id,
        payment_type: "ar_receipt",
        created_by: user!.id,
      });
      if (payError) throw payError;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ar-invoices"] });
      qc.invalidateQueries({ queryKey: ["ar-payments"] });
      withCatalog("receivables", () => toast.success(tr("receivables:messages.payment_saved")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

// ─── Customers ───
export function useCustomers() {
  // Sur site, la fiche client vient de l'API (base locale), comme les factures : sinon le front
  // mêlait les clients du nuage et les factures de la base locale.
  const source = isApiEnabled() ? "api" : "supabase";
  return useQuery({
    queryKey: ["customers", source],
    queryFn: async () => {
      if (source === "api") {
        const [rows, sets] = await Promise.all([apiGet<ApiSchemas["CustomerView"][]>("/api/v1/customers"),
          apiGet<{ id: string; account_set_id: string | null }[]>("/api/v1/customers/account-sets")]);
        const setOf = new Map(sets.map((r) => [r.id, r.account_set_id]));
        return rows.map((c) => ({ ...customerFromApi(c), account_set_id: setOf.get(c.id) ?? null }));
      }
      return allPages<Customer>((from, to) => supabase.from("customers").select("*").order("name").order("id").range(from, to));
    },
  });
}

function customerFromApi(c: ApiSchemas["CustomerView"]): Customer {
  return {
    id: c.id, tenant_id: "", name: c.name, email: c.email ?? null, phone: c.phone ?? null,
    address: c.address ?? null, tax_id: c.taxId ?? null, credit_limit: Number(c.creditLimit ?? 0),
    payment_terms: Number(c.paymentTerms ?? 30), status: c.status, created_at: "", currency: c.currency ?? null,
  };
}

function customerToApi(c: Partial<Customer>) {
  return {
    name: c.name, email: c.email ?? null, phone: c.phone ?? null, address: c.address ?? null,
    taxId: c.tax_id ?? null, creditLimit: c.credit_limit ?? 0, paymentTerms: c.payment_terms ?? 30, currency: c.currency || null,
  };
}

export function useCreateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (c: Omit<Customer, "id" | "tenant_id" | "created_at">) => {
      if (isApiEnabled()) {
        const created = await apiPost<{ id: string }>("/api/v1/customers", customerToApi(c));
        if (c.account_set_id) await apiPatch(`/api/v1/customers/${created.id}/account-set`, { account_set_id: c.account_set_id });
        return created;
      }
      const tenant_id = await fetchTenantId();
      const { data, error } = await (supabase as any).from("customers").insert({
        ...c,
        tenant_id,
      }).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customers"] });
      withCatalog("receivables", () => toast.success(tr("receivables:messages.customer_created")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

export function useUpdateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Customer> & { id: string }) => {
      if (isApiEnabled()) {
        if (updates.name !== undefined) await apiPut(`/api/v1/customers/${id}`, customerToApi(updates));
        if (updates.account_set_id !== undefined) await apiPatch(`/api/v1/customers/${id}/account-set`, { account_set_id: updates.account_set_id || null });
        return;
      }
      const { data, error } = await (supabase as any).from("customers").update(updates).eq("id", id).select("id");
      if (error) throw error;
      // RLS (V48) : une modification sans droit ne touche aucune ligne, sans erreur.
      if (!data || data.length === 0) throw await catalogError("receivables", () => tr("receivables:messages.customer_change_refused"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customers"] });
      withCatalog("receivables", () => toast.success(tr("receivables:messages.customer_updated")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/** Statut de plusieurs fiches à la fois (action groupée : activer / désactiver). */
export function useSetCustomersStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, status }: { ids: string[]; status: "active" | "inactive" }) => {
      if (isApiEnabled()) return ((await apiPost<any>("/api/v1/customers/status", { ids, status })) as unknown[] | object, ids.length);
      const { data, error } = await supabase.from("customers").update({ status }).in("id", ids).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw await catalogError("receivables", () => tr("receivables:messages.customers_change_refused"));
      return data.length;
    },
    onSuccess: (n, v) => {
      qc.invalidateQueries({ queryKey: ["customers"] });
      withCatalog("receivables", () => toast.success(v.status === "active" ? tr("receivables:messages.customers_activated", { count: n }) : tr("receivables:messages.customers_deactivated", { count: n })));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

export function useDeleteCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) {
        try { await apiDelete(`/api/v1/customers/${id}`); } catch (e) {
          if (e instanceof ApiHttpError && e.code === "23503") throw await catalogError("receivables", () => tr("receivables:messages.customer_in_use"));
          throw e;
        }
        return;
      }
      const { data, error } = await supabase.from("customers").delete().eq("id", id).select("id");
      if (error) {
        if (error.code === "23503") throw await catalogError("receivables", () => tr("receivables:messages.customer_in_use"));
        throw error;
      }
      if (!data || data.length === 0) throw await catalogError("receivables", () => tr("receivables:messages.customer_delete_right"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customers"] });
      withCatalog("receivables", () => toast.success(tr("receivables:messages.customer_deleted")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

// ─── Balance âgée à date ───
const agingNumbers = (r: any): ARAgingDocument => ({ ...r, total: Number(r.total), settled: Number(r.settled), outstanding: Number(r.outstanding), days_overdue: Number(r.days_overdue) });

/** Balance âgée clients à une date (V497) : factures émises, avoirs et acomptes non utilisés, règlements datés jusqu'à ce jour. */
export function useARAgingAt(asOf: string) {
  return useQuery({
    queryKey: ["ar-aging", asOf],
    enabled: !!asOf,
    retry: false,
    queryFn: async () => isApiEnabled()
      ? (await apiGet<any[]>(`/api/v1/ar/aging/at?asOf=${encodeURIComponent(asOf)}`)).map(agingNumbers)
      : (await allPages<any>((from, to) => (supabase as any).rpc("ar_aging_at", { _as_of: asOf }).order("kind").order("document_id").range(from, to))).map(agingNumbers),
  });
}

/** Comptes clients et avances clients au grand livre à la même date (V497) ; null quand le grand livre n'est pas actif. */
export function useARLedgerAt(asOf: string) {
  return useQuery({
    queryKey: ["ar-aging", "ledger", asOf],
    enabled: !!asOf,
    retry: false,
    queryFn: async (): Promise<ARLedger | null> => {
      let row: any;
      if (isApiEnabled()) row = (await apiGet<any[]>(`/api/v1/ar/aging/ledger?asOf=${encodeURIComponent(asOf)}`))[0];
      else {
        const { data, error } = await (supabase as any).rpc("ar_ledger_at", { _as_of: asOf });
        if (error) throw error;
        row = data?.[0];
      }
      return row ? { receivable: Number(row.receivable), receivable_pending: Number(row.receivable_pending), advances: Number(row.advances), advances_pending: Number(row.advances_pending) } : null;
    },
  });
}

// ── Lignes d'une facture client (vue de détail : en-tête, lignes, pied) ──
export type ARInvoiceLineRow = PriceSnapshot & {
  /** Taux du code TVA (%) et, pour une facture en devise, prix et montant HT dans cette devise. */
  tax_rate?: number | null;
  fx_unit_price?: number | null;
  fx_net_amount?: number | null;
  /** Supabase seulement : identifiant et code TVA modifiables sur un brouillon. */
  id?: string;
  tax_code_id?: string | null;
  /** Quantité déjà créditée par des avoirs (V45). */
  credited_quantity?: number;
  line_no: number;
  description: string;
  quantity: number;
  unit_price: number;
  discount_pct: number;
  tax_code: string | null;
  net_amount: number;
  tax_amount: number;
};

export function useARInvoiceLines(invoiceId: string | undefined) {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["ar-invoice-lines", invoiceId, tenant, isApiEnabled() ? "api" : "supabase"],
    enabled: !!tenant && !!invoiceId,
    queryFn: async (): Promise<ARInvoiceLineRow[]> => {
      if (isApiEnabled()) {
        const rows = await apiGet<(ApiSchemas["ArInvoiceLineView"] & { itemId?: string; priceAmount?: string; priceUnit?: string; priceCurrency?: string; priceSource?: string; supplierItemId?: string })[]>(`/api/v1/ar/invoices/${invoiceId}/lines`);
        return rows.map((r) => ({
          item_id: r.itemId, price_amount: r.priceAmount, price_unit: r.priceUnit, price_currency: r.priceCurrency, price_source: r.priceSource, supplier_item_id: r.supplierItemId,
          id: r.id, credited_quantity: Number(r.creditedQuantity ?? 0),
          line_no: Number(r.lineNo), description: r.description, quantity: Number(r.quantity),
          unit_price: Number(r.unitPrice), discount_pct: Number(r.discountPct ?? 0), tax_code: r.taxCode ?? null,
          net_amount: Number(r.netAmount), tax_amount: Number(r.taxAmount),
          tax_rate: r.taxRate ?? null, fx_unit_price: r.fxUnitPrice ?? null, fx_net_amount: r.fxNetAmount ?? null,
        }));
      }
      const { data, error } = await (supabase as any)
        .from("ar_invoice_lines")
        .select("id, item_id, price_amount, price_unit, price_currency, price_source, supplier_item_id, tax_code_id, line_no, description, quantity, unit_price, fx_unit_price, fx_net_amount, discount_pct, net_amount, tax_amount, tax_code:tax_codes(code, rate)")
        .eq("invoice_id", invoiceId)
        .order("line_no");
      if (error) throw error;
      const ids = (data ?? []).map((r: any) => r.id);
      const credited = new Map<string, number>();
      if (ids.length > 0) {
        const { data: cl, error: ce } = await (supabase as any).from("ar_credit_note_lines")
          .select("invoice_line_id, quantity").in("invoice_line_id", ids);
        if (ce) throw ce;
        for (const c of cl ?? []) credited.set(c.invoice_line_id, (credited.get(c.invoice_line_id) ?? 0) + Number(c.quantity));
      }
      return (data ?? []).map((r: any) => ({
        ...priceSnapshot(r), id: r.id, tax_code_id: r.tax_code_id ?? null, credited_quantity: credited.get(r.id) ?? 0,
        line_no: r.line_no, description: r.description, quantity: Number(r.quantity), unit_price: Number(r.unit_price),
        discount_pct: Number(r.discount_pct ?? 0), tax_code: r.tax_code?.code ?? null,
        net_amount: Number(r.net_amount), tax_amount: Number(r.tax_amount),
        tax_rate: r.tax_code?.rate ?? null, fx_unit_price: r.fx_unit_price ?? null, fx_net_amount: r.fx_net_amount ?? null,
      }));
    },
  });
}
