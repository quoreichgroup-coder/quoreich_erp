import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { moduleRpc } from "@/api/rpc";
import type { ARInvoiceBatch, BatchEntry, BatchPostingRow } from "@/lib/ar-batches";

/* Lots de saisie des factures clients (V492). La clé commence par « ar-invoices » : toute écriture sur une facture rafraîchit aussi ses lots. */
const KEY = ["ar-invoices", "batches"];
// Une émission par facture, dans une même transaction par tranche : au-delà, le nuage coupe une requête trop longue.
const SLICE = 25;

export function useARInvoiceBatches() {
  return useQuery({
    queryKey: [...KEY, isApiEnabled() ? "api" : "supabase"],
    queryFn: async (): Promise<ARInvoiceBatch[]> => {
      if (isApiEnabled()) return apiGet<ARInvoiceBatch[]>("/api/v1/ar/invoice-batches");
      const all: ARInvoiceBatch[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await (supabase as any).from("ar_invoice_batch_summary").select("*")
          .order("created_at", { ascending: false }).order("batch_number", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) return all;
      }
    },
  });
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await moduleRpc("ar", name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** Comptes débités et crédités des factures données (V493), dans l'ordre reçu. Un brouillon rend une prévision, jamais enregistrée. */
export function useARBatchEntries(batch: string | null | undefined, ids: string[], enabled = true) {
  return useQuery({
    queryKey: [...KEY, "entries", batch, ids.join(",")],
    enabled: enabled && !!batch && ids.length > 0,
    queryFn: async () => {
      const rows: BatchEntry[] = [];
      for (let i = 0; i < ids.length; i += SLICE) rows.push(...(await rpc<BatchEntry[]>("ar_invoice_batch_entries", { _batch: batch, _invoices: ids.slice(i, i + SLICE) })));
      return rows;
    },
  });
}
const fail = (e: Error) => { toast.error(e.message); };

export function useCreateARBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (description: string) => {
      const row = await rpc<ARInvoiceBatch | ARInvoiceBatch[]>("create_ar_invoice_batch", { _description: description });
      return Array.isArray(row) ? row[0] : row;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
    onError: fail,
  });
}

export function useDeleteARBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (batch: string) => rpc<void>("delete_ar_invoice_batch", { _batch: batch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
    onError: fail,
  });
}

/** `batch` nul : retour au lot automatique du mois de chaque facture. */
export function useMoveARInvoices() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, batch }: { ids: string[]; batch: string | null }) => rpc<number>("move_ar_invoices_to_batch", { _invoices: ids, _batch: batch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ar-invoices"] }),
    onError: fail,
  });
}

/** Vérifie ou comptabilise les factures données, dans leur ordre d'émission ; rend le résultat de chacune. */
export function usePostARBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ batch, ids, simulate, onRows }: { batch: string; ids: string[]; simulate: boolean; onRows: (rows: BatchPostingRow[]) => void }) => {
      const rows: BatchPostingRow[] = [];
      for (let i = 0; i < ids.length; i += SLICE) {
        rows.push(...(await rpc<BatchPostingRow[]>("post_ar_invoice_batch", { _batch: batch, _invoices: ids.slice(i, i + SLICE), _simulate: simulate })));
        onRows([...rows]);
      }
      return rows;
    },
    // Même après une panne en cours de route : les tranches déjà passées sont comptabilisées.
    onSettled: (_r, _e, v) => {
      if (v.simulate) return;
      for (const key of ["ar-invoices", "gl-batches", "gl-transactions", "gl-transfer"]) qc.invalidateQueries({ queryKey: [key] });
    },
    onError: fail,
  });
}
