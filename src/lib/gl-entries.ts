import type { EntryLine } from "@/lib/entry-lines";

/** Écriture du grand livre telle que les listes l'affichent. Logique pure. */
export interface GlEntry {
  id: string;
  entry_number: string;
  piece_number?: string | null;
  journal_code?: string | null;
  entry_date: string;
  description: string | null;
  source: string;
  status: string;
  approval_status?: string | null;
  batch?: { batch_number: string } | null;
  /** Lot de saisie d'une écriture manuelle (V495). */
  entry_batch_id?: string | null;
  entry_batch?: { id: string; batch_number: string; description: string } | null;
  lines: EntryLine[];
  /** Lot de saisie de la facture client d'origine (V492). */
  ar_invoices?: { entry_batch: { id: string; batch_number: string } | null }[] | null;
  ap_invoices?: { entry_batch: { id: string; batch_number: string } | null }[] | null;
}

export const entryAmount = (e: Pick<GlEntry, "lines">, side: "debit" | "credit") => (e.lines ?? []).reduce((s, l) => s + Number(l[side]), 0);
export const entryLabel = (e: Pick<GlEntry, "piece_number" | "entry_number">) => e.piece_number ?? e.entry_number;

/** Annulée, ou regroupée et donc déjà présente par son regroupement : la compter fausserait le total du lot. */
export const countedOnce = <T extends { status: string }>(entries: readonly T[]): T[] =>
  entries.filter((e) => e.status !== "cancelled" && e.status !== "consolidated");

/** Écritures d'une sélection à totaliser : un regroupement et ses origines cochés ensemble ne comptent qu'une fois. */
export const selectionCounted = <T extends { status: string }>(chosen: readonly T[]): T[] => {
  const once = countedOnce(chosen);
  return once.length ? once : [...chosen];
};

/** Supprimable : aucun numéro de pièce n'est encore attribué (V496). */
export const isDeletableDraft = (e: Pick<GlEntry, "source" | "status" | "approval_status" | "piece_number">) => isPostableDraft(e) && !!e.piece_number?.startsWith("BR-");

/** Brouillon manuel que « Comptabiliser » accepte : ni soumis à approbation, ni issu d'un livre auxiliaire. */
export const isPostableDraft = (e: Pick<GlEntry, "source" | "status" | "approval_status">) =>
  e.source === "manual" && e.status === "draft" && e.approval_status !== "submitted";
