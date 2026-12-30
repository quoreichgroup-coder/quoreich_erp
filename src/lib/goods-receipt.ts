import { tr } from "@/i18n";

/**
 * Réception de marchandises : ce qui reste à recevoir sur chaque ligne d'une commande.
 *
 * Même règle que la base (on_gr_completed, V34) : seules les réceptions VALIDÉES comptent ;
 * une ligne ne reçoit pas plus que son restant ; une commande se réceptionne si elle est
 * approuvée, commandée ou partiellement reçue.
 */

export type PoLine = { id: string; description: string; quantity: number; unit_cost: number; item_id?: string | null; quantity_closed?: number;
  /** Unité d'achat de la ligne (V651) : `quantity` reste en unité de base. */
  entry_unit_id?: string | null; entry_unit_code?: string | null; base_unit_code?: string | null; entry_quantity?: number | null };
export type ReceiptLine = { po_line_id: string | null; quantity_received: number };
export type Receipt = { po_id: string; status: string; lines?: ReceiptLine[] | null };

export const RECEIVABLE_PO_STATUSES = ["approved", "ordered", "partially_received"] as const;

export function isReceivable(status: string): boolean {
  return (RECEIVABLE_PO_STATUSES as readonly string[]).includes(status);
}

export type LineToReceive = PoLine & { received: number; remaining: number };

/** Unités de base dans une unité d'achat, telles que figées sur la commande ; 1 sans unité d'achat. */
export function receiptFactor(l: PoLine): number {
  return l.entry_unit_id && Number(l.entry_quantity) > 0 && Number(l.quantity) > 0 ? Number(l.quantity) / Number(l.entry_quantity) : 1;
}

/** Le restant se reçoit-il en unités d'achat entières ? Un carton entamé se reçoit à l'unité. */
export function wholeUnits(l: LineToReceive): boolean {
  const n = l.remaining / receiptFactor(l);
  return Math.abs(n - Math.round(n)) < 1e-6;
}

/**
 * Lignes de la commande avec le déjà-reçu (réceptions validées) et le restant. Un retour
 * fournisseur avec remplacement attendu (V52) redevient à recevoir ; un retour sans remplacement non.
 * La quantité soldée (V618) n'est plus attendue.
 */
export function linesToReceive(
  poId: string, poLines: PoLine[], receipts: Receipt[],
  returns: { po_line_id: string; quantity: number; replacement_expected: boolean }[] = [],
): LineToReceive[] {
  const received = new Map<string, number>();
  for (const r of receipts) {
    if (r.po_id !== poId || r.status !== "completed") continue;
    for (const l of r.lines ?? []) {
      if (!l.po_line_id) continue;
      received.set(l.po_line_id, (received.get(l.po_line_id) ?? 0) + Number(l.quantity_received || 0));
    }
  }
  for (const r of returns) {
    if (!r.replacement_expected || !received.has(r.po_line_id)) continue;
    received.set(r.po_line_id, (received.get(r.po_line_id) ?? 0) - Number(r.quantity || 0));
  }
  return poLines.map((l) => {
    const done = received.get(l.id) ?? 0;
    return { ...l, received: done, remaining: Math.max(Number(l.quantity) - Number(l.quantity_closed ?? 0) - done, 0) };
  });
}

export type ReceiptEntry = { po_line_id: string; item_id?: string | null; quantity: number; remaining: number; entry_unit_id?: string | null; entry_quantity?: number };

/** Message d'erreur en français, ou null si la saisie est recevable. */
export function validateReceipt(entries: ReceiptEntry[]): string | null {
  for (const e of entries) {
    if (!Number.isFinite(e.quantity) || e.quantity < 0) return tr("procurement:receipt.quantities_received_positive");
    if (e.quantity > e.remaining) return tr("procurement:receipt.over_receipt_received_remaining", { quantity: e.quantity, remaining: e.remaining });
  }
  if (!entries.some((e) => e.quantity > 0)) return tr("procurement:receipt.enter_least_one_quantity_received");
  return null;
}
