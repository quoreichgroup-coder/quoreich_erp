import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { moduleRpc } from "@/api/rpc";
import type {
  MaintenanceNotification, MaintenanceOrder, MaintenanceOrderSummary, MaintenanceReadAction, MaintenanceSetup,
  MaintenanceWriteAction,
  MaintenancePlanning,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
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
      if (setup.tenant_id !== tenantId) throw new MaintenanceError(tr("maintenance:messages.la_societe_active_a_change_rechargez_la_page"));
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

/** Lecture V231–V269 ; la clé suit l'action et ses paramètres, et toute écriture du module la rafraîchit. */
export function useMaintenanceRead<T>(tenantId: string | undefined, action: MaintenanceReadAction, data: Record<string, unknown> = {},
  enabled = true) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), action, JSON.stringify(data)],
    queryFn: () => call<T>(tenantId!, action, data),
    enabled: Boolean(tenantId) && enabled,
    retry: false,
  });
}

/** Chaque écriture porte un request_id neuf : rejouée à l'identique, la base rend la même réponse sans refaire l'action. */
export function useMaintenanceMutation(tenantId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ action, data }: { action: MaintenanceWriteAction; data: Record<string, unknown> }) => {
      if (!tenantId) throw new MaintenanceError(tr("maintenance:messages.societe_active_requise"));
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
    return tr("maintenance:messages.donnee_modifiee_entre_temps_par_un_autre");
  }
  return error instanceof Error ? error.message : String(error);
}

/** Écriture avec message de réussite ; un refus de la base est affiché tel quel. Rend la réponse, ou null en cas de refus. */
/** Lecture ponctuelle (identification par code) : le refus remonte avec son message lisible. */
export async function maintenanceRead<T>(tenantId: string, action: MaintenanceReadAction, data: Record<string, unknown>) {
  try { return await call<T>(tenantId, action, data); } catch (error) { throw new Error(maintenanceErrorMessage(error)); }
}

/** Écriture hors mutation (actions groupées), avec son request_id neuf ; le refus remonte avec son message lisible. */
export async function maintenanceAction(tenantId: string, action: MaintenanceWriteAction, data: Record<string, unknown>) {
  try { return await call<unknown>(tenantId, action, { ...data, request_id: crypto.randomUUID() }); } catch (error) { throw new Error(maintenanceErrorMessage(error)); }
}

export function useMaintenanceRun(tenantId: string) {
  const mutation = useMaintenanceMutation(tenantId);
  return {
    busy: mutation.isPending,
    run: async (action: MaintenanceWriteAction, data: Record<string, unknown>, done?: string) => {
      try {
        const reply = await mutation.mutateAsync({ action, data });
        if (done) toast.success(done);
        return reply;
      } catch (error) {
        toast.error(maintenanceErrorMessage(error));
        return null;
      }
    },
  };
}

/** Les calendriers sont servis par la lecture de planification ; une fenêtre d'un jour suffit pour les obtenir. */
export function useMaintenanceCalendars(tenantId: string) {
  const today = new Date().toISOString().slice(0, 10);
  const q = useMaintenanceRead<MaintenancePlanning>(tenantId, "read_planning", { from: today, to: today });
  return { ...q, calendars: q.data?.calendars ?? [] };
}
