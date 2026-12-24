/*
 * Projets (V111) : logique pure à partir des chiffres de la base (budget par compte, réalisé lu dans les
 * écritures portant la section du projet, engagé des commandes en cours).
 */
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

export type ProjectStatus = "planned" | "active" | "on_hold" | "closed" | "cancelled";

// Libellés traduits à la lecture (langue courante) : `lazyValue` garde les appels inchangés.
export const PROJECT_STATUS: Record<ProjectStatus, [string, string]> = lazyValue<Record<ProjectStatus, [string, string]>>(() => ({
  planned: ["neutral", tr("projects:status.planned")], active: ["success", tr("projects:status.active")], on_hold: ["warning", tr("projects:status.on_hold")],
  closed: ["info", tr("projects:status.closed")], cancelled: ["neutral", tr("projects:status.cancelled")],
}));

/** `capitalized` (V472) : coûts imputés au projet sur des comptes d'actif, distincts du réalisé et hors du consommé. */
export interface ProjectFigures { budget_costs: number; budget_revenue: number; actual_costs: number; actual_revenue: number; committed: number; capitalized?: number }

/** Contrôle des pièces en cours à la clôture d'un projet (V473). */
export type ProjectCloseControl = "off" | "warn" | "block";
/** Statuts qui acceptent de nouvelles pièces (V473) : « active » toujours, « planned » et « on_hold » au choix de la société. */
export type ProjectOpenStatus = "planned" | "active" | "on_hold";

export function openStatuses(planned: boolean, onHold: boolean): ProjectOpenStatus[] {
  return [...(planned ? ["planned" as const] : []), "active", ...(onHold ? ["on_hold" as const] : [])];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Indicateurs d'un projet : consommé (réalisé + engagé), disponible, part consommée, marge réalisée. */
export function projectIndicators(f: ProjectFigures) {
  const consumed = round2(f.actual_costs + f.committed);
  return {
    consumed,
    available: round2(f.budget_costs - consumed),
    consumedPct: f.budget_costs > 0 ? Math.round((consumed / f.budget_costs) * 1000) / 10 : null,
    margin: round2(f.actual_revenue - f.actual_costs),
    budgetMargin: round2(f.budget_revenue - f.budget_costs),
  };
}

export interface ProjectAlertInput extends ProjectFigures { project_code: string; status: ProjectStatus; end_date: string | null }

/** Alertes de pilotage : dépassement (consommé > budget), seuil d'alerte atteint, échéance passée, projet sans budget. */
export function projectAlerts(p: ProjectAlertInput, today: string, alertPct: number): { level: "error" | "warning"; message: string }[] {
  const i = projectIndicators(p);
  const out: { level: "error" | "warning"; message: string }[] = [];
  if (p.status !== "active" && p.status !== "on_hold") return out;
  if (p.budget_costs <= 0) out.push({ level: "warning", message: tr("projects:alerts.no_budget") });
  else if (i.consumed > p.budget_costs) out.push({ level: "error", message: tr("projects:alerts.over_budget", { amount: round2(i.consumed - p.budget_costs) }) });
  else if (i.consumedPct != null && i.consumedPct >= alertPct) out.push({ level: "warning", message: tr("projects:alerts.consumed", { pct: i.consumedPct }) });
  if (p.end_date && p.end_date < today) out.push({ level: "warning", message: tr("projects:alerts.overdue", { date: p.end_date }) });
  return out;
}

/** Montant d'une ligne du grand livre du projet, par nature de compte : charge, produit, ou autre compte (débit − crédit). */
export function ledgerAmounts(r: { account_type: string; debit: number; credit: number }): { charge: number; produit: number; autre: number } {
  if (r.account_type === "expense") return { charge: round2(r.debit - r.credit), produit: 0, autre: 0 };
  if (r.account_type === "revenue") return { charge: 0, produit: round2(r.credit - r.debit), autre: 0 };
  return { charge: 0, produit: 0, autre: round2(r.debit - r.credit) };
}
