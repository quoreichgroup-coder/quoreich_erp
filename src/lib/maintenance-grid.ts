// Listes de la Maintenance : ordre des colonnes choisi par l'utilisateur, tri et filtre par colonne.
// Logique pure : le composant d'en-tête (common/grid.tsx) ne fait que l'afficher.

export type GridSort = { key: string; direction: "asc" | "desc" } | null;
/** Filtre d'une colonne : texte contenu, ou valeurs retenues parmi celles de la liste. */
export type GridFilter = { text?: string; values?: string[] };
export type GridFilters = Record<string, GridFilter>;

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

export const filterActive = (filter: GridFilter | undefined) => Boolean(filter?.text?.trim()) || (filter?.values?.length ?? 0) > 0;
export const activeFilterCount = (filters: GridFilters) => Object.values(filters).filter(filterActive).length;

/** Lignes filtrées puis triées. Les cellules vides vont toujours à la fin, dans les deux sens de tri. */
export function applyGrid<T>(rows: readonly T[], columns: readonly GridColumnLogic<T>[], sort: GridSort, filters: GridFilters): T[] {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  let out = [...rows];
  for (const [key, filter] of Object.entries(filters)) {
    const column = byKey.get(key);
    if (!column?.text || !filterActive(filter)) continue;
    const needle = fold(filter.text?.trim() ?? "");
    const values = filter.values?.length ? new Set(filter.values) : null;
    out = out.filter((row) => {
      const text = textOf(column, row);
      return (!needle || fold(text).includes(needle)) && (!values || values.has(text));
    });
  }
  const column = sort ? byKey.get(sort.key) : undefined;
  if (sort && column && (column.sort || column.text)) {
    const value = (row: T) => { const v = column.sort ? column.sort(row) : textOf(column, row); return v === "" || v === undefined ? null : v; };
    const sign = sort.direction === "asc" ? 1 : -1;
    // Tri stable : à valeur égale, l'ordre d'arrivée (celui de la base) est conservé.
    out = out.map((row, index) => ({ row, index, v: value(row) })).sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? a.index - b.index : a.v === null ? 1 : -1;
      const cmp = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : collator.compare(String(a.v), String(b.v));
      return cmp === 0 ? a.index - b.index : cmp * sign;
    }).map((x) => x.row);
  }
  return out;
}

// ─── Mémoire : par utilisateur et par navigateur, sans passer par la base ───

const storageKey = (userId: string | undefined, listId: string) => `qerp.grid.v1.${userId ?? "anonyme"}.${listId}`;

export function readGridPrefs(userId: string | undefined, listId: string): { order?: unknown; sort?: GridSort } {
  try {
    const raw = JSON.parse(window.localStorage.getItem(storageKey(userId, listId)) ?? "{}");
    const sort = raw?.sort && typeof raw.sort.key === "string" && (raw.sort.direction === "asc" || raw.sort.direction === "desc")
      ? { key: raw.sort.key as string, direction: raw.sort.direction as "asc" | "desc" } : null;
    return { order: raw?.order, sort };
  } catch { return {}; }
}

export function writeGridPrefs(userId: string | undefined, listId: string, prefs: { order: string[] | null; sort: GridSort }) {
  try {
    if (!prefs.order && !prefs.sort) window.localStorage.removeItem(storageKey(userId, listId));
    else window.localStorage.setItem(storageKey(userId, listId), JSON.stringify(prefs));
  } catch { /* stockage indisponible (navigation privée, quota) : l'ordre vaut pour la séance */ }
}
