import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import type { OpeningRow } from "@/lib/gl-opening";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";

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
      const { data, error } = await readAll(db.from("gl_opening_import_rows").select("*").eq("import_id", importId).order("row_no"));
      if (error) throw error;
      return data ?? [];
    },
  });
}

function refresh(qc: ReturnType<typeof useQueryClient>) {
  for (const k of ["gl-opening-imports", "gl-opening-rows", "gl-opening-ap-concordance", "gl-opening-ar-concordance", "journal-entries", "gl-trial-balance", "account-balances"]) {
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
      if (run.blocking) withCatalog("gl", () => toast.warning(tr("gl:messages.opening_blocked", { reason: run.blocking })));
      else withCatalog("gl", () => toast.success(tr("gl:messages.opening_ready")));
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
    onSuccess: (d: any, v) => {
      refresh(qc);
      // V369 / V543 : en mode avertissement, la validation passe mais signale l'écart avec les factures reprises.
      const gaps = v.action !== "validate" ? [] : (["ap_concordance", "ar_concordance"] as const).flatMap((key) => {
        const c = d?.[key] as ApConcordance | undefined;
        return c && !c.concordant ? [{ key, gap: formatNumber(Number(c.gap) || 0) }] : [];
      });
      if (gaps.length) {
        withCatalog("gl", () => toast.warning(tr("gl:messages.opening_posted_gaps", {
          gaps: gaps.map(({ key, gap }) => key === "ap_concordance" ? tr("gl:messages.opening_gap_ap", { gap }) : tr("gl:messages.opening_gap_ar", { gap })).join(tr("gl:messages.opening_gap_join")),
        })));
        return;
      }
      withCatalog("gl", () => toast.success(v.action === "validate" ? tr("gl:messages.opening_posted") : tr("gl:messages.opening_cancelled")));
    },
    onError: (e: any) => toast.error(e.message),
  });
}

/* V369 / V543 — concordance du 401 et du 411 repris au grand livre avec les factures reprises (coordination C-1). */
export type ApConcordanceMode = "off" | "warn" | "block";
export interface ApConcordance {
  balance_date: string; mode: ApConcordanceMode; tolerance: number; gl_total: number; gap: number; concordant: boolean;
  accounts: { account_id: string | null; code: string; name: string; gl: number; ap?: number; ar?: number; invoices: number; gap: number }[];
  other_dates: { batch_number: string; cutoff_date: string; total: number }[];
}

export function useGlOpeningConcordance(kind: "ap" | "ar", balanceDate: string | null, importId: string | null) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: [`gl-opening-${kind}-concordance`, tenantId, balanceDate, importId],
    enabled: Boolean(tenantId && balanceDate),
    retry: false,
    queryFn: async (): Promise<ApConcordance> => {
      if (isApiEnabled()) {
        const q = importId ? `&importId=${importId}` : "";
        return apiGet<ApConcordance>(`/api/v1/gl/opening-${kind}-concordance?date=${balanceDate}${q}`);
      }
      const { data, error } = await db.rpc(`gl_opening_${kind}_concordance`, { _balance_date: balanceDate, _import_id: importId });
      if (error) throw error;
      return data as ApConcordance;
    },
  });
}

export function useGlOpeningSettings() {
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["gl-opening-settings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<{ ap_concordance: ApConcordanceMode; ar_concordance: ApConcordanceMode }> => {
      const rows = isApiEnabled()
        ? await apiGet<{ ap_concordance: ApConcordanceMode; ar_concordance?: ApConcordanceMode }[]>("/api/v1/gl/opening-settings")
        : await db.from("gl_opening_settings").select("ap_concordance, ar_concordance").then(({ data, error }: any) => { if (error) throw error; return data ?? []; });
      return { ap_concordance: rows[0]?.ap_concordance ?? "warn", ar_concordance: rows[0]?.ar_concordance ?? "warn" };
    },
  });
  const save = useMutation({
    mutationFn: async ({ kind, mode }: { kind: "ap" | "ar"; mode: ApConcordanceMode }) => {
      if (isApiEnabled()) return apiPut("/api/v1/gl/opening-settings", { [`${kind}_concordance`]: mode });
      const { data, error } = kind === "ar"
        ? await db.rpc("set_gl_opening_ar_concordance", { _ar_concordance: mode })
        : await db.rpc("set_gl_opening_settings", { _ap_concordance: mode });
      if (error) throw error;
      return data;
    },
    onSuccess: () => { for (const k of ["gl-opening-settings", "gl-opening-ap-concordance", "gl-opening-ar-concordance"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: any) => toast.error(e.message),
  });
  return { query, save };
}

/* V369 — contre-passation d'une reprise comptabilisée (même date), puis une nouvelle reprise est possible. */
export function useReverseGlOpening() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      if (isApiEnabled()) return apiPost<GlOpeningImport>(`/api/v1/gl/opening-imports/${id}/reverse`, { reason });
      const { data, error } = await db.rpc("reverse_gl_opening_import", { _import_id: id, _reason: reason });
      if (error) throw error;
      return data;
    },
    onSuccess: () => { refresh(qc); qc.invalidateQueries({ queryKey: ["gl-opening-reference"] }); withCatalog("gl", () => toast.success(tr("gl:messages.opening_reversed"))); },
    onError: (e: any) => toast.error(e.message),
  });
}
