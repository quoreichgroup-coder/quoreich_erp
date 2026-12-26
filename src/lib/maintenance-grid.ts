// Listes de la Maintenance : ordre des colonnes choisi par l'utilisateur, tri et filtre par colonne.
// Logique pure : le composant d'en-tête (common/grid.tsx) ne fait que l'afficher.

export type GridSortLevel = { key: string; direction: "asc" | "desc" };
export type GridSort = GridSortLevel | null;
/** Condition d'un filtre de colonne. « gt » et « lt » ne sont proposées que pour les nombres et les dates. */
export type GridOp = "contains" | "not_contains" | "equals" | "starts" | "gt" | "lt";
export const TEXT_OPS: readonly GridOp[] = ["contains", "not_contains", "equals", "starts"];
export const ORDER_OPS: readonly GridOp[] = ["equals", "gt", "lt", "contains", "not_contains", "starts"];
/**
 * Filtre d'une colonne : une ou deux conditions (texte + op, puis text2 + op2 liées par « join »), ou des valeurs
 * retenues parmi celles de la liste. Sans « op », la condition vaut « contient ».
 */
export type GridFilter = { text?: string; op?: GridOp; text2?: string; op2?: GridOp; join?: "and" | "or"; values?: string[] };
export type GridFilters = Record<string, GridFilter>;
/** Largeur d'une colonne, en pixels. */
export const GRID_WIDTH = { min: 60, max: 800, step: 40 };

export interface GridColumnLogic<T> {
  key: string;
  /** Colonne fixe (sélection au début, actions à la fin) : ni déplacée, ni triée, ni filtrée. */
  pin?: "start" | "end";
  /** Texte de la cellule tel que l'utilisateur le lit : base du tri et du filtre. Absent : colonne sans tri ni filtre. */
  text?: (row: T) => string | null | undefined;
  /** Valeur de tri quand le texte ne suffit pas (nombre, date ISO). */
  sort?: (row: T) => string | number | null | undefined;
  /** « values » : liste de cases à cocher (statut, criticité…) ; sinon filtre « contient ». */
  filter?: "text" | "values";
}

const collator = new Intl.Collator(["fr", "en"], { numeric: true, sensitivity: "base" });
const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();

/**
 * Ordre enregistré rapproché des colonnes d'aujourd'hui : une colonne disparue est oubliée, une colonne nouvelle
 * reprend sa place par défaut, les colonnes fixes restent aux extrémités.
 */
export function mergeOrder<T>(columns: readonly GridColumnLogic<T>[], stored: unknown): string[] {
  const keys = columns.map((c) => c.key);
  const free = columns.filter((c) => !c.pin).map((c) => c.key);
  const known = new Set(free);
  const kept = Array.isArray(stored) ? [...new Set(stored.filter((k): k is string => typeof k === "string" && known.has(k)))] : [];
  for (const key of free) {
    if (kept.includes(key)) continue;
    // Insérée après la colonne qui la précède par défaut, pour ne pas atterrir en bout de tableau.
    const before = free.slice(0, free.indexOf(key)).reverse().find((k) => kept.includes(k));
    kept.splice(before ? kept.indexOf(before) + 1 : 0, 0, key);
  }
  const pinned = (side: "start" | "end") => columns.filter((c) => c.pin === side).map((c) => c.key);
  const order = [...pinned("start"), ...kept, ...pinned("end")];
  return order.length === keys.length ? order : keys;
}

/** Déplace une colonne libre d'un cran (delta ±1) ; sans effet au bord ou sur une colonne fixe. */
export function moveKey<T>(columns: readonly GridColumnLogic<T>[], order: readonly string[], key: string, delta: -1 | 1): string[] {
  const pinned = new Set(columns.filter((c) => c.pin).map((c) => c.key));
  const from = order.indexOf(key), to = from + delta;
  if (from < 0 || pinned.has(key) || to < 0 || to >= order.length || pinned.has(order[to])) return [...order];
  const next = [...order];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Glisser-déposer : la colonne prend la place de la cible, les autres se décalent. */
export function moveKeyTo<T>(columns: readonly GridColumnLogic<T>[], order: readonly string[], key: string, target: string): string[] {
  const pinned = new Set(columns.filter((c) => c.pin).map((c) => c.key));
  const from = order.indexOf(key), to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to || pinned.has(key) || pinned.has(target)) return [...order];
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, key);
  return next;
}

export const canMove = <T,>(columns: readonly GridColumnLogic<T>[], order: readonly string[], key: string, delta: -1 | 1) =>
  moveKey(columns, order, key, delta).join("|") !== order.join("|");

const textOf = <T,>(column: GridColumnLogic<T>, row: T) => (column.text?.(row) ?? "").trim();

/** Valeurs présentes dans la colonne, triées, pour la liste de cases à cocher. Les cellules vides ne sont pas proposées. */
export function distinctValues<T>(rows: readonly T[], column: GridColumnLogic<T>): string[] {
  return [...new Set(rows.map((r) => textOf(column, r)).filter(Boolean))].sort(collator.compare);
}

export const filterActive = (filter: GridFilter | undefined) =>
  Boolean(filter?.text?.trim()) || Boolean(filter?.text2?.trim()) || (filter?.values?.length ?? 0) > 0;

/** Nature d'une colonne, lue sur sa valeur de tri : elle décide des conditions proposées (plus grand, plus petit). */
export function columnKind<T>(rows: readonly T[], column: GridColumnLogic<T>): "text" | "number" | "date" {
  if (!column.sort) return "text";
  for (const row of rows) {
    const v = column.sort(row);
    if (v === null || v === undefined || v === "") continue;
    return typeof v === "number" ? "number" : /^\d{4}-\d{2}-\d{2}/.test(v) ? "date" : "text";
  }
  return "text";
}

/** Nombre saisi à la française ou à l'anglaise : « 1 250,5 », « 1250.5 ». Illisible : null. */
export function parseNumber(input: string): number | null {
  const cleaned = input.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (cleaned === "" || !/^-?\d*\.?\d+$/.test(cleaned)) return null;
  return Number(cleaned);
}

/** Une condition sur une ligne. Une saisie illisible pour un nombre ou une date ne retient aucune ligne. */
function matches<T>(column: GridColumnLogic<T>, row: T, op: GridOp, input: string): boolean {
  const text = textOf(column, row);
  if (op === "contains") return fold(text).includes(fold(input));
  if (op === "not_contains") return !fold(text).includes(fold(input));
  if (op === "starts") return fold(text).startsWith(fold(input));
  const raw = column.sort ? column.sort(row) : text;
  if (typeof raw === "number") {
    const wanted = parseNumber(input);
    if (wanted === null) return false;
    return op === "equals" ? raw === wanted : op === "gt" ? raw > wanted : raw < wanted;
  }
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw) && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    // Date : la comparaison porte sur le jour, l'heure de la valeur est ignorée.
    const day = raw.slice(0, 10);
    return op === "equals" ? day === input : op === "gt" ? day > input : day < input;
  }
  // Égalité : sur le texte lu, ou sur la valeur de tri quand la cellule affiche davantage (numéro suivi de l'objet).
  if (op === "equals") return fold(text) === fold(input) || (typeof raw === "string" && fold(raw.trim()) === fold(input));
  if (raw === null || raw === undefined || raw === "") return false;
  const cmp = collator.compare(String(text), input);
  return op === "gt" ? cmp > 0 : cmp < 0;
}
export const activeFilterCount = (filters: GridFilters) => Object.values(filters).filter(filterActive).length;

/** Bascule d'un niveau de tri : même sens = retiré ; sinon ajouté à la suite (`add`) ou seul tri restant. */
export function toggleSort(sorts: readonly GridSortLevel[], key: string, direction: "asc" | "desc", add: boolean): GridSortLevel[] {
  const at = sorts.findIndex((s) => s.key === key);
  if (at >= 0 && sorts[at].direction === direction) return sorts.filter((s) => s.key !== key);
  if (at >= 0) return sorts.map((s) => (s.key === key ? { key, direction } : s));
  return add ? [...sorts, { key, direction }] : [{ key, direction }];
}

/** Lignes filtrées puis triées, sur un ou plusieurs niveaux. Les cellules vides vont toujours à la fin, dans les deux sens de tri. */
export function applyGrid<T>(rows: readonly T[], columns: readonly GridColumnLogic<T>[], sort: GridSort | readonly GridSortLevel[], filters: GridFilters): T[] {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  let out = [...rows];
  for (const [key, filter] of Object.entries(filters)) {
    const column = byKey.get(key);
    if (!column?.text || !filterActive(filter)) continue;
    const first = filter.text?.trim() ?? "", second = filter.text2?.trim() ?? "";
    const values = filter.values?.length ? new Set(filter.values) : null;
    out = out.filter((row) => {
      if (values && !values.has(textOf(column, row))) return false;
      if (!first && !second) return true;
      const a = first ? matches(column, row, filter.op ?? "contains", first) : null;
      const b = second ? matches(column, row, filter.op2 ?? "contains", second) : null;
      if (a === null) return b!;
      if (b === null) return a;
      return filter.join === "or" ? a || b : a && b;
    });
  }
  const levels = (Array.isArray(sort) ? sort : sort ? [sort] : [] as GridSortLevel[])
    .map((level) => ({ level, column: byKey.get(level.key) }))
    .filter((x): x is { level: GridSortLevel; column: GridColumnLogic<T> } => Boolean(x.column && (x.column.sort || x.column.text)));
  if (levels.length > 0) {
    const value = (column: GridColumnLogic<T>, row: T) => { const v = column.sort ? column.sort(row) : textOf(column, row); return v === "" || v === undefined ? null : v; };
    // Tri stable : à valeur égale sur tous les niveaux, l'ordre d'arrivée (celui de la base) est conservé.
    out = out.map((row, index) => ({ row, index, v: levels.map((x) => value(x.column, row)) })).sort((a, b) => {
      for (let i = 0; i < levels.length; i++) {
        const x = a.v[i], y = b.v[i];
        if (x === null || y === null) { if (x === y) continue; return x === null ? 1 : -1; }
        const cmp = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
        if (cmp !== 0) return levels[i].level.direction === "asc" ? cmp : -cmp;
      }
      return a.index - b.index;
    }).map((x) => x.row);
  }
  return out;
}

// ─── Mémoire : par utilisateur et par navigateur, sans passer par la base ───

const storageKey = (userId: string | undefined, listId: string) => `qerp.grid.v1.${userId ?? "anonyme"}.${listId}`;

const level = (raw: unknown): GridSortLevel | null => {
  const s = raw as { key?: unknown; direction?: unknown } | null;
  return s && typeof s.key === "string" && (s.direction === "asc" || s.direction === "desc") ? { key: s.key, direction: s.direction } : null;
};

export interface GridPrefs {
  order?: unknown; sort?: GridSort; sorts?: GridSortLevel[]; hidden?: string[]; widths?: Record<string, number>;
  /** Disposition nommée affichée (repère) ; « » : système choisi ; absent : jamais choisie. */
  layout?: string;
}

/** `sorts` : niveaux de tri dans l'ordre. Une préférence d'avant le tri multiple (`sort` seul) est relue comme un niveau. */
export function readGridPrefs(userId: string | undefined, listId: string): GridPrefs {
  try {
    const raw = JSON.parse(window.localStorage.getItem(storageKey(userId, listId)) ?? "{}");
    const sort = level(raw?.sort);
    const listed = Array.isArray(raw?.sorts) ? (raw.sorts as unknown[]).map(level).filter((s): s is GridSortLevel => s !== null) : [];
    const sorts = (listed.length ? listed : sort ? [sort] : []).filter((s, i, all) => all.findIndex((o) => o.key === s.key) === i);
    const widths = raw?.widths && typeof raw.widths === "object" ? Object.fromEntries(Object.entries(raw.widths as Record<string, unknown>)
      .filter((e): e is [string, number] => typeof e[1] === "number" && e[1] >= GRID_WIDTH.min && e[1] <= GRID_WIDTH.max)) : {};
    const hidden = Array.isArray(raw?.hidden) ? (raw.hidden as unknown[]).filter((k): k is string => typeof k === "string") : [];
    return { order: raw?.order, sort: sorts[0] ?? null, sorts, ...(hidden.length ? { hidden } : {}), ...(Object.keys(widths).length ? { widths } : {}),
      ...(typeof raw?.layout === "string" ? { layout: raw.layout } : {}) };
  } catch { return {}; }
}

export function writeGridPrefs(userId: string | undefined, listId: string, prefs: Omit<GridPrefs, "order"> & { order: string[] | null }) {
  try {
    const sorts = prefs.sorts ?? (prefs.sort ? [prefs.sort] : []);
    const extra = { ...(prefs.hidden?.length ? { hidden: prefs.hidden } : {}), ...(Object.keys(prefs.widths ?? {}).length ? { widths: prefs.widths } : {}),
      ...(prefs.layout !== undefined ? { layout: prefs.layout } : {}) };
    if (!prefs.order && sorts.length === 0 && Object.keys(extra).length === 0) window.localStorage.removeItem(storageKey(userId, listId));
    // `sort` reste écrit : un onglet resté sur l'ancienne version relit au moins le premier niveau.
    else window.localStorage.setItem(storageKey(userId, listId), JSON.stringify({ order: prefs.order, sort: sorts[0] ?? null, sorts, ...extra }));
  } catch { /* stockage indisponible (navigation privée, quota) : l'ordre vaut pour la séance */ }
}
