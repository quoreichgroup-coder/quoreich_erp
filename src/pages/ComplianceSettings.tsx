import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { ComplianceRolesPanel } from "@/components/ComplianceRolesPanel";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { useComplianceSettings, useGrcPerms, useSaveComplianceSettings } from "@/hooks/use-grc";

/* Conformité → Paramètres : séparation des tâches sur la clôture des constats ; rôles. */
export default function ComplianceSettings() {
  const { t } = useTranslation("grc");
  const perms = useGrcPerms();
  const { data } = useComplianceSettings();
  const save = useSaveComplianceSettings();
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.compliance"), href: "/compliance" }, { label: t("shared.settings") }]} />
      <GuidanceBanner title={t("compliance_settings.guidance_title")} description={t("compliance_settings.guidance")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("compliance_settings.title")}</span>} />
      <section className="bg-card border border-border rounded-lg p-4 space-y-2" data-testid="compliance-settings">
        <h2 className="text-sm font-semibold">{t("compliance.findings")}</h2>
        <label className="flex items-center gap-2 text-xs min-h-11">
          <input type="checkbox" disabled={!perms.complianceSettings || !data || save.isPending} checked={data?.issue_second_person ?? true}
            onChange={(e) => save.mutate({ issue_second_person: e.target.checked })} />
          {t("compliance_settings.second_person")}
        </label>
        {!perms.complianceSettings && <p className="text-xs text-muted-foreground">{t("compliance_settings.right_required")}</p>}
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t("shared.roles")}</h2>
        <p className="text-xs text-muted-foreground">{t("compliance_settings.rights")}</p>
        <ComplianceRolesPanel />
      </section>
    </PageShell>
  );
}
