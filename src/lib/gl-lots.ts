type LotEntry = { status: string; lines: { debit: number; credit: number }[] };

/** En attente, annulée ou regroupée : hors des livres (une écriture regroupée y figure déjà par son regroupement). */
const OUT_OF_BOOKS = ["pending", "cancelled", "consolidated"];

/** Écritures à imprimer au journal : celles des livres, et les brouillons que l'édition signale comme provisoires. */
export const bookedEntries = <T extends { status: string }>(entries: readonly T[]): T[] =>
  entries.filter((e) => !OUT_OF_BOOKS.includes(e.status));

/** Totaux d'un lot, au sens de la vue journal_batch_summary. */
export function lotSummary(entries: readonly LotEntry[]) {
  const debit = (list: readonly LotEntry[]) => list.reduce((t, e) => t + e.lines.reduce((s, l) => s + Number(l.debit), 0), 0);
  const booked = entries.filter((e) => e.status === "posted" || e.status === "reversed");
  const pending = entries.filter((e) => e.status === "pending");
  return { booked: booked.length, debit: debit(booked), pending: pending.length, pendingDebit: debit(pending), drafts: entries.filter((e) => e.status === "draft").length };
}
