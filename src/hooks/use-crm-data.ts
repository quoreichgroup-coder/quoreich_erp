import { useMemo } from "react";
import { useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { moduleCan, useMyAccess } from "@/hooks/use-my-access";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import type { CrmPerms, CrmRole } from "@/lib/crm-roles";
import type { CardTemplate } from "@/lib/card-design";
import { crmListHelpers, type CrmListKind, type CrmLists } from "@/lib/crm-lists";
import { ALL_CRM_ROLES } from "@/lib/crm-roles";
import { useTenantRoleMembers } from "@/hooks/use-role-members";
import { apiDelete, apiGet, apiPatch, apiPost, isApiEnabled } from "@/api/client";
import { moduleRpc } from "@/api/rpc";
import { allPages } from "@/lib/all-pages";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { tr } from "@/i18n";

export type CrmContact = {
  id: string;
  tenant_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  position: string | null;
  owner_id: string | null;
  /** Client de ce contact ; vide = prospect (V712). */
  customer_id: string | null;
  status: string;
  source: string | null;
  tags: string[];
  notes: string | null;
  anonymized_at: string | null;
  created_at: string;
  updated_at: string;
};

export type CrmOpportunity = {
  id: string;
  tenant_id: string;
  contact_id: string | null;
  customer_id: string | null;
  converted_quotation_id: string | null;
  conversion_link_verified: boolean;
  /** Numéro du registre commun, attribué par la base (V711). */
  opportunity_number: string;
  name: string;
  stage: string;
  /** Absent quand l'appelant ne peut pas lire le montant de cette affaire (décidé par la base, V621). */
  amount: number | null;
  amount_visible: boolean;
  /** Montant converti dans la devise de la société, au cours du jour ; absent si masqué ou sans cours. */
  base_amount: number | null;
  rate_missing: boolean;
  company_currency: string | null;
  owner_name: string | null;
  contact_name: string | null;
  customer_name: string | null;
  /** Motif choisi dans la liste de la société (V710) ; lost_reason en est la précision. */
  lost_reason_code: string | null;
  lost_reason: string | null;
  closed_at: string | null;
  created_by: string | null;
  currency: string;
  probability: number;
  expected_close_date: string | null;
  owner_id: string | null;
  status: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
};


export type CrmActivity = {
  id: string;
  tenant_id: string;
  opportunity_id: string | null;
  contact_id: string | null;
  type: string;
  subject: string;
  notes: string | null;
  due_at: string | null;
  completed_at: string | null;
  assigned_to: string | null;
  created_by: string | null;
  created_at: string;
};

export type CrmRoleAuditRow = {
  id: string;
  created_at: string;
  tenant_id: string;
  target_user_id: string;
  role: string;
  action: "grant" | "revoke";
  performed_by: string | null;
  reason: string | null;
};

// ───── Contacts ─────
export function useCrmContacts() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-contacts", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<CrmContact[]>("/api/v1/crm/contacts");
      const rows: unknown[] = [];
      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase.from("crm_contacts" as never).select("*").eq("tenant_id", tenantId!).order("created_at", { ascending: false }).order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const batch = data as unknown[] | null;
        rows.push(...(batch ?? []));
        if (!batch || batch.length < pageSize) break;
      }
      return rows as unknown as CrmContact[];
    },
  });
}

const CONTACT_FIELDS = ["full_name", "email", "phone", "company", "position", "owner_id", "customer_id", "status", "source", "tags", "notes"] as const;
export type ContactInput = Partial<Pick<CrmContact, (typeof CONTACT_FIELDS)[number] | "id">>;

/** Les règles d'accès filtrent sans erreur : moins de lignes que demandé est un refus. */
const touched = ({ data, error }: { data: unknown; error: unknown }, expected: number) => {
  if (error) throw error;
  if (((data as unknown[] | null)?.length ?? 0) < expected) throw new Error(tr("crm:messages.contact_refused"));
};

export function useUpsertContact() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: ContactInput) => {
      const { id } = input;
      const row = Object.fromEntries(CONTACT_FIELDS.filter((k) => input[k] !== undefined).map((k) => [k, input[k]]));
      if (isApiEnabled()) { await (id ? apiPatch(`/api/v1/crm/contacts/${id}`, row) : apiPost("/api/v1/crm/contacts", row)); return; }
      const table = supabase.from("crm_contacts" as never);
      if (id) touched(await table.update(row as never).eq("id", id).select("id"), 1);
      else touched(await table.insert({ ...row, tenant_id: tenantId! } as never).select("id"), 1);
    },
    onSuccess: (_d, input) => {
      refreshContacts(qc);
      // Rattacher un client ferme la proposition en attente.
      if (input.customer_id) qc.invalidateQueries({ queryKey: ["crm-customer-proposals"] });
      toast.success(tr("crm:messages.contact_saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Le nom du contact se lit aussi dans les affaires. */
const refreshContacts = (qc: QueryClient) => {
  for (const key of ["crm-contacts", "crm-opportunities"]) qc.invalidateQueries({ queryKey: [key] });
};

// ───── Clients (identifiant et nom) et propositions de client ─────
export type CrmCustomer = { id: string; name: string };

export function useCrmCustomers(enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-customers", tenantId],
    enabled: Boolean(tenantId) && enabled,
    queryFn: () => isApiEnabled() ? apiGet<CrmCustomer[]>("/api/v1/crm/customers")
      : allPages<CrmCustomer>((from, to) => supabase.from("customers").select("id,name").eq("tenant_id", tenantId!).order("name").order("id").range(from, to)),
  });
}

export type CustomerProposal = {
  id: string; contact_id: string; contact_name: string; name: string; email: string | null; phone: string | null; address: string | null;
  tax_id: string | null; note: string | null; proposed_by_name: string | null; proposed_at: string;
  /** Clients de la société au même nom, e-mail ou numéro fiscal. */
  matches: CrmCustomer[];
};
export type CustomerProposals = { defaults: { credit_limit: number; payment_terms: number; currency: string | null }; proposals: CustomerProposal[] };
const NO_PROPOSALS: CustomerProposals = { defaults: { credit_limit: 0, payment_terms: 30, currency: null }, proposals: [] };

export function useCustomerProposals() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-customer-proposals", tenantId],
    enabled: Boolean(tenantId),
    // Une réponse vide vaut « aucune proposition » : la page Contacts doit rester utilisable.
    queryFn: async () => (await crmCall<CustomerProposals | null>("crm_customer_proposals_read")) ?? NO_PROPOSALS,
  });
}

/** Opération sur les contacts ou les clients proposés : la base décide, puis tout ce qui en dépend est relu. */
function useContactAction<T>(run: (input: T) => Promise<unknown>, done: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => toast.success(tr(done)),
    onError: (e: Error) => toast.error(e.message),
    // Aussi après un refus : un collègue a pu passer avant.
    onSettled: () => {
      refreshContacts(qc);
      for (const key of ["crm-customer-proposals", "crm-customers", "customers", "crm-activities", "crm-reminders", "erp-alerts"]) qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

export type CustomerDraft = { name: string; email: string; phone: string; address: string; tax_id: string; note?: string };
export const useProposeCustomer = () => useContactAction(
  (i: { contactId: string; data: CustomerDraft }) => crmCall("crm_customer_propose", { _contact_id: i.contactId, _data: i.data }), "crm:messages.customer_proposed");

export type CustomerDecision = { id: string } & (
  | { decision: "create"; data: Record<string, unknown> } | { decision: "link"; customerId: string } | { decision: "reject"; reason: string });
export const useDecideCustomer = () => useContactAction((i: CustomerDecision) => crmCall("crm_customer_decide", {
  _id: i.id, _decision: i.decision, _data: i.decision === "create" ? i.data : {}, _customer_id: i.decision === "link" ? i.customerId : null,
  _reason: i.decision === "reject" ? i.reason : null,
}), "crm:messages.proposal_decided");

export const useMergeContacts = () => useContactAction(
  (i: { keep: string; others: string[] }) => crmCall("crm_contacts_merge", { _keep: i.keep, _others: i.others }), "crm:messages.contacts_merged");
export const useAnonymizeContact = () => useContactAction(
  (i: { id: string; reason: string }) => crmCall("crm_contact_anonymize", { _id: i.id, _reason: i.reason }), "crm:messages.contact_anonymized");

/** Nom d'un membre de la société ; jamais son identifiant technique. */
export function useMemberName() {
  const { data: profiles } = useTenantProfiles();
  return useMemo(() => {
    const names = new Map((profiles ?? []).map((p) => [p.id, p.full_name || tr("crm:team.unnamed")]));
    return (id: string | null | undefined) => !id ? "" : names.get(id) ?? (profiles ? tr("crm:team.former_member") : "");
  }, [profiles]);
}

export function useDeleteContact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`/api/v1/crm/contacts/${id}`); return; }
      const { error } = await supabase.from("crm_contacts" as never).delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-contacts"] });
      toast.success(tr("crm:messages.contact_deleted"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useBulkUpdateContacts() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: { ids: string[]; patch: Partial<Pick<CrmContact, "status" | "owner_id">> }) => {
      if (isApiEnabled()) { if (input.ids.length) await apiPost("/api/v1/crm/contacts/bulk-update", input); return; }
      if (!tenantId) throw new Error(tr("crm:messages.no_company"));
      if (input.ids.length === 0) return;
      touched(await supabase.from("crm_contacts" as never).update(input.patch as never).eq("tenant_id", tenantId).in("id", input.ids).select("id"), input.ids.length);
    },
    onSuccess: (_data, input) => {
      qc.invalidateQueries({ queryKey: ["crm-contacts"] });
      toast.success(tr("crm:messages.contacts_updated", { count: input.ids.length }));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useBulkDeleteContacts() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (isApiEnabled()) { if (ids.length) await apiPost("/api/v1/crm/contacts/bulk-delete", { ids }); return; }
      if (!tenantId) throw new Error(tr("crm:messages.no_company"));
      if (ids.length === 0) return;
      const { error } = await supabase.from("crm_contacts" as never).delete().eq("tenant_id", tenantId).in("id", ids);
      if (error) throw error;
    },
    onSuccess: (_data, ids) => {
      qc.invalidateQueries({ queryKey: ["crm-contacts"] });
      toast.success(tr("crm:messages.contacts_deleted", { count: ids.length }));
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

// ───── Opportunities ─────
const crmCall = async <T,>(name: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await moduleRpc("crm", name, args);
  if (error) throw error;
  return data as T;
};

/** Les affaires sont lues par une fonction : la base y masque les montants qui ne regardent pas l'appelant. */
export function useCrmOpportunities() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-opportunities", tenantId],
    enabled: !!tenantId,
    queryFn: async () => (await crmCall<CrmOpportunity[] | null>("crm_opportunities_read")) ?? [],
  });
}

const refreshOpportunities = (qc: QueryClient) => {
  for (const key of ["crm-opportunities", "crm-activities", "crm-stage-audit", "crm-opp-quote"]) qc.invalidateQueries({ queryKey: [key] });
};

/** Champs que l'écran peut écrire ; les autres (statut de clôture, devis lié, dates) sont tenus par la base. */
export type OpportunityInput = Partial<Pick<CrmOpportunity, "contact_id" | "customer_id" | "name" | "stage" | "amount" | "currency"
  | "probability" | "expected_close_date" | "owner_id" | "status" | "notes" | "lost_reason" | "lost_reason_code">> & { id?: string };

export function useUpsertOpportunity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: OpportunityInput) => crmCall<string>("crm_opportunity_save", { _data: input }),
    onSuccess: () => {
      refreshOpportunities(qc);
      toast.success(tr("crm:messages.opportunity_saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useUpdateOpportunityStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; stage: string; lost_reason_code?: string; lost_reason?: string }) => crmCall<string>("crm_opportunity_save", { _data: input }),
    onSuccess: () => refreshOpportunities(qc),
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useReopenOpportunity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; stage: string; reason: string }) =>
      crmCall<void>("crm_opportunity_reopen", { _id: input.id, _stage: input.stage, _reason: input.reason }),
    onSuccess: () => {
      refreshOpportunities(qc);
      toast.success(tr("crm:messages.opportunity_reopened"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ───── Réglages du module ─────
export type CrmSettings = {
  win_on_order: boolean;
  won_requires_quote: boolean;
  lost_reason_required: boolean;
  colleagues_visible: boolean;
  unique_contact_email: boolean;
  quote_validity_days: number;
  /** Cartes de visite (V714) : proposées, informations montrées, site de la société. */
  cards_enabled: boolean;
  card_fields: CardField[];
  card_website: string | null;
  card_template: CardTemplate;
  card_color: string;
};
export const CARD_FIELDS = ["position", "phone", "email", "address", "website"] as const;
export type CardField = (typeof CARD_FIELDS)[number];

export function useCrmSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-settings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () => crmCall<CrmSettings | null>("crm_settings_get"),
  });
}

export function useSaveCrmSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<CrmSettings>) => crmCall<CrmSettings>("crm_settings_save", { _data: input }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-settings"] });
      qc.invalidateQueries({ queryKey: ["crm-my-card"] });
      qc.invalidateQueries({ queryKey: ["crm-opportunities"] });
      toast.success(tr("crm:messages.settings_saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ───── Ma carte de visite (V714) ─────
/** Une information que la société ne montre pas est absente. */
export type MyCard = Partial<Record<CardField, string | null>> & {
  full_name: string | null;
  company: string;
  fields: CardField[];
  template: CardTemplate;
  color: string;
  logo: string | null;
  /** Faux : valeurs proposées par le système, à vérifier. */
  saved: boolean;
};

export function useMyCard() {
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  return useQuery({
    queryKey: ["crm-my-card", tenantId, user?.id],
    enabled: Boolean(tenantId && user),
    queryFn: () => crmCall<MyCard>("crm_card_read"),
  });
}

export function useSaveMyCard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<Record<CardField, string>>) => crmCall<MyCard>("crm_card_save", { _data: input }),
    onSuccess: () => {
      toast.success(tr("crm:cards.saved"));
      return qc.invalidateQueries({ queryKey: ["crm-my-card"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ───── Listes de la société (étapes, sources, motifs de perte, types d'activité) ─────
export function useCrmLists() {
  const { data: tenantId } = useTenantId();
  const { data: lists, isError, isPending } = useQuery({
    queryKey: ["crm-lists", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () => crmCall<CrmLists>("crm_lists_get"),
  });
  const helpers = useMemo(() => crmListHelpers(lists), [lists]);
  return { lists, isError, isPending, ...helpers };
}

export function useSaveCrmList() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { kind: CrmListKind; rows: Record<string, unknown>[]; seen: string }) =>
      crmCall<CrmLists>("crm_list_save", { _kind: input.kind, _rows: input.rows, _seen: input.seen }),
    onSuccess: () => toast.success(tr("crm:messages.list_saved")),
    onError: (e: Error) => toast.error(e.message),
    // Aussi après un refus : la liste a pu changer chez un collègue.
    onSettled: () => qc.invalidateQueries({ queryKey: ["crm-lists"] }),
  });
}

export function useDeleteOpportunity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`/api/v1/crm/opportunities/${id}`); return; }
      const { data, error } = await supabase.from("crm_opportunities" as never).delete().eq("id", id).select("id");
      if (error) throw error;
      // Les règles d'accès filtrent sans erreur : zéro ligne supprimée est un refus.
      if (!data?.length) throw new Error(tr("crm:messages.delete_refused"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-opportunities"] });
      toast.success(tr("crm:messages.opportunity_deleted"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ───── Activities ─────
export function useCrmActivities(opportunityId: string | null) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-activities", tenantId, opportunityId],
    enabled: Boolean(tenantId && opportunityId),
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/crm/activities?opportunityId=${opportunityId}`), error: null } : await supabase
        .from("crm_activities" as never)
        .select("*")
        .eq("tenant_id", tenantId!)
        .eq("opportunity_id", opportunityId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as CrmActivity[];
    },
  });
}

export function useCreateActivity() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (input: Partial<CrmActivity> & { subject: string }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/crm/activities", { ...input, assigned_to: input.assigned_to ?? user?.id ?? null }); return; }
      const payload = {
        ...input,
        tenant_id: tenantId!,
        assigned_to: input.assigned_to ?? user?.id ?? null,
        created_by: user?.id ?? null,
      } as Record<string, unknown>;
      const { error } = await supabase.from("crm_activities" as never).insert(payload as never);
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["crm-activities"] });
      toast.success(tr("crm:messages.activity_saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ───── Bulk actions on opportunities ─────
export function useBulkUpdateOpportunities() {
  const qc = useQueryClient();
  return useMutation({
    // Tout ou rien : la base refuse le lot entier si une affaire ne peut pas changer.
    mutationFn: async (input: {
      ids: string[];
      patch: Partial<Pick<CrmOpportunity, "stage" | "owner_id" | "status" | "probability" | "lost_reason" | "lost_reason_code">>;
    }) => input.ids.length ? crmCall<number>("crm_opportunities_bulk", { _ids: input.ids, _patch: input.patch }) : 0,
    onSuccess: (_d, v) => {
      refreshOpportunities(qc);
      toast.success(tr("crm:messages.opportunities_updated", { count: v.ids.length }));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ───── Bulk contact import ─────
export function useBulkInsertContacts() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (rows: Array<Partial<CrmContact> & { full_name: string }>) => {
      if (isApiEnabled()) return rows.length ? apiPost<{ inserted: number }>("/api/v1/crm/contacts/import", { rows }) : { inserted: 0 };
      if (rows.length === 0) return { inserted: 0 };
      const payload = rows.map((r) => ({ ...r, tenant_id: tenantId! })) as unknown as never;
      const { error } = await supabase.from("crm_contacts" as never).insert(payload);
      if (error) throw error;
      return { inserted: rows.length };
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["crm-contacts"] });
      toast.success(tr("crm:messages.contacts_imported", { count: r?.inserted ?? 0 }));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ───── Reminders (activities with due_at, tenant-wide) ─────
export function useCrmReminders() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-reminders", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/crm/activities?kind=reminders");
      const rows: unknown[] = [];
      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
          .from("crm_activities" as never)
          .select("*")
          .eq("tenant_id", tenantId!)
          .not("due_at", "is", null)
          .order("due_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const batch = data as unknown[] | null;
        rows.push(...(batch ?? []));
        if (!batch || batch.length < pageSize) break;
      }
      return rows as unknown as CrmActivity[];
    },
  });
}

export function useCompleteActivity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiPost(`/api/v1/crm/activities/${id}/complete`, {}); return; }
      const { error } = await supabase
        .from("crm_activities" as never)
        .update({ completed_at: new Date().toISOString() } as never)
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-reminders"] });
      qc.invalidateQueries({ queryKey: ["crm-activities"] });
      toast.success(tr("crm:messages.reminder_done"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ───── Stage-change audit (tenant-wide) ─────
export type CrmStageAuditRow = CrmActivity;
export function useCrmStageAudit() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-stage-audit", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/crm/activities?kind=stage-changes");
      const rows: unknown[] = [];
      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
          .from("crm_activities" as never)
          .select("*")
          .eq("tenant_id", tenantId!)
          .in("type", ["stage_change", "assignment"])
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
      }
      return rows as unknown as CrmStageAuditRow[];
    },
  });
}

// ───── RBAC ─────
export function useMyCrmRoles(): CrmPerms {
  // Droits dits par la base (my_access, V27 ; crm.settings depuis V620).
  const { data: access } = useMyAccess();
  const can = moduleCan(access, "crm");
  return {
    canView:            can("view"),
    canCreate:          can("create"),
    canEdit:            can("edit"),
    canDelete:          can("delete"),
    canApproveDiscount: can("approve_discount"),
    canConvert:         can("convert"),
    canExport:          can("export"),
    canViewSensitive:   can("view_sensitive"),
    canAudit:           can("audit"),
    canManageSettings:  can("settings"),
  };
}

export function useTenantCrmRoles() {
  return useTenantRoleMembers("tenant-crm-roles", ALL_CRM_ROLES);
}

export function useAssignCrmRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { target_user: string; role: CrmRole; action: "grant" | "revoke"; reason?: string }) => {
      const { error } = await moduleRpc("crm", "assign_crm_role", {
        p_target_user: input.target_user,
        p_role: input.role,
        p_action: input.action,
        p_reason: input.reason ?? null,
      } as never);
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["tenant-crm-roles"] });
      qc.invalidateQueries({ queryKey: ["crm-role-audit"] });
      // Droits de l'utilisateur (my_access, V27) et matrice de /settings : le rôle y est recopié.
      qc.invalidateQueries({ queryKey: ["my-access"] });
      qc.invalidateQueries({ queryKey: ["authorizations"] });
      toast.success(v.action === "grant" ? tr("crm:messages.role_granted") : tr("crm:messages.role_revoked"));
    },
    onError: (e: Error) => {
      const msg = e.message?.includes("SOD")
        ? tr("crm:messages.sod_conflict")
        : e.message?.includes("FORBIDDEN")
        ? tr("crm:messages.admins_only")
        : e.message || tr("crm:messages.role_error");
      toast.error(msg);
    },
  });
}

export function useCrmRoleAudit() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-role-audit", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/crm/role-audit");
      const rows: unknown[] = [];
      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
          .from("crm_role_audit" as never)
          .select("*")
          .eq("tenant_id", tenantId!)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
      }
      return rows as unknown as CrmRoleAuditRow[];
    },
  });
}

// ───── Conversion opportunité → devis ─────
export function useConvertOpportunityToQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { opportunityId: string; customerId?: string | null; validUntil?: string | null; lines?: Record<string, unknown>[] | null }) => {
      const { data, error } = await moduleRpc("crm", "convert_opportunity_to_quote", {
        _opp_id: input.opportunityId,
        _customer_id: input.customerId ?? null,
        _valid_until: input.validUntil ?? null,
        _lines: input.lines ?? null,
      } as never);
      if (error) throw error;
      return data as unknown as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-opportunities"] });
      qc.invalidateQueries({ queryKey: ["crm-activities"] });
      qc.invalidateQueries({ queryKey: ["quotations"] });
      // Le contact sans client vient de recevoir celui du devis (V712).
      qc.invalidateQueries({ queryKey: ["crm-contacts"] });
      qc.invalidateQueries({ queryKey: ["crm-customer-proposals"] });
      toast.success(tr("crm:messages.converted_to_quote"));
    },
    onError: (e: Error) => {
      const m = e.message || "";
      const msg =
        m.includes("opportunity_closed") ? tr("crm:messages.opportunity_closed") :
        m.includes("customer_required") ? tr("crm:messages.customer_required") :
        m.includes("customer_invalid_tenant") ? tr("crm:messages.customer_invalid") :
        m.includes("insufficient_role") ? tr("crm:messages.manager_only") :
        m.includes("valid_until_in_past") ? tr("crm:messages.valid_until_in_past") :
        m.includes("opportunity_not_found") ? tr("crm:messages.opportunity_not_found") :
        m || tr("crm:messages.conversion_failed");
      toast.error(msg);
    },
  });
}

// ───── Conversion devis → bon de commande ─────
export function useConvertQuoteToSo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (quoteId: string) => {
      const { data, error } = await moduleRpc("crm", "convert_quote_to_so", { _quote_id: quoteId } as never);
      if (error) throw error;
      return data as unknown as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quotations"] });
      qc.invalidateQueries({ queryKey: ["sales_orders"] });
      qc.invalidateQueries({ queryKey: ["crm-opp-so-ids"] });
      // Selon le réglage, la commande vient de gagner l'affaire.
      refreshOpportunities(qc);
      toast.success(tr("crm:messages.converted_to_order"));
    },
    onError: (e: Error) => {
      const m = e.message || "";
      const msg =
        m.includes("quote_status_invalid") ? tr("crm:messages.quote_status_invalid") :
        m.includes("insufficient_role") ? tr("crm:messages.sales_permission") :
        m.includes("quote_not_found") ? tr("crm:messages.quote_not_found") :
        m.includes("tenant_mismatch") ? tr("crm:messages.tenant_invalid") :
        m || tr("crm:messages.conversion_failed");
      toast.error(msg);
    },
  });
}

// ───── Audit export (CSV/PDF) ─────
export function useLogCrmExport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { opportunityId: string | null; format: "csv" | "pdf"; kind: string; recordId?: string | null }) => {
      const { error } = await moduleRpc("crm", "log_crm_export", {
        _opportunity_id: input.opportunityId,
        _format: input.format,
        _kind: input.kind,
        _record_id: input.recordId ?? null,
      } as never);
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["crm-activities"] });
      qc.invalidateQueries({ queryKey: ["crm-stage-audit"] });
    },
  });
}

// ───── Lecture devis liés à une opportunité ─────
export function useConvertedQuotationIds(quoteIds: string[]) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["crm-opp-so-ids", tenantId, [...quoteIds].sort().join(",")],
    enabled: Boolean(tenantId && quoteIds.length > 0),
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<{ quotation_id: string }[]>("/api/v1/crm/converted-quotations"), error: null } : await (supabase as any)
        .rpc("crm_converted_quotations").in("quotation_id", quoteIds);
      if (error) throw error;
      return new Set((data ?? []).map((r: { quotation_id: string }) => r.quotation_id));
    },
  });
}

export function useQuoteForOpportunity(opportunityId: string | null) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    enabled: Boolean(tenantId && opportunityId),
    queryKey: ["crm-opp-quote", tenantId, opportunityId],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any>(`/api/v1/crm/opportunities/${opportunityId}/quote`);
      const { data, error } = await supabase.rpc("crm_opportunity_quote" as never, { _opportunity_id: opportunityId } as never);
      if (error) throw error;
      return data;
    },
  });
}


