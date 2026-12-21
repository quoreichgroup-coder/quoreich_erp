import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
// Centralised RBAC mapping for Treasury actions — mirrors inventory-roles.ts.
// Used to gate buttons/menus and explain to the user why an action is disabled.

export type TreasuryAction =
  | "create_txn"
  | "reverse_txn"
  | "import_statement"
  | "match"
  | "validate_recon"
  | "edit_forecast"
  | "manage_accounts"
  | "export"
  | "view_sensitive"     // voir montants / soldes / colonnes sensibles
  | "close_period"
  | "audit";

const REQUIRED_ROLES: Record<TreasuryAction, string[]> = {
  create_txn:        ["treasury_clerk", "treasury_manager", "cash_admin"],
  reverse_txn:       ["treasury_manager", "cash_admin"],
  import_statement:  ["treasury_clerk", "treasury_manager", "cash_admin"],
  match:             ["treasury_clerk", "treasury_manager", "cash_admin"],
  validate_recon:    ["treasury_manager", "treasury_controller", "cash_admin"],
  edit_forecast:     ["treasury_manager", "treasury_controller", "cash_admin"],
  manage_accounts:   ["treasury_manager", "cash_admin"],
  export:            ["treasury_manager", "treasury_controller", "cash_admin"],
  view_sensitive:    ["treasury_clerk", "treasury_manager", "treasury_controller", "cash_admin"],
  close_period:      ["treasury_manager", "treasury_controller", "cash_admin"],
  audit:             ["treasury_manager", "treasury_controller", "cash_admin"],
};

const ROLE_LABELS = lazyValue<Record<string, string>>(() => ({
  treasury_clerk:      tr("treasury:roles.clerk"),
  treasury_manager:    tr("treasury:roles.manager"),
  treasury_controller: tr("treasury:roles.controller"),
  cash_admin:          tr("treasury:roles.cash_admin"),
}));

export type TreasuryPerms = {
  canCreateTxn: boolean;
  canReverseTxn: boolean;
  canImportStatement: boolean;
  canMatch: boolean;
  canValidateRecon: boolean;
  canEditForecast: boolean;
  canManageAccounts: boolean;
  canExport: boolean;
  canViewSensitive: boolean;
  canClosePeriod: boolean;
  canAudit: boolean;
};

export function canDo(perms: TreasuryPerms | undefined, action: TreasuryAction): boolean {
  if (!perms) return false;
  switch (action) {
    case "create_txn":       return perms.canCreateTxn;
    case "reverse_txn":      return perms.canReverseTxn;
    case "import_statement": return perms.canImportStatement;
    case "match":            return perms.canMatch;
    case "validate_recon":   return perms.canValidateRecon;
    case "edit_forecast":    return perms.canEditForecast;
    case "manage_accounts":  return perms.canManageAccounts;
    case "export":           return perms.canExport;
    case "view_sensitive":   return perms.canViewSensitive;
    case "close_period":     return perms.canClosePeriod;
    case "audit":            return perms.canAudit;
  }
}

export function maskAmount(perms: TreasuryPerms | undefined, value: number | string, format?: (amount: number) => string): string {
  if (canDo(perms, "view_sensitive")) {
    return typeof value === "number" ? (format ? format(value) : formatNumber(Math.round(value))) : String(value);
  }
  return "•••••";
}

export function missingRoleHint(action: TreasuryAction): string {
  const roles = REQUIRED_ROLES[action].map((r) => ROLE_LABELS[r] ?? r).join(", ");
  return tr("treasury:roles.locked", { roles });
}

export function actionTooltip(
  perms: TreasuryPerms | undefined,
  action: TreasuryAction,
  enabledLabel?: string,
): string {
  return canDo(perms, action) ? (enabledLabel ?? "") : missingRoleHint(action);
}

export const TREASURY_ROLE_LABELS = lazyValue<{ value: string; label: string }[]>(() => [
  { value: "treasury_clerk",      label: tr("treasury:roles.clerk_full") },
  { value: "treasury_manager",    label: tr("treasury:roles.manager_full") },
  { value: "treasury_controller", label: tr("treasury:roles.controller_full") },
  { value: "cash_admin",          label: tr("treasury:roles.cash_admin_full") },
]);

export type TreasuryRole = "treasury_clerk" | "treasury_manager" | "treasury_controller" | "cash_admin";

// ---------------------------------------------------------------------------
// Stable, memoised `TreasuryPerms` computation.
// The cache is keyed by the sorted-distinct role string so equivalent inputs
// (different orders, duplicates) yield the SAME reference — letting React skip
// re-renders downstream and giving tests a referential-equality guarantee.
// ---------------------------------------------------------------------------

const PERMS_CACHE = new Map<string, TreasuryPerms>();

export function permsCacheKey(roles: readonly string[]): string {
  return Array.from(new Set(roles)).sort().join("|");
}

export function computeTreasuryPerms(roles: readonly string[]): TreasuryPerms {
  const key = permsCacheKey(roles);
  const cached = PERMS_CACHE.get(key);
  if (cached) return cached;
  const set = new Set(roles);
  const admin = set.has("cash_admin");
  const clerkOrUp = admin || set.has("treasury_clerk") || set.has("treasury_manager");
  const mgrOrCtrl = admin || set.has("treasury_manager") || set.has("treasury_controller");
  const anyTreasury = admin || set.has("treasury_clerk") || set.has("treasury_manager") || set.has("treasury_controller");
  const perms: TreasuryPerms = {
    canCreateTxn:       clerkOrUp,
    canReverseTxn:      admin || set.has("treasury_manager"),
    canImportStatement: clerkOrUp,
    canMatch:           clerkOrUp,
    canValidateRecon:   mgrOrCtrl,
    canEditForecast:    mgrOrCtrl,
    canManageAccounts:  admin || set.has("treasury_manager"),
    canExport:          mgrOrCtrl,
    canViewSensitive:   anyTreasury,
    canClosePeriod:     mgrOrCtrl,
    canAudit:           mgrOrCtrl,
  };
  PERMS_CACHE.set(key, perms);
  return perms;
}

/** Test-only: clear the perms cache between assertions. */
export function __resetTreasuryPermsCache(): void {
  PERMS_CACHE.clear();
}

// ---------------------------------------------------------------------------
// Droits dits par la base (my_access, V27) : chaque drapeau suit le droit du catalogue
// « treasury.<action> ». Même mémoïsation que computeTreasuryPerms : un même ensemble de droits
// donne la même référence.
// ---------------------------------------------------------------------------

const CODES_CACHE = new Map<string, TreasuryPerms>();

export function treasuryPermsFromCodes(codes: readonly string[]): TreasuryPerms {
  const set = new Set(codes);
  const key = permsCacheKey(codes.filter((c) => c.startsWith("treasury.")));
  const cached = CODES_CACHE.get(key);
  if (cached) return cached;
  const can = (a: TreasuryAction) => set.has(`treasury.${a}`);
  const perms: TreasuryPerms = {
    canCreateTxn: can("create_txn"),
    canReverseTxn: can("reverse_txn"),
    canImportStatement: can("import_statement"),
    canMatch: can("match"),
    canValidateRecon: can("validate_recon"),
    canEditForecast: can("edit_forecast"),
    canManageAccounts: can("manage_accounts"),
    canExport: can("export"),
    canViewSensitive: can("view_sensitive"),
    canClosePeriod: can("close_period"),
    canAudit: can("audit"),
  };
  CODES_CACHE.set(key, perms);
  return perms;
}
