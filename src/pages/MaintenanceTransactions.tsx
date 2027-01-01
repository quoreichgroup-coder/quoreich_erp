import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MaintenancePlanning } from "@/components/maintenance/MaintenancePlanning";
import { MaintenancePreventive } from "@/components/maintenance/MaintenancePreventive";
import { MaintenancePage } from "@/components/maintenance/MaintenanceCommon";
import { canReadClaims } from "@/lib/maintenance-claims";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { NotificationsTab } from "@/components/maintenance/notifications/NotificationsTab";
import { OrdersTab } from "@/components/maintenance/orders/OrdersTab";

// Lot E2 : « Mes travaux » chargé à part, seulement quand l'onglet est ouvert.
// Lot E3b : réclamations de garantie, chargées à part.
const MaintenanceClaims = lazy(() => import("@/components/maintenance/MaintenanceClaims").then((m) => ({ default: m.MaintenanceClaims })));
// V500 : prélèvement à part, comme au magasin.
const Picking = lazy(() => import("@/components/maintenance/orders/Picking").then((m) => ({ default: m.Picking })));
const MyWork = lazy(() => import("@/components/maintenance/MaintenanceTechnicians").then((m) => ({ default: m.MyWork })));

export default function MaintenanceTransactions() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab = requested === "orders" || requested === "preventive" || requested === "planning" || requested === "my-work" || requested === "picking" || requested === "claims" ? requested : "notifications";
  return <MaintenancePage title={tr("maintenance:transactions.transactions_de_maintenance")}
    description={tr("maintenance:transactions.declarez_une_anomalie_sur_un_equipement")}>
    {({ tenantId, setup }) => <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
      <TabsList>
        <TabsTrigger value="notifications">{tr("maintenance:transactions.notifications")}</TabsTrigger>
        <TabsTrigger value="orders">{tr("maintenance:transactions.ordres_de_travail")}</TabsTrigger>
        <TabsTrigger value="picking">{tr("maintenance:pick.tab")}</TabsTrigger>
        <TabsTrigger value="preventive">{tr("maintenance:transactions.preventif")}</TabsTrigger>
        <TabsTrigger value="planning">{tr("maintenance:transactions.planification")}</TabsTrigger>
        {setup.permissions["maintenance.execute"] === true && <TabsTrigger value="my-work">{tr("maintenance:technicians.tab")}</TabsTrigger>}
        {canReadClaims(setup) && <TabsTrigger value="claims">{tr("maintenance:claims.tab")}</TabsTrigger>}
      </TabsList>
      <TabsContent value="notifications"><NotificationsTab tenantId={tenantId} setup={setup} selected={params.get("notification")}
        onSelect={(id) => setParams(id ? { tab: "notifications", notification: id } : { tab: "notifications" })}
        onOrder={(id) => setParams({ tab: "orders", order: id })} /></TabsContent>
      <TabsContent value="orders"><OrdersTab tenantId={tenantId} setup={setup} selected={params.get("order")}
        onSelect={(id) => setParams(id ? { tab: "orders", order: id } : { tab: "orders" })} /></TabsContent>
      <TabsContent value="picking"><Suspense fallback={null}><Picking tenantId={tenantId} setup={setup} onOpenOrder={(id) => setParams({ tab: "orders", order: id })} /></Suspense></TabsContent>
      <TabsContent value="my-work"><Suspense fallback={null}><MyWork tenantId={tenantId}
        onOpenOrder={(id) => setParams({ tab: "orders", order: id })} /></Suspense></TabsContent>
      <TabsContent value="claims"><Suspense fallback={null}><MaintenanceClaims tenantId={tenantId} setup={setup} /></Suspense></TabsContent>
      <TabsContent value="preventive"><MaintenancePreventive tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="planning"><MaintenancePlanning tenantId={tenantId} setup={setup} view={params.get("view")}
        onView={(view) => setParams({ tab: "planning", ...(view ? { view } : {}) }, { replace: true })}
        onOpenOrder={(id) => setParams({ tab: "orders", order: id })} /></TabsContent>
    </Tabs>}
  </MaintenancePage>;
}
