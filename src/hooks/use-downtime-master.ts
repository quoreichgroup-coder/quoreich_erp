import { useQuery } from "@tanstack/react-query";
import { downtimeMasterRequest } from "@/api/downtime";
import type { DowntimeMaster } from "@/lib/downtime-master";

export const downtimeMasterKey = (tenant: string) => ["downtime-master", tenant];

/** Données de base et règles Downtime : une seule lecture, partagée par les deux écrans. */
export function useDowntimeMaster(tenant: string) {
  return useQuery({ queryKey: downtimeMasterKey(tenant), retry: false, queryFn: () => downtimeMasterRequest<DowntimeMaster>(tenant, "snapshot") });
}
