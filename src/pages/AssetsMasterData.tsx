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

const emptyAssetForm = () => ({
  asset_code: "", name: "", category_id: "", acquisition_date: new Date().toISOString().slice(0, 10),
  acquisition_cost: "", salvage_value: "0", useful_life_months: "60", depreciation_method: "straight_line", location: "",
  in_service_date: "", opening_accumulated: "", opening_date: "",
});

type AssetListRow = Asset & { categoryName: string; locationName: string; acquisitionCost: number; netBookValue: number; accumulatedDepreciation: number; salvageValue: number };

/** Fiche d'immobilisation imprimable : identification, valeurs, amortissements comptabilisés mois par mois. */
function AssetSheetPrint({ asset, currency }: { asset: AssetListRow; currency: string }) {
  const entriesQuery = useAssetDepreciationEntries(asset.id);
  const { data: entries = [] } = entriesQuery;
  const f = (n: number) => Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  const base = Number(asset.acquisitionCost) - Number(asset.salvageValue ?? 0);
  if (entriesQuery.isError) return <AssetReadError title="Dotations de la fiche indisponibles" query={entriesQuery} />;
  return (
    <DocumentPrintButtons testId="asset-sheet-print" disabled={entriesQuery.isLoading} build={() => ({
      title: "Fiche d'immobilisation", fileName: `fiche-immobilisation-${asset.asset_code}`, amountInWords: false,
      subtitle: `${asset.asset_code} — ${asset.name} (${currency})`,
      header: [["Code", asset.asset_code], ["Désignation", asset.name], ["Catégorie", asset.categoryName ?? "—"], ["Localisation", asset.location || "—"],
        ["Date d'acquisition", asset.acquisition_date ?? "—"], ["Mise en service", asset.in_service_date ?? asset.acquisition_date ?? "—"],
        ["Méthode", asset.depreciation_method === "declining_balance" ? "Dégressif" : "Linéaire"], ["Durée d'usage", `${asset.useful_life_months} mois`],
        ["Reprise (cumul à l'ouverture)", asset.opening_accumulated ? `${f(asset.opening_accumulated)} au ${asset.opening_date ?? "—"}` : "—"], ["Statut", String(asset.status)]],
      columns: [{ label: "Mois" }, { label: "Nature" }, { label: "Dotation", align: "right" }, { label: "Cumul", align: "right" }, { label: "VNC", align: "right" }, { label: "Pièce" }],
      rows: entries.map((e) => [String(e.period_date).slice(0, 7), e.kind === "disposal" ? "Dotation de sortie" : "Dotation mensuelle",
        f(e.amount), f(e.accumulated), f(e.net_book_value), e.entry?.piece_number ?? ""]),
      footer: [["Coût d'acquisition", f(asset.acquisitionCost)], ["Valeur résiduelle", f(asset.salvageValue ?? 0)], ["Base amortissable", f(base)],
        ["Amortissements cumulés", f(asset.accumulatedDepreciation)], ["Valeur nette comptable", f(asset.netBookValue), true],
        ["Reste à amortir", f(Math.max(0, base - Number(asset.accumulatedDepreciation)))]],
      notes: "Dotations enregistrées dans le registre des immobilisations.",
      signatures: ["Responsable des immobilisations", "Comptable"],
    })} />
  );
}

export default function AssetsMasterData() {
  const { data: tenantId } = useTenantId();
  return <AssetsMasterDataContent key={tenantId} />;
}

function AssetsMasterDataContent() {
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
    ...a, categoryName: a.category?.name || "—", locationName: a.location?.trim() || "Non renseignée",
    acquisitionCost: Number(a.acquisition_cost),
    netBookValue: Number(a.net_book_value),
    accumulatedDepreciation: Number(a.accumulated_depreciation),
    salvageValue: Number(a.salvage_value ?? 0),
  })), [assets]);

  const selected = isReady ? enriched.find(asset => asset.id === selectedId) : undefined;
  const showDetail = (id: string, trigger: HTMLButtonElement | null) => {
    detailTrigger.current = trigger;
    setSelectedId(id);
  };

  const allCategories = useMemo(() => [...new Set(enriched.map((a) => a.categoryName))], [enriched]);
  const allStatuses = useMemo(() => [...new Set(enriched.map((a) => a.status))], [enriched]);
  const allLocations = useMemo(() => [...new Set(enriched.map(a => a.locationName))].sort((a, b) => a.localeCompare(b, "fr")), [enriched]);

  const table = useTableFeatures({
    data: enriched, pageSize: 15,
    searchableKeys: ["name", "asset_code", "categoryName", "location"],
    filterConfigs: [
      { key: "categoryName", label: "Catégorie", options: allCategories },
      { key: "status", label: "Statut", options: allStatuses },
      { key: "locationName", label: "Localisation", options: allLocations },
      { key: "depreciation_method", label: "Méthode", options: ["straight_line", "declining_balance"] },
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
        Méthode: a.depreciation_method, Acquisition: a.acquisition_date,
        Coût: exportAmount(a.acquisitionCost), VNC: exportAmount(a.netBookValue), Cumul: exportAmount(a.accumulatedDepreciation), Statut: a.status,
      })),
      [
        { key: "Code", header: "Code" }, { key: "Nom", header: "Nom" },
        { key: "Catégorie", header: "Catégorie" }, { key: "Localisation", header: "Localisation" },
        { key: "Méthode", header: "Méthode" }, { key: "Acquisition", header: "Date d'acquisition" },
        { key: "Coût", header: `Coût (${currency})` }, { key: "VNC", header: `VNC (${currency})` },
        { key: "Cumul", header: `Amort. cumulé (${currency})` }, { key: "Statut", header: "Statut" },
      ],
      `assets-register-${new Date().toISOString().slice(0, 10)}`,
    );
  };

  const handleCreate = () => {
    if (!canCreate || createAsset.isPending) return;
    const name = form.name.trim();
    const cost = Number(form.acquisition_cost);
    if (!name || !Number.isFinite(cost) || cost <= 0) {
      toast.error("Renseignez un nom et un coût d’acquisition positif.");
      return;
    }
    if (Number(form.opening_accumulated) > 0 && !form.opening_date) {
      toast.error("Renseignez la date d’arrêté des amortissements déjà pratiqués.");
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

  const exportTooltip = actionTooltip(perms, "export", "Exporter le registre");
  const createTooltip = actionTooltip(perms, "create_asset", "Créer une fiche immobilisation");

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Finance" }, { label: "Immobilisations", href: "/assets" }, { label: "Données de base" }]} />
      <GuidanceBanner title="Registre des Immobilisations" description="Fiches actifs SYSCOHADA — catégorie, méthode, durée d'usage, VNC live." />

      <PageHeader title="Registre" actions={<div className="flex flex-wrap gap-2">
          <AssetAcquisitionDialog primary disabled={!canCreate || !canDo(perms, "view_sensitive")} />
          <Button size="sm" variant="outline" disabled={!canCreate || categoryQuery.isLoading || categoryQuery.isError} onClick={() => setImportOpen(true)}>Importer une reprise CSV</Button>
          <Dialog open={canCreate && dialogOpen} onOpenChange={changeDialogOpen}>
            <DialogTrigger asChild>
              <Button ref={createTrigger} size="sm" variant="outline" className="gap-1.5"
                disabled={!canCreate}
                aria-label={createTooltip} title={createTooltip}>
                {canCreate ? <Plus className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                Nouvelle immobilisation
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg" returnFocusRef={createTrigger}>
              <DialogHeader>
                <DialogTitle>Créer une immobilisation</DialogTitle>
                <DialogDescription>Inscrivez un bien sans facture source ou reprenez une fiche d’un registre existant.</DialogDescription>
              </DialogHeader>
              <form className="space-y-4" onSubmit={event => { event.preventDefault(); handleCreate(); }}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm [&>div]:min-w-0">
                <div><Label className="text-xs" htmlFor="as-code">Code</Label><Input id="as-code" value={form.asset_code} placeholder="Attribution automatique" onChange={(e) => setForm({ ...form, asset_code: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-name">Nom *</Label><Input id="as-name" value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                <div className="col-span-1 sm:col-span-2">
                  <Label className="text-xs" htmlFor="as-category">Catégorie</Label>
                  <Select value={form.category_id} disabled={categoryQuery.isLoading || categoryQuery.isError} onValueChange={(id) => {
                    const category = categories.find(item => item.id === id);
                    setForm(current => ({ ...current, category_id: category?.id ?? "",
                      useful_life_months: category?.useful_life_years ? String(category.useful_life_years * 12) : "60",
                      depreciation_method: category?.depreciation_method === "declining_balance" ? "declining_balance" : "straight_line",
                    }));
                  }}>
                    <SelectTrigger id="as-category"><SelectValue placeholder="Choisir…" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sans catégorie</SelectItem>
                      {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {categoryQuery.isError && <AssetReadError title="Catégories indisponibles" query={categoryQuery} />}
                </div>
                <div><Label className="text-xs" htmlFor="as-date">Date d'acquisition</Label><Input id="as-date" type="date" required value={form.acquisition_date} onChange={(e) => setForm({ ...form, acquisition_date: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-cost">Coût ({currency}) *</Label><Input id="as-cost" type="number" min="0.01" step="0.01" required value={form.acquisition_cost} onChange={(e) => setForm({ ...form, acquisition_cost: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-salvage">Valeur résiduelle</Label><Input id="as-salvage" type="number" min="0" step="0.01" value={form.salvage_value} onChange={(e) => setForm({ ...form, salvage_value: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-life">Durée (mois)</Label><Input id="as-life" type="number" min="1" value={form.useful_life_months} onChange={(e) => setForm({ ...form, useful_life_months: e.target.value })} /></div>
                <div className="col-span-1 sm:col-span-2">
                  <Label className="text-xs" htmlFor="as-method">Méthode</Label>
                  <Select value={form.depreciation_method} onValueChange={(v) => setForm({ ...form, depreciation_method: v })}>
                    <SelectTrigger id="as-method"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="straight_line">Linéaire</SelectItem>
                      <SelectItem value="declining_balance">Dégressif</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div><Label className="text-xs" htmlFor="as-in-service">Mise en service</Label><Input id="as-in-service" type="date" value={form.in_service_date ?? ""} onChange={(e) => setForm({ ...form, in_service_date: e.target.value })} /></div>
                <div><Label className="text-xs" htmlFor="as-opening">Amortissements déjà pratiqués</Label><Input id="as-opening" type="number" min="0" step="0.01" value={form.opening_accumulated} placeholder="0" onChange={(e) => setForm({ ...form, opening_accumulated: e.target.value })} /></div>
                <div className="col-span-1 sm:col-span-2"><Label className="text-xs" htmlFor="as-opening-date">…arrêtés au (reprise d'un registre existant)</Label><Input id="as-opening-date" type="date" required={Number(form.opening_accumulated) > 0} value={form.opening_date ?? ""} onChange={(e) => setForm({ ...form, opening_date: e.target.value })} /></div>
                <div className="col-span-1 sm:col-span-2 min-w-0"><AssetLocationField id="as-location" value={form.location} onChange={location => setForm({ ...form, location })} /></div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={createAsset.isPending} onClick={() => changeDialogOpen(false)}>Annuler</Button>
                <Button type="submit" disabled={createAsset.isPending || Boolean(form.category_id && categoryQuery.isError)}>Enregistrer</Button>
              </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
          <ExportMenu size="sm" variant="outline" className="gap-1.5"
            disabled={!canExport}
            onPick={(f) => void handleExport(f)}
            aria-label={exportTooltip} title={exportTooltip}>
            {canDo(perms, "export") ? <Download className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            Export CSV
          </ExportMenu>
        </div>} />
      <AssetOpeningImportDialog open={importOpen} onOpenChange={setImportOpen} categories={categories} existingCodes={assets.map(asset => asset.asset_code)} canCreate={canCreate} />

      {assetQuery.isError ? <AssetReadError title="Registre des immobilisations indisponible" query={assetQuery} /> : assetQuery.isLoading ? (
        <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : (
        <Card className="border-border"><CardContent className="p-0">
          <FilterBar search={table.search} onSearch={table.setSearch} filters={table.filters} onFilter={table.setFilter} onClear={table.clearFilters} filterConfigs={table.filterConfigs} activeCount={table.activeFilterCount} searchPlaceholder="Rechercher un actif…" />
          <Table aria-label="Registre des immobilisations">
            <TableHeader>
              <TableRow className="bg-muted/30">
                <SortableHead label="Code" sortKey="asset_code" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label="Nom" sortKey="name" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label="Catégorie" sortKey="categoryName" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label="Localisation" sortKey="location" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label="Méthode" sortKey="depreciation_method" sort={table.sort} onSort={table.toggleSort} />
                <SortableHead label="Coût" sortKey="acquisitionCost" sort={table.sort} onSort={table.toggleSort} className="text-right" />
                <SortableHead label="VNC" sortKey="netBookValue" sort={table.sort} onSort={table.toggleSort} className="text-right" />
                <SortableHead label="Statut" sortKey="status" sort={table.sort} onSort={table.toggleSort} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.pagedData.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground text-sm">Aucun actif trouvé.</TableCell></TableRow>
              ) : table.pagedData.map((a) => (
                <TableRow key={a.id} data-testid="asset-row" className="text-xs cursor-pointer hover:bg-muted/20" onClick={event => showDetail(a.id, event.currentTarget.querySelector("button"))}>
                  <TableCell className="font-mono text-primary"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); showDetail(a.id, event.currentTarget); }}>{a.asset_code}</Button></TableCell>
                  <TableCell className="font-medium max-w-[180px] truncate">{a.name}</TableCell>
                  <TableCell className="text-muted-foreground">{a.categoryName}</TableCell>
                  <TableCell className="text-muted-foreground">{a.location || "—"}</TableCell>
                  <TableCell><Badge variant="outline" className="text-[10px] capitalize">{String(a.depreciation_method).replace("_", " ")}</Badge></TableCell>
                  <TableCell className="text-right font-mono">{maskAmount(perms, a.acquisitionCost)}</TableCell>
                  <TableCell className="text-right font-mono font-medium">{maskAmount(perms, a.netBookValue)}</TableCell>
                  <TableCell>
                    <Badge variant={a.status === "active" ? "default" : a.status === "fully_depreciated" ? "outline" : "destructive"} className="text-[10px] capitalize">{String(a.status).replace("_", " ")}</Badge>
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
                <SheetDescription>Identification et valeurs comptables du bien.</SheetDescription>
              </SheetHeader>
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs [&>div]:min-w-0 [&>div]:break-words">
                  {[
                    ["Catégorie", selected.categoryName],
                    ["Méthode", String(selected.depreciation_method).replace("_", " ")],
                    ["Durée d'usage", `${selected.useful_life_months} mois`],
                    ["Date acquisition", selected.acquisition_date],
                    ["Statut", String(selected.status).replace("_", " ")],
                  ].map(([l, v]) => (
                    <div key={l as string}><div className="text-muted-foreground">{l}</div><div className="font-medium capitalize">{v}</div></div>
                  ))}
                </div>
                <Separator />
                <AssetLocationEditor asset={selected} canEdit={canDo(perms, "edit_asset")} />
                <AssetDepreciationPanel key={selected.id} asset={selected} currency={currency} canViewAmounts={canDo(perms, "view_sensitive")} />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs [&>div]:min-w-0 [&>div]:break-words">
                  <div><div className="text-muted-foreground">Coût d'acquisition</div><div className="font-mono font-bold">{maskAmount(perms, selected.acquisitionCost)} {currency}</div></div>
                  <div><div className="text-muted-foreground">Valeur nette comptable</div><div className="font-mono font-bold text-primary">{maskAmount(perms, selected.netBookValue)} {currency}</div></div>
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
                {!canDo(perms, "edit_asset") && <span className="flex items-center gap-1"><Lock className="w-3 h-3" /> Édition verrouillée</span>}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}
