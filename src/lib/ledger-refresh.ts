import type { QueryClient } from "@tanstack/react-query";

/** Lectures du grand livre qu'une opération d'un module auxiliaire rend périmées (écritures, lots, concordance, clôture). */
export const LEDGER_QUERY_KEYS = ["journal-entries", "gl-transactions", "gl-batches", "gl-reconciliation", "gl-close"] as const;
/** Lectures de trésorerie périmées après un encaissement ou un décaissement. */
export const TREASURY_QUERY_KEYS = ["bank-transactions", "treasury-accounts", "bank-accounts"] as const;

/** Rafraîchit le grand livre, et la trésorerie quand l'opération a créé un mouvement, puis les clés propres au module. */
export function refreshLedger(qc: QueryClient, moduleKeys: readonly string[] = [], treasury = false): Promise<void[]> {
  const keys = [...moduleKeys, ...LEDGER_QUERY_KEYS, ...(treasury ? TREASURY_QUERY_KEYS : [])];
  return Promise.all(keys.map((key) => qc.invalidateQueries({ queryKey: [key] })));
}
