import type { OrderStatus } from "@/lib/maintenance";

/** V462 : arborescence d'un ordre de travail, telle que la rend `read_order_tree`. */
export interface OrderTreeChild {
  id: string; number: string; title: string; status: OrderStatus; order_type: string; equipment_code: string;
  planned_start: string | null; planned_end: string | null; financially_closed_at: string | null; version: number;
  /** Nombre de sous-ordres directs de ce sous-ordre. */
  children: number;
  /** Absent sans le droit des rapports : les coûts restent masqués. */
  actual_total: number | null;
}
export interface OrderTree {
  id: string; level: number; max_depth: number;
  parent: { id: string; number: string; title: string; status: OrderStatus } | null;
  children: OrderTreeChild[]; descendants: number; open_descendants: number;
  /** L'ordre et tous ses descendants non annulés, chacun compté une fois. Absent sans le droit des rapports. */
  tree_costs: { orders: number; planned_total: number; actual_total: number } | null;
}

const OPEN: OrderStatus[] = ["draft", "released", "in_progress"];
export const isOpenOrder = (status: OrderStatus) => OPEN.includes(status);

/**
 * Ce que l'écran propose pour l'arborescence ; la base refuse de toute façon ce qui n'est pas permis.
 * `blocked` dit pourquoi la création d'un sous-ordre n'est pas proposée, quand la raison aide l'utilisateur.
 */
export function treeActions(order: { status: OrderStatus; order_type?: string; financially_closed_at?: string | null; parent_id?: string | null },
  tree: Pick<OrderTree, "level" | "max_depth">, permissions: Record<string, boolean>) {
  const plan = permissions["maintenance.plan"] === true;
  const enabled = tree.max_depth > 1;
  const room = tree.level < tree.max_depth;
  const movable = order.status !== "cancelled" && !order.financially_closed_at;
  return {
    create: plan && enabled && room && isOpenOrder(order.status),
    attach: plan && enabled && movable && !order.parent_id && order.order_type !== "preventive",
    detach: plan && movable && Boolean(order.parent_id),
    blocked: !plan || !isOpenOrder(order.status) ? null
      : !enabled ? "disabled" as const : !room ? "depth" as const : null,
  };
}

/** Ordres qui peuvent recevoir `order` comme sous-ordre : ouverts, autres que lui, et pas déjà sous lui (liste connue). */
export function parentCandidates<T extends { id: string; status: OrderStatus; parent_id?: string | null }>(orders: T[], orderId: string): T[] {
  const byId = new Map(orders.map((o) => [o.id, o]));
  const under = (o: T) => {
    for (let cur: T | undefined = o, n = 0; cur && n < 20; cur = cur.parent_id ? byId.get(cur.parent_id) : undefined, n++) {
      if (cur.id === orderId) return true;
    }
    return false;
  };
  return orders.filter((o) => isOpenOrder(o.status) && !under(o));
}

/**
 * Rangement arborescent d'une liste : chaque sous-ordre suit son ordre supérieur quand celui-ci est dans la liste.
 * L'ordre reçu est gardé entre frères ; un sous-ordre dont l'ordre supérieur est absent reste au premier niveau.
 */
export function treeOrder<T extends { id: string; parent_id?: string | null }>(rows: T[]): { row: T; depth: number }[] {
  const ids = new Set(rows.map((r) => r.id));
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const r of rows) {
    if (r.parent_id && ids.has(r.parent_id) && r.parent_id !== r.id) children.set(r.parent_id, [...(children.get(r.parent_id) ?? []), r]);
    else roots.push(r);
  }
  const out: { row: T; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (r: T, depth: number) => {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    out.push({ row: r, depth });
    for (const c of children.get(r.id) ?? []) walk(c, depth + 1);
  };
  roots.forEach((r) => walk(r, 0));
  // Une boucle ne peut pas venir de la base ; si elle arrivait, aucune ligne ne disparaît pour autant.
  rows.forEach((r) => walk(r, 0));
  return out;
}

/** Saisie du paramètre « niveaux d'ordres admis » : entier de 1 à 5. */
export const depthValid = (text: string) => /^[1-5]$/.test(text.trim());
