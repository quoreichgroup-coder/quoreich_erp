import type { PayrollRun } from "@/hooks/use-hr-data";

/**
 * État d'un cycle de paie face au grand livre, lu sur la pièce réellement enregistrée (V459) :
 * rien n'est recalculé dans le navigateur.
 * `unknown` = la base ne rend pas encore la pièce ; on n'affirme alors ni présence ni absence.
 */
export type RunLedgerState = "not_posted" | "in_ledger" | "missing" | "reversed" | "unknown";

export function runLedgerState(run: Pick<PayrollRun, "status" | "entry_piece" | "entry_status">): RunLedgerState {
  if (run.status === "reversed") return "reversed";
  if (run.status !== "posted") return "not_posted";
  if (run.entry_piece === undefined) return "unknown";
  return run.entry_piece && run.entry_status === "posted" ? "in_ledger" : "missing";
}
