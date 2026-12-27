import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import type { StatementLine } from "@/lib/bank-statement";
import type { EntryLinePayload } from "@/lib/treasury-entry";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";

/* Relevés et rapprochement bancaire (V71, V515) : tout s'écrit par les fonctions de la base, groupes compris. */
const db = supabase as any;
const KEYS = ["bank-statements-v71", "statement-lines-v71", "bank-reconciliations-v71", "bank-transactions", "treasury-accounts", "treasury-recon-status", "bank-match-groups", "statement-rule-matches", "journal-entries", "gl-transactions", "gl-reconciliation", "treasury-close-issues"];
const invalidate = (qc: ReturnType<typeof useQueryClient>) => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); };

export type Statement = { id: string; period_start: string; period_end: string; opening_balance: number; closing_balance: number; file_name: string | null; status: string; created_at: string };
export type StatementRow = { id: string; line_no: number | null; line_date: string; description: string | null; amount: number; reference: string | null; matched_transaction_id: string | null;
  match_id: string | null; match: { method: "auto" | "manual" | "posted"; difference: number } | null };
export type Reconciliation = {
  id: string; period_start: string; period_end: string; book_balance: number; bank_balance: number; outstanding_receipts: number; outstanding_payments: number;
  unmatched_statement_lines: number; status: "draft" | "validated"; validated_at: string | null; reopened_at?: string | null; reopen_reason?: string | null;
};

export function useStatements(account: string | null) {
  return useQuery({
    queryKey: ["bank-statements-v71", account],
    enabled: !!account,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Statement[]>(`/api/v1/treasury/statements?accountId=${account}&status=imported`);
      const { data, error } = await db.from("bank_statements").select("*").eq("bank_account_id", account).eq("status", "imported").order("period_end", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Statement[];
    },
  });
}

export function useStatementRows(statement: string | null) {
  return useQuery({
    queryKey: ["statement-lines-v71", statement],
    enabled: !!statement,
    queryFn: async () => {
      const all: StatementRow[] = [];
      for (let from = 0; ; from += 1000) {
        if (isApiEnabled()) { all.push(...await apiGet<any[]>(`/api/v1/treasury/statements/${statement}/lines`)); break; }
        const { data, error } = await db.from("bank_statement_lines").select("id, line_no, line_date, description, amount, reference, matched_transaction_id, match_id, match:bank_matches(method, difference)")
          .eq("statement_id", statement).order("line_date").order("line_no").range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return all;
    },
  });
}

export function useReconciliationsFor(account: string | null) {
  return useQuery({
    queryKey: ["bank-reconciliations-v71", account],
    enabled: !!account,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Reconciliation[]>(`/api/v1/treasury/reconciliations?accountId=${account}`);
      const { data, error } = await db.from("bank_reconciliations").select("*").eq("bank_account_id", account).order("period_end", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Reconciliation[];
    },
  });
}

const rpc = async (name: string, args: Record<string, unknown>) => {
  if (isApiEnabled()) return apiPost<any>(`/api/v1/treasury/actions/${name}`, args);
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
};
function useRpc<V>(fn: (v: V) => Promise<unknown>, ok: (d: any) => string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (d) => { invalidate(qc); toast.success(ok(d)); }, onError: (e: Error) => toast.error(e.message) });
}

export const useImportStatement = () => useRpc((v: { account: string; fileName: string; from: string; to: string; opening: number; closing: number; lines: StatementLine[] }) =>
  rpc("import_bank_statement", { _account: v.account, _file_name: v.fileName, _period_start: v.from, _period_end: v.to, _opening: v.opening, _closing: v.closing, _lines: v.lines }),
  (d) => tr("treasury:reconciliation.imported", { lines: d?.lignes ?? 0, matched: d?.rapprochees ?? 0 }));
/** Tout le compte d'un geste : références, règlements groupés, écarts tolérés, règles d'affectation (V515). */
export const useAutoReconcile = () => useRpc((account: string) => rpc("auto_reconcile_account", { _account: account }),
  (r) => tr("treasury:matching.auto_done", { matched: r?.matched ?? 0, posted: r?.posted ?? 0, remaining: r?.remaining ?? 0 }));
export const useCancelStatement = () => useRpc((statement: string) => rpc("cancel_bank_statement", { _statement: statement }), () => tr("treasury:reconciliation.cancelled"));
export const usePostStatementLine = () => useRpc((v: { line: string; lines: EntryLinePayload[]; label: string }) =>
  rpc("post_statement_line_entry", { _line: v.line, _lines: v.lines, _description: v.label || null }), () => tr("treasury:reconciliation.line_posted"));
export const usePrepareReconciliation = () => useRpc((v: { account: string; date: string }) => rpc("prepare_bank_reconciliation", { _account: v.account, _date: v.date }), () => tr("treasury:reconciliation.computed"));
export const useValidateReconciliation = () => useRpc((id: string) => rpc("validate_bank_reconciliation", { _reconciliation: id }), () => tr("treasury:reconciliation.validated_done"));

export const useReopenReconciliation = () => useRpc((v: { id: string; reason: string }) => rpc("reopen_bank_reconciliation", { _reconciliation: v.id, _reason: v.reason }), () => tr("treasury:matching.reopened"));
/** Une ou plusieurs lignes face à un ou plusieurs mouvements ; l'écart toléré part sur le compte de la société. */
export const useMatchLines = () => useRpc((v: { lines: string[]; transactions: string[] }) => rpc("match_bank_lines", { _lines: v.lines, _transactions: v.transactions }), () => tr("treasury:reconciliation.line_matched"));
export const useUnmatchLine = () => useRpc((line: string) => rpc("unmatch_bank_line", { _line: line }), () => tr("treasury:reconciliation.unmatched_done"));

export type MatchGroup = { kind: "single" | "settlement" | "reference"; transaction_ids: string[]; transaction_date: string; description: string | null; reference: string | null; amount: number; difference: number; same_reference: boolean };
export function useMatchGroups(line: string | null) {
  return useQuery({
    queryKey: ["bank-match-groups", line],
    enabled: !!line,
    queryFn: async () => ((await rpc("suggest_bank_match_groups", { _line: line })) ?? []) as MatchGroup[],
  });
}
