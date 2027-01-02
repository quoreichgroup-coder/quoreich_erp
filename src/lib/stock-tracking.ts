/**
 * Lot ou numéros de série choisis pour une sortie (V811 ; ajustement négatif, rebut). Le choix est facultatif :
 * sans lui, la base prend les lots à péremption la plus proche (FEFO) et les numéros les plus anciens.
 */
export interface TrackingChoice { batchId: string; serials: string[] }
export const NO_TRACKING: TrackingChoice = { batchId: "", serials: [] };

/** Message à afficher (clé `inventory:tracking`) quand le choix ne couvre pas la quantité sortie ; null = choix valable. */
export function trackingIssue(choice: TrackingChoice, quantity: number, batches: { batch_id: string; quantity: string | number }[]): { key: "err_batch" | "err_serials"; values: Record<string, number> } | null {
  if (!(quantity > 0)) return null;
  if (choice.batchId) {
    const available = Number(batches.find((b) => b.batch_id === choice.batchId)?.quantity ?? 0);
    return quantity > available ? { key: "err_batch", values: { available } } : null;
  }
  if (choice.serials.length && choice.serials.length !== quantity) return { key: "err_serials", values: { chosen: choice.serials.length, quantity } };
  return null;
}
