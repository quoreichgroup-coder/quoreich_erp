import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { supabase } from "@/integrations/supabase/client";
import { FREE_CODES, type CodeSettings } from "@/lib/account-code";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";

/* Numérotation des comptes généraux (V531 à V533) : longueur de la société, complément contrôlé d'un plan existant. */
export type CompletionRow = { account_id: string; old_code: string; new_code: string; name: string; action: "same" | "complete"; problem: string | null };
export type CodeCompletion = {
  id: string; target_length: number; reason: string; status: "simulated" | "applied" | "cancelled"; plan: CompletionRow[]; blocking: number;
  simulated_by: string | null; simulated_at: string; applied_by: string | null; applied_at: string | null;
};
export type AccountReference = { account_id: string; root: string; reference_code: string | null; reference_name: string | null };

const db = supabase as any;
export async function codeRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isApiEnabled()) return apiPost<T>(`/api/v1/gl/charts/actions/${name}`, args);
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data as T;
}

/** Sans réglage enregistré, la longueur est libre. */
export function useCodeSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-code-settings", tenantId],
    enabled: !!tenantId,
    queryFn: async (): Promise<CodeSettings> => {
      if (isApiEnabled()) return (await apiGet<CodeSettings | null>("/api/v1/gl/charts/code-settings")) ?? FREE_CODES;
      const { data, error } = await db.from("gl_account_code_settings").select("code_length, allow_letters").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return data ?? FREE_CODES;
    },
  });
}

export function useSaveCodeSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: CodeSettings) => codeRpc<void>("set_gl_account_code_settings", { _length: s.code_length, _allow_letters: s.allow_letters }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["gl-code-settings"] });
      qc.invalidateQueries({ queryKey: ["chart-issues"] });
      withCatalog("gl", () => toast.success(tr("gl:numbering.saved")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useCodeCompletions(enabled: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-code-completions", tenantId],
    enabled: !!tenantId && enabled,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<CodeCompletion[]>("/api/v1/gl/charts/code-completions");
      const { data, error } = await db.from("gl_code_completions").select("*").eq("tenant_id", tenantId).order("simulated_at", { ascending: false }).limit(30);
      if (error) throw error;
      return (data ?? []) as CodeCompletion[];
    },
  });
}

export function useCompletionAction<V>(name: string, args: (v: V) => Record<string, unknown>, ok: (d: any) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => codeRpc<any>(name, args(v)),
    // Un numéro de compte s'affiche dans tous les modules : tout ce qui est en mémoire est relu.
    onSuccess: (d) => { qc.invalidateQueries(); withCatalog("gl", () => toast.success(ok(d))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Racine et compte du référentiel de chaque compte. */
export function useAccountReferences() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-accounts", tenantId, "references"],
    enabled: !!tenantId,
    queryFn: async () => new Map((await codeRpc<AccountReference[]>("gl_account_references") ?? []).map((r) => [r.account_id, r])),
  });
}
