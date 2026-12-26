import { parsePositive, type MaintenanceMaterial } from "@/lib/maintenance";
import { tr } from "@/i18n";
import { formatDate } from "@/lib/locale-format";

/**
 * V483 : mouvements de pièces d'un ordre. Deux gestes distincts : annuler une sortie saisie par erreur (tout revient à
 * l'identique) et retourner des pièces non utilisées (chacune reprend son lot ou son numéro de série).
 */
export interface PartMove {
  id: string; kind: "issue" | "return"; material_id: string; item_code: string; item_name: string; quantity: number;
  movement_date: string; created_at: string; reason: string | null; reversal_of: string | null; by: string | null;
  cancelled: boolean; cancellable: boolean; bins: string[]; batches: string[]; serials: string[];
}
/** Ligne d'une sortie, telle qu'on la coche pour l'annuler. */
export type IssueLine = Pick<PartMove, "id" | "item_code" | "item_name" | "quantity" | "cancelled" | "cancellable"> & { unit?: string | null };
/** Sortie enregistrée en une fois sur un ordre (V502). */
export interface RecentPick {
  id: string; order_id: string; order_number: string; order_title: string; order_version: number; created_at: string; movement_date: string;
  by: string | null; warehouses: string; lines: IssueLine[];
}
export interface RecentIssues { truncated: boolean; picks: RecentPick[] }

export function pickState(lines: IssueLine[]): "active" | "partly" | "cancelled" {
  const n = lines.filter((l) => l.cancelled).length;
  return n === 0 ? "active" : n === lines.length ? "cancelled" : "partly";
}

export interface Returnable {
  material_id: string; tracking_mode: "none" | "batch" | "serial";
  batches: { id: string; number: string; expiry_date: string | null; quantity: number }[];
  serials: string[]; bins: { id: string; code: string }[];
}
export interface PartMoves { moves: PartMove[]; returnable: Returnable[] }

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:part_moves.${key}`, values);

export const moveLabel = (m: PartMove) => t(m.reversal_of ? "kind_cancel" : m.kind === "issue" ? "kind_issue" : "kind_return");

/** D'où vient la pièce, ou bien où elle est rangée : « A-01 · Lot LOT-2 · N° SN-4 ». */
export function placeText(m: Pick<PartMove, "bins" | "batches" | "serials">): string {
  return [m.bins.join(", "), m.batches.length > 0 && t("batches", { list: m.batches.join(", ") }),
    m.serials.length > 0 && t("serials", { list: m.serials.join(", ") })].filter(Boolean).join(" · ") || "—";
}

/** Une ligne de saisie par lot quand l'article est suivi par lot : l'étiquette de la pièce dit quoi remplir, sans choix à faire. */
export interface ReturnRow { key: string; material: MaintenanceMaterial; batchId: string | null; note: string | null; max: number; serials: string[]; bins: Returnable["bins"] }
export function returnRows(materials: MaintenanceMaterial[], returnable: Returnable[]): ReturnRow[] {
  return returnable.flatMap((r): ReturnRow[] => {
    const material = materials.find((m) => m.id === r.material_id);
    if (!material) return [];
    const max = Number(material.issued_quantity) - Number(material.returned_quantity);
    const row = { material, serials: r.tracking_mode === "serial" ? r.serials : [], bins: r.bins };
    if (r.tracking_mode === "batch" && r.batches.length > 0) return r.batches.map((b) => ({ ...row, key: `${material.id}|${b.id}`, batchId: b.id,
      note: b.expiry_date ? t("batch_expiry", { number: b.number, date: formatDate(b.expiry_date) }) : t("batches", { list: b.number }), max: Math.min(max, Number(b.quantity)) }));
    return [{ ...row, key: material.id, batchId: null, note: null, max }];
  });
}

export interface ReturnEntry { quantity?: string; serials?: string[]; bin?: string }
/** Lignes envoyées à la base ; null tant qu'une saisie est vide, illisible ou au-delà de ce qui est dehors. */
export function returnLines(rows: ReturnRow[], entries: Record<string, ReturnEntry>): Record<string, unknown>[] | null {
  const lines: Record<string, unknown>[] = [];
  for (const r of rows) {
    const e = entries[r.key] ?? {};
    const bin = e.bin ? { bin_id: e.bin } : {};
    if (r.serials.length > 0) {
      if (e.serials?.length) lines.push({ material_id: r.material.id, quantity: e.serials.length, serial_numbers: e.serials, ...bin });
      continue;
    }
    if (!e.quantity?.trim()) continue;
    const quantity = parsePositive(e.quantity);
    if (quantity === null || quantity > r.max) return null;
    lines.push({ material_id: r.material.id, quantity, ...(r.batchId ? { batch_id: r.batchId } : {}), ...bin });
  }
  return lines.length > 0 ? lines : null;
}
