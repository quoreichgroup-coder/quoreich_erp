import { useMaintenanceRead } from "@/hooks/use-maintenance";
import type { WarrantiesData } from "@/lib/maintenance-warranties";

/** Garanties d'un équipement (V460), pour le bandeau « sous garantie » et la demande de motif à la libération d'un ordre. */
export function useEquipmentWarranties(tenantId: string, equipmentId: string | null | undefined) {
  return useMaintenanceRead<WarrantiesData>(tenantId, "read_warranties", { equipment_id: equipmentId ?? "" }, Boolean(equipmentId));
}
