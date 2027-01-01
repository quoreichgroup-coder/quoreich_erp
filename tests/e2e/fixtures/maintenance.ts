/* Société fictive de Maintenance : 60 équipements, 48 ordres, 22 avis. Données inventées, aucune donnée réelle. */
import type { Page } from "@playwright/test";
import { E2E_USER_ID } from "./session";
import { ALL_PERMISSIONS } from "./test";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- réponses JSON simulées, formes vérifiées par l'écran
type Row = Record<string, any>;
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const ts = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const NAMES = ["Pompe centrifuge P-101 circuit exhaure","Convoyeur à bande principal","Broyeur à boulets n° 2","Compresseur d'air Atlas","Groupe électrogène 800 kVA","Chargeuse sur pneus 950","Ventilateur extraction","Crible vibrant"];
const equipment: Row[] = Array.from({ length: 60 }, (_, i) => ({ id: `e${i}`, code: `EQ-${String(i + 1).padStart(4, "0")}`, name: NAMES[i % 8], model: "M" + i, asset_code: null, location: null, condition: "serviceable", functional_location_id: `l${i % 9}`, parent_equipment_id: i > 50 ? "e0" : null, criticality: ["low", "medium", "high"][i % 3], technical_status: i % 11 === 0 ? "out_of_service" : "in_service", object_version: 1 }));
const locations = ["SITE","SITE-BRO","SITE-BRO-L1","SITE-BRO-L1-P1","SITE-CON","SITE-CON-L1","SITE-ENE","SITE-ENE-GE","SITE-MIN"].map((c, i, a) => ({ id: `l${i}`, code: c, name: ["Site minier","Broyage","Ligne 1","Poste 1","Concassage","Ligne 1","Énergie","Groupes","Mine"][i], parent_id: c.includes("-") ? `l${a.indexOf(c.slice(0, c.lastIndexOf("-")))}` : null, active: true, version: 1, structure_id: null }));
const perms = Object.fromEntries(["notify","plan","preventive","release","execute","close","master_data","engineering","reports","financial_close","settings","approve_baseline","view","warranty_claim","permit_issue","export"].map((p) => [`maintenance.${p}`, true]));
const setup = { tenant_id: "t-1", today: day(0), settings: { release_second_person: false, version: 1, checks_required_for_final: true, default_call_horizon_days: 30, preventive_tolerance_days: 3, post_labour_cost: false, labour_posting_timing: "confirmation", availability_basis: "continuous", availability_hours_per_day: 24, baseline_approval: true, baseline_second_person: true, auto_scheduling: false, request_retention_days: 365, over_issue_tolerance_pct: 0, assignee_only_confirms: false, hr_holidays_off: true, block_unavailable_assignment: false }, permissions: perms, locations, references: [{ id: "r1", kind: "postponement_reason", code: "PCE", label: "Attente pièce", active: true, version: 1 }, { id: "r2", kind: "symptom", code: "VIB", label: "Vibration", active: true, version: 1 },
  { id: "r3", kind: "cause", code: "USU", label: "Usure", active: true, version: 1 }, { id: "r4", kind: "damage", code: "FUI", label: "Fuite", active: true, version: 1 }], equipment, items: [{ id: "i1", code: "ROUL-6310", name: "Roulement 6310", unit: "U" }], warehouses: [{ id: "w1", name: "Magasin central" }] };
const ST = ["draft","released","in_progress","technically_closed","released","in_progress"], PR = ["low","medium","high","urgent"];
const TI = ["Remplacement roulement côté accouplement","Vidange et filtres 500 h","Contrôle alignement laser","Fuite presse-étoupe","Révision générale annuelle"];
const PIECES = ["stock", "delivery", "at_risk", "requested", "missing"];
const orders: Row[] = Array.from({ length: 48 }, (_, i) => ({ id: `o${i}`, number: `OT-2026-${String(i + 1).padStart(4, "0")}`, title: TI[i % 5], status: ST[i % 6], priority: PR[i % 4], equipment_id: `e${i % 60}`, equipment_code: equipment[i].code, equipment_name: equipment[i].name, notification_number: `AVM-2026-${String(i + 1).padStart(4, "0")}`, planned_start: i % 7 === 6 ? null : day(i % 9 - 3 + Math.floor(i / 3)), planned_end: i % 7 === 6 ? null : day(i % 9 - 3 + Math.floor(i / 3) + (i % 5)), created_by: E2E_USER_ID, created_by_name: "Awa Traoré", created_at: ts(-10), closed_at: null, version: 1, planned_hours: 4 + i % 12, actual_hours: i % 9, parts_value: 12500 * (i % 7), order_type: i % 2 ? "preventive" : "corrective",
 // V504 : disponibilité des pièces, sur les ordres ouverts seulement ; un ordre sur sept n'a pas de pièce.
 parts: !["draft", "released", "in_progress"].includes(ST[i % 6]) || i % 7 === 5 ? null : { status: PIECES[i % 5], short: i % 5 ? 1 : 0, expected_on: i % 5 === 1 || i % 5 === 2 ? day(3 + i) : null } }));
/** V487 : arrêts et disponibilité de quelques équipements ; EQ-0005 n'a pas de criticité. */
const FIABILITE: Row[] = ([[2, "high", 4, 62, 91.4], [0, "medium", 2, 18.5, 97.4], [1, "low", 1, 6, 99.2], [3, "high", 1, 9, 98.7], [4, null, 0, 0, null]] as const).map(([i, criticality, failures, downtime, availability]) => ({
  equipment_id: `e${i}`, equipment_code: equipment[i].code, equipment_name: equipment[i].name, criticality, failures, operating_hours: 720, downtime_hours: downtime,
  mttr_hours: failures ? downtime / failures : null, mtbf_hours: failures ? 700 / failures : null, availability_pct: availability, risk_score: criticality ? failures * 3 : null }));
/** V485 : un emplacement (ou rien), un équipement, son sous-équipement, une pièce et ses composants. */
const structure = (equipmentId: string | null, place?: Row) => {
  const noeuds: Row[] = [];
  const ajoute = (parent: string | null, kind: string, id: string, code: string, name: string, x: Row = {}) => {
    const key = parent ? `${parent}/${id}` : id;
    noeuds.push({ key, parent_key: parent, depth: key.split("/").length - 1, kind, id, code, name, status: null, criticality: null, quantity: null, total: null, unit: null, on_hand: null, note: null, assembly: false, ...x });
    return key;
  };
  const lieu = place ? ajoute(null, "location", place.id, place.code, place.name, { status: "active" }) : null;
  if (lieu) ajoute(lieu, "item", "i3", "LAMPE", "Lampe d'éclairage", { quantity: 4, total: 4, unit: "U", on_hand: 9 });
  const e = equipment.find((x) => x.id === equipmentId) ?? equipment[0];
  const machine = ajoute(lieu, "equipment", e.id, e.code, e.name, { status: "in_service", criticality: "high" });
  const moteur = ajoute(machine, "equipment", "e51", equipment[51].code, "Moteur d'entraînement", { status: "in_service", criticality: "medium" });
  const roulement = ajoute(moteur, "item", "i1", "ROUL-6310", "Roulement 6310", { quantity: 2, total: 2, unit: "U", on_hand: 1, assembly: true });
  ajoute(roulement, "item", "i2", "BILLE-08", "Bille 8 mm", { quantity: 8, total: 16, unit: "U", on_hand: 200 });
  return { total: noeuds.length, nodes: noeuds };
};
/** V466 : les trois types de départ d'une société, et un délai paramétré pour la seule priorité urgente. */
const NOTICE_TYPES = [
  { id: "ty-dem", code: "DEM", name: "Demande de travaux", category: "request", default_order_type: "corrective", breakdown_default: false, closes_with_order: true, is_default: true, active: true, sort_order: 10, version: 1, used: true },
  { id: "ty-pan", code: "PAN", name: "Panne", category: "malfunction", default_order_type: "corrective", breakdown_default: true, closes_with_order: true, is_default: false, active: true, sort_order: 20, version: 1, used: true },
  { id: "ty-cra", code: "CRA", name: "Compte rendu d'activité", category: "activity", default_order_type: null, breakdown_default: false, closes_with_order: true, is_default: false, active: true, sort_order: 30, version: 1, used: false },
];
const noticeTypes = () => ({ types: NOTICE_TYPES, delays: [{ priority: "urgent", start_days: 0, end_days: 2, version: 1 }] });
const notifications: Row[] = Array.from({ length: 22 }, (_, i) => ({ id: `n${i}`, number: `AVM-2026-${String(i + 1).padStart(4, "0")}`, equipment_id: `e${i}`, equipment_code: equipment[i].code, equipment_name: equipment[i].name, title: TI[(i + 3) % 5], description: null, priority: PR[i % 4], status: ["new","qualified","converted","rejected"][i % 4], rejection_reason: i % 4 === 3 ? "Doublon" : null, reported_by_name: "Issa Ouédraogo", reported_at: ts(-i), observed_at: ts(-i), symptom_id: null, cause_id: null, work_order_id: null, work_order_number: i % 4 === 2 ? "OT-2026-0003" : null, version: 1, breakdown: i % 5 === 0,
  // V466 : type de l'avis, dates souhaitées pour les urgents.
  type_id: NOTICE_TYPES[i % 3].id, type_code: NOTICE_TYPES[i % 3].code, type_name: NOTICE_TYPES[i % 3].name, type_category: NOTICE_TYPES[i % 3].category,
  desired_start: i % 4 === 0 ? day(-i) : null, desired_end: i % 4 === 0 ? day(2 - i) : null }));
// V469 : AVM-0002 attend une description et un symptôme avant son ordre ; le type « Compte rendu » attend une description.
Object.assign(notifications[1], { missing_fields: ["description", "symptom"], required_mode: "block" });
Object.assign(NOTICE_TYPES[2], { required_fields: ["description"], required_mode: "warn" });
// V462 : OT-0005 (daté dans la fenêtre de planification) porte deux sous-ordres, OT-0008 et OT-0009 ; les autres ordres sont sans arborescence.
Object.assign(orders[4], { children: 2 });
for (const i of [7, 8]) Object.assign(orders[i], { parent_id: "o4", parent_number: orders[4].number });
const treeChild = (i: number): Row => ({ id: orders[i].id, number: orders[i].number, title: orders[i].title, status: orders[i].status, order_type: "corrective",
 equipment_code: orders[i].equipment_code, planned_start: orders[i].planned_start, planned_end: orders[i].planned_end, financially_closed_at: null, version: orders[i].version,
 children: 0, actual_total: i === 7 ? 65000 : 0 });
const orderTree = (id: string): Row => id === "o4"
 ? { id, level: 1, max_depth: 3, parent: null, children: [treeChild(7), treeChild(8)], descendants: 2, open_descendants: 2, tree_costs: { orders: 3, planned_total: 1260000, actual_total: 130000 } }
 : ["o7", "o8"].includes(id)
  ? { id, level: 2, max_depth: 3, parent: { id: "o4", number: orders[4].number, title: orders[4].title, status: orders[4].status }, children: [], descendants: 0, open_descendants: 0, tree_costs: { orders: 1, planned_total: 420000, actual_total: 65000 } }
  : { id, level: 1, max_depth: 3, parent: null, children: [], descendants: 0, open_descendants: 0, tree_costs: { orders: 1, planned_total: 420000, actual_total: 65000 } };
const fullOrder = (id: string): Row => { const o = orders.find((x) => x.id === id) ?? orders[2]; return { ...o, task_list_code: "G-VID", task_list_revision: 2, description: null, closing_notes: null, equipment_condition: null, cancel_reason: null,
 operations: [1,2,3,4].map((s) => ({ id: `op${s}`, seq: s * 10, description: ["Consigner et isoler l'équipement","Déposer le palier et extraire le roulement","Remonter, aligner et graisser","Essai à vide et déconsignation"][s - 1], planned_hours: 2, actual_hours: s === 1 ? 2 : 0, work_center_id: s === 4 ? "ELE" : "MEC", work_center_code: s === 4 ? "ELE" : "MEC", crew_size: s === 2 ? 2 : s === 3 ? 3 : null, instructions: s === 1 ? "Cadenas personnel obligatoire. Vérifier l'absence de tension." : null, assigned_to: s === 1 ? "u-issa" : s === 2 ? E2E_USER_ID : null, checks: s === 4 ? [{ id: "k1", seq: 1, label: "Vibration", kind: "value", unit: "mm/s", min_value: 0, max_value: 4.5, result: null, measured_value: null, out_of_range: null, notes: null, recorded_by_name: null }] : [] })),
 materials: [1,2].map((m) => ({ id: `m${m}`, item_id: "i1", item_code: m === 1 ? "ROUL-6310" : "GRAISSE-EP2", item_name: m === 1 ? "Roulement 6310" : "Graisse EP2", unit: "U", warehouse_id: "w1", warehouse_name: "Magasin central", planned_quantity: 2, issued_quantity: 2 - (m - 1), returned_quantity: 0, issued_value: 45000, returned_value: 0, available: 12 })),
 confirmations: [{ id: "c1", operation_id: "op1", work_date: day(-1), hours: 2, is_final: false, technician_name: "Issa Ouédraogo", technician_id: "u-issa", notes: "Consigné", reversal_of: null, created_at: ts(-1) }],
 issues: [{ id: "i1", kind: "issue" }, { id: "i2", kind: "issue" }, { id: "i3", kind: "return" }],
 events: ["create","release","issue_parts","confirm"].map((a, i) => ({ seq: i + 1, action: a, actor_name: "Awa Traoré", occurred_at: ts(-5 + i), data: {} })), financially_closed_at: null,
 extra: { planned_end: o.planned_end, requires_shutdown: false, shutdown_code: null, requisitions: [], services: [{ id: "s1", description: "Rebobinage moteur", supplier_id: null, supplier_name: "ELECTRO SERVICE", quantity: 1, estimated_unit_cost: 250000 }], availability: [{ material_id: "m1", item_code: "ROUL-6310", item_name: "Roulement 6310", available: 12, shortage: 0, requested: 0, residual: 0, status: "stock", expected_on: null, overdue: false, purchases: [], elsewhere: [] },
  { material_id: "m2", item_code: "GRAISSE-EP2", item_name: "Graisse EP2", available: 0, shortage: 1, requested: 0, residual: 1, status: "missing", expected_on: null, overdue: false, purchases: [], elsewhere: [{ warehouse_name: "Magasin annexe", on_hand: 3 }] }], costs: { planned: { labour: 80000, parts: 90000, services: 250000 }, actual: { labour: 20000, parts: 45000, services: 0 }, planned_total: 420000, actual_total: 65000, variance: -355000, committed: 0 }, analytic_code: "MAINT-BRO", analytic_name: "Broyage", labour_entry_piece: null } }; };
const planning = (d: Row): Row => { const from = d.from, to = d.to, n = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
 return { from, to, orders: orders.filter((o) => ["draft","released","in_progress"].includes(o.status)).map((o, i) => ({ ...o, operations: [{ id: `${o.id}-op`, seq: 10, description: "Intervenir", planned_hours: o.planned_hours, work_center_id: ["MEC", "ELE", "INS"][i % 3], work_center_code: ["MEC", "ELE", "INS"][i % 3], scheduled_on: o.planned_start }], requires_shutdown: o.id === "o4", shutdown_id: null,
  actual_start: i % 3 === 0 ? o.planned_start : null, actual_end: i % 3 === 0 ? o.planned_start : null, actual_hours: i % 3 === 0 ? 1.5 : 0 })),
 done_orders: d.with_done ? [{ id: "o-fini", number: "OT-2026-0900", title: "Révision terminée", status: "technically_closed", priority: "medium", equipment_id: "e0", equipment_code: "EQ-0001",
  planned_start: from, planned_end: from, planned_hours: 4, version: 3, requires_shutdown: false, shutdown_id: null, parent_id: null, actual_start: from, actual_end: day(1), actual_hours: 6 }] : [],
 conflicts: Array.from({ length: 9 }, (_, i) => i % 3 === 0 ? { kind: "overload", work_center_code: "MEC", day: day(i), capacity: 16, load: 22 } : i % 3 === 1 ? { kind: "equipment_overlap", equipment_code: "EQ-0004", order_number: `OT-2026-00${10 + i}`, other_number: `OT-2026-00${20 + i}` } : { kind: "material_shortage", order_number: `OT-2026-00${10 + i}`, item_code: "ROUL-6310", shortage: 2, expected_on: i === 2 ? day(4) : null }),
 work_centers: ["MEC","ELE","INS"].map((c, k) => ({ work_center_id: c, code: c, name: ["Mécanique","Électricité","Instrumentation"][k], days: Array.from({ length: n }, (_, i) => ({ day: new Date(Date.parse(`${d.from}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10), capacity: 16, load: (i * 5 + k * 3) % 22 })) })),
 shutdowns: [{ id: "sh1", code: "ARR-01", name: "Arrêt annuel broyage", functional_location_id: "l1", start_date: day(9), end_date: day(13), status: "planned", notes: null, version: 1, orders: 3 }], calendars: [{ id: "cal1", code: "PROD", name: "Production", working_days: [1,2,3,4,5], active: true, version: 1, exceptions: [] }], baselines: [{ id: "ref1", name: "Semaine type", period_from: day(-14), period_to: day(-7), created_by_name: "Awa Traoré", created_at: ts(-15), orders: 2, status: "approved", decision_comment: null }] }; };
/** Plan avec cinq appels : le plus récent se saute (ordre en brouillon), le suivant non (ordre libéré). */
const planComplet: Row = { id: "p0", code: "PL-0", name: "Vidange 500 h", kind: "time", status: "active", scheduling: "from_completion", equipment_id: "e0", equipment_code: "EQ-0001",
 equipment_name: NAMES[0], point_code: null, point_unit: null, current_counter: null, version: 4, strategy_code: null, start_date: day(-150), start_counter: null, call_horizon_days: null,
 counter_call_offset: 0, priority: "high", warehouse_id: "w1", last_call_error: null, next: [{ cycle_id: "cy1", label: "Mensuel", waiting_completion: true }],
 cycles: [{ id: "cy1", label: "Mensuel", interval_value: 30, unit: "day", task_list_code: "G-VID" }],
 calls: [["called", "draft"], ["called", "released"], ["completed", "technically_closed"], ["skipped", "cancelled"], ["completed", "technically_closed"]].map(([status, order_status], i) => ({
  id: `k${i}`, due_date: day(10 - 30 * i), due_counter: null, status, order_status, order_number: `OTM-2026-010${i}`, work_order_id: `o${i}`, cycle_ids: ["cy1"], completed_counter: null,
  completed_on: status === "completed" ? day(8 - 30 * i) : null, skip_reason: status === "skipped" ? "Usine à l'arrêt" : null })) };
const claimLine = (id: string, kind: string, description: string, claimed: number, over: Row = {}): Row => ({ id, position: 1, kind, item_id: kind === "parts" ? "i1" : null,
 item_code: null, description, quantity: kind === "parts" ? 2 : 6, source_amount: claimed, claimed_amount: claimed, granted_amount: null, return_required: false, return_due: null,
 returned_on: null, return_ref: null, ...over });
const claimRow = (n: number, order: number, status: string, over: Row = {}): Row => ({ id: `c${n}`, version: n, number: `RG-2026-000${n}`, status, work_order_id: `o${order}`,
 order_number: orders[order].number, order_title: orders[order].title, order_status: "released", equipment_id: `e${order}`, equipment_code: equipment[order].code,
 equipment_name: equipment[order].name, warranty_id: `w${order}`, warranty_kind: "supplier", warranty_ends_on: day(200), warranty_contract_ref: "CT-2026-014",
 guarantor_name: "Atlas Garant", coverage: "both", failure_date: day(-20), claim_deadline: day(10), supplier_ref: null, note: null, created_by: "u-autre", created_by_name: "Issa Ouédraogo",
 created_at: ts(-19), sent_on: null, sent_by: null, decided_on: null, decision_reason: null, settlement_mode: null, settlement_ref: null, settled_on: null, cancel_reason: null,
 claimed_total: 350000, granted_total: null, returns_pending: 0,
 lines: [claimLine(`l${n}a`, "parts", "FLT-220 Filtre hydraulique", 200000), claimLine(`l${n}b`, "labour", "Main-d'œuvre", 150000)], ...over });
const claimRows: Row[] = [claimRow(1, 1, "draft"), claimRow(2, 2, "sent", { sent_on: day(-15), sent_by: "u-autre", supplier_ref: "SAV-4471" }),
 claimRow(3, 4, "partial", { sent_on: day(-15), decided_on: day(-5), decision_reason: "Main-d'œuvre plafonnée", granted_total: 260000, returns_pending: 1,
  lines: [claimLine("l3a", "parts", "FLT-220 Filtre hydraulique", 200000, { granted_amount: 200000, return_required: true, return_due: day(5) }),
   claimLine("l3b", "labour", "Main-d'œuvre", 150000, { granted_amount: 60000 })] }),
 claimRow(4, 3, "settled", { sent_on: day(-40), decided_on: day(-30), settled_on: day(-12), settlement_mode: "credit_note", settlement_ref: "AV-F-0092", granted_total: 350000,
  lines: [claimLine("l4a", "parts", "FLT-220 Filtre hydraulique", 200000, { granted_amount: 200000 }), claimLine("l4b", "labour", "Main-d'œuvre", 150000, { granted_amount: 150000 })] })];
const REPONSES: Record<string, (d: Row) => Row> = { read_setup: () => setup, read_notifications: () => ({ notifications, total: 22, limit: 500 }), read_orders: () => ({ orders, total: 48, limit: 500 }), read_order: (d) => ({ order: fullOrder(d.id) }), read_planning: planning,
 // V489 : deux membres de l'équipe et une personne affectée hors équipe, dont la présence n'est pas connue.
 read_center_people: (d) => { const n = Math.round((Date.parse(String(d.to)) - Date.parse(String(d.from))) / 864e5) + 1;
  const days = (capacity: number | null, load: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ day: new Date(Date.parse(`${d.from}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10), capacity, state: capacity === null ? "outside" : "work", load: load(i) }));
  // V508 : tour de trois jours de service et trois de repos ; Issa le suit, Awa travaille tous les jours.
  const turn = days(8, () => 0).map((x, i) => (i % 6 < 3 ? { ...x, hours: 8 } : { ...x, state: "rest", capacity: 0, hours: 0 }));
  return { from: d.from, to: d.to, unassigned: 12, crews: [{ id: "crA", code: "EQ-A", name: "Équipe A", headcount: null, days: turn }], people: [{ id: "p1", name: "Awa Traoré", in_crew: true, crew_id: "crA", days: days(8, (i) => (i * 3) % 11) }, { id: "p2", name: "Issa Ouédraogo", in_crew: true, crew_id: "crA", days: turn },
   { id: "p3", name: "Moussa Kaboré", in_crew: false, days: days(null, (i) => (i % 5 === 0 ? 4 : 0)) }] }; },
 read_engineering: () => ({ work_centers: [{ id: "MEC", code: "MEC", name: "Mécanique", hours_per_day: 8, headcount: 2, hourly_rate: 5000, active: true, version: 1, calendar_id: "cal1" }], task_lists: [{ id: "g1", code: "G-VID", revision: 1, name: "Vidange moteur", kind: "generic", status: "released", equipment_id: null, class_id: null, class_code: null, planned_hours: 2, version: 1, operations: [], materials: [{ item_id: "i1", quantity: 1 }] }], classes: [], characteristics: [] }),
 // V483 : une sortie de deux lots encore annulable, une sortie déjà annulée avec son motif.
 cancel_issue: (d) => ({ order: fullOrder(String(d.id)) }), return_parts: (d) => ({ order: fullOrder(String(d.id)) }),
 read_part_moves: () => { const m = (id: string, x: Row): Row => ({ id, kind: "issue", material_id: "m1", item_code: "ROUL-6310", item_name: "Roulement 6310", quantity: 2, movement_date: day(-1), created_at: ts(-1),
  reason: null, reversal_of: null, by: "Awa Traoré", cancelled: false, cancellable: false, bins: ["A-01"], batches: [], serials: [], ...x });
  return { moves: [m("i1", { cancellable: true, bins: ["A-01", "Z-09"], batches: ["LOT-A", "LOT-B"] }), m("i3", { kind: "return", material_id: "m2", item_code: "GRAISSE-EP2", item_name: "Graisse EP2", quantity: 1, reason: "Mauvais ordre", reversal_of: "i2" }),
   m("i2", { material_id: "m2", item_code: "GRAISSE-EP2", item_name: "Graisse EP2", quantity: 1, cancelled: true })],
  returnable: [{ material_id: "m1", tracking_mode: "batch", batches: [{ id: "b1", number: "LOT-A", expiry_date: "2031-01-31", quantity: 1 }, { id: "b2", number: "LOT-B", expiry_date: null, quantity: 1 }], serials: [], bins: [{ id: "bin1", code: "A-01" }, { id: "bin2", code: "Z-09" }] },
   { material_id: "m2", tracking_mode: "serial", batches: [], serials: ["SN-1", "SN-2"], bins: [] }] }; },
 // V500 et V501 : ordres à servir, stock d'un dépôt, semaine des ressources, relations entre ordres (o0 puis o1, trop tôt).
 read_pick_orders: () => ({ today: day(0), orders: [2, 8].map((i, n) => ({ ...orders[i], status: "released", lines: 2, short: n, warehouses: n ? "MAG, MAG2" : "MAG" })) }),
 // V502 : une sortie de deux lignes, une sortie déjà annulée.
 read_recent_issues: () => { const l = (id: string, item_code: string, item_name: string, quantity: number, cancelled = false): Row => ({ id, item_code, item_name, unit: "U", quantity, cancelled, cancellable: !cancelled });
  return { truncated: false, picks: [{ id: "i1", order_id: "o2", order_number: orders[2].number, order_title: orders[2].title, order_version: 1, created_at: ts(-1), movement_date: day(-1), by: "Awa Traoré", warehouses: "MAG", lines: [l("i1", "ROUL-6310", "Roulement 6310", 2), l("i4", "GRAISSE-EP2", "Graisse EP2", 1)] },
   { id: "i2", order_id: "o2", order_number: orders[2].number, order_title: orders[2].title, order_version: 1, created_at: ts(-3), movement_date: day(-3), by: "Issa Ouédraogo", warehouses: "MAG", lines: [l("i2", "GRAISSE-EP2", "Graisse EP2", 1, true)] }] }; },
 read_issue_stock: () => ({ items: [{ id: "i1", code: "ROUL-6310", name: "Roulement 6310", unit: "U", tracking_mode: "none", on_hand: 6, reserved: 2 }, { id: "i2", code: "CHIF-01", name: "Chiffons d'atelier", unit: "KG", tracking_mode: "none", on_hand: 25, reserved: 0 }] }),
 // V503 : écritures suivies par seedMaintenance, et rapport des attentes.
 wait_order: (d) => ({ order: fullOrder(String(d.id)) }), resume_order: (d) => ({ order: fullOrder(String(d.id)) }), reopen_order: (d) => ({ order: fullOrder(String(d.id)) }),
 // V523 : fonction éteinte, comme dans une société qui ne l'a pas demandée.
 read_permits: () => ({ enabled: false, second_person: true, version: 0, types: [], required_type_id: null, blocker: null, permits: [] }),
 read_order_waits: () => ({ reasons: [{ id: "w1", code: "PIECES", label: "Pièces", orders: 4, waits: 5, open: 2, days: 31.5, average_days: 6.3 }, { id: "w2", code: "ARRET", label: "Arrêt de l'équipement", orders: 1, waits: 1, open: 0, days: 3, average_days: 3 }] }),
 issue_unplanned: (d) => ({ order: fullOrder(String(d.id)) }),
 read_week_resources: (d) => { const from = String(d.week ?? day(0)), at = (i: number) => new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10);
  const jours = (cap: number | null, planned: number[]) => planned.map((h, i) => ({ day: at(i), state: cap === null ? "unknown" : i > 4 ? "rest" : "work", capacity: cap === null ? null : i > 4 ? 0 : cap, planned: h, actual: i < 2 ? h : 0 }));
  return { from, to: at(6), today: day(0), unassigned: 6, days: [16, 16, 16, 16, 16, 0, 0].map((available, i) => ({ day: at(i), available, planned: [12, 14, 20, 8, 6, 0, 0][i], done: [12, 9, 0, 0, 0, 0, 0][i], operations: 3, operations_done: i < 2 ? 2 : 0, actual: [13, 11, 0, 0, 0, 0, 0][i], extra: [2, 0, 0, 0, 0, 0, 0][i] })),
   people: [{ id: "p1", name: "Awa Traoré", in_crew: true, days: jours(8, [6, 8, 12, 4, 6, 0, 0]) }, { id: "p2", name: "Issa Ouédraogo", in_crew: false, days: jours(null, [6, 6, 8, 4, 0, 0, 0]) }],
   pending: [{ id: "x1", order_id: "o2", number: "OT-2026-0003", title: "Graissage", seq: 10, description: "Graisser les paliers", day: at(1), hours: 5, center: "MEC", person: "Awa Traoré" }],
   reasons: [{ label: "Pièce en attente", orders: 4 }, { label: "Équipement indisponible", orders: 2 }, { label: null, orders: 1 }] }; },
 read_order_links: (d) => { const l = (i: number) => ({ id: orders[i].id, number: orders[i].number, title: orders[i].title, status: orders[i].status, equipment_code: orders[i].equipment_code, planned_start: orders[i].planned_start, planned_end: orders[i].planned_end });
  const links = [{ id: "r1", kind: "finish_start", lag_days: 1, predecessor: l(0), successor: l(1), earliest: day(3), conflict: true, waiting: true }, { id: "r2", kind: "start_start", lag_days: 0, predecessor: l(1), successor: l(7), earliest: orders[1].planned_start, conflict: false, waiting: true }];
  return { links: d.id ? links.filter((x) => x.predecessor.id === d.id || x.successor.id === d.id) : links }; },
 save_order_link: () => ({ id: "r9" }), delete_order_link: () => ({ id: "r1" }),
 read_successor_moves: () => ({ moves: [{ id: "o1", number: "OT-2026-0002", title: "Vidange", version: 1, old_start: day(-2), old_end: day(-1), new_start: day(3), new_end: day(4) }] }),
 realign_successors: () => ({ moves: 1 }),
 // V482 : la première pièce est entièrement disponible, la seconde manque d'une unité.
 read_pick_list: (d) => { const ids = d.ids as string[]; return { today: day(0),
  orders: ids.map((id) => ({ id, number: `OT-2026-${String(Number(id.slice(1)) + 1).padStart(4, "0")}`, title: "Graissage", status: "released", priority: "medium", version: 1, planned_start: day(1), equipment_code: "EQ-0001", equipment_name: "Pompe", pickable: true })),
  lines: ids.slice(0, 2).flatMap((id, i) => [{ material_id: `pm${i}`, order_id: id, order_number: `OT-2026-${String(Number(id.slice(1)) + 1).padStart(4, "0")}`, item_code: i ? "GRAISSE-EP2" : "ROUL-6310", item_name: i ? "Graisse EP2" : "Roulement 6310", unit: "U", tracking_mode: "none", warehouse_id: `w${i + 1}`, warehouse_code: i ? "MAG2" : "MAG", warehouse_name: i ? "Annexe" : "Magasin central", planned_quantity: 3, to_pick: 3, on_hand: 3 - i, proposed: 3 - i, bins: i ? [] : [{ code: "A-01", quantity: 2 }, { code: "B-03", quantity: 1 }] }]) }; },
 // V481 : aucune disposition enregistrée ; maintenance-dispositions.spec.ts tient les siennes.
 read_layouts: () => ({ can_publish: true, chosen: false, opening_id: null, layouts: [] }),
 choose_layout: (d) => ({ opening_id: d.layout_id ?? null }),
 save_plan: (d) => ({ plan: { ...planComplet, id: d.id ?? "p-neuf", status: d.status ?? "active" } }),
 // Lot E : douze appels à l'intervalle du premier cycle ; le premier est déjà dans la fenêtre d'appel.
 read_plan_forecast: (d) => { const n = Number((d.cycles as { interval_value: number }[] | undefined)?.[0]?.interval_value ?? 1);
  return { months: d.months, today: day(0), more: true, calls: Array.from({ length: 12 }, (_, i) => ({ due_date: day(5 + 30 * n * i), due_counter: null, call_date: day(i === 0 ? 0 : 30 * n * i - 9),
   estimated: i > 0 && d.scheduling === "from_completion", waiting_completion: false, planned_on: day(5 + 30 * n * i + (i === 0 ? { before: -1, after: 1 }[String(d.non_working_day)] ?? 0 : 0)), cycles: i === 2 ? ["Mensuel", "Trimestriel"] : ["Mensuel"],
   advanced: i === 2 && Number(d.group_days) > 0 ? [{ cycle: "Trimestriel", due_date: day(5 + 30 * n * i + 2) }] : [] })) }; },
 read_preventive: () => ({ plans: [planComplet, ...[1,2].map((i) => ({ id: `p${i}`, code: `PL-${i}`, name: "Vidange 500 h", kind: "time", status: "active", scheduling: "fixed", equipment_code: "EQ-0001", equipment_name: NAMES[0], point_code: null, point_unit: null, current_counter: null, version: 1, cycles: [{ id: "c", label: "Mensuel", interval_value: 1, unit: "month" }], calls: [{ id: "k", due_date: day(6), due_counter: null, status: "planned", order_number: null }] }))], points: [], alerts: [], strategies: [] }), read_simulation: (d) => ({ dues: [{ plan_id: "p1", plan_code: "PL-1", plan_name: `Vidange sur ${d.days} jours`, cycle: "Mensuel", due_date: day(20), estimated: false }], truncated: false }),
 read_baseline: () => ({ baseline: { id: "ref1", name: "Semaine type" }, added: [], items: [
  { work_order_id: "o1", number: "OT-2026-0002", baseline_start: day(-14), baseline_end: null, baseline_hours: 4, current_start: day(-14), current_end: null, current_status: "technically_closed", shift_days: 0, actual_hours: 5.5, actual_start: day(-14), actual_end: day(-13) },
  { work_order_id: "o2", number: "OT-2026-0003", baseline_start: day(-10), baseline_end: null, baseline_hours: 2, current_start: day(-8), current_end: null, current_status: "released", shift_days: 2, actual_hours: 0, actual_start: null, actual_end: null }] }), read_costs: () => ({ orders: Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, number: `OT-2026-${String(i + 1).padStart(4, "0")}`, title: TI[i % 5], order_type: "corrective", status: ST[i % 6], equipment_code: `EQ-000${i % 9 + 1}`, equipment_name: "Pompe",
   planned: { labour: 40000 + i * 5000, parts: 20000, services: 0 }, actual: { labour: 30000 + i * 9000, parts: 25000, services: i % 3 ? 0 : 15000 }, planned_total: 60000 + i * 5000, actual_total: 55000 + i * 9000 + (i % 3 ? 0 : 15000), variance: i * 4000 - 5000 + (i % 3 ? 0 : 15000), analytic_code: null, financially_closed_at: null })) }),
 read_reliability: () => ({ period_hours: 720, equipment: FIABILITE, pareto: { detection: [], cause: [], damage: [["FUI", "Fuite", 9, 14, 45], ["USU", "Usure", 6, 30, 75], ["CAS", "Casse", 3, 8, 90], ["COR", "Corrosion", 2, 2, 100]].map(([code, label, events, hours, cumulative_pct]) => ({ code, label, events, hours, cumulative_pct })), symptom: [], object_part: [], unqualified: 2 } }),
 read_trends: (d) => ({ months: d.months, today: day(0), points: Array.from({ length: Number(d.months ?? 12) }, (_, i) => {
  const n = Number(d.months ?? 12), m = new Date(); m.setUTCDate(1); m.setUTCMonth(m.getUTCMonth() - (n - 1 - i)); const month = m.toISOString().slice(0, 7);
  return { month, from: `${month}-01`, to: `${month}-28`, partial: i === n - 1, backlog_orders: 30 + i, created_orders: 8 + (i % 3), closed_orders: 6 + (i % 4),
   preventive_compliance_pct: i % 4 === 1 ? null : 70 + i, preventive_due: 10, preventive_on_time: 8, preventive_skipped: 1, preventive_hours: 20, corrective_hours: 12,
   failures: i % 4 === 1 ? 0 : 2, mttr_hours: i % 4 === 1 ? null : 4 + i / 2, mtbf_hours: i % 4 === 1 ? null : 300 - i * 5, availability_pct: i % 4 === 1 ? null : 96 + (i % 3),
   availability_equipment_count: 3, costs: { labour: 400000 + i * 10000, parts: 150000, services: i % 2 ? 90000 : 0, total: 550000 + i * 10000 + (i % 2 ? 90000 : 0), labour_hours_without_rate: i === 2 ? 3 : 0 } };
 }) }),
 // Lot E2 : techniciens, « Mes travaux » (deux jours et une opération sans date), heures par technicien.
 // V506 : matricule et poste ; Salif, électricien, n'a pas de compte.
 read_technicians: (d) => { const poste = (code: string, name: string) => [{ id: code, code, name }];
  return { technicians: [{ id: E2E_USER_ID, name: "Awa Traoré", matricule: "M-001", work_centers: poste("MEC", "Mécanique") }, { id: "u-issa", name: "Issa Ouédraogo", matricule: "M-002", work_centers: poste("MEC", "Mécanique") },
   { id: "u-mariam", name: "Mariam Kaboré", matricule: null, work_centers: [] }, { id: "emp-salif", name: "Salif Zongo", matricule: "M-014", work_centers: poste("ELE", "Électricité") }]
   .map((t, i) => (d.day ? { ...t, availability: ["work", "absent", "unknown", "work"][i], capacity: [12, 0, null, 12][i], load: [6, 0, 0, 4][i] } : t)) }; },
 read_my_work: () => ({ items: [0, 0, 1, null].map((d, i) => ({ order_id: `o${i + 1}`, order_number: orders[i + 1].number, order_version: 1, order_status: i % 2 ? "in_progress" : "released",
  order_type: "corrective", priority: PR[i], title: TI[i], requires_shutdown: i === 1, equipment_code: equipment[i].code, equipment_name: equipment[i].name, operation_id: `op${i + 1}`, seq: 10 * (i + 1),
  // V468 : la deuxième carte est démarrée depuis deux heures, sur une panne ouverte, dernière opération de son ordre.
  started_at: i === 1 ? new Date(Date.now() - 2 * 3_600_000).toISOString() : null, notification_number: `AVM-2026-000${i + 1}`, breakdown_open: i === 1,
  pending_checks: i === 3 ? 1 : 0, parts_to_issue: i === 0 ? 1 : 0, open_operations: i === 1 ? 1 : 3, equipment_id: `e${i}`, work_center_code: "MEC",
  description: ["Consigner et isoler l'équipement","Déposer le palier et extraire le roulement","Remonter, aligner et graisser","Essai à vide et déconsignation"][i],
  instructions: i === 0 ? "Cadenas personnel obligatoire.\nVérifier l'absence de tension." : null, planned_hours: 2 + i, scheduled_on: d === null ? null : day(d), my_hours: i === 0 ? 1.5 : 0, actual_hours: i === 0 ? 1.5 : 0,
  availability: i === 2 ? "rest" : "work" })) }),
 read_technician_hours: (d) => { const n = Number(d.months ?? 6); const points = Array.from({ length: n }, (_, i) => { const m = new Date(); m.setUTCDate(1); m.setUTCMonth(m.getUTCMonth() - (n - 1 - i)); const month = m.toISOString().slice(0, 7); return { month, from: `${month}-01`, to: `${month}-28`, partial: i === n - 1 }; });
  const rows = [["Awa Traoré", E2E_USER_ID, 12], ["Issa Ouédraogo", "u-issa", 9], ["Mariam Kaboré", "u-mariam", 4]].map(([name, id, base]) => ({ technician_id: id, name, attributed: true, hours: points.map((_, i) => (Number(base) + i) % 15), total: 0 }));
  rows.push({ technician_id: null, name: "Équipe de nuit", attributed: false, hours: points.map((_, i) => (i === 0 ? 6 : 0)), total: 0 } as never);
  rows.forEach((r) => { r.total = r.hours.reduce((a, b) => a + b, 0); });
  return { months: n, today: day(0), points, totals: points.map((_, i) => rows.reduce((a, r) => a + r.hours[i], 0)), technicians: rows }; },
 assign_operation: (d) => ({ order: fullOrder(String(d.id)) }),
 // Lot E5 : données terrain de la job card (emplacement, plan, compteurs, personnes), sans coût.
 read_job_card: (d) => ({ order_id: d.id, location: { code: "SITE-BRO-L1", name: "Ligne 1", path: "Site minier / Broyage / Ligne 1" },
  plan: { code: "PL-0", name: "Vidange 500 h", due_date: day(3) }, breakdown: { start: ts(-2), end: null },
  counters: [{ code: "H-101", label: "Heures moteur pompe P-101", kind: "counter", unit: "h", last_value: 12480.5, last_reading_at: ts(-6) },
   { code: "V-101", label: "Vibration palier côté accouplement", kind: "measurement", unit: "mm/s", last_value: null, last_reading_at: null }],
  assignees: { op1: "Issa Ouédraogo", op2: "Awa Traoré" } }),
 // Lot E6 : cycles, équipes et calendrier mensuel (états sans motif).
 // Lot E3a : garanties des équipements. 18 lignes pour la pagination ; e0 sous garantie à échéance, e1 au compteur, e2 expirée.
 read_warranties: (d) => { const rows = Array.from({ length: 18 }, (_, i) => { const e = equipment[i]; const state = i === 2 ? "expired_date" : i === 3 ? "upcoming" : "active";
   return { id: `w${i}`, version: 1, equipment_id: e.id, equipment_code: e.code, equipment_name: e.name, kind: i % 3 === 1 ? "manufacturer" : "supplier",
    supplier_id: i % 3 === 1 ? null : "s1", guarantor: i % 3 === 1 ? "Constructeur Delta" : null, guarantor_name: i % 3 === 1 ? "Constructeur Delta" : "Atlas Garant",
    starts_on: day(i === 3 ? 10 : -300), ends_on: day(i === 2 ? -5 : i === 0 ? 20 : 200 + i), coverage: "both", contract_ref: i === 0 ? "CT-2026-014" : null, note: null, active: true,
    point_id: i === 1 ? "p1" : null, counter_limit: i === 1 ? 4000 : null, point_code: i === 1 ? "H-102" : null, point_label: i === 1 ? "Heures moteur" : null, unit: i === 1 ? "h" : null,
    reading: i === 1 ? 3200.5 : null, reading_at: i === 1 ? ts(-4) : null, state, days_left: state === "active" ? (i === 0 ? 20 : 200 + i) : null, expiring: i === 0 }; })
   .filter((w) => !d.equipment_id || w.equipment_id === d.equipment_id);
  return { today: day(0), check: "warn", alert_days: 30, asset_warranty_expiry: d.equipment_id === "e5" ? day(90) : null, warranties: rows,
   ...(d.options ? { equipment: equipment.map((e) => ({ id: e.id, code: e.code, name: e.name })), suppliers: [{ id: "s1", name: "Atlas Garant" }],
    counters: [{ id: "p1", equipment_id: "e1", code: "H-102", label: "Heures moteur", unit: "h" }, { id: "p40", equipment_id: "e40", code: "H-140", label: "Heures de marche", unit: "h" }] } : {}) }; },
 // Lot E3b : réclamations de garantie. Brouillon sur o1, envoyée sur o2, acceptée en partie (pièce à retourner) sur o4, soldée sur o3.
 read_warranty_claims: (d) => { const claims = claimRows.filter((c) => (!d.order_id || c.work_order_id === d.order_id) && (!d.equipment_id || c.equipment_id === d.equipment_id));
  return { today: day(0), claim_days: 30, second_person: false, can_claim: true, claims,
   unclaimed: d.order_id || d.equipment_id ? [] : [{ order_id: "o7", order_number: orders[7].number, order_title: orders[7].title, order_status: "released", equipment_id: "e7",
    equipment_code: equipment[7].code, equipment_name: equipment[7].name, failure_date: day(-8), warranty_id: "w7", warranty_kind: "manufacturer", guarantor_name: "Constructeur Sahel",
    coverage: "parts", warranty_ends_on: day(200), claim_deadline: day(22), days_left: 22 }] }; },
 read_claim_proposal: (d) => { const o = orders.find((x) => x.id === d.order_id) ?? orders[7]; return { order_id: o.id, order_number: o.number, order_title: o.title, order_status: "released",
  failure_date: day(-8), claim_deadline: day(22), today: day(0), claimable: true, warranties: [{ id: "w7", kind: "manufacturer", guarantor_name: "Constructeur Sahel", coverage: "parts",
   starts_on: day(-300), ends_on: day(200), contract_ref: null, claim_id: null,
   lines: [{ kind: "parts", item_id: "i1", description: "ROUL-6204 Roulement", quantity: 2, source_amount: 90000, claimed_amount: 90000 }] }] }; },
 save_warranty_claim: (d) => ({ claim: d.id ? { ...claimRows[0], version: 2 } : { ...claimRows[0], id: "c-new", number: "RG-2026-0009", work_order_id: d.order_id } }),
 send_warranty_claim: (d) => ({ claim: { ...claimRows[0], status: "sent", sent_on: d.sent_on, supplier_ref: d.supplier_ref, version: 2 } }),
 decide_warranty_claim: () => ({ claim: { ...claimRows[1], status: "partial", decided_on: day(0), granted_total: 260000, version: 3 } }),
 settle_warranty_claim: (d) => ({ claim: { ...claimRows[2], status: "settled", settlement_mode: d.mode, settlement_ref: d.reference, settled_on: d.settled_on, version: 5 } }),
 cancel_warranty_claim: (d) => ({ claim: { ...claimRows[0], status: "cancelled", cancel_reason: d.reason, version: 2 } }),
 record_claim_return: (d) => ({ claim: { ...claimRows[2], returns_pending: 0, version: 5,
  lines: (claimRows[2].lines as Row[]).map((l) => (l.id === d.line_id ? { ...l, returned_on: d.returned_on, return_ref: d.return_ref } : l)) } }),
 read_order_tree: (d) => orderTree(d.id),
 create_sub_order: (d) => ({ order: { ...fullOrder("o9"), parent_id: d.parent_id, title: d.title } }),
 set_order_parent: (d) => ({ order: { ...fullOrder(d.id), parent_id: d.parent_id } }),
 save_warranty: (d) => ({ warranty: { id: "w-new", version: 1, ...d, state: "active" } }),
 read_crews: () => ({ rotations: [{ id: "rot1", code: "R1414", name: "Quatorze-quatorze", day_hours: [...Array(14).fill(12), ...Array(14).fill(0)], active: true, version: 1 }],
  crews: [{ id: "crA", code: "EQ-A", name: "Équipe A", work_center_id: "MEC", work_center_code: "MEC", work_center_name: "Mécanique", rotation_id: "rot1", cycle_start: day(-3), active: true, version: 1,
   members: [{ employee_id: "e1", valid_from: day(-30), valid_to: null, name: "Awa Traoré", matricule: "M-001" }, { employee_id: "e2", valid_from: day(-30), valid_to: null, name: "Issa Ouédraogo", matricule: "M-002" }] }],
  employees: [{ id: "e1", matricule: "M-001", name: "Awa Traoré", has_user: true }, { id: "e2", matricule: "M-002", name: "Issa Ouédraogo", has_user: false }, { id: "e3", matricule: "M-003", name: "Mariam Kaboré", has_user: true }] }),
 read_crew_calendar: (d) => { const [y, m] = String(d.month).split("-").map(Number); const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = (k: number) => Array.from({ length: n }, (_, i) => { const iso = `${d.month}-${String(i + 1).padStart(2, "0")}`; const r = (i + k) % 28;
   return { day: iso, state: i === 9 && k === 0 ? "absent" : i === 14 ? "holiday" : r < 14 ? "work" : "rest", hours: r < 14 ? 12 : 0 }; });
  return { crew_id: d.crew_id, month: d.month, from: `${d.month}-01`, to: `${d.month}-${n}`, members: [{ employee_id: "e1", name: "Awa Traoré", days: days(0) }, { employee_id: "e2", name: "Issa Ouédraogo", days: days(14) }] }; },
 // V467 : contrôles avant libération. o18 = deux avertissements, o6 = un blocage, les autres ordres = aucun constat.
 read_release_checks: (d) => ({ checks: [{ check: "assignee", mode: "block", version: 1 }, { check: "dates", mode: "warn", version: 2 }],
  findings: d.id === "o18" ? [{ check: "dates", mode: "warn", message: "Début et fin prévus à saisir" }, { check: "parts", mode: "warn", message: "Pièces non disponibles (JOINT)" }]
   : d.id === "o6" ? [{ check: "dates", mode: "warn", message: "Début et fin prévus à saisir" }, { check: "assignee", mode: "block", message: "Personne non affectée (opération 10)" }] : [],
  // V468 : o14 est prêt à clore, sur une panne ; un avertissement et un blocage de clôture.
  close_findings: d.id === "o14" ? [{ check: "close_parts", mode: "warn", message: "Pièces prévues non sorties (GRAISSE-EP2)" }, { check: "close_failure", mode: "block", message: "Panne : dommage et cause à renseigner" }] : [] }),
 start_operation: (d) => ({ order: fullOrder(String(d.id)) }), confirm: (d) => ({ order: fullOrder(String(d.id)) }), close_technical: (d) => ({ order: fullOrder(String(d.id)) }),
 save_release_check: (d) => ({ checks: [{ check: d.check, mode: d.mode || "warn", version: 3 }], findings: [] }),
 release_order: (d) => ({ order: { ...fullOrder(String(d.id)), status: "released" } }), save_order: (d) => ({ order: fullOrder(String(d.id)) }),
 read_notification_types: noticeTypes, save_notification_type: noticeTypes, save_priority_delay: noticeTypes,
 notify: () => ({ notification: notifications[0] }), close_notification: () => ({ notification: { ...notifications[0], status: "closed" } }),
 // Fiche d'un avis, modification et traitements groupés (V466).
 read_notification: (d) => { const n = notifications.find((x) => x.id === d.id) ?? notifications[0];
  return { notification: { ...n, symptom_label: "Fuite", cause_label: null, damage_label: null, object_part_label: null, location_code: "BRY", location_name: "Broyage",
   events: [{ seq: 1, action: "create", actor_name: "Awa Traoré", occurred_at: n.reported_at, data: {} }, { seq: 2, action: "qualify", actor_name: "Issa Ouédraogo", occurred_at: n.reported_at, data: {} }] } }; },
 update_notification: (d) => ({ notification: { ...(notifications.find((x) => x.id === d.id) ?? notifications[0]), ...d } }),
 qualify_notification: (d) => ({ notification: { ...(notifications.find((x) => x.id === d.id) ?? notifications[0]), status: "qualified" } }),
 reject_notification: (d) => ({ notification: { ...(notifications.find((x) => x.id === d.id) ?? notifications[0]), status: "rejected" } }),
 create_order: () => ({ order: { id: "o0" } }), cancel_order: (d) => ({ order: fullOrder(d.id) }),
 // V486 : urgence en un geste, travail mineur, conduite du travail.
 emergency_order: (d) => ({ order: { ...fullOrder("o1"), emergency: true }, released: d.title !== "Bruit", release_refusal: d.title === "Bruit" ? "Séparation des tâches : l'auteur de l'ordre ne peut pas le libérer" : null }),
 record_minor_work: (d) => ({ notification: { ...notifications[2], status: "closed", activity_hours: d.hours } }),
 // V487 (lot H) : objectifs, coûts sur valeur de remplacement, planning tenu, pièces critiques.
 read_reliability_settings: () => ({ version: 2, targets: { compliance: 90, availability: 95, backlog_weeks: 3, cost_ratio: 3 }, criteria: Object.fromEntries(["safety", "environment", "production", "cost"].map((k) => [k,
  { active: k !== "environment", low: null, medium: null, high: k === "production" ? "Usine arrêtée plus d'une journée" : null }])) }),
 read_equipment_costs: () => ({ from: day(-364), to: day(0), total_cost: 5600000, equipment_count: 3, valued_count: 2, valued_cost: 5300000, replacement_value: 145000000, ratio_pct: 3.66, equipment: [
  { equipment_id: "e2", equipment_code: "EQ-0003", equipment_name: NAMES[2], criticality: "high", labour: 2000000, parts: 2500000, services: 0, hours_without_rate: 0, total: 4500000, replacement_value: 120000000, replacement_value_on: day(-90), ratio_pct: 3.75 },
  { equipment_id: "e0", equipment_code: "EQ-0001", equipment_name: NAMES[0], criticality: "medium", labour: 300000, parts: 500000, services: 0, hours_without_rate: 0, total: 800000, replacement_value: 25000000, replacement_value_on: day(-90), ratio_pct: 3.2 },
  { equipment_id: "e1", equipment_code: "EQ-0002", equipment_name: NAMES[1], criticality: "low", labour: 300000, parts: 0, services: 0, hours_without_rate: 0, total: 300000, replacement_value: null, replacement_value_on: null, ratio_pct: null }] }),
 read_schedule_weeks: () => ({ weeks: Array.from({ length: 12 }, (_, i) => ({ week: day(-7 * (12 - i)), scheduled: i === 3 ? 0 : 12 + (i % 5), done: i === 3 ? 0 : 7 + (i % 6) })) }),
 read_critical_parts: () => ({ parts: [
  { item_id: "i1", item_code: "ROUL-6310", item_name: "Roulement 6310", unit: "U", marked: true, reason: "Seul fournisseur, délai de trois mois", marked_by_name: "Awa Traoré", marked_at: ts(-3), on_hand: 1, threshold: 4, lead_time_days: 90, equipment_count: 2, equipment_codes: "EQ-0001, EQ-0052", status: "low" },
  { item_id: "i7", item_code: "COUR-B120", item_name: "Courroie B120", unit: "U", marked: false, reason: null, marked_by_name: null, marked_at: null, on_hand: 0, threshold: 2, lead_time_days: null, equipment_count: 1, equipment_codes: "EQ-0003", status: "out" },
  { item_id: "i8", item_code: "JOINT-40", item_name: "Joint torique 40 mm", unit: "U", marked: true, reason: "Arrêt du broyeur sans ce joint", marked_by_name: "Awa Traoré", marked_at: ts(-3), on_hand: 30, threshold: 10, lead_time_days: 12, equipment_count: 1, equipment_codes: "EQ-0003", status: "ok" }] }),
 read_work_kpis: () => ({ backlog_hours: 312, weekly_capacity: 120, backlog_weeks: 2.6, backlog_without_center: 18, operations_without_hours: 4,
  work_centers: [{ id: "wc1", code: "MEC", name: "Atelier mécanique", hours: 200, weekly_capacity: 40, weeks: 5 }, { id: "wc2", code: "ELE", name: "Atelier électrique", hours: 94, weekly_capacity: 80, weeks: 1.2 }, { id: "wc3", code: "SOU", name: "Soudure", hours: 0, weekly_capacity: 0, weeks: null }],
  schedule_compliance_pct: null, scheduled_operations: 0, scheduled_done: 0, postponed_orders: 3, planned_work_pct: 72.5, planned_hours: 145, total_hours: 200, emergency_hours: 40, minor_hours: 15, minor_works: 12 }),
 read_kpis: () => ({ backlog: { orders: 40, hours: 312, overdue: 9 }, open_notifications: 11, open_alerts: 2, preventive_compliance_pct: 82.5, preventive_due: 40, preventive_on_time: 33, preventive_skipped: 4, preventive_share_pct: 55, failures: 5, mttr_hours: 6.4, mtbf_hours: 310, availability_pct: 97.9, costs: { planned: 4200000, actual: 3900000, committed: 100000 }, failed_plans: 1, availability_equipment_count: 12 }),
 // V485 : arborescence dépliée, une pièce étant elle-même un ensemble.
 read_structure: (d) => structure(d.equipment_id), read_assembly: () => ({ version: 1, lines: [{ item_id: "i2", item_code: "BILLE-08", item_name: "Bille 8 mm", unit: "U", quantity: 8, note: null }] }),
 save_object_bom: () => ({ version: 2, lines: [] }), save_location: () => ({ location: { id: "l2" } }), attach_locations: (d) => ({ attached: (d.ids as unknown[]).length }), install: () => ({}),
 read_location: (d) => { const l = locations.find((x) => x.id === d.id) ?? locations[0]; return { location: { ...l, version: 1, active: true }, path: l.id === "l0" ? [] : [{ id: "l0", code: "SITE", name: "Site minier" }],
   structure: structure(null, l), bom: { version: 1, lines: [{ item_id: "i1", item_code: "ROUL-6310", item_name: "Roulement 6310", unit: "U", quantity: 2, note: "Réserve" }] },
   counts: { locations: 1, equipment: 2, open_orders: 3, open_notifications: 1 }, orders: orders.slice(0, 3), notifications: notifications.slice(0, 2),
   plans: [{ id: "p1", code: "PM-00001", name: "Graissage mensuel", status: "active", equipment_code: "EQ-0001" }], events: [{ seq: 1, action: "save_bom", actor_name: "Awa Traoré", occurred_at: ts(-2) }] }; },
 read_equipment: (d) => ({ equipment: equipment.find((e) => e.id === d.id) ?? equipment[0], orders: orders.slice(0, 2), notifications: notifications.slice(0, 1),
  custody: [{ occurred_on: day(-20), action: "handover", actor_name: "Awa Traoré" }] }),
 read_equipment_detail: (d) => ({ bom_version: 0, assessment: d.id === "e2" ? { safety: "low", environment: null, production: "high", cost: "medium", criticality: "high", note: "Aucun broyeur de secours", assessed_by_name: "Awa Traoré", assessed_at: ts(-20) } : null, equipment: equipment.find((e) => e.id === d.id) ?? equipment[0], object: { technical_status: "in_service", version: 1, commissioned_on: day(-400), decommissioned_on: null, decommission_reason: null, availability_calendar_id: null, availability_hours_per_day: null, criticality: "high", replacement_value: d.id === "e2" ? 120000000 : null, replacement_value_on: d.id === "e2" ? day(-90) : null }, installations: d.id === "e4" ? [] : [{ id: "x", location_code: "SITE-BRO-L1", location_name: "Ligne 1", parent_code: null, parent_name: null, installed_at: ts(-300), installed_by_name: "Awa Traoré", removed_at: null, removed_by_name: null, removal_reason: null, install_reason: null }], children: equipment.slice(51, 54), orders: orders.slice(0, 8), notifications: notifications.slice(0, 6), bom: [{ item_id: "i1", item_code: "ROUL-6310", item_name: "Roulement 6310", unit: "U", quantity: 2, note: null }], events: [{ seq: 1, action: "commission", actor_name: "Awa Traoré", occurred_at: ts(-300) }], characteristics: [] }) };

/** Simule la fonction `maintenance` ; renvoie les actions demandées que ce jeu ne connaît pas. */
export async function seedMaintenance(page: Page, droitsRetires: string[] = []) {
  const inconnues: string[] = [];
  // Ordres libérés pendant le scénario : leur relecture les montre libérés, comme la base.
  const liberes = new Set<string>();
  // V503 : attentes ouvertes et ordres rouverts pendant le scénario, relus comme la base les rendrait.
  const rattaches = new Map<string, string>();
  const attentes = new Map<string, Row>(), rouverts = new Set<string>();
  await page.route(/\/rest\/v1\/rpc\/my_access/, (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, ...Object.keys(perms)] } }));
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action, _data } = r.request().postDataJSON() as { _action: string; _data: Row };
    const reponse = REPONSES[_action];
    if (!reponse) inconnues.push(_action);
    // V750 : un emplacement rattaché est relu dans sa structure.
    if (_action === "attach_locations") (_data.ids as string[]).forEach((x) => rattaches.set(x, String(_data.structure_id)));
    if (_action === "read_setup" && rattaches.size > 0) {
      return r.fulfill({ json: { ...setup, locations: locations.map((l) => ({ ...l, structure_id: rattaches.get(l.id) ?? null })) } });
    }
    // Droits retirés pour un scénario : la lecture de configuration les rend à faux, comme la base.
    if (_action === "read_setup" && droitsRetires.length > 0) {
      return r.fulfill({ json: { ...setup, permissions: { ...perms, ...Object.fromEntries(droitsRetires.map((d) => [d, false])) } } });
    }
    const id = String(_data?.id);
    if (_action === "wait_order") attentes.set(id, { id: "att1", reason_id: _data.reason_id ?? "att-r1", reason_code: "PIECES", reason_label: "Pièces", note: _data.note ?? null, expected_on: _data.expected_on ?? null,
      started_at: ts(0), started_by_name: "Awa Traoré" });
    // V504 : o20 attend une pièce commandée, livrée deux jours après le début prévu.
    if (_action === "read_order" && id === "o20") {
      const o = (reponse!(_data) as { order: Row }).order, extra = o.extra as Row, [prete, manque] = extra.availability as Row[], le = day(7);
      return r.fulfill({ json: { order: { ...o, planned_start: day(5), planned_end: day(6), extra: { ...extra, planned_end: day(6), waiting: attentes.get(id) ?? null, availability: [prete, { ...manque, requested: 1, residual: 0, status: "at_risk", expected_on: le,
        purchases: [{ kind: "po", id: "po1", number: "BC-2026-0042", status: "ordered", supplier_name: "SKF Burkina", quantity: 1, expected_on: le }] }] } } } });
    }
    if (_action === "resume_order") attentes.delete(id);
    if (_action === "reopen_order") rouverts.add(id);
    if (_action === "read_order" && (attentes.has(id) || rouverts.has(id))) {
      const o = (reponse!(_data) as { order: Row }).order;
      return r.fulfill({ json: { order: { ...o, ...(rouverts.has(id) ? { status: "in_progress" } : {}), extra: { ...(o.extra as Row), waiting: attentes.get(id) ?? null } } } });
    }
    if (_action === "read_orders" && _data?.parts_short) {
      const lus = orders.filter((o) => (o.parts as Row | null) && (o.parts as Row).status !== "stock");
      return r.fulfill({ json: { orders: lus, total: lus.length, limit: 500 } });
    }
    if (_action === "read_orders" && (attentes.size > 0 || _data?.waiting)) {
      const lus = orders.map((o) => ({ ...o, waiting: attentes.get(String(o.id)) ?? null })).filter((o) => !_data?.waiting || o.waiting);
      return r.fulfill({ json: { orders: lus, total: lus.length, limit: 500 } });
    }
    if (_action === "release_order") liberes.add(String(_data?.id));
    if (_action === "read_order" && liberes.has(String(_data?.id))) {
      return r.fulfill({ json: { order: { ...(reponse!(_data) as { order: Row }).order, status: "released" } } });
    }
    // V468 : o14 a une confirmation finale sur l'ordre entier et vient d'un avis de panne ouverte.
    if (_action === "read_order" && _data?.id === "o14") {
      const o = (reponse!(_data) as { order: Row }).order;
      return r.fulfill({ json: { order: { ...o, status: "in_progress", notification_number: "AVM-2026-0001",
        confirmations: [{ id: "c-fin", operation_id: null, work_date: "2026-12-20", hours: 1, is_final: true, technician_name: "Issa Ouédraogo", technician_id: "u-issa", notes: null, reversal_of: null, created_at: "2026-12-20T10:00:00Z" }] } } });
    }
    return r.fulfill({ json: reponse ? reponse(_data ?? {}) : {} });
  });
  return inconnues;
}

/** Onglet d'une fiche d'ordre : « Pièces », « Relations », « Coûts et prestations »… */
export const ongletOrdre = (page: Page, nom: string) => page.getByTestId("eam-order-sections").getByRole("tab", { name: new RegExp(`^${nom}`) }).click();
