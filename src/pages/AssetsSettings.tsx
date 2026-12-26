import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";


import { ArrowRight, Settings, BookOpen, Shield } from "lucide-react";
import { cn } from "@/lib/utils";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { ModulePostingSettings, PostingPendingNotice } from "@/components/AccountSets";
import { FixedAssetsRolesPanel } from "@/components/FixedAssetsRolesPanel";
import { AssetCategoriesPanel, AssetSettingsCard } from "@/components/AssetAccountingPanels";
import { useTranslation } from "react-i18next";

const tabs = [
  { id: "general", label: "settings.tab_general", icon: Settings },
  { id: "roles", label: "settings.tab_roles", icon: Shield },
  { id: "glposting", label: "settings.tab_posting", icon: BookOpen },
];

/*
 * Paramètres des immobilisations (V75) : catégories avec leurs comptes, méthode (linéaire / dégressif) et
 * coefficients dégressifs, prorata du premier mois — tout est réel et modifiable dans le premier onglet.
 * Les onglets de démonstration (méthodes, correspondances, cycles de maintenance) ont disparu : la
 * maintenance n'est pas gérée aujourd'hui.
 */
export default function AssetsSettings() {
  const { t } = useTranslation("assets");
  const [activeTab, setActiveTab] = useState("general");

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("settings.bc_finance") }, { label: t("settings.bc_assets"), href: "/assets" }, { label: t("settings.bc_settings") }]} />
      <GuidanceBanner title={t("settings.banner_title")} description={t("settings.banner_description")} />

      <PageHeader title={t("settings.title")} />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={t("settings.tabs_label")} className="flex gap-1 border-b border-border mb-4 max-w-full overflow-x-auto">
        {tabs.map(tab => (
          <TabsTrigger value={tab.id} key={tab.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors",
              activeTab === tab.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <tab.icon className="w-3.5 h-3.5" />{t(tab.label)}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="general">{activeTab === "general" && <div className="space-y-4"><AssetCategoriesPanel /><AssetSettingsCard /></div>}</TabsContent>

      <TabsContent value="roles">{activeTab === "roles" && <FixedAssetsRolesPanel />}</TabsContent>

      <TabsContent value="glposting">{activeTab === "glposting" && <div className="flex flex-col gap-4"><ModulePostingSettings modules={["FA"]} extra={
        <p className="text-xs text-muted-foreground">{t("settings.posting_note")}</p>} /><GlTransferPanel module="ASSETS" /></div>}</TabsContent>


      </Tabs>
    </PageShell>
  );
}
