import type { MaintenanceConflict, MaintenanceEquipment, MaintenanceLocation, MaintenancePlanning, MaintenancePlanningOrder } from "@/lib/maintenance";

/** Recherche sans tenir compte des accents ni des majuscules ; chaque mot tapé doit être trouvé. */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function matchesSearch(search: string, ...values: (string | null | undefined)[]) {
  const text = plain(values.filter(Boolean).join(" "));
  return plain(search).split(/\s+/).every((word) => text.includes(word));
}

// ─── Arbre des emplacements ───

export interface LocationNode { location: MaintenanceLocation; depth: number; hasChildren: boolean }

/**
 * Emplacements dans l'ordre de l'arbre. Un parent absent de la liste, ou une boucle, ne fait disparaître aucune ligne :
 * l'emplacement concerné devient une racine. Une recherche garde les parents des lignes trouvées et ignore les replis.
 */
/** Dix niveaux au plus, contrôlé par la base (V507) : même limite que les structures de codification. */
export const LOCATION_LEVELS = 10;

/** Postes supérieurs possibles : actifs, hors de l'emplacement et de ce qu'il porte, et sous la limite de niveaux. */
export function parentChoices(locations: MaintenanceLocation[], location: MaintenanceLocation | null): MaintenanceLocation[] {
  const nodes = locationTree(locations, new Set());
  const at = nodes.findIndex((n) => n.location.id === location?.id);
  const below = new Set<string>();
  let height = 1;
  for (let i = at; at >= 0 && i < nodes.length && (i === at || nodes[i].depth > nodes[at].depth); i += 1) {
    below.add(nodes[i].location.id);
    height = Math.max(height, nodes[i].depth - nodes[at].depth + 1);
  }
  return nodes.filter((n) => !below.has(n.location.id) && (n.location.id === location?.parent_id || (n.location.active && n.depth + 1 + height <= LOCATION_LEVELS)))
    .map((n) => n.location);
}

export function locationTree(locations: MaintenanceLocation[], collapsed: ReadonlySet<string>, search = ""): LocationNode[] {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const kept = new Set<string>();
  const searching = search.trim() !== "";
  for (const l of locations) {
    if (searching && !matchesSearch(search, l.code, l.name)) continue;
    for (let p: MaintenanceLocation | undefined = l; p && !kept.has(p.id); p = p.parent_id ? byId.get(p.parent_id) : undefined) kept.add(p.id);
  }
  const children = new Map<string | null, MaintenanceLocation[]>();
  for (const l of [...locations].sort((a, b) => a.code.localeCompare(b.code))) {
    if (!kept.has(l.id)) continue;
    const parent = l.parent_id && byId.has(l.parent_id) ? l.parent_id : null;
    children.set(parent, [...(children.get(parent) ?? []), l]);
  }
  const out: LocationNode[] = [], seen = new Set<string>();
  const walk = (l: MaintenanceLocation, depth: number, visible: boolean) => {
    if (seen.has(l.id)) return;
    seen.add(l.id);
    const below = children.get(l.id) ?? [];
    if (visible) out.push({ location: l, depth, hasChildren: below.length > 0 });
    for (const c of below) walk(c, depth + 1, visible && (searching || !collapsed.has(l.id)));
  };
  for (const l of children.get(null) ?? []) walk(l, 0, true);
  for (const l of locations) if (kept.has(l.id)) walk(l, 0, true); // boucles : aucune racine ne les atteint
  return out;
}

/** L'emplacement et tout ce qui en dépend. */
export function locationScope(locations: MaintenanceLocation[], id: string): Set<string> {
  const scope = new Set([id]);
  for (let grown = true; grown;) {
    grown = false;
    for (const l of locations) if (l.parent_id && scope.has(l.parent_id) && !scope.has(l.id)) { scope.add(l.id); grown = true; }
  }
  return scope;
}

// ─── Planning ───

export interface PlanningFilter { location: string; equipment: string; center: string; priority: string; status: string }
export const EMPTY_PLANNING_FILTER: PlanningFilter = { location: "", equipment: "", center: "", priority: "", status: "" };
export const isPlanningFiltered = (f: PlanningFilter) => Object.values(f).some(Boolean);

/**
 * Restreint le planning reçu aux dimensions choisies. Un conflit suit ses ordres ; une surcharge ne concerne qu'un poste,
 * elle suit donc seulement le filtre de poste. La charge d'un poste reste celle de tous ses ordres.
 */
export function filterPlanning(p: Pick<MaintenancePlanning, "orders" | "conflicts" | "work_centers">, f: PlanningFilter,
  setup: { equipment: Pick<MaintenanceEquipment, "id" | "functional_location_id">[]; locations: MaintenanceLocation[] }) {
  if (!isPlanningFiltered(f)) return { orders: p.orders, conflicts: p.conflicts, work_centers: p.work_centers };
  const scope = f.location ? locationScope(setup.locations, f.location) : null;
  const placeOf = new Map(setup.equipment.map((e) => [e.id, e.functional_location_id]));
  const orders = p.orders.filter((o) => (!scope || scope.has(placeOf.get(o.equipment_id) ?? ""))
    && (!f.equipment || o.equipment_id === f.equipment)
    && (!f.center || (o.operations ?? []).some((op) => op.work_center_id === f.center))
    && (!f.priority || o.priority === f.priority) && (!f.status || o.status === f.status));
  const numbers = new Set(orders.map((o) => o.number));
  const work_centers = p.work_centers.filter((c) => !f.center || c.work_center_id === f.center);
  const centers = new Set(work_centers.map((c) => c.code));
  const conflicts = p.conflicts.filter((c: MaintenanceConflict) => c.kind === "overload" ? centers.has(c.work_center_code ?? "")
    : numbers.has(c.order_number ?? "") || numbers.has(c.other_number ?? ""));
  return { orders, conflicts, work_centers };
}

/** Ordres rangés par jour de début dans la fenêtre (un ordre déjà commencé est au premier jour), puis ceux sans date. */
export function agendaDays(orders: MaintenancePlanningOrder[], from: string, to: string) {
  const days = new Map<string, MaintenancePlanningOrder[]>();
  for (const o of orders) {
    if (!o.planned_start || o.planned_start > to || (o.planned_end ?? o.planned_start) < from) continue;
    const day = o.planned_start < from ? from : o.planned_start;
    days.set(day, [...(days.get(day) ?? []), o]);
  }
  return {
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ day, orders: list })),
    undated: orders.filter((o) => !o.planned_start),
  };
}
