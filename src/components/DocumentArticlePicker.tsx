import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useDocumentItems, useDocumentPrice } from "@/hooks/use-document-item-price";
import { manualPrice, priceContextKey, priceNeedsConfirmation, type DocumentPriceLine, type PriceContext, type PriceSuggestion } from "@/lib/document-item-price";

type Props = { line: DocumentPriceLine; index: number; context: PriceContext; patch: (change: Partial<DocumentPriceLine>) => void };

function accepted(suggestion: PriceSuggestion, key: string) {
  return { unitPrice: suggestion.amount!, price_amount: suggestion.amount, price_currency: suggestion.currency, price_unit: suggestion.unit,
    acceptedPriceKey: key, price_source: suggestion.source, supplier_item_id: suggestion.supplier_item_id, pendingPriceKey: undefined };
}

export function DocumentArticlePicker({ line, index, context, patch }: Props) {
  const { t } = useTranslation("documents");
  const { tenant, query: items } = useDocumentItems(context.module);
  const precision = items.data?.find(item => item.id === line.item_id)?.unit_precision;
  const keyFor = (id: string) => JSON.stringify([tenant, priceContextKey(context,id,line.quantity)]);
  const key = keyFor(line.item_id ?? "");
  const [requested, setRequested] = useState<{ key: string; id: string }>();
  const request = (key: string) => setRequested({ key, id: crypto.randomUUID() });
  const current = requested?.key === key;
  const price = useDocumentPrice(tenant, line.item_id, context, line.quantity, current ? requested.id : undefined);
  const result = current ? price.data : undefined;
  useEffect(() => {
    if (!line.pendingPriceKey) return;
    if (line.pendingPriceKey !== key || line.unitPrice !== "") patch({ pendingPriceKey: undefined });
    else if (result?.matched && result.amount !== null) patch(accepted(result,priceContextKey(context,line.item_id ?? "",line.quantity)));
  }, [line.pendingPriceKey, line.unitPrice, key, result, patch]);

  return <div className="mb-1 space-y-1">
    <select className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={Boolean(line.poLineId || line.requisition_line_id) || !context.currency || !tenant} value={line.item_id ?? ""}
      aria-label={t("article.select", { n: index + 1 })} onChange={(e) => {
        const item = items.data?.find(row => row.id === e.target.value);
        const nextKey = item ? keyFor(item.id) : "";
        request(nextKey);
        const retainedPrice = line.price_source === "supplier_item" || line.price_source === "sales_default" ? "" : line.unitPrice;
        patch({ ...manualPrice(retainedPrice, context.currency), item_id: item?.id ?? null, price_unit: item?.unit ?? null,
          description: item?.name ?? line.description, pendingPriceKey: item && !retainedPrice ? nextKey : undefined });
      }}>
      <option value="">{t("article.free")}</option>
      {line.item_id && !items.data?.some(row => row.id === line.item_id) && <option value={line.item_id}>{line.description || t("article.historical")}</option>}
      {items.data?.map(item => <option key={item.id} value={item.id}>{item.code} — {item.name} ({t("article." + (item.item_type ?? "stock"))})</option>)}
    </select>
    {precision != null && <span className="text-xs text-muted-foreground">{t("article.quantityPrecision", { precision })}</span>}
    {!context.currency && <span role={context.currencyError ? "alert" : "status"}>{t(context.currencyError ? "article.currency_error" : "article.currency_loading")}</span>}
    {items.isError && <span role="alert">{t("article.catalog_error")}</span>}
    {line.price_amount != null && line.price_source && ["supplier_item", "sales_default", "manual"].includes(line.price_source) &&
      <span className="text-xs text-muted-foreground">{t(`article.source.${line.price_source}`)} </span>}
    {line.price_unit && <span className="text-xs text-muted-foreground">{line.price_unit} {line.price_currency}</span>}
    {line.item_id && !current && items.data?.some(row => row.id === line.item_id) &&
      <Button type="button" size="sm" variant="ghost" onClick={() => request(key)}>{t("article.lookup")}</Button>}
    {current && price.isError && <span role="alert">{t("article.price_error")}</span>}
    {result && !result.matched && <span role="status">{t("article." + (result.reason ?? "missing_price"))}</span>}
    {result?.matched && result.amount !== null && (line.unitPrice !== result.amount || line.price_source !== result.source || line.price_currency !== result.currency || priceNeedsConfirmation(line,context)) &&
      <Button type="button" size="sm" variant="outline" onClick={() => patch(accepted(result,priceContextKey(context,line.item_id ?? "",line.quantity)))}>
        {t("article.apply", { amount: result.amount, currency: result.currency, unit: result.unit })}
      </Button>}
    {context.currency && priceNeedsConfirmation(line,context) && <Button type="button" size="sm" variant="outline"
      onClick={() => patch(manualPrice(line.unitPrice,context.currency))}>{t("article.confirm_currency", { currency: context.currency })}</Button>}
  </div>;
}
