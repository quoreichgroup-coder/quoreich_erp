/**
 * Lignes de facture (V21) : calcul d'aperçu des montants, identique à la base.
 *
 * La base fait foi (compute_ar_invoice_line) : HT = ROUND(quantité × prix × (1 − remise/100), 2),
 * TVA = ROUND(HT × taux/100, 2), arrondis à la ligne, en-tête = somme des lignes. Ce module
 * reproduit exactement ce calcul pour que l'aperçu affiché avant envoi soit celui que la base
 * enregistrera. Les calculs conservent les décimales et suivent l'arrondi numeric de PostgreSQL
 * (moitié loin de zéro). Les champs numériques historiques restent disponibles aux appelants.
 */
import type { ApiSchemas } from "@/api";

export type TaxCode = ApiSchemas["TaxCodeView"];

import { multiplyDecimalText, numberDecimalText, sumDecimalText } from "./decimal-text";
import { decimalPrice, isForeignPrice, type DocumentPriceLine, type PriceContext } from "./document-item-price";

export interface DraftLine extends DocumentPriceLine {
  discountPct: string;
  taxCodeId: string;
}

/** Arrondi des montants numériques déjà calculés, à mi-chemin loin de zéro. */
export function round2(x: number): number {
  if (!Number.isFinite(x)) return x;
  const amount = Math.abs(x);
  // Conserve la correction historique des demi-centimes sans tronquer les grands montants.
  const cents = Number((amount * 100).toPrecision(15));
  if (cents % 1 === 0.5) return Math.sign(x) * (Math.round(cents) / 100);
  return Math.sign(x) * Number(multiplyDecimalText(numberDecimalText(amount), "1", 2));
}

export function lineAmounts(line: DraftLine, taxCodes: TaxCode[], context?: PriceContext) {
  const quantity = decimalPrice(line.quantity);
  const unitPrice = decimalPrice(line.unitPrice);
  const discount = line.discountPct.trim() === "" ? "0" : decimalPrice(line.discountPct);
  // V21/V72 store invoice quantities on four decimals. V124–V126 do the same for FX unit prices.
  const invoice = context?.module === "ap" || context?.module === "ar";
  const qty = invoice ? multiplyDecimalText(quantity, "1", 4) : quantity;
  const price = isForeignPrice(context) ? multiplyDecimalText(unitPrice, "1", 4) : unitPrice;
  const discountValid = discount && (Number(discount.split(".")[0]) < 100 || discount === "100");
  const valid = Boolean(line.description.trim() && /[1-9]/.test(qty) && price && discountValid);
  if (!valid) return { net: 0, tax: 0, netText: "0.00", taxText: "0.00", valid: false };
  // V21/V43/V72 store discounts on two decimals before multiplying a line.
  const roundedDiscount = multiplyDecimalText(discount, "1", 2);
  const percentage = sumDecimalText(["100", `-${roundedDiscount}`], 2);
  const netText = multiplyDecimalText(qty, price, 2, percentage, "0.01");
  const rate = String(taxCodes.find((t) => t.id === line.taxCodeId)?.rate ?? 0);
  const taxText = multiplyDecimalText(netText, rate, 2, "0.01");
  return { net: Number(netText), tax: Number(taxText), netText, taxText, valid: true };
}

export function invoiceTotals(lines: DraftLine[], taxCodes: TaxCode[], context?: PriceContext) {
  const amounts = lines.map((l) => lineAmounts(l, taxCodes, context));
  const subtotalText = sumDecimalText(amounts.map((a) => a.netText), 2);
  const taxText = sumDecimalText(amounts.map((a) => a.taxText), 2);
  const totalText = sumDecimalText([subtotalText, taxText], 2);
  return { amounts, subtotalText, taxText, totalText, subtotal: Number(subtotalText), tax: Number(taxText),
    total: Number(totalText), allValid: amounts.length > 0 && amounts.every((a) => a.valid) };
}

export const emptyLine = (taxCodeId = ""): DraftLine => ({ description: "", quantity: "1", unitPrice: "", discountPct: "", taxCodeId });
