import { numberDecimalText } from "./decimal-text";

export type DocumentModule = "sales" | "procurement" | "ar" | "ap";
export type PriceContext = { module: DocumentModule; date: string; currency: string; supplierId?: string; currencyError?: boolean; baseCurrency?: string };
export type DocumentItem = { id: string; code: string; name: string; unit?: string; unit_precision?: number | null; item_type?: string };
export type PriceSnapshot = {
  item_id?: string | null;
  price_unit?: string | null;
  price_currency?: string | null;
  price_source?: string | null;
  supplier_item_id?: string | null;
  price_amount?: string | null;
};
export type DocumentPriceLine = PriceSnapshot & {
  description: string; quantity: string; unitPrice: string;
  poLineId?: string | null;
  requisition_line_id?: string | null;
  pendingPriceKey?: string;
  acceptedPriceKey?: string;
};

export function decimalPrice(input: string) {
  const value = input.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return "";
  const [whole, fraction = ""] = value.replace(/^\+/, "").split(".");
  const integral = whole.replace(/^0+(?=\d)/, "") || "0";
  const decimals = fraction.replace(/0+$/, "");
  return decimals ? integral + "." + decimals : integral;
}

/** Keep ordinary JSON numbers while preserving decimals that would change on serialization. */
export function decimalWireValue(input: string): number | string {
  const value = decimalPrice(input);
  const number = Number(value);
  return value === numberDecimalText(number) ? number : value;
}

/** Quantité enregistrée, sans les zéros de l'échelle SQL : `numeric` rend « 7.0000 », la saisie attend « 7 ». */
export function storedDocumentQuantity(line: { quantity_text?: string | null; quantity?: number | string | null }): string {
  const raw = line.quantity_text ?? (typeof line.quantity === "number" ? numberDecimalText(line.quantity) : line.quantity ?? "");
  return decimalPrice(raw) || raw;
}

export function isForeignPrice(context?: PriceContext) {
  return Boolean(context?.currency && context.baseCurrency && context.currency !== context.baseCurrency);
}

export function priceSnapshot(line: PriceSnapshot): PriceSnapshot {
  const { item_id, price_unit, price_currency, price_source, supplier_item_id, price_amount } = line;
  return { item_id, price_unit, price_currency, price_source, supplier_item_id, price_amount };
}

export function restorePriceSnapshot(line: PriceSnapshot, ctx: PriceContext, quantity: string) {
  const snapshot = priceSnapshot(line);
  if (!line.item_id || !["supplier_item", "sales_default"].includes(line.price_source ?? "")) return snapshot;
  const original = { ...ctx, currency: line.price_currency || ctx.currency };
  return { ...snapshot, acceptedPriceKey: priceContextKey(original, line.item_id, quantity) };
}

export function manualPrice(value: string, currency?: string) {
  return { unitPrice: value, price_amount: decimalPrice(value) || null, price_currency: currency || null, acceptedPriceKey: undefined, price_source: "manual", supplier_item_id: null, pendingPriceKey: undefined };
}

export function invoicePriceFromOrder(line: PriceSnapshot & { currency?: string | null; base_unit_cost_text?: string; unit_cost: number; fx_unit_cost?: string | number | null; remaining?: number }, ctx: PriceContext) {
  const sourceCurrency = line.currency || ctx.baseCurrency;
  if (ctx.currency && sourceCurrency === ctx.currency) {
    return { ...restorePriceSnapshot(line, ctx, String(line.remaining ?? 1)), unitPrice: String(line.price_amount ?? line.fx_unit_cost ?? line.base_unit_cost_text ?? line.unit_cost) };
  }
  // A PO also records its converted base cost. A third currency has no accepted amount.
  const amount = ctx.currency && ctx.currency === ctx.baseCurrency ? String(line.base_unit_cost_text ?? line.unit_cost) : "";
  return { ...priceSnapshot(line), ...manualPrice(amount, ctx.currency) };
}

export function priceContextKey(ctx: PriceContext, id: string, quantity: string) {
  return JSON.stringify([ctx.module, id, ctx.supplierId || null, ctx.date, ctx.currency, decimalPrice(quantity) || quantity]);
}

export function priceNeedsConfirmation(line: DocumentPriceLine, ctx: PriceContext) {
  return Boolean((line.price_currency && line.price_currency !== ctx.currency)
    || (line.acceptedPriceKey && line.acceptedPriceKey !== priceContextKey(ctx, line.item_id ?? "", line.quantity)));
}

export function documentPricesReady(lines: DocumentPriceLine[], ctx: PriceContext) {
  return lines.every(line => (!line.item_id || Boolean(ctx.currency)) && !priceNeedsConfirmation(line, ctx));
}

export type PriceSuggestion = { matched: boolean; amount: string | null; currency: string | null; unit: string | null;
  source: string | null; supplier_item_id: string | null; reason: string | null };
