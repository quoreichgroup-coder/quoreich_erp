import { tr } from "@/i18n";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiDelete, apiPatch, apiPost, isApiEnabled } from "@/api/client";

import { invalidateDocumentPrices } from "@/lib/inventory-cache";
import { useInventoryRows } from "@/hooks/use-inventory-read";

const P = "/api/v1/procurement";

/*
 * Réapprovisionnement (V54) : catalogue fournisseur et règles (écriture directe, droit
 * procurement.replenish contrôlé par la RLS), propositions (lecture seule, fonctions dédiées).
 */
const db = supabase as any;
const KEYS = ["supplier-items", "replenishment-rules", "replenishment-proposals", "stock-projection", "replenishment-rule-scope", "purchase-requisitions", "procurement-kpis"];
const invalidate = (qc: ReturnType<typeof useQueryClient>) => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); };
/** Une écriture filtrée par la RLS ne renvoie pas d'erreur : la signaler. */
const touched = (data: unknown[] | null) => {
  if (!data?.length) throw new Error(tr("inventory:replenishment.operation_refused_the_set_up_and"));
};

export function useSupplierItems() {
  return useInventoryRows<any>({
    key: "supplier-items", table: "supplier_items", endpoint: P + "/supplier-items",
    select: "*, unit_price_text:unit_price::text, min_order_qty_text:min_order_qty::text, order_multiple_text:order_multiple::text, purchase_unit:inventory_units(code), supplier:suppliers(name), item:items(code, name, unit)",
    order: [["created_at"], ["id"]],
  });
}

export function useSaveSupplierItem() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async ({ id, ...row }: { id?: string; [k: string]: unknown }) => {
      if (isApiEnabled()) { await (id ? apiPatch(`${P}/supplier-items/${id}`, row) : apiPost(`${P}/supplier-items`, row)); return; }
      const q = id ? db.from("supplier_items").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id)
        : db.from("supplier_items").insert({ ...row, tenant_id: tenantId });
      const { data, error } = await q.select("id");
      if (error) throw error;
      touched(data);
    },
    onSuccess: () => { void invalidateDocumentPrices(qc); invalidate(qc); toast.success(tr("inventory:replenishment.supplier_catalogue_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteSupplierItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`${P}/supplier-items/${id}`); return; }
      const { data, error } = await db.from("supplier_items").delete().eq("id", id).select("id");
      if (error) throw error;
      touched(data);
    },
    onSuccess: () => { void invalidateDocumentPrices(qc); invalidate(qc); toast.success(tr("inventory:replenishment.catalogue_line_deleted")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useReplenishmentRules() {
  return useInventoryRows<any>({
    key: "replenishment-rules", table: "item_replenishment_rules", endpoint: "/api/v1/inventory/replenishment-rules",
    select: "*, item:items(code, name, unit), warehouse:warehouses(code, name)",
    order: [["created_at"], ["id"]],
  });
}

export function useSaveReplenishmentRule() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async ({ id, ...row }: { id?: string; [k: string]: unknown }) => {
      if (isApiEnabled()) { await (id ? apiPatch(`${P}/replenishment-rules/${id}`, row) : apiPost(`${P}/replenishment-rules`, row)); return; }
      const q = id ? db.from("item_replenishment_rules").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id)
        : db.from("item_replenishment_rules").insert({ ...row, tenant_id: tenantId });
      const { data, error } = await q.select("id");
      if (error) throw error;
      touched(data);
    },
    onSuccess: () => { invalidate(qc); toast.success(tr("inventory:replenishment.replenishment_rule_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteReplenishmentRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`${P}/replenishment-rules/${id}`); return; }
      const { data, error } = await db.from("item_replenishment_rules").delete().eq("id", id).select("id");
      if (error) throw error;
      touched(data);
    },
    onSuccess: () => { invalidate(qc); toast.success(tr("inventory:replenishment.rule_deleted")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

type RuleProjection = {
  rule_id: string; item_id: string; warehouse_id: string | null;
  on_hand: number; available_on_hand: number; on_order: number; reserved: number; projected: number;
  available_scope: boolean; scope_conflict: boolean; overdue_on_order: number; on_order_production: number;
  procurement_mode: "purchased" | "manufactured" | "mixed"; item_status: string;
};

export function useStockProjection() {
  return useInventoryRows<RuleProjection>({
    key: "replenishment-rule-scope", table: "replenishment_rule_scope_view",
    endpoint: P + "/replenishment-rule-scope", order: [["rule_id"]],
  });
}

export function useReplenishmentProposals() {
  return useInventoryRows<any>({
    key: "replenishment-proposals", table: "replenishment_proposals", endpoint: P + "/replenishment-proposals",
    select: "*, unit_price_text:unit_price::text, item:items(code, name, unit), warehouse:warehouses(code, name), supplier:suppliers(name), requisition:purchase_requisitions(pr_number)",
    order: [["created_at", false], ["id"]],
  });
}

export function useResolveReplenishmentPrice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, amount, currency }: { id: string; amount: string; currency: string }) => {
      if (isApiEnabled()) {
        await apiPost(P + "/replenishment-proposals/" + id + "/price", { amount, currency });
        return;
      }
      const { error } = await db.rpc("resolve_replenishment_proposal_price", { _id: id, _amount: amount, _currency: currency });
      if (error) throw error;
    },
    onSuccess: () => { invalidate(qc); toast.success(tr("inventory:replenishment.estimate_confirmed")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useGenerateReplenishment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiPost<number>(`${P}/replenishment-proposals/generate`, {}), error: null }
        : await db.rpc("generate_replenishment_proposals");
      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (n) => { invalidate(qc); toast.success(n === 0 ? tr("inventory:replenishment.no_purchase_proposal_to_create") : tr("inventory:replenishment.n_proposals", { n })); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useConvertReplenishment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const { data, error } = isApiEnabled() ? { data: await apiPost<any>(`${P}/replenishment-proposals/convert`, { ids }), error: null }
        : await db.rpc("convert_replenishment_proposals", { _ids: ids });
      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (n) => { invalidate(qc); toast.success(tr("inventory:replenishment.n_requisitions", { n })); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDismissReplenishment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      if (isApiEnabled()) { await apiPost(`${P}/replenishment-proposals/${id}/dismiss`, { reason }); return; }
      const { error } = await db.rpc("dismiss_replenishment_proposal", { _id: id, _reason: reason });
      if (error) throw error;
    },
    onSuccess: () => { invalidate(qc); toast.success(tr("inventory:replenishment.proposal_dismissed")); },
    onError: (e: Error) => toast.error(e.message),
  });
}
