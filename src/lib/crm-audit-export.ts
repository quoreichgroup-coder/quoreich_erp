// Preview rows for CRM audit exports (CSV/PDF), gated by RBAC.
// Returns the exact rows + columns that will be emitted, plus a warning string
// when sensitive fields are masked or unavailable.

import { ROLE_LABELS, type CrmRole, type CrmPerms, canDo } from "@/lib/crm-roles";
import type { CrmActivity, CrmRoleAuditRow } from "@/hooks/use-crm-data";
import { formatDateTime } from "@/lib/locale-format";
import { tr } from "@/i18n";

export type AuditExportKind = "roles" | "stages";

export type AuditPreviewColumn = { key: string; header: string };

export type AuditPreview = {
  kind: AuditExportKind;
  columns: AuditPreviewColumn[];
  rows: Array<Record<string, string>>;
  totalCount: number;
  maskedFields: string[];
  warning: string | null;
  canExport: boolean;
  blockedReason: string | null;
};

/** Ce que l'écran sait nommer : aucun identifiant technique n'est montré. */
export type AuditNames = { member: (id: string | null | undefined) => string; opportunity: (id: string | null | undefined) => { number: string; name: string } | undefined };

function maskUser(perms: CrmPerms | undefined, names: AuditNames, id: string | null | undefined): string {
  if (!id) return "—";
  return canDo(perms, "view_sensitive") ? names.member(id) || "—" : "•••";
}
function opportunityLabel(perms: CrmPerms | undefined, names: AuditNames, id: string | null | undefined): string {
  if (!id) return "—";
  const found = names.opportunity(id);
  if (!found) return tr("crm:audit.deleted_opportunity");
  return canDo(perms, "view_sensitive") ? `${found.number} · ${found.name}` : found.number;
}
function maskReason(perms: CrmPerms | undefined, reason: string | null | undefined): string {
  if (!reason) return "—";
  return canDo(perms, "view_sensitive") ? reason : "•••";
}
function maskSubject(perms: CrmPerms | undefined, subject: string): string {
  return canDo(perms, "view_sensitive") ? subject : subject.replace(/\b[\w-]{6,}\b/g, "•••");
}

export function buildRoleAuditPreview(
  perms: CrmPerms | undefined,
  rows: CrmRoleAuditRow[],
  names: AuditNames,
): AuditPreview {
  const sensitive = canDo(perms, "view_sensitive");
  const masked = sensitive ? [] : [tr("crm:audit.target_user"), tr("crm:audit.by"), tr("crm:audit.reason")];
  return {
    kind: "roles",
    columns: [
      { key: "date", header: tr("crm:shared.date") },
      { key: "action", header: tr("crm:shared.action") },
      { key: "role", header: tr("crm:shared.role") },
      { key: "target_user", header: tr("crm:audit.target_user") },
      { key: "performed_by", header: tr("crm:audit.by") },
      { key: "reason", header: tr("crm:audit.reason") },
    ],
    rows: rows.map((r) => ({
      date: formatDateTime(r.created_at, undefined, undefined, true),
      action: r.action === "grant" ? tr("crm:audit.granted") : tr("crm:audit.revoked"),
      role: ROLE_LABELS[r.role as CrmRole] ?? r.role,
      target_user: maskUser(perms, names, r.target_user_id),
      performed_by: maskUser(perms, names, r.performed_by),
      reason: maskReason(perms, r.reason),
    })),
    totalCount: rows.length,
    maskedFields: masked,
    warning: sensitive
      ? null
      : tr("crm:audit.masked_fields", { fields: masked.join(", ") }),
    canExport: canDo(perms, "export"),
    blockedReason: canDo(perms, "export")
      ? null
      : tr("crm:audit.export_locked"),
  };
}

export function buildStageAuditPreview(
  perms: CrmPerms | undefined,
  rows: CrmActivity[],
  names: AuditNames,
): AuditPreview {
  const sensitive = canDo(perms, "view_sensitive");
  const masked = sensitive ? [] : [tr("crm:audit.change"), tr("crm:audit.by")];
  return {
    kind: "stages",
    columns: [
      { key: "date", header: tr("crm:shared.date") },
      { key: "opportunity", header: tr("crm:shared.opportunity") },
      { key: "subject", header: tr("crm:audit.change") },
      { key: "by", header: tr("crm:audit.by") },
    ],
    rows: rows.map((a) => ({
      date: formatDateTime(a.created_at, undefined, undefined, true),
      opportunity: opportunityLabel(perms, names, a.opportunity_id),
      subject: maskSubject(perms, a.subject),
      by: maskUser(perms, names, a.created_by),
    })),
    totalCount: rows.length,
    maskedFields: masked,
    warning: sensitive
      ? null
      : tr("crm:audit.masked_fields", { fields: masked.join(", ") }),
    canExport: canDo(perms, "export"),
    blockedReason: canDo(perms, "export")
      ? null
      : tr("crm:audit.export_locked"),
  };
}
