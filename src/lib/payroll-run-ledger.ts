import type { PayrollRun } from "@/hooks/use-hr-data";

/**
 * État d'un cycle de paie face au grand livre, lu sur la pièce réellement enregistrée (V459) :
 * rien n'est recalculé dans le navigateur.
 * `unknown` = la base ne rend pas encore la pièce ; on n'affirme alors ni présence ni absence.
 * `pending` = la pièce existe et attend son passage au grand livre (passage différé, V162).
 */
export type RunLedgerState = "not_posted" | "in_ledger" | "pending" | "missing" | "reversed" | "unknown";

export function runLedgerState(run: Pick<PayrollRun, "status" | "entry_piece" | "entry_status">): RunLedgerState {
  if (run.status === "reversed") return "reversed";
  if (run.status !== "posted") return "not_posted";
  if (run.entry_piece === undefined) return "unknown";
  if (!run.entry_piece) return "missing";
  // Une pièce consolidée est au grand livre ; brouillon, contrepassée ou annulée, elle n'y compte pas pour le cycle.
  if (run.entry_status === "posted" || run.entry_status === "consolidated") return "in_ledger";
  return run.entry_status === "pending" ? "pending" : "missing";
}
