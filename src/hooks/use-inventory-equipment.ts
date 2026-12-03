import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invRpc } from "@/lib/inventory-api";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import type {
  EquipmentAction, EquipmentDetail, EquipmentList, EquipmentMutation, EquipmentOptionRead,
} from "@/lib/inventory-equipment";

class EquipmentRequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

async function equipmentRpc<T extends { tenant_id: string }>(
  tenantId: string,
  action: EquipmentAction | "read",
  data: Record<string, unknown>,
): Promise<T> {
  const result = await invRpc("inventory_equipment", { _action: action, _data: { ...data, expected_tenant_id: tenantId } });
  if (result.error) throw new EquipmentRequestError(result.error.message, result.error.code);
  if (result.data?.tenant_id !== tenantId) throw new EquipmentRequestError("equipment_scope_mismatch");
  return result.data as T;
}

const key = (tenantId: string) => ["inventory-equipment", tenantId] as const;

export function useEquipmentList(tenantId: string) {
  return useQuery({
    queryKey: [...key(tenantId), "list"],
    queryFn: () => equipmentRpc<EquipmentList>(tenantId, "read", {}),
    retry: false,
  });
}

export function useEquipmentDetail(tenantId: string, id: string | null) {
  return useQuery({
    queryKey: [...key(tenantId), "detail", id],
    queryFn: () => equipmentRpc<EquipmentDetail>(tenantId, "read", { id }),
    enabled: Boolean(id),
    retry: false,
  });
}

export function useEquipmentOptions(tenantId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...key(tenantId), "options"],
    queryFn: () => equipmentRpc<EquipmentOptionRead>(tenantId, "read", { options: true }),
    enabled,
    retry: false,
  });
}

export function useEquipmentMutation(tenantId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ action, data }: { action: EquipmentAction; data: Record<string, unknown> }) =>
      equipmentRpc<EquipmentMutation>(tenantId, action, data),
    retry: false,
    onSuccess: async ({ event }) => {
      if (event.transfer_id) {
        for (const stockKey of INVENTORY_QUERY_KEYS) void client.invalidateQueries({ queryKey: [stockKey, tenantId] });
      }
      await client.invalidateQueries({ queryKey: key(tenantId) });
    },
  });
}

/** No SQLSTATE means the transport could have failed after the transaction committed. */
export function equipmentResultUncertain(error: unknown): boolean {
  return !(error instanceof EquipmentRequestError && /^[0-9A-Z]{5}$/.test(error.code ?? ""));
}

export function equipmentStateConflict(error: unknown): boolean {
  return error instanceof EquipmentRequestError && error.code === "55000";
}
