import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";

/*
 * V363 — lettrage manuel, partiel et délettrage tracé. Lectures en SECURITY INVOKER (RLS de la société),
 * écritures par letter_gl_lines / unletter_gl (droit accounting.lettering). Pas de nouvelle tentative automatique.
 */
const db = supabase as any;

export interface LetterableAccount { id: string; code: string; name: string; normal_balance: string }
export interface OpenItem {
  line_id: string; entry_id: string; piece_number: string | null; entry_date: string; description: string | null;
  debit: number; credit: number; lettering_id: string | null; lettering_code: string | null; lettering_kind: string | null; group_residual: number | null;
}
export interface LetteringProposal {
  debit_line_id: string; credit_line_id: string; amount: number; debit_date: string; credit_date: string;
  debit_piece: string | null; credit_piece: string | null; debit_label: string | null; credit_label: string | null;
}
export interface GlLettering {
  id: string; code: string; kind: "full" | "partial"; lettered_on: string; debit_total: number; credit_total: number; residual: number;
  note: string | null; created_at: string; ended_on: string | null; end_reason: "cancelled" | "merged" | null; cancel_reason: string | null;
}

/** `keys` : colonnes d'un ordre total, pour lire toutes les pages (Supabase coupe à 1 000 lignes). */
async function rows<T>(fn: string, args: Record<string, unknown>, path: string, ...keys: string[]): Promise<T[]> {
  if (isApiEnabled()) return apiGet<T[]>(path);
  const { data, error } = await readAll(db.rpc(fn, args), ...keys);
  if (error) throw error;
  return data;
}

export function useLetterableAccounts() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-letterable-accounts", tenantId], enabled: !!tenantId, retry: false,
    queryFn: () => rows<LetterableAccount>("gl_letterable_accounts", {}, "/api/v1/gl/lettering/accounts", "code", "id"),
  });
}

export function useOpenItems(accountId: string | null, asOf: string) {
  return useQuery({
    queryKey: ["gl-open-items", accountId, asOf], enabled: !!accountId, retry: false,
    queryFn: () => rows<OpenItem>("gl_open_items", { _account_id: accountId, _as_of: asOf || null },
      `/api/v1/gl/lettering/open-items?accountId=${accountId}${asOf ? `&asOf=${asOf}` : ""}`, "entry_date", "piece_number", "line_id"),
  });
}

export function useLetteringProposals(accountId: string | null) {
  return useQuery({
    queryKey: ["gl-lettering-proposals", accountId], enabled: !!accountId, retry: false,
    queryFn: () => rows<LetteringProposal>("gl_lettering_proposals", { _account_id: accountId }, `/api/v1/gl/lettering/proposals?accountId=${accountId}`, "debit_date", "amount", "debit_line_id", "credit_line_id"),
  });
}

export function useLetterings(accountId: string | null) {
  return useQuery({
    queryKey: ["gl-letterings", accountId], enabled: !!accountId, retry: false,
    queryFn: async (): Promise<GlLettering[]> => {
      if (isApiEnabled()) return apiGet<GlLettering[]>(`/api/v1/gl/letterings?accountId=${accountId}`);
      const { data, error } = await readAll(db.from("gl_letterings").select("*").eq("account_id", accountId).order("created_at", { ascending: false }));
      if (error) throw error;
      return data ?? [];
    },
  });
}

function refresh(qc: ReturnType<typeof useQueryClient>) {
  for (const k of ["gl-open-items", "gl-lettering-proposals", "gl-letterings"]) qc.invalidateQueries({ queryKey: [k] });
}

export function useLetterLines() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lineIds, note }: { lineIds: string[]; note?: string }): Promise<GlLettering> => {
      if (isApiEnabled()) return apiPost<GlLettering>("/api/v1/gl/letterings", { line_ids: lineIds, note: note ?? null });
      const { data, error } = await db.rpc("letter_gl_lines", { _line_ids: lineIds, _note: note ?? null });
      if (error) throw error;
      return data;
    },
    onSuccess: (g, v) => {
      refresh(qc);
      if (!v.note?.startsWith("Proposition")) {
        withCatalog("gl", () => toast.success(g.kind === "full" ? tr("gl:messages.matching_full", { code: g.code }) : tr("gl:messages.matching_partial", { code: g.code, residual: g.residual })));
      }
    },
    onError: (e: any) => toast.error(e.message),
  });
}

export function useUnletter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      if (isApiEnabled()) return apiPost<GlLettering>(`/api/v1/gl/letterings/${id}/cancel`, { reason });
      const { data, error } = await db.rpc("unletter_gl", { _lettering_id: id, _reason: reason });
      if (error) throw error;
      return data;
    },
    onSuccess: (g: GlLettering) => { refresh(qc); withCatalog("gl", () => toast.success(tr("gl:messages.matching_undone", { code: g.code }))); },
    onError: (e: any) => toast.error(e.message),
  });
}
