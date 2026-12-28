import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";

/*
 * V368 — déclaration de TVA préparée (G-13) : aperçu calculé par la base depuis les pièces, concordance avec les comptes
 * de TVA du grand livre, gel avec écriture de liquidation, annulation motivée, revérification.
 */
const db = supabase as any;

export interface VatReturnLine {
  side: "output" | "input"; origin: string; tax_code_id: string | null; tax_code: string | null; tax_name: string | null;
  rate: number | null; documents: number; base: number; vat: number;
}
export interface VatAccount { account_id: string; code: string; name: string; side: "output" | "input" | "mixed"; debit: number; credit: number; explained: number }
export interface VatUnexplained { entry_id: string; piece_number: string; entry_date: string; source: string; description: string; account_code: string; amount: number }
export interface VatReturnPreview {
  period_from: string; period_to: string; lines: VatReturnLine[];
  output_vat: number; input_vat: number; previous_credit: number; vat_due: number; credit_to_carry: number;
  gl: { output: number; input: number; net: number; explained_net: number; accounts: VatAccount[]; mixed_accounts: number };
  gap: number; tolerance: number; pending_documents: number; unexplained_entries: VatUnexplained[]; concordant: boolean;
}
export interface VatReturn {
  id: string; period_from: string; period_to: string; status: "frozen" | "cancelled";
  output_vat: number; input_vat: number; previous_credit: number; vat_due: number; credit_to_carry: number; gl_gap: number;
  sha256: string; note: string | null; settlement_entry_id: string | null; frozen_at: string; cancel_reason: string | null; cancelled_at: string | null;
}
export interface VatRecheck { sha256_ok: boolean; changed: boolean; stored_gl_net: number; current_gl_net: number }

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export function useVatReturnPreview(from: string, to: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-vat-preview", tenantId, from, to],
    enabled: Boolean(tenantId && from && to && from <= to),
    retry: false,
    queryFn: () => isApiEnabled()
      ? apiGet<VatReturnPreview>(`/api/v1/gl/vat-returns/preview?from=${from}&to=${to}`)
      : rpc<VatReturnPreview>("vat_return_preview", { _from: from, _to: to }),
  });
}

export function useVatReturns() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-vat-returns", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<VatReturn[]> => {
      if (isApiEnabled()) return apiGet<VatReturn[]>("/api/v1/gl/vat-returns");
      const { data, error } = await db.from("gl_vat_returns")
        .select("id, period_from, period_to, status, output_vat, input_vat, previous_credit, vat_due, credit_to_carry, gl_gap, sha256, note, settlement_entry_id, frozen_at, cancel_reason, cancelled_at")
        .order("period_to", { ascending: false }).order("frozen_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** TVA à l'encaissement en attente (V544), facture par facture. */
export interface VatDeferredItem {
  side: "output" | "input"; invoice_id: string; invoice_number: string; party: string; invoice_date: string;
  tax_code: string; account_code: string; vat_total: number; vat_due: number; vat_pending: number;
}
export function useVatDeferredItems() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-vat-deferred", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async () => (isApiEnabled()
      ? await apiGet<VatDeferredItem[] | null>("/api/v1/gl/vat-deferred")
      : await rpc<VatDeferredItem[] | null>("vat_deferred_items", {})) ?? [],
  });
}

export function useVatSettings() {
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["gl-vat-settings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<{ post_settlement: boolean }> => {
      const rows = isApiEnabled()
        ? await apiGet<{ post_settlement: boolean }[]>("/api/v1/gl/vat-settings")
        : await db.from("gl_vat_settings").select("post_settlement").then(({ data, error }: any) => { if (error) throw error; return data ?? []; });
      return { post_settlement: rows[0]?.post_settlement ?? true };
    },
  });
  const save = useMutation({
    mutationFn: (postSettlement: boolean) => isApiEnabled()
      ? apiPut("/api/v1/gl/vat-settings", { post_settlement: postSettlement })
      : rpc("set_vat_settings", { _post_settlement: postSettlement }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["gl-vat-settings"] }),
  });
  return { query, save };
}

function useInvalidateVat() {
  const qc = useQueryClient();
  return () => {
    for (const key of ["gl-vat-returns", "gl-vat-preview", "journal-entries", "gl-ledger-detail"]) qc.invalidateQueries({ queryKey: [key] });
  };
}

export function useFreezeVatReturn() {
  const invalidate = useInvalidateVat();
  return useMutation({
    mutationFn: ({ from, to, note }: { from: string; to: string; note: string | null }) => isApiEnabled()
      ? apiPost<VatReturn>("/api/v1/gl/vat-returns", { from, to, note })
      : rpc<VatReturn>("freeze_vat_return", { _from: from, _to: to, _note: note }),
    onSuccess: invalidate,
  });
}

export function useCancelVatReturn() {
  const invalidate = useInvalidateVat();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => isApiEnabled()
      ? apiPost<VatReturn>(`/api/v1/gl/vat-returns/${id}/cancel`, { reason })
      : rpc<VatReturn>("cancel_vat_return", { _id: id, _reason: reason }),
    onSuccess: invalidate,
  });
}

export function recheckVatReturn(id: string): Promise<VatRecheck> {
  return isApiEnabled() ? apiGet<VatRecheck>(`/api/v1/gl/vat-returns/${id}/recheck`) : rpc<VatRecheck>("vat_return_recheck", { _id: id });
}

/** Période proposée : le mois précédent, du premier au dernier jour (AAAA-MM-JJ). */
export function previousMonth(today = new Date()): { from: string; to: string } {
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  const last = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}
