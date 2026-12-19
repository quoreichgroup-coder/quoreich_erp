import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { toast } from "sonner";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";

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

export function useJournalEntries() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    // La société est dans la clé : l'invalidation par préfixe ["journal-entries"] reste valable.
    queryKey: ["journal-entries", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<JournalEntry[]>("/api/v1/gl/journal-entries");
      // Toutes les pages : PostgREST plafonne une réponse à 1 000 lignes, et les KPI, filtres
      // et exports de l'écran portent sur l'ensemble des écritures.
      const all: JournalEntry[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("journal_entries")
          .select("*, lines:journal_lines(*, account:gl_accounts(id, code, name))")
          .eq("tenant_id", tenantId!)
          .order("entry_date", { ascending: false })
          .order("id")
          .range(from, from + 999);
        if (error) throw error;
        all.push(...((data || []) as JournalEntry[]));
        if (!data || data.length < 1000) break;
      }
      return all;
    },
  });
}

export function useGLAccounts() {
  return useQuery({
    queryKey: ["gl-accounts"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/gl/accounts?activeOnly=true");
      const { data, error } = await supabase
        .from("gl_accounts")
        .select("id, code, name, account_type, is_active")
        .eq("is_active", true)
        .order("code");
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
        _entry: { entry_number: entry.entry_number, entry_date: entry.entry_date, description: entry.description },
        _lines: lines,
        _post: entry.status === "posted",
        _request_id: entry.request_id ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data: any) => {
      qc.invalidateQueries({ queryKey: ["journal-entries"] });
      toast.success(data?.replayed ? `Écriture ${data.entry_number} déjà enregistrée : aucun doublon créé` : "Écriture comptable créée");
    },
    onError: (err: any) => toast.error(err.message),
  });
}
