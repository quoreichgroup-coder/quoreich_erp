import { PageHeader } from "@/components/PageHeader";
import { AuthorizationsPanel } from "@/components/AuthorizationsPanel";
import { useState } from "react";
import { CrmCardsCard } from "@/components/crm/CrmCardsCard";
import { CrmListsCard } from "@/components/crm/CrmListsCard";
import { CrmRulesCard } from "@/components/crm/CrmRulesCard";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ShieldAlert, UserPlus, Trash2 } from "lucide-react";
import {
  useMyCrmRoles, useTenantCrmRoles, useAssignCrmRole,
} from "@/hooks/use-crm-data";
import {
  ALL_CRM_ROLES, ROLE_LABELS,
  violatesCrmSoD, type CrmRole,
} from "@/lib/crm-roles";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

export default function CrmSettings() {
  useTranslation("crm");
  const perms = useMyCrmRoles();
  const { data: tenantRoles } = useTenantCrmRoles();
  const assign = useAssignCrmRole();

  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<CrmRole>("crm_agent");
  const [reason, setReason] = useState("");

  if (!perms.canManageSettings) {
    return (
      <PageShell>
        <div className="space-y-3">
          <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("common:workspace.settings") }]} />
          <PageHeader title={tr("crm:settings.title")} />
          <Card><CardContent className="py-6 text-center text-xs text-muted-foreground">
            <ShieldAlert className="w-5 h-5 mx-auto mb-2 text-warning" />
            {tr("crm:settings.restricted")}
          </CardContent></Card>
          <AuthorizationsPanel permissionsOnly />
        </div>
      </PageShell>
    );
  }

  const targetRoles = (tenantRoles?.get(userId) ?? []) as CrmRole[];
  const conflict = userId && violatesCrmSoD(targetRoles, role);

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("common:workspace.settings") }]} />
        <PageHeader title={tr("crm:settings.title")} />
      <GuidanceBanner title={tr("crm:settings.title")} description={tr("crm:settings.description")} />

        <CrmRulesCard />
        <CrmListsCard />
        <CrmCardsCard />

        <Card>
          <CardHeader className="py-2"><CardTitle className="text-xs">{tr("crm:settings.grant_revoke")}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <div className="md:col-span-2 space-y-1">
                <span className="block text-[11px]">{tr("crm:settings.member")}</span>
                <TeamMemberSelect label={tr("crm:settings.member")} value={userId || null} onChange={(id) => setUserId(id ?? "")} className="h-8 text-xs" />
              </div>
              <label className="block space-y-1">
                <span className="text-[11px]">{tr("crm:shared.role")}</span>
                <Select value={role} onValueChange={(v) => setRole(v as CrmRole)}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ALL_CRM_ROLES.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px]">{tr("crm:audit.reason")}</span>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("crm:settings.optional")} className="h-8 text-xs" />
              </label>
            </div>

            {conflict && (
              <div className="flex items-center gap-2 text-[11px] text-destructive p-2 border border-destructive/40 rounded">
                <ShieldAlert className="w-3.5 h-3.5" />
                {tr("crm:settings.sod_conflict")}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm" className="h-8 text-xs"
                disabled={!userId.trim() || !!conflict || assign.isPending}
                onClick={() => assign.mutate({ target_user: userId.trim(), role, action: "grant", reason: reason || undefined })}
              >
                <UserPlus className="w-3.5 h-3.5 mr-1" /> {tr("crm:settings.grant")}
              </Button>
              <Button
                size="sm" variant="outline" className="h-8 text-xs"
                disabled={!userId.trim() || assign.isPending}
                onClick={() => assign.mutate({ target_user: userId.trim(), role, action: "revoke", reason: reason || undefined })}
              >
                <Trash2 className="w-3.5 h-3.5 mr-1" /> {tr("crm:settings.revoke")}
              </Button>
            </div>
          </CardContent>
        </Card>

        <AuthorizationsPanel permissionsOnly />
      </div>
    </PageShell>
  );
}
