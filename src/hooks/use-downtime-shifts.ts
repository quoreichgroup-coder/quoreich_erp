import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { downtimeShiftRequest } from "@/api/downtime";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import type { ShiftDetail, ShiftFilter, ShiftKey, ShiftList, ShiftRow } from "@/lib/downtime-shifts";

/** Sous la clé des arrêts : un arrêt corrigé change le relevé de son quart. */
export function useDowntimeShifts(tenant: string, filter: ShiftFilter, offset: number) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "shifts", filter, offset], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeShiftRequest<ShiftList>(tenant, "list", { ...filter, limit: 25, offset }),
  });
}

export function useDowntimeShift(tenant: string, shift: ShiftKey, revision: string) {
  return useQuery({
    queryKey: [...downtimeStopsKey(tenant), "shift", shift, revision], retry: false, placeholderData: keepPreviousData,
    queryFn: () => downtimeShiftRequest<ShiftDetail>(tenant, "detail", { ...shift, revision }),
  });
}

/** Toutes les pages du filtre, pour l'export. */
export async function allShifts(tenant: string, filter: ShiftFilter): Promise<ShiftRow[]> {
  const rows: ShiftRow[] = [];
  for (;;) {
    const page = await downtimeShiftRequest<ShiftList>(tenant, "list", { ...filter, limit: 200, offset: rows.length });
    rows.push(...page.shifts);
    if (page.shifts.length < 200 || rows.length >= page.total) return rows;
  }
}
