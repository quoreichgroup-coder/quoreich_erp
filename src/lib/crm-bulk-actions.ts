// RBAC gate for bulk opportunity actions.
// Server-side (RPC + RLS) is the source of truth, but we ALSO gate client-side
// so that a tampered request (e.g. selection forced via devtools) still fails fast
// with a clear reason BEFORE any network call.

import { canDo, type CrmAction, type CrmPerms } from "@/lib/crm-roles";
import { lazyValue } from "@/i18n/lazy-value";
import { tr } from "@/i18n";

export type CrmBulkAction = "change_stage" | "assign" | "archive";

export const BULK_ACTION_REQUIRED: Record<CrmBulkAction, CrmAction> = {
  change_stage: "edit",
  assign: "edit",
  // Archiving is an UPDATE to status, so the database requires edit permission.
  archive: "edit",
};

export const BULK_ACTION_LABEL = lazyValue((): Record<CrmBulkAction, string> => ({
  change_stage: tr("crm:bulk.change_stage"),
  assign: tr("crm:bulk.assign"),
  archive: tr("crm:bulk.archive"),
}));

export type BulkCheck =
  | { ok: true }
  | { ok: false; reason: "no_selection" | "forbidden"; message: string };

export function canPerformBulk(perms: CrmPerms | undefined, action: CrmBulkAction): boolean {
  return canDo(perms, BULK_ACTION_REQUIRED[action]);
}

export function assertBulkAllowed(
  perms: CrmPerms | undefined,
  action: CrmBulkAction,
  ids: string[],
): BulkCheck {
  if (!Array.isArray(ids) || ids.length === 0) {
    return { ok: false, reason: "no_selection", message: tr("crm:bulk.no_selection") };
  }
  if (!canPerformBulk(perms, action)) {
    return {
      ok: false,
      reason: "forbidden",
      message: tr("crm:bulk.forbidden", { action: BULK_ACTION_LABEL[action] }),
    };
  }
  return { ok: true };
}
