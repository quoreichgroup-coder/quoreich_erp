import type { OrderParts, PartAvailability } from "@/lib/maintenance-parts";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate } from "@/lib/locale-format";
/**
 * Maintenance (EAM, V265) : types des réponses de public.maintenance(action, données) et règles d'affichage.
 * Les contrôles font foi en base ; ce module ne fait que présenter et préparer les requêtes.
 */

export type MaintenancePriority = "low" | "medium" | "high" | "urgent";
export type NotificationStatus = "new" | "qualified" | "rejected" | "converted" | "closed";
export type OrderStatus = "draft" | "released" | "in_progress" | "technically_closed" | "cancelled";
export type EquipmentCondition = "serviceable" | "degraded" | "unserviceable";
export type Criticality = "low" | "medium" | "high";
export type Consequence = "safety" | "environment" | "production" | "cost";
export type CriticalityAssessment = { [K in Consequence]: Criticality | null } & { criticality: Criticality; note: string | null; assessed_by_name: string | null; assessed_at: string };
export type ReferenceKind = "symptom" | "cause" | "rejection_reason" | "postponement_reason" | "damage" | "object_part" | "detection" | "waiting_reason";

export type MaintenanceWriteAction =
  | "save_settings" | "save_location" | /* V790 */ "attach_locations" | "save_object" | "save_reference" | "notify" | "qualify_notification"
  | "reject_notification" | "create_order" | "save_order" | "release_order" | "issue_parts" | "issue_unplanned" | "return_parts" | "cancel_issue" | "save_object_bom"
  | "confirm" | "reverse_confirmation" | "close_technical" | "cancel_order"
  // V231–V269 : postes de travail, préventif, planification, approvisionnement, coûts.
  | "save_work_center" | "save_measuring_point" | "record_measurement" | "handle_alert" | "save_plan" | "run_scheduling"
  | "skip_call" | "schedule_order" | "request_purchase" | "financial_close" | "qualify_failure"
  // V266 : cycle de vie de l'équipement et annulation d'un relevé.
  | "commission" | "decommission" | "install" | "dismantle" | "cancel_measurement"
  // V266 / V267 : gammes et contrôles de fin d'intervention.
  | "save_task_list" | "release_task_list" | "new_task_list_revision" | "apply_task_list" | "record_checks"
  | "save_class" | "save_characteristic" | "save_shutdown" | "group_shutdown" | "save_calendar" | "create_baseline" | "save_bom" | "save_services" | "save_strategy" | "set_order_analytics"
  | "import_master_data"
  // V270 : modèle de temps propre à l'équipement, décision sur un planning figé.
  | "set_object_time_model" | "decide_baseline"
  // V400 (audit M-01) : ajout de lignes à un ordre libéré, ordre direct sans avis.
  | "add_order_lines" | "create_direct_order"
  // V441 (après MVP, lot E2) : opération affectée à un technicien.
  | "assign_operation"
  // V443 (après MVP, lot E6) : cycles de rotation et équipes.
  | "save_rotation" | "save_crew"
  // V460 (après MVP, lot E3a) : garantie reçue pour un équipement.
  | "save_warranty"
  // V461 (après MVP, lot E3b) : réclamation de garantie auprès du fournisseur.
  | "save_warranty_claim" | "send_warranty_claim" | "decide_warranty_claim" | "settle_warranty_claim" | "cancel_warranty_claim"
  | "record_claim_return"
  // V462 (après MVP, lot E4) : sous-ordre créé depuis son ordre supérieur, rattachement et détachement d'un ordre.
  | "create_sub_order" | "set_order_parent"
  // V466 (gestion des travaux, lot WM-1) : types d'avis, délais par priorité, clôture d'un avis sans ordre.
  | "save_notification_type" | "save_priority_delay" | "close_notification" | "update_notification" | "save_release_check" | "start_operation"
  // V481 (lot C) : dispositions nommées des listes.
  | "save_layout" | "delete_layout" | "choose_layout"
  // V486 (lot G) : urgence en un geste, travail mineur sans ordre.
  | "emergency_order" | "record_minor_work"
  // V487 (lot H) : criticité par conséquences, pièces critiques, valeur de remplacement, objectifs.
  | "save_reliability_settings" | "assess_criticality" | "set_replacement_value" | "mark_critical_part"
  // V501 : relations logiques entre ordres.
  | "save_order_link" | "delete_order_link" | "realign_successors"
  // V503 : ordre en attente, reprise, réouverture après la clôture technique.
  | "wait_order" | "resume_order" | "reopen_order" | "reopen_notification"
  // V523 : permis de travail et consignation.
  | "save_permit_settings" | "save_permit_type" | "set_permit_requirement" | "save_permit" | "permit_lock_step" | "issue_permit" | "end_permit";

/** Valeur d'un champ date-heure local (« 2026-12-10T08:30 ») pour un instant ISO ; vide si absent. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export type MaintenanceReadAction = "read_setup" | "read_notifications" | "read_orders" | "read_order" | "read_equipment"
  | "read_engineering" | "read_preventive" | "read_simulation" | "read_planning" | "read_costs" | "read_reliability" | "read_kpis"
  | "read_equipment_detail" | "read_measurements" | "read_baseline" | "read_trends"
  | "read_technicians" | "read_my_work" | "read_technician_hours" | "read_job_card" | "read_crews" | "read_crew_calendar"
  | "read_warranties" | "read_warranty_claims" | "read_claim_proposal" | "read_order_tree"
  | "read_notification_types" | "read_notification" | "read_release_checks"
  // V480 (lot E) : prévision des appels d'un plan, enregistré ou non.
  | "read_plan_forecast" | "read_layouts" | "read_pick_list" | "read_part_moves"
  | "read_location" | "read_structure" | "read_assembly" | "read_work_kpis"
  | "read_reliability_settings" | "read_critical_parts" | "read_equipment_costs" | "read_schedule_weeks"
  // V489 : charge d'un poste, personne par personne.
  | "read_center_people"
  // V503 : jours d'attente par motif.
  | "read_order_waits"
  // V500 : prélèvement à part, sortie non prévue, semaine des ressources.
  | "read_pick_orders" | "read_recent_issues" | "read_issue_stock" | "read_week_resources" | "read_order_links" | "read_successor_moves"
  // V523 : permis de l'ordre, permis ouverts, réglages.
  | "read_permits";

export interface MaintenanceLocation { id: string; code: string; name: string; parent_id: string | null; active: boolean; version: number;
  /** V341 : structure de codification (null = poste antérieur, code libre). */
  structure_id?: string | null }
export interface MaintenanceReference { id: string; kind: ReferenceKind; code: string; label: string; active: boolean; comment_required?: boolean; version: number }
export interface MaintenanceEquipment {
  id: string; code: string; name: string; model: string | null; asset_code: string | null; location: string | null;
  condition: string | null; functional_location_id: string | null; parent_equipment_id: string | null;
  criticality: "low" | "medium" | "high" | null; technical_status: string | null; object_version: number;
}
export type PriorityByClass = Record<"running" | "stopped", Record<Criticality | "none", "low" | "medium" | "high">>;
export const criticalityLabel = (level: string | null | undefined) => CRITICALITY_LABEL[level as Criticality] ?? tr("maintenance:labels.criticality_class.none");
export interface MaintenanceSetup {
  tenant_id: string; today: string;
  settings: {
    release_second_person: boolean; version: number;
    // V267 / V269 : absents d'une réponse V265.
    checks_required_for_final?: boolean; default_call_horizon_days?: number; preventive_tolerance_days?: number;
    post_labour_cost?: boolean; labour_posting_timing?: "confirmation" | "financial_close"; labour_expense_account_id?: string | null; labour_absorption_account_id?: string | null;
    /** V350 : compte des pièces sorties pour un ordre (vide = variation de stock). */
    parts_consumption_account_id?: string | null;
    // V270 : modèle de temps de la disponibilité, approbation du planning figé.
    availability_basis?: AvailabilityBasis; availability_calendar_id?: string | null; availability_hours_per_day?: number;
    baseline_approval?: boolean; baseline_second_person?: boolean;
    // V400 / V401 (audit) : tolérance de sortie, calcul automatique, rétention, disponibilité, section avant sortie.
    over_issue_tolerance_pct?: number | null; auto_scheduling?: boolean; request_retention_days?: number;
    availability_includes_failure_free?: boolean; analytics_required_before_issue?: boolean;
    /** V441 : sur une opération affectée, seul le temps de l'affecté se saisit. */
    assignee_only_confirms?: boolean;
    /** V443 : fériés RH retirés de la capacité des équipes (oui par défaut) ; affectation refusée un jour d'indisponibilité. */
    hr_holidays_off?: boolean; block_unavailable_assignment?: boolean;
    /** V460 : contrôle de garantie (avertir par défaut) et délai d'alerte avant l'échéance (vide = aucune alerte). */
    warranty_check?: "off" | "warn" | "reason"; warranty_alert_days?: number | null;
    /** V461 : délai de réclamation en jours (vide = aucun délai suivi) et deuxième personne pour la décision du fournisseur. */
    warranty_claim_days?: number | null; warranty_claim_second_person?: boolean;
    /** V462 : niveaux d'ordres admis (ordre supérieur et sous-ordres) ; 1 = sous-ordres désactivés. */
    order_max_depth?: number;
    /** V761 : panne encore ouverte à la clôture, alertes des avis, priorité proposée selon la classe et l'état de la machine. */
    close_breakdown_mode?: "off" | "warn" | "block"; finance_breakdown_end?: boolean; alert_notices?: "off" | "breakdown" | "all";
    priority_by_class?: PriorityByClass;
  };
  permissions: Record<string, boolean>;
  locations: MaintenanceLocation[]; references: MaintenanceReference[]; equipment: MaintenanceEquipment[];
  items: { id: string; code: string; name: string; unit: string | null }[];
  warehouses: { id: string; name: string }[];
}
export interface MaintenanceNotification {
  id: string; number: string; equipment_id: string; equipment_code: string; equipment_name: string; title: string;
  description: string | null; priority: MaintenancePriority; status: NotificationStatus; rejection_reason: string | null;
  reported_by?: string | null; reported_by_name: string; reported_at: string; observed_at: string; symptom_id: string | null; cause_id: string | null;
  work_order_id: string | null; work_order_number: string | null; version: number;
  /** V269 : qualification de la défaillance (alimente MTTR, disponibilité et Pareto). */
  damage_id?: string | null; object_part_id?: string | null; breakdown?: boolean;
  /** V487 : comment la panne a été découverte. */
  detection_id?: string | null;
  breakdown_start?: string | null; breakdown_end?: string | null;
  /** V466 : type de l'avis, dates souhaitées calculées par les délais de la priorité, clôture. */
  type_id?: string | null; type_code?: string | null; type_name?: string | null; type_category?: NotificationCategory | null;
  desired_start?: string | null; desired_end?: string | null; closed_at?: string | null; closing_note?: string | null;
  /** V469 : champs attendus par le type et encore vides ; « block » retient la qualification et l'ordre, sauf urgence. */
  missing_fields?: NoticeField[]; required_mode?: "warn" | "block" | null;
  /** V486 : heures d'un travail mineur consigné sans ordre. */
  activity_hours?: number | null;
}
export type NoticeField = "description" | "symptom" | "desired_dates" | "damage" | "object_part";
export const NOTICE_FIELDS: readonly NoticeField[] = ["description", "symptom", "desired_dates", "damage", "object_part"];
/** V466 : fiche d'un avis, avec les libellés de ses références et son historique. */
export interface MaintenanceNotificationDetail extends MaintenanceNotification {
  symptom_label?: string | null; cause_label?: string | null; damage_label?: string | null; object_part_label?: string | null; detection_label?: string | null;
  location_code?: string | null; location_name?: string | null; events: MaintenanceEvent[];
}
export type NotificationCategory = "request" | "malfunction" | "activity";
export type MaintenanceOrderType = "corrective" | "preventive" | "inspection";
/** V466 : type d'avis d'une société. Il propose le type d'ordre, l'équipement « à l'arrêt », et dit si l'avis se clôt avec l'ordre. */
export interface MaintenanceNotificationType {
  id: string; code: string; name: string; category: NotificationCategory; default_order_type: MaintenanceOrderType | null;
  breakdown_default: boolean; closes_with_order: boolean; is_default: boolean; active: boolean; sort_order: number;
  version: number; used?: boolean; required_fields?: NoticeField[]; required_mode?: "warn" | "block";
}
/** V466 : délais d'une priorité, en jours après le constat. Aucune ligne = aucune date souhaitée calculée. */
export interface MaintenancePriorityDelay { priority: MaintenancePriority; start_days: number | null; end_days: number | null; version: number }
export interface NotificationTypesData { types: MaintenanceNotificationType[]; delays: MaintenancePriorityDelay[] }
/** Type proposé à la déclaration : le type par défaut, sinon le premier type actif. */
export function defaultNotificationType(types: MaintenanceNotificationType[]): MaintenanceNotificationType | undefined {
  const active = types.filter((t) => t.active);
  return active.find((t) => t.is_default) ?? active[0];
}
/** Dates souhaitées d'un avis constaté ce jour-là, selon les délais de sa priorité ; null quand rien n'est paramétré. */
export function desiredWindow(observed: string, priority: MaintenancePriority, delays: MaintenancePriorityDelay[]): { start: string | null; end: string | null } | null {
  const delay = delays.find((d) => d.priority === priority);
  if (!delay || !/^\d{4}-\d{2}-\d{2}/.test(observed)) return null;
  const shift = (days: number | null) => {
    if (days == null) return null;
    const d = new Date(`${observed.slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  return { start: shift(delay.start_days), end: shift(delay.end_days) };
}
/** V503 : attente en cours d'un ordre ; elle s'ajoute à son statut. */
export interface OrderWait {
  id: string; reason_id: string; reason_code: string; reason_label: string; note: string | null; expected_on: string | null; started_at: string; started_by_name: string;
}
/** Motifs de départ d'une société qui n'a pas encore les siens ; la base les crée à la première attente. */
export const STANDARD_WAITING_REASONS = ["PIECES", "ARRET", "PRESTATAIRE", "PERSONNEL", "SECURITE"] as const;

export interface MaintenanceOrderSummary {
  id: string; number: string; title: string; status: OrderStatus; priority: MaintenancePriority; equipment_id: string;
  equipment_code: string; equipment_name: string; notification_number: string | null; planned_start: string | null;
  created_by: string; created_by_name: string; created_at: string; closed_at: string | null; version: number;
  planned_hours: number; actual_hours: number; parts_value: number;
  /** V464 : retard, coût prévu (null quand rien n'est prévu) et opérations, rendus avec la liste. */
  late?: boolean; planned_cost?: number | null; operations?: MaintenanceOrderListOperation[];
  order_type?: "corrective" | "preventive" | "inspection";
  /** V462 : ordre supérieur (null = aucun), son numéro, et nombre de sous-ordres directs. */
  parent_id?: string | null; parent_number?: string | null; children?: number;
  waiting?: OrderWait | null;
  /** V504 : disponibilité des pièces encore à sortir ; null = aucune. */
  parts?: OrderParts | null;
}
export interface MaintenanceOperation {
  id: string; seq: number; description: string; planned_hours: number; actual_hours: number;
  /** V400 : opération ajoutée après la libération (hors prévu d'origine). */
  added_after_release?: boolean;
  /** V268 : jour planifié de l'opération (vide = début prévu de l'ordre). */
  scheduled_on?: string | null;
  // V266 : opérations venues d'une gamme (instructions, poste de travail, contrôles de fin d'intervention).
  instructions?: string | null; work_center_id?: string | null; work_center_code?: string | null; checks?: MaintenanceOrderCheck[];
  /** V441 : technicien affecté (utilisateur de la société), null = non affectée. */
  assigned_to?: string | null; assigned_at?: string | null; assigned_by?: string | null;
  /** V442 : nombre de personnes prévu (facultatif). */
  crew_size?: number | null;
}
export interface MaintenanceOrderCheck {
  id: string; seq: number; label: string; kind: "pass_fail" | "value"; unit: string | null;
  min_value: number | null; max_value: number | null; result: "pass" | "fail" | null; measured_value: number | null;
  out_of_range: boolean | null; notes: string | null; recorded_by_name: string | null;
}
export interface MaintenanceMaterial {
  id: string; item_id: string; item_code: string; item_name: string; unit: string | null; warehouse_id: string;
  warehouse_name: string; planned_quantity: number; issued_quantity: number; returned_quantity: number;
  issued_value: number; returned_value: number; available: number;
}
export interface MaintenanceConfirmation {
  id: string; operation_id: string | null; work_date: string; hours: number; is_final: boolean; technician_name: string;
  notes: string | null; reversal_of: string | null; created_at: string;
  /** V441 : personne qui a travaillé ; null pour un temps saisi avant E2 (nom libre seulement). */
  technician_id?: string | null;
}
export interface MaintenanceEvent { seq: number; action: string; actor_name: string; occurred_at: string; data: Record<string, unknown> }
/** Opération d'un ordre telle que la liste la rend (V464). */
export interface MaintenanceOrderListOperation {
  id: string; seq: number; description: string; planned_hours: number; actual_hours: number;
  crew_size: number | null; work_center_code: string | null; done: boolean;
}

export interface MaintenanceOrder extends Omit<MaintenanceOrderSummary, "planned_hours" | "actual_hours" | "parts_value" | "operations"> {
  description: string | null; closing_notes: string | null; equipment_condition: EquipmentCondition | null;
  cancel_reason: string | null; cause_id?: string | null; operations: MaintenanceOperation[]; materials: MaintenanceMaterial[];
  /** V486 : ordre lancé en urgence, en un geste. */
  emergency?: boolean;
  /** V460 : motif saisi à la libération d'un ordre sur un équipement sous garantie. */
  warranty_reason?: string | null;
  confirmations: MaintenanceConfirmation[]; events: MaintenanceEvent[];
  /** Sorties et retours de pièces ; leur détail lisible vient de read_part_moves (V483). */
  issues?: { id: string; kind: "issue" | "return" }[];
  /** V269 : date de clôture financière ; null tant que l'ordre est ouvert en coûts. */
  financially_closed_at?: string | null;
  /** V233–V269 : planification, demandes d'achat, disponibilité des pièces et coûts. Absent avant V268. */
  extra?: MaintenanceOrderExtra;
  /** Gamme appliquée (code et version), lue par le détail de l'ordre. */
  task_list_code?: string | null; task_list_revision?: number | null;
}
export interface MaintenanceOrderExtra {
  planned_end: string | null; requires_shutdown: boolean; shutdown_code: string | null;
  requisitions: { id: string; pr_number: string; status: string }[];
  services?: MaintenanceOrderService[];
  availability: PartAvailability[];
  costs: MaintenanceCosts; analytic_code: string | null; labour_entry_piece: string | null;
  analytic_name?: string | null;
  waiting?: OrderWait | null;
}

export interface MaintenanceOrderService {
  id: string; description: string; supplier_id: string | null; supplier_name: string | null; quantity: number; estimated_unit_cost: number;
}
export interface MaintenanceBomLine { item_id: string; item_code: string; item_name: string; unit: string | null; quantity: number; note: string | null }

export const PRIORITY_LABEL: Record<MaintenancePriority, string> = lazyValue(() => ({ low: tr("maintenance:labels.priority.low"), medium: tr("maintenance:labels.priority.medium"), high: tr("maintenance:labels.priority.high"), urgent: tr("maintenance:labels.priority.urgent") }));
export const NOTIFICATION_STATUS_LABEL: Record<NotificationStatus, string> = lazyValue(() => ({ new: tr("maintenance:labels.notification_status.new"), qualified: tr("maintenance:labels.notification_status.qualified"), rejected: tr("maintenance:labels.notification_status.rejected"), converted: tr("maintenance:labels.notification_status.converted"), closed: tr("maintenance:labels.notification_status.closed") }));
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = lazyValue(() => ({ draft: tr("maintenance:labels.order_status.draft"), released: tr("maintenance:labels.order_status.released"), in_progress: tr("maintenance:labels.order_status.in_progress"), technically_closed: tr("maintenance:labels.order_status.technically_closed"), cancelled: tr("maintenance:labels.order_status.cancelled") }));
export const CONDITION_LABEL: Record<EquipmentCondition, string> = lazyValue(() => ({ serviceable: tr("maintenance:labels.condition.serviceable"), degraded: tr("maintenance:labels.condition.degraded"), unserviceable: tr("maintenance:labels.condition.unserviceable") }));
export const REFERENCE_KIND_LABEL: Record<ReferenceKind, string> = lazyValue(() => ({ symptom: tr("maintenance:labels.reference_kind.symptom"), cause: tr("maintenance:labels.reference_kind.cause"), rejection_reason: tr("maintenance:labels.reference_kind.rejection_reason"), postponement_reason: tr("maintenance:labels.reference_kind.postponement_reason"), damage: tr("maintenance:labels.reference_kind.damage"), object_part: tr("maintenance:labels.reference_kind.object_part"), detection: tr("maintenance:labels.reference_kind.detection"), waiting_reason: tr("maintenance:labels.reference_kind.waiting_reason") }));
/** Niveau d'une conséquence : élevée, moyenne, faible. */
export const LEVEL_LABEL = lazyValue(() => ({ low: tr("maintenance:labels.criticality.low"), medium: tr("maintenance:labels.criticality.medium"), high: tr("maintenance:labels.criticality.high") }));
/** Classe d'un équipement : A · Élevée, B · Moyenne, C · Faible. */
export const CRITICALITY_LABEL = lazyValue(() => ({ low: tr("maintenance:labels.criticality_class.low"), medium: tr("maintenance:labels.criticality_class.medium"), high: tr("maintenance:labels.criticality_class.high") } as const));

/** Ce que l'écran propose pour un ordre ; la base refuse de toute façon ce qui n'est pas permis. */
export function orderActions(order: Pick<MaintenanceOrder, "status" | "created_by" | "confirmations" | "operations">, me: string | undefined,
  permissions: Record<string, boolean>, secondPerson: boolean) {
  const can = (code: string) => permissions[`maintenance.${code}`] === true;
  const open = order.status === "released" || order.status === "in_progress";
  return {
    edit: order.status === "draft" && can("plan"),
    // V469 : libéré, l'ordre garde un en-tête corrigeable (objet, description, priorité) jusqu'à la clôture technique.
    header: open && can("plan"),
    release: order.status === "draft" && can("release") && !(secondPerson && order.created_by === me),
    releaseBlockedBySod: order.status === "draft" && secondPerson && order.created_by === me,
    issue: open && can("execute"),
    returnParts: order.status === "in_progress" && can("execute"),
    confirm: open && can("execute"),
    close: order.status === "in_progress" && can("close") && closingBlock(order) === null,
    cancel: (order.status === "draft" || order.status === "released") && can("plan"),
  };
}

/**
 * Ordres de la sélection qui admettent chaque action groupée, avec les mêmes règles que les boutons de l'ordre
 * (statut, droit, deuxième personne pour la libération). La base contrôle de nouveau chaque ordre.
 */
export function bulkOrderTargets(orders: Pick<MaintenanceOrderSummary, "id" | "status" | "created_by">[], me: string | undefined,
  permissions: Record<string, boolean>, secondPerson: boolean) {
  const actions = orders.map((o) => ({ id: o.id, a: orderActions({ ...o, confirmations: [], operations: [] }, me, permissions, secondPerson) }));
  return { release: actions.filter((x) => x.a.release).map((x) => x.id), cancel: actions.filter((x) => x.a.cancel).map((x) => x.id) };
}

/** Une confirmation finale compte tant qu'elle n'a pas été contre-passée. */
export function hasLiveFinalConfirmation(confirmations: MaintenanceConfirmation[]): boolean {
  const reversed = new Set(confirmations.filter((c) => c.reversal_of).map((c) => c.reversal_of));
  return confirmations.some((c) => c.is_final && !c.reversal_of && !reversed.has(c.id));
}

/** Opération terminée : une confirmation finale la vise et n'a pas été contre-passée (sans opération, elle vise tout l'ordre). */
export function operationIsFinal(operationId: string, confirmations: MaintenanceConfirmation[]): boolean {
  return hasLiveFinalConfirmation(confirmations.filter((c) => c.operation_id === operationId || c.operation_id === null));
}

/** Opérations encore sans confirmation finale valable, dans l'ordre de l'ordre de travail. */
export function unfinishedOperations(order: Pick<MaintenanceOrder, "operations" | "confirmations">): MaintenanceOperation[] {
  return order.operations.filter((op) => !operationIsFinal(op.id, order.confirmations));
}

/** Ce qui empêche la clôture technique : toutes les opérations doivent être terminées (la base le vérifie aussi, V435). */
export function closingBlock(order: Pick<MaintenanceOrder, "operations" | "confirmations">): MaintenanceOperation[] | null {
  const left = unfinishedOperations(order);
  return left.length > 0 || !hasLiveFinalConfirmation(order.confirmations) ? left : null;
}

/** Heures prévues : à l'origine, ajoutées après libération, révisées (somme), et écart du réel sur le révisé. */
export function plannedBreakdown(operations: Pick<MaintenanceOperation, "planned_hours" | "actual_hours" | "added_after_release">[]) {
  const sum = (ops: typeof operations, k: "planned_hours" | "actual_hours") => ops.reduce((t, o) => t + Number(o[k]), 0);
  const added = sum(operations.filter((o) => o.added_after_release), "planned_hours");
  const revised = sum(operations, "planned_hours");
  return { initial: revised - added, added, revised, variance: sum(operations, "actual_hours") - revised };
}

/** Reste à faire : nul dès que l'opération est terminée ou l'ordre clos, même si le réel est sous le prévu. */
export function remainingHours(order: Pick<MaintenanceOrder, "status" | "confirmations">,
  op: Pick<MaintenanceOperation, "id" | "planned_hours" | "actual_hours">): number {
  if (order.status === "technically_closed" || order.status === "cancelled" || operationIsFinal(op.id, order.confirmations)) return 0;
  return Math.max(0, Number(op.planned_hours) - Number(op.actual_hours));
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

// ── V231–V269 : réponses des lectures avancées (seuls les champs affichés sont typés). ──

export interface MaintenanceWorkCenter {
  id: string; code: string; name: string; hours_per_day: number; headcount: number; hourly_rate: number | null; active: boolean; version: number;
  calendar_id?: string | null;
}
export interface MaintenanceCalendar {
  id: string; code: string; name: string; working_days: number[]; active: boolean; version: number;
  exceptions: { day: string; hours: number; label: string | null }[];
}
export const WEEKDAY_LABEL = lazyValue(() => ([tr("maintenance:labels.weekday.0"), tr("maintenance:labels.weekday.1"), tr("maintenance:labels.weekday.2"), tr("maintenance:labels.weekday.3"), tr("maintenance:labels.weekday.4"), tr("maintenance:labels.weekday.5"), tr("maintenance:labels.weekday.6")]));
/** Jours ouvrés (1 = lundi … 7 = dimanche) en abrégé : « Lun–Ven », sinon la liste. */
export function workingDaysText(days: number[]): string {
  const d = [...days].sort((a, b) => a - b);
  const short = (n: number) => WEEKDAY_LABEL[n - 1].slice(0, 3);
  const contiguous = d.length > 2 && d.every((n, i) => i === 0 || n === d[i - 1] + 1);
  return contiguous ? `${short(d[0])}–${short(d[d.length - 1])}` : d.map(short).join(", ");
}
export interface MaintenanceTaskListCheck {
  label: string; kind: "pass_fail" | "value"; unit: string | null; min_value: number | null; max_value: number | null;
}
export interface MaintenanceTaskList {
  id: string; code: string; revision: number; name: string; kind: "generic" | "specific"; status: "draft" | "released" | "obsolete";
  equipment_id: string | null; equipment_code: string | null; equipment_name: string | null; class_id: string | null;
  class_code: string | null; planned_hours: number; version: number;
  operations: { seq: number; description: string; instructions: string | null; planned_hours: number; crew_size?: number | null;
    work_center_id: string | null; work_center_code: string | null; checks: MaintenanceTaskListCheck[] }[];
  materials: { item_id: string; item_code: string; item_name: string; unit: string | null; quantity: number }[];
}
export type CharacteristicType = "number" | "text" | "choice" | "boolean" | "date";
export interface MaintenanceCharacteristic {
  id: string; code: string; label: string; data_type: CharacteristicType; unit: string | null; choices: string[] | null;
  active: boolean; version: number;
}
export interface MaintenanceClass {
  id: string; code: string; name: string; active: boolean; version: number;
  characteristics: { characteristic_id: string; required: boolean; default_value: unknown }[];
}
export interface MaintenanceEngineering {
  work_centers: MaintenanceWorkCenter[]; task_lists?: MaintenanceTaskList[];
  classes?: MaintenanceClass[]; characteristics?: MaintenanceCharacteristic[];
}
export const CHARACTERISTIC_TYPE_LABEL: Record<CharacteristicType, string> = lazyValue(() => ({ number: tr("maintenance:labels.characteristic_type.number"), text: tr("maintenance:labels.characteristic_type.text"), choice: tr("maintenance:labels.characteristic_type.choice"), boolean: tr("maintenance:labels.characteristic_type.boolean"), date: tr("maintenance:labels.characteristic_type.date") }));

/** Valeur saisie → valeur envoyée (vide = null ; la base convertit nombre, oui/non et date, et contrôle la liste). */
export function characteristicInput(raw: string): string | null {
  const v = raw.trim();
  return v === "" ? null : v;
}

/** Valeur stockée → texte du champ (« oui » / « non » pour un booléen). */
export function characteristicText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? tr("maintenance:lib.yes") : tr("maintenance:lib.no");
  return String(value);
}

export const TASK_LIST_STATUS_LABEL: Record<MaintenanceTaskList["status"], string> = lazyValue(() => ({ draft: tr("maintenance:labels.task_list_status.draft"), released: tr("maintenance:labels.task_list_status.released"), obsolete: tr("maintenance:labels.task_list_status.obsolete") }));

/** Gammes proposées pour un ordre : version libérée, générique ou propre à l'équipement (la base vérifie aussi la classe). */
export function applicableTaskLists(lists: MaintenanceTaskList[], equipmentId: string): MaintenanceTaskList[] {
  return lists.filter((t) => t.status === "released" && (t.kind === "generic" || t.equipment_id === equipmentId));
}

/** Contrôles encore sans résultat sur l'ordre (bloquent la confirmation finale si le paramètre l'exige). */
export function pendingChecks(operations: MaintenanceOperation[]): number {
  return operations.reduce((n, op) => n + (op.checks ?? []).filter((k) => !k.result).length, 0);
}

export interface MaintenancePoint {
  id: string; code: string; label: string; kind: "measurement" | "counter"; unit: string; equipment_id: string;
  equipment_code: string; equipment_name: string; lower_limit: number | null; upper_limit: number | null;
  annual_estimate: number | null; active: boolean; version: number;
  last: { value: number; total_value: number | null; reading_at: string } | null;
}
export interface MaintenanceAlert {
  id: string; status: "open" | "acknowledged" | "converted" | "dismissed"; version: number; point_code: string; point_label: string;
  unit: string; equipment_code: string; equipment_name: string; reading_at: string; value: number; limit_value: number;
  direction: "above" | "below"; comment: string | null;
}
export type NonWorkingDay = "keep" | "before" | "after";
export interface MaintenancePlanCall {
  /** V520 : jour prévu des travaux quand il diffère de l'échéance. */ planned_on?: string | null;
  /** V521 : échéance propre de chaque cycle, quand l'ordre en avance au moins une. */ cycle_dues?: Record<string, string> | null;
  id: string; due_date: string | null; due_counter: number | null; status: string; order_number: string | null;
  cycle_ids?: string[]; work_order_id?: string | null; order_status?: OrderStatus | null; skip_reason?: string | null;
  /** V436 : jour des derniers travaux confirmés, et compteur connu ce jour-là. */
  completed_on?: string | null; completed_counter?: number | null;
}
/** Prochaine échéance d'un cycle, calculée par le moteur ; `waiting_completion` = l'appel précédent n'est pas encore soldé. */
export interface MaintenancePlanNext { cycle_id: string; label: string; due_date?: string | null; due_counter?: number | null; waiting_completion?: boolean;
  /** V509 : échéance connue, mais le plan attend que l'ordre précédent soit fait. */ held?: boolean }
export interface MaintenancePlan {
  id: string; code: string; name: string; kind: "time" | "counter"; status: string; scheduling: "fixed" | "from_completion";
  equipment_code: string; equipment_name: string; point_code: string | null; point_unit: string | null;
  current_counter: number | null; version: number;
  equipment_id?: string; strategy_code?: string | null; start_date?: string; start_counter?: number | null; call_horizon_days?: number | null;
  counter_call_offset?: number; priority?: MaintenancePriority; warehouse_id?: string | null; next?: MaintenancePlanNext[];
  cycles: { id: string; label: string; interval_value: number; unit: CycleUnit; task_list_code?: string | null }[];
  calls: MaintenancePlanCall[];
  /** V401 (audit M-03) : dernière erreur d'appel du plan ; les autres plans sont traités quand même. */
  last_call_error?: string | null; last_call_error_at?: string | null;
  /** V509 : part du cycle écoulée avant la création de l'ordre (à la place des jours) ; un seul ordre ouvert à la fois. */
  call_horizon_pct?: number | null; wait_previous?: boolean;
  /** V520 : échéance un jour non travaillé : date gardée, avancée ou reculée au jour travaillé voisin. */
  non_working_day?: NonWorkingDay;
  /** V521 : échéances des autres cycles qui suivent dans ce nombre de jours : même ordre. */ group_days?: number;
}
/** Cycle en cours de saisie. `id` : cycle existant, que la base garde pour ne pas couper ses appels passés. */
export interface PlanCycleDraft { id?: string; label: string; interval: string; unit: CycleUnit; task_list_code: string }

/** Cycles envoyés à la base ; le libellé vide est laissé à la base, la gamme vide est explicite. */
export function cyclesInput(cycles: PlanCycleDraft[], kind: "time" | "counter") {
  return cycles.map((c) => ({
    ...(c.id ? { id: c.id } : {}), ...(c.label.trim() ? { label: c.label.trim() } : {}),
    interval_value: parseAmount(c.interval), unit: kind === "counter" ? "counter" : c.unit, task_list_code: c.task_list_code || null,
  }));
}
/** Cycles déjà appelés : leur intervalle ne change plus et ils ne se retirent plus (même règle que la base, V436). */
export function calledCycles(plan: Pick<MaintenancePlan, "calls"> | null): Set<string> {
  return new Set((plan?.calls ?? []).flatMap((c) => c.cycle_ids ?? []));
}
/** Ce que les gammes choisies impliquent : un cycle sans gamme donne un ordre vide, une gamme avec pièces exige un dépôt. */
export function planCycleChecks(cycles: PlanCycleDraft[], lists: MaintenanceTaskList[]) {
  const chosen = new Set(cycles.map((c) => c.task_list_code).filter(Boolean));
  return { withoutList: cycles.some((c) => !c.task_list_code), parts: lists.some((t) => chosen.has(t.code) && t.materials.length > 0) };
}
/** Un appel se saute tant que son ordre n'est pas libéré (la base refuse ensuite). */
export function callSkippable(call: MaintenancePlanCall): boolean {
  return call.status === "called" && (!call.order_status || call.order_status === "draft");
}
export interface MaintenanceStrategy {
  id: string; code: string; name: string; unit: CycleUnit; active: boolean; version: number;
  packages: { code: string; label: string; interval_value: number }[];
}
export interface MaintenancePreventive {
  plans: MaintenancePlan[]; points: MaintenancePoint[]; alerts: MaintenanceAlert[]; strategies?: MaintenanceStrategy[];
}
/** Stratégies utilisables par un plan : actives, compteur pour un plan par compteur, unité de temps sinon. */
export function compatibleStrategies(strategies: MaintenanceStrategy[], kind: "time" | "counter") {
  return strategies.filter((s) => s.active && (s.unit === "counter") === (kind === "counter") && s.packages.length > 0);
}
export interface MaintenanceDue { plan_code: string; plan_name: string; cycle: string | null; due_date: string | null; due_counter?: number; estimated: boolean; waiting_completion?: boolean; planned_on?: string | null; /** V521 : échéance propre du cycle, avancée dans un ordre commun. */ cycle_due?: string | null }

export interface MaintenancePlanningOrder {
  id: string; number: string; title: string; status: OrderStatus; priority: MaintenancePriority; equipment_id: string; equipment_code: string;
  planned_start: string | null; planned_end: string | null; planned_hours: number; version: number; requires_shutdown: boolean;
  shutdown_id?: string | null; operations?: { id?: string; seq?: number; description?: string; work_center_id: string | null; work_center_code?: string | null;
    planned_hours?: number; scheduled_on?: string | null;
    /** V505 : heures encore à faire ; zéro pour une opération terminée. */ remaining_hours?: number }[];
  /** V462 : ordre supérieur, pour montrer les sous-ordres sous lui. */
  parent_id?: string | null; parent_number?: string | null;
  /** V465 : réalisé d'après les confirmations de temps (premier et dernier jour travaillés, heures nettes). */
  actual_start?: string | null; actual_end?: string | null; actual_hours?: number;
}
export type ShutdownStatus = "planned" | "in_progress" | "completed" | "cancelled";
export interface MaintenanceShutdown {
  id: string; code: string; name: string; functional_location_id: string | null; start_date: string; end_date: string;
  status: ShutdownStatus; notes: string | null; version: number; orders: number;
}
export const SHUTDOWN_STATUS_LABEL: Record<ShutdownStatus, string> = lazyValue(() => ({ planned: tr("maintenance:labels.shutdown_status.planned"), in_progress: tr("maintenance:labels.shutdown_status.in_progress"), completed: tr("maintenance:labels.shutdown_status.completed"), cancelled: tr("maintenance:labels.shutdown_status.cancelled") }));

/** Ordres que l'on peut regrouper dans un arrêt : brouillon ou libéré, pas déjà rattachés, dans la fenêtre ou sans date. */
export function groupableOrders(orders: MaintenancePlanningOrder[], s: Pick<MaintenanceShutdown, "start_date" | "end_date">) {
  return orders.filter((o) => (o.status === "draft" || o.status === "released") && !o.shutdown_id
    && (!o.planned_start || (o.planned_start >= s.start_date && (o.planned_end ?? o.planned_start) <= s.end_date)));
}
const dayIndex = (s: string) => Math.round(Date.parse(`${s}T00:00:00Z`) / 86_400_000);
/** Nombre de jours de la fenêtre, bornes comprises. */
export const windowDays = (from: string, to: string) => dayIndex(to) - dayIndex(from) + 1;

export interface GanttBar {
  /** Premier jour affiché (0 = début de fenêtre) et nombre de jours affichés, après coupe à la fenêtre. */
  offset: number; span: number;
  /** La barre commence avant ou finit après la fenêtre : le bord est coupé. */
  clippedStart: boolean; clippedEnd: boolean;
}
/**
 * Position d'une période [début, fin] dans la fenêtre [from, to], en jours. Null si elle est hors fenêtre ou sans date.
 * Une fin absente ou antérieure au début vaut le début (un ordre d'un jour).
 */
export function ganttBar(start: string | null, end: string | null, from: string, to: string): GanttBar | null {
  if (!start) return null;
  const s = dayIndex(start), e = Math.max(s, end ? dayIndex(end) : s), f = dayIndex(from), t = dayIndex(to);
  if (e < f || s > t) return null;
  const a = Math.max(s, f), b = Math.min(e, t);
  return { offset: a - f, span: b - a + 1, clippedStart: s < f, clippedEnd: e > t };
}
/** Décale début et fin d'un même nombre de jours (glisser une barre du Gantt). Fin absente : reste absente. */
export function shiftDates(start: string, end: string | null, days: number): { start: string; end: string | null } {
  const move = (s: string) => new Date((dayIndex(s) + days) * 86_400_000).toISOString().slice(0, 10);
  return { start: move(start), end: end ? move(end) : null };
}
/** Déplacement horizontal en pixels → jours entiers de la fenêtre (arrondi au plus proche). */
export const dragDays = (dx: number, width: number, total: number) => (width > 0 ? Math.round((dx / width) * total) : 0) || 0;
export interface MaintenanceConflict {
  kind: "overload" | "outside_window" | "equipment_overlap" | "shutdown_missing" | "material_shortage" | "outside_parent" | "relation";
  work_center_code?: string; day?: string; capacity?: number; load?: number; order_number?: string; other_number?: string;
  equipment_code?: string; item_code?: string; shortage?: number; expected_on?: string | null;
}
export interface MaintenancePlanning {
  from: string; to: string; orders: MaintenancePlanningOrder[]; conflicts: MaintenanceConflict[];
  /** V465, avec with_done : ordres techniquement clôturés de la fenêtre, hors charge et hors conflits. */
  done_orders?: MaintenancePlanningOrder[];
  work_centers: { work_center_id: string; code: string; name: string;
    /** V505 : règle de capacité du poste et heures d'ordres dont la fin est passée, à replanifier. */
    hours_per_day?: number; headcount?: number; late_hours?: number;
    crews?: { code: string; name: string; day_hours: number[] | null; headcount: number | null; members: number }[];
    days: { day: string; capacity: number; load: number }[] }[];
  shutdowns?: MaintenanceShutdown[]; calendars?: MaintenanceCalendar[]; baselines?: MaintenanceBaseline[];
}
/** Heures d'une opération qui restent à faire, et son jour : le sien, sinon le début de l'ordre (même règle qu'en base, V505). */
export const openHours = (op: { planned_hours?: number; remaining_hours?: number }) => Number(op.remaining_hours ?? op.planned_hours ?? 0);
export const operationDay = (order: { planned_start: string | null }, op: { scheduled_on?: string | null }) => op.scheduled_on ?? order.planned_start ?? null;

/** Heures restantes que la charge ne peut pas compter : sans poste actif, ou sans jour ni date d'ordre. */
export function uncountedLoad(orders: MaintenancePlanningOrder[], centers: { work_center_id: string }[]) {
  const active = new Set(centers.map((c) => c.work_center_id));
  const result = { noCenter: { operations: 0, hours: 0 }, noDate: { operations: 0, hours: 0 }, orders: [] as MaintenancePlanningOrder[] };
  for (const order of orders) {
    let missing = false;
    for (const op of order.operations ?? []) {
      const kind = !op.work_center_id || !active.has(op.work_center_id) ? result.noCenter : !operationDay(order, op) ? result.noDate : null;
      if (!kind || (op.remaining_hours !== undefined && openHours(op) <= 0)) continue;
      kind.operations += 1;
      kind.hours = round2(kind.hours + openHours(op));
      missing = true;
    }
    if (missing) result.orders.push(order);
  }
  return result;
}
export type BaselineStatus = "pending" | "approved" | "rejected";
export const BASELINE_STATUS_LABEL: Record<BaselineStatus, string> = lazyValue(() => ({ pending: tr("maintenance:labels.baseline_status.pending"), approved: tr("maintenance:labels.baseline_status.approved"), rejected: tr("maintenance:labels.baseline_status.rejected") }));
export interface MaintenanceBaseline {
  id: string; name: string; period_from: string; period_to: string; created_by_name: string; created_at: string; orders: number;
  // V270 : absents d'une réponse V268 (référence alors approuvée d'office).
  created_by?: string | null; status?: BaselineStatus; decided_by_name?: string | null; decided_at?: string | null;
  decision_comment?: string | null;
}

/**
 * Décision possible sur un planning figé (V270) : en attente, droit « maintenance.approve_baseline », et pas l'auteur
 * quand la société exige une deuxième personne. La base refait ces contrôles ; l'écran ne fait qu'expliquer.
 */
export function baselineDecision(b: MaintenanceBaseline, me: string | undefined, permissions: Record<string, boolean>,
  secondPerson: boolean): { allowed: boolean; reason: string | null } {
  if ((b.status ?? "approved") !== "pending") return { allowed: false, reason: null };
  if (permissions["maintenance.approve_baseline"] !== true) {
    return { allowed: false, reason: tr("maintenance:lib.baseline_right") };
  }
  if (secondPerson && me && b.created_by === me) return { allowed: false, reason: tr("maintenance:lib.baseline_author") };
  return { allowed: true, reason: null };
}

/** Heures par jour acceptées par la base : plus de 0 et au plus 24 (virgule décimale admise). */
export function hoursPerDay(value: string): number | null {
  const n = Number(value.replace(",", "."));
  return value.trim() !== "" && Number.isFinite(n) && n > 0 && n <= 24 ? n : null;
}

export type AvailabilityBasis = "continuous" | "calendar";
/** Libellé du modèle de temps : « Continu (24 h sur 24) » ou « Calendrier PROD, 8 h par jour ouvré ». */
export function timeModelText(basis: AvailabilityBasis | undefined, calendarCode: string | null | undefined,
  hoursPerDay: number | null | undefined): string {
  if ((basis ?? "continuous") === "continuous") return tr("maintenance:lib.continuous");
  const h = `${String(hoursPerDay ?? 24).replace(".", ",")} h`;
  return calendarCode ? tr("maintenance:lib.calendar_model", { code: calendarCode, hours: h }) : tr("maintenance:lib.daily_model", { hours: h });
}
export interface MaintenanceBaselineItem {
  work_order_id: string; number: string; baseline_start: string | null; baseline_end: string | null; baseline_hours: number;
  current_start: string | null; current_end: string | null; current_status: OrderStatus; shift_days: number | null;
  /** V437 : heures confirmées (contre-passations déduites), premier et dernier jour de travaux. */
  actual_hours?: number; actual_start?: string | null; actual_end?: string | null;
}
export interface MaintenanceBaselineDetail {
  baseline: Omit<MaintenanceBaseline, "orders">; items: MaintenanceBaselineItem[]; added: { number: string; planned_start: string }[];
}

/** Écart d'un ordre à la référence : « +3 j », « −2 j », « à l'heure », ou l'état qui l'a sorti du planning. */
export function baselineShift(item: MaintenanceBaselineItem): string {
  if (item.current_status === "cancelled") return tr("maintenance:lib.shift_cancelled");
  if (item.current_start === null || item.shift_days === null) return tr("maintenance:lib.shift_removed");
  if (item.shift_days === 0) return tr("maintenance:lib.shift_on_date");
  return `${item.shift_days > 0 ? "+" : "−"}${Math.abs(item.shift_days)} ${tr("maintenance:lib.days_short")}`;
}

export interface MaintenanceCosts {
  planned: { labour: number; parts: number; services: number }; actual: { labour: number; parts: number; services: number };
  planned_total: number; actual_total: number; variance: number; committed?: number;
}
export interface MaintenanceCostRow extends MaintenanceCosts {
  id: string; number: string; title: string; order_type: string; status: OrderStatus; equipment_code: string; equipment_name: string;
  analytic_code: string | null; financially_closed_at: string | null;
  /** V461 : accordé par le fournisseur (réclamations acceptées ou soldées) et récupéré (soldées). Jamais déduits du coût réel. */
  warranty_granted?: number; warranty_recovered?: number;
  /** V462 : numéro de l'ordre supérieur, pour l'export. Les montants restent ceux de l'ordre seul. */
  parent_number?: string | null;
}
export interface MaintenanceParetoRow { code: string; label: string; events: number; hours: number; cumulative_pct: number }
export interface MaintenanceReliability {
  period_hours: number;
  time_model?: { basis: AvailabilityBasis; calendar_code: string | null; hours_per_day: number };
  equipment: { equipment_id: string; equipment_code: string; equipment_name: string; criticality: string | null; failures: number;
    operating_hours?: number | null; operating_downtime_hours?: number | null; time_model?: "company" | "equipment";
    downtime_hours: number; mttr_hours: number | null; mtbf_hours: number | null; availability_pct: number | null; risk_score: number | null }[];
  pareto: { cause: MaintenanceParetoRow[]; damage: MaintenanceParetoRow[]; symptom: MaintenanceParetoRow[]; object_part: MaintenanceParetoRow[]; detection?: MaintenanceParetoRow[];
    unqualified: number };
}
export interface MaintenancePeriodKpis {
  backlog: { orders: number; hours: number; overdue: number }; open_notifications: number; open_alerts: number;
  preventive_compliance_pct: number | null; preventive_due: number; preventive_on_time: number;
  preventive_share_pct: number | null; failures: number; mttr_hours: number | null; mtbf_hours: number | null;
  availability_pct: number | null; costs: { planned: number; actual: number; committed: number };
  /** V401 : plans dont le dernier appel a échoué ; équipements pris dans la disponibilité moyenne. */
  failed_plans?: number; availability_equipment_count?: number;
  /** V437 : appels sautés dans la période, hors du taux de respect. */
  preventive_skipped?: number;
}

/** V486 : conduite du travail. Un ratio sans donnée est null, jamais 0. */
export interface WorkCenterBacklog { id: string; code: string; name: string; hours: number; weekly_capacity: number; weeks: number | null }
export interface WorkKpis {
  backlog_hours: number; weekly_capacity: number; backlog_weeks: number | null; backlog_without_center: number; operations_without_hours: number;
  work_centers: WorkCenterBacklog[]; schedule_compliance_pct: number | null; scheduled_operations: number; scheduled_done: number; postponed_orders: number;
  planned_work_pct: number | null; planned_hours: number; total_hours: number; emergency_hours: number; minor_hours: number; minor_works: number;
}

export type CycleUnit = "day" | "week" | "month" | "counter";
export const CYCLE_UNIT_LABEL: Record<CycleUnit, string> = lazyValue(() => ({ day: tr("maintenance:labels.cycle_unit.day"), week: tr("maintenance:labels.cycle_unit.week"), month: tr("maintenance:labels.cycle_unit.month"), counter: tr("maintenance:labels.cycle_unit.counter") }));
export const ALERT_STATUS_LABEL: Record<MaintenanceAlert["status"], string> = lazyValue(() => ({ open: tr("maintenance:labels.alert_status.open"), acknowledged: tr("maintenance:labels.alert_status.acknowledged"), converted: tr("maintenance:labels.alert_status.converted"), dismissed: tr("maintenance:labels.alert_status.dismissed") }));
/** Journal des ordres et des équipements : libellé de l'action ; un code inconnu s'affiche tel quel plutôt que rien. */
const EVENT_LABEL: Record<string, string> = lazyValue(() => ({
  assess_criticality: tr("maintenance:labels.event.assess_criticality"), clear_criticality: tr("maintenance:labels.event.clear_criticality"),
  replacement_value: tr("maintenance:labels.event.replacement_value"),
  issue_unplanned: tr("maintenance:labels.event.issue_unplanned"), save_order_link: tr("maintenance:labels.event.save_order_link"), delete_order_link: tr("maintenance:labels.event.delete_order_link"),
  permit_create: tr("maintenance:labels.event.permit_create"),
  permit_update: tr("maintenance:labels.event.permit_update"),
  permit_lock_apply: tr("maintenance:labels.event.permit_lock_apply"),
  permit_lock_verify: tr("maintenance:labels.event.permit_lock_verify"),
  permit_lock_remove: tr("maintenance:labels.event.permit_lock_remove"),
  permit_issue: tr("maintenance:labels.event.permit_issue"),
  permit_extend: tr("maintenance:labels.event.permit_extend"),
  permit_close: tr("maintenance:labels.event.permit_close"),
  permit_cancel: tr("maintenance:labels.event.permit_cancel"),
  permit_requirement: tr("maintenance:labels.event.permit_requirement"),
  create: tr("maintenance:labels.event.create"),
  update: tr("maintenance:labels.event.update"),
  release: tr("maintenance:labels.event.release"),
  confirm: tr("maintenance:labels.event.confirm"),
  wait: tr("maintenance:labels.event.wait"), resume: tr("maintenance:labels.event.resume"), reopen: tr("maintenance:labels.event.reopen"),
  reverse_confirmation: tr("maintenance:labels.event.reverse_confirmation"),
  assign_operation: tr("maintenance:labels.event.assign_operation"),
  issue_parts: tr("maintenance:labels.event.issue_parts"),
  return_parts: tr("maintenance:labels.event.return_parts"),
  cancel_issue: tr("maintenance:labels.event.cancel_issue"),
  close_technical: tr("maintenance:labels.event.close_technical"),
  cancel: tr("maintenance:labels.event.cancel"),
  record_checks: tr("maintenance:labels.event.record_checks"),
  apply_task_list: tr("maintenance:labels.event.apply_task_list"),
  save_services: tr("maintenance:labels.event.save_services"),
  request_purchase: tr("maintenance:labels.event.request_purchase"),
  set_analytics: tr("maintenance:labels.event.set_analytics"),
  schedule: tr("maintenance:labels.event.schedule"),
  postpone: tr("maintenance:labels.event.postpone"),
  group_shutdown: tr("maintenance:labels.event.group_shutdown"),
  add_lines: tr("maintenance:labels.event.add_lines"),
  commission: tr("maintenance:labels.event.commission"),
  decommission: tr("maintenance:labels.event.decommission"),
  save_bom: tr("maintenance:labels.event.save_bom"),
  time_model: tr("maintenance:labels.event.time_model"),
  import: tr("maintenance:labels.event.import"),
  install: tr("maintenance:labels.event.install"),
  dismantle: tr("maintenance:labels.event.dismantle"),
  sub_order: tr("maintenance:labels.event.sub_order"),
  emergency: tr("maintenance:labels.event.emergency"),
  set_parent: tr("maintenance:labels.event.set_parent"),
  qualify: tr("maintenance:labels.event.qualify"), reject: tr("maintenance:labels.event.reject"), convert: tr("maintenance:labels.event.convert"),
  close: tr("maintenance:labels.event.close"), qualify_failure: tr("maintenance:labels.event.qualify_failure"),
}));
export const eventLabel = (action: string) => EVENT_LABEL[action] ?? action;
/** Nom d'une personne : un profil sans nom est renvoyé par la base sous forme d'identifiant, illisible à l'écran. */
export const personName = (name: string | null | undefined) =>
  name && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(name) ? tr("maintenance:labels.unnamed_user") : name ?? "";
export const CONFLICT_LABEL: Record<MaintenanceConflict["kind"], string> = lazyValue(() => ({ overload: tr("maintenance:labels.conflict.overload"), outside_window: tr("maintenance:labels.conflict.outside_window"), equipment_overlap: tr("maintenance:labels.conflict.equipment_overlap"), shutdown_missing: tr("maintenance:labels.conflict.shutdown_missing"), material_shortage: tr("maintenance:labels.conflict.material_shortage"), outside_parent: tr("maintenance:labels.conflict.outside_parent"), relation: tr("maintenance:links.conflict") }));

/** Texte d'un conflit de planification, sans valeur inventée : les champs absents ne sont pas affichés. */
const conflictDay = (c: MaintenanceConflict) => (c.day ? formatDate(c.day) : "");
export function conflictText(c: MaintenanceConflict): string {
  switch (c.kind) {
    case "overload": return tr("maintenance:lib.conflict_overload", { center: c.work_center_code, day: conflictDay(c), load: c.load, capacity: c.capacity });
    case "outside_window": return tr("maintenance:lib.conflict_outside_window", { order: c.order_number, day: conflictDay(c) });
    case "equipment_overlap": return tr("maintenance:lib.conflict_equipment_overlap", { equipment: c.equipment_code, order: c.order_number, other: c.other_number });
    case "shutdown_missing": return tr("maintenance:lib.conflict_shutdown_missing", { order: c.order_number });
    case "material_shortage": return tr("maintenance:lib.conflict_material_shortage", { order: c.order_number, shortage: c.shortage, item: c.item_code })
      + (c.expected_on ? tr("maintenance:supply.conflict_expected", { day: formatDate(c.expected_on) }) : "");
    case "outside_parent": return tr("maintenance:lib.conflict_outside_parent", { order: c.order_number, other: c.other_number });
    case "relation": return tr("maintenance:links.conflict_text", { order: c.order_number, other: c.other_number, day: conflictDay(c) });
  }
}

/** Nombre saisi à la française (virgule acceptée) ; vide = null, jamais 0 par défaut. */
export function parseAmount(text: string): number | null {
  const cleaned = text.replace(/\s/g, "").replace(",", ".");
  if (cleaned === "") return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** Valeur absente affichée « non disponible » : un indicateur sans donnée n'est jamais montré à 0. */
export const orNa = (value: number | null | undefined, format: (n: number) => string) =>
  value === null || value === undefined ? tr("maintenance:lib.not_available") : format(Number(value));

export const TECHNICAL_STATUS_LABEL: Record<string, string> = lazyValue(() => ({ planned: tr("maintenance:labels.technical_status.planned"), in_service: tr("maintenance:labels.technical_status.in_service"), out_of_service: tr("maintenance:labels.technical_status.out_of_service"), decommissioned: tr("maintenance:labels.technical_status.decommissioned") }));

/**
 * Code d'équipement lu par un scanner ou une caméra : le code seul, ou un lien d'étiquette portant ?code=…
 * (l'appareil photo du téléphone ouvre alors directement la fiche). Espaces et retours de lecture retirés.
 */
export function codeFromScan(raw: string): string {
  const text = raw.trim();
  if (/^https?:\/\//i.test(text)) {
    try { return (new URL(text).searchParams.get("code") ?? "").trim(); } catch { return ""; }
  }
  return text;
}

/** Fiche d'équipement (V266, `read_equipment_detail`). */
export interface MaintenanceInstallation {
  id: string; functional_location_id: string | null; parent_equipment_id: string | null; installed_at: string;
  removed_at: string | null; install_reason: string | null; removal_reason: string | null; installed_by_name: string;
  removed_by_name: string | null; location_code: string | null; location_name: string | null;
  parent_code: string | null; parent_name: string | null;
}
export interface MaintenanceEquipmentDetail {
  equipment: MaintenanceEquipment & { commissioned_on: string | null; decommissioned_on: string | null; manufacturer_serial: string | null };
  object: { version: number; technical_status: string; commissioned_on: string | null; decommissioned_on: string | null;
    decommission_reason: string | null; class_id: string | null; analytic_value_id?: string | null; class_code: string | null; class_name: string | null;
    is_mobile: boolean; /** V523 : permis exigé pour tout travail. */ permit_type_id?: string | null; operating_calendar_id?: string | null; operating_hours_per_day?: number | null;
    /** V487 : absente sans droit sur les rapports ou les données de base. */
    criticality?: Criticality; replacement_value?: number | null; replacement_value_on?: string | null } | null;
  /** V487 : évaluation en cours ; null = criticité choisie à la main. */
  assessment?: CriticalityAssessment | null;
  characteristics: { characteristic_id: string; code: string; label: string; unit: string | null; data_type: CharacteristicType; value: unknown }[];
  bom?: MaintenanceBomLine[];
  /** V463 : version de la nomenclature, renvoyée à l'enregistrement (0 = jamais enregistrée). */
  bom_version?: number;
  installations: MaintenanceInstallation[];
  children: { id: string; code: string; name: string }[];
  orders: MaintenanceOrderSummary[];
  notifications: MaintenanceNotification[];
  events: { seq: number; action: string; actor_name: string; occurred_at: string }[];
}
export interface MaintenanceMeasurement {
  id: string; reading_at: string; value: number; total_value: number | null; counter_replaced: boolean;
  created_by_name: string; notes: string | null; cancelled_at: string | null; cancel_reason: string | null;
}

/** Actions de cycle de vie possibles selon le statut technique et l'installation en cours (la base reste juge). */
export function lifecycleActions(status: string | null | undefined, installed: boolean) {
  const s = status ?? "in_service";
  return {
    commission: s === "planned" || s === "out_of_service",
    install: s !== "decommissioned" && !installed,
    dismantle: installed,
    decommission: s !== "decommissioned" && !installed,
  };
}
