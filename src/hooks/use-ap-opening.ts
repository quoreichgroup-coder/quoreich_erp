/*
 * Reprise des dettes fournisseurs (V330, BL-PRC-11) et des créances clients (V543) : lots, factures reprises, reprise d'un fichier, annulation.
 * Nuage = fonctions Supabase ; sur site = routes /api/v1/{ap,ar}/opening-batches de l'API Java (même résultat).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { arOpeningPayload, type APOpeningRow, type OpeningKind } from "@/lib/ap-opening";

const sb = supabase as any;

/** Ce qui distingue les deux livres : route, tables, fonctions et lectures à rafraîchir. */
const LEDGERS = {
  ap: {
    route: "/api/v1/ap/opening-batches", batches: "ap_opening_batches", invoices: "ap_invoices", party: "suppliers",
    importFn: "import_ap_opening_balances", cancelFn: "cancel_ap_opening_batch", payload: (rows: APOpeningRow[]): unknown[] => rows,
    refresh: ["ap-invoices", "ap-aging", "ap-payable-ledger"],
  },
  ar: {
    route: "/api/v1/ar/opening-batches", batches: "ar_opening_batches", invoices: "ar_invoices", party: "customers",
    importFn: "import_ar_opening_balances", cancelFn: "cancel_ar_opening_batch", payload: arOpeningPayload,
    refresh: ["ar-invoices", "ar-aging", "ar-credit-exposure"],
  },
} as const;

export interface APOpeningBatch {
  id: string;
  batch_number: string;
  cutoff_date: string;
  file_name: string | null;
  status: "imported" | "cancelled";
  item_count: number;
  total_amount: number;
  outstanding: number;
  created_at: string;
  cancelled_at: string | null;
  cancel_reason: string | null;
}

export interface APOpeningInvoice {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  total: number;
  amount_paid: number;
  status: string;
  opening_original_total: number | null;
  /** Fournisseur ou client, selon le livre. */
  party_name: string;
}

export interface APOpeningResult {
  ok: boolean;
  batch_id: string | null;
  created: number;
  skipped: number;
  total?: number;
  anomalies: { line: number; message: string }[];
}

// PostgREST plafonne une réponse (1 000 lignes sur Supabase) : un lot peut compter 2 000 factures.
async function allPages<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const size = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await build(from, from + size - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < size) return out;
  }
}

function useOpeningBatches(kind: OpeningKind) {
  const l = LEDGERS[kind];
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: [`${kind}-opening-batches`, tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<APOpeningBatch[]> => {
      if (isApiEnabled()) return apiGet<APOpeningBatch[]>(l.route);
      const { data, error } = await sb.from(l.batches).select("*").order("created_at", { ascending: false });
      if (error) throw error;
      const batches = (data || []) as Omit<APOpeningBatch, "outstanding">[];
      if (!batches.length) return [];
      const inv = await allPages<any>((from, to) => sb.from(l.invoices).select("id, opening_batch_id, total, amount_paid")
        .in("opening_batch_id", batches.map((b) => b.id)).order("id").range(from, to));
      const open = new Map<string, number>();
      for (const i of inv) open.set(i.opening_batch_id, (open.get(i.opening_batch_id) ?? 0) + Number(i.total) - Number(i.amount_paid));
      return batches.map((b) => ({ ...b, outstanding: Math.round((open.get(b.id) ?? 0) * 100) / 100 }));
    },
  });
}

function useOpeningBatchInvoices(kind: OpeningKind, batchId: string | null) {
  const l = LEDGERS[kind];
  return useQuery({
    queryKey: [`${kind}-opening-batch-invoices`, batchId],
    enabled: Boolean(batchId),
    retry: false,
    queryFn: async (): Promise<APOpeningInvoice[]> => {
      if (isApiEnabled()) {
        const rows = await apiGet<(APOpeningInvoice & { supplier_name?: string; customer_name?: string })[]>(`${l.route}/${batchId}/invoices`);
        return rows.map((r) => ({ ...r, party_name: r.supplier_name ?? r.customer_name ?? "" }));
      }
      const data = await allPages<any>((from, to) => sb.from(l.invoices)
        .select(`id, invoice_number, invoice_date, due_date, total, amount_paid, status, opening_original_total, party:${l.party}(name)`)
        .eq("opening_batch_id", batchId).order("due_date").order("id").range(from, to));
      return data.map((r: any) => ({ ...r, party_name: r.party?.name ?? "" }))
        .sort((a: APOpeningInvoice, b: APOpeningInvoice) => a.party_name.localeCompare(b.party_name, "fr"));
    },
  });
}

function invalidate(qc: ReturnType<typeof useQueryClient>, kind: OpeningKind) {
  for (const key of [`${kind}-opening-batches`, `${kind}-opening-batch-invoices`, ...LEDGERS[kind].refresh, `gl-opening-${kind}-concordance`, "gl-opening-reference"]) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

function useImportOpening(kind: OpeningKind) {
  const l = LEDGERS[kind];
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { cutoffDate: string; fileName: string; rows: APOpeningRow[] }): Promise<APOpeningResult> => {
      if (isApiEnabled()) return apiPost<APOpeningResult>(l.route, { cutoff_date: v.cutoffDate, file_name: v.fileName, rows: l.payload(v.rows) });
      const { data, error } = await sb.rpc(l.importFn, { _cutoff: v.cutoffDate, _file_name: v.fileName, _rows: l.payload(v.rows) });
      if (error) throw error;
      return data as APOpeningResult;
    },
    onSuccess: (r) => { if (r.ok && r.created > 0) invalidate(qc, kind); },
  });
}

function useCancelOpeningBatch(kind: OpeningKind) {
  const l = LEDGERS[kind];
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { batchId: string; reason: string }) => {
      if (isApiEnabled()) return apiPost(`${l.route}/${v.batchId}/cancellation`, { reason: v.reason });
      const { data, error } = await sb.rpc(l.cancelFn, { _batch_id: v.batchId, _reason: v.reason });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidate(qc, kind),
  });
}

export const useAPOpeningBatches = () => useOpeningBatches("ap");
export const useAROpeningBatches = () => useOpeningBatches("ar");
export const useAPOpeningBatchInvoices = (batchId: string | null) => useOpeningBatchInvoices("ap", batchId);
export const useAROpeningBatchInvoices = (batchId: string | null) => useOpeningBatchInvoices("ar", batchId);
export const useImportAPOpening = () => useImportOpening("ap");
export const useImportAROpening = () => useImportOpening("ar");
export const useCancelAPOpeningBatch = () => useCancelOpeningBatch("ap");
export const useCancelAROpeningBatch = () => useCancelOpeningBatch("ar");

/**
 * Date des soldes repris au grand livre (gl_opening_reference, V369 / C-1) : lisible avec ap.opening_import ou ar.opening_import, sans la
 * liste des reprises GL. NULL quand aucune reprise n'existe ou que le module GL est inactif ; une autre erreur est remontée.
 */
export function useGlOpeningReference() {
  const { data: tenantId, isPending } = useTenantId();
  return useQuery({
    queryKey: ["gl-opening-reference", tenantId],
    enabled: !!tenantId && !isPending,
    retry: false,
    queryFn: async (): Promise<{ balanceDate: string; importId: string } | null> => {
      let raw: { balance_date: string; import_id: string } | null;
      try {
        raw = isApiEnabled()
          ? await apiGet<{ balance_date: string; import_id: string } | null>("/api/v1/gl/opening-reference")
          : await (async () => {
            const { data, error } = await sb.rpc("gl_opening_reference");
            if (error) throw error;
            return data as { balance_date: string; import_id: string } | null;
          })();
      } catch (e) {
        // Société sans module GL : pas de reprise des soldes à suivre, ce n'est pas une erreur de lecture.
        if (String((e as { message?: string })?.message ?? "").includes("module_inactive")) return null;
        throw e;
      }
      return raw?.balance_date ? { balanceDate: raw.balance_date, importId: raw.import_id } : null;
    },
  });
}
