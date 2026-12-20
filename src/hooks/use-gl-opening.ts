import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import type { OpeningRow } from "@/lib/gl-opening";

/*
 * V362 — reprise des soldes d'ouverture. Préparer (accounting.import) ne comptabilise rien ;
 * valider (accounting.import_validate, une autre personne) passe UNE écriture « opening_balance ».
 * Toutes les règles sont dans la base ; l'écran affiche ses messages ligne par ligne.
 */
const db = supabase as any;

export interface GlOpeningImport {
  id: string; balance_date: string; file_name: string | null; status: "prepared" | "validated" | "cancelled";
  row_count: number; error_count: number; total_debit: number; total_credit: number; blocking: string | null;
  entry_id: string | null; created_by: string | null; created_at: string; validated_by: string | null; validated_at: string | null;
}
export interface GlOpeningRow {
  id: string; row_no: number; account_code: string | null; label: string | null; debit: number; credit: number;
  status: "ok" | "error" | "ignored"; message: string | null;
}

export function useGlOpeningImports() {
  const { data: tenantId, isPending } = useTenantId();
  return useQuery({
    queryKey: ["gl-opening-imports", tenantId],
    enabled: !!tenantId && !isPending,
    retry: false,
    queryFn: async (): Promise<GlOpeningImport[]> => {
      if (isApiEnabled()) return apiGet<GlOpeningImport[]>("/api/v1/gl/opening-imports");
      const { data, error } = await db.from("gl_opening_imports").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useGlOpeningRows(importId: string | null) {
  return useQuery({
    queryKey: ["gl-opening-rows", importId],
    enabled: !!importId,
    retry: false,
    queryFn: async (): Promise<GlOpeningRow[]> => {
      if (isApiEnabled()) return apiGet<GlOpeningRow[]>(`/api/v1/gl/opening-imports/${importId}/rows`);
      const { data, error } = await db.from("gl_opening_import_rows").select("*").eq("import_id", importId).order("row_no");
      if (error) throw error;
      return data ?? [];
    },
  });
}

function refresh(qc: ReturnType<typeof useQueryClient>) {
  for (const k of ["gl-opening-imports", "gl-opening-rows", "journal-entries", "gl-trial-balance", "account-balances"]) {
    qc.invalidateQueries({ queryKey: [k] });
  }
}

export function usePrepareGlOpening() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { balanceDate: string; fileName: string; rows: OpeningRow[] }): Promise<GlOpeningImport> => {
      if (isApiEnabled()) {
        return apiPost<GlOpeningImport>("/api/v1/gl/opening-imports", { balance_date: v.balanceDate, file_name: v.fileName, rows: v.rows });
      }
      const { data, error } = await db.rpc("prepare_gl_opening_import", { _balance_date: v.balanceDate, _file_name: v.fileName, _rows: v.rows });
      if (error) throw error;
      return data;
    },
    onSuccess: (run) => {
      refresh(qc);
      if (run.blocking) toast.warning(`Reprise préparée, non validable : ${run.blocking}`);
      else toast.success("Reprise préparée : une autre personne peut la valider");
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useDecideGlOpening() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "validate" | "cancel" }) => {
      if (isApiEnabled()) return apiPost<GlOpeningImport>(`/api/v1/gl/opening-imports/${id}/${action}`, {});
      const fn = action === "validate" ? "validate_gl_opening_import" : "cancel_gl_opening_import";
      const { data, error } = await db.rpc(fn, { _import_id: id });
      if (error) throw error;
      return data;
    },
    onSuccess: (_d, v) => {
      refresh(qc);
      toast.success(v.action === "validate" ? "Soldes d'ouverture comptabilisés" : "Reprise annulée");
    },
    onError: (e: any) => toast.error(e.message),
  });
}
