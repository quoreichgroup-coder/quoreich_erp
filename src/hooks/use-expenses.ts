import { allPages, readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import type { ExpenseStatus } from "@/lib/expenses";
import { apiDelete, apiGet, apiOpenFile, apiPatch, apiPost, apiPut, apiUpload, isApiEnabled } from "@/api/client";

/*
 * Notes de frais (V109). Lecture : la base ne renvoie que les notes de l'appelant, sauf droit
 * « expenses.view_all ». Écriture : brouillons et lignes directement (gardes de la base), tout le
 * reste par les fonctions expense_report_submit / decide / post / pay / cancel.
 */
const db = supabase as any;

export interface ExpenseLine {
  id?: string; line_no: number; expense_date: string; category_id: string | null; description: string; merchant: string | null;
  receipt_ref: string | null; amount: number; tax_code_id: string | null; /** V814 : sans TVA, même si la catégorie en propose une. */ no_tax?: boolean; net_amount?: number; tax_amount?: number; category?: string;
  /** V111 : projet imputé ; V112 : barème × quantité, devise d'origine et cours, justificatif joint. */
  project_id?: string | null; rate_id?: string | null; quantity?: number | null; original_currency?: string | null;
  original_amount?: number | null; exchange_rate?: number | null; receipt_path?: string | null;
}
export interface ExpenseApproval { id: string; level_order: number; level_label: string; approver_label: string; sla_hours: number | null;
  status: string; decided_by: string | null; decided_at: string | null; comment: string | null; created_at: string }
export interface ExpenseReport {
  id: string; report_number: string; employee_id: string | null; purpose: string | null; period_start: string | null; period_end: string | null;
  currency: string; total: number; subtotal: number; tax_amount: number; status: ExpenseStatus; created_by: string | null; created_at: string;
  /** V814 : personnes qui ont modifié la note ; comme son auteur, elles ne l'approuvent pas. */
  edited_by?: string[];
  submitted_at: string | null; approved_at: string | null; posted_at: string | null; paid_at: string | null; rejection_reason: string | null;
  cancel_reason: string | null; notes: string | null; journal_entry_id: string | null; payment_journal_entry_id: string | null; advance_applied: number;
  employee?: { first_name: string; last_name: string; matricule: string } | null;
  /** V476 : dépassement de budget signalé à la soumission et dérogation accordée. */
  budget_warning?: string | null; budget_override_reason?: string | null; budget_override_at?: string | null;
  lines: ExpenseLine[]; approvals: ExpenseApproval[];
  entry?: { piece_number: string } | null; payment_entry?: { piece_number: string } | null;
}
export interface ExpenseCategory {
  id: string; code: string; name: string; gl_account_id: string; default_tax_code_id: string | null;
  receipt_required_above: number | null; max_amount_per_line: number | null; is_active: boolean;
}
export interface ExpenseSettingsRow {
  receipt_required_above: number | null; max_report_amount: number | null; late_submission_days: number | null;
  /** V470, V471 — liaison avec le grand livre. Vide = contrôle désactivé pour les deux nombres. */
  cancel_second_person: boolean; auto_lettering: boolean; reserve_gl_accounts: boolean; beneficiary_separation: boolean;
  posting_date_tolerance_days: number | null; close_control: "off" | "info" | "warning" | "block"; stale_advance_days: number | null;
}

const num = (v: unknown) => (v == null ? null : Number(v));

export function useExpenseReports() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-reports", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<ExpenseReport[]> => {
      const all: any[] = [];
      for (let from = 0; ; from += 1000) {
        if (isApiEnabled()) { all.push(...await apiGet<any[]>("/api/v1/expenses/reports")); break; }
        const { data, error } = await db.from("expense_reports")
          .select("*, employee:employees(first_name, last_name, matricule), lines:expense_lines!expense_lines_report_fkey(*), approvals:expense_report_approvals(*),"
            + " entry:journal_entries!expense_reports_journal_entry_id_fkey(piece_number), payment_entry:journal_entries!expense_reports_payment_journal_entry_id_fkey(piece_number)")
          .eq("tenant_id", tenantId).order("created_at", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return all.map((r) => ({
        ...r, total: Number(r.total), subtotal: Number(r.subtotal), tax_amount: Number(r.tax_amount), advance_applied: Number(r.advance_applied ?? 0),
        lines: (r.lines ?? []).map((l: any) => ({ ...l, amount: Number(l.amount), net_amount: Number(l.net_amount), tax_amount: Number(l.tax_amount) }))
          .sort((a: ExpenseLine, b: ExpenseLine) => a.line_no - b.line_no),
        approvals: (r.approvals ?? []).sort((a: ExpenseApproval, b: ExpenseApproval) => a.level_order - b.level_order),
      }));
    },
  });
}

export function useExpenseCategories() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-categories", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<ExpenseCategory[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/expenses/categories"), error: null } : await db.from("expense_categories").select("*").eq("tenant_id", tenantId).order("code");
      if (error) throw error;
      return (data ?? []).map((c: any) => ({ ...c, receipt_required_above: num(c.receipt_required_above), max_amount_per_line: num(c.max_amount_per_line) }));
    },
  });
}

export function useExpenseSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-settings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<ExpenseSettingsRow> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/expenses/settings"), error: null } : await db.from("expense_settings").select("*").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return { receipt_required_above: num(data?.receipt_required_above), max_report_amount: num(data?.max_report_amount), late_submission_days: data?.late_submission_days ?? null,
        // Société sans ligne de paramètres : les valeurs par défaut de la base.
        cancel_second_person: data?.cancel_second_person ?? true, auto_lettering: data?.auto_lettering ?? true, reserve_gl_accounts: data?.reserve_gl_accounts ?? false, beneficiary_separation: data?.beneficiary_separation ?? true,
        posting_date_tolerance_days: data ? data.posting_date_tolerance_days ?? null : 0, close_control: data?.close_control ?? "warning", stale_advance_days: data?.stale_advance_days ?? null };
    },
  });
}

export function useEmployeesForExpenses() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-employees", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/expenses/employees"), error: null } : await readAll(db.from("employees").select("id, matricule, first_name, last_name, status").eq("tenant_id", tenantId).order("last_name"));
      if (error) throw error;
      return (data ?? []) as { id: string; matricule: string; first_name: string; last_name: string; status: string }[];
    },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => { for (const k of ["expense-reports", "expense-advances", "expense-cancellations", "expense-ledger-reconciliation", "expense-close-issues", "treasury-movements"]) qc.invalidateQueries({ queryKey: [k] }); invalidateTreasury(qc); };
}

const refused = (e: { message: string }) => new Error(/row-level security/i.test(e.message) ? tr("expenses:hooks.forbidden") : e.message);

export interface ExpenseDraft {
  id?: string; employee_id: string; purpose: string; period_start: string | null; period_end: string | null; notes: string | null;
  lines: Omit<ExpenseLine, "id" | "net_amount" | "tax_amount">[];
}

/** Enregistre un brouillon (ou une note rejetée) : en-tête puis lignes remplacées. */
export function useSaveExpenseDraft() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (d: ExpenseDraft) => {
      if (isApiEnabled()) {
        const body = { employee_id: d.employee_id, purpose: d.purpose.trim() || null, period_start: d.period_start, period_end: d.period_end, notes: d.notes, lines: d.lines };
        return (d.id ? await apiPut<{ id: string }>(`/api/v1/expenses/reports/${d.id}`, body) : await apiPost<{ id: string }>("/api/v1/expenses/reports", body)).id;
      }
      const header = { employee_id: d.employee_id, purpose: d.purpose.trim() || null, period_start: d.period_start, period_end: d.period_end, notes: d.notes };
      let id = d.id;
      if (id) {
        const { data, error } = await db.from("expense_reports").update(header).eq("id", id).select("id");
        if (error) throw refused(error);
        if (!data?.length) throw new Error(tr("expenses:hooks.not_editable"));
        const del = await db.from("expense_lines").delete().eq("report_id", id);
        if (del.error) throw refused(del.error);
      } else {
        const tenant_id = await fetchTenantId();
        const { data, error } = await db.from("expense_reports").insert({ tenant_id, status: "draft", ...header }).select("id").single();
        if (error) throw refused(error);
        id = data.id;
      }
      if (d.lines.length) {
        const { error } = await db.from("expense_lines").insert(d.lines.map((l, i) => ({ ...l, report_id: id, line_no: i + 1 })));
        if (error) throw refused(error);
      }
      return id as string;
    },
    onSuccess: () => { invalidate(); toast.success(tr("expenses:hooks.saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteExpenseDraft() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`/api/v1/expenses/reports/${id}`); return; }
      const { data, error } = await db.from("expense_reports").delete().eq("id", id).select("id");
      if (error) throw refused(error);
      if (!data?.length) throw new Error(tr("expenses:hooks.only_draft_deleted"));
    },
    onSuccess: () => { invalidate(); toast.success(tr("expenses:hooks.draft_deleted")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** `doneKey` : clé du message de succès, traduite à l'affichage (jamais au chargement du module). */
function rpcMutation<V>(name: string, args: (v: V) => Record<string, unknown>, doneKey: string) {
  return function useIt() {
    const invalidate = useInvalidate();
    return useMutation({
      mutationFn: async (v: V) => {
        if (isApiEnabled()) return apiPost<any>(`/api/v1/expenses/actions/${name}`, args(v));
        const { data, error } = await db.rpc(name, args(v));
        if (error) throw error;
        return data;
      },
      onSuccess: () => { invalidate(); toast.success(tr(doneKey)); },
      onError: (e: Error) => toast.error(e.message),
    });
  };
}
export const useSubmitExpense = rpcMutation<string>("expense_report_submit", (id) => ({ _id: id }), "expenses:hooks.submitted");
export const useDecideExpense = rpcMutation<{ approval: string; approve: boolean; comment?: string }>("expense_report_decide",
  (v) => ({ _approval: v.approval, _approve: v.approve, _comment: v.comment ?? null }), "expenses:hooks.decision_saved");
export const usePostExpense = rpcMutation<{ id: string; date: string }>("expense_report_post", (v) => ({ _id: v.id, _date: v.date }), "expenses:hooks.posted");
export const usePayExpense = rpcMutation<{ id: string; date: string; method: string; bankAccountId: string | null; reference: string | null; applyAdvances?: boolean }>("expense_report_pay",
  (v) => ({ _id: v.id, _date: v.date, _payment_method: v.method, _bank_account_id: v.bankAccountId, _reference: v.reference, _apply_advances: v.applyAdvances ?? true }), "expenses:hooks.paid");
// V470 — annulations avec motif (droit « expenses.cancel ») : la base contre-passe, rien n'est modifié.
type CancelArgs = { id: string; reason: string; date: string };
export const useCancelExpensePayment = rpcMutation<CancelArgs>("expense_payment_cancel", (v) => ({ _id: v.id, _reason: v.reason, _date: v.date }), "expenses:hooks.payment_cancelled");
export const useReopenExpense = rpcMutation<CancelArgs>("expense_report_reopen", (v) => ({ _id: v.id, _reason: v.reason, _date: v.date }), "expenses:hooks.reopened");
export const useCancelExpenseAdvance = rpcMutation<CancelArgs>("expense_advance_cancel", (v) => ({ _advance: v.id, _reason: v.reason, _date: v.date }), "expenses:hooks.advance_cancelled");
export const useCancelAdvanceRefund = rpcMutation<CancelArgs>("expense_advance_refund_cancel", (v) => ({ _movement: v.id, _reason: v.reason, _date: v.date }), "expenses:hooks.refund_cancelled");
export const useCancelExpense = rpcMutation<{ id: string; reason: string }>("expense_report_cancel", (v) => ({ _id: v.id, _reason: v.reason }), "expenses:hooks.cancelled");

export function useSaveExpenseCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (c: Partial<ExpenseCategory> & { code: string; name: string; gl_account_id: string }) => {
      if (isApiEnabled()) {
        const row = { code: c.code, name: c.name, gl_account_id: c.gl_account_id, default_tax_code_id: c.default_tax_code_id || null,
          receipt_required_above: c.receipt_required_above ?? null, max_amount_per_line: c.max_amount_per_line ?? null, is_active: c.is_active ?? true };
        await (c.id ? apiPatch(`/api/v1/expenses/categories/${c.id}`, row) : apiPost("/api/v1/expenses/categories", row));
        return;
      }
      const tenant_id = await fetchTenantId();
      const row = { code: c.code, name: c.name, gl_account_id: c.gl_account_id, default_tax_code_id: c.default_tax_code_id || null,
        receipt_required_above: c.receipt_required_above ?? null, max_amount_per_line: c.max_amount_per_line ?? null, is_active: c.is_active ?? true };
      const { data, error } = c.id
        ? await db.from("expense_categories").update(row).eq("id", c.id).select("id")
        : await db.from("expense_categories").insert({ tenant_id, ...row }).select("id");
      if (error) throw new Error(/duplicate key|unique/i.test(error.message) ? tr("expenses:hooks.category_code_exists") : error.message);
      if (!data?.length) throw new Error(tr("expenses:hooks.settings_right_required"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["expense-categories"] }); toast.success(tr("expenses:hooks.category_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useSaveExpenseSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (s: Partial<ExpenseSettingsRow>) => {
      if (isApiEnabled()) { await apiPut("/api/v1/expenses/settings", s); return; }
      const tenant_id = await fetchTenantId();
      const { data, error } = await db.from("expense_settings").upsert({ tenant_id, ...s, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("expenses:hooks.settings_right_required"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["expense-settings"] }); toast.success(tr("expenses:hooks.settings_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ─── V112 : barèmes, avances, justificatifs ───
export interface ExpenseRate { id: string; kind: "mileage" | "per_diem"; code: string; name: string; unit: "km" | "day" | "night" | "meal"; rate: number;
  category_id: string; valid_from: string | null; valid_to: string | null; is_active: boolean }
/** Unités des barèmes, traduites à la lecture (langue courante). */
export const RATE_UNIT: Record<ExpenseRate["unit"], string> = lazyValue<Record<ExpenseRate["unit"], string>>(() => ({
  km: tr("expenses:hooks.unit_km"), day: tr("expenses:hooks.unit_day"), night: tr("expenses:hooks.unit_night"), meal: tr("expenses:hooks.unit_meal"),
}));

export function useExpenseRates() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-rates", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<ExpenseRate[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/expenses/rates"), error: null } : await db.from("expense_rates").select("*").eq("tenant_id", tenantId).order("code");
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, rate: Number(r.rate) }));
    },
  });
}

export function useSaveExpenseRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (r: Partial<ExpenseRate> & { kind: ExpenseRate["kind"]; code: string; name: string; unit: ExpenseRate["unit"]; rate: number; category_id: string }) => {
      if (isApiEnabled()) {
        const row = { kind: r.kind, code: r.code, name: r.name, unit: r.unit, rate: r.rate, category_id: r.category_id, valid_from: r.valid_from || null, valid_to: r.valid_to || null, is_active: r.is_active ?? true };
        await (r.id ? apiPatch(`/api/v1/expenses/rates/${r.id}`, row) : apiPost("/api/v1/expenses/rates", row));
        return;
      }
      const tenant_id = await fetchTenantId();
      const row = { kind: r.kind, code: r.code, name: r.name, unit: r.unit, rate: r.rate, category_id: r.category_id, valid_from: r.valid_from || null, valid_to: r.valid_to || null, is_active: r.is_active ?? true };
      const { data, error } = r.id ? await db.from("expense_rates").update(row).eq("id", r.id).select("id") : await db.from("expense_rates").insert({ tenant_id, ...row }).select("id");
      if (error) throw new Error(/duplicate key|unique/i.test(error.message) ? tr("expenses:hooks.rate_code_exists") : error.message);
      if (!data?.length) throw new Error(tr("expenses:hooks.settings_right_required"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["expense-rates"] }); toast.success(tr("expenses:hooks.rate_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export interface ExpenseAdvance { id: string; advance_number: string; employee_id: string; advance_date: string; amount: number; amount_applied: number; amount_refunded: number;
  purpose: string | null; payment_method: string; cancelled_at: string | null; cancel_reason: string | null; employee?: { first_name: string; last_name: string } | null;
  journal_entry_id: string | null;
  /** V631 — restitutions encore en vigueur : chacune s'annule séparément. */
  refunds: { id: string; movement_date: string; amount: number }[] }

export function useExpenseAdvances() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-advances", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<ExpenseAdvance[]> => {
      const data = isApiEnabled() ? await apiGet<any[]>("/api/v1/expenses/advances")
        : await allPages<any>((from, to) => db.from("expense_advances").select("*, employee:employees(first_name, last_name), movements:expense_advance_movements(id, kind, movement_date, amount, reversed_at)")
          .eq("tenant_id", tenantId).order("advance_date", { ascending: false }).order("id").range(from, to));
      return (data ?? []).map((a: any) => ({ ...a, amount: Number(a.amount), amount_applied: Number(a.amount_applied), amount_refunded: Number(a.amount_refunded),
        refunds: (a.movements ?? []).filter((m: any) => m.kind === "refund" && !m.reversed_at).map((m: any) => ({ id: m.id, movement_date: m.movement_date, amount: Number(m.amount) })) }));
    },
  });
}

function useInvalidateAdvances() {
  const qc = useQueryClient();
  return () => { for (const k of ["expense-advances", "expense-reports", "expense-cancellations", "expense-ledger-reconciliation", "expense-close-issues", "treasury-movements"]) qc.invalidateQueries({ queryKey: [k] }); invalidateTreasury(qc); };
}

export function usePayAdvance() {
  const invalidate = useInvalidateAdvances();
  return useMutation({
    mutationFn: async (v: { employee: string; date: string; amount: number; purpose: string; method: string; bankAccountId: string | null; reference: string | null }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/expenses/actions/expense_advance_pay", { _employee: v.employee, _date: v.date, _amount: v.amount, _purpose: v.purpose,
        _payment_method: v.method, _bank_account_id: v.bankAccountId, _reference: v.reference }); return; }
      const { error } = await db.rpc("expense_advance_pay", { _employee: v.employee, _date: v.date, _amount: v.amount, _purpose: v.purpose, _payment_method: v.method,
        _bank_account_id: v.bankAccountId, _reference: v.reference });
      if (error) throw error;
    },
    onSuccess: () => { invalidate(); toast.success(tr("expenses:hooks.advance_paid")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useRefundAdvance() {
  const invalidate = useInvalidateAdvances();
  return useMutation({
    mutationFn: async (v: { advance: string; date: string; amount: number; method: string; bankAccountId: string | null }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/expenses/actions/expense_advance_refund", { _advance: v.advance, _date: v.date, _amount: v.amount,
        _payment_method: v.method, _bank_account_id: v.bankAccountId, _reference: null }); return; }
      const { error } = await db.rpc("expense_advance_refund", { _advance: v.advance, _date: v.date, _amount: v.amount, _payment_method: v.method, _bank_account_id: v.bankAccountId, _reference: null });
      if (error) throw error;
    },
    onSuccess: () => { invalidate(); toast.success(tr("expenses:hooks.refund_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Justificatif joint (stockage privé du nuage) : <société>/<note>/<fichier>, chemin noté sur la ligne. */
export function useAttachReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { reportId: string; lineId: string; file: File }) => {
      if (isApiEnabled()) { await apiUpload(`/api/v1/expenses/reports/${v.reportId}/lines/${v.lineId}/receipt`, "file", v.file); return; }
      const tenant = await fetchTenantId();
      const safe = v.file.name.normalize("NFD").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80);
      const path = `${tenant}/${v.reportId}/${crypto.randomUUID()}-${safe}`;
      const up = await db.storage.from("expense-receipts").upload(path, v.file, { upsert: false, contentType: v.file.type || undefined });
      if (up.error) throw new Error(up.error.message);
      const { data, error } = await db.from("expense_lines").update({ receipt_path: path }).eq("id", v.lineId).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("expenses:hooks.line_locked"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["expense-reports"] }); toast.success(tr("expenses:hooks.receipt_attached")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export async function openReceipt(path: string) {
  if (isApiEnabled()) { try { await apiOpenFile(`/api/v1/expenses/receipts?path=${encodeURIComponent(path)}`); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } return; }
  const { data, error } = await db.storage.from("expense-receipts").createSignedUrl(path, 120);
  if (error) { toast.error(error.message); return; }
  window.open(data.signedUrl, "_blank", "noopener");
}

// ─── V470, V471 : liaison avec le grand livre ───

/** Date de comptabilisation proposée par la base : dernière dépense, ou premier jour ouvert qui suit. */
export async function fetchDefaultPostingDate(id: string): Promise<string | null> {
  try {
    if (isApiEnabled()) return (await apiPost<string | null>("/api/v1/expenses/actions/expense_report_default_posting_date", { _id: id })) ?? null;
    const { data, error } = await db.rpc("expense_report_default_posting_date", { _id: id });
    return error ? null : (data as string | null);
  } catch { return null; }
}

export interface ExpenseCancellation {
  id: string; kind: "payment" | "advance_application" | "posting" | "approval" | "advance" | "advance_refund"; report_id: string | null; advance_id: string | null;
  amount: number; original_date: string | null; cancel_date: string; reason: string; created_at: string;
  report?: { report_number: string } | null; advance?: { advance_number: string } | null;
  original_entry?: { piece_number: string } | null; reversal_entry?: { piece_number: string } | null;
}

export function useExpenseCancellations() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-cancellations", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<ExpenseCancellation[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/expenses/cancellations"), error: null }
        : await readAll(db.from("expense_cancellations").select("*, report:expense_reports(report_number), advance:expense_advances(advance_number),"
          + " original_entry:journal_entries!expense_cancellations_original_entry_id_fkey(piece_number), reversal_entry:journal_entries!expense_cancellations_reversal_entry_id_fkey(piece_number)")
          .eq("tenant_id", tenantId).order("created_at", { ascending: false }));
      if (error) throw error;
      return (data ?? []).map((c: any) => ({ ...c, amount: Number(c.amount) }));
    },
  });
}

export interface LedgerReconciliationRow { area: string; label: string; subledger: number; ledger: number; difference: number; status: "pass" | "pending" | "warning"; detail: string }

/** Concordance des notes et des avances avec le grand livre à une date (aucune ligne sans droit de lecture). */
export function useExpenseLedgerReconciliation(asOf: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-ledger-reconciliation", tenantId, asOf],
    enabled: Boolean(tenantId) && /^\d{4}-\d{2}-\d{2}$/.test(asOf),
    retry: false,
    queryFn: async (): Promise<LedgerReconciliationRow[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/expenses/ledger-reconciliation?asOf=${asOf}`), error: null }
        : await db.rpc("expense_ledger_reconciliation", { _as_of: asOf });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, subledger: Number(r.subledger), ledger: Number(r.ledger), difference: Number(r.difference) }));
    },
  });
}

export interface ExpenseCloseIssue { code: "UNPOSTED_NOTE" | "STRADDLING_NOTE" | "UNPAID_NOTE" | "STALE_ADVANCE"; issues: number; amount: number | null; detail: string | null; control: "off" | "info" | "warning" | "block" }

/** Contrôle avant la clôture d'une période AAAA-MM. */
export function useExpenseCloseIssues(period: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["expense-close-issues", tenantId, period],
    enabled: Boolean(tenantId) && /^\d{4}-(0[1-9]|1[0-2])$/.test(period),
    retry: false,
    queryFn: async (): Promise<ExpenseCloseIssue[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/expenses/close-issues?period=${period}`), error: null }
        : await db.rpc("expense_close_issues", { _period: period });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, issues: Number(r.issues), amount: r.amount == null ? null : Number(r.amount) }));
    },
  });
}
