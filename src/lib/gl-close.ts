/*
 * V364 — cockpit de clôture mensuelle du grand livre. Les contrôles viennent de gl_close_checklist (base) ;
 * ce module ne fait que les lire : il ne décide rien que la base ne refuserait pas elle-même.
 */
export type CloseCheckStatus = "pass" | "info" | "warning" | "fail";

/** Même règle que gl_period_close_gate : « info » signale un fait, sans demander de justification. */
export const isException = (c: { status: CloseCheckStatus }) => c.status === "warning" || c.status === "fail";

export interface CloseCheck {
  seq: number; code: string; label: string; status: CloseCheckStatus; blocking: boolean; issues: number; detail: string;
}

export interface CloseEvidence {
  id: string; period: string; kind: "justification" | "closing"; checklist: CloseCheck[];
  justification: string | null; justification_id: string | null; created_by: string | null; created_at: string;
}

export interface CloseReadiness {
  /** Contrôles qui empêchent la clôture. */
  blocking: CloseCheck[];
  /** Exceptions non critiques à justifier avant la clôture (si le paramètre est actif). */
  exceptions: CloseCheck[];
  /** Une justification non encore consommée par une clôture existe pour la période. */
  justified: boolean;
  canClose: boolean;
}

/** Période proposée par défaut : le mois précédent (on clôture ce qui est terminé). */
export function defaultClosePeriod(today: Date = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Même règle que le déclencheur gl_period_close_gate : une justification sert à une seule clôture. */
export function pendingJustification(evidence: CloseEvidence[]): CloseEvidence | null {
  const used = new Set(evidence.filter((e) => e.kind === "closing" && e.justification_id).map((e) => e.justification_id));
  return [...evidence]
    .filter((e) => e.kind === "justification" && !used.has(e.id))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

export function closeReadiness(checks: CloseCheck[], evidence: CloseEvidence[], strict: boolean): CloseReadiness {
  const blocking = checks.filter((c) => c.blocking);
  const exceptions = checks.filter((c) => !c.blocking && isException(c));
  const justified = pendingJustification(evidence) != null;
  const canClose = blocking.length === 0 && (!strict || exceptions.length === 0 || justified);
  return { blocking, exceptions, justified, canClose };
}
