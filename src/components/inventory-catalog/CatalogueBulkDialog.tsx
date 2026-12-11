import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { InventoryCatalogue } from "@/hooks/use-inventory-catalog";
import { useCatalogueMutation } from "@/hooks/use-inventory-catalog";
import { decimalValue } from "./ItemCatalogueForm";
import type { InventoryCatalogueItem, InventoryWarehouse } from "@/hooks/use-inventory-data";
import { CatalogueFormDialog, CatalogueInput, CatalogueSelect, choices } from "./CatalogueControls";

export const BULK_LIMIT = 500;

export function CatalogueBulkDialog({ rows, catalogue, warehouses = [], companyCurrency, trigger, onClose, onApplied, scopeValid }: {
  rows: InventoryCatalogueItem[]; warehouses?: InventoryWarehouse[]; companyCurrency?: string | null; catalogue: InventoryCatalogue; trigger: RefObject<HTMLElement | null>;
  onClose: () => void; onApplied: () => void; scopeValid: boolean;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const mutation = useCatalogueMutation();
  const [operation, setOperation] = useState("");
  const [value, setValue] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [currency, setCurrency] = useState(companyCurrency ?? "");
  const thresholds = ["reorder_level", "safety_stock", "max_stock"] as const;
  const price = operation === "salePrice" || operation === "referencePrice";
  const threshold = thresholds.find(field => field === operation);
  const decimal = value.trim().replace(",", ".");
  const [whole, fraction = ""] = decimal.split(".");
  const validNumber = /^\d+(?:\.\d+)?$/.test(decimal) && (!(price || operation === "reorder_level")
    || (whole.replace(/^0+/, "").length <= 16 && fraction.replace(/0+$/, "").length <= 2));
  const validValue = price || threshold ? validNumber && (!price || /^[A-Z]{3}$/.test(operation === "salePrice" ? currency : companyCurrency ?? ""))
    : operation === "archive" || operation === "activate" || !!value;
  const blocked = !scopeValid || !rows.length || rows.length > BULK_LIMIT || !operation || !validValue || !confirmed;
  const operations = ["category", "unit", "defaultDepot", ...thresholds, "archive", "activate"];
  if (catalogue.permissions["inventory.manage_prices"]) operations.push("salePrice", "referencePrice");
  const actionOptions = operations.map(op => ({ value: op, label: t(["category","unit","archive","activate"].includes(op) ? `bulkAction.${op}` : op) }));
  const depots = warehouses.map(row => ({ value: row.id, label: `${row.code} · ${row.name}`, active: row.status === "active" }));
  const options = operation === "unit" ? choices(catalogue.units)
    : [...(operation === "category" ? choices(catalogue.categories) : depots.filter(row => row.active)), { value: "none", label: t("none") }];
  function before(row: InventoryCatalogueItem) {
    if (operation === "salePrice") return [decimalValue(row,"selling_price"), row.sales_price_currency || t("unconfirmed")].join(" ");
    if (operation === "referencePrice") return [decimalValue(row,"unit_cost"), companyCurrency].join(" ");
    if (threshold) return decimalValue(row,threshold) || "—";
    if (operation === "category") return row.category || t("none");
    if (operation === "unit") return row.unit;
    if (operation === "defaultDepot") return depots.find(d => d.value === row.default_warehouse_id)?.label ?? row.default_warehouse_id ?? t("none");
    return t(row.status === "inactive" ? "inactive" : "active");
  }
  const after = price ? [decimal, operation === "salePrice" ? currency : companyCurrency].join(" ")
    : threshold ? decimal : operation === "archive" ? t("inactive") : operation === "activate" ? t("active")
    : options.find(option => option.value === value)?.label;
  const changeValue = (next: string) => { setValue(next); setConfirmed(false); mutation.reset(); };
  const submit = () => {
    if (blocked) return;
    let changes: Record<string, unknown>;
    if (operation === "salePrice") changes = { selling_price: decimal, sales_price_currency: currency };
    else if (operation === "referencePrice") changes = { unit_cost: decimal };
    else if (threshold) changes = { [threshold]: decimal };
    else if (operation === "defaultDepot") changes = { default_warehouse_id: value === "none" ? null : value };
    else if (operation === "category") changes = { category_id: value === "none" ? null : value };
    else if (operation === "unit") changes = { unit_id: value };
    else changes = { status: operation === "archive" ? "inactive" : "active" };
    mutation.mutate({ action: "bulk_items", data: { ids: rows.map((row) => row.id), changes } },
      { onSuccess: (result) => { if (result.applied) onApplied(); } });
  };
  const result = mutation.data;
  return <CatalogueFormDialog title={t("bulkTitle")} description={t("bulkCount", { count: rows.length })}
    pending={mutation.isPending} blocked={blocked} error={mutation.error} submitLabel={t("apply")}
    trigger={trigger} onClose={onClose} onSubmit={submit}>
    <CatalogueSelect id="catalogue-bulk-operation" label={t("bulkOperation")} value={operation} options={actionOptions} blank={t("choose")}
      onChange={(next) => { setOperation(next); setValue(next === "activate" ? "active" : ""); setConfirmed(false); mutation.reset(); }} />
    {["category","unit","defaultDepot"].includes(operation) &&
      <CatalogueSelect id="catalogue-bulk-value" label={t(operation)} value={value} options={options} blank={t("choose")} onChange={changeValue} />}
    {(price || threshold) && <CatalogueInput id="catalogue-bulk-number" label={t(operation)} inputMode="decimal" value={value}
      onChange={event => changeValue(event.target.value)} />}
    {(price || threshold) && value && !validNumber && <p role="alert" className="text-sm text-destructive">{t("decimalError")}</p>}
    {operation === "salePrice" && <CatalogueInput id="catalogue-bulk-currency" label={t("currency")} value={currency} maxLength={3}
      onChange={event => { setCurrency(event.target.value.toUpperCase()); setConfirmed(false); mutation.reset(); }} />}
    <div className="min-w-0 sm:col-span-2">
      <ul className="max-h-48 overflow-auto overscroll-contain rounded-md border p-3 text-sm [overflow-wrap:anywhere]"
        aria-label={t("selectedItems")} tabIndex={0}>
        {rows.map((row) => <li key={row.id}>{row.code} · {row.name}{operation && <span className="block">{t("before")}: {before(row)} → {t("after")}: {validValue ? after : "—"}</span>}</li>)}
      </ul>
      <label className="inline-flex min-h-11 items-center gap-2 text-sm" htmlFor="catalogue-confirm-bulk">
        <input id="catalogue-confirm-bulk" type="checkbox" className="size-4" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        {t("confirmRows")}
      </label>
    </div>
    {!scopeValid && <p role="alert" className="text-sm text-destructive sm:col-span-2">{t("scopeChanged")}</p>}
    {result?.applied === false && <Alert variant="destructive" className="sm:col-span-2"><AlertDescription className="break-words">
      {t("bulkFailed")}
      <ul className="mt-2 list-inside list-disc [overflow-wrap:anywhere]">
        {result.results?.filter((entry) => !entry.ok && entry.error !== "Lot annulé").map((entry) => <li key={entry.id}>
          {rows.find((row) => row.id === entry.id)?.code ?? entry.id} · {entry.error}
        </li>)}
      </ul>
    </AlertDescription></Alert>}
  </CatalogueFormDialog>;
}
