import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { moduleRpc } from "@/api/rpc";
import type {
  MaintenanceNotification, MaintenanceOrder, MaintenanceOrderSummary, MaintenanceReadAction, MaintenanceSetup,
  MaintenanceWriteAction,
} from "@/lib/maintenance";

/** Refus de la base, avec son SQLSTATE (QG050 règle métier, 40001 version périmée, 42501 droit ou société). */
export class MaintenanceError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

/*
 * Un seul point d'entrée : public.maintenance(_action, _data), par Supabase (nuage) ou /api/v1/maintenance (sur site).
 * La société affichée part avec chaque appel (expected_tenant_id) : si l'utilisateur a changé de société entre-temps,
 * la base refuse au lieu d'écrire ailleurs.
 */
async function call<T>(tenantId: string, action: MaintenanceReadAction | MaintenanceWriteAction, data: Record<string, unknown>): Promise<T> {
  const result = await moduleRpc("maintenance", "maintenance", { _action: action, _data: { ...data, expected_tenant_id: tenantId } });
  if (result.error) throw new MaintenanceError(result.error.message, result.error.code);
  return result.data as T;
}

const key = (tenantId: string) => ["maintenance", tenantId] as const;

export function useMaintenanceSetup(tenantId: string | undefined) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "setup"],
    queryFn: async () => {
      const setup = await call<MaintenanceSetup>(tenantId!, "read_setup", {});
      if (setup.tenant_id !== tenantId) throw new MaintenanceError("La société active a changé : rechargez la page.");
      return setup;
    },
    enabled: Boolean(tenantId),
    retry: false,
  });
}

export function useMaintenanceNotifications(tenantId: string | undefined) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "notifications"],
    queryFn: async () => (await call<{ notifications: MaintenanceNotification[] }>(tenantId!, "read_notifications", {})).notifications,
    enabled: Boolean(tenantId),
    retry: false,
  });
}

export function useMaintenanceOrders(tenantId: string | undefined) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "orders"],
    queryFn: async () => (await call<{ orders: MaintenanceOrderSummary[] }>(tenantId!, "read_orders", {})).orders,
    enabled: Boolean(tenantId),
    retry: false,
  });
}

export function useMaintenanceOrder(tenantId: string | undefined, id: string | null) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "order", id],
    queryFn: async () => (await call<{ order: MaintenanceOrder }>(tenantId!, "read_order", { id })).order,
    enabled: Boolean(tenantId && id),
    retry: false,
  });
}

export function useMaintenanceEquipment(tenantId: string | undefined, id: string | null) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "equipment", id],
    queryFn: () => call<{ equipment: MaintenanceSetup["equipment"][number]; notifications: MaintenanceNotification[];
      orders: MaintenanceOrderSummary[]; custody: Record<string, unknown>[] }>(tenantId!, "read_equipment", { id }),
    enabled: Boolean(tenantId && id),
    retry: false,
  });
}

/** Chaque écriture porte un request_id neuf : rejouée à l'identique, la base rend la même réponse sans refaire l'action. */
export function useMaintenanceMutation(tenantId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ action, data }: { action: MaintenanceWriteAction; data: Record<string, unknown> }) => {
      if (!tenantId) throw new MaintenanceError("Société active requise");
      return call<Record<string, unknown>>(tenantId, action, { ...data, request_id: crypto.randomUUID() });
    },
    retry: false,
    onSuccess: async (_reply, { action }) => {
      if (action === "issue_parts" || action === "return_parts") {
        void client.invalidateQueries({ queryKey: ["stock-movements"] });
        void client.invalidateQueries({ queryKey: ["items"] });
      }
      await client.invalidateQueries({ queryKey: key(tenantId ?? "") });
    },
  });
}

/** Message lisible d'un refus ; une version périmée invite à recharger. */
export function maintenanceErrorMessage(error: unknown): string {
  if (error instanceof MaintenanceError && error.code === "40001") {
    return "Donnée modifiée entre-temps par un autre utilisateur : la liste a été rechargée, recommencez.";
  }
  return error instanceof Error ? error.message : String(error);
}
