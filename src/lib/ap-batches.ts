/** Lots de saisie des factures fournisseurs (V513) : logique pure de l'écran. L'état se calcule, il ne s'enregistre pas. */
export interface APInvoiceBatch {
  id: string; batch_number: string; description: string | null;
  /** Mois du lot automatique (AAAA-MM) ; vide = lot créé par un utilisateur. */
  auto_period: string | null;
  created_at: string; invoice_count: number; draft_count: number; submitted_count: number; posted_count: number;
  total: number; first_date: string | null; last_date: string | null; gl_batches: string[] | null;
}
export interface BatchSubmitRow { invoice_id: string; invoice_number: string; submitted: boolean; levels: number | null; code: string | null; message: string | null }

/** Une facture rejetée se corrige et se soumet de nouveau, comme un brouillon. */
export const isSubmittable = (i: { approval_status: string }) => ["draft", "rejected", "pending"].includes(i.approval_status);

export type APBatchState = "empty" | "to_submit" | "partial" | "waiting" | "posted";
export function apBatchState(b: Pick<APInvoiceBatch, "invoice_count" | "draft_count" | "submitted_count" | "posted_count">): APBatchState {
  const [all, draft, submitted] = [b.invoice_count, b.draft_count, b.submitted_count].map(Number);
  if (all === 0) return "empty";
  if (draft === all) return "to_submit";
  if (draft === 0 && submitted === 0) return "posted";
  return draft === 0 && submitted === all ? "waiting" : "partial";
}

/** Ordre du lot : date de facture, puis ordre de saisie. */
export const batchOrder = <T extends { invoice_date: string; created_at: string; id: string }>(rows: readonly T[]) =>
  [...rows].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
