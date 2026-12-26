import { useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TaskListsTab } from "@/components/maintenance/MaintenanceTaskLists";
import { ClassesTab } from "@/components/maintenance/MaintenanceClasses";
import { CalendarsTab } from "@/components/maintenance/MaintenanceCalendars";
import { MaintenancePage } from "@/components/maintenance/MaintenanceCommon";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { EquipmentTab } from "@/components/maintenance/equipment/EquipmentTab";
import { LocationsTab } from "@/components/maintenance/equipment/LocationsTab";
import { MaintenanceCrews } from "@/components/maintenance/MaintenanceCrews";
import { MaintenanceWarranties } from "@/components/maintenance/MaintenanceWarranties";
import { CriticalPartsTab } from "@/components/maintenance/reliability/CriticalPartsTab";
import { WorkCentersTab } from "@/components/maintenance/equipment/WorkCentersTab";

export default function MaintenanceMasterData() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab = ["locations", "work-centers", "calendars", "task-lists", "classes", "crews", "warranties", "critical-parts"].includes(requested ?? "") ? requested! : "equipment";
  return <MaintenancePage title={tr("maintenance:master_data.donnees_de_base_de_maintenance")}
    description={tr("maintenance:master_data.les_equipements_viennent_du_registre_stocks")}>
    {({ tenantId, setup }) => <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
      <TabsList>
        <TabsTrigger value="equipment">{tr("maintenance:master_data.equipements")}</TabsTrigger>
        <TabsTrigger value="locations">{tr("maintenance:master_data.emplacements_fonctionnels")}</TabsTrigger>
        <TabsTrigger value="work-centers">{tr("maintenance:master_data.postes_de_travail")}</TabsTrigger>
        <TabsTrigger value="calendars">{tr("maintenance:master_data.calendriers")}</TabsTrigger>
        <TabsTrigger value="task-lists">{tr("maintenance:master_data.gammes")}</TabsTrigger>
        <TabsTrigger value="classes">{tr("maintenance:master_data.classes")}</TabsTrigger>
        <TabsTrigger value="crews">{tr("maintenance:master_data.equipes")}</TabsTrigger>
        <TabsTrigger value="warranties">{tr("maintenance:master_data.garanties")}</TabsTrigger>
        <TabsTrigger value="critical-parts">{tr("maintenance:reliability.parts_title")}</TabsTrigger>
      </TabsList>
      <TabsContent value="equipment"><EquipmentTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="locations"><LocationsTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="work-centers"><WorkCentersTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="calendars"><CalendarsTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="task-lists"><TaskListsTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="classes"><ClassesTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="crews"><MaintenanceCrews tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="warranties"><MaintenanceWarranties tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="critical-parts"><CriticalPartsTab tenantId={tenantId} setup={setup} /></TabsContent>
    </Tabs>}
  </MaintenancePage>;
}
