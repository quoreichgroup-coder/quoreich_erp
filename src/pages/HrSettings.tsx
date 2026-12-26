import { HrContractSettingsCard } from "@/components/HrContractSettingsCard";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { ModulePostingSettings } from "@/components/AccountSets";
import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, Coins, Settings2, ShieldCheck, UsersRound } from "lucide-react";
import { PayrollSettingsCard } from "@/components/PayrollSettingsCard";
import { PayrollLedgerSettingsCard } from "@/components/PayrollLedgerPanels";
import { PayrollRuleVersionsPanel } from "@/components/PayrollRuleVersionsPanel";
import { HrMovementSettingsCard } from "@/components/HrMovementSettingsCard";
import { HrPayrollComponentsCard } from "@/components/HrPayrollComponentsCard";
import { PayrollTemplatesPanel } from "@/components/PayrollTemplatesPanel";
import { PayrollSalaryAdvanceSettingsCard } from "@/components/PayrollSalaryAdvanceSettingsCard";
import { HrExitSettingsCard } from "@/components/HrExitSettingsCard";
import { HrEmployeeNumberSettingsCard } from "@/components/HrEmployeeNumberSettingsCard";
import { useMyHrRoles } from "@/hooks/use-hr-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
export default function HrSettings() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const perms = useMyHrRoles();
  const { data: access } = useMyAccess();
  const [activeTab, setActiveTab] = useState("payroll");
  const tabs = [
    { id: "payroll", label: tr("hr:hr_settings.regles_de_paie"), icon: Settings2 },
    { id: "components", label: tr("hr:hr_settings.rubriques"), icon: Coins },
    { id: "salary-advances", label: tr("hr:hr_settings.avances_sur_salaire"), icon: Coins },
    { id: "exit", label: tr("hr:hr_settings.sortie_des_salaries"), icon: UsersRound },
    { id: "posting", label: tr("hr:hr_settings.comptabilisation"), icon: Coins },
    { id: "contracts", label: tr("hr:hr_settings.contrats_et_echeances"), icon: UsersRound },
    { id: "numbering", label: tr("hr:hr_settings.matricules"), icon: BadgeCheck },
    { id: "movements", label: tr("hr:hr_settings.referentiels_et_mouvements"), icon: UsersRound },
    { id: "rights", label: tr("hr:hr_settings.droits_et_roles"), icon: ShieldCheck },
  ];
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("hr:hr_settings.rh_paie") }, { label: tr("hr:hr_settings.parametres") }]} />
      <GuidanceBanner
        title={tr("hr:hr_settings.parametres_rh_paie")}
        description={tr("hr:hr_settings.configurez_ici_les_regles_de_paie")}
      />
      <PageHeader title={tr("hr:hr_settings.parametres_rh_paie")} />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)}>
        <TabsList aria-label={tr("hr:hr_settings.parametres_rh_paie")} className="mb-3">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} className="gap-1.5">
            <tab.icon className="h-3.5 w-3.5" />{tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={activeTab}>
      <div  className="mt-4 space-y-4">
        {activeTab === "payroll" && <><PayrollRuleVersionsPanel /><PayrollSettingsCard /><PayrollLedgerSettingsCard /></>}
        {activeTab === "components" && <><HrPayrollComponentsCard /><PayrollTemplatesPanel /></>}
        {activeTab === "salary-advances" && <PayrollSalaryAdvanceSettingsCard />}
        {activeTab === "exit" && <HrExitSettingsCard />}
        {activeTab === "posting" && <div className="flex flex-col gap-4"><ModulePostingSettings modules={["PAY"]} extra={
          <p className="text-xs text-muted-foreground">{tr("hr:hr_settings.un_compte_propre_a_une_rubrique")}</p>} /><GlTransferPanel module="PAYROLL" /></div>}
        {activeTab === "contracts" && <HrContractSettingsCard />}
        {activeTab === "numbering" && <HrEmployeeNumberSettingsCard canManage={(access?.permissions ?? []).includes("hr.manage_employee_number_settings")} />}
        {activeTab === "movements" && <HrMovementSettingsCard canManage={!!perms.canManageMovementSettings} />}
        {activeTab === "rights" && <section className="rounded-lg border border-border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 text-primary" />
            <div>
              <h2 className="text-sm font-medium">{tr("hr:hr_settings.roles_et_droits_rh")}</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {tr("hr:hr_settings.gerez_les_roles_systeme_ou_sur")}
              </p>
            </div>
          </div>
          <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
            <Link to="/settings?tab=roles">{tr("hr:hr_settings.ouvrir_les_roles_et_autorisations")}{" "}<ArrowRight className="h-3.5 w-3.5" /></Link>
          </Button>
        </section>}
      </div>
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}
