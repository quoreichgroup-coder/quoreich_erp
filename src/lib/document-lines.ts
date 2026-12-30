/**
 * Lignes d'une pièce d'achat (demande, commande) : la zone « lignes » du modèle en-tête / lignes /
 * pied. Le pied est TOUJOURS calculé à partir des lignes, jamais saisi (docs/audit-lot3.md,
 * principe transversal) ; la base recalcule de même (colonnes calculées, recompute_po_total).
 */

import { tr } from "@/i18n";
import { multiplyDecimalText, sumDecimalText } from "./decimal-text";
import { decimalPrice, decimalWireValue, priceSnapshot, type DocumentPriceLine } from "./document-item-price";

export type DraftDocLine = DocumentPriceLine & {
  requisition_line_id?: string | null;
  /** Ligne sans article reprise d'un contrat fournisseur (V654) ; pour un article, la base retrouve le contrat seule. */
  contract_line_id?: string | null;
};

export const emptyDocLine = (): DraftDocLine => ({ description: "", quantity: "1", unitPrice: "" });

export function lineAmount(l: DraftDocLine): number {
  return Number(lineAmountText(l));
}

function lineProduct(l: DraftDocLine, foreign: boolean) {
  const unitPrice = decimalPrice(l.unitPrice);
  // A foreign PO stores its transaction-currency unit cost on four decimals (V126).
  const price = foreign ? multiplyDecimalText(unitPrice, "1", 4) : unitPrice;
  return multiplyDecimalText(decimalPrice(l.quantity), price, foreign ? 2 : undefined);
}

export function lineAmountText(l: DraftDocLine, foreign = false) {
  return multiplyDecimalText(lineProduct(l, foreign), "1", 2);
}

export type DocFooter = { lineCount: number; totalQuantity: number; total: number };

export function documentFooter(lines: DraftDocLine[], foreign = false): DocFooter & { totalQuantityText: string; totalText: string } {
  const used = lines.filter((l) => l.description.trim() !== "");
  const totalQuantityText = sumDecimalText(used.map((l) => decimalPrice(l.quantity) || "0"), 2);
  // Base PR/PO totals sum generated, unrounded products. Foreign PO totals sum rounded FX lines.
  const totalText = sumDecimalText(used.map((l) => lineProduct(l, foreign) || "0"), 2);
  return {
    lineCount: used.length,
    totalQuantity: Number(totalQuantityText),
    total: Number(totalText),
    totalQuantityText,
    totalText,
  };
}

/** Message d'erreur en français, ou null. Une ligne entièrement vide est ignorée. */
export function validateDocLines(lines: DraftDocLine[]): string | null {
  const used = lines.filter((l) => l.description.trim() !== "" || l.unitPrice.trim() !== "");
  if (used.length === 0) return tr("procurement:lines.add_least_one_line");
  for (const [i, l] of used.entries()) {
    if (l.description.trim() === "") return tr("procurement:lines.line_description_missing", { line: i + 1 });
    if (!/[1-9]/.test(decimalPrice(l.quantity))) return tr("procurement:lines.line_positive_quantity_required", { line: i + 1 });
    if (!decimalPrice(l.unitPrice)) return tr("procurement:lines.line_unit_price_required", { line: i + 1 });
  }
  return null;
}

/** Lignes prêtes à enregistrer, avec les décimales nécessaires conservées en texte. */
export function toLines(lines: DraftDocLine[]) {
  return lines
    .filter((l) => l.description.trim() !== "")
    .map((l) => ({ description: l.description.trim(), quantity: decimalWireValue(l.quantity), unitPrice: decimalPrice(l.unitPrice),
      ...priceSnapshot(l), requisition_line_id: l.requisition_line_id, ...(l.contract_line_id && !l.item_id ? { contract_line_id: l.contract_line_id } : {}) }));
}
