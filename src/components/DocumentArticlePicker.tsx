import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useDocumentItems, useDocumentPrice } from "@/hooks/use-document-item-price";
import { decimalPrice, LISTED_PRICES, manualPrice, priceContextKey, priceNeedsConfirmation, type DocumentItem, type DocumentPriceLine, type PriceContext, type PriceSuggestion, type PurchaseUnit } from "@/lib/document-item-price";
import { factorLabel, toBaseQuantity, unitFactor } from "@/lib/item-units";
import { formatNumber } from "@/lib/locale-format";

type Props = { line: DocumentPriceLine; index: number; context: PriceContext; patch: (change: Partial<DocumentPriceLine>) => void };

function accepted(suggestion: PriceSuggestion, key: string) {
  return { unitPrice: suggestion.amount!, price_amount: suggestion.amount, price_currency: suggestion.currency, price_unit: suggestion.unit,
    acceptedPriceKey: key, price_source: suggestion.source, supplier_item_id: suggestion.supplier_item_id, pendingPriceKey: undefined };
}

export function DocumentArticlePicker({ line, index, context, patch }: Props) {
  const { t } = useTranslation("documents");
  const { tenant, query: items } = useDocumentItems(context.module);
  const item = items.data?.find(row => row.id === line.item_id);
  const precision = item?.unit_precision;
  const unit = item?.units?.find(row => row.id === line.entry_unit_id);
  const shownPrecision = line.entry_unit_id ? unit?.precision : precision;
  const equivalent = unit && decimalPrice(line.quantity) ? toBaseQuantity(Number(decimalPrice(line.quantity)), unitFactor(unit), precision ?? 2) : undefined;
  const lineKey = (id: string, entryUnit = line.entry_unit_id) => priceContextKey(context,id,line.quantity,entryUnit);
  const keyFor = (id: string, entryUnit = line.entry_unit_id) => JSON.stringify([tenant, lineKey(id, entryUnit)]);
  const key = keyFor(line.item_id ?? "");
  const [requested, setRequested] = useState<{ key: string; id: string }>();
  const request = (key: string) => setRequested({ key, id: crypto.randomUUID() });
  const current = requested?.key === key;
  const price = useDocumentPrice(tenant, line.item_id, context, line.quantity, current ? requested.id : undefined, line.entry_unit_id);
  const result = current ? price.data : undefined;
  useEffect(() => {
    if (!line.pendingPriceKey) return;
    if (line.pendingPriceKey !== key || line.unitPrice !== "") patch({ pendingPriceKey: undefined });
    else if (result?.matched && result.amount !== null) patch(accepted(result,lineKey(line.item_id ?? "")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.pendingPriceKey, line.unitPrice, key, result, patch]);

  /** Prix du tarif : redemandé dans la nouvelle unité. Prix saisi : gardé, il se lit dans l'unité choisie. */
  const choose = (next: DocumentItem | undefined, entryUnit: PurchaseUnit | undefined, description: string) => {
    const nextKey = next ? keyFor(next.id, entryUnit?.id ?? null) : "";
    request(nextKey);
    const retainedPrice = LISTED_PRICES.includes(line.price_source ?? "") ? "" : line.unitPrice;
    patch({ ...manualPrice(retainedPrice, context.currency), item_id: next?.id ?? null, entry_unit_id: entryUnit?.id ?? null, price_unit: entryUnit?.code ?? next?.unit ?? null,
      description, pendingPriceKey: next && !retainedPrice ? nextKey : undefined });
  };

  return <div className="mb-1 space-y-1">
    <select className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={Boolean(line.poLineId || line.requisition_line_id) || !context.currency || !tenant} value={line.item_id ?? ""}
      aria-label={t("article.select", { n: index + 1 })} onChange={(e) => {
        const next = items.data?.find(row => row.id === e.target.value);
        choose(next, next?.units?.find(row => row.purchase_default), next?.name ?? line.description);
      }}>
      <option value="">{t("article.free")}</option>
      {line.item_id && !items.data?.some(row => row.id === line.item_id) && <option value={line.item_id}>{line.description || t("article.historical")}</option>}
      {items.data?.map(item => <option key={item.id} value={item.id}>{item.code} — {item.name} ({t("article." + (item.item_type ?? "stock"))})</option>)}
    </select>
    {item && (!!item.units?.length || line.entry_unit_id) && <select className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={line.entry_unit_id ?? ""}
      aria-label={t("article.unit", { n: index + 1 })} onChange={(e) => choose(item, item.units?.find(row => row.id === e.target.value), line.description)}>
      <option value="">{item.unit}</option>
      {line.entry_unit_id && !unit && <option value={line.entry_unit_id}>{line.price_unit ?? "?"}</option>}
      {item.units?.map(row => <option key={row.id} value={row.id}>{factorLabel({ ...row, unit: { code: row.code } }, item.unit ?? "")}</option>)}
    </select>}
    {equivalent != null && <span className="block text-xs text-muted-foreground">{t("article.equivalent", { quantity: formatNumber(equivalent, { maximumFractionDigits: 6 }), unit: item?.unit })}</span>}
    {equivalent === null && <span role="alert" className="block text-xs text-destructive">{t("article.inexact", { unit: item?.unit })}</span>}
    {shownPrecision != null && <span className="text-xs text-muted-foreground">{t("article.quantityPrecision", { precision: shownPrecision })}</span>}
    {!context.currency && <span role={context.currencyError ? "alert" : "status"}>{t(context.currencyError ? "article.currency_error" : "article.currency_loading")}</span>}
    {items.isError && <span role="alert">{t("article.catalog_error")}</span>}
    {line.price_amount != null && line.price_source && [...LISTED_PRICES, "manual"].includes(line.price_source) &&
      <span className="text-xs text-muted-foreground">{t(`article.source.${line.price_source}`)}{line.price_source === "contract" && result?.contract_number ? ` ${result.contract_number}` : ""} </span>}
    {line.price_unit && <span className="text-xs text-muted-foreground">{line.price_unit} {line.price_currency}</span>}
    {line.item_id && !current && items.data?.some(row => row.id === line.item_id) &&
      <Button type="button" size="sm" variant="ghost" onClick={() => request(key)}>{t("article.lookup")}</Button>}
    {current && price.isError && <span role="alert">{t("article.price_error")}</span>}
    {result && !result.matched && <span role="status">{t("article." + (result.reason ?? "missing_price"))}</span>}
    {result?.matched && result.amount !== null && (line.unitPrice !== result.amount || line.price_source !== result.source || line.price_currency !== result.currency || priceNeedsConfirmation(line,context)) &&
      <Button type="button" size="sm" variant="outline" onClick={() => patch(accepted(result,lineKey(line.item_id ?? "")))}>
        {t("article.apply", { amount: result.amount, currency: result.currency, unit: result.unit })}
      </Button>}
    {context.currency && priceNeedsConfirmation(line,context) && <Button type="button" size="sm" variant="outline"
      onClick={() => patch(manualPrice(line.unitPrice,context.currency))}>{t("article.confirm_currency", { currency: context.currency })}</Button>}
  </div>;
}
