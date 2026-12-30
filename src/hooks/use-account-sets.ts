import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import type { AccountSetKind } from "@/lib/account-sets";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";

/*
 * Jeux de comptes (V105) : par client, fournisseur ou article, le compte de certains rôles de
 * comptabilisation remplace le compte par défaut de la société. Écriture réservée au droit
 * « accounting.account_sets » (RLS) ; les comptes de bilan sont verrouillés par la base tant que des
 * postes ouverts les utilisent (QG026), sauf si le paramètre de verrouillage est désactivé.
 */
const db = supabase as any;

export interface AccountSetLine { role_code: string; gl_account_id: string }
export interface AccountSet {
  id: string; kind: AccountSetKind; code: string; name: string; is_active: boolean;
  lines: AccountSetLine[]; members: number;
}
export interface RoleKind { kind: AccountSetKind; role_code: string; control: boolean }

const MEMBER_TABLE: Record<AccountSetKind, string> = { customer: "customers", supplier: "suppliers", item: "items" };

/** Une mise à jour ou suppression filtrée en silence par la RLS est un refus. */
async function touched(data: unknown[] | null, what: () => string) {
  if (!data || data.length === 0) throw await catalogError("gl", () => tr("gl:messages.set_refused", { what: what() }));
}

export function useRoleKinds() {
  return useQuery({
    queryKey: ["posting-role-set-kinds"],
    staleTime: Infinity,
    queryFn: async (): Promise<RoleKind[]> => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/gl/charts/account-sets/roles");
      const { data, error } = await db.from("posting_role_set_kinds").select("kind, role_code, control").order("role_code");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useAccountSets(kind?: AccountSetKind) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["account-sets", tenantId, kind ?? "all"],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<AccountSet[]> => {
      if (isApiEnabled()) return (await apiGet<AccountSet[]>(`/api/v1/gl/charts/account-sets${kind ? `?kind=${kind}` : ""}`)).map((s) => ({ ...s, members: Number(s.members) }));
      let q = db.from("posting_account_sets").select("id, kind, code, name, is_active, lines:posting_account_set_lines(role_code, gl_account_id)")
        .eq("tenant_id", tenantId).order("code");
      if (kind) q = q.eq("kind", kind);
      const { data, error } = await q;
      if (error) throw error;
      const sets = (data ?? []) as Omit<AccountSet, "members">[];
      // Nombre de fiches rattachées, par type (une requête par type présent).
      const counts = new Map<string, number>();
      for (const k of [...new Set(sets.map((s) => s.kind))]) {
        const { data: m, error: e } = await db.from(MEMBER_TABLE[k]).select("account_set_id").eq("tenant_id", tenantId).not("account_set_id", "is", null);
        if (e) throw e;
        for (const r of m ?? []) counts.set(r.account_set_id, (counts.get(r.account_set_id) ?? 0) + 1);
      }
      return sets.map((s) => ({ ...s, lines: s.lines ?? [], members: counts.get(s.id) ?? 0 }));
    },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["account-sets"] });
}

export function useCreateAccountSet() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: { kind: AccountSetKind; code: string; name: string }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/gl/charts/account-sets", input); return; }
      const tenant_id = await fetchTenantId();
      const { error } = await db.from("posting_account_sets").insert({ tenant_id, ...input });
      if (error) throw error;
    },
    onSuccess: () => { invalidate(); withCatalog("gl", () => toast.success(tr("gl:account_sets.toast_created"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useUpdateAccountSet() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ id, ...patch }: { id: string; name?: string; is_active?: boolean }) => {
      if (isApiEnabled()) { await apiPatch(`/api/v1/gl/charts/account-sets/${id}`, patch); return; }
      const { data, error } = await db.from("posting_account_sets").update(patch).eq("id", id).select("id");
      if (error) throw error;
      await touched(data, () => tr("gl:messages.set_change"));
    },
    onSuccess: () => { invalidate(); withCatalog("gl", () => toast.success(tr("gl:account_sets.toast_updated"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteAccountSet() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`/api/v1/gl/charts/account-sets/${id}`); return; }
      const { data, error } = await db.from("posting_account_sets").delete().eq("id", id).select("id");
      if (error) throw /foreign key|violates/i.test(error.message) ? await catalogError("gl", () => tr("gl:messages.set_in_use")) : new Error(error.message);
      await touched(data, () => tr("gl:messages.set_deletion"));
    },
    onSuccess: () => { invalidate(); withCatalog("gl", () => toast.success(tr("gl:account_sets.toast_deleted"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Compte d'un rôle dans un jeu : `glAccountId` vide = le rôle reprend le compte par défaut de la société. */
export function useSetAccountSetLine() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ set, role, glAccountId }: { set: AccountSet; role: string; glAccountId: string | null }) => {
      const exists = set.lines.some((l) => l.role_code === role);
      if (isApiEnabled()) { if (glAccountId || exists) await apiPut(`/api/v1/gl/charts/account-sets/${set.id}/roles/${role}`, { gl_account_id: glAccountId || null }); return; }
      if (!glAccountId) {
        if (!exists) return;
        const { data, error } = await db.from("posting_account_set_lines").delete().eq("set_id", set.id).eq("role_code", role).select("role_code");
        if (error) throw error;
        await touched(data, () => tr("gl:messages.set_account_removal"));
        return;
      }
      if (exists) {
        const { data, error } = await db.from("posting_account_set_lines").update({ gl_account_id: glAccountId })
          .eq("set_id", set.id).eq("role_code", role).select("role_code");
        if (error) throw error;
        await touched(data, () => tr("gl:messages.set_account_change"));
      } else {
        const tenant_id = await fetchTenantId();
        const { error } = await db.from("posting_account_set_lines").insert({ set_id: set.id, tenant_id, kind: set.kind, role_code: role, gl_account_id: glAccountId });
        if (error) throw error;
      }
    },
    onSuccess: () => { invalidate(); withCatalog("gl", () => toast.success(tr("gl:account_sets.toast_line"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function usePostingLock() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["posting-settings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<boolean> => {
      if (isApiEnabled()) return (await apiGet<{ lock_control_accounts: boolean } | null>("/api/v1/gl/charts/posting-settings"))?.lock_control_accounts ?? true;
      const { data, error } = await db.from("posting_settings").select("lock_control_accounts").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return data?.lock_control_accounts ?? true;
    },
  });
}

export function useSetPostingLock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (on: boolean) => {
      if (isApiEnabled()) { await apiPut("/api/v1/gl/charts/posting-settings", { lock_control_accounts: on }); return; }
      const tenant_id = await fetchTenantId();
      const { data, error } = await db.from("posting_settings").upsert({ tenant_id, lock_control_accounts: on }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      await touched(data, () => tr("gl:messages.set_lock_setting"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["posting-settings"] }); withCatalog("gl", () => toast.success(tr("gl:account_sets.toast_setting"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}
