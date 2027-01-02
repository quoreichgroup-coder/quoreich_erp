import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPut, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { currentExercise, type BalanceRow, type GlDocumentSettings, type LedgerRow } from "@/lib/gl-books";
import { localIsoDate } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";

/* Éditions du grand livre (V157) : balance à six colonnes, grand livre par période, réglages d'impression. */

const db = supabase as any;
const num = <T extends Record<string, unknown>>(r: T, keys: string[]) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, Number(r[k]) || 0])) });

export function useGlBalance(from: string, to: string, withClosing: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-balance", tenantId, from, to, withClosing],
    enabled: !!tenantId && !!from && !!to && from <= to,
    queryFn: async (): Promise<BalanceRow[]> => {
      const rows = isApiEnabled()
        ? await apiGet<BalanceRow[]>(`/api/v1/gl/balance?from=${from}&to=${to}&withClosing=${withClosing}`)
        : await (async () => { const { data, error } = await readAll(db.rpc("gl_balance", { _from: from, _to: to, _with_closing: withClosing }), "code", "account_id"); if (error) throw error; return data; })();
      return rows.map((r) => num(r as any, ["opening_debit", "opening_credit", "period_debit", "period_credit", "closing_debit", "closing_credit"]) as BalanceRow);
    },
  });
}

export function useGlLedger(from: string, to: string, accountId: string | null, withClosing: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-ledger", tenantId, from, to, accountId, withClosing],
    enabled: !!tenantId && !!from && !!to && from <= to,
    queryFn: async (): Promise<LedgerRow[]> => {
      let rows: LedgerRow[];
      if (isApiEnabled()) {
        rows = await apiGet<LedgerRow[]>(`/api/v1/gl/general-ledger?from=${from}&to=${to}&withClosing=${withClosing}${accountId ? `&accountId=${accountId}` : ""}`);
      } else {
        // Toutes les pages : une fonction renvoyant un ensemble est plafonnée comme une table (1 000 lignes).
        rows = [];
        for (let start = 0; ; start += 1000) {
          const { data, error } = await db.rpc("gl_ledger", { _from: from, _to: to, _account_id: accountId, _with_closing: withClosing }).range(start, start + 999);
          if (error) throw error;
          rows.push(...(data ?? []));
          if (!data || data.length < 1000) break;
        }
      }
      return rows.map((r) => num(r as any, ["debit", "credit", "balance"]) as LedgerRow);
    },
  });
}

/** Exercice en cours, lu dans le calendrier fiscal (à défaut, mois d'ouverture de la société). */
export function useCurrentExercise() {
  const { data: tenantId } = useTenantId();
  const today = localIsoDate();
  return useQuery({
    queryKey: ["fiscal-calendar", "exercise", tenantId, today],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) {
        const c = await apiGet<{ fiscal_year_start?: number; fiscal_year?: { start_date: string; end_date: string } | null }>("/api/v1/gl/company");
        return currentExercise(today, c.fiscal_year, Number(c.fiscal_year_start) || 1);
      }
      const [year, tenant] = await Promise.all([
        db.from("fiscal_years").select("start_date, end_date").eq("tenant_id", tenantId).lte("start_date", today).gte("end_date", today).limit(1),
        db.from("tenants").select("fiscal_year_start").eq("id", tenantId).single(),
      ]);
      if (year.error ?? tenant.error) throw year.error ?? tenant.error;
      return currentExercise(today, year.data?.[0], Number(tenant.data?.fiscal_year_start) || 1);
    },
  });
}

export function useGlDocumentSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-document-settings", tenantId],
    enabled: !!tenantId,
    queryFn: async (): Promise<GlDocumentSettings> => {
      if (isApiEnabled()) return apiGet<GlDocumentSettings>("/api/v1/gl/document-settings");
      const { data, error } = await db.rpc("gl_document_setting").single();
      if (error) throw error;
      return data as GlDocumentSettings;
    },
  });
}

export function useSaveGlDocumentSettings() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (s: GlDocumentSettings) => {
      const row = { show_signatures: s.show_signatures, entry_signatures: s.entry_signatures, report_signatures: s.report_signatures, report_note: s.report_note };
      if (isApiEnabled()) return apiPut("/api/v1/gl/document-settings", row);
      const { data, error } = await db.from("gl_document_settings")
        .upsert({ tenant_id: tenantId, ...row, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      // La RLS refuse silencieusement : aucune ligne écrite = droit manquant.
      if (!data?.length) throw await catalogError("gl", () => tr("gl:messages.print_right"));
      return data;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["gl-document-settings"] }); withCatalog("gl", () => toast.success(tr("gl:messages.print_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}
