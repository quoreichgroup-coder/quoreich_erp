import { localIsoDate } from "@/lib/locale-format";
import { useRef } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { moduleRpc } from "@/api/rpc";
import type {
  MaintenanceNotification, MaintenanceOrder, MaintenanceOrderSummary, MaintenanceReadAction, MaintenanceSetup,
  MaintenanceWriteAction,
  MaintenancePlanning,
} from "@/lib/maintenance";
import { RequestIds, requestKey } from "@/lib/maintenance-audit";
import type { PlanForecast } from "@/lib/maintenance-plan-forecast";

import { clearDialogError, notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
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

/**
 * Lectures complètes des tableaux de bord, du contrôle et des rapports. Depuis V403 la base borne toute liste :
 * on demande le maximum (2000) et l'écran affiche un avertissement quand `total` dépasse les lignes reçues.
 */
const FULL_LIST = { limit: 2000 };

export function useMaintenanceNotifications(tenantId: string | undefined) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "notifications"],
    queryFn: async (): Promise<MaintenanceList<MaintenanceNotification>> => {
      const r = await call<{ notifications: MaintenanceNotification[]; total?: number; limit?: number }>(tenantId!, "read_notifications", FULL_LIST);
      return { rows: r.notifications, total: r.total ?? r.notifications.length, limit: r.limit ?? r.notifications.length };
    },
    enabled: Boolean(tenantId),
    retry: false,
  });
}

export function useMaintenanceOrders(tenantId: string | undefined) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "orders"],
    queryFn: async (): Promise<MaintenanceList<MaintenanceOrderSummary>> => {
      const r = await call<{ orders: MaintenanceOrderSummary[]; total?: number; limit?: number }>(tenantId!, "read_orders", FULL_LIST);
      return { rows: r.orders, total: r.total ?? r.orders.length, limit: r.limit ?? r.orders.length };
    },
    enabled: Boolean(tenantId),
    retry: false,
  });
}

/** V403 (M-12) : filtres de liste ; la base borne la réponse (500 par défaut) et donne le total filtré. */
export interface MaintenanceListFilter { status?: string; search?: string; late?: boolean; waiting?: boolean; partsShort?: boolean; plannedFrom?: string; plannedTo?: string }
export interface MaintenanceList<T> { rows: T[]; total: number; limit: number }

function listData(filter: MaintenanceListFilter): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  // « draft,released » : plusieurs statuts à la fois, la base accepte une liste (V403).
  if (filter.status) data.status = filter.status.includes(",") ? filter.status.split(",") : filter.status;
  if (filter.search?.trim()) data.search = filter.search.trim();
  // V464, liste des ordres seulement : retard et période sur les dates prévues.
  if (filter.late) data.late = true;
  if (filter.waiting) data.waiting = true;
  if (filter.partsShort) data.parts_short = true;
  if (filter.plannedFrom) data.planned_from = filter.plannedFrom;
  if (filter.plannedTo) data.planned_to = filter.plannedTo;
  return data;
}

export function useMaintenanceOrderList(tenantId: string | undefined, filter: MaintenanceListFilter, enabled = true) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "orders", "list", filter.status ?? "", filter.search?.trim() ?? "", filter.late === true, filter.waiting === true, filter.partsShort === true, filter.plannedFrom ?? "", filter.plannedTo ?? ""],
    queryFn: async (): Promise<MaintenanceList<MaintenanceOrderSummary>> => {
      const r = await call<{ orders: MaintenanceOrderSummary[]; total?: number; limit?: number }>(tenantId!, "read_orders", listData(filter));
      return { rows: r.orders, total: r.total ?? r.orders.length, limit: r.limit ?? r.orders.length };
    },
    enabled: Boolean(tenantId) && enabled,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useMaintenanceNotificationList(tenantId: string | undefined, filter: MaintenanceListFilter) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), "notifications", "list", filter.status ?? "", filter.search?.trim() ?? ""],
    queryFn: async (): Promise<MaintenanceList<MaintenanceNotification>> => {
      const r = await call<{ notifications: MaintenanceNotification[]; total?: number; limit?: number }>(tenantId!, "read_notifications",
        listData(filter));
      return { rows: r.notifications, total: r.total ?? r.notifications.length, limit: r.limit ?? r.notifications.length };
    },
    enabled: Boolean(tenantId),
    placeholderData: keepPreviousData,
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
  enabled = true, /** La réponse précédente reste affichée pendant la nouvelle lecture. */ keep = false) {
  return useQuery({
    queryKey: [...key(tenantId ?? ""), action, JSON.stringify(data)],
    queryFn: () => call<T>(tenantId!, action, data),
    enabled: Boolean(tenantId) && enabled,
    placeholderData: keep ? keepPreviousData : undefined,
    retry: false,
  });
}

/** Prévision d'un plan en cours de saisie : l'ancienne reste affichée pendant le nouveau calcul. */
export function usePlanForecast(tenantId: string, data: Record<string, unknown> | null) {
  return useQuery({
    queryKey: [...key(tenantId), "read_plan_forecast", JSON.stringify(data)],
    queryFn: async () => {
      try { return await call<PlanForecast>(tenantId, "read_plan_forecast", data!); } catch (error) { throw new Error(maintenanceErrorMessage(error)); }
    },
    enabled: Boolean(tenantId) && data !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/**
 * Idempotence (audit M-06) : une même écriture (même action, même contenu) garde son request_id jusqu'à sa réussite.
 * Un double clic ou un nouvel essai après une coupure réseau est donc reconnu par la base, qui rend la réponse déjà
 * enregistrée au lieu de refaire l'action. Une saisie modifiée est une nouvelle demande.
 */
const sharedRequestIds = new RequestIds();

async function callOnce<T>(ids: RequestIds, tenantId: string, action: MaintenanceWriteAction, data: Record<string, unknown>) {
  const k = requestKey(action, { ...data, expected_tenant_id: tenantId });
  const reply = await call<T>(tenantId, action, { ...data, request_id: ids.idFor(k) });
  ids.done(k);
  return reply;
}

/**
 * Actions d'exécution et de planification : elles touchent un ordre ou un avis, jamais le référentiel (équipements,
 * articles, réglages). Le référentiel, la plus grosse lecture du module, n'est donc pas relu après elles.
 */
const WORK_ACTIONS: ReadonlySet<MaintenanceWriteAction> = new Set<MaintenanceWriteAction>([
  "notify", "update_notification", "qualify_notification", "reject_notification", "close_notification", "create_order", "save_order",
  "release_order", "add_order_lines", "schedule_order", "assign_operation", "start_operation", "record_checks", "confirm", "reverse_confirmation",
  "issue_parts", "issue_unplanned", "return_parts", "cancel_issue", "request_purchase", "wait_order", "resume_order", "close_technical", "cancel_order",
  "save_permit_settings", "save_permit_type", "set_permit_requirement", "save_permit", "permit_lock_step", "issue_permit", "end_permit",
]);

export function useMaintenanceMutation(tenantId: string | undefined) {
  const client = useQueryClient();
  const ids = useRef(new RequestIds());
  return useMutation({
    mutationFn: ({ action, data }: { action: MaintenanceWriteAction; data: Record<string, unknown> }) => {
      if (!tenantId) throw new MaintenanceError(tr("maintenance:messages.societe_active_requise"));
      return callOnce<Record<string, unknown>>(ids.current, tenantId, action, data);
    },
    retry: false,
    // Version périmée : les listes sont rechargées, pour que le message « rechargé » soit vrai.
    onError: (error) => {
      if (error instanceof MaintenanceError && error.code === "40001") void client.invalidateQueries({ queryKey: key(tenantId ?? "") });
    },
    onSuccess: async (_reply, { action }) => {
      if (action === "issue_parts" || action === "issue_unplanned" || action === "return_parts" || action === "cancel_issue") {
        void client.invalidateQueries({ queryKey: ["stock-movements"] });
        void client.invalidateQueries({ queryKey: ["items"] });
      }
      await client.invalidateQueries({ queryKey: key(tenantId ?? ""), predicate: (q) => !(WORK_ACTIONS.has(action) && q.queryKey[2] === "setup") });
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

/** Écriture hors mutation (actions groupées), idempotente comme les autres ; le refus remonte avec son message lisible. */
export async function maintenanceAction(tenantId: string, action: MaintenanceWriteAction, data: Record<string, unknown>) {
  try { return await callOnce<unknown>(sharedRequestIds, tenantId, action, data); } catch (error) { throw new Error(maintenanceErrorMessage(error)); }
}

export function useMaintenanceRun(tenantId: string) {
  const mutation = useMaintenanceMutation(tenantId);
  return {
    busy: mutation.isPending,
    run: async (action: MaintenanceWriteAction, data: Record<string, unknown>, done?: string) => {
      clearDialogError();
      try {
        const reply = await mutation.mutateAsync({ action, data });
        notifyDone(done, reply);
        return reply;
      } catch (error) {
        notifyRefused(maintenanceErrorMessage(error));
        return null;
      }
    },
  };
}

/** Les calendriers sont servis par la lecture de planification ; une fenêtre d'un jour suffit pour les obtenir. */
export function useMaintenanceCalendars(tenantId: string) {
  const today = localIsoDate();
  const q = useMaintenanceRead<MaintenancePlanning>(tenantId, "read_planning", { from: today, to: today });
  return { ...q, calendars: q.data?.calendars ?? [] };
}
