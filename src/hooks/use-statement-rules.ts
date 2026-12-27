import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { apiDelete, apiGet, apiPatch, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";

/*
 * Règles d'affectation des lignes de relevé (V176) : préconfigurées depuis le référentiel de la société, modifiables
 * avec le droit treasury.settings ; les lignes reconnues se comptabilisent d'un clic (post_statement_line).
 */
const db = supabase as any;

export type StatementRule = {
  id: string; keywords: string; direction: "in" | "out" | "any"; gl_account_id: string; tax_code_id?: string | null; label: string | null;
  priority: number; is_active: boolean; source: "preset" | "manual"; gl_account?: { code: string; name: string } | null;
};
export type RuleMatch = { line_id: string; rule_id: string; gl_account_id: string; label: string };

const rpc = async (name: string, args: Record<string, unknown> = {}) => {
  if (isApiEnabled()) return apiPost<any>(`/api/v1/treasury/actions/${name}`, args);
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
};

export function useStatementRules() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["statement-rules", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async (): Promise<StatementRule[]> => {
      if (isApiEnabled()) return apiGet<StatementRule[]>("/api/v1/treasury/statement-rules");
      const { data, error } = await db.from("bank_statement_rules").select("*, gl_account:gl_accounts!bank_statement_rules_gl_account_id_tenant_id_fkey(code, name)")
        .eq("tenant_id", tenantId).order("priority").order("created_at");
      if (error) throw error;
      return (data ?? []) as StatementRule[];
    },
  });
}

/** Installe une fois les règles préconfigurées (sans effet si déjà fait) ; appelé à l'ouverture des écrans concernés. */
export function useEnsureStatementRules(enabled: boolean) {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || !tenantId || done.current === tenantId) return;
    done.current = tenantId;
    rpc("ensure_bank_statement_rules").then((n) => {
      if (Number(n) > 0) {
        qc.invalidateQueries({ queryKey: ["statement-rules"] });
        qc.invalidateQueries({ queryKey: ["statement-rule-matches"] });
        toast.success(tr("treasury:reconciliation.rules_installed", { rules: n }), { description: tr("treasury:reconciliation.rules_check") });
      }
    }).catch(() => { /* droit absent ou module inactif : les règles restent simplement inexistantes */ });
  }, [enabled, tenantId, qc]);
}

export function useStatementRuleMatches(statement: string | null) {
  return useQuery({
    queryKey: ["statement-rule-matches", statement],
    enabled: !!statement,
    retry: false,
    queryFn: async (): Promise<RuleMatch[]> => {
      if (isApiEnabled()) return apiGet<RuleMatch[]>(`/api/v1/treasury/statements/${statement}/rule-matches`);
      const { data, error } = await db.rpc("bank_statement_rule_matches", { _statement: statement });
      if (error) throw error;
      return (data ?? []) as RuleMatch[];
    },
  });
}

const RECON_KEYS = ["bank-statements-v71", "statement-lines-v71", "bank-reconciliations-v71", "bank-transactions", "treasury-accounts", "treasury-recon-status", "statement-rule-matches"];

export function useApplyStatementRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (statement: string) => (await rpc("apply_bank_statement_rules", { _statement: statement })) as { posted: number; failed: { line_id: string; message: string }[] },
    onSuccess: (r) => {
      for (const k of RECON_KEYS) qc.invalidateQueries({ queryKey: [k] });
      if (r.failed?.length) toast.warning(tr("treasury:reconciliation.rules_partial", { posted: r.posted, refused: r.failed.length }), { description: r.failed[0].message });
      else toast.success(tr("treasury:reconciliation.rules_done", { posted: r.posted }));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useSaveStatementRule() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (r: Partial<StatementRule> & { keywords: string; gl_account_id: string }) => {
      const row = { keywords: r.keywords.trim(), direction: r.direction ?? "any", gl_account_id: r.gl_account_id, tax_code_id: r.tax_code_id || null, label: r.label?.trim() || null,
        priority: r.priority ?? 100, is_active: r.is_active ?? true };
      if (isApiEnabled()) { await (r.id ? apiPatch(`/api/v1/treasury/statement-rules/${r.id}`, row) : apiPost("/api/v1/treasury/statement-rules", row)); return; }
      const q = r.id ? db.from("bank_statement_rules").update(row).eq("id", r.id) : db.from("bank_statement_rules").insert({ ...row, tenant_id: tenantId, source: "manual" });
      const { data, error } = await q.select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("treasury:reconciliation.rules_refused"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["statement-rules"] }); qc.invalidateQueries({ queryKey: ["statement-rule-matches"] }); toast.success(tr("treasury:reconciliation.rule_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteStatementRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) { await apiDelete(`/api/v1/treasury/statement-rules/${id}`); return; }
      const { data, error } = await db.from("bank_statement_rules").delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("treasury:reconciliation.rules_refused"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["statement-rules"] }); qc.invalidateQueries({ queryKey: ["statement-rule-matches"] }); toast.success(tr("treasury:reconciliation.rule_deleted")); },
    onError: (e: Error) => toast.error(e.message),
  });
}
