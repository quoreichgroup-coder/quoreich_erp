import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@/lib/locale-format";
import { Download, FileSpreadsheet, Package, Plus, Upload, Warehouse } from "lucide-react";
import { Breadcrumb } from "@/components/Breadcrumb";
import { BulkBar, countSelectedOnPage, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { FilterBar } from "@/components/DataTableControls";
import { ClearGrid, LedgerTable, RIGHT, text, TotalBar, useLedgerPage } from "@/components/ledger-grid";
import { useGrid, type GridColumn } from "@/components/maintenance/common/grid";
import { InventoryItemsImportDialog } from "@/components/InventoryItemsImportDialog";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { ReplenishmentRulesPanel } from "@/components/Replenishment";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BULK_LIMIT, CatalogueBulkDialog } from "@/components/inventory-catalog/CatalogueBulkDialog";
import { CatalogueReadState } from "@/components/inventory-catalog/CatalogueControls";
import { CatalogueDetail } from "@/components/inventory-catalog/CatalogueDetail";
import { decimalValue, ItemCatalogueForm } from "@/components/inventory-catalog/ItemCatalogueForm";
import { WarehouseCatalogueForm } from "@/components/inventory-catalog/WarehouseCatalogueForm";
import { WarehouseBinsPanel } from "@/components/WarehouseBinsPanel";
import { SitesPanel } from "@/components/SitesPanel";
import { StockBatchesPanel } from "@/components/StockBatchesPanel";
import { StockSerialsPanel } from "@/components/StockSerialsPanel";
import { useInventoryItemCatalog, useWarehouses, type InventoryCatalogueItem, type InventoryWarehouse } from "@/hooks/use-inventory-data";
import { useInventoryCatalogue } from "@/hooks/use-inventory-catalog";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { multiplyDecimalText } from "@/lib/decimal-text";
import { exportTable, type ExportFormat } from "@/lib/table-export";

const formatter = { format: (value: number) => formatNumber(value) };
const lookUpId = (row: { id: string }) => row.id;
const csvText = (value: string | null | undefined) =>
  value && (/^[\s\uFEFF]*[=+@-]/.test(value) || /^[\t\r\n]/.test(value)) ? `'${value}` : value ?? "";

const matching = <T,>(rows: T[], search: string, of: (row: T) => (string | null | undefined)[]) => {
  const q = search.trim().toLowerCase();
  return q ? rows.filter((row) => of(row).some((value) => value?.toLowerCase().includes(q))) : rows;
};

const emptyItems: InventoryCatalogueItem[] = [];
const emptyWarehouses: InventoryWarehouse[] = [];

type OpenDetail = { kind: "item" | "warehouse"; id: string };
type OpenForm = { kind: "item"; item?: InventoryCatalogueItem } | { kind: "warehouse"; warehouse?: InventoryWarehouse };

export default function InventoryMasterData() {
  const tenant = useTenantId();
  const { key: entryKey } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [scope, setScope] = useState<{ tenantId?: string; ignoredEntry?: string }>({ tenantId: tenant.data });
  // Keep the last resolved company through a pending read. Only a real company change invalidates this URL entry.
  if (tenant.data && tenant.data !== scope.tenantId) {
    setScope({ tenantId: tenant.data, ignoredEntry: scope.tenantId ? entryKey : undefined });
  }
  const ignoreLink = scope.ignoredEntry === entryKey;
  useEffect(() => {
    if (!ignoreLink || (!searchParams.has("item") && !searchParams.has("depot"))) return;
    const next = new URLSearchParams(searchParams);
    next.delete("item");
    next.delete("depot");
    setSearchParams(next, { replace: true });
  }, [ignoreLink, searchParams, setSearchParams]);

  return <InventoryMasterDataContent key={tenant.data ?? "no-tenant"} allowLink={Boolean(tenant.data) && !ignoreLink}
    pending={tenant.isPending} error={tenant.error} retry={() => void tenant.refetch()} />;
}

function InventoryMasterDataContent({ allowLink, pending, error, retry }: {
  allowLink: boolean; pending?: boolean; error?: unknown; retry: () => void;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  useTranslation(["inventory", "maintenance"]);
  const itemsQuery = useInventoryItemCatalog();
  const warehousesQuery = useWarehouses();
  const catalogueQuery = useInventoryCatalogue();
  const currency = useTenantInfo().data?.currency;
  const catalogue = catalogueQuery.isSuccess ? catalogueQuery.data : undefined;
  const items = itemsQuery.data ?? emptyItems;
  const warehouses = warehousesQuery.data ?? emptyWarehouses;
  const { data: access } = useMyAccess();
  const canMove = catalogueQuery.isSuccess && (access?.permissions ?? []).includes("inventory.move");
  const canEdit = catalogue?.permissions["inventory.manage_catalog"] === true;
  const canExport = catalogue?.permissions["inventory.export"] === true;
  const canImport = canEdit && catalogue?.permissions["inventory.import"];
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = ["warehouses", "sites", "replenishment", "bins", "batches", "serials"].includes(searchParams.get("tab") ?? "") ? searchParams.get("tab")! : "items";
  const [detail, setDetail] = useState<OpenDetail | null>(null);
  const [form, setForm] = useState<OpenForm | null>(null);
  const [bulk, setBulk] = useState<InventoryCatalogueItem[] | null>(null);
  const [result, setResult] = useState("");
  const [importState, setImportState] = useState<"unused" | "open" | "closed">("unused");
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const formTrigger = useRef<HTMLElement | null>(null);
  const bulkTrigger = useRef<HTMLElement | null>(null);
  const itemSection = useRef<HTMLDivElement>(null);
  const importTrigger = useRef<HTMLButtonElement>(null);

  const itemRows = useMemo(() => {
    const depots = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.code]));
    return items.map((item) => {
      const quantity = Number(decimalValue(item, "quantity_on_hand"));
      const average = Number(decimalValue(item, "average_cost"));
      return { ...item, quantity, average, value: Math.round(quantity * average * 100) / 100,
        typeLabel: t(`typeValue.${item.item_type ?? "stock"}`), depot: depots.get(item.default_warehouse_id ?? "") ?? "",
        alert: Number(item.reorder_level) > 0 && quantity <= Number(item.reorder_level) };
    });
  }, [items, warehouses, t]);

  const [search, setSearch] = useState("");
  const [depotSearch, setDepotSearch] = useState("");
  const foundItems = useMemo(() => matching(itemRows, search, (row) => [row.code, row.name, row.category, row.external_id]), [itemRows, search]);
  const foundDepots = useMemo(() => matching(warehouses, depotSearch, (row) => [row.code, row.name, row.address]), [warehouses, depotSearch]);
  const selection = useSelection<typeof itemRows[number]>(foundItems, lookUpId);
  const selectedIds = new Set(selection.chosen.map(lookUpId));
  const canSelect = canEdit || canExport;
  const ready = itemsQuery.isSuccess && !itemsQuery.isFetching && warehousesQuery.isSuccess;
  const relevantDetail = detail ?? (allowLink && tab === "warehouses" && searchParams.get("depot") ? { kind: "warehouse", id: searchParams.get("depot")! }
    : allowLink && tab === "items" && searchParams.get("item") ? { kind: "item", id: searchParams.get("item")! } : null);
  const item = relevantDetail?.kind === "item" ? items.find((entry) => entry.id === relevantDetail.id) : undefined;
  const warehouse = relevantDetail?.kind === "warehouse" ? warehouses.find((entry) => entry.id === relevantDetail.id) : undefined;
  const detailQuery = relevantDetail?.kind === "item" ? itemsQuery : warehousesQuery;

  function closeDetail() {
    if (!detail || !detailTrigger.current?.isConnected) {
      detailTrigger.current = tabList.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]') ?? null;
    }
    setDetail(null);
    if (searchParams.has("item") || searchParams.has("depot")) {
      setSearchParams((current) => { current.delete("item"); current.delete("depot"); return current; }, { replace: true });
    }
  }

  function startForm(button: HTMLElement, next: OpenForm) {
    formTrigger.current = button;
    setForm(next);
  }

  function saveResult() { setForm(null); setResult(t("saved")); }
  function exportItems(format: ExportFormat, selected = false) {
    if (!canExport || !ready) return;
    const dataset = selected ? selection.chosen : itemGrid.rows;
    if (!dataset.length) return;
    const safe = format === "csv" ? csvText : (value: string | null | undefined) => value ?? "";
    const rows = dataset.map((row) => {
      const stock = decimalValue(row, "quantity_on_hand");
      const average = decimalValue(row, "average_cost");
      const storedSale = decimalValue(row, "selling_price");
      const hasConfirmedPrice = Boolean(row.sales_price_currency && storedSale !== "");
      return {
        code: safe(row.code), name: safe(row.name), category: safe(row.category), unit: safe(row.unit), type: row.typeLabel,
        depot: safe(row.depot), external: safe(row.external_id), procurement: row.procurement_mode ?? "",
        uses: safe(row.usage_tags?.join("\n")), stock, average, value: multiplyDecimalText(stock, average, 2),
        reorder: decimalValue(row, "reorder_level"), safety: decimalValue(row, "safety_stock"), max: decimalValue(row, "max_stock"),
        sale: hasConfirmedPrice ? storedSale : "", salesCurrency: hasConfirmedPrice ? row.sales_price_currency : "",
        historicalSale: !hasConfirmedPrice && /[1-9]/.test(storedSale) ? storedSale : "",
        saleState: t(hasConfirmedPrice ? "confirmed" : "unconfirmed"),
        reference: decimalValue(row, "unit_cost"), status: row.status,
      };
    });
    const labels = { code: "code", name: "name", category: "category", unit: "unit", type: "type", depot: "defaultDepot", external: "external",
      procurement: "procurement", uses: "uses", stock: "quantity", average: "average", value: "value",
      reorder: "reorder_level", safety: "safety_stock", max: "max_stock", sale: "salePrice", salesCurrency: "currency",
      historicalSale: "historicalSale", saleState: "saleState", reference: "referencePrice", status: "status" } as const;
    exportTable(format, rows, Object.entries(labels).map(([key, label]) => ({ key: key as keyof typeof labels, header: t(label) })),
      selected ? "articles-selection" : "articles", selected ? t("selectedItems") : t("items"));
  }

  function exportDepots(format: ExportFormat) {
    if (!canExport || !warehousesQuery.isSuccess) return;
    const safe = format === "csv" ? csvText : (value: string | null | undefined) => value ?? "";
    const rows = depotGrid.rows.map((row) => ({ code: safe(row.code), name: safe(row.name), address: safe(row.address),
      purpose: t(`purposeValue.${row.purpose || "stock"}`), status: row.status }));
    exportTable(format, rows, (["code", "name", "address", "purpose", "status"] as const).map((key) => ({ key, header: t(key) })), "depots", t("depots"));
  }

  const statusLabel = (status: string | null, alert = false) => t(status === "inactive" ? "inactive" : alert ? "lowStock" : "active");
  const statusBadge = (status: string | null, alert = false) => <StatusBadge
    status={status === "inactive" ? "neutral" : alert ? "warning" : "success"} label={statusLabel(status, alert)} />;
  const opener = (kind: OpenDetail["kind"], row: { id: string; code: string }) => <Button data-detail-opener={row.id} variant="link" size="sm"
    className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left [overflow-wrap:anywhere] md:min-h-9 md:whitespace-nowrap"
    aria-label={t(kind === "item" ? "openItem" : "openDepot", { code: row.code })} onClick={(event) => {
      event.stopPropagation(); detailTrigger.current = event.currentTarget; setDetail({ kind, id: row.id });
    }}>{row.code}</Button>;
  type ItemRow = typeof itemRows[number];
  // Un service ou un article non stocké n'a ni quantité, ni coût moyen, ni valeur.
  const stockFigure = (key: "quantity" | "average" | "value", unit = false): GridColumn<ItemRow> => ({ key, label: t(key), ...RIGHT,
    text: (row) => (row.item_type === "stock" ? formatter.format(row[key]) : null), sort: (row) => (row.item_type === "stock" ? row[key] : null),
    cell: (row) => (row.item_type === "stock" ? `${formatter.format(row[key])}${unit ? ` ${row.unit ?? ""}` : ""}` : "—") });
  const itemGrid = useGrid<ItemRow>("stock-items", [
    ...(canSelect ? [{ key: "select", label: t("selection"), kind: "selection" as const, pin: "start" as const,
      render: (row: ItemRow) => <SelectCell sel={selection} id={row.id} label={t("selectItem", { code: row.code })} /> }] : []),
    { key: "code", label: t("code"), kind: "primary", text: (row) => row.code, cell: (row) => opener("item", row) },
    text("name", t("name"), (row) => row.name, { wide: true, cellClassName: "font-medium [overflow-wrap:anywhere] md:min-w-32" }),
    text("category", t("category"), (row) => row.category, { filter: "values", cellClassName: "[overflow-wrap:anywhere]" }),
    text("type", t("type"), (row) => row.typeLabel, { filter: "values" }),
    stockFigure("quantity", true), stockFigure("average"), stockFigure("value"),
    { key: "reorder_level", label: t("reorder_level"), ...RIGHT, text: (row) => (row.reorder_level == null ? null : formatter.format(Number(row.reorder_level))),
      sort: (row) => (row.reorder_level == null ? null : Number(row.reorder_level)), cell: (row) => (row.reorder_level == null ? "—" : formatter.format(Number(row.reorder_level))) },
    text("status", t("status"), (row) => statusLabel(row.status, row.alert), { filter: "values", cell: (row) => statusBadge(row.status, row.alert) }),
  ], foundItems);
  const depotGrid = useGrid<InventoryWarehouse>("stock-warehouses", [
    { key: "code", label: t("code"), kind: "primary", text: (row) => row.code, cell: (row) => opener("warehouse", row) },
    text("name", t("name"), (row) => `${row.name}${row.is_default ? ` · ${t("default")}` : ""}`, { wide: true, cellClassName: "font-medium [overflow-wrap:anywhere] md:min-w-32" }),
    text("address", t("address"), (row) => row.address, { wide: true, cellClassName: "[overflow-wrap:anywhere]" }),
    text("purpose", t("purpose"), (row) => t(`purposeValue.${row.purpose || "stock"}`), { filter: "values" }),
    text("status", t("status"), (row) => statusLabel(row.status), { filter: "values", cell: (row) => statusBadge(row.status) }),
  ], foundDepots);
  const itemPage = useLedgerPage(itemGrid, search);
  const depotPage = useLedgerPage(depotGrid, depotSearch);
  const pageIds = itemPage.rows.map(lookUpId);
  const pageSelected = countSelectedOnPage(selectedIds, pageIds);
  // Un article masqué par la recherche ou un filtre ne reste pas dans une action groupée.
  const { clear: clearSelection } = selection, view = `${itemGrid.filterKey}|${search}`;
  useEffect(() => { clearSelection(); }, [view, clearSelection]);
  const openRow = (kind: OpenDetail["kind"], id: string) => {
    detailTrigger.current = document.querySelector<HTMLButtonElement>(`[data-detail-opener="${CSS.escape(id)}"]`);
    setDetail({ kind, id });
  };
  const exportDisabled = tab === "warehouses" ? !warehousesQuery.isSuccess || !depotGrid.rows.length : !ready || !itemGrid.rows.length;
  const canEditDetail = relevantDetail?.kind === "item" ? canEdit && warehousesQuery.isSuccess : canMove;
  const go = (value: string) => {
    setDetail(null);
    setBulk(null);
    setForm(null);
    selection.clear();
    setSearchParams((params) => {
      params.set("tab", value); params.delete("item"); params.delete("depot"); return params;
    }, { replace: true });
  };
  return <PageShell>
    <Breadcrumb items={[{ label: t("stock") }, { label: t("stockManagement"), href: "/inventory" }, { label: t("masterData") }]} />
    <PageHeader className="mb-4" title={t("pageTitle")} description={t("itemFormHint")} actions={<>
      {canEdit && tab === "items" && <Button size="sm" disabled={!warehousesQuery.isSuccess} onClick={(event) => startForm(event.currentTarget, { kind: "item" })}><Plus aria-hidden />{t("newItem")}</Button>}
      {canImport && tab === "items" && <Button ref={importTrigger} size="sm" variant="outline" onClick={() => setImportState("open")}><Upload aria-hidden />{t("import")}</Button>}
      {canMove && tab === "warehouses" && <Button size="sm" onClick={(event) => startForm(event.currentTarget, { kind: "warehouse" })}><Plus aria-hidden />{t("newDepot")}</Button>}
      {canExport && !["sites", "replenishment", "bins", "batches", "serials"].includes(tab) && (["csv", "xlsx", "pdf"] as const).map((format) => {
        const Icon = format === "csv" ? Download : FileSpreadsheet;
        return <Button key={format} size="sm" variant="outline" data-testid={format === "csv" ? "btn-export-csv" : undefined}
          disabled={exportDisabled} onClick={() => tab === "warehouses" ? exportDepots(format) : exportItems(format)}>
          <Icon aria-hidden />{t(`export.${format}`)}
        </Button>;
      })}
    </>} />
    {result && <p role="status" className="mb-3 text-sm text-muted-foreground">{result}</p>}
    <CatalogueReadState pending={pending} error={error} onRetry={retry} />
    {!["sites", "replenishment", "bins", "batches", "serials"].includes(tab) && <CatalogueReadState pending={catalogueQuery.isPending && !pending} error={catalogueQuery.error}
      onRetry={() => void catalogueQuery.refetch()} />}
    <Tabs value={tab} onValueChange={go}>
      <TabsList ref={tabList} className="mb-4 h-auto max-w-full flex-wrap justify-start">
        <TabsTrigger value="items"><Package className="mr-1 size-4" aria-hidden />{t("items")} ({items.length})</TabsTrigger>
        <TabsTrigger value="warehouses"><Warehouse className="mr-1 size-4" aria-hidden />{t("depots")} ({warehouses.length})</TabsTrigger>
        <TabsTrigger value="replenishment">{t("replenishment")}</TabsTrigger>
        <TabsTrigger value="sites">{t("sites")}</TabsTrigger>
        <TabsTrigger value="bins">{t("bins")}</TabsTrigger>
        <TabsTrigger value="batches">{t("batches")}</TabsTrigger>
        <TabsTrigger value="serials">{t("serials")}</TabsTrigger>
      </TabsList>
      <TabsContent value="items" ref={itemSection}>
        <CatalogueReadState pending={itemsQuery.isPending} error={itemsQuery.error} onRetry={() => void itemsQuery.refetch()} />
        <CatalogueReadState error={warehousesQuery.error} onRetry={() => void warehousesQuery.refetch()} />
        <Card><CardContent className="p-0">
          <FilterBar search={search} onSearch={setSearch} filters={{}} onFilter={() => undefined} onClear={() => setSearch("")}
            filterConfigs={[]} activeCount={0} searchPlaceholder={t("searchItems")} />
          {canSelect && <BulkBar count={selection.chosen.length} onClear={selection.clear}>
            {pageSelected > 0 && pageSelected < pageIds.length &&
              <span role="status">{t("partial")}</span>}
            {canEdit && <Button size="sm" variant="outline" disabled={!ready || selection.chosen.length > BULK_LIMIT}
              onClick={(event) => { bulkTrigger.current = event.currentTarget; setBulk(selection.chosen); }}>{t("bulkTitle")}</Button>}
            {canExport && <Button size="sm" variant="outline" disabled={!ready} onClick={() => exportItems("csv", true)}>{t("exportSelected")}</Button>}
            {selection.chosen.length > BULK_LIMIT && <span>{t("bulkLimit", { count: BULK_LIMIT })}</span>}
          </BulkBar>}
          {itemsQuery.isSuccess && <>
            <div className="flex justify-end px-4 empty:hidden"><ClearGrid grid={itemGrid} /></div>
            <LedgerTable grid={itemGrid} page={itemPage} label={t("items")} rowKey={lookUpId} rowTestId="item-row" onRow={(row) => openRow("item", row.id)} empty={t("noItems")}
              heads={canSelect ? { select: <SelectAllHead sel={selection} pageIds={pageIds} label={t("selectPage")} /> } : undefined} />
            {itemGrid.rows.length > 0 && <TotalBar testId="stock-items-total" label={`${t("items")} : ${itemGrid.rows.length}`}
              values={[[t("value"), `${formatter.format(Math.round(itemGrid.rows.reduce((sum, row) => sum + (row.item_type === "stock" ? row.value : 0), 0) * 100) / 100)} ${currency ?? ""}`]]} />}
          </>}
        </CardContent></Card>
      </TabsContent>
      <TabsContent value="warehouses">
        <CatalogueReadState pending={warehousesQuery.isPending} error={warehousesQuery.error} onRetry={() => void warehousesQuery.refetch()} />
        <Card><CardContent className="p-0">
          <FilterBar search={depotSearch} onSearch={setDepotSearch} filters={{}} onFilter={() => undefined} onClear={() => setDepotSearch("")}
            filterConfigs={[]} activeCount={0} searchPlaceholder={t("searchDepots")} />
          {warehousesQuery.isSuccess && <>
            <div className="flex justify-end px-4 empty:hidden"><ClearGrid grid={depotGrid} /></div>
            <LedgerTable grid={depotGrid} page={depotPage} label={t("depots")} rowKey={lookUpId} rowTestId="warehouse-row" onRow={(row) => openRow("warehouse", row.id)} empty={t("noDepots")} />
          </>}
        </CardContent></Card>
      </TabsContent>
      <TabsContent value="replenishment"><Card><CardContent className="p-4"><ReplenishmentRulesPanel /></CardContent></Card></TabsContent>
      <TabsContent value="sites"><Card><CardContent className="p-4"><SitesPanel /></CardContent></Card></TabsContent>
      <TabsContent value="bins"><Card><CardContent className="p-4"><WarehouseBinsPanel /></CardContent></Card></TabsContent>
      <TabsContent value="batches"><Card><CardContent className="p-4"><StockBatchesPanel /></CardContent></Card></TabsContent>
      <TabsContent value="serials"><Card><CardContent className="p-4"><StockSerialsPanel /></CardContent></Card></TabsContent>
    </Tabs>
    {relevantDetail && <CatalogueDetail items={items} navigate={setDetail} detail={relevantDetail} item={item} warehouse={warehouse} catalogue={catalogue}
      warehouses={warehouses} pending={detailQuery.isPending} error={detailQuery.error} currency={currency} onRetry={() => void detailQuery.refetch()}
      trigger={detailTrigger} onClose={closeDetail} onEdit={canEditDetail ? (button) => startForm(button, relevantDetail.kind === "item" ? { kind: "item", item } : { kind: "warehouse", warehouse }) : undefined} />}
    {form?.kind === "item" && canEdit && catalogue && <ItemCatalogueForm companyCurrency={currency} item={form.item} catalogue={catalogue} warehouses={warehouses}
      trigger={formTrigger} onClose={() => setForm(null)} onSaved={saveResult} />}
    {form?.kind === "warehouse" && canMove && <WarehouseCatalogueForm warehouse={form.warehouse}
      trigger={formTrigger} onClose={() => setForm(null)} onSaved={saveResult} />}
    {tab === "items" && bulk && canEdit && catalogue && <CatalogueBulkDialog companyCurrency={currency} warehouses={warehouses} rows={bulk} catalogue={catalogue} trigger={bulkTrigger}
      scopeValid={ready && bulk.length === selectedIds.size && bulk.every((row) => selectedIds.has(row.id))}
      onClose={() => setBulk(null)} onApplied={() => {
        bulkTrigger.current = itemSection.current?.querySelector<HTMLInputElement>("input") ?? null;
        setBulk(null); selection.clear(); setResult(t("bulkSaved", { count: bulk.length }));
      }} />}
    {tab === "items" && canImport && importState !== "unused" && <InventoryItemsImportDialog open={importState === "open"} onClose={() => setImportState("closed")} returnFocusRef={importTrigger} />}
  </PageShell>;
}
