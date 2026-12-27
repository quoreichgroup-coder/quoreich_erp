import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { moduleRpc } from "@/api/rpc";
import type { BatchEntry } from "@/lib/ar-batches";
import type { APInvoiceBatch, BatchSubmitRow } from "@/lib/ap-batches";

/* Lots de saisie des factures fournisseurs (V513). La clé commence par « ap-invoices » : toute écriture sur une facture rafraîchit aussi ses lots. */
const KEY = ["ap-invoices", "batches"];
// Une soumission par facture, dans une même transaction par tranche : au-delà, le nuage coupe une requête trop longue.
const SLICE = 25;

export function useAPInvoiceBatches() {
  return useQuery({
    queryKey: [...KEY, isApiEnabled() ? "api" : "supabase"],
    queryFn: async (): Promise<APInvoiceBatch[]> => {
      if (isApiEnabled()) return apiGet<APInvoiceBatch[]>("/api/v1/ap/invoice-batches");
      const all: APInvoiceBatch[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await (supabase as any).from("ap_invoice_batch_summary").select("*")
          .order("created_at", { ascending: false }).order("batch_number", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) return all;
      }
    },
  });
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await moduleRpc("ap", name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** Comptes débités et crédités des factures données (V513), dans l'ordre reçu. Une facture non approuvée rend une prévision, jamais enregistrée. */
export function useAPBatchEntries(batch: string | null | undefined, ids: string[], enabled = true) {
  return useQuery({
    queryKey: [...KEY, "entries", batch, ids.join(",")],
    enabled: enabled && !!batch && ids.length > 0,
    queryFn: async () => {
      const rows: BatchEntry[] = [];
      for (let i = 0; i < ids.length; i += SLICE) rows.push(...(await rpc<BatchEntry[]>("ap_invoice_batch_entries", { _batch: batch, _invoices: ids.slice(i, i + SLICE) })));
      return rows;
    },
  });
}
const fail = (e: Error) => { toast.error(e.message); };

export function useCreateAPBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (description: string) => {
      const row = await rpc<APInvoiceBatch | APInvoiceBatch[]>("create_ap_invoice_batch", { _description: description });
      return Array.isArray(row) ? row[0] : row;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
    onError: fail,
  });
}

export function useDeleteAPBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (batch: string) => rpc<void>("delete_ap_invoice_batch", { _batch: batch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
    onError: fail,
  });
}

/** `batch` nul : retour au lot automatique du mois de chaque facture. */
export function useMoveAPInvoices() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, batch }: { ids: string[]; batch: string | null }) => rpc<number>("move_ap_invoices_to_batch", { _invoices: ids, _batch: batch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ap-invoices"] }),
    onError: fail,
  });
}

/** Vérifie ou soumet les factures données ; rend le résultat de chacune. */
export function useSubmitAPBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batch, ids, simulate, onRows }: { batch: string; ids: string[]; simulate: boolean; onRows: (rows: BatchSubmitRow[]) => void }) => {
      const rows: BatchSubmitRow[] = [];
      for (let i = 0; i < ids.length; i += SLICE) {
        rows.push(...(await rpc<BatchSubmitRow[]>("submit_ap_invoice_batch", { _batch: batch, _invoices: ids.slice(i, i + SLICE), _simulate: simulate })));
        onRows([...rows]);
      }
      return rows;
    },
    // Même après une panne en cours de route : les tranches déjà passées sont soumises.
    onSettled: (_r, _e, v) => {
      if (v.simulate) return;
      for (const key of ["ap-invoices", "ap-invoice-approvals"]) qc.invalidateQueries({ queryKey: [key] });
    },
    onError: fail,
  });
}
