import { batchState, type BatchState } from "@/lib/ar-batches";

/** Lot de saisie d'écritures manuelles (V495), avec son état calculé par la base. */
export interface GlEntryBatch {
  id: string;
  batch_number: string;
  description: string;
  created_at: string;
  entry_count: number;
  /** Brouillons comptabilisables ; ceux qui attendent une approbation sont comptés à part. */
  draft_count: number;
  submitted_count: number;
  booked_count: number;
  total_debit: number;
  total_credit: number;
  first_date: string | null;
  last_date: string | null;
  gl_batches: string[] | null;
}

/** Même lecture que les lots de factures : une écriture soumise n'est pas encore comptabilisée. */
export const entryBatchState = (b: Pick<GlEntryBatch, "entry_count" | "draft_count" | "submitted_count">): BatchState =>
  batchState({ invoice_count: b.entry_count, draft_count: Number(b.draft_count) + Number(b.submitted_count) });

export const entryBatchPath = (id: string) => `/journal/transactions?tab=entry-batches&batch=${encodeURIComponent(id)}`;
export const editEntryPath = (id: string) => `/journal?edit=${encodeURIComponent(id)}`;
export const newEntryInBatchPath = (id: string) => `/journal?new=1&batch=${encodeURIComponent(id)}`;
