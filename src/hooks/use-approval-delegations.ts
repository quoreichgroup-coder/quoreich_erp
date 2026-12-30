import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { withCatalog } from "@/lib/catalog-message";
import type { DelegatedApproval, DelegationKind } from "@/lib/approval-separation";

/** Délégation des approbations d'achat et de factures fournisseurs (V617) ; les règles sont dans la base. */
const BASE = "/api/v1/approval-delegations";
// Table et fonctions absentes des types générés.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface ApprovalDelegation {
  id: string; delegator_id: string; delegate_id: string; doc_types: DelegationKind[]; valid_from: string; valid_to: string;
  reason: string; created_by: string; created_at: string; revoked_at: string | null;
}
export interface NewDelegation { delegate_id: string; doc_types: DelegationKind[]; valid_from: string; valid_to: string; reason: string; delegator_id: string | null }
export interface DelegationSettings { enabled: boolean; max_days: number }

async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data as T;
}

/** Ce que l'utilisateur peut approuver aujourd'hui au nom d'autres personnes. */
export function useMyDelegatedApprovals() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["approval-delegations", "mine", tenantId], enabled: !!tenantId,
    queryFn: async () => (await (isApiEnabled() ? apiGet<DelegatedApproval[]>(`${BASE}/mine`) : rows<DelegatedApproval[]>(db.rpc("my_delegated_approvals")))) ?? [],
  });
}

export function useApprovalDelegations() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["approval-delegations", "list", tenantId], enabled: !!tenantId,
    queryFn: () => (isApiEnabled() ? apiGet<ApprovalDelegation[]>(BASE)
      : rows<ApprovalDelegation[]>(db.from("approval_delegations").select("*").order("created_at", { ascending: false }).order("id").limit(200))),
  });
}

/** Sans ligne en base, les réglages par défaut s'appliquent (autorisée, 90 jours). */
export function useDelegationSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["approval-delegations", "settings", tenantId], enabled: !!tenantId,
    queryFn: async (): Promise<DelegationSettings> => (await (isApiEnabled() ? apiGet<DelegationSettings | null>(`${BASE}/settings`)
      : rows<DelegationSettings | null>(db.from("approval_delegation_settings").select("enabled, max_days").maybeSingle()))) ?? { enabled: true, max_days: 90 },
  });
}

function useDelegationWrite<T>(run: (value: T) => Promise<unknown>, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["approval-delegations"] }); withCatalog("settings", () => toast.success(tr(message))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export const useCreateDelegation = () => useDelegationWrite<NewDelegation>((d) => (isApiEnabled() ? apiPost(BASE, d)
  : rows(db.rpc("create_approval_delegation", { _delegate_id: d.delegate_id, _doc_types: d.doc_types, _valid_from: d.valid_from, _valid_to: d.valid_to,
    _reason: d.reason, _delegator_id: d.delegator_id }))), "settings:approval_delegation.created");

export const useRevokeDelegation = () => useDelegationWrite<string>((id) => (isApiEnabled() ? apiPost(`${BASE}/${id}/revoke`, {})
  : rows(db.rpc("revoke_approval_delegation", { _id: id }))), "settings:approval_delegation.revoked");

export function useSaveDelegationSettings() {
  const { data: tenantId } = useTenantId();
  return useDelegationWrite<DelegationSettings>((s) => (isApiEnabled() ? apiPut(`${BASE}/settings`, s)
    : rows(db.from("approval_delegation_settings").upsert({ tenant_id: tenantId, ...s }))), "settings:approval_delegation.saved");
}
