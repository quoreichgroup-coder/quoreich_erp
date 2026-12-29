import { lazyValue } from "@/i18n/lazy-value";
import { tr } from "@/i18n";
/**
 * Réapprovisionnement (V54) : mêmes règles que replenishment_quantity côté base, pour l'aperçu à
 * l'écran et les contrôles de saisie. Point de commande → quantité fixe ; min / max → remonter au
 * maximum ; puis minimum de commande, puis arrondi au multiple du fournisseur.
 */

export type RuleMethod = "reorder_point" | "min_max";

export const METHOD_LABELS: Record<RuleMethod, string> = lazyValue(() => ({
  reorder_point: tr("inventory:replenishment.reorder_point_fixed_quantity"),
  min_max: tr("inventory:replenishment.min_max_top_up_to_the"),
}));

export function replenishmentQuantity(r: {
  method: RuleMethod; projected: number; reorderPoint: number; orderQty: number; maxQty: number;
  minOrder?: number; multiple?: number;
}): number {
  if (r.projected > r.reorderPoint) return 0;
  const brut = Math.max(r.method === "min_max" ? r.maxQty - r.projected : r.orderQty, r.minOrder ?? 0);
  return r.multiple && r.multiple > 0 ? Math.ceil(brut / r.multiple) * r.multiple : brut;
}

/** Contrôle d'une règle : message en français, ou null. */
export function validateRule(r: { itemId: string; method: RuleMethod; reorderPoint: number; safetyStock: number; orderQty: number; maxQty: number }): string | null {
  if (!r.itemId) return tr("inventory:replenishment.choose_the_item");
  if ([r.reorderPoint, r.safetyStock, r.orderQty, r.maxQty].some((n) => !Number.isFinite(n) || n < 0)) return tr("inventory:replenishment.quantities_must_be_positive");
  if (r.safetyStock > r.reorderPoint) return tr("inventory:replenishment.safety_stock_cannot_exceed_the_reorder");
  if (r.method === "reorder_point" && !(r.orderQty > 0)) return tr("inventory:replenishment.enter_the_quantity_to_order");
  if (r.method === "min_max" && !(r.maxQty > r.reorderPoint)) return tr("inventory:replenishment.the_maximum_must_exceed_the_reorder");
  return null;
}
