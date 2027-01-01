import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { downtimeStopRequest } from "@/api/downtime";
import type { DowntimeGaps, DowntimePlans, DowntimeRegister, DowntimeStop, DowntimeStopDetail } from "@/lib/downtime-stops";

export const downtimeStopsKey = (tenant: string) => ["downtime-stops", tenant];
/** `todo` : encore ouvert, sans motif, ou de durée à vérifier. */
export type StopFilter = { status: string; point_id: string; from: string; to: string; to_qualify: boolean; search: string; todo?: boolean; to_review?: boolean; equipment_id?: string };
export const NO_FILTER: StopFilter = { status: "", point_id: "", from: "", to: "", to_qualify: false, search: "" };

/** Les 500 arrêts les plus récents du filtre ; `total` dit s'il en existe d'autres. */
export function useDowntimeRegister(tenant: string, filter: StopFilter, limit = 500) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "register", filter, limit], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeStopRequest<DowntimeRegister>(tenant, "snapshot", { ...filter, limit, offset: 0 }),
  });
}

export function useDowntimeStop(tenant: string, id: string) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "detail", id], retry: false,
    queryFn: () => downtimeStopRequest<DowntimeStopDetail>(tenant, "detail", { stop_id: id }),
  });
}

/** Toutes les pages du filtre : un export ne doit jamais s'arrêter aux lignes chargées. */
export async function allStops(tenant: string, filter: StopFilter): Promise<DowntimeStop[]> {
  const stops = new Map<string, DowntimeStop>();
  for (let offset = 0; ; offset += 2000) {
    const page = await downtimeStopRequest<DowntimeRegister>(tenant, "snapshot", { ...filter, limit: 2000, offset });
    page.stops.forEach((stop) => stops.set(stop.id, stop));
    if (page.stops.length < 2000 || offset + 2000 >= page.total) return [...stops.values()];
  }
}

/** Arrêts planifiés par la Maintenance de J-7 à J+30 : les retards récents et ce qui vient. */
export function plannedPeriod(today = new Date()) {
  const day = (shift: number) => new Date(today.getTime() - today.getTimezoneOffset() * 60_000 + shift * 86_400_000).toISOString().slice(0, 10);
  return { from: day(-7), to: day(30) };
}
/** Écarts entre les arrêts et les avis de maintenance, sur un an au plus. */
export function useDowntimeGaps(tenant: string, period: { from: string; to: string }) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "gaps", period], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeStopRequest<DowntimeGaps>(tenant, "gaps", period),
  });
}
export function useDowntimePlans(tenant: string, period: { from: string; to: string }) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "planned", period], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeStopRequest<DowntimePlans>(tenant, "planned", period),
  });
}
