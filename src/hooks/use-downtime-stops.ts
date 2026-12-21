import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { downtimeStopRequest } from "@/api/downtime";
import type { DowntimeRegister, DowntimeStop, DowntimeStopDetail } from "@/lib/downtime-stops";

export const downtimeStopsKey = (tenant: string) => ["downtime-stops", tenant];
export type StopFilter = { status: string; point_id: string; from: string; to: string; to_qualify: boolean };

export function useDowntimeRegister(tenant: string, filter: StopFilter, offset: number) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "register", filter, offset], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeStopRequest<DowntimeRegister>(tenant, "snapshot", { ...filter, limit: 25, offset }),
  });
}

export function useDowntimeStop(tenant: string, id: string) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "detail", id], retry: false,
    queryFn: () => downtimeStopRequest<DowntimeStopDetail>(tenant, "detail", { stop_id: id }),
  });
}

/** Toutes les pages du filtre : un export ne doit jamais s'arrêter à la page affichée. */
export async function allStops(tenant: string, filter: StopFilter): Promise<DowntimeStop[]> {
  const stops = new Map<string, DowntimeStop>();
  for (let offset = 0; ; offset += 100) {
    const page = await downtimeStopRequest<DowntimeRegister>(tenant, "snapshot", { ...filter, limit: 100, offset });
    page.stops.forEach((stop) => stops.set(stop.id, stop));
    if (page.stops.length < 100 || offset + 100 >= page.total) return [...stops.values()];
  }
}
