import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiPost, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { AFTER_DECISION } from "@/hooks/use-journal-data";
import { tr } from "@/i18n";

export interface ManualPosting { entry_id: string; entry_number: string; outcome: "posted" | "submitted" | "refused"; code: string | null; message: string | null }

// Au-delà, le nuage coupe une requête trop longue.
const SLICE = 50;

/** V494 : comptabiliser des brouillons d'écritures manuelles ; au-dessus du seuil, l'écriture part en approbation. */
export function usePostManualEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const rows: ManualPosting[] = [];
      for (let i = 0; i < ids.length; i += SLICE) {
        const entries = ids.slice(i, i + SLICE);
        if (isApiEnabled()) { rows.push(...(await apiPost<ManualPosting[]>("/api/v1/gl/journal-entries/post", { entries }))); continue; }
        const { data, error } = await (supabase as any).rpc("post_manual_journal_entries", { _entries: entries });
        if (error) throw new Error(error.message);
        rows.push(...(data ?? []));
      }
      return rows;
    },
    onSuccess: (rows) => {
      const n = (o: ManualPosting["outcome"]) => rows.filter((r) => r.outcome === o).length;
      if (n("posted")) toast.success(tr("gl:entries.posted", { count: n("posted") }));
      if (n("submitted")) toast.info(tr("gl:entries.submitted", { count: n("submitted") }));
      if (n("refused")) toast.error(tr("gl:entries.refused", { count: n("refused") }), n("refused") === 1 ? { description: rows.find((r) => r.outcome === "refused")!.message } : undefined);
    },
    // Même après une panne en cours de route : les tranches déjà passées sont comptabilisées.
    onSettled: () => { for (const k of [...AFTER_DECISION, "gl-batches"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => { toast.error(e.message); },
  });
}
