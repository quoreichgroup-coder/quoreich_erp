// CRM RBAC — mirrors hr-roles / sales-roles patterns.
// SoD : crm_agent ⇄ crm_manager mutuellement exclusifs (saisie vs approbation remises/conversion).

import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

export type CrmRole = "crm_agent" | "crm_manager" | "crm_admin" | "crm_auditor";

export type CrmAction =
  | "view"
  | "create"
  | "edit"
  | "delete"
  | "approve_discount"
  | "convert"
  | "export"
  | "view_sensitive"
  | "audit"
  | "manage_settings";

export const REQUIRED_ROLES: Record<CrmAction, CrmRole[]> = {
  view:              ["crm_agent", "crm_manager", "crm_auditor", "crm_admin"],
  create:            ["crm_agent", "crm_manager", "crm_admin"],
  edit:              ["crm_agent", "crm_manager", "crm_admin"],
  delete:            ["crm_manager", "crm_admin"],
  approve_discount:  ["crm_manager", "crm_admin"],
  convert:           ["crm_manager", "crm_admin"],
  export:            ["crm_manager", "crm_auditor", "crm_admin"],
  view_sensitive:    ["crm_manager", "crm_auditor", "crm_admin"],
  audit:             ["crm_auditor", "crm_admin"],
  manage_settings:   ["crm_admin"],
};

export const ACTION_LABELS = lazyValue((): Record<CrmAction, string> => ({
  view:             tr("crm:roles.view"),
  create:           tr("crm:roles.create"),
  edit:             tr("crm:roles.edit"),
  delete:           tr("crm:shared.delete"),
  approve_discount: tr("crm:roles.approve_discount"),
  convert:          tr("crm:roles.convert"),
  export:           tr("crm:roles.export"),
  view_sensitive:   tr("crm:roles.view_sensitive"),
  audit:            tr("crm:roles.audit"),
  manage_settings:  tr("crm:roles.manage_settings"),
}));

export const ROLE_LABELS = lazyValue((): Record<CrmRole, string> => ({
  crm_agent:   tr("crm:roles.crm_agent"),
  crm_manager: tr("crm:roles.crm_manager"),
  crm_admin:   tr("crm:roles.crm_admin"),
  crm_auditor: tr("crm:roles.crm_auditor"),
}));

export const ALL_CRM_ROLES: CrmRole[] = ["crm_agent", "crm_manager", "crm_admin", "crm_auditor"];
export const ALL_CRM_ACTIONS: CrmAction[] = Object.keys(REQUIRED_ROLES) as CrmAction[];

export type CrmPerms = {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canApproveDiscount: boolean;
  canConvert: boolean;
  canExport: boolean;
  canViewSensitive: boolean;
  canAudit: boolean;
  canManageSettings: boolean;
};

export function canDo(perms: CrmPerms | undefined, action: CrmAction): boolean {
  if (!perms) return false;
  switch (action) {
    case "view":             return perms.canView;
    case "create":           return perms.canCreate;
    case "edit":             return perms.canEdit;
    case "delete":           return perms.canDelete;
    case "approve_discount": return perms.canApproveDiscount;
    case "convert":          return perms.canConvert;
    case "export":           return perms.canExport;
    case "view_sensitive":   return perms.canViewSensitive;
    case "audit":            return perms.canAudit;
    case "manage_settings":  return perms.canManageSettings;
  }
}

export function missingRoleHint(action: CrmAction): string {
  const roles = REQUIRED_ROLES[action].map((r) => ROLE_LABELS[r]).join(", ");
  return tr("crm:roles.locked", { roles });
}

export function actionTooltip(perms: CrmPerms | undefined, action: CrmAction, enabledLabel?: string): string {
  return canDo(perms, action) ? (enabledLabel ?? "") : missingRoleHint(action);
}

export function maskAmount(perms: CrmPerms | undefined, value: number | string): string {
  if (canDo(perms, "view_sensitive")) {
    return typeof value === "number" ? formatNumber(Math.round(value)) : String(value);
  }
  return "•••••";
}

/** Montant d'une affaire : la base dit, affaire par affaire, s'il est visible (V621). */
export function opportunityAmount(o: { amount: number | null; amount_visible: boolean }): string {
  return o.amount_visible ? formatNumber(Number(o.amount ?? 0), { maximumFractionDigits: 2 }) : "•••••";
}

export const isClosedStage = (stage: string) => stage === "won" || stage === "lost";

type Summable = { base_amount: number | null; amount_visible: boolean; rate_missing: boolean; probability: number };
/**
 * Totaux dans la devise de la société. Un montant masqué ou sans cours n'est jamais compté pour zéro en silence :
 * `hidden` et `withoutRate` disent combien d'affaires manquent au total.
 */
export function pipelineTotals(rows: readonly Summable[]) {
  const counted = rows.filter((o) => o.amount_visible && !o.rate_missing);
  return {
    total: counted.reduce((s, o) => s + Number(o.base_amount ?? 0), 0),
    weighted: counted.reduce((s, o) => s + Number(o.base_amount ?? 0) * Number(o.probability ?? 0) / 100, 0),
    hidden: rows.filter((o) => !o.amount_visible).length,
    withoutRate: rows.filter((o) => o.amount_visible && o.rate_missing).length,
  };
}

// SoD — agent commercial ⇄ manager commercial (qui saisit ≠ qui approuve)
export const SOD_CONFLICTS: Record<CrmRole, CrmRole[]> = {
  crm_agent:   ["crm_manager"],
  crm_manager: ["crm_agent"],
  crm_admin:   [],
  crm_auditor: [],
};

export function violatesCrmSoD(currentRoles: CrmRole[], roleToAdd: CrmRole): boolean {
  if (currentRoles.includes(roleToAdd)) return false;
  return (SOD_CONFLICTS[roleToAdd] ?? []).some((c) => currentRoles.includes(c));
}

// Pipeline stages
export const CRM_STAGES = ["lead", "qualified", "proposal", "negotiation", "won", "lost"] as const;
export type CrmStage = typeof CRM_STAGES[number];

export const STAGE_LABELS = lazyValue((): Record<CrmStage, string> => ({
  lead:         tr("crm:stage.lead"),
  qualified:    tr("crm:stage.qualified"),
  proposal:     tr("crm:stage.proposal"),
  negotiation:  tr("crm:stage.negotiation"),
  won:          tr("crm:stage.won"),
  lost:         tr("crm:stage.lost"),
}));

export const STAGE_DEFAULT_PROBABILITY: Record<CrmStage, number> = {
  lead: 10, qualified: 30, proposal: 60, negotiation: 80, won: 100, lost: 0,
};
