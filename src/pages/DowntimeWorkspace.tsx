import { useTranslation } from "react-i18next";
import { Breadcrumb } from "@/components/Breadcrumb";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { DowntimeControl } from "@/components/downtime/DowntimeControl";
import { DowntimeMasterData } from "@/components/downtime/DowntimeMasterData";
import { DowntimeReport } from "@/components/downtime/DowntimeReport";
import { DowntimeRulesCard } from "@/components/downtime/DowntimeRulesCard";
import { DowntimeShifts } from "@/components/downtime/DowntimeShifts";
import { DowntimeStops } from "@/components/downtime/DowntimeStops";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";

export type DowntimeView = "overview" | "control" | "transactions" | "master-data" | "reporting" | "settings" | "shifts";

export default function DowntimeWorkspace({ view }: { view: DowntimeView }) {
  const { t } = useTranslation("downtime");
  // Les libellés du socle commun (grille, panneaux, onglets) vivent dans « maintenance ».
  useTranslation("maintenance");
  const tenant = useTenantId();
  const access = useMyAccess();
  const can = (permission: string) => access.data?.permissions.includes(permission) ?? false;
  const rights = { observe: can("downtime.observe"), declare: can("downtime.declare"), correct: can("downtime.correct"), notify: can("maintenance.notify"),
    approve: can("downtime.approve"), reopen: can("downtime.reopen"), export: can("downtime.export") };
  const title = t(`views.${view}.title`);
  const module = t("module");
  const id = tenant.data;

  return <PageShell>
    <Breadcrumb items={view === "overview" ? [{ label: module }] : [{ label: module, href: "/downtime" }, { label: title.split(" — ").at(-1)! }]} />
    <PageHeader title={title} description={t(`views.${view}.description`)} />
    {tenant.isError && <p role="alert">{tenant.error?.message}</p>}
    {access.isError && <p role="alert">{access.error?.message}</p>}
    {access.data && !can("downtime.read") && <p role="alert">{t("noAccess")}</p>}
    {id && can("downtime.read") && <>
      {(view === "transactions" || view === "shifts") && <TransactionTabsBar module="/downtime" labels={{ nav: t("tabs.nav"), tabs: [t("tabs.stops"), t("tabs.shifts")] }} />}
      {view === "master-data" && <DowntimeMasterData tenant={id} canManage={can("downtime.master")} canExport={rights.export} />}
      {view === "settings" && <DowntimeRulesCard tenant={id} canEdit={can("downtime.settings")} />}
      {view === "control" && <DowntimeControl tenant={id} rights={rights} />}
      {view === "transactions" && <DowntimeStops tenant={id} rights={rights} />}
      {(view === "overview" || view === "reporting") && <DowntimeReport key={view} tenant={id} view={view} rights={rights} />}
      {view === "shifts" && <DowntimeShifts tenant={id} rights={rights} />}
    </>}
  </PageShell>;
}
