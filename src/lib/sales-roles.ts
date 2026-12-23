// Centralized mapping: Sales action -> required roles + human hint.
// Used by SalesTransactions, SalesReporting (and any future Sales screen)
// to keep tooltips / aria-describedby messages consistent.

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

export type SalesAction =
  | "create"
  | "confirm"
  | "deliver"
  | "invoice"
  | "export"
  | "view";

export const SALES_ACTION_ROLES: Record<SalesAction, readonly string[]> = {
  create: ["sales_rep", "sales_manager", "admin"],
  confirm: ["sales_manager", "sales_controller", "admin"],
  deliver: ["sales_rep", "sales_manager", "sales_controller", "admin"],
  invoice: ["sales_manager", "sales_controller", "admin"],
  export: ["sales_manager", "sales_controller", "admin"],
  view: ["sales_rep", "sales_manager", "sales_controller", "admin"],
} as const;

const ACTION_LABEL = lazyValue((): Record<SalesAction, string> => ({
  create: tr("sales:roles.create"),
  confirm: tr("sales:roles.confirm"),
  deliver: tr("sales:roles.deliver"),
  invoice: tr("sales:roles.invoice"),
  export: tr("sales:roles.export"),
  view: tr("sales:roles.view"),
}));

export function salesRoleHint(action: SalesAction): string {
  const roles = SALES_ACTION_ROLES[action].join(", ");
  return tr("sales:roles.hint", { action: ACTION_LABEL[action], roles });
}

/** Lu à l'affichage : le message suit la langue courante. */
export const SALES_ROLE_HINTS = lazyValue((): Record<SalesAction, string> => ({
  create: salesRoleHint("create"),
  confirm: salesRoleHint("confirm"),
  deliver: salesRoleHint("deliver"),
  invoice: salesRoleHint("invoice"),
  export: salesRoleHint("export"),
  view: salesRoleHint("view"),
}));
