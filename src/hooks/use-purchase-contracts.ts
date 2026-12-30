import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { moduleRpc } from "@/api/rpc";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { allPages } from "@/lib/all-pages";
import type { PurchaseContract, PurchaseContractEvent, PurchaseContractLine, PurchaseContractOrder, SupplierOpinion, SupplierScore } from "@/lib/purchase-contracts";

/*
 * Contrats fournisseurs et note des fournisseurs. Lecture : vues (nuage) ou routes /api/v1/procurement (site).
 * Écriture : uniquement les fonctions de la base.
 */
const db = supabase as any;
const P = "/api/v1/procurement";

async function check<T>(p: PromiseLike<{ data: unknown; error: any }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

export function usePurchaseContracts(enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["purchase-contracts", tenantId], enabled: Boolean(tenantId) && enabled,
    queryFn: () => isApiEnabled() ? apiGet<PurchaseContract[]>(`${P}/contracts`)
      : allPages<PurchaseContract>((from, to) => db.from("purchase_contract_usage").select("*").order("created_at", { ascending: false }).order("id").range(from, to)),
  });
}

export function usePurchaseContractLines(id: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["purchase-contract", tenantId, id, "lines"], enabled: Boolean(tenantId),
    queryFn: () => isApiEnabled() ? apiGet<PurchaseContractLine[]>(`${P}/contracts/${id}/lines`)
      : check<PurchaseContractLine[]>(db.from("purchase_contract_line_usage").select("*").eq("contract_id", id).order("line_no")),
  });
}

/** Journal avec le nom des personnes : la table ne garde que leur identifiant. */
async function cloudEvents(id: string): Promise<PurchaseContractEvent[]> {
  const rows = await check<(PurchaseContractEvent & { created_by: string })[]>(db.from("purchase_contract_events").select("*").eq("contract_id", id).order("id", { ascending: false }));
  if (!rows.length) return rows;
  const people = await check<{ id: string; full_name: string | null }[]>(db.from("profiles").select("id, full_name").in("id", [...new Set(rows.map((r) => r.created_by))]));
  return rows.map((r) => ({ ...r, author_name: people.find((p) => p.id === r.created_by)?.full_name ?? null }));
}

export function usePurchaseContractDetail(id: string) {
  const { data: tenantId } = useTenantId();
  const enabled = Boolean(tenantId);
  const read = <T,>(key: string, cloud: () => Promise<T[]>) => ({
    queryKey: ["purchase-contract", tenantId, id, key], enabled, queryFn: () => (isApiEnabled() ? apiGet<T[]>(`${P}/contracts/${id}/${key}`) : cloud()),
  });
  return {
    lines: usePurchaseContractLines(id),
    orders: useQuery(read<PurchaseContractOrder>("orders", () => check(db.from("purchase_contract_orders").select("*").eq("contract_id", id).order("order_date", { ascending: false })))),
    events: useQuery(read<PurchaseContractEvent>("events", () => cloudEvents(id))),
  };
}

export function useContractAction(name: "save" | "submit" | "decide" | "close" | "delete", success: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: Record<string, unknown>) => {
      const { data, error } = await moduleRpc("procurement/contracts", `purchase_contract_${name}`, args);
      if (error) throw new Error(error.message);
      return data as string | null;
    },
    onSuccess: () => {
      // L'approbation change aussi le prix proposé dans les pièces en cours de saisie.
      for (const key of ["purchase-contracts", "purchase-contract", "document-item-price"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success(success);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useSupplierScores(supplierId?: string, enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["supplier-scores", tenantId, supplierId ?? "all"], enabled: Boolean(tenantId) && enabled, retry: false,
    queryFn: () => isApiEnabled() ? apiGet<SupplierScore[]>(`${P}/supplier-scores${supplierId ? `?supplierId=${supplierId}` : ""}`)
      : check<SupplierScore[]>(db.rpc("purchase_supplier_scores", { _supplier: supplierId ?? null })),
  });
}

export function useSupplierOpinions(supplierId: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["supplier-opinions", tenantId, supplierId], enabled: Boolean(tenantId),
    queryFn: () => isApiEnabled() ? apiGet<SupplierOpinion[]>(`${P}/supplier-opinions?supplierId=${supplierId}`)
      : check<SupplierOpinion[]>(db.from("purchase_supplier_opinions").select("*").eq("supplier_id", supplierId).order("created_at", { ascending: false })),
  });
}

export function useAddSupplierOpinion(supplierId: string, success: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (o: { rating: number; comment: string | null }) => isApiEnabled() ? apiPost(`${P}/supplier-opinions`, { supplier_id: supplierId, ...o })
      : check(db.rpc("purchase_supplier_opinion_add", { _supplier: supplierId, _rating: o.rating, _comment: o.comment })),
    onSuccess: () => { for (const key of ["supplier-scores", "supplier-opinions"]) void qc.invalidateQueries({ queryKey: [key] }); toast.success(success); },
    onError: (e: Error) => toast.error(e.message),
  });
}
