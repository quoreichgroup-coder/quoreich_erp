import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId, fetchTenantId } from "@/hooks/use-tenant";
import type { ColumnMap, ImportRow } from "@/lib/chart-import";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";

/* Import guidé du plan comptable (V65) : profils, exécutions, lignes contrôlées par la base. */
export type ImportProfile = { id: string; tenant_id: string | null; code: string; name: string; source: string; delimiter: string; column_map: ColumnMap; notes: string | null };
export type ImportRun = {
  id: string; file_name: string; status: "prepared" | "validated" | "cancelled"; created_by: string; created_at: string;
  validated_by: string | null; validated_at: string | null; cancel_reason: string | null; profile_id: string | null;
  summary: { lignes?: number; erreurs?: number; avertissements?: number; a_creer?: number; a_mettre_a_jour?: number; ignorees?: number; crees?: number; mis_a_jour?: number; rattaches?: number; roles_rattaches?: number };
};
export type ImportRunRow = {
  id: string; line_no: number; code: string | null; name: string | null; raw_type: string | null; account_type: string | null; parent_code: string | null;
  is_header: boolean; action: "create" | "update" | "skip"; status: "ok" | "warning" | "error"; messages: string[];
};
export type ImportSettings = { require_second_person: boolean; allow_label_updates: boolean; mapping_second_person: boolean; migration_second_person: boolean; remap_posting_roles: boolean };

const db = supabase as any;
const KEYS = ["chart-import-runs", "chart-import-rows", "gl-accounts", "gl-accounts-full", "chart-issues"];

export function useImportProfiles() {
  return useQuery({
    queryKey: ["import-profiles"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<ImportProfile[]>("/api/v1/gl/charts/import/profiles");
      const { data, error } = await db.from("import_profiles").select("*").order("tenant_id", { nullsFirst: true }).order("name");
      if (error) throw error;
      return (data ?? []) as ImportProfile[];
    },
  });
}

export function useImportRuns() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["chart-import-runs", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<ImportRun[]>("/api/v1/gl/charts/import/runs");
      const { data, error } = await db.from("chart_import_runs").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return (data ?? []) as ImportRun[];
    },
  });
}

export function useImportRows(runId: string | null) {
  return useQuery({
    queryKey: ["chart-import-rows", runId],
    enabled: !!runId,
    queryFn: async () => {
      const all: ImportRunRow[] = [];
      for (let from = 0; ; from += 1000) {
        if (isApiEnabled()) { all.push(...await apiGet<any[]>(`/api/v1/gl/charts/import/runs/${runId}/rows`)); break; }
        const { data, error } = await db.from("chart_import_rows").select("*").eq("run_id", runId).order("line_no").range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return all;
    },
  });
}

export function useImportSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["chart-import-settings", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return ((await apiGet<ImportSettings | null>("/api/v1/gl/charts/import/settings"))
        ?? { require_second_person: true, allow_label_updates: true, mapping_second_person: true, migration_second_person: true, remap_posting_roles: true }) as ImportSettings;
      const { data, error } = await db.from("chart_import_settings").select("require_second_person, allow_label_updates, mapping_second_person, migration_second_person, remap_posting_roles").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return (data ?? { require_second_person: true, allow_label_updates: true, mapping_second_person: true, migration_second_person: true, remap_posting_roles: true }) as ImportSettings;
    },
  });
}

function useRpc<V>(fn: (v: V) => Promise<unknown>, ok: (d: any) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (d) => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); withCatalog("gl", () => toast.success(ok(d))); },
    onError: (e: Error) => toast.error(e.message),
  });
}
const call = async (name: string, args: Record<string, unknown>) => {
  if (isApiEnabled()) return apiPost<any>(`/api/v1/gl/charts/actions/${name}`, args);
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
};

export const usePrepareImport = () => useRpc((v: { profileId: string | null; fileName: string; rows: ImportRow[] }) =>
  call("prepare_chart_import", { _profile_id: v.profileId, _file_name: v.fileName, _rows: v.rows }), () => tr("gl:messages.import_prepared"));
export const useUpdateImportRow = () => useRpc((v: { id: string; code: string; name: string; type: string | null; parent: string | null; header: boolean; skip: boolean }) =>
  call("update_chart_import_row", { _row_id: v.id, _code: v.code, _name: v.name, _type: v.type, _parent: v.parent, _header: v.header, _skip: v.skip }), () => tr("gl:messages.import_line_fixed"));
/* Correction groupée (V264) : un seul contrôle pour tout le lot (type imposé ou ligne ignorée). */
export type ImportRowChange = { id: string; type?: string | null; skip?: boolean };
export const useUpdateImportRows = () => useRpc((v: { runId: string; changes: ImportRowChange[] }) =>
  call("update_chart_import_rows", { _run: v.runId, _changes: v.changes }), (d) => tr("gl:messages.import_lines_fixed", { count: Number(d?.corrigees ?? 0) }));
export const useValidateImport = () => useRpc((runId: string) => call("validate_chart_import", { _run: runId }),
  (d) => tr("gl:messages.import_validated", { created: d?.crees ?? 0, updated: d?.mis_a_jour ?? 0, roles: d?.roles_rattaches ?? 0 }));
export const useCancelImport = () => useRpc((v: { runId: string; reason: string }) => call("cancel_chart_import", { _run: v.runId, _reason: v.reason }), () => tr("gl:messages.import_cancelled"));

export function useSaveImportSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (s: ImportSettings) => {
      const tenantId = await fetchTenantId();
      if (isApiEnabled()) { await apiPut("/api/v1/gl/charts/import/settings", s); return; }
      const { data, error } = await db.from("chart_import_settings").upsert({ tenant_id: tenantId, ...s, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("gl", () => tr("gl:messages.charts_admin_required"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["chart-import-settings"] }); withCatalog("gl", () => toast.success(tr("gl:messages.import_settings_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}
