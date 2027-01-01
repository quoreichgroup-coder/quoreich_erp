import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { StopStatus } from "@/components/downtime/common";
import { NO_FILTER, useDowntimeRegister } from "@/hooks/use-downtime-stops";
import { useActiveModules } from "@/hooks/use-active-modules";
import { useMyAccess } from "@/hooks/use-my-access";
import { duration, showSiteTime } from "@/lib/downtime-stops";

/** Derniers arrêts de production d'une machine, dans sa fiche de Maintenance. Absent sans le module Arrêts ou sans droit de lecture. */
export function EquipmentStops({ tenantId, equipmentId }: { tenantId: string; equipmentId: string }) {
  const modules = useActiveModules(), access = useMyAccess();
  return modules.data?.includes("Downtime") && access.data?.permissions.includes("downtime.read") ? <Stops tenantId={tenantId} equipmentId={equipmentId} /> : null;
}

function Stops({ tenantId, equipmentId }: { tenantId: string; equipmentId: string }) {
  const { t } = useTranslation("downtime");
  const register = useDowntimeRegister(tenantId, { ...NO_FILTER, equipment_id: equipmentId }, 5);
  const link = "underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center";
  return <Section id="eam-sheet-stops" title={t("equipment.title")}>
    <LoadError query={register} />
    {register.data && <>
      <LinesTable label={t("equipment.title")} empty={t("equipment.empty")}
        columns={[{ label: t("stops.columns.number"), whole: true, wide: true }, { label: t("stops.columns.reason"), primary: true }, { label: t("stops.columns.start") }, { label: t("stops.columns.duration"), numeric: true }, { label: t("stops.columns.status") }]}
        rows={register.data.stops.map((stop) => ({ key: stop.id, cells: [<Link className={link} to={`/downtime/transactions?stop=${stop.id}`}>{stop.number}</Link>,
          [...new Set(stop.segments.map((part) => part.reason_name ?? t("stops.toQualify")))].join(", "), showSiteTime(stop.started), duration(stop.minutes), <StopStatus status={stop.status} />] }))} />
      {register.data.total > register.data.stops.length && <Link className={link} to={`/downtime/transactions?equipment=${equipmentId}`}>{t("equipment.all", { n: register.data.total })}</Link>}</>}
  </Section>;
}
