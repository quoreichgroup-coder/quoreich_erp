import { useTranslation } from "react-i18next";
import { GenericRolesPanel } from "@/components/GenericRolesPanel";
import {
  useMyRiskRoles, useTenantRiskRoles, useRiskRoleAudit, useAssignRiskRole,
} from "@/hooks/use-risk-data";
import {
  ALL_RISK_ACTIONS, ALL_RISK_ROLES,
  ACTION_LABELS, ROLE_LABELS, REQUIRED_ROLES,
  violatesRiskSoD, canDo, actionTooltip,
} from "@/lib/risk-roles";

export function RiskRolesPanel() {
  const { t } = useTranslation("grc");
  const perms = useMyRiskRoles();
  return (
    <GenericRolesPanel
      moduleLabel={t("roles.module_risks")}
      filePrefix="risk-role-audit"
      sodHint={t("roles.sod_risks")}
      roles={ALL_RISK_ROLES}
      actions={ALL_RISK_ACTIONS}
      roleLabels={ROLE_LABELS}
      actionLabels={ACTION_LABELS}
      requiredRoles={REQUIRED_ROLES}
      violatesSoD={violatesRiskSoD}
      canExport={canDo(perms, "export")}
      exportTooltip={actionTooltip(perms, "export", t("roles.export_audit"))}
      useTenantRoles={useTenantRiskRoles}
      useAudit={useRiskRoleAudit}
      useAssign={useAssignRiskRole}
    />
  );
}
