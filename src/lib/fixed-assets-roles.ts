// Centralised RBAC mapping for Fixed Assets actions — mirrors treasury-roles.ts.

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";

export type FixedAssetRole = "asset_clerk" | "asset_accountant" | "asset_controller" | "asset_admin";

export type FixedAssetAction =
  | "create_asset"
  | "edit_asset"
  | "put_in_service"
  | "run_depreciation"
  | "dispose"
  | "manage_categories"
  | "export"
  | "view_sensitive";

export const REQUIRED_ROLES: Record<FixedAssetAction, FixedAssetRole[]> = {
  create_asset:       ["asset_clerk", "asset_accountant", "asset_admin"],
  edit_asset:         ["asset_clerk", "asset_accountant", "asset_admin"],
  put_in_service:     ["asset_accountant", "asset_admin"],
  run_depreciation:   ["asset_accountant", "asset_controller", "asset_admin"],
  dispose:            ["asset_accountant", "asset_admin"],
  manage_categories:  ["asset_admin"],
  export:             ["asset_accountant", "asset_controller", "asset_admin"],
  view_sensitive:     ["asset_clerk", "asset_accountant", "asset_controller", "asset_admin"],
};

export const ACTION_LABELS = lazyValue((): Record<FixedAssetAction, string> => ({
  create_asset:      tr("assets:roles.action_create_asset"),
  edit_asset:        tr("assets:roles.action_edit_asset"),
  put_in_service:    tr("assets:roles.action_put_in_service"),
  run_depreciation:  tr("assets:roles.action_run_depreciation"),
  dispose:           tr("assets:roles.action_dispose"),
  manage_categories: tr("assets:roles.action_manage_categories"),
  export:            tr("assets:roles.action_export"),
  view_sensitive:    tr("assets:roles.action_view_sensitive"),
}));

export const ALL_FA_ACTIONS: FixedAssetAction[] = [
  "create_asset", "edit_asset", "put_in_service", "run_depreciation",
  "dispose", "manage_categories", "export", "view_sensitive",
];
export const ALL_FA_ROLES: FixedAssetRole[] = [
  "asset_clerk", "asset_accountant", "asset_controller", "asset_admin",
];

export const ROLE_LABELS = lazyValue((): Record<FixedAssetRole, string> => ({
  asset_clerk:      tr("assets:roles.role_asset_clerk"),
  asset_accountant: tr("assets:roles.role_asset_accountant"),
  asset_controller: tr("assets:roles.role_asset_controller"),
  asset_admin:      tr("assets:roles.role_asset_admin"),
}));

export type FixedAssetPerms = {
  canCreate: boolean;
  canEdit: boolean;
  canPutInService: boolean;
  canRunDepreciation: boolean;
  canDispose: boolean;
  canManageCategories: boolean;
  canExport: boolean;
  canViewSensitive: boolean;
};

/** Convertit exactement le catalogue serveur en droits UI; aucune capability voisine n'implique l'accès financier. */
export function fixedAssetPermsFromPermissions(permissions: readonly string[] | undefined): FixedAssetPerms {
  const has = new Set(permissions ?? []);
  const manage = has.has("assets.manage");
  const depreciate = has.has("assets.depreciate");
  const dispose = has.has("assets.dispose");
  return {
    canCreate: manage,
    canEdit: manage,
    canPutInService: manage,
    canRunDepreciation: depreciate,
    canDispose: dispose,
    canManageCategories: has.has("assets.settings"),
    canExport: depreciate || dispose,
    canViewSensitive: has.has("assets.view_sensitive"),
  };
}

export function canDo(perms: FixedAssetPerms | undefined, action: FixedAssetAction): boolean {
  if (!perms) return false;
  switch (action) {
    case "create_asset":       return perms.canCreate;
    case "edit_asset":         return perms.canEdit;
    case "put_in_service":     return perms.canPutInService;
    case "run_depreciation":   return perms.canRunDepreciation;
    case "dispose":            return perms.canDispose;
    case "manage_categories":  return perms.canManageCategories;
    case "export":             return perms.canExport;
    case "view_sensitive":     return perms.canViewSensitive;
  }
}

export function missingRoleHint(action: FixedAssetAction): string {
  const rights: Record<FixedAssetAction, string> = {
    create_asset: "assets.manage", edit_asset: "assets.manage", put_in_service: "assets.manage",
    run_depreciation: "assets.depreciate", dispose: "assets.dispose", manage_categories: "assets.settings",
    export: tr("assets:roles.either_right", { first: "assets.depreciate", second: "assets.dispose" }), view_sensitive: "assets.view_sensitive",
  };
  return tr("assets:roles.locked", { rights: rights[action] });
}

export function actionTooltip(
  perms: FixedAssetPerms | undefined,
  action: FixedAssetAction,
  enabledLabel?: string,
): string {
  return canDo(perms, action) ? (enabledLabel ?? "") : missingRoleHint(action);
}

export function maskAmount(perms: FixedAssetPerms | undefined, value: number | string | null | undefined): string {
  if (canDo(perms, "view_sensitive")) {
    if (value == null) return "—";
    return typeof value === "number" ? formatNumber(Math.round(value)) : String(value);
  }
  return "•••••";
}

export const FIXED_ASSET_ROLE_LABELS = lazyValue((): { value: FixedAssetRole; label: string }[] => [
  { value: "asset_clerk",      label: tr("assets:roles.option_asset_clerk") },
  { value: "asset_accountant", label: tr("assets:roles.option_asset_accountant") },
  { value: "asset_controller", label: tr("assets:roles.option_asset_controller") },
  { value: "asset_admin",      label: tr("assets:roles.option_asset_admin") },
]);
