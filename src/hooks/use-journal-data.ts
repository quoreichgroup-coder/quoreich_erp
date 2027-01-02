import { readAll } from "@/lib/all-pages";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";
import { readEntries } from "@/hooks/use-gl-entry-list";
import { RECENT_LIMIT, scopeQuery, type EntryScope } from "@/lib/gl-entry-scope";

export interface JournalEntry {
  id: string;
  tenant_id: string;
  entry_number: string;
  /** V38 : journal (VT, AC, BQ, PA, OD) et numéro de pièce continu par journal et exercice. */
  journal_code?: string;
  piece_number?: string;
  entry_date: string;
  description: string | null;
  source: string;
  status: string;
  created_by: string;
  created_at: string;
  posted_at: string | null;
  posted_by: string | null;
  /** V361 : circuit d'approbation des écritures manuelles (NULL = aucun). */
  approval_status?: "submitted" | "approved" | "rejected" | null;
  submitted_by?: string | null;
  decided_by?: string | null;
  approval_comment?: string | null;
  entry_batch_id?: string | null;
  lines: JournalLine[];
}

export interface JournalLine {
  id: string;
  entry_id: string;
  account_id: string;
  description: string | null;
  debit: number;
  credit: number;
  cost_center: string | null;
  department: string | null;
  project: string | null;
  account?: { id: string; code: string; name: string };
}

/**
 * Écritures avec leurs lignes, de la plus récente à la plus ancienne. Sans portée : les plus récentes et toutes celles
 * qui restent à traiter, jamais toute la base ; les nombres exacts viennent de useGlEntrySummary.
 */
export function useJournalEntries(scope: EntryScope = { limit: RECENT_LIMIT }, enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    // La société est dans la clé : l'invalidation par préfixe ["journal-entries"] reste valable.
    queryKey: ["journal-entries", tenantId, scope],
    enabled: enabled && !!tenantId,
    queryFn: () => isApiEnabled() ? apiGet<JournalEntry[]>(`/api/v1/gl/journal-entries${scopeQuery(scope)}`)
      : readEntries<JournalEntry>(tenantId!, "*, lines:journal_lines(*, account:gl_accounts(id, code, name))", scope),
  });
}

export function useGLAccounts() {
  return useQuery({
    queryKey: ["gl-accounts"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/gl/accounts?activeOnly=true");
      const { data, error } = await readAll(supabase
        .from("gl_accounts")
        .select("id, code, name, account_type, is_active, is_header, posting_mode")
        .eq("is_active", true)
        .order("code"));
      if (error) throw error;
      return data || [];
    },
  });
}

export function useCreateJournalEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entry: {
      entry_number: string;
      entry_date: string;
      description: string;
      source: string;
      status: string;
      /** Clé de requête (V360) : une relance avec la même clé rend l'écriture déjà créée, sans doublon. */
      request_id?: string;
      /** Lot de saisie nommé (V495), facultatif. */
      entry_batch_id?: string | null;
      /** analytics : section par axe ({ axisId: valueId }), contrôlée à la comptabilisation (QG002). */
      lines: { account_id: string; description: string; debit: number; credit: number; analytics?: Record<string, string> }[];
    }) => {
      // Sur site comme dans le nuage : create_journal_entry fait brouillon, lignes, sections et
      // comptabilisation en une transaction. Un refus (équilibre, période, analytique, droit) n'en laisse rien ;
      // le formulaire garde la saisie pour correction.
      if (isApiEnabled()) return apiPost<any>("/api/v1/gl/journal-entries", entry);
      const lines = entry.lines.map(({ analytics, ...l }) => ({
        ...l,
        analytics: Object.fromEntries(Object.entries(analytics ?? {}).filter(([, valueId]) => Boolean(valueId))),
      }));
      const { data, error } = await (supabase as any).rpc("create_journal_entry", {
        _entry: { entry_number: entry.entry_number, entry_date: entry.entry_date, description: entry.description, entry_batch_id: entry.entry_batch_id ?? null },
        _lines: lines,
        _post: entry.status === "posted",
        _request_id: entry.request_id ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data: any) => {
      for (const k of [...AFTER_DECISION, "gl-batches"]) qc.invalidateQueries({ queryKey: [k] });
      withCatalog("gl", () => toast.success(data?.replayed ? tr("gl:messages.entry_replayed", { number: data.entry_number })
        : data?.approval_status === "submitted" ? tr("gl:messages.entry_number_submitted", { number: data.entry_number }) : tr("gl:messages.entry_created")));
    },
    onError: (err: any) => toast.error(err.message),
  });
}

/** Brouillon ouvert pour correction (V496) : `revision` fait refuser une correction faite sur une version dépassée. */
export interface JournalDraft {
  id: string; entry_number: string; piece_number: string; entry_date: string; description: string | null; source: string; status: string;
  approval_status: string | null; entry_batch_id: string | null; revision: number;
  lines: { account_id: string; description: string | null; debit: number; credit: number; cost_center: string | null; department: string | null; project: string | null;
    journal_line_analytics: { axis_id: string; value_id: string }[] }[];
}

/** Toujours relu à l'ouverture, jamais gardé : on corrige la version de la base. */
export function useJournalDraft(id: string | null) {
  return useQuery({
    queryKey: ["journal-draft", id],
    enabled: !!id,
    gcTime: 0,
    queryFn: async (): Promise<JournalDraft> => {
      if (isApiEnabled()) return apiGet<JournalDraft>(`/api/v1/gl/journal-entries/${id}`);
      const { data, error } = await (supabase as any).from("journal_entries")
        .select("id, entry_number, piece_number, entry_date, description, source, status, approval_status, entry_batch_id, revision,"
          + " lines:journal_lines(account_id, description, debit, credit, cost_center, department, project, journal_line_analytics(axis_id, value_id))")
        .eq("id", id).single();
      if (error) throw new Error(error.message);
      return data;
    },
  });
}

const refreshDrafts = (qc: ReturnType<typeof useQueryClient>) => { for (const k of [...AFTER_DECISION, "gl-batches"]) qc.invalidateQueries({ queryKey: [k] }); };

export function useUpdateJournalEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...entry }: { id: string; revision: number; entry_date: string; description: string; entry_batch_id: string | null; status: "draft" | "posted";
      lines: { account_id: string; description: string; debit: number; credit: number; analytics?: Record<string, string> }[] }) => {
      if (isApiEnabled()) return apiPut<any>(`/api/v1/gl/journal-entries/${id}`, entry);
      const { data, error } = await (supabase as any).rpc("update_journal_entry", {
        _id: id, _entry: { entry_date: entry.entry_date, description: entry.description, entry_batch_id: entry.entry_batch_id },
        _lines: entry.lines, _revision: entry.revision, _post: entry.status === "posted",
      });
      if (error) throw new Error(error.message);
      return data;
    },
    onSuccess: (data: any) => {
      refreshDrafts(qc);
      withCatalog("gl", () => toast.success(tr(data?.status === "posted" ? "gl:entries.draft_posted" : data?.approval_status === "submitted" ? "gl:entries.draft_submitted" : "gl:entries.draft_saved", { number: data?.piece_number })));
    },
    onError: (e: Error) => { toast.error(e.message); },
  });
}

export function useDeleteJournalEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (isApiEnabled()) return apiDelete<void>(`/api/v1/gl/journal-entries/${id}`);
      const { error } = await (supabase as any).rpc("delete_journal_entry", { _id: id });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { refreshDrafts(qc); withCatalog("gl", () => toast.success(tr("gl:entries.draft_deleted"))); },
    onError: (e: Error) => { toast.error(e.message); },
  });
}

/** V361 : soumettre un brouillon d'écriture manuelle à approbation. */
export function useSubmitJournalEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entryId: string) => {
      if (isApiEnabled()) return apiPost<any>(`/api/v1/gl/journal-entries/${entryId}/submit`, {});
      const { data, error } = await (supabase as any).rpc("submit_journal_entry", { _entry_id: entryId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["journal-entries"] }); withCatalog("gl", () => toast.success(tr("gl:messages.entry_submitted"))); },
    onError: (e: any) => toast.error(e.message),
  });
}

/** Listes et soldes à relire dès qu'une écriture entre au grand livre, en sort ou change. */
export const AFTER_POSTING = ["journal-entries", "gl-transactions", "gl-trial-balance", "account-balances", "gl-balance", "gl-ledger", "gl-ledger-detail", "gl-sig",
  "gl-periods", "gl-batches", "gl-close", "gl-open-items", "gl-lettering-proposals", "gl-findings", "gl-integrity", "gl-reconciliation"];
/** Décision d'approbation : l'écriture approuvée est comptabilisée. */
export const AFTER_DECISION = AFTER_POSTING;

/** V361 : décision d'une écriture, partagée par le détail et l'approbation groupée. */
export async function decideJournalEntry({ entryId, approve, comment }: { entryId: string; approve: boolean; comment?: string }) {
  if (isApiEnabled()) return apiPost<any>(`/api/v1/gl/journal-entries/${entryId}/decision`, { approve, comment: comment ?? null });
  const { data, error } = await (supabase as any).rpc("decide_journal_entry", { _entry_id: entryId, _approve: approve, _comment: comment ?? null });
  if (error) throw error;
  return data;
}

/** V361 : approuver (l'écriture est comptabilisée) ou rejeter avec motif ; jamais par l'auteur. */
export function useDecideJournalEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: decideJournalEntry,
    onSuccess: (_d, v) => {
      for (const k of AFTER_DECISION) qc.invalidateQueries({ queryKey: [k] });
      withCatalog("gl", () => toast.success(v.approve ? tr("gl:messages.entry_approved") : tr("gl:messages.entry_rejected")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}
