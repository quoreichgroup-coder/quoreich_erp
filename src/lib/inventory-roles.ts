// Centralised mapping from Inventory UI actions to the RBAC permission flag
// returned by `useMyInventoryRoles`, plus a human-readable hint listing the
// roles that grant the action. Used to gate buttons/menus and explain to the
// user (via tooltip + aria-label) why an action is disabled.

import { tr } from "@/i18n";

export type InventoryAction =
  | "move"        // create stock movement (receipt/issue/transfer-in/out)
  | "adjust"      // create adjustment movement
  | "transfer"    // transfer between warehouses
  | "count"       // create / edit inventory count
  | "post_count"  // post (validate) an inventory count
  | "close"       // close monthly inventory period (snapshot + lock)
  | "export";     // CSV / Excel export of inventory data

const REQUIRED_ROLES: Record<InventoryAction, string[]> = {
  move:       ["inventory_clerk", "inventory_manager", "inventory_controller"],
  adjust:     ["inventory_manager", "inventory_controller"],
  transfer:   ["inventory_clerk", "inventory_manager", "inventory_controller"],
  count:      ["inventory_clerk", "inventory_manager", "inventory_controller"],
  post_count: ["inventory_manager", "inventory_controller"],
  close:      ["inventory_controller"],
  export:     ["inventory_manager", "inventory_controller"],
};

// Le français sert de repli : un écran qui n'a pas chargé l'espace « inventory » affiche le texte, jamais une clé.
const ROLE_LABELS: Record<string, string> = {
  inventory_clerk:      "Magasinier",
  inventory_manager:    "Responsable Stock",
  inventory_controller: "Contrôleur Stock",
};
const roleLabel = (role: string) =>
  ROLE_LABELS[role] ? tr(`inventory:roles.role_${role}`, { defaultValue: ROLE_LABELS[role] }) : role;

export type InventoryPerms = {
  canMove: boolean;
  canAdjust: boolean;
  canTransfer: boolean;
  canCount: boolean;
  canPostCount: boolean;
  canClose?: boolean;
  canExport: boolean;
};

export function canDo(perms: InventoryPerms | undefined, action: InventoryAction): boolean {
  if (!perms) return false;
  switch (action) {
    case "move":       return perms.canMove;
    case "adjust":     return perms.canAdjust;
    case "transfer":   return perms.canTransfer;
    case "count":      return perms.canCount;
    case "post_count": return perms.canPostCount;
    case "close":      return perms.canClose ?? false;
    case "export":     return perms.canExport;
  }
}

/** Droit du catalogue requis par chaque action (attribuable à tout rôle, Paramètres → Rôles et autorisations). */
const PERMISSION_LABELS: Record<InventoryAction, string> = {
  move: "Mouvements de stock", adjust: "Ajustements de stock", transfer: "Transferts entre dépôts",
  count: "Comptages d'inventaire", post_count: "Validation des inventaires", close: "Clôture des stocks",
  export: "Exporter les données de stock",
};

export function missingRoleHint(action: InventoryAction): string {
  const permission = tr(`inventory:roles.perm_${action}`, { defaultValue: PERMISSION_LABELS[action] });
  const roles = REQUIRED_ROLES[action].map(roleLabel).join(", ");
  return tr("inventory:roles.locked", {
    permission, roles,
    defaultValue: "Action verrouillée — droit requis : « {{permission}} » (attribuable à tout rôle). Rôles par défaut : {{roles}}.",
  });
}

export function actionTooltip(
  perms: InventoryPerms | undefined,
  action: InventoryAction,
  enabledLabel?: string,
): string {
  return canDo(perms, action) ? (enabledLabel ?? "") : missingRoleHint(action);
}
