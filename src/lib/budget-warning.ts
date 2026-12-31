import type { BudgetControlSettings } from "@/hooks/use-budget-control";

/** V632 : l'alerte dit « Aucune ligne au budget … » quand le compte n'est pas budgété, et non qu'un budget est dépassé. */
export const isMissingBudget = (warning: string | null | undefined) => (warning ?? "").startsWith("Aucune ligne au budget");

/** Une dérogation ne sert que si le contrôle peut refuser la pièce, pour dépassement ou faute de budget. */
export const budgetCanBlock = (s: Pick<BudgetControlSettings, "control_mode" | "no_budget_action"> | undefined) =>
  !!s && s.control_mode !== "off" && (s.control_mode === "block" || s.no_budget_action === "block");
