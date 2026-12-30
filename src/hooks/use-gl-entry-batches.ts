import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPost, isApiEnabled } from "@/api/client";
import { AFTER_DECISION } from "@/hooks/use-journal-data";
import { useTenantId } from "@/hooks/use-tenant";
import { supabase } from "@/integrations/supabase/client";
import type { GlEntryBatch } from "@/lib/gl-entry-batches";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";

/* Lots de saisie des écritures manuelles (V495). La clé commence par « journal-entries » : toute écriture les rafraîchit. */
const KEY = ["journal-entries", "batches"];

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabase as any).rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export function useGlEntryBatches(enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: [...KEY, tenantId],
    enabled: enabled && !!tenantId,
    queryFn: async (): Promise<GlEntryBatch[]> => {
      if (isApiEnabled()) return apiGet<GlEntryBatch[]>("/api/v1/gl/entry-batches");
      const all: GlEntryBatch[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await (supabase as any).from("gl_entry_batch_summary").select("*")
          .order("created_at", { ascending: false }).order("batch_number", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) return all;
      }
    },
  });
}

const fail = (e: Error) => { toast.error(e.message); };

export function useCreateGlEntryBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (description: string) => {
      const row = isApiEnabled() ? await apiPost<GlEntryBatch | GlEntryBatch[]>("/api/v1/gl/entry-batches", { description })
        : await rpc<GlEntryBatch | GlEntryBatch[]>("create_gl_entry_batch", { _description: description });
      return Array.isArray(row) ? row[0] : row;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
    onError: fail,
  });
}

export function useDeleteGlEntryBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (batch: string) => isApiEnabled() ? apiDelete<void>(`/api/v1/gl/entry-batches/${batch}`) : rpc<void>("delete_gl_entry_batch", { _batch: batch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
    onError: fail,
  });
}

/** `batch` nul : les écritures sortent de leur lot. */
export function useMoveGlEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ entries, batch }: { entries: string[]; batch: string | null }) => isApiEnabled()
      ? apiPost<number>("/api/v1/gl/journal-entries/move", { entries, batch })
      : rpc<number>("move_journal_entries_to_batch", { _entries: entries, _batch: batch }),
    onSuccess: (_n, v) => {
      withCatalog("gl", () => toast.success(tr("gl:entry_batches.moved", { count: v.entries.length })));
      for (const k of AFTER_DECISION) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: fail,
  });
}
