import { formatDate } from "@/lib/locale-format";
import { tr } from "@/i18n";

/** V504 : disponibilité d'une pièce, du plus prêt au moins prêt ; « done » = plus rien à sortir. Calculée par la base. */
export type PartStatus = "done" | "stock" | "delivery" | "at_risk" | "requested" | "missing";

export interface PartPurchase { kind: "pr" | "po"; id: string; number: string; status: string; quantity: number; supplier_name?: string | null; expected_on?: string | null }
export interface PartAvailability {
  material_id: string; item_code: string; item_name?: string; available?: number; shortage: number; requested: number; residual: number;
  status?: PartStatus; need_on?: string | null; expected_on?: string | null; overdue?: boolean;
  purchases?: PartPurchase[]; elsewhere?: { warehouse_name: string; on_hand: number }[];
}
/** Pour l'ordre : le pire statut de ses pièces, et la dernière livraison quand toutes celles attendues sont datées. */
export interface OrderParts { status: Exclude<PartStatus, "done">; short: number; expected_on: string | null }

export const partStatusLabel = (status: PartStatus) => tr(`maintenance:supply.status.${status}`);

export const orderPartsText = (parts: OrderParts | null | undefined) =>
  parts ? partStatusLabel(parts.status) + (parts.expected_on ? ` · ${formatDate(parts.expected_on)}` : "") : "";

/** Jour où toutes les pièces manquantes seront là ; null si l'une n'est pas datée, ou si la date est déjà passée. */
export function partsReadyOn(availability: PartAvailability[], today: string): string | null {
  const short = availability.filter((a) => Number(a.shortage) > 0);
  if (short.length === 0 || short.some((a) => !a.expected_on || a.overdue)) return null;
  const last = short.map((a) => a.expected_on!).sort().at(-1)!;
  return last >= today ? last : null;
}
