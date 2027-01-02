import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AFTER_POSTING } from "@/hooks/use-journal-data";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import type { EntryImportRow } from "@/lib/gl-entry-import";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";

/*
 * V420 (WP32) — import d'écritures courantes. Préparer (accounting.import) ne comptabilise rien ;
 * valider (accounting.import_validate, une autre personne par défaut) crée une écriture manuelle par pièce.
 */
const db = supabase as any;

export interface GlEntryImport {
  id: string; file_name: string | null; status: "prepared" | "validated" | "cancelled";
  row_count: number; error_count: number; piece_count: number; total_debit: number; total_credit: number; blocking: string | null;
  created_by: string | null; created_at: string; validated_by: string | null; validated_at: string | null;
}
export interface GlEntryImportRow {
  id: string; row_no: number; piece: string | null; entry_date: string | null; label: string | null; account_code: string | null;
  debit: number; credit: number; status: "ok" | "error" | "ignored"; message: string | null; entry_id: string | null;
  /** V542 : journal choisi et sections analytiques du fichier, facultatifs. */
  journal_code?: string | null; sections?: string | null;
}

export function useGlEntryImports() {
  const { data: tenantId, isPending } = useTenantId();
  return useQuery({
    queryKey: ["gl-entry-imports", tenantId],
    enabled: !!tenantId && !isPending,
    retry: false,
    queryFn: async (): Promise<GlEntryImport[]> => {
      if (isApiEnabled()) return apiGet<GlEntryImport[]>("/api/v1/gl/entry-imports");
      const { data, error } = await db.from("gl_entry_imports").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useGlEntryImportRows(importId: string | null) {
  return useQuery({
    queryKey: ["gl-entry-import-rows", importId],
    enabled: !!importId,
    retry: false,
    queryFn: async (): Promise<GlEntryImportRow[]> => {
      if (isApiEnabled()) return apiGet<GlEntryImportRow[]>(`/api/v1/gl/entry-imports/${importId}/rows`);
      const { data, error } = await readAll(db.from("gl_entry_import_rows").select("*").eq("import_id", importId).order("row_no"));
      if (error) throw error;
      return data ?? [];
    },
  });
}

function refresh(qc: ReturnType<typeof useQueryClient>) {
  for (const k of ["gl-entry-imports", "gl-entry-import-rows", ...AFTER_POSTING]) {
    qc.invalidateQueries({ queryKey: [k] });
  }
}

export function usePrepareGlEntryImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { fileName: string; rows: EntryImportRow[] }): Promise<GlEntryImport> => {
      if (isApiEnabled()) return apiPost<GlEntryImport>("/api/v1/gl/entry-imports", { file_name: v.fileName, rows: v.rows });
      const { data, error } = await db.rpc("prepare_gl_entry_import", { _file_name: v.fileName, _rows: v.rows });
      if (error) throw error;
      return data;
    },
    onSuccess: (run) => {
      refresh(qc);
      if (run.blocking) withCatalog("gl", () => toast.warning(tr("gl:messages.import_blocked", { reason: run.blocking })));
      else withCatalog("gl", () => toast.success(tr("gl:messages.import_ready")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useDecideGlEntryImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "validate" | "cancel" }) => {
      if (isApiEnabled()) return apiPost<GlEntryImport>(`/api/v1/gl/entry-imports/${id}/${action}`, {});
      const fn = action === "validate" ? "validate_gl_entry_import" : "cancel_gl_entry_import";
      const { data, error } = await db.rpc(fn, { _import_id: id });
      if (error) throw error;
      return data;
    },
    onSuccess: (_d, v) => {
      refresh(qc);
      withCatalog("gl", () => toast.success(v.action === "validate" ? tr("gl:messages.entries_imported") : tr("gl:messages.import_cancelled")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}
