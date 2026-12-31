import { multiplyDecimalText, numberDecimalText } from "./decimal-text";

export type DocumentModule = "sales" | "procurement" | "ar" | "ap";
export type PriceContext = { module: DocumentModule; date: string; currency: string; supplierId?: string; currencyError?: boolean; baseCurrency?: string };
export type DocumentItem = { id: string; code: string; name: string; unit?: string; unit_precision?: number | null; item_type?: string; units?: PurchaseUnit[] | null };
/** Unité d'achat d'un article (V651) : 1 unité = numerator / denominator unités de base. */
export type PurchaseUnit = { id: string; code: string; numerator: number | string; denominator: number | string; precision?: number | null; purchase_default?: boolean };
export type PriceSnapshot = {
  item_id?: string | null;
  price_unit?: string | null;
  price_currency?: string | null;
  price_source?: string | null;
  supplier_item_id?: string | null;
  price_amount?: string | null;
  /** Unité d'achat choisie (V651) : quantité et prix de la ligne sont alors ceux de cette unité. Vide = unité de base. */
  entry_unit_id?: string | null;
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
  const { item_id, price_unit, price_currency, price_source, supplier_item_id, price_amount, entry_unit_id } = line;
  return { item_id, price_unit, price_currency, price_source, supplier_item_id, price_amount, ...(entry_unit_id ? { entry_unit_id } : {}) };
}

/** Prix venus d'un tarif ou d'un contrat : redemandés quand l'article, l'unité ou la quantité change. */
export const LISTED_PRICES = ["contract", "supplier_item", "sales_default"];

export function restorePriceSnapshot(line: PriceSnapshot, ctx: PriceContext, quantity: string) {
  const snapshot = priceSnapshot(line);
  if (!line.item_id || !LISTED_PRICES.includes(line.price_source ?? "")) return snapshot;
  const original = { ...ctx, currency: line.price_currency || ctx.currency };
  return { ...snapshot, acceptedPriceKey: priceContextKey(original, line.item_id, quantity, line.entry_unit_id) };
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

export function priceContextKey(ctx: PriceContext, id: string, quantity: string, unit?: string | null) {
  return JSON.stringify([ctx.module, id, ctx.supplierId || null, ctx.date, ctx.currency, decimalPrice(quantity) || quantity, ...(unit ? [unit] : [])]);
}

export function priceNeedsConfirmation(line: DocumentPriceLine, ctx: PriceContext) {
  return Boolean((line.price_currency && line.price_currency !== ctx.currency)
    || (line.acceptedPriceKey && line.acceptedPriceKey !== priceContextKey(ctx, line.item_id ?? "", line.quantity, line.entry_unit_id)));
}

export function documentPricesReady(lines: DocumentPriceLine[], ctx: PriceContext) {
  return lines.every(line => (!line.item_id || Boolean(ctx.currency)) && !priceNeedsConfirmation(line, ctx));
}

export type PriceSuggestion = { matched: boolean; amount: string | null; currency: string | null; unit: string | null;
  source: string | null; supplier_item_id: string | null; reason: string | null; contract_number?: string | null };

type EntryLine = PriceSnapshot & { entry_quantity?: number | string | null; entry_unit_price?: number | string | null; entry_unit_code?: string | null; base_unit_code?: string | null };
const plain = (value: number | string) => typeof value === "number" ? numberDecimalText(value) : decimalPrice(value) || value;

/** Ligne enregistrée, relue dans son unité d'achat : la base garde aussi la quantité et le prix en unité de base. */
export function inEntryUnit<T extends object>(row: T): T {
  const line = row as EntryLine;
  if (!line.entry_unit_id || line.entry_quantity == null) return row;
  const price = line.entry_unit_price == null ? null : plain(line.entry_unit_price);
  return { ...row, quantity: line.entry_quantity, quantity_text: plain(line.entry_quantity), price_amount: line.price_amount == null ? line.price_amount : price,
    base_price_text: price, currency_price_text: price, price_unit: line.entry_unit_code };
}

/** « 5 CT (60 U) », ou la quantité seule en unité de base. `quantity` : quantité de base à montrer, celle de la ligne par défaut. */
export function measureLabel(row: object, fmt: (n: number) => string, quantity?: number): string {
  const line = row as EntryLine & { quantity?: number | string; quantity_received?: number | string };
  const total = Number(line.quantity ?? line.quantity_received);
  const base = quantity ?? total;
  if (!line.entry_unit_id || !Number(line.entry_quantity) || !total) return fmt(base);
  const entry = Math.round(base * Number(line.entry_quantity) / total * 10000) / 10000;
  return `${fmt(entry)} ${line.entry_unit_code} (${fmt(base)} ${line.base_unit_code})`;
}

/** Reste à facturer dans l'unité de la commande ; un reste qui ne tombe pas juste (carton entamé) reste en unité de base. */
export function orderLineToInvoice<T extends PriceSnapshot & { ordered: number; remaining: number; unit_cost: number; fx_unit_cost?: string | number | null; currency?: string | null;
  base_unit_cost_text?: string; entry_quantity?: number | string | null; entry_unit_price?: string | null; entry_unit_code?: string | null }>(line: T): T {
  if (!line.entry_unit_id || !Number(line.entry_quantity) || !line.ordered || line.entry_unit_price == null) return line;
  const factor = line.ordered / Number(line.entry_quantity);
  const remaining = Math.round(line.remaining / factor * 10000) / 10000;
  if (Math.abs(remaining * factor - line.remaining) > 1e-6) return { ...line, entry_unit_id: null };
  return { ...line, remaining, price_amount: line.entry_unit_price, price_unit: line.entry_unit_code,
    fx_unit_cost: line.currency ? line.entry_unit_price : line.fx_unit_cost,
    base_unit_cost_text: line.currency ? multiplyDecimalText(numberDecimalText(line.unit_cost * factor), "1", 4) : line.entry_unit_price };
}

/** Quantité et prix ramenés à l'unité de base, pour une estimation affichée ; la base refait la conversion à l'enregistrement. */
export function toBaseLine(line: { item_id?: string | null; entry_unit_id?: string | null; quantity: string; unitPrice: string }, items?: DocumentItem[]) {
  const unit = line.entry_unit_id ? items?.find((i) => i.id === line.item_id)?.units?.find((u) => u.id === line.entry_unit_id) : undefined;
  const factor = unit ? Number(unit.numerator) / Number(unit.denominator || 1) : 1;
  return { quantity: Number(decimalPrice(line.quantity) || 0) * factor, unit_cost: Number(decimalPrice(line.unitPrice) || 0) / factor };
}
