import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";
import { lazyValue } from "@/i18n/lazy-value";

/*
 * V366 — journaux paramétrables : journaux de référence + journaux propres à la société (company_journals),
 * règles origine → journal (gl_journal_source_map). Écritures sous RLS, droit accounting.chart_admin.
 */
const db = supabase as any;

export type JournalKind = "sales" | "purchases" | "bank" | "cash" | "payroll" | "misc";
export const JOURNAL_KINDS: Record<JournalKind, string> = lazyValue(() => ({
  sales: tr("gl:labels.journal_sales"), purchases: tr("gl:labels.journal_purchases"), bank: tr("gl:labels.journal_bank"),
  cash: tr("gl:labels.journal_cash"), payroll: tr("gl:labels.journal_payroll"), misc: tr("gl:labels.journal_misc"),
}));
export interface CompanyJournal { code: string; label: string; kind: JournalKind | null; sort_order: number; is_reference: boolean; active: boolean }
export interface TenantJournal { id: string; code: string; label: string; kind: JournalKind; active: boolean; sort_order: number }
export interface JournalSource { source: string; module_label: string; default_journal: string; rule_journal: string | null }
export interface JournalCounter { journal_code: string; year: number; last_value: number }

const KEYS = ["gl-journals-numbering", "company-journals", "gl-journal-sources", "accounting-journals", "gl-batches"];

export function useCompanyJournals() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["company-journals", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<{ journals: CompanyJournal[]; counters: JournalCounter[]; own: TenantJournal[] }> => {
      if (isApiEnabled()) {
        const [r, own] = await Promise.all([apiGet<any>("/api/v1/gl/journals"), apiGet<TenantJournal[]>("/api/v1/gl/company-journals")]);
        return { journals: r.journals ?? [], counters: r.counters ?? [], own };
      }
      const [j, c, o] = await Promise.all([
        db.from("company_journals").select("*").order("sort_order").order("code"),
        db.from("journal_piece_counters").select("journal_code, year, last_value").eq("tenant_id", tenantId).order("year", { ascending: false }),
        db.from("tenant_journals").select("*").order("sort_order").order("code"),
      ]);
      for (const r of [j, c, o]) if (r.error) throw r.error;
      return { journals: j.data ?? [], counters: c.data ?? [], own: o.data ?? [] };
    },
  });
}

export function useJournalSources() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-journal-sources", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<JournalSource[]> => {
      if (isApiEnabled()) return apiGet<JournalSource[]>("/api/v1/gl/journal-sources");
      const { data, error } = await db.from("gl_journal_source_map").select("*").order("sort_order").order("source");
      if (error) throw error;
      return data ?? [];
    },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); };
}

export function useSaveTenantJournal() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ id, ...input }: Partial<TenantJournal> & { code?: string }) => {
      if (isApiEnabled()) return id ? apiPut(`/api/v1/gl/company-journals/${id}`, input) : apiPost("/api/v1/gl/company-journals", input);
      const tenant_id = await fetchTenantId();
      const q = id ? db.from("tenant_journals").update(input).eq("id", id) : db.from("tenant_journals").insert({ tenant_id, ...input });
      const { data, error } = await q.select("id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("gl", () => tr("gl:messages.journals_right"));
    },
    onSuccess: () => { invalidate(); withCatalog("gl", () => toast.success(tr("gl:messages.journal_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Journal vide = la règle est retirée et l'origine revient à son journal de référence. */
export function useSetJournalRule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ source, journal }: { source: string; journal: string }) => {
      if (isApiEnabled()) return apiPut(`/api/v1/gl/journal-sources/${encodeURIComponent(source)}`, { journal_code: journal });
      if (!journal) {
        const { error } = await db.from("gl_journal_source_rules").delete().eq("source", source);
        if (error) throw error;
        return;
      }
      const tenant_id = await fetchTenantId();
      const { data, error } = await db.from("gl_journal_source_rules")
        .upsert({ tenant_id, source, journal_code: journal }, { onConflict: "tenant_id,source" }).select("source");
      if (error) throw error;
      if (!data?.length) throw await catalogError("gl", () => tr("gl:messages.journal_rules_right"));
    },
    onSuccess: () => { invalidate(); withCatalog("gl", () => toast.success(tr("gl:messages.rule_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}
