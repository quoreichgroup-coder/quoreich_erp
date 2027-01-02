import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { priceSnapshot, type PriceSnapshot } from "@/lib/document-item-price";
import { useInventoryRows } from "@/hooks/use-inventory-read";
import { useTenantId } from "@/hooks/use-tenant";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { moduleCan, useMyAccess } from "@/hooks/use-my-access";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { saveDocumentDraft } from "@/lib/document-draft";
import { type LineAnalytics } from "@/hooks/use-document-analytics";
import { useTenantRoleMembers } from "@/hooks/use-role-members";
import { allPages, readAll } from "@/lib/all-pages";
import { addDaysIso } from "@/lib/maintenance-gantt";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";

const P = "/api/v1/procurement";

export function useProcurementWarehouses() {
  return useInventoryRows<{ id: string; code: string; name: string; kind: string }>({
    key: "procurement-warehouses", table: "warehouses", endpoint: P + "/warehouses",
    select: "id,code,name,kind", filters: [["status", "eq", "active"], ["purpose", "eq", "stock"]],
    order: [["code"], ["id"]],
  });
}

// ── Requisitions ──────────────────────────────────────────────────────────

export function useRequisitions() {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["purchase-requisitions", tenant], enabled: !!tenant,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${P}/requisitions`);
      return allPages<any>((from, to) => supabase
        .from("purchase_requisitions")
        .select("*, lines:requisition_lines(*, base_price_text:estimated_unit_cost::text, quantity_text:quantity::text)")
        .eq("tenant_id", tenant!)
        .order("created_at", { ascending: false }).order("id").order("line_seq", { referencedTable: "lines" })
        .range(from, to));
    },
  });
}

export function useCreateRequisition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      description: string;
      request_date?: string;
      warehouse_id?: string | null;
      required_date?: string | null;
      estimated_total: number | string;
      tenant_id: string;
      requested_by: string;
      lines: (PriceSnapshot & { description: string; quantity: number | string; estimated_unit_cost: string | number; requisition_line_id?: string | null; analytics?: LineAnalytics })[];
      analytics?: Record<string, string>;
    }) => {
      const { lines, analytics, ...header } = input;
      if (isApiEnabled()) return apiPost<any>(P + "/documents/PR", { ...header, analytics: analytics ?? null, lines });
      return saveDocumentDraft("PR", null, header.tenant_id, header, lines, analytics);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["purchase-requisitions"] });
      invalidateStockPlanning(qc);
      toast.success(tr("procurement:messages.purchase_requisition_created"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}


// ── Purchase Orders ──────────────────────────────────────────────────────

export function usePurchaseOrders() {
  const { data: tenant } = useTenantId();
  return useQuery({
    queryKey: ["purchase-orders", tenant], enabled: !!tenant,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${P}/purchase-orders`);
      return allPages<any>((from, to) => supabase
        .from("purchase_orders")
        .select("*, supplier:suppliers(name), lines:po_lines(*, base_price_text:unit_cost::text, currency_price_text:fx_unit_cost::text, quantity_text:quantity::text, contract_line:purchase_contract_lines(contract:purchase_contracts(id, contract_number))), import_file_orders(import_file:import_files(id, file_number, status, eta)), closures:purchase_order_followup_log(id, event, reason, created_at)")
        .eq("tenant_id", tenant!).in("closures.event", ["closed", "reopened"]).order("id", { referencedTable: "closures" })
        .order("created_at", { ascending: false }).order("id").order("line_seq", { referencedTable: "lines" })
        .range(from, to));
    },
  });
}

export function useCreatePurchaseOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      supplier_id: string;
      order_date?: string;
      expected_date?: string | null;
      warehouse_id?: string | null;
      required_date?: string | null;
      incoterm?: string | null;
      /** Devise de la commande (V126) ; vide = devise de la société. Les coûts des lignes sont alors en devise. */
      currency?: string | null;
      exchange_rate?: number | null;
      /** Nature (V188) : vide = proposée par la base (pays du fournisseur, devise). */
      supply_type?: "local" | "import" | null;
      total: number | string;
      tenant_id: string;
      created_by: string;
      lines: (PriceSnapshot & { description: string; quantity: number | string; unit_cost: string | number; requisition_line_id?: string | null; contract_line_id?: string | null; analytics?: LineAnalytics })[];
      analytics?: Record<string, string>;
    }) => {
      const { lines, analytics, ...header } = input;
      if (isApiEnabled()) return apiPost<any>(P + "/documents/PO", { ...header, analytics: analytics ?? null, lines });
      return saveDocumentDraft("PO", null, header.tenant_id, header, lines, analytics);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      qc.invalidateQueries({ queryKey: ["purchase-requisitions"] });
      invalidateStockPlanning(qc);
      toast.success(tr("procurement:messages.order_created"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}


// ── Goods Receipts ──────────────────────────────────────────────────────

export function useGoodsReceipts() {
  return useQuery({
    queryKey: ["goods-receipts"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${P}/goods-receipts`);
      return allPages<any>((from, to) => supabase
        .from("goods_receipts")
        .select("*, po:purchase_orders(po_number, supplier:suppliers(name)), lines:gr_lines(*, bin:warehouse_bins(code))")
        .order("created_at", { ascending: false }).order("id")
        .range(from, to));
    },
  });
}

export function useCreateGoodsReceipt() {
  const qc = useQueryClient();
  return useMutation({
    // En-tête puis lignes (V34) : la réception naît « en attente », reçoit ses lignes, puis se
    // valide si on le demande — la base refuse une réception créée d'emblée validée.
    mutationFn: async (input: {
      po_id: string;
      tenant_id: string;
      received_by: string;
      receipt_date?: string;
      /** V132 : dépôt de réception (par ex. magasin de consolidation à l'étranger). */
      warehouse_id?: string | null;
      complete?: boolean;
      lines: { po_line_id: string; item_id?: string; quantity_received: number; quantity_rejected?: number; bin_id?: string | null; entry_unit_id?: string | null; entry_quantity?: number }[];
    }) => {
      const { lines, complete, ...header } = input;
      if (lines.length === 0) throw new Error(tr("procurement:messages.receipt_have_least_one_line"));
      if (isApiEnabled()) return apiPost<any>(`${P}/goods-receipts`, { ...header, complete: !!complete, lines });
      // warehouse_id (V132) : colonne absente des types générés tant qu'ils ne sont pas régénérés.
      const { data, error } = await (supabase as any)
        .from("goods_receipts")
        .insert({ ...header, status: "pending" })
        .select()
        .single();
      if (error) throw error;

      const lineRows = lines.map((l) => ({
        gr_id: data.id,
        po_line_id: l.po_line_id,
        item_id: l.item_id || null,
        quantity_received: l.quantity_received,
        quantity_rejected: l.quantity_rejected || 0,
        bin_id: l.bin_id ?? null, entry_unit_id: l.entry_unit_id ?? null, entry_quantity: l.entry_quantity ?? null,
      }));
      const { error: lineErr } = await (supabase as any).from("gr_lines").insert(lineRows);
      if (lineErr) {
        // Pas de réception sans lignes : l'en-tête en attente est retiré.
        await supabase.from("goods_receipts").delete().eq("id", data.id);
        throw lineErr;
      }

      if (complete) {
        const { error: doneErr } = await supabase
          .from("goods_receipts")
          .update({ status: "completed" })
          .eq("id", data.id);
        if (doneErr) throw new Error(tr("procurement:messages.receipt_saved_as_pending_validation", { message: doneErr.message }));
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["goods-receipts"] });
      qc.invalidateQueries({ queryKey: ["purchase-followup"] });
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      qc.invalidateQueries({ queryKey: ["items"] });
      for (const key of INVENTORY_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] });
      toast.success(tr("procurement:messages.receipt_saved"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useCompleteGoodsReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiPost(`${P}/goods-receipts/${id}/complete`, {}); return; }
      const { data, error } = await supabase
        .from("goods_receipts")
        .update({ status: "completed" })
        .eq("id", id)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error(tr("procurement:messages.receipt_not_found_cannot_edited"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["goods-receipts"] });
      qc.invalidateQueries({ queryKey: ["purchase-followup"] });
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      qc.invalidateQueries({ queryKey: ["items"] });
      for (const key of INVENTORY_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] });
      toast.success(tr("procurement:messages.receipt_validated_stock_updated_order"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

// ── 3-Way Match ──────────────────────────────────────────────────────────

export type ThreeWayMatchRow = {
  po_id: string;
  tenant_id: string;
  po_number: string;
  order_date: string;
  po_status: string;
  supplier_name: string | null;
  po_total: number;
  gr_value: number;
  gr_qty: number;
  ap_value: number;
  ap_invoice_count: number;
  po_vs_gr_diff: number;
  gr_vs_ap_diff: number;
  match_status: "pending" | "matched" | "discrepancy";
};

export function useThreeWayMatch(filter?: "all" | "discrepancy" | "matched" | "pending") {
  return useQuery({
    queryKey: ["three-way-match", filter ?? "all"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<ThreeWayMatchRow[]>(`${P}/three-way-match?status=${filter ?? "all"}`);
      let q = supabase.from("three_way_match_view" as any).select("*").order("order_date", { ascending: false });
      if (filter && filter !== "all") q = q.eq("match_status", filter);
      const { data, error } = await readAll(q, "po_id");
      if (error) throw error;
      return (data ?? []) as unknown as ThreeWayMatchRow[];
    },
  });
}

export function useProcurementKpis() {
  return useQuery({
    queryKey: ["procurement-kpis"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>(`${P}/kpis`), error: null }
        : await supabase.from("procurement_kpis_view" as any).select("*").maybeSingle();
      if (error) throw error;
      return data as unknown as {
        pr_open: number; po_pending: number; gr_today: number;
        tw_discrepancies: number; po_value_mtd: number;
      } | null;
    },
  });
}

// ── Procurement Settings ─────────────────────────────────────────────────

export function useProcurementSettings() {
  return useQuery({
    queryKey: ["procurement-settings"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any>(`${P}/settings`);
      const { data, error } = await supabase.from("procurement_settings" as any).select("*").maybeSingle();
      if (error) throw error;
      return data as any;
    },
  });
}

export function useUpdateProcurementSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Record<string, any> & { id: string }) => {
      const { id, ...rest } = patch;
      if (isApiEnabled()) { await apiPatch(`${P}/settings/${id}`, rest); return; }
      const { data, error } = await (supabase as any).from("procurement_settings").update(rest).eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("procurement:messages.change_refused_edit_purchasing_settings"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["procurement-settings"] });
      invalidateStockPlanning(qc);
      qc.invalidateQueries({ queryKey: ["three-way-match"] });
      toast.success(tr("procurement:messages.settings_updated"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useProcurementThresholds(docType?: "PR" | "PO") {
  return useQuery({
    queryKey: ["procurement-thresholds", docType ?? "all"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${P}/thresholds${docType ? `?docType=${docType}` : ""}`);
      let q = supabase.from("procurement_approval_thresholds" as any).select("*").order("max_amount", { ascending: true, nullsFirst: false });
      if (docType) q = q.eq("doc_type", docType);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
}

// ── Approval queue ───────────────────────────────────────────────────────

export function useApprovalQueue(docType?: "PR" | "PO", status: string = "pending") {
  return useQuery({
    queryKey: ["procurement-approvals", docType ?? "all", status],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${P}/approvals?status=${status}${docType ? `&docType=${docType}` : ""}`);
      let q = supabase.from("procurement_approvals" as any).select("*").order("created_at", { ascending: false });
      if (docType) q = q.eq("doc_type", docType);
      if (status !== "all") q = q.eq("status", status);
      const { data, error } = await readAll(q);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
}

export function useApproveStep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, comment }: { id: string; comment?: string }) => {
      if (isApiEnabled()) { await apiPost(`${P}/approvals/${id}/approve`, { comment: comment ?? null }); return; }
      const { error } = await supabase.rpc("approve_procurement_step" as any, { _approval_id: id, _comment: comment ?? null });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["procurement-approvals"] });
      qc.invalidateQueries({ queryKey: ["purchase-requisitions"] });
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      invalidateStockPlanning(qc);
      toast.success(tr("procurement:messages.step_approved"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useRejectStep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, comment }: { id: string; comment: string }) => {
      if (isApiEnabled()) { await apiPost(`${P}/approvals/${id}/reject`, { comment }); return; }
      const { error } = await supabase.rpc("reject_procurement_step" as any, { _approval_id: id, _comment: comment });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["procurement-approvals"] });
      qc.invalidateQueries({ queryKey: ["purchase-requisitions"] });
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      invalidateStockPlanning(qc);
      toast.success(tr("procurement:messages.step_rejected"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

// ── Convert PR → PO ──────────────────────────────────────────────────────

export function useConvertPRToPO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ pr_id, supplier_id }: { pr_id: string; supplier_id: string }) => {
      if (isApiEnabled()) return apiPost<string>(`${P}/requisitions/${pr_id}/convert`, { supplier_id });
      const { data, error } = await supabase.rpc("convert_pr_to_po" as any, { _pr_id: pr_id, _supplier_id: supplier_id });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["purchase-requisitions"] });
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      invalidateStockPlanning(qc);
      toast.success(tr("procurement:messages.pr_converted_to_po"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

// ── 3WM decisions ────────────────────────────────────────────────────────

export function useRecordMatchDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ po_id, decision, reason }: { po_id: string; decision: "accepted" | "revision_requested"; reason: string }) => {
      if (isApiEnabled()) { await apiPost(`${P}/purchase-orders/${po_id}/match-decision`, { decision, reason }); return; }
      const { error } = await supabase.rpc("record_match_decision" as any, { _po_id: po_id, _decision: decision, _reason: reason });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["match-decisions"] });
      qc.invalidateQueries({ queryKey: ["three-way-match"] });
      toast.success(tr("procurement:messages.decision_saved"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useMatchDecisions(poId?: string) {
  return useQuery({
    queryKey: ["match-decisions", poId ?? "all"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${P}/match-decisions${poId ? `?poId=${poId}` : ""}`);
      let q = supabase.from("procurement_match_decisions" as any).select("*").order("created_at", { ascending: false });
      if (poId) q = q.eq("po_id", poId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
}

// ── SLA dashboard ────────────────────────────────────────────────────────

export function useProcurementSLA() {
  return useQuery({
    queryKey: ["procurement-sla"],
    queryFn: async () => {
      // La date de commande n'a pas d'heure : une commande du jour même donnerait un délai négatif. Un délai commence à zéro.
      const zero = (rows: any[]) => rows.map((r) => ({ ...r, ...Object.fromEntries(["pr_cycle_hours", "pr_to_po_hours", "po_to_gr_days", "gr_to_ap_days"].map((k) => [k, r[k] == null ? null : Math.max(0, Number(r[k]))])) }));
      if (isApiEnabled()) return zero(await apiGet<any[]>(`${P}/sla`));
      const { data, error } = await readAll(supabase.from("procurement_sla_view" as any).select("*").order("po_date", { ascending: false }), "po_id");
      if (error) throw error;
      return zero((data ?? []) as any[]);
    },
  });
}

/** Commande reçue dont la facture n'est pas encore soumise (V415) ; `overdue` suit le seuil « réception → facture » de la société. */
export interface ReceivedNotInvoiced {
  po_id: string; po_number: string; supplier_name: string | null; order_date: string; status: string; waiting_since: string;
  days_waiting: number; threshold_days: number; overdue: boolean; amount_to_invoice: number; invoices_in_entry: number;
}

export function useReceivedNotInvoiced() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["received-not-invoiced", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<ReceivedNotInvoiced[]>(`${P}/received-not-invoiced`);
      return allPages<ReceivedNotInvoiced>((from, to) => (supabase as any).from("purchase_received_not_invoiced_view").select("*")
        .eq("tenant_id", tenantId).order("waiting_since", { ascending: true }).order("po_id").range(from, to));
    },
  });
}

// ── Audit trail ──────────────────────────────────────────────────────────

export function useProcurementAudit(filters?: { dateFrom?: string; dateTo?: string; eventType?: string }) {
  return useQuery({
    queryKey: ["procurement-audit", filters],
    queryFn: async () => {
      if (isApiEnabled()) {
        const qs = new URLSearchParams({ eventType: filters?.eventType ?? "all", ...(filters?.dateFrom ? { dateFrom: filters.dateFrom } : {}), ...(filters?.dateTo ? { dateTo: filters.dateTo } : {}) });
        return apiGet<any[]>(`${P}/audit?${qs}`);
      }
      let q = supabase.from("procurement_audit_view" as any).select("*").order("event_at", { ascending: false });
      if (filters?.dateFrom) q = q.gte("event_at", filters.dateFrom);
      // Date de fin comprise : tout ce qui précède le lendemain.
      if (filters?.dateTo) q = q.lt("event_at", addDaysIso(filters.dateTo, 1));
      if (filters?.eventType && filters.eventType !== "all") q = q.eq("event_type", filters.eventType);
      const { data, error } = await readAll(q, "id", "event_type");
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
}

// ── Current user procurement permissions ─────────────────────────────────

export function useMyProcurementRoles() {
  // Droits dits par la base (my_access, V27), dans la société courante.
  const q = useMyAccess();
  const can = moduleCan(q.data, "procurement");
  return {
    ...q,
    data: q.data && {
      roles: q.data.roles,
      canApproveL1: can("approve_l1"),
      canApproveL2: can("approve_l2"),
      canApproveL3: can("approve_l3"),
      canConvert: can("convert"),
      can3WM: can("3wm"),
      // Saisie (V116) : demandes, commandes, réceptions.
      canRequisition: can("requisition"),
      canOrder: can("order"),
      canReceive: can("receive"),
    },
  };
}

// ── Procurement Role Management (admin) ──────────────────────────────────

export const PROCUREMENT_ROLES = lazyValue(() => ([
  { value: "procurement_l1", label: tr("procurement:messages.l1_level_1_approver") },
  { value: "procurement_l2", label: tr("procurement:messages.l2_level_2_approver") },
  { value: "procurement_l3", label: tr("procurement:messages.l3_level_3_approver") },
  { value: "procurement_controller", label: tr("procurement:messages.procurement_controller") },
  { value: "procurement_3wm_approver", label: tr("procurement:messages.three_way_matching_approver") },
] as const));

export function useTenantProcurementRoles() {
  return useTenantRoleMembers("tenant-procurement-roles", PROCUREMENT_ROLES.map((r) => r.value));
}

export function useAssignProcurementRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { target_user: string; role: string; action: "assign" | "revoke"; comment?: string }) => {
      if (isApiEnabled()) { await apiPost(`${P}/roles`, { target_user: input.target_user, role: input.role, action: input.action, comment: input.comment ?? null }); return; }
      const { error } = await supabase.rpc("assign_procurement_role" as any, {
        _target_user: input.target_user,
        _role: input.role,
        _action: input.action,
        _comment: input.comment ?? null,
      });
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["tenant-procurement-roles"] });
      qc.invalidateQueries({ queryKey: ["procurement-role-audit"] });
      // Droits de l'utilisateur (my_access, V27) et matrice de /settings : le rôle y est recopié.
      qc.invalidateQueries({ queryKey: ["my-access"] });
      qc.invalidateQueries({ queryKey: ["authorizations"] });
      toast.success(v.action === "assign" ? tr("procurement:messages.role_assigned") : tr("procurement:messages.role_revoked"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useProcurementRoleAudit() {
  return useQuery({
    queryKey: ["procurement-role-audit"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`${P}/role-audit`);
      const { data, error } = await supabase
        .from("procurement_role_audit" as any)
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
}


// ── Cycle de vie des pièces d'achat (V39) ───────────────────────────────
// Brouillon → soumis (file selon les seuils de la société) → approuvé niveau par niveau par des
// tiers habilités (useApproveStep / useRejectStep) → ou rejeté, de nouveau modifiable. Le statut
// ne change que par ces fonctions : la base refuse une mise à jour directe.

export type ProcurementDocType = "PR" | "PO";
const TABLE: Record<ProcurementDocType, string> = { PR: "purchase_requisitions", PO: "purchase_orders" };

function invalidateStockPlanning(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["stock-projection"] });
  qc.invalidateQueries({ queryKey: ["replenishment-rule-scope"] });
}

function invalidateProcurement(qc: ReturnType<typeof useQueryClient>) {
  invalidateStockPlanning(qc);
  qc.invalidateQueries({ queryKey: ["procurement-approvals"] });
  qc.invalidateQueries({ queryKey: ["purchase-requisitions"] });
  qc.invalidateQueries({ queryKey: ["purchase-orders"] });
  qc.invalidateQueries({ queryKey: ["purchase-followup"] });
  qc.invalidateQueries({ queryKey: ["document-analytics"] });
  qc.invalidateQueries({ queryKey: ["budget-status"] });
}

export function useSubmitProcurement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ docType, id }: { docType: ProcurementDocType; id: string }) => {
      if (isApiEnabled()) return apiPost<number>(`${P}/documents/${docType}/${id}/submit`, {});
      const { data, error } = await supabase.rpc("procurement_submit" as any, { _doc_type: docType, _doc_id: id });
      if (error) throw error;
      return data as number;
    },
    onSuccess: (levels) => {
      invalidateProcurement(qc);
      toast.success(tr("procurement:messages.submitted", { count: levels }));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useCancelProcurement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ docType, id, reason }: { docType: ProcurementDocType; id: string; reason: string }) => {
      if (isApiEnabled()) { await apiPost(`${P}/documents/${docType}/${id}/cancel`, { reason }); return; }
      const { error } = await supabase.rpc("procurement_cancel" as any, { _doc_type: docType, _doc_id: id, _reason: reason });
      if (error) throw error;
    },
    onSuccess: () => { invalidateProcurement(qc); toast.success(tr("procurement:messages.document_cancelled")); },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Solder le reliquat d'une commande (lignes choisies), ou le rouvrir (V618). */
export function usePurchaseRemainder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, id, reason, lineIds }: { action: "close" | "reopen"; id: string; reason: string; lineIds?: string[] }) => {
      if (isApiEnabled()) { await apiPost(`${P}/purchase-orders/${id}/${action}`, action === "close" ? { reason, line_ids: lineIds } : { reason }); return; }
      const { error } = await supabase.rpc(`${action}_purchase_order` as any, action === "close" ? { _po_id: id, _reason: reason, _line_ids: lineIds } : { _po_id: id, _reason: reason });
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      invalidateProcurement(qc);
      for (const k of ["procurement-report", "procurement-kpis", "three-way-match"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(tr(v.action === "close" ? "procurement:remainder.closed_done" : "procurement:remainder.reopened_done"));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Rappel en brouillon d'une pièce soumise, par son auteur (V615). */
export function useRecallProcurement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ docType, id }: { docType: ProcurementDocType; id: string }) => {
      if (isApiEnabled()) { await apiPost(`${P}/documents/${docType}/${id}/recall`, {}); return; }
      const { error } = await supabase.rpc("procurement_recall" as any, { _doc_type: docType, _doc_id: id });
      if (error) throw error;
    },
    onSuccess: () => { invalidateProcurement(qc); toast.success(tr("procurement:messages.document_recalled")); },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Suppression d'un brouillon ou d'une pièce rejetée (la base refuse au-delà). */
export function useDeleteProcurementDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ docType, id }: { docType: ProcurementDocType; id: string }) => {
      if (isApiEnabled()) { await apiDelete(`${P}/documents/${docType}/${id}`); return; }
      const { data, error } = await (supabase as any).from(TABLE[docType]).delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error(tr("procurement:shared.document_not_found_cannot_deleted"));
    },
    onSuccess: () => { invalidateProcurement(qc); toast.success(tr("procurement:messages.document_deleted")); },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Modification d'un brouillon ou d'une pièce rejetée : en-tête puis lignes remplacées. */
export function useUpdateProcurementDraft() {
  const qc = useQueryClient();
  const { data: tenant } = useTenantId();
  return useMutation({
    mutationFn: async (input: {
      docType: ProcurementDocType; id: string; header: Record<string, unknown>;
      lines: (PriceSnapshot & { id?: string; description: string; quantity: number | string; unitPrice: string | number; requisition_line_id?: string | null; contract_line_id?: string | null; analytics?: LineAnalytics })[];
      analytics?: Record<string, string>;
    }) => {
      const lines = input.lines.map((l) => ({
        ...priceSnapshot(l), description: l.description, quantity: l.quantity, analytics: l.analytics,
        ...(input.docType === "PR" ? { id: l.id, estimated_unit_cost: l.unitPrice } : { unit_cost: l.unitPrice, requisition_line_id: l.requisition_line_id, contract_line_id: l.contract_line_id }),
      }));
      if (isApiEnabled()) {
        await apiPut(P + "/documents/" + input.docType + "/" + input.id, { ...input.header, tenant_id: tenant, analytics: input.analytics ?? null, lines });
        return;
      }
      await saveDocumentDraft(input.docType, input.id, tenant, input.header, lines, input.analytics);
    },
    onSuccess: () => { invalidateProcurement(qc); toast.success(tr("procurement:messages.document_updated")); },
    onError: (e: any) => toast.error(e.message),
  });
}
