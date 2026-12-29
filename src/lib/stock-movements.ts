/**
 * Mouvements de stock : libellés (fr / en) et classement par onglet de « Transactions » (Stocks).
 * Les mouvements naissent des pièces (réception, livraison, retours, transfert, ajustement,
 * inventaire) ; l'écran ne fait que les lire et lancer les fonctions habilitées (V53).
 */

import { tr } from "@/i18n";

/** Libellé traduit (espace « inventory ») ; le texte français sert de valeur de repli. */
const label = (key: string, french: string, options: Record<string, unknown> = {}) =>
  tr(`inventory:movements.${key}`, { defaultValue: french, ...options });

export const MOVEMENT_LABELS: Record<string, string> = {
  receipt: "Réception fournisseur",
  delivery: "Livraison client",
  customer_return: "Retour client",
  supplier_return: "Retour fournisseur",
  transfer_in: "Transfert (entrée)",
  transfer_out: "Transfert (sortie)",
  adjustment: "Ajustement",
  opening: "Stock de départ",
  issue: "Sortie",
  sale: "Vente",
};

/**
 * Motif affiché d'un mouvement. La base écrit « Écart de campagne d'inventaire <référence> » ; sans numérotation
 * des campagnes, cette référence est l'identifiant technique : il ne se montre pas.
 */
export function movementReason(reason: string | null | undefined, referenceType?: string | null): string {
  const texte = reason ?? "";
  if (referenceType !== INVENTORY_CAMPAIGN_REFERENCE) return texte;
  const reference = /^Écart de campagne d[’']inventaire (.+)$/.exec(texte)?.[1];
  if (!reference) return texte;
  return IDENTIFIANT.test(reference) ? label("campaign_variance", "Écart de campagne d'inventaire")
    : label("campaign_variance_ref", `Écart de campagne d'inventaire ${reference}`, { reference });
}
const IDENTIFIANT = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type MovementTab = "movements" | "transfers" | "adjustments";
export const INVENTORY_CAMPAIGN_REFERENCE = "inventory_count_campaign";

export function movementLabel(type: string, referenceType?: string | null): string {
  if (type === "adjustment" && (referenceType === "inventory_count" || referenceType === INVENTORY_CAMPAIGN_REFERENCE)) {
    return label("count_variance", "Écart d'inventaire");
  }
  return MOVEMENT_LABELS[type] ? label(`type_${type}`, MOVEMENT_LABELS[type]) : type;
}

export function isTransfer(type: string): boolean {
  return type.startsWith("transfer");
}

/** Mouvements d'un onglet : tout, transferts, ou ajustements (y compris écarts d'inventaire). */
export function movementsOfTab<T extends { movement_type: string }>(rows: T[], tab: MovementTab): T[] {
  if (tab === "transfers") return rows.filter((r) => isTransfer(r.movement_type));
  if (tab === "adjustments") return rows.filter((r) => r.movement_type === "adjustment");
  return rows;
}

/** Motifs utilisables pour cette quantité : actifs, dans le bon sens (tous tant que la quantité est vide). */
export function reasonsFor<T extends { is_active: boolean; direction: "in" | "out" | "both" }>(reasons: T[], quantity: number): T[] {
  return reasons.filter((r) => r.is_active && (r.direction === "both" || !quantity || (quantity > 0 ? r.direction === "in" : r.direction === "out")));
}

/** Contrôle de saisie d'un ajustement : message traduit, ou null. */
export function validateAdjustment(a: { itemId: string; quantity: number; reason: string; reasonId?: string }, onHand: number, reasonRequired = true, negativeAllowed = false, fromList = false): string | null {
  if (!a.itemId) return label("err_item", "Choisissez l'article.");
  if (!Number.isFinite(a.quantity) || a.quantity === 0) return label("err_qty", "Saisissez une quantité (positive pour un excédent, négative pour un manquant).");
  if (fromList && !a.reasonId) return label("err_reason_list", "Choisissez le motif dans la liste.");
  if (reasonRequired && !a.reasonId && !a.reason.trim()) return label("err_reason", "Le motif de l'ajustement est obligatoire.");
  if (!negativeAllowed && a.quantity < 0 && -a.quantity > onHand) return label("err_short", "Manquant supérieur au stock ({{onHand}}).", { onHand });
  return null;
}
