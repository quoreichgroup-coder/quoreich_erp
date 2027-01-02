import { tr } from "@/i18n";
import { dateFr, type DocumentPdf } from "@/lib/document-pdf";
import { formatDate, formatNumber } from "@/lib/locale-format";

/** Ordre de fabrication (V381 à V555) : types de la réponse, étape suivante et fiche imprimable. Aucun accès aux données ici. */
export type Num = number | string;
export type OrderStatus = "created" | "released" | "completed" | "closed" | "cancelled";
export const ORDER_STATUSES: OrderStatus[] = ["created", "released", "completed", "closed", "cancelled"];

export interface OrderComponent { id: string; position: number; item_code: string; item_name: string; unit_name: string; planned_quantity: Num;
  issued_quantity: Num; returned_quantity: Num; available: Num; backflush: boolean; remaining?: Num; missing?: Num }
export interface OrderOperation { id: string; position: number; name: string; work_center_code: string; planned_minutes: Num; confirmed_minutes: Num;
  hourly_rate: Num | null; yield_quantity: Num; scrap_quantity: Num; final: boolean }
export interface OrderConfirmation { id: string; operation_id: string; confirmation_date: string; yield_quantity: Num; scrap_quantity: Num; minutes: Num;
  activity_value: Num; final: boolean; reversed: boolean; reversal_of: string | null; reason: string | null; actor_name: string | null;
  /** Heures de travail à l'heure du site, « AAAA-MM-JJTHH:MM » (V557). */ started_local?: string | null; ended_local?: string | null }
export interface OrderMovement { id: string; kind: "issue" | "return" | "receipt" | "receipt_return"; item_code: string; quantity: Num; unit_cost: Num;
  value: Num; movement_date: string; reversal_of?: string | null }
export interface OrderEvent { seq: number; action: string; actor_name: string | null; created_at: string; data?: Record<string, unknown> }
export interface ProductionOrder {
  tenant_id: string; id: string; number: string; status: OrderStatus; row_version: number; item_code: string; item_name: string; unit_name: string;
  site_name: string; quantity: Num; start_date: string; due_date: string | null; issue_warehouse_name: string; receipt_warehouse_name: string;
  issue_warehouse_id?: string; receipt_warehouse_id?: string; missing_count?: number;
  version_code: string; planned_cost: Num | null; planned_unit_cost: Num | null; issued_value: Num; returned_value: Num; activity_value: Num;
  received_quantity: Num; received_value: Num; actual_cost: Num | null; variance: Num | null; variance_to_stock: Num | null;
  missing_costs?: { item_code: string; item_name: string; kind: "planned" | "issued" }[];
  components?: OrderComponent[]; operations?: OrderOperation[]; confirmations?: OrderConfirmation[]; movements?: OrderMovement[]; events?: OrderEvent[];
}
export interface OrderContext {
  tenant_id: string; can_order: boolean; can_execute: boolean; can_close: boolean; can_export?: boolean; settings?: { auto_receipt?: boolean; confirmation_times_required?: boolean };
  versions: { id: string; code: string; name: string; item_code: string; item_name: string; site_name: string; unit_name: string }[];
  warehouses: { id: string; code: string; name: string }[];
}

export interface ProductionMonth { month: string; partial: boolean; on_time: number; late: number; no_due: number }
/** Tableau de bord (V556). `wip` et `reviews` : absents sans droit de lecture, de préparation ou de clôture. */
export interface ProductionDashboardData {
  tenant_id: string; today: string;
  orders: { created: number; released: number; completed: number; late: number; missing: number };
  wip: { value: Num; month_end: string; month_total: Num; month_state: "none" | "to_post" | "posted" | "stale" } | null;
  reviews: { boms: number; routings: number; versions: number } | null;
  months: ProductionMonth[];
}

export const num = (value: Num | null | undefined) => Number(value ?? 0) || 0;
/** Saisie d'un nombre : virgule et espaces admis. La base reste juge de la valeur. */
export const typed = (value: string) => value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
export const quantity = (value: Num | null | undefined, digits = 4) =>
  value === null || value === undefined || value === "" ? "—" : formatNumber(Number(value), { maximumFractionDigits: digits });
/** Valeur proposée dans un champ, sans zéros ni erreur d'arrondi binaire. */
export const proposal = (value: number) => String(Number(Math.max(value, 0).toFixed(9)));
/** Quantité au pas du stock : deux décimales, comme la base depuis V815. */
export const stockQuantity = (value: number) => Number((Math.round(Number((value * 100).toFixed(6))) / 100).toFixed(2));

/** Minutes entre deux heures saisies ; null si l'une manque ou si la fin ne suit pas le début. */
export function minutesBetween(start: string, end: string): number | null {
  if (!start || !end) return null; // « :00Z » seul se lit comme une date sous Chromium.
  const minutes = (Date.parse(`${end}:00Z`) - Date.parse(`${start}:00Z`)) / 60000;
  return minutes > 0 ? minutes : null;
}
/** « 08:00 – 10:30 », ou les deux dates quand le travail passe minuit ou n'est pas daté du jour de la confirmation. */
export function workHours(c: Pick<OrderConfirmation, "confirmation_date" | "started_local" | "ended_local">): string {
  if (!c.started_local || !c.ended_local) return "—";
  const [from, start] = c.started_local.split("T"), [to, end] = c.ended_local.split("T");
  if (from === to && to === c.confirmation_date) return `${start} – ${end}`;
  return `${formatDate(from)} ${start} – ${from === to ? "" : `${formatDate(to)} `}${end}`;
}

export const netIssued = (c: OrderComponent) => num(c.issued_quantity) - num(c.returned_quantity);
export const remaining = (c: OrderComponent) => c.remaining !== undefined ? num(c.remaining) : Math.max(num(c.planned_quantity) - netIssued(c), 0);
export const lastOperation = (o: ProductionOrder) => [...(o.operations ?? [])].sort((a, b) => b.position - a.position)[0];
/** Pièces bonnes de la dernière opération qui ne sont pas encore en stock. */
export const toReceive = (o: ProductionOrder) => Math.max(num(lastOperation(o)?.yield_quantity) - num(o.received_quantity), 0);

/** Quantité qu'une opération peut encore traiter : ce que la précédente a laissé passer, sinon l'ordre entier. */
export function operationRemaining(o: ProductionOrder, op: OrderOperation): number {
  const before = [...(o.operations ?? [])].filter(x => x.position < op.position).sort((a, b) => b.position - a.position)[0];
  return Math.max((before ? num(before.yield_quantity) : num(o.quantity)) - num(op.yield_quantity) - num(op.scrap_quantity), 0);
}

/** Composants qu'une déclaration va sortir, au prorata de ce qui est fabriqué, rebut compris (même règle que V555, arrondi de V815). */
export function componentNeeds(o: ProductionOrder, made: number, issueRemaining: boolean) {
  const last = lastOperation(o);
  const done = num(last?.yield_quantity) + num(last?.scrap_quantity);
  return (o.components ?? []).map(c => {
    const unit = num(c.planned_quantity) / (num(o.quantity) || 1);
    const need = c.backflush ? stockQuantity(stockQuantity(unit * (done + made)) - stockQuantity(unit * done))
      : issueRemaining ? Math.max(stockQuantity(unit * (done + made) - netIssued(c)), 0) : 0;
    return { component: c, need, short: need > num(c.available) + 1e-9 };
  }).filter(x => x.need > 0);
}

export type OrderCommand = "release" | "edit" | "cancel" | "produce" | "issueAll" | "issue" | "return" | "confirm" | "receive" | "complete" | "reopen" | "close";
export interface OrderCommandBar { primary: OrderCommand | null; secondary: OrderCommand[]; more: OrderCommand[] }

/** Une action principale (l'étape suivante), deux secondaires au plus, le reste dans le menu. Sans le droit, l'action n'existe pas. */
export function orderCommands(o: ProductionOrder, rights: Pick<OrderContext, "can_order" | "can_execute" | "can_close">): OrderCommandBar {
  const all: OrderCommand[] = [];
  const push = (allowed: boolean, ...commands: OrderCommand[]) => { if (allowed) all.push(...commands); };
  if (o.status === "created") push(rights.can_order, "release", "edit", "cancel");
  else if (o.status === "released") {
    const finished = lastOperation(o)?.final === true;
    const manual = (o.components ?? []).some(c => !c.backflush && remaining(c) > 0);
    push(rights.can_execute && !finished, "produce");
    push(rights.can_execute && finished && toReceive(o) > 0, "receive");
    push(rights.can_close && finished && toReceive(o) === 0, "complete");
    push(rights.can_execute && !finished && manual, "issueAll");
    push(rights.can_execute && !finished, "confirm");
    push(rights.can_execute, "issue");
    push(rights.can_execute && (o.components ?? []).some(c => netIssued(c) > 0), "return");
    push(rights.can_execute && !all.includes("receive"), "receive");
    push(rights.can_close && !all.includes("complete"), "complete");
    push(rights.can_order && !(o.movements?.length || o.confirmations?.length), "cancel");
  } else if (o.status === "completed") push(rights.can_close, "close", "reopen");
  // Annuler et rouvrir ne sont jamais à un clic : toujours dans le menu.
  const menuOnly = (c: OrderCommand) => c === "cancel" || c === "reopen";
  const direct = all.filter(c => !menuOnly(c));
  return { primary: direct[0] ?? null, secondary: direct.slice(1, 3), more: [...direct.slice(3), ...all.filter(menuOnly)] };
}

/** Fiche d'atelier : ce qui est prévu, et des cases vides pour ce que l'opérateur n'a pas encore saisi. */
export function productionOrderDocument(o: ProductionOrder): Omit<DocumentPdf, "company"> {
  const t = (key: string) => tr(`production:orders.${key}`);
  const blank = "________";
  const rows = [
    ...(o.components ?? []).map(c => [t("component"), `${c.item_code} · ${c.item_name}`, o.issue_warehouse_name,
      `${quantity(c.planned_quantity)} ${c.unit_name}`, netIssued(c) > 0 ? `${quantity(netIssued(c))} ${c.unit_name}` : blank]),
    ...(o.operations ?? []).map(p => [t("operation"), `${p.position} · ${p.name}`, p.work_center_code,
      `${quantity(p.planned_minutes, 2)} min`, num(p.confirmed_minutes) > 0 ? `${quantity(p.confirmed_minutes, 2)} min` : blank]),
  ];
  const last = lastOperation(o);
  const made = num(last?.yield_quantity) + num(last?.scrap_quantity) > 0;
  return {
    title: t("printTitle"), fileName: `ordre-de-fabrication-${o.number}`, subtitle: `${o.item_code} · ${o.item_name}`,
    issuerTaxDetails: false, bankDetails: false, amountInWords: false, draft: o.status === "created",
    header: [
      [t("number"), o.number], [t("item"), `${o.item_code} · ${o.item_name}`], [t("quantity"), `${quantity(o.quantity)} ${o.unit_name}`],
      [t("statusLabel"), t(`status.${o.status}`)], [t("startDate"), dateFr(o.start_date)], [t("dueDate"), o.due_date ? dateFr(o.due_date) : "—"],
      [t("site"), o.site_name], [t("version"), o.version_code], [t("receiptWarehouse"), o.receipt_warehouse_name],
    ],
    columns: [{ label: t("kindLabel") }, { label: t("designation") }, { label: t("place") }, { label: t("planned"), align: "right" }, { label: t("actual"), align: "right" }],
    rows,
    footer: [
      [t("yield"), made ? `${quantity(last?.yield_quantity)} ${o.unit_name}` : blank, true],
      [t("scrap"), made ? `${quantity(last?.scrap_quantity)} ${o.unit_name}` : blank],
      [t("receivedQuantity"), num(o.received_quantity) > 0 ? `${quantity(o.received_quantity)} ${o.unit_name}` : blank],
    ],
    notes: null,
    signatures: [t("signPrepared"), t("signOperator"), t("signChecked")],
  };
}
