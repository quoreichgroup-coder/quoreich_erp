import { Link } from "react-router-dom";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { DocumentDrawer } from "@/components/DocumentDrawer";
import { Button } from "@/components/ui/button";
import { CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useItemAbcClasses, useStockValuation, type InventoryCatalogueItem, type InventoryWarehouse } from "@/hooks/use-inventory-data";
import { useAccountSets } from "@/hooks/use-account-sets";
import { storedDecimal } from "@/lib/decimal-text";
import type { InventoryCatalogue } from "@/hooks/use-inventory-catalog";
import { CatalogueFacts, CatalogueReadState } from "./CatalogueControls";
import { decimalValue } from "./ItemCatalogueForm";
import { ItemUnitsPanel } from "./ItemUnitsPanel";

type DetailRef = { kind: "item" | "warehouse"; id: string };

type Navigate = (target: DetailRef) => void;

function DetailLink({ target, children, navigate }: { target: DetailRef; children: React.ReactNode; navigate: Navigate }) {
  const query = target.kind === "item" ? `item=${encodeURIComponent(target.id)}` : `tab=warehouses&depot=${encodeURIComponent(target.id)}`;
  return <Link className="inline-flex min-h-11 max-w-full items-center break-words text-primary underline"
    to={`/inventory/master-data?${query}`}
    onClick={event => {
      if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); navigate(target); }
    }}>{children}</Link>;
}

function StockPositions({ detail, currency, navigate, items, warehouses }: { detail: DetailRef; currency?: string | null; navigate: Navigate;
  items: InventoryCatalogueItem[]; warehouses: InventoryWarehouse[] }) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const valuation = useStockValuation();
  const rows = valuation.data?.filter((row) => detail.kind === "item" ? row.item_id === detail.id : row.warehouse_id === detail.id) ?? [];
  const headings = [detail.kind === "item" ? t("depot") : t("items"), t("quantity"), t("average"), t("value")];
  return <section className="flex min-w-0 flex-col gap-3" aria-label={t("positions")}>
    <CardTitle>{t("positions")}</CardTitle>
    <CatalogueReadState pending={valuation.isPending} error={valuation.error} onRetry={() => void valuation.refetch()} />
    {valuation.isSuccess && (rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("noPositions")}</p> :
      <Table aria-label={t("positions")} mobileColumns={headings.map((label, index) => ({ label, ...(index === 0 ? { kind: "primary" as const } : {}) }))}>
        <TableHeader><TableRow>{headings.map((label) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{rows.map((row) => <TableRow key={`${row.item_id}:${row.warehouse_id}`}>
          <TableCell>{detail.kind === "item"
            ? warehouses.some(w => w.id === row.warehouse_id) && row.warehouse_id
              ? <DetailLink target={{kind:"warehouse",id:row.warehouse_id}} navigate={navigate}>{row.warehouse_code} · {row.warehouse_name}</DetailLink>
              : row.warehouse_name ?? t("unallocated")
            : items.some(i => i.id === row.item_id)
              ? <DetailLink target={{kind:"item",id:row.item_id}} navigate={navigate}>{row.code} · {row.name}</DetailLink>
              : `${row.code} · ${row.name}`}</TableCell>
          <TableCell>{storedDecimal(row.quantity_on_hand_exact, row.quantity_on_hand) ?? "—"} {row.unit}</TableCell>
          <TableCell>{storedDecimal(row.average_cost_exact, row.average_cost) ?? "—"} {row.average_cost != null && currency}</TableCell>
          <TableCell>{storedDecimal(row.stock_value_exact, row.stock_value) ?? "—"} {currency}</TableCell>
        </TableRow>)}</TableBody>
      </Table>)}
  </section>;
}

function ItemFacts({ item, catalogue, warehouses, currency, navigate }: {
  navigate: Navigate;
  item: InventoryCatalogueItem; catalogue?: InventoryCatalogue; warehouses: InventoryWarehouse[]; currency?: string | null;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const accounts = useAccountSets("item");
  const abc = useItemAbcClasses((item.item_type ?? "stock") === "stock" ? item.id : undefined);
  const precision = catalogue?.units.find(u => u.id === item.unit_id)?.precision;
  const quantity = decimalValue(item, "quantity_on_hand");
  const [whole, fraction = ""] = quantity.split(".");
  const displayQuantity = quantity && precision > fraction.length ? `${whole}.${fraction.padEnd(precision, "0")}` : quantity;
  const warehouse = warehouses.find((entry) => entry.id === item.default_warehouse_id);
  const set = accounts.data?.find((entry) => entry.id === item.account_set_id);
  const series = catalogue?.series.find((entry) => entry.id === item.series_id);
  return <CatalogueFacts facts={[
    [t("code"), item.code], [t("category"), item.category || "—"], [t("unit"), item.unit || "—"],
    [t("type"), t(`typeValue.${item.item_type ?? "stock"}`)], [t("procurement"), t(`procurementValue.${item.procurement_mode ?? "purchased"}`)],
    [t("status"), t(item.status === "inactive" ? "inactive" : "active")], [t("uses"), item.usage_tags?.join("\n") || "—"],
    [t("external"), item.external_id], [t("series"), series ? `${series.code} · ${series.name}` : item.series_id],
    [t("defaultDepot"), warehouse ? <DetailLink navigate={navigate} target={{kind:"warehouse", id:warehouse.id}}>{warehouse.code} · {warehouse.name}</DetailLink> : item.default_warehouse_id],
    [t("accountSet"), set ? `${set.code} · ${set.name}` : item.account_set_id ?? t("companyDefault")],
    [t("referencePrice"), [decimalValue(item, "unit_cost"), currency].filter(Boolean).join(" ") || "—"],
    [t("salePrice"), item.sales_price_currency ? `${decimalValue(item, "selling_price")} ${item.sales_price_currency}` :
      decimalValue(item, "selling_price") && Number(item.selling_price) !== 0 ? `${decimalValue(item, "selling_price")} · ${t("unconfirmed")}` : t("unconfirmed")],
    ...(item.item_type === "stock" || !item.item_type ? [
      [t("quantity"), [displayQuantity, item.unit].filter(Boolean).join(" ") || "—"],
      [t("average"), [decimalValue(item, "average_cost"), currency].filter(Boolean).join(" ") || "—"],
      [t("valuationMethod"), item.valuation_method === "FIFO" || item.valuation_method === "CMP" ? t(`valuationValue.${item.valuation_method}`) : item.valuation_method], [t("abc"), abc.data ? !abc.data.configured ? t("abcNotSet") : abc.data.classes.map((one) => `${one.warehouse} : ${one.class}`).join(", ") || "—" : abc.isError ? abc.error.message : "…"],
      ...(["reorder_level", "safety_stock", "max_stock"] as const).map((key) => [t(key), decimalValue(item, key) || "—"] as [string, string]),
    ] as [string, React.ReactNode][] : []),
  ]} />;
}

export function CatalogueDetail({ detail, item, warehouse, catalogue, warehouses, items, navigate, pending, error, currency, onRetry, onClose, onEdit, trigger }: {
  items: InventoryCatalogueItem[]; navigate: Navigate; detail: DetailRef; item?: InventoryCatalogueItem; warehouse?: InventoryWarehouse; catalogue?: InventoryCatalogue; warehouses: InventoryWarehouse[];
  pending?: boolean; error?: unknown; currency?: string | null; onRetry: () => void; onClose: () => void;
  onEdit?: (button: HTMLButtonElement) => void; trigger: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const record = item ?? warehouse;
  return <DocumentDrawer fullWidthOnMobile title={record?.name ?? t(detail.kind === "item" ? "itemDetail" : "depotDetail")}
    description={t(detail.kind === "item" ? "itemDetail" : "depotDetail")} returnFocusRef={trigger} onClose={onClose}
    footer={<><Button variant="outline" onClick={onClose}>{t("backToList")}</Button>{onEdit && record && !error && <Button onClick={(event) => onEdit(event.currentTarget)}>{t("edit")}</Button>}</>}>
    <CatalogueReadState pending={pending} error={error} onRetry={onRetry} />
    {!pending && !error && (record ? <>
      {item && <ItemFacts navigate={navigate} item={item} catalogue={catalogue} warehouses={warehouses} currency={currency} />}
      {item && <ItemUnitsPanel item={item} catalogue={catalogue} />}
      {warehouse && <CatalogueFacts facts={[
        [t("code"), warehouse.code], [t("address"), warehouse.address], [t("country"), warehouse.country],
        [t("depotKind"), t(`depotKindValue.${warehouse.kind || "standard"}`)],
        [t("purpose"), t(`purposeValue.${warehouse.purpose || "stock"}`)],
        [t("status"), t(warehouse.status === "inactive" ? "inactive" : "active")],
        [t("defaultDepot"), t(warehouse.is_default ? "yes" : "no")],
      ]} />}
      {(!item || item.item_type === "stock" || !item.item_type) && <StockPositions items={items} warehouses={warehouses} navigate={navigate} detail={detail} currency={currency} />}
    </> : <p role="status" className="text-sm text-muted-foreground">{t("notFound")}</p>)}
  </DocumentDrawer>;
}
