import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";

export interface AccountingJournal { code: string; label: string; sort_order?: number }

/**
 * Journaux de la société (V38 référence + V366 journaux propres, vue company_journals) :
 * la base est la seule source des codes et libellés, aucun journal n'est recopié dans le front.
 */
export function useAccountingJournals() {
  return useQuery({
    queryKey: ["accounting-journals"],
    // Les journaux de la société changent peu ; la création ou la désactivation invalide cette clé.
    staleTime: Infinity,
    queryFn: async (): Promise<AccountingJournal[]> => {
      if (isApiEnabled()) return (await apiGet<{ journals: AccountingJournal[] }>("/api/v1/gl/journals")).journals ?? [];
      const { data, error } = await (supabase as any).from("company_journals").select("code, label, sort_order").order("sort_order").order("code");
      if (error) throw error;
      return (data ?? []) as AccountingJournal[];
    },
  });
}
