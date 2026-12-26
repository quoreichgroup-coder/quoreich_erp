// Dispositions nommées d'une liste (V481) : colonnes affichées, ordre, largeurs, tri et filtres de colonne.
// Logique pure ; la base garde les dispositions, le navigateur garde les retouches en cours.
import { filterActive, GRID_WIDTH, type GridFilters, type GridSortLevel } from "@/lib/maintenance-grid";

export interface LayoutDefinition {
  order: string[] | null; hidden: string[]; widths: Record<string, number>; sorts: GridSortLevel[]; filters: GridFilters;
}
export interface GridLayout { id: string; name: string; public: boolean; is_default: boolean; version: number; definition: unknown }
export interface GridLayouts { can_publish: boolean; chosen: boolean; opening_id: string | null; layouts: GridLayout[] }

/** Disposition système : toujours disponible, jamais enregistrée ni supprimée. */
export const SYSTEM_LAYOUT: LayoutDefinition = { order: null, hidden: [], widths: {}, sorts: [], filters: {} };

const record = (raw: unknown): Record<string, unknown> => (raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {});
const texts = (raw: unknown) => (Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
export const clampWidth = (n: number) => Math.round(Math.min(GRID_WIDTH.max, Math.max(GRID_WIDTH.min, n)));

/** Disposition relue telle qu'elle est utilisable : ce qui n'a pas la forme attendue est ignoré, jamais bloquant. */
export function readDefinition(raw: unknown): LayoutDefinition {
  const d = record(raw);
  const order = texts(d.order);
  return {
    order: order.length ? order : null,
    hidden: texts(d.hidden),
    widths: Object.fromEntries(Object.entries(record(d.widths)).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]))
      .map(([k, n]) => [k, clampWidth(n)])),
    sorts: (Array.isArray(d.sorts) ? d.sorts : []).map(record).flatMap((s) => (typeof s.key === "string" && (s.direction === "asc" || s.direction === "desc")
      ? [{ key: s.key, direction: s.direction }] : [])),
    filters: Object.fromEntries(Object.entries(record(d.filters)).filter(([, f]) => {
      const x = record(f);
      return [x.text, x.text2].every((t) => t === undefined || typeof t === "string") && (x.values === undefined || Array.isArray(x.values))
        && filterActive(x as GridFilters[string]);
    })) as GridFilters,
  };
}

const canonical = (d: LayoutDefinition) => JSON.stringify([d.order, [...d.hidden].sort(), Object.entries(d.widths).sort(([a], [b]) => a.localeCompare(b)),
  d.sorts, Object.entries(d.filters).filter(([, f]) => filterActive(f)).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, f]) => [k, f.text ?? "", f.op ?? "contains", f.text2 ?? "", f.op2 ?? "contains", f.join ?? "and", [...(f.values ?? [])].sort()])]);
export const sameDefinition = (a: LayoutDefinition, b: LayoutDefinition) => canonical(a) === canonical(b);

/** Repère de la disposition affichée ; une disposition modifiée par quelqu'un d'autre change de repère, donc se réapplique. */
export const layoutKey = (layout: Pick<GridLayout, "id" | "version"> | null | undefined) => (layout ? `${layout.id}@${layout.version}` : "");

/**
 * À l'ouverture d'une liste. « keep » : les retouches du navigateur restent ; « filters » : la même disposition, dont
 * seuls les filtres sont à remettre (ils ne sont pas gardés par le navigateur) ; « apply » : la disposition entière.
 */
export function openingStep(local: string | undefined, tweaked: boolean, opening: string): "keep" | "filters" | "apply" {
  if (local === opening) return opening === "" ? "keep" : "filters";
  // Colonnes déjà arrangées avant les dispositions : on ne les remplace pas d'office par celle de la société.
  if (local === undefined && (tweaked || opening === "")) return "keep";
  return "apply";
}
