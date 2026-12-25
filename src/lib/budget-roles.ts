// Centralised RBAC mapping for Budget & Forecasting actions —
// mirrors fixed-assets-roles.ts / treasury-roles.ts.
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";

export type BudgetRole =
  | "budget_planner"
  | "budget_approver"
  | "budget_controller"
  | "budget_admin";

export type BudgetAction =
  | "create_budget"
  | "edit_budget"
  | "submit_for_approval"
  | "approve_budget"
  | "lock_period"
  | "manage_scenarios"
  | "export"
  | "view_sensitive";

export const REQUIRED_ROLES: Record<BudgetAction, BudgetRole[]> = {
  create_budget:       ["budget_planner", "budget_admin"],
  edit_budget:         ["budget_planner", "budget_admin"],
  submit_for_approval: ["budget_planner", "budget_admin"],
  approve_budget:      ["budget_approver", "budget_admin"],
  lock_period:         ["budget_approver", "budget_admin"],
  manage_scenarios:    ["budget_planner", "budget_admin"],
  export:              ["budget_approver", "budget_controller", "budget_admin"],
  view_sensitive:      ["budget_planner", "budget_approver", "budget_controller", "budget_admin"],
};

// Libellés traduits à la lecture (langue courante) : `lazyValue` garde les appels inchangés.
export const ACTION_LABELS: Record<BudgetAction, string> = lazyValue<Record<BudgetAction, string>>(() => ({
  create_budget:       tr("budget:roles.action_create_budget"),
  edit_budget:         tr("budget:roles.action_edit_budget"),
  submit_for_approval: tr("budget:roles.action_submit_for_approval"),
  approve_budget:      tr("budget:roles.action_approve_budget"),
  lock_period:         tr("budget:roles.action_lock_period"),
  manage_scenarios:    tr("budget:roles.action_manage_scenarios"),
  export:              tr("budget:roles.action_export"),
  view_sensitive:      tr("budget:roles.action_view_sensitive"),
}));

export const ALL_BUDGET_ACTIONS: BudgetAction[] = [
  "create_budget", "edit_budget", "submit_for_approval", "approve_budget",
  "lock_period", "manage_scenarios", "export", "view_sensitive",
];

export const ALL_BUDGET_ROLES: BudgetRole[] = [
  "budget_planner", "budget_approver", "budget_controller", "budget_admin",
];

export const ROLE_LABELS: Record<BudgetRole, string> = lazyValue<Record<BudgetRole, string>>(() => ({
  budget_planner:    tr("budget:roles.role_planner"),
  budget_approver:   tr("budget:roles.role_approver"),
  budget_controller: tr("budget:roles.role_controller"),
  budget_admin:      tr("budget:roles.role_admin"),
}));

export type BudgetPerms = {
  canCreate: boolean;
  canEdit: boolean;
  canSubmit: boolean;
  canApprove: boolean;
  canLockPeriod: boolean;
  canManageScenarios: boolean;
  canExport: boolean;
  canViewSensitive: boolean;
};

export function canDo(perms: BudgetPerms | undefined, action: BudgetAction): boolean {
  if (!perms) return false;
  switch (action) {
    case "create_budget":       return perms.canCreate;
    case "edit_budget":         return perms.canEdit;
    case "submit_for_approval": return perms.canSubmit;
    case "approve_budget":      return perms.canApprove;
    case "lock_period":         return perms.canLockPeriod;
    case "manage_scenarios":    return perms.canManageScenarios;
    case "export":              return perms.canExport;
    case "view_sensitive":      return perms.canViewSensitive;
  }
}

/** Droit du catalogue qui ouvre chaque action (V78) ; REQUIRED_ROLES = rôles système qui le portent par défaut. */
export const ACTION_PERMISSION: Record<BudgetAction, { code: string; label: string }> = lazyValue<Record<BudgetAction, { code: string; label: string }>>(() => ({
  create_budget:       { code: "budget.manage", label: tr("budget:roles.perm_manage") },
  edit_budget:         { code: "budget.manage", label: tr("budget:roles.perm_manage") },
  submit_for_approval: { code: "budget.manage", label: tr("budget:roles.perm_manage") },
  approve_budget:      { code: "budget.approve", label: tr("budget:roles.perm_approve") },
  lock_period:         { code: "budget.approve", label: tr("budget:roles.perm_approve") },
  manage_scenarios:    { code: "budget.forecast", label: tr("budget:roles.perm_forecast") },
  export:              { code: "budget.export", label: tr("budget:roles.perm_export") },
  view_sensitive:      { code: "budget.*", label: tr("budget:roles.perm_any") },
}));

export function missingRoleHint(action: BudgetAction): string {
  const p = ACTION_PERMISSION[action];
  const roles = REQUIRED_ROLES[action].map((r) => ROLE_LABELS[r]).join(", ");
  return tr("budget:roles.missing_hint", { label: p.label, code: p.code, roles });
}

export function actionTooltip(
  perms: BudgetPerms | undefined,
  action: BudgetAction,
  enabledLabel?: string,
): string {
  return canDo(perms, action) ? (enabledLabel ?? "") : missingRoleHint(action);
}

export function maskAmount(perms: BudgetPerms | undefined, value: number | string): string {
  if (canDo(perms, "view_sensitive")) {
    return typeof value === "number" ? formatNumber(Math.round(value)) : String(value);
  }
  return "•••••";
}

export const BUDGET_ROLE_LABELS: { value: BudgetRole; label: string }[] = lazyValue<{ value: BudgetRole; label: string }[]>(() => [
  { value: "budget_planner",    label: tr("budget:roles.role_planner_long") },
  { value: "budget_approver",   label: tr("budget:roles.role_approver_long") },
  { value: "budget_controller", label: tr("budget:roles.role_controller_long") },
  { value: "budget_admin",      label: tr("budget:roles.role_admin_long") },
]);

/**
 * Segregation of Duties: a single user must never hold both
 * budget_planner and budget_approver simultaneously.
 * Mirrors the server-side check in the assign_budget_role RPC.
 */
export const SOD_CONFLICTS: Record<BudgetRole, BudgetRole[]> = {
  budget_planner:    ["budget_approver"],
  budget_approver:   ["budget_planner"],
  budget_controller: [],
  budget_admin:      [],
};

export function violatesBudgetSoD(currentRoles: BudgetRole[], roleToAdd: BudgetRole): boolean {
  if (currentRoles.includes(roleToAdd)) return false;
  return (SOD_CONFLICTS[roleToAdd] ?? []).some((c) => currentRoles.includes(c));
}

