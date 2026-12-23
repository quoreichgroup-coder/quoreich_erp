import { PageHeader } from "@/components/PageHeader";
import { AssetAcquisitionDialog, AssetAcquisitionCancellation } from "@/components/AssetAcquisitionDialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Download, Plus, Lock } from "lucide-react";
import { useTableFeatures } from "@/hooks/use-table-features";
import { SortableHead, FilterBar, PaginationBar } from "@/components/DataTableControls";
import { useAssets, useCreateAsset } from "@/hooks/use-asset-data";
import { useAssetCategoriesV75, useAssetDepreciationEntries } from "@/hooks/use-asset-accounting";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import type { Asset } from "@/hooks/use-asset-read";
import { AssetReadError } from "@/components/AssetReadError";
import { AssetDisposalForm } from "@/components/AssetAccountingPanels";
import { AssetOpeningImportDialog } from "@/components/AssetOpeningImportDialog";
import { AssetLocationField, AssetLocationEditor } from "@/components/AssetLocationField";
import { AssetDepreciationPanel } from "@/components/AssetDepreciationPanel";
import { useMyFixedAssetRoles } from "@/hooks/use-fixed-assets-data";
import { actionTooltip, canDo, maskAmount } from "@/lib/fixed-assets-roles";
import { restoreFocus } from "@/lib/focus-return";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { formatDate, formatNumber, getFormatLocale } from "@/lib/locale-format";

const emptyAssetForm = () => ({
  asset_code: "", name: "", category_id: "", acquisition_date: new Date().toISOString().slice(0, 10),
  acquisition_cost: "", salvage_value: "0", useful_life_months: "60", depreciation_method: "straight_line", location: "",
  in_service_date: "", opening_accumulated: "", opening_date: "",
});

type AssetListRow = Asset & { categoryName: string; locationName: string; acquisitionCost: number; netBookValue: number; accumulatedDepreciation: number; salvageValue: number;
  methodLabel: string; statusLabel: string };
// Libellés des codes de la base : un code inconnu reste affiché tel quel plutôt que masqué.
const STATUS_KEYS: Record<string, string> = { active: "dashboard.status_active", fully_depreciated: "dashboard.status_fully_depreciated",
  disposed: "dashboard.status_disposed", under_maintenance: "dashboard.status_under_maintenance" };
const METHOD_KEYS: Record<string, string> = { straight_line: "master.method_straight_line", declining_balance: "master.method_declining_balance" };

/** Fiche d'immobilisation imprimable : identification, valeurs, amortissements comptabilisés mois par mois. */
function AssetSheetPrint({ asset, currency }: { asset: AssetListRow; currency: string }) {
  const { t } = useTranslation("assets");
  const entriesQuery = useAssetDepreciationEntries(asset.id);
  const { data: entries = [] } = entriesQuery;
  const f = (n: number) => formatNumber(Number(n));
  const base = Number(asset.acquisitionCost) - Number(asset.salvageValue ?? 0);
  if (entriesQuery.isError) return <AssetReadError title={t("master.sheet_entries_unavailable")} query={entriesQuery} />;
  return (
    <DocumentPrintButtons testId="asset-sheet-print" disabled={entriesQuery.isLoading} build={() => ({
      title: t("master.sheet_title"), fileName: `${t("master.sheet_file")}-${asset.asset_code}`, amountInWords: false,
      subtitle: `${asset.asset_code} — ${asset.name} (${currency})`,
      header: [[t("master.code"), asset.asset_code], [t("master.designation"), asset.name], [t("master.category"), asset.categoryName ?? "—"], [t("master.location"), asset.location || "—"],
        [t("master.acquisition_date"), formatDate(asset.acquisition_date)], [t("master.in_service"), formatDate(asset.in_service_date ?? asset.acquisition_date)],
        [t("master.method"), asset.methodLabel], [t("master.useful_life"), t("master.months", { months: asset.useful_life_months })],
        [t("master.opening_takeover"), asset.opening_accumulated ? t("master.amount_as_of", { amount: f(asset.opening_accumulated), date: formatDate(asset.opening_date) }) : "—"], [t("master.status"), asset.statusLabel]],
      columns: [{ label: t("master.col_month") }, { label: t("master.col_nature") }, { label: t("master.col_charge"), align: "right" }, { label: t("master.col_accumulated"), align: "right" }, { label: t("master.nbv"), align: "right" }, { label: t("master.col_entry") }],
      rows: entries.map((e) => [String(e.period_date).slice(0, 7), e.kind === "disposal" ? t("master.disposal_charge") : t("master.monthly_charge"),
        f(e.amount), f(e.accumulated), f(e.net_book_value), e.entry?.piece_number ?? ""]),
      footer: [[t("master.acquisition_cost"), f(asset.acquisitionCost)], [t("master.salvage_value"), f(asset.salvageValue ?? 0)], [t("master.depreciable_base"), f(base)],
        [t("master.accumulated_depreciation"), f(asset.accumulatedDepreciation)], [t("master.net_book_value"), f(asset.netBookValue), true],
        [t("master.remaining"), f(Math.max(0, base - Number(asset.accumulatedDepreciation)))]],
      notes: t("master.sheet_notes"),
      signatures: [t("master.signature_manager"), t("master.signature_accountant")],
    })} />
  );
}

export default function AssetsMasterData() {
  const { data: tenantId } = useTenantId();
  return <AssetsMasterDataContent key={tenantId} />;
}

function AssetsMasterDataContent() {
  const { t } = useTranslation("assets");
  const unknownLocation = t("master.location_unknown");
  const perms = useMyFixedAssetRoles();
  const currency = useTenantCurrency();
  const [searchParams, setSearchParams] = useSearchParams();
  const assetQuery = useAssets();
  const categoryQuery = useAssetCategoriesV75();
  const { data: assets = [] } = assetQuery;
  const { data: categories = [] } = categoryQuery;
  const createAsset = useCreateAsset();
  const canCreate = canDo(perms, "create_asset");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [form, setForm] = useState(emptyAssetForm);
  const createTrigger = useRef<HTMLButtonElement | null>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const isReady = !assetQuery.isLoading && !assetQuery.isError;

  useEffect(() => {
    if (!canCreate || searchParams.get("create") !== "1") return;
    setForm(emptyAssetForm());
    setDialogOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [canCreate, searchParams, setSearchParams]);

  const changeDialogOpen = (open: boolean) => {
    if (createAsset.isPending || (open && !canCreate)) return;
    if (open) setForm(emptyAssetForm());
    setDialogOpen(open);
  };

  const enriched = useMemo(() => assets.map((a): AssetListRow => ({
    ...a, categoryName: a.category?.name || "—", locationName: a.location?.trim() || unknownLocation,
    acquisitionCost: Number(a.acquisition_cost),
    netBookValue: Number(a.net_book_value),
    accumulatedDepreciation: Number(a.accumulated_depreciation),
    salvageValue: Number(a.salvage_value ?? 0),
    methodLabel: METHOD_KEYS[a.depreciation_method] ? t(METHOD_KEYS[a.depreciation_method]) : String(a.depreciation_method ?? "—"),
    statusLabel: STATUS_KEYS[a.status] ? t(STATUS_KEYS[a.status]) : String(a.status ?? "—"),
  })), [assets, unknownLocation, t]);

  const selected = isReady ? enriched.find(asset => asset.id === selectedId) : undefined;
  const showDetail = (id: string, trigger: HTMLButtonElement | null) => {
    detailTrigger.current = trigger;
    setSelectedId(id);
  };

  const allCategories = useMemo(() => [...new Set(enriched.map((a) => a.categoryName))], [enriched]);
  const allStatuses = useMemo(() => [...new Set(enriched.map((a) => a.statusLabel))], [enriched]);
  const allMethods = useMemo(() => [...new Set(enriched.map((a) => a.methodLabel))], [enriched]);
  const allLocations = useMemo(() => [...new Set(enriched.map(a => a.locationName))].sort((a, b) => a.localeCompare(b, getFormatLocale())), [enriched]);

  const table = useTableFeatures({
    data: enriched, pageSize: 15,
    searchableKeys: ["name", "asset_code", "categoryName", "location"],
    filterConfigs: [
      { key: "categoryName", label: t("master.category"), options: allCategories },
      { key: "statusLabel", label: t("master.status"), options: allStatuses },
      { key: "locationName", label: t("master.location"), options: allLocations },
      { key: "methodLabel", label: t("master.method"), options: allMethods },
    ],
  });

  const canExport = canDo(perms, "export") && isReady && table.processedData.length > 0;
  const handleExport = (f: ExportFormat = "csv") => {
    if (!canExport) return;
    // Montants exportés en nombres, au centime ; masqués sans le droit de lecture des montants.
    const exportAmount = (v: number | string | null | undefined) => !canDo(perms, "view_sensitive") ? "•••••" : v == null || v === "" ? "" : Number(v);
    exportTable(f,
      table.processedData.map((a) => ({
        Code: a.asset_code, Nom: a.name, Catégorie: a.categoryName, Localisation: a.location || "",
        Méthode: a.methodLabel, Acquisition: a.acquisition_date,
        Coût: exportAmount(a.acquisitionCost), VNC: exportAmount(a.netBookValue), Cumul: exportAmount(a.accumulatedDepreciation), Statut: a.statusLabel,
      })),
      [
        { key: "Code", header: t("master.code") }, { key: "Nom", header: t("master.name") },
        { key: "Catégorie", header: t("master.category") }, { key: "Localisation", header: t("master.location") },
        { key: "Méthode", header: t("master.method") }, { key: "Acquisition", header: t("master.acquisition_date") },
        { key: "Coût", header: t("master.col_cost_currency", { currency }) }, { key: "VNC", header: t("master.col_nbv_currency", { currency }) },
        { key: "Cumul", header: t("master.col_accumulated_currency", { currency }) }, { key: "Statut", header: t("master.status") },
      ],
      `${t("master.export_file")}-${new Date().toISOString().slice(0, 10)}`,
    );
  };

  const handleCreate = () => {
    if (!canCreate || createAsset.isPending) return;
    const name = form.name.trim();
    const cost = Number(form.acquisition_cost);
    if (!name || !Number.isFinite(cost) || cost <= 0) {
      toast.error(t("master.error_name_cost"));
      return;
    }
    if (Number(form.opening_accumulated) > 0 && !form.opening_date) {
      toast.error(t("master.error_opening_date"));
      return;
    }
    createAsset.mutate({
      asset_code: form.asset_code.trim() || undefined,
      name, category_id: form.category_id || undefined,
      acquisition_date: form.acquisition_date, acquisition_cost: cost,
      salvage_value: form.salvage_value ? Number(form.salvage_value) : undefined,
      useful_life_months: form.useful_life_months ? Number(form.useful_life_months) : undefined,
      depreciation_method: form.depreciation_method,
      location: form.location.trim() || undefined,
      in_service_date: form.in_service_date || undefined,
      opening_accumulated: form.opening_accumulated ? Number(form.opening_accumulated) : undefined,
      opening_date: form.opening_date || undefined,
    }, {
      onSuccess: () => { setDialogOpen(false); },
    });
  };

  const exportTooltip = actionTooltip(perms, "export", t("master.tip_export"));
  const createTooltip = actionTooltip(perms, "create_asset", t("master.tip_create"));

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("master.crumb_finance") }, { label: t("master.crumb_assets"), href: "/assets" }, { label: t("master.crumb_master_data") }]} />
      <GuidanceBanner title={t("master.banner_title")} description={t("master.banner_description")} />

      <PageHeader title={t("master.title")} actions={<div className="flex flex-wrap gap-2">
          <AssetAcquisitionDialog primary disabled={!canCreate || !canDo(perms, "view_sensitive")} />
          <Button size="sm" variant="outline" disabled={!canCreate || categoryQuery.isLoading || categoryQuery.isError} onClick={() => setImportOpen(true)}>{t("master.import_csv")}</Button>
          <Dialog open={canCreate && dialogOpen} onOpenChange={changeDialogOpen}>
            <DialogTrigger asChild>
              <Button ref={createTrigger} size="sm" variant="outline" className="gap-1.5"
                disabled={!canCreate}
                aria-label={createTooltip} title={createTooltip}>
                {canCreate ? <Plus className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                {t("master.new_asset")}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg" returnFocusRef={createTrigger}>
              <DialogHeader>
                <DialogTitle>{t("master.dialog_title")}</DialogTitle>
                <DialogDescription>{t("master.dialog_description")}</DialogDescription>
              </DialogHeader>
              <form className="space-y-4" onSubmit={event => { event.preventDefault(); handleCreate(); }}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm [&>div]:min-w-0">
                <div><Label className="text-xs" htmlFor="as-code">{t("master.code")}</Label><Input id="as-code" value={form.asset_code} placeholder={t("master.auto_code")} onChange={(e) => setForm({ ...form, asset_code: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-name">{t("master.name_required")}</Label><Input id="as-name" value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                <div className="col-span-1 sm:col-span-2">
                  <Label className="text-xs" htmlFor="as-category">{t("master.category")}</Label>
                  <Select value={form.category_id} disabled={categoryQuery.isLoading || categoryQuery.isError} onValueChange={(id) => {
                    const category = categories.find(item => item.id === id);
                    setForm(current => ({ ...current, category_id: category?.id ?? "",
                      useful_life_months: category?.useful_life_years ? String(category.useful_life_years * 12) : "60",
                      depreciation_method: category?.depreciation_method === "declining_balance" ? "declining_balance" : "straight_line",
                    }));
                  }}>
                    <SelectTrigger id="as-category"><SelectValue placeholder={t("master.choose")} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("master.no_category")}</SelectItem>
                      {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {categoryQuery.isError && <AssetReadError title={t("master.categories_unavailable")} query={categoryQuery} />}
                </div>
                <div><Label className="text-xs" htmlFor="as-date">{t("master.acquisition_date")}</Label><Input id="as-date" type="date" required value={form.acquisition_date} onChange={(e) => setForm({ ...form, acquisition_date: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-cost">{t("master.cost_required", { currency })}</Label><Input id="as-cost" type="number" min="0.01" step="0.01" required value={form.acquisition_cost} onChange={(e) => setForm({ ...form, acquisition_cost: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-salvage">{t("master.salvage_value")}</Label><Input id="as-salvage" type="number" min="0" step="0.01" value={form.salvage_value} onChange={(e) => setForm({ ...form, salvage_value: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-life">{t("master.life_months")}</Label><Input id="as-life" type="number" min="1" value={form.useful_life_months} onChange={(e) => setForm({ ...form, useful_life_months: e.target.value })} /></div>
                <div className="col-span-1 sm:col-span-2">
                  <Label className="text-xs" htmlFor="as-method">{t("master.method")}</Label>
                  <Select value={form.depreciation_method} onValueChange={(v) => setForm({ ...form, depreciation_method: v })}>
                    <SelectTrigger id="as-method"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="straight_line">{t("master.method_straight_line")}</SelectItem>
                      <SelectItem value="declining_balance">{t("master.method_declining_balance")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div><Label className="text-xs" htmlFor="as-in-service">{t("master.in_service")}</Label><Input id="as-in-service" type="date" value={form.in_service_date ?? ""} onChange={(e) => setForm({ ...form, in_service_date: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-opening">{t("master.opening_accumulated")}</Label><Input id="as-opening" type="number" min="0" step="0.01" value={form.opening_accumulated} placeholder="0" onChange={(e) => setForm({ ...form, opening_accumulated: e.target.value })} /></div>
                <div className="col-span-1 sm:col-span-2"><Label className="text-xs" htmlFor="as-opening-date">{t("master.opening_date")}</Label><Input id="as-opening-date" type="date" required={Number(form.opening_accumulated) > 0} value={form.opening_date ?? ""} onChange={(e) => setForm({ ...form, opening_date: e.target.value })} /></div>
                <div className="col-span-1 sm:col-span-2 min-w-0"><AssetLocationField id="as-location" value={form.location} onChange={location => setForm({ ...form, location })} /></div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={createAsset.isPending} onClick={() => changeDialogOpen(false)}>{t("common:actions.cancel")}</Button>
                <Button type="submit" disabled={createAsset.isPending || Boolean(form.category_id && categoryQuery.isError)}>{t("common:actions.save")}</Button>
              </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
          <ExportMenu size="sm" variant="outline" className="gap-1.5"
            disabled={!canExport}
            onPick={(f) => void handleExport(f)}
            aria-label={exportTooltip} title={exportTooltip}>
            {canDo(perms, "export") ? <Download className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {t("master.export_csv")}
          </ExportMenu>
        </div>} />
      <AssetOpeningImportDialog open={importOpen} onOpenChange={setImportOpen} categories={categories} existingCodes={assets.map(asset => asset.asset_code)} canCreate={canCreate} />

      {assetQuery.isError ? <AssetReadError title={t("master.register_unavailable")} query={assetQuery} /> : assetQuery.isLoading ? (
        <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : (
        <Card className="border-border"><CardContent className="p-0">
          <FilterBar search={table.search} onSearch={table.setSearch} filters={table.filters} onFilter={table.setFilter} onClear={table.clearFilters} filterConfigs={table.filterConfigs} activeCount={table.activeFilterCount} searchPlaceholder={t("master.search")} />
          <Table aria-label={t("master.table_label")}>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <SortableHead label={t("master.code")} sortKey="asset_code" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label={t("master.name")} sortKey="name" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label={t("master.category")} sortKey="categoryName" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label={t("master.location")} sortKey="location" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label={t("master.method")} sortKey="depreciation_method" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label={t("master.cost")} sortKey="acquisitionCost" sort={table.sort} onSort={table.toggleSort} className="text-right" />
                <SortableHead label={t("master.nbv")} sortKey="netBookValue" sort={table.sort} onSort={table.toggleSort} className="text-right" />
                <SortableHead label={t("master.status")} sortKey="status" sort={table.sort} onSort={table.toggleSort} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.pagedData.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground text-sm">{t("master.empty")}</TableCell></TableRow>
              ) : table.pagedData.map((a) => (
                <TableRow key={a.id} data-testid="asset-row" className="text-xs cursor-pointer hover:bg-muted/20" onClick={event => showDetail(a.id, event.currentTarget.querySelector("button"))}>
                  <TableCell className="font-mono text-primary"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); showDetail(a.id, event.currentTarget); }}>{a.asset_code}</Button></TableCell>
                  <TableCell className="font-medium max-w-[180px] truncate">{a.name}</TableCell>
                  <TableCell className="text-muted-foreground">{a.categoryName}</TableCell>
                  <TableCell className="text-muted-foreground">{a.location || "—"}</TableCell>
                  <TableCell><Badge variant="outline" className="text-[10px]">{a.methodLabel}</Badge></TableCell>
                  <TableCell className="text-right font-mono">{maskAmount(perms, a.acquisitionCost)}</TableCell>
                  <TableCell className="text-right font-mono font-medium">{maskAmount(perms, a.netBookValue)}</TableCell>
                  <TableCell>
                    <Badge variant={a.status === "active" ? "default" : a.status === "fully_depreciated" ? "outline" : "destructive"} className="text-[10px]">{a.statusLabel}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={table.pageSize} onPageChange={table.setPage} />
        </CardContent></Card>
      )}

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelectedId(undefined)}>
        <SheetContent className="w-full max-w-full min-w-0 p-4 sm:max-w-[640px] sm:p-6" onCloseAutoFocus={event => {
          if (restoreFocus(detailTrigger.current, null)) event.preventDefault();
        }}>
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle className="pr-6 break-words text-sm">{selected.asset_code} — {selected.name}</SheetTitle>
                <SheetDescription>{t("master.sheet_description")}</SheetDescription>
              </SheetHeader>
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs [&>div]:min-w-0 [&>div]:break-words">
                  {[
                    [t("master.category"), selected.categoryName],
                    [t("master.method"), selected.methodLabel],
                    [t("master.useful_life"), t("master.months", { months: selected.useful_life_months })],
                    [t("master.acquisition_date_short"), formatDate(selected.acquisition_date)],
                    [t("master.status"), selected.statusLabel],
                  ].map(([l, v]) => (
                    <div key={l as string}><div className="text-muted-foreground">{l}</div><div className="font-medium">{v}</div></div>
                  ))}
                </div>
                <Separator />
                <AssetLocationEditor asset={selected} canEdit={canDo(perms, "edit_asset")} />
                <AssetDepreciationPanel key={selected.id} asset={selected} currency={currency} canViewAmounts={canDo(perms, "view_sensitive")} />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs [&>div]:min-w-0 [&>div]:break-words">
                  <div><div className="text-muted-foreground">{t("master.acquisition_cost")}</div><div className="font-mono font-bold">{maskAmount(perms, selected.acquisitionCost)} {currency}</div></div>
                  <div><div className="text-muted-foreground">{t("master.net_book_value")}</div><div className="font-mono font-bold text-primary">{maskAmount(perms, selected.netBookValue)} {currency}</div></div>
                </div>
                {canDo(perms, "view_sensitive") && selected.acquisitionCost - selected.salvageValue > 0 && (
                  <Progress value={(selected.accumulatedDepreciation / (selected.acquisitionCost - selected.salvageValue)) * 100} className="h-2" />
                )}
                {canDo(perms, "export") && canDo(perms, "view_sensitive") && <AssetSheetPrint asset={selected} currency={currency} />}
                <AssetDisposalForm asset={selected} onDone={() => setSelectedId(undefined)} />
                <AssetAcquisitionCancellation asset={selected} disabled={!canCreate} onDone={() => setSelectedId(undefined)} />
                <Attachments docType="asset" docId={selected.id} compact />
              </div>
              <SheetFooter className="mt-4 text-xs text-muted-foreground">
                {!canDo(perms, "edit_asset") && <span className="flex items-center gap-1"><Lock className="w-3 h-3" /> {t("master.edit_locked")}</span>}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}
