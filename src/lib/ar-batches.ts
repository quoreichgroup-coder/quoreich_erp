import type { EntryLine } from "@/lib/entry-lines";

/** Lots de saisie des factures clients (V492) : logique pure de l'écran. */
export interface ARInvoiceBatch {
  id: string;
  batch_number: string;
  description: string | null;
  /** Mois du lot automatique (AAAA-MM) ; vide = lot créé par un utilisateur. */
  auto_period: string | null;
  created_at: string;
  invoice_count: number;
  draft_count: number;
  posted_count: number;
  total: number;
  draft_total: number;
  first_date: string | null;
  last_date: string | null;
  gl_batches: string[] | null;
}

export interface BatchPostingRow {
  invoice_id: string;
  draft_number: string;
  invoice_number: string | null;
  posted: boolean;
  code: string | null;
  message: string | null;
}

/** Écriture d'une facture du lot (V493) : réelle si elle est comptabilisée, prévue si elle est en brouillon. */
export interface BatchEntry {
  invoice_id: string;
  preview: boolean;
  entry_id: string | null;
  piece_number: string | null;
  journal_code: string | null;
  entry_date: string | null;
  status: string | null;
  gl_batch: string | null;
  code: string | null;
  message: string | null;
  lines: EntryLine[];
}

export type BatchState = "empty" | "to_post" | "partial" | "posted";

/** État calculé, jamais enregistré : un lot n'a pas de statut à gérer. */
export function batchState(b: Pick<ARInvoiceBatch, "invoice_count" | "draft_count">): BatchState {
  if (Number(b.invoice_count) === 0) return "empty";
  if (Number(b.draft_count) === 0) return "posted";
  return Number(b.draft_count) === Number(b.invoice_count) ? "to_post" : "partial";
}

type Amounts = { subtotal: number; tax_amount: number; total: number };
export function batchTotals(invoices: readonly Amounts[]) {
  const add = (k: keyof Amounts) => invoices.reduce((s, i) => s + Number(i[k]), 0);
  return { net: add("subtotal"), tax: add("tax_amount"), total: add("total") };
}

export const refusals = (rows: readonly BatchPostingRow[]) => new Map(rows.filter((r) => r.code).map((r) => [r.invoice_id, r.message ?? r.code ?? ""]));
