import type { QueryClient } from "@tanstack/react-query";

/** Lectures du grand livre qu'une opération d'un module auxiliaire rend périmées (écritures, lots, concordance, clôture). */
export const LEDGER_QUERY_KEYS = ["journal-entries", "gl-transactions", "gl-batches", "gl-reconciliation", "gl-close"] as const;
/** Lectures de trésorerie périmées après un encaissement ou un décaissement, dans n'importe quel module : il peut rapprocher une ligne de relevé (V515). */
export const TREASURY_QUERY_KEYS = [
  "bank-transactions", "treasury-accounts", "bank-accounts", "treasury-cash-position", "treasury-recon-status", "bank-statements-v71", "statement-lines-v71",
  "bank-reconciliations-v71", "bank-match-groups", "statement-rule-matches", "cash-counts", "treasury-close-issues", "treasury-fx-positions", "treasury-limit-status", "treasury-gaps",
] as const;

/** Rafraîchit le grand livre, et la trésorerie quand l'opération a créé un mouvement, puis les clés propres au module. */
export function refreshLedger(qc: QueryClient, moduleKeys: readonly string[] = [], treasury = false): Promise<void[]> {
  const keys = [...moduleKeys, ...LEDGER_QUERY_KEYS, ...(treasury ? TREASURY_QUERY_KEYS : [])];
  return Promise.all(keys.map((key) => qc.invalidateQueries({ queryKey: [key] })));
}

/** Raccourci pour une opération qui bouge l'argent. */
export const invalidateTreasury = (qc: QueryClient) => { void refreshLedger(qc, [], true); };
