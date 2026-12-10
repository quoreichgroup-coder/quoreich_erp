/**
 * Maintenance (EAM, V230) : types des réponses de public.maintenance(action, données) et règles d'affichage.
 * Les contrôles font foi en base ; ce module ne fait que présenter et préparer les requêtes.
 */

export type MaintenancePriority = "low" | "medium" | "high" | "urgent";
export type NotificationStatus = "new" | "qualified" | "rejected" | "converted";
export type OrderStatus = "draft" | "released" | "in_progress" | "technically_closed" | "cancelled";
export type EquipmentCondition = "serviceable" | "degraded" | "unserviceable";
export type ReferenceKind = "symptom" | "cause" | "rejection_reason";

export type MaintenanceWriteAction =
  | "save_settings" | "save_location" | "save_object" | "save_reference" | "notify" | "qualify_notification"
  | "reject_notification" | "create_order" | "save_order" | "release_order" | "issue_parts" | "return_parts"
  | "confirm" | "reverse_confirmation" | "close_technical" | "cancel_order";
export type MaintenanceReadAction = "read_setup" | "read_notifications" | "read_orders" | "read_order" | "read_equipment";

export interface MaintenanceLocation { id: string; code: string; name: string; parent_id: string | null; active: boolean; version: number }
export interface MaintenanceReference { id: string; kind: ReferenceKind; code: string; label: string; active: boolean; version: number }
export interface MaintenanceEquipment {
  id: string; code: string; name: string; model: string | null; asset_code: string | null; location: string | null;
  condition: string | null; functional_location_id: string | null; parent_equipment_id: string | null;
  criticality: "low" | "medium" | "high" | null; technical_status: string | null; object_version: number;
}
export interface MaintenanceSetup {
  tenant_id: string; today: string;
  settings: { release_second_person: boolean; version: number };
  permissions: Record<string, boolean>;
  locations: MaintenanceLocation[]; references: MaintenanceReference[]; equipment: MaintenanceEquipment[];
  items: { id: string; code: string; name: string; unit: string | null }[];
  warehouses: { id: string; name: string }[];
}
export interface MaintenanceNotification {
  id: string; number: string; equipment_id: string; equipment_code: string; equipment_name: string; title: string;
  description: string | null; priority: MaintenancePriority; status: NotificationStatus; rejection_reason: string | null;
  reported_by_name: string; reported_at: string; observed_at: string; symptom_id: string | null; cause_id: string | null;
  work_order_id: string | null; work_order_number: string | null; version: number;
}
export interface MaintenanceOrderSummary {
  id: string; number: string; title: string; status: OrderStatus; priority: MaintenancePriority; equipment_id: string;
  equipment_code: string; equipment_name: string; notification_number: string | null; planned_start: string | null;
  created_by: string; created_by_name: string; created_at: string; closed_at: string | null; version: number;
  planned_hours: number; actual_hours: number; parts_value: number;
}
export interface MaintenanceOperation { id: string; seq: number; description: string; planned_hours: number; actual_hours: number }
export interface MaintenanceMaterial {
  id: string; item_id: string; item_code: string; item_name: string; unit: string | null; warehouse_id: string;
  warehouse_name: string; planned_quantity: number; issued_quantity: number; returned_quantity: number;
  issued_value: number; returned_value: number; available: number;
}
export interface MaintenanceConfirmation {
  id: string; operation_id: string | null; work_date: string; hours: number; is_final: boolean; technician_name: string;
  notes: string | null; reversal_of: string | null; created_at: string;
}
export interface MaintenanceEvent { seq: number; action: string; actor_name: string; occurred_at: string; data: Record<string, unknown> }
export interface MaintenanceOrder extends Omit<MaintenanceOrderSummary, "planned_hours" | "actual_hours" | "parts_value"> {
  description: string | null; closing_notes: string | null; equipment_condition: EquipmentCondition | null;
  cancel_reason: string | null; operations: MaintenanceOperation[]; materials: MaintenanceMaterial[];
  confirmations: MaintenanceConfirmation[]; events: MaintenanceEvent[];
}

export const PRIORITY_LABEL: Record<MaintenancePriority, string> = { low: "Basse", medium: "Normale", high: "Haute", urgent: "Urgente" };
export const NOTIFICATION_STATUS_LABEL: Record<NotificationStatus, string> = {
  new: "Nouvelle", qualified: "Qualifiée", rejected: "Refusée", converted: "Ordre créé",
};
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  draft: "Brouillon", released: "Libéré", in_progress: "En cours", technically_closed: "Clôturé techniquement", cancelled: "Annulé",
};
export const CONDITION_LABEL: Record<EquipmentCondition, string> = {
  serviceable: "En état de marche", degraded: "Dégradé", unserviceable: "Hors d'usage",
};
export const REFERENCE_KIND_LABEL: Record<ReferenceKind, string> = {
  symptom: "Symptôme", cause: "Cause", rejection_reason: "Motif de refus",
};
export const CRITICALITY_LABEL = { low: "Faible", medium: "Moyenne", high: "Élevée" } as const;

/** Ce que l'écran propose pour un ordre ; la base refuse de toute façon ce qui n'est pas permis. */
export function orderActions(order: Pick<MaintenanceOrder, "status" | "created_by" | "confirmations">, me: string | undefined,
  permissions: Record<string, boolean>, secondPerson: boolean) {
  const can = (code: string) => permissions[`maintenance.${code}`] === true;
  const open = order.status === "released" || order.status === "in_progress";
  return {
    edit: order.status === "draft" && can("plan"),
    release: order.status === "draft" && can("release") && !(secondPerson && order.created_by === me),
    releaseBlockedBySod: order.status === "draft" && secondPerson && order.created_by === me,
    issue: open && can("execute"),
    returnParts: order.status === "in_progress" && can("execute"),
    confirm: open && can("execute"),
    close: order.status === "in_progress" && can("close") && hasLiveFinalConfirmation(order.confirmations),
    cancel: (order.status === "draft" || order.status === "released") && can("plan"),
  };
}

/** Une confirmation finale compte tant qu'elle n'a pas été contre-passée. */
export function hasLiveFinalConfirmation(confirmations: MaintenanceConfirmation[]): boolean {
  const reversed = new Set(confirmations.filter((c) => c.reversal_of).map((c) => c.reversal_of));
  return confirmations.some((c) => c.is_final && !c.reversal_of && !reversed.has(c.id));
}

export function reversibleConfirmations(confirmations: MaintenanceConfirmation[]): MaintenanceConfirmation[] {
  const reversed = new Set(confirmations.filter((c) => c.reversal_of).map((c) => c.reversal_of));
  return confirmations.filter((c) => !c.reversal_of && !reversed.has(c.id));
}

/** Quantité encore retournable d'une pièce sortie. */
export const returnable = (m: Pick<MaintenanceMaterial, "issued_quantity" | "returned_quantity">) =>
  Math.max(0, Number(m.issued_quantity) - Number(m.returned_quantity));

/** Lit une quantité ou une durée saisie à la française (« 1,5 »). Rend null si la saisie n'est pas un nombre positif. */
export function parsePositive(input: string): number | null {
  const text = input.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  return value > 0 ? value : null;
}

export interface MaintenanceKpis { open: number; inProgress: number; closed: number; hours: number; partsValue: number; newNotifications: number }
export function maintenanceKpis(orders: MaintenanceOrderSummary[], notifications: MaintenanceNotification[]): MaintenanceKpis {
  return {
    open: orders.filter((o) => o.status === "draft" || o.status === "released").length,
    inProgress: orders.filter((o) => o.status === "in_progress").length,
    closed: orders.filter((o) => o.status === "technically_closed").length,
    hours: round2(orders.reduce((s, o) => s + Number(o.actual_hours), 0)),
    partsValue: round2(orders.reduce((s, o) => s + Number(o.parts_value), 0)),
    newNotifications: notifications.filter((n) => n.status === "new").length,
  };
}

/** Ordres en retard : date de début prévue passée et ordre ni clôturé ni annulé. */
export function overdueOrders(orders: MaintenanceOrderSummary[], today: string): MaintenanceOrderSummary[] {
  return orders.filter((o) => o.planned_start !== null && o.planned_start < today
    && (o.status === "draft" || o.status === "released" || o.status === "in_progress"));
}

/** Écarts heures réelles / prévues des ordres clôturés, du plus grand dépassement au plus petit. */
export function hourVariances(orders: MaintenanceOrderSummary[]) {
  return orders.filter((o) => o.status === "technically_closed")
    .map((o) => ({ ...o, variance: round2(Number(o.actual_hours) - Number(o.planned_hours)) }))
    .sort((a, b) => b.variance - a.variance);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
