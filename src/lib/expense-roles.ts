import { lazyValue } from "@/i18n/lazy-value";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
// Centralised RBAC mapping for Expense Management — mirrors project-roles / budget-roles.

export type ExpenseRole =
  | "expense_clerk"
  | "expense_approver"
  | "expense_controller"
  | "expense_admin";

export type ExpenseAction =
  | "create_report"
  | "submit_report"
  | "approve_report"
  | "reject_report"
  | "reimburse"
  | "manage_settings"
  | "export"
  | "view_sensitive";

export const REQUIRED_ROLES: Record<ExpenseAction, ExpenseRole[]> = {
  create_report:    ["expense_clerk", "expense_admin"],
  submit_report:    ["expense_clerk", "expense_admin"],
  approve_report:   ["expense_approver", "expense_admin"],
  reject_report:    ["expense_approver", "expense_admin"],
  reimburse:        ["expense_controller", "expense_admin"],
  manage_settings:  ["expense_admin"],
  export:           ["expense_approver", "expense_controller", "expense_admin"],
  view_sensitive:   ["expense_clerk", "expense_approver", "expense_controller", "expense_admin"],
};

export const ACTION_LABELS = lazyValue((): Record<ExpenseAction, string> => ({
  create_report:    tr("grc:role_action.create_report"),
  submit_report:    tr("grc:role_action.submit_report"),
  approve_report:   tr("grc:role_action.approve_report"),
  reject_report:    tr("grc:role_action.reject_report"),
  reimburse:        tr("grc:role_action.reimburse"),
  manage_settings:  tr("grc:role_action.manage_settings"),
  export:           tr("grc:role_action.export"),
  view_sensitive:   tr("grc:role_action.view_amounts"),
}));

export const ALL_EXPENSE_ACTIONS: ExpenseAction[] = [
  "create_report", "submit_report", "approve_report", "reject_report",
  "reimburse", "manage_settings", "export", "view_sensitive",
];

export const ALL_EXPENSE_ROLES: ExpenseRole[] = [
  "expense_clerk", "expense_approver", "expense_controller", "expense_admin",
];

export const ROLE_LABELS = lazyValue((): Record<ExpenseRole, string> => ({
  expense_clerk:      tr("grc:role.expense_clerk"),
  expense_approver:   tr("grc:role.expense_approver"),
  expense_controller: tr("grc:role.expense_controller"),
  expense_admin:      tr("grc:role.expense_admin"),
}));

export type ExpensePerms = {
  canCreate: boolean;
  canSubmit: boolean;
  canApprove: boolean;
  canReject: boolean;
  canReimburse: boolean;
  canManageSettings: boolean;
  canExport: boolean;
  canViewSensitive: boolean;
};

export function canDo(perms: ExpensePerms | undefined, action: ExpenseAction): boolean {
  if (!perms) return false;
  switch (action) {
    case "create_report":   return perms.canCreate;
    case "submit_report":   return perms.canSubmit;
    case "approve_report":  return perms.canApprove;
    case "reject_report":   return perms.canReject;
    case "reimburse":       return perms.canReimburse;
    case "manage_settings": return perms.canManageSettings;
    case "export":          return perms.canExport;
    case "view_sensitive":  return perms.canViewSensitive;
  }
}

export function missingRoleHint(action: ExpenseAction): string {
  const roles = REQUIRED_ROLES[action].map((r) => ROLE_LABELS[r]).join(", ");
  return tr("grc:roles.locked", { roles });
}

export function actionTooltip(
  perms: ExpensePerms | undefined,
  action: ExpenseAction,
  enabledLabel?: string,
): string {
  return canDo(perms, action) ? (enabledLabel ?? "") : missingRoleHint(action);
}

export function maskAmount(perms: ExpensePerms | undefined, value: number | string): string {
  if (canDo(perms, "view_sensitive")) {
    return typeof value === "number" ? formatNumber(Math.round(value)) : String(value);
  }
  return "•••••";
}

/**
 * Segregation of Duties: Clerk (qui soumet) et Approver (qui approuve)
 * sont mutuellement exclusifs sur un même utilisateur.
 * Miroir du contrôle serveur dans la RPC assign_expense_role.
 */
export const SOD_CONFLICTS: Record<ExpenseRole, ExpenseRole[]> = {
  expense_clerk:      ["expense_approver"],
  expense_approver:   ["expense_clerk"],
  expense_controller: [],
  expense_admin:      [],
};

export function violatesExpenseSoD(currentRoles: ExpenseRole[], roleToAdd: ExpenseRole): boolean {
  if (currentRoles.includes(roleToAdd)) return false;
  return (SOD_CONFLICTS[roleToAdd] ?? []).some((c) => currentRoles.includes(c));
}
