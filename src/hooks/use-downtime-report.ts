import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { downtimeReportRequest } from "@/api/downtime";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import type { DowntimeCause, DowntimeContributions, DowntimeReportData, ReportFilter } from "@/lib/downtime-report";

/** Sous la clé des arrêts : déclarer, reprendre ou qualifier un arrêt recalcule le rapport. */
export function useDowntimeReport(tenant: string, filter: ReportFilter) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "report", filter], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeReportRequest<DowntimeReportData>(tenant, "summary", filter),
  });
}

/** Arrêts qui composent une barre du Pareto, avec les mêmes filtres. */
export function useDowntimeContributions(tenant: string, filter: ReportFilter, cause: DowntimeCause | undefined) {
  const data = { ...filter, reason: cause?.reason_id ?? "none", time_element: cause?.time_element };
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "contributions", data], enabled: Boolean(cause), retry: false,
    queryFn: () => downtimeReportRequest<DowntimeContributions>(tenant, "contributions", data),
  });
}
