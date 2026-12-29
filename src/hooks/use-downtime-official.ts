import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { downtimeOfficialRequest } from "@/api/downtime";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import { validPeriod, type OfficialDetail, type OfficialList, type OfficialPreview, type OfficialScope, type OfficialSituation } from "@/lib/downtime-official";

/** Sous la clé des arrêts : rouvrir un quart rend un rapport publié « à réviser ». */
export function useOfficialReports(tenant: string, status: OfficialSituation, limit = 500) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "officials", status, limit], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeOfficialRequest<OfficialList>(tenant, "list", { status, limit, offset: 0 }),
  });
}

export function useOfficialReport(tenant: string, id: string, version: string) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "official", id, version], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeOfficialRequest<OfficialDetail>(tenant, "detail", { report_id: id, shown_version: version }),
  });
}

/** Ce qui serait publié maintenant. Pas d'ancien aperçu à l'écran pendant qu'un autre périmètre se calcule. */
export function useOfficialPreview(tenant: string, scope: OfficialScope) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "official-preview", scope], enabled: Boolean(scope.site_id) && validPeriod(scope), retry: false,
    queryFn: () => downtimeOfficialRequest<OfficialPreview>(tenant, "preview", scope),
  });
}
