import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { AFTER_POSTING } from "@/hooks/use-journal-data";
import type { Frequency, RecurringLine } from "@/lib/gl-recurring";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";

/*
 * V365 — écritures d'abonnement et extournes. Modèles : table sous RLS (droit accounting.recurring), validés par
 * la base. Exécution : run_gl_recurring_entries (simulation sans écriture, puis génération idempotente).
 */
const db = supabase as any;

export interface RecurringEntry {
  id: string; code: string; description: string; frequency: Frequency; day_of_month: number; start_date: string;
  end_date: string | null; auto_reverse: boolean; lines: RecurringLine[]; active: boolean; next_run_date: string | null;
}
export type RecurringInput = Omit<RecurringEntry, "id" | "next_run_date">;
export interface RecurringRun {
  id: string; template_id: string; code: string; run_date: string; entry_id: string; piece_number: string | null;
  reverse_on: string | null; reversal_entry_id: string | null; reversal_piece_number: string | null;
}
export interface RecurringResult {
  template_id: string; code: string; run_date: string; action: "generate" | "reverse" | "waiting";
  entry_id: string | null; piece_number: string | null; amount: number; message: string;
}

export function useRecurringEntries() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-recurring", "templates", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<RecurringEntry[]> => {
      if (isApiEnabled()) return apiGet<RecurringEntry[]>("/api/v1/gl/recurring-entries");
      const { data, error } = await readAll(db.from("gl_recurring_entries").select("*").order("code"));
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useRecurringRuns() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-recurring", "runs", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<RecurringRun[]> => {
      if (isApiEnabled()) return apiGet<RecurringRun[]>("/api/v1/gl/recurring-runs");
      const { data, error } = await readAll(db.from("gl_recurring_runs")
        .select("*, template:gl_recurring_entries(code), entry:journal_entries!gl_recurring_runs_entry_id_fkey(piece_number), reversal:journal_entries!gl_recurring_runs_reversal_entry_id_fkey(piece_number)")
        .order("run_date", { ascending: false }));
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, code: r.template?.code, piece_number: r.entry?.piece_number ?? null,
        reversal_piece_number: r.reversal?.piece_number ?? null }));
    },
  });
}

export function useSaveRecurringEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...input }: RecurringInput & { id?: string }) => {
      if (isApiEnabled()) return id ? apiPut(`/api/v1/gl/recurring-entries/${id}`, input) : apiPost("/api/v1/gl/recurring-entries", input);
      const tenant_id = await fetchTenantId();
      const q = id ? db.from("gl_recurring_entries").update(input).eq("id", id) : db.from("gl_recurring_entries").insert({ tenant_id, ...input });
      const { data, error } = await q.select("id");
      if (error) throw error;
      // La RLS filtre sans erreur : zéro ligne touchée = droit manquant.
      if (!data?.length) throw await catalogError("gl", () => tr("gl:messages.recurring_right"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["gl-recurring"] }); withCatalog("gl", () => toast.success(tr("gl:messages.template_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useRunRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ upTo, simulate }: { upTo: string; simulate: boolean }): Promise<RecurringResult[]> => {
      if (isApiEnabled()) return apiPost<RecurringResult[]>("/api/v1/gl/recurring-entries/run", { up_to: upTo, simulate });
      const { data, error } = await db.rpc("run_gl_recurring_entries", { _up_to: upTo, _simulate: simulate });
      if (error) throw error;
      return data ?? [];
    },
    onSuccess: (rows, { simulate }) => {
      if (simulate) return;
      for (const k of ["gl-recurring", ...AFTER_POSTING]) qc.invalidateQueries({ queryKey: [k] });
      const generated = rows.filter((r) => r.action === "generate").length;
      const reversed = rows.filter((r) => r.action === "reverse").length;
      withCatalog("gl", () => toast.success(tr("gl:messages.recurring_run", { generated, reversed })));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
