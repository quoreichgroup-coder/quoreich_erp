import { ReferenceForm } from "./InventoryCatalogueSettings";
import { useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useReplenishmentRules } from "@/hooks/use-replenishment";
import { useAccountSets } from "@/hooks/use-account-sets";
import { AccountSetSelect } from "@/components/AccountSets";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { InventoryCatalogueItem, InventoryItemDecimal, InventoryWarehouse } from "@/hooks/use-inventory-data";
import { useCatalogueMutation, type InventoryCatalogue } from "@/hooks/use-inventory-catalog";
import { formatByCategory, seriesCode } from "@/lib/item-series";
import { CatalogueFacts, CatalogueField, CatalogueFormDialog, CatalogueInput, CatalogueSelect, changedFields, choices } from "./CatalogueControls";

const decimalKeys = ["unit_cost", "selling_price", "reorder_level", "safety_stock", "max_stock"] as const;
type DecimalField = typeof decimalKeys[number];
const isDecimal = (field: string): field is DecimalField => (decimalKeys as readonly string[]).includes(field);
export const decimalValue = (row: InventoryCatalogueItem, key: InventoryItemDecimal) =>
  row[`${key}_exact`] ?? (row[key] == null ? "" : String(row[key]));

const itemTypes = ["stock", "non_stock", "service"];
const procurementModes = ["purchased", "manufactured", "mixed"];
const trackingModes = ["none", "batch", "serial"];
const optionalFields = ["category_id", "series_id", "external_id", "default_warehouse_id", "account_set_id", "sales_price_currency", "shelf_life_days"];
const initialValues = (item: InventoryCatalogueItem | undefined) => ({
  code: item?.code ?? "", name: item?.name ?? "", category_id: item?.category_id ?? "", unit_id: item?.unit_id ?? "",
  series_id: item?.series_id ?? "", external_id: item?.external_id ?? "", procurement_mode: item?.procurement_mode ?? "purchased",
  usage_tags: (item?.usage_tags ?? []).join("\n"), item_type: item?.item_type ?? "stock",
  unit_cost: item ? decimalValue(item, "unit_cost") : "", selling_price: item ? decimalValue(item, "selling_price") : "",
  sales_price_currency: item?.sales_price_currency ?? "", reorder_level: item ? decimalValue(item, "reorder_level") : "",
  safety_stock: item ? decimalValue(item, "safety_stock") : "", max_stock: item ? decimalValue(item, "max_stock") : "",
  default_warehouse_id: item?.default_warehouse_id ?? "", account_set_id: item?.account_set_id ?? "", status: item?.status ?? "active",
  tracking_mode: item?.tracking_mode ?? "none", shelf_life_days: item?.shelf_life_days ? String(item.shelf_life_days) : "",
  serial_equipment_on_receipt: item?.serial_equipment_on_receipt ? "true" : "false",
  receive_into_quality: item?.receive_into_quality ? "true" : "false",
  valuation_method: item?.valuation_method ?? "",
});
type ItemFields = ReturnType<typeof initialValues>;

export function ItemCatalogueForm({ item, catalogue, warehouses, companyCurrency, trigger, onClose, onSaved }: {
  item?: InventoryCatalogueItem; companyCurrency?: string | null; catalogue: InventoryCatalogue; warehouses: InventoryWarehouse[];
  trigger: RefObject<HTMLElement | null>; onClose: () => void; onSaved: (id?: string) => void;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const [initial] = useState(() => initialValues(item));
  const [form, setForm] = useState(initial);
  const [quick, setQuick] = useState<"unit" | "category" | null>(null);
  const quickTrigger = useRef<HTMLButtonElement>(null);
  const [currencyEdited, setCurrencyEdited] = useState(false);
  const effectiveCurrency = !item && !currencyEdited && form.selling_price.trim() ? companyCurrency ?? "" : form.sales_price_currency;
  const mutation = useCatalogueMutation();
  // Une règle active décide du seuil (V743) : la base le réécrirait.
  const rules = useReplenishmentRules();
  const ruled = Boolean(item && rules.data?.some((rule) => rule.item_id === item.id && rule.active));
  const set = (key: keyof ItemFields, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const canPrice = catalogue.permissions["inventory.manage_prices"];
  const category = catalogue.categories.find((entry) => entry.id === form.category_id);
  const accounts = useAccountSets("item");
  const defaultUnit = catalogue.units.find((entry) => entry.id === category?.default_unit_id && entry.active);
  const defaultSeries = catalogue.series.find((entry) => entry.id === category?.series_id && entry.active);
  const defaultDepot = warehouses.find((entry) => entry.id === category?.default_warehouse_id && entry.status === "active");
  const defaultAccount = accounts.data?.find((entry) => entry.id === category?.account_set_id && entry.is_active);
  const accountPending = Boolean(category?.account_set_id && accounts.isPending);
  const labelOf = (reference: { code: string; name: string } | undefined) =>
    reference ? `${reference.code} · ${reference.name}` : null;
  const effectiveSeries = catalogue.series.find((entry) => entry.id === (form.series_id || category?.series_id))
    ?? catalogue.series.find((entry) => entry.is_default);
  const priceChanged = form.selling_price.trim() !== initial.selling_price.trim();
  const currencyChanged = effectiveCurrency.trim() !== initial.sales_price_currency.trim();
  const priceError = (priceChanged || currencyChanged) && !!form.selling_price.trim() && !/^[A-Z]{3}$/.test(effectiveCurrency);
  const missingPrice = !!effectiveCurrency && !form.selling_price.trim();
  const decimalError = decimalKeys.some((key) => form[key] !== initial[key] && form[key].trim() !== "" &&
    !/^\d+(?:[.,]\d+)?$/.test(form[key].trim()));
  const blocked = !form.name.trim() || (!!item && !form.code.trim()) || ((!item || !!initial.unit_id) && !form.unit_id) || priceError || missingPrice || decimalError;

  function applyDefaults() {
    if (!category) return;
    setForm((current) => ({
      ...current,
      unit_id: defaultUnit?.id ?? current.unit_id,
      item_type: category.default_item_type ?? current.item_type,
      series_id: defaultSeries?.id ?? current.series_id,
      default_warehouse_id: defaultDepot?.id ?? current.default_warehouse_id,
      account_set_id: defaultAccount?.id ?? current.account_set_id,
    }));
  }

  function save() {
    const data: Record<string, unknown> = item ? { id: item.id } : {
      name: form.name.trim(), unit_id: form.unit_id, item_type: form.item_type,
      default_warehouse_id: form.default_warehouse_id || null, account_set_id: form.account_set_id || null,
    };
    const text = (key: keyof ItemFields) => form[key].trim();
    for (const key of changedFields(form, initial) as (keyof ItemFields)[]) {
      if ((key === "code" && !item) || key === "selling_price" || key === "sales_price_currency") continue;
      if (key === "usage_tags") data[key] = text(key).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      else if (key === "serial_equipment_on_receipt" || key === "receive_into_quality") data[key] = form[key] === "true";
      else if (isDecimal(key)) {
        data[key] = text(key) ? text(key).replace(",", ".") : ["reorder_level", "max_stock"].includes(key) ? null : 0;
      } else data[key] = optionalFields.includes(key) ? text(key) || null : text(key);
    }
    if (canPrice && (priceChanged || currencyChanged)) {
      data.selling_price = form.selling_price.trim().replace(",", ".") || null;
      data.sales_price_currency = effectiveCurrency || null;
    }
    if (form.item_type !== "stock" && (form.item_type !== initial.item_type || !item)) {
      for (const key of ["reorder_level", "safety_stock", "max_stock"] as const) {
        if (item && Number(decimalValue(item, key)) !== 0) data[key] = 0;
        else delete data[key];
      }
    }
    if (item && Object.keys(data).length === 1) { onClose(); return; }
    mutation.mutate({ action: "save_item", data }, { onSuccess: (result) => onSaved(result.id) });
  }

  const input = (key: keyof ItemFields, label: string, extra?: Partial<React.ComponentProps<typeof CatalogueInput>>) =>
    <CatalogueInput {...extra} id={`catalogue-item-${key}`} label={label} value={form[key]} onChange={(event) => set(key, event.target.value)} />;
  const dropdown = (key: keyof ItemFields, label: string, options: { value: string; label: string }[], blank?: string, required?: boolean) =>
    <CatalogueSelect id={`catalogue-item-${key}`} label={label} value={form[key]} options={options} blank={blank} required={required} onChange={(value) => set(key, value)} />;

  const quickButton = (group: "unit" | "category") => catalogue.permissions["inventory.settings"] &&
    <Button type="button" size="sm" variant="outline" onClick={event => { quickTrigger.current = event.currentTarget; setQuick(group); }}>
      {t("newReference", { name: t(group) })}
    </Button>;
  return <><CatalogueFormDialog title={item ? t("editItem") : t("newItem")} description={t("itemFormHint")}
    trigger={trigger} pending={mutation.isPending} blocked={blocked} error={mutation.error} onClose={onClose} onSubmit={save}>
    <CatalogueInput id="catalogue-item-code" label={t("code")} value={item ? form.code : t("automatic")}
      readOnly={!item} required={!!item} onChange={(event) => set("code", event.target.value)} />
    <CatalogueInput id="catalogue-item-name" label={t("name")} value={form.name} required onChange={(event) => set("name", event.target.value)} />
    <div className="grid min-w-0 content-start gap-2">{dropdown("category_id", t("category"), choices(catalogue.categories, form.category_id), !form.category_id && item?.category ? item.category : t("none"))}{quickButton("category")}</div>
    <div className="grid min-w-0 content-start gap-2">{dropdown("unit_id", t("unit"), choices(catalogue.units, form.unit_id), initial.unit_id ? undefined : item?.unit || t("choose"), !item || !!initial.unit_id)}{quickButton("unit")}</div>
    {dropdown("item_type", t("type"), itemTypes.map((value) => ({ value, label: t(`typeValue.${value}`) })))}
    {dropdown("procurement_mode", t("procurement"), procurementModes.map((value) => ({ value, label: t(`procurementValue.${value}`) })))}
    {form.item_type === "stock" && dropdown("tracking_mode", t("tracking"), trackingModes.map((value) => ({ value, label: t(`trackingValue.${value}`) })))}
    {form.item_type === "stock" && form.tracking_mode === "batch" && input("shelf_life_days", t("shelfLife"), { inputMode: "numeric" })}
    {/* V572 : figée dès le premier mouvement ; vide à la création = méthode de la société. */}
    {form.item_type === "stock" && !Number(item?.quantity_on_hand ?? 0) && dropdown("valuation_method", t("valuationMethod"),
      ["CMP", "FIFO"].map((value) => ({ value, label: t(`valuationValue.${value}`) })), item ? undefined : t("valuationCompany"))}
    {form.item_type === "stock" && dropdown("receive_into_quality", t("qualityOnReceipt"), [
      { value: "false", label: t("qualityOnReceiptNo") }, { value: "true", label: t("qualityOnReceiptYes") }])}
    {form.item_type === "stock" && form.tracking_mode === "serial" && dropdown("serial_equipment_on_receipt", t("equipmentOnReceipt"), [
      { value: "false", label: t("equipmentOnReceiptNo") }, { value: "true", label: t("equipmentOnReceiptYes") }])}
    {dropdown("series_id", t("series"), choices(catalogue.series, form.series_id), item ? t("none") : t("assignedSeries"))}
    {input("external_id", t("external"))}
    {!item && effectiveSeries && <p className="text-sm text-muted-foreground sm:col-span-2">
      {effectiveSeries.format
        ? t("numberingFormat", { code: effectiveSeries.code, format: effectiveSeries.format, example: formatByCategory(effectiveSeries.format)
          ? (category ? seriesCode(effectiveSeries, 1, category.code) : t("numberingNeedsCategory")) : seriesCode(effectiveSeries, effectiveSeries.next_number) })
        : t("numbering", { code: effectiveSeries.code, prefix: effectiveSeries.prefix, width: effectiveSeries.width })}
    </p>}
    {category && <section aria-label={t("categoryDefaultsTitle")} className="flex min-w-0 flex-col items-start gap-3 rounded-md border p-3 sm:col-span-2">
      <p className="text-sm text-muted-foreground">{t("categoryDefaults")}</p>
      <CatalogueFacts facts={[
        [t("unit"), labelOf(defaultUnit)],
        [t("type"), category.default_item_type ? t(`typeValue.${category.default_item_type}`) : null],
        [t("series"), labelOf(defaultSeries)],
        [t("defaultDepot"), labelOf(defaultDepot)],
        [t("accountSet"), labelOf(defaultAccount) ?? (category.account_set_id ? t(accountPending ? "loading" : "accountDefaultUnavailable") : null)],
      ]} />
      <Button type="button" size="sm" variant="outline" disabled={accountPending} onClick={applyDefaults}>{t("applyDefaults")}</Button>
    </section>}
    {dropdown("default_warehouse_id", t("defaultDepot"), warehouses.filter((row) => row.status === "active" || row.id === form.default_warehouse_id)
      .map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` })), t("none"))}
    <AccountSetSelect kind="item" value={form.account_set_id || null} onChange={(value) => set("account_set_id", value ?? "")} />
    <div className="sm:col-span-2">
      <CatalogueField id="catalogue-item-uses" label={t("uses")}>
        <Textarea id="catalogue-item-uses" value={form.usage_tags} onChange={(event) => set("usage_tags", event.target.value)} />
        <p className="text-sm text-muted-foreground">{t("usesHint")}</p>
      </CatalogueField>
    </div>
    {canPrice && <>
      <CatalogueInput id="catalogue-item-unit_cost" label={t("referencePrice")} value={form.unit_cost} inputMode="decimal" onChange={(event) => set("unit_cost", event.target.value)} />
      <CatalogueInput id="catalogue-item-selling_price" label={t("salePrice")} value={form.selling_price} inputMode="decimal" onChange={(event) => {
        set("selling_price", event.target.value);
        if (!event.target.value.trim()) set("sales_price_currency", "");
      }} />
      <CatalogueInput id="catalogue-item-currency" label={t("currency")} value={effectiveCurrency} aria-invalid={priceError || missingPrice}
        maxLength={3} onChange={(event) => { setCurrencyEdited(true); set("sales_price_currency", event.target.value.toUpperCase()); }} />
      {item && !initial.sales_price_currency && <p className="text-sm text-muted-foreground">{t("unconfirmed")}</p>}
      {(priceError || missingPrice) && <p role="alert" className="text-sm text-destructive sm:col-span-2">{t("pricePair")}</p>}
    </>}
    {form.item_type === "stock" && (["reorder_level", "safety_stock", "max_stock"] as const).map((key) =>
      <CatalogueInput key={key} id={`catalogue-item-${key}`} label={t(key)} value={form[key]} inputMode="decimal" disabled={ruled && key !== "max_stock"} onChange={(event) => set(key, event.target.value)} />)}
    {form.item_type === "stock" && ruled && <p className="text-sm text-muted-foreground sm:col-span-2">{t("thresholdFromRule")} <Link className="text-primary underline" to="/inventory/master-data?tab=replenishment">{t("openRules")}</Link></p>}
    {decimalError && <p role="alert" className="text-sm text-destructive sm:col-span-2">{t("decimalError")}</p>}
    {item && dropdown("status", t("status"), ["active", "inactive"].map((value) => ({ value, label: t(value) })))}
  </CatalogueFormDialog>
    {quick && catalogue.permissions["inventory.settings"] && <ReferenceForm group={quick} catalogue={catalogue} warehouses={warehouses}
      trigger={quickTrigger} close={() => setQuick(null)} onSaved={id => set(quick === "unit" ? "unit_id" : "category_id", id)} />}
  </>;
}
