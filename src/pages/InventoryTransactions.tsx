import { useMemo, useRef, useState } from "react";
import { useItemUnits } from "@/hooks/use-item-units";
import { StockReservationsPanel } from "@/components/StockReservationsPanel";
import { factorLabel, toBaseQuantity, unitFactor } from "@/lib/item-units";
import { BulkBar, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { DocumentDrawer } from "@/components/DocumentDrawer";
import { storedDecimal } from "@/lib/decimal-text";
import { CatalogueFacts, CatalogueReadState } from "@/components/inventory-catalog/CatalogueControls";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { Link, useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTranslation } from "react-i18next";
import { StockTypesPanel } from "@/components/StockTypesPanel";
import { InventoryEquipmentRegistry } from "@/components/InventoryEquipmentRegistry";
import { Table, TableBody, TableCell, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowLeftRight, BookOpen, ClipboardEdit, Download, Loader2 } from "lucide-react";
import { useTableFeatures } from "@/hooks/use-table-features";
import { SortableHead, FilterBar, PaginationBar } from "@/components/DataTableControls";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { useAllStockMovements, useCreateStockAdjustment, useInventorySettings, useItemLocations, useItems, useTransferStock, useWarehouses } from "@/hooks/use-inventory-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantId } from "@/hooks/use-tenant";
import { InventoryCampaignPanel } from "@/components/InventoryCampaignPanel";
import { InventoryCampaignControl } from "@/components/InventoryCampaignControl";
import { InventoryCampaignCatalog } from "@/components/InventoryCampaignCatalog";
import { InventoryCyclePlanner } from "@/components/InventoryCyclePlanner";
import { INVENTORY_CAMPAIGN_REFERENCE, movementLabel, movementsOfTab, validateAdjustment, type MovementTab } from "@/lib/stock-movements";
import { exportToCSV } from "@/lib/csv-export";
import { campaignTabTarget } from "@/lib/inventory-campaign";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { stockMovementDocument, formatInventoryNumber } from "@/lib/inventory-print";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

/*
 * Stocks → Transactions : mouvements réels de la société (réceptions, livraisons, retours,
 * transferts, ajustements, écarts d'inventaire), un onglet par type de pièce. Les mouvements ne se
 * saisissent pas dans la table (V53) : ils naissent des pièces ou des deux fonctions habilitées
 * ci-dessous (ajustement motivé, transfert entre dépôts).
 */
const fmt = formatInventoryNumber;
const today = () => new Date().toISOString().split("T")[0];
const num = (s: string) => Number(String(s).replace(",", "."));

type Row = {
  id: string; date: string; type: string; libelle: string; article: string; code: string; depot: string;
  quantite: number; cout: number; valeur: number; piece: string; motif: string; campaignId: string; numero: string;
  recordedAt: string | null; storedQuantity: string | null; storedCost: string | null; storedValue: string | null;
  unit: string | null; itemId: string; warehouseId: string | null; referenceType: string | null; referenceId: string | null; journalEntryId: string | null;
};

const rowId = (r: Row) => r.id;

const movementColumns = [
  { label: "Sélection", kind: "selection" },
  { label: "Date", sortable: true },
  { label: "Type", sortable: true },
  { label: "Article", kind: "primary", sortable: true },
  { label: "Dépôt", wide: true, sortable: true },
  { label: "Quantité", sortable: true },
  { label: "Coût unitaire", sortable: true },
  { label: "Valeur", sortable: true },
  { label: "Pièce comptable", wide: true, sortable: true },
  { label: "Motif", wide: true, sortable: true },
] satisfies MobileTableColumn[];

/** Bon de mouvements de stock (ajustement, transfert, ou sélection mixte) : article, dépôt, quantités, valeurs, motif. */
function movementSlip(rows: Row[], currency: string | null) {
  return stockMovementDocument(rows.map((r) => ({ id: r.id, date: r.date, type: r.type, label: r.libelle,
    itemId: r.itemId, code: r.code, name: r.article, unit: r.unit, warehouseId: r.warehouseId, warehouse: r.depot,
    quantity: r.quantite, unitCost: r.cout, value: r.valeur, referenceType: r.referenceType,
    referenceId: r.referenceId, journalEntryId: r.journalEntryId, journalPieceNumber: r.piece, reason: r.motif })), currency);
}

function MovementsTable({ rows, empty, canReview, canExport, currency, pending, error, retry }: {
  rows: Row[]; empty: string; canReview: boolean; canExport: boolean; currency: string | null;
  pending: boolean; error?: unknown; retry: () => void;
}) {
  const { t: i18n } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const [detailId, setDetailId] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const detail = rows.find((row) => row.id === detailId);
  const t = useTableFeatures({
    data: rows, pageSize: 15, searchableKeys: ["article", "code", "depot", "piece", "motif", "libelle", "campaignId"],
    filterConfigs: [{ key: "libelle", label: "Type", options: Array.from(new Set(rows.map((r) => r.libelle))).sort() }],
  });
  const sel = useSelection<Row>(t.processedData, rowId);
  return (
    <Card className="border-border"><CardContent className="p-0">
      <FilterBar search={t.search} onSearch={(value) => { sel.clear(); t.setSearch(value); t.setPage(0); }}
        filters={t.filters} onFilter={(key, value) => { sel.clear(); t.setFilter(key, value); }}
        onClear={() => { sel.clear(); t.clearFilters(); }}
        filterConfigs={t.filterConfigs} activeCount={t.activeFilterCount} searchPlaceholder="Article, dépôt, pièce, motif…" />
      <CatalogueReadState pending={pending} error={error} onRetry={retry} />
      <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-stock">
        {canExport && currency && <DocumentPrintButtons testId="stock-slip-print" build={() => movementSlip(sel.chosen, currency)} />}
        {canExport && currency && <ExportMenu size="sm" variant="outline" onPick={(f) => exportTable(f, sel.chosen.map((r) => ({ ...r, currency })), [
          { key: "date", header: "Date" }, { key: "libelle", header: "Type" }, { key: "numero", header: "N° de pièce" }, { key: "code", header: "Code article" }, { key: "article", header: "Article" },
          { key: "depot", header: "Dépôt" }, { key: "quantite", header: "Quantité" }, { key: "unit", header: "Unité" }, { key: "currency", header: "Devise" }, { key: "referenceId", header: "Référence source" }, { key: "cout", header: "Coût unitaire" }, { key: "valeur", header: "Valeur" },
          { key: "piece", header: "Pièce comptable" }, { key: "motif", header: "Motif" }], "mouvements-selection", "Mouvements de stock")}>Exporter les lignes</ExportMenu>}
      </BulkBar>
      {!pending && !error && <Table mobileColumns={movementColumns} aria-label="Mouvements de stock"><TableHeader><TableRow className="bg-muted/30">
          <SelectAllHead sel={sel} pageIds={t.pagedData.map((r) => r.id)} label="Sélectionner les mouvements de la page" />
          <SortableHead label="Date" sortKey="date" sort={t.sort} onSort={t.toggleSort} />
          <SortableHead label="Type" sortKey="libelle" sort={t.sort} onSort={t.toggleSort} />
          <SortableHead label="Article" sortKey="article" sort={t.sort} onSort={t.toggleSort} />
          <SortableHead label="Dépôt" sortKey="depot" sort={t.sort} onSort={t.toggleSort} />
          <SortableHead label="Quantité" sortKey="quantite" sort={t.sort} onSort={t.toggleSort} className="text-right" />
          <SortableHead label="Coût unitaire" sortKey="cout" sort={t.sort} onSort={t.toggleSort} className="text-right" />
          <SortableHead label="Valeur" sortKey="valeur" sort={t.sort} onSort={t.toggleSort} className="text-right" />
          <SortableHead label="Pièce comptable" sortKey="piece" sort={t.sort} onSort={t.toggleSort} />
          <SortableHead label="Motif" sortKey="motif" sort={t.sort} onSort={t.toggleSort} />
        </TableRow></TableHeader>
        <TableBody>
          {t.pagedData.length === 0 ? (
            <TableRow><TableCell colSpan={10} className="text-center text-xs text-muted-foreground py-8">{empty}</TableCell></TableRow>
          ) : t.pagedData.map((r) => (
            <TableRow key={r.id} className="cursor-pointer text-xs" data-testid="stock-movement-row" onClick={(event) => {
              if ((event.target as Element).closest("button, input, label, a")) return;
              trigger.current = event.currentTarget.querySelector("[data-movement-opener]");
              setDetailId(r.id);
            }}>
              <SelectCell sel={sel} id={r.id} label={`Sélectionner le mouvement du ${r.date} (${r.article})`} />
              <TableCell className="tabular-nums md:whitespace-nowrap">{r.date}</TableCell>
              <TableCell className="md:whitespace-nowrap">{r.libelle}{r.numero && <span className="block font-mono text-muted-foreground" data-testid="stock-document-number">{r.numero}</span>}</TableCell>
              <TableCell><Button variant="link" size="sm" data-movement-opener
                className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left [overflow-wrap:anywhere] md:min-h-9 md:max-w-64"
                aria-label={i18n("openMovement", { code: r.code || r.id, date: r.date })} onClick={(event) => {
                  event.stopPropagation(); trigger.current = event.currentTarget; setDetailId(r.id);
                }}>{[r.code, r.article].filter(Boolean).join(" · ") || r.libelle}</Button></TableCell>
              <TableCell><span className="block md:max-w-48 md:truncate" title={r.depot || undefined}>{r.depot || "—"}</span></TableCell>
              <TableCell className={cn("text-right tabular-nums", r.quantite < 0 && "text-destructive")}>{fmt(r.quantite)} {r.unit ?? ""}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(r.cout)} {currency ?? ""}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(r.valeur)} {currency ?? ""}</TableCell>
              <TableCell>
                <span className="font-mono">{r.piece || "—"}</span>
                {r.campaignId && canReview && <Link className="block text-primary underline"
                  to={`?tab=campaign-control&campaign=${encodeURIComponent(r.campaignId)}`}>Voir la campagne</Link>}
              </TableCell>
              <TableCell className="truncate max-w-[14rem]" title={r.motif || undefined}>{r.motif || "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody></Table>}
      <PaginationBar page={t.page} totalPages={t.totalPages} totalItems={t.totalItems} pageSize={t.pageSize} onPageChange={t.setPage} />
      {detailId && <DocumentDrawer fullWidthOnMobile title={detail?.article || i18n("movementDetail")} description={i18n("movementDetail")}
        returnFocusRef={trigger} onClose={() => setDetailId(null)}>
        <CatalogueReadState pending={pending} error={error} onRetry={retry} />
        {!pending && !error && (detail ? <CatalogueFacts facts={[
          [i18n("movementDate"), detail.date], [i18n("type"), detail.libelle],
          [i18n("items"), detail.itemId && detail.code ? <Link className="inline-flex min-h-11 items-center text-primary underline"
            to={`/inventory/master-data?item=${encodeURIComponent(detail.itemId)}`}>{detail.code} · {detail.article}</Link> : detail.article || "—"],
          [i18n("depot"), detail.warehouseId && detail.depot ? <Link className="inline-flex min-h-11 items-center text-primary underline"
            to={`/inventory/master-data?tab=warehouses&depot=${encodeURIComponent(detail.warehouseId)}`}>{detail.depot}</Link> : detail.depot || "—"],
          [i18n("quantity"), detail.storedQuantity == null ? null : [detail.storedQuantity, detail.unit].filter(Boolean).join(" ")],
          [i18n("unitMovementCost"), detail.storedCost == null ? null : [detail.storedCost, currency].filter(Boolean).join(" ")],
          [i18n("value"), detail.storedValue == null ? null : [detail.storedValue, currency].filter(Boolean).join(" ")],
          [i18n("journalPiece"), detail.piece || detail.journalEntryId], [i18n("sourceType"), detail.referenceType],
          [i18n("sourceId"), detail.referenceId], [i18n("recordedAt"), detail.recordedAt],
          [i18n("movementId"), detail.id], [i18n("reason"), detail.motif || "—"],
          ...(detail.campaignId && canReview ? [[i18n("campaign"), <Link key="campaign" className="inline-flex min-h-11 items-center text-primary underline"
            to={`?tab=campaign-control&campaign=${encodeURIComponent(detail.campaignId)}`}>{i18n("openCampaign")}</Link>] as [string, React.ReactNode]] : []),
        ]} /> : <p role="status">{i18n("notFound")}</p>)}
      </DocumentDrawer>}
    </CardContent></Card>
  );
}

/** Unité de saisie (V348) : unité de base ou unité alternative active de l'article ; renvoie le facteur et la quantité en base. */
function useEntryUnit(item: any, quantity: number) {
  const units = useItemUnits(item?.id);
  const [unitId, setUnitId] = useState("");
  const alternatives = (units.data ?? []).filter((u) => u.active);
  const chosen = alternatives.find((u) => u.unit_id === unitId);
  const factor = chosen ? unitFactor(chosen) : 1;
  const base = chosen ? toBaseQuantity(quantity, factor, chosen.unit?.precision ?? 2) : quantity;
  return { unitId: chosen ? unitId : "", setUnitId, alternatives, chosen, factor, base };
}

function EntryUnitSelect({ id, item, entry }: { id: string; item: any; entry: ReturnType<typeof useEntryUnit> }) {
  if (!entry.alternatives.length) return null;
  return <div className="space-y-1.5">
    <Label className="text-xs" htmlFor={id}>Unité de saisie</Label>
    <select id={id} className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs"
      value={entry.unitId} onChange={(e) => entry.setUnitId(e.target.value)}>
      <option value="">{item?.unit ?? "Unité de base"} (unité de base)</option>
      {entry.alternatives.map((u) => <option key={u.unit_id} value={u.unit_id}>{u.unit?.code} — {factorLabel(u, item?.unit ?? "")}</option>)}
    </select>
  </div>;
}

function AdjustmentDialog({ open, onClose, returnFocusRef }: { open: boolean; onClose: () => void; returnFocusRef: React.RefObject<HTMLButtonElement | null> }) {
  const itemsQuery = useItems();
  const { data: items = [] } = itemsQuery;
  const warehousesQuery = useWarehouses();
  const { data: warehouses = [] } = warehousesQuery;
  const create = useCreateStockAdjustment();
  const { data: stockSettings } = useInventorySettings();
  const reasonRequired = (stockSettings as any)?.adjustment_reason_required ?? true;
  const [itemId, setItemId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState("");
  const item: any = items.find((i: any) => i.id === itemId);
  const locations = useItemLocations(itemId);
  const entered = num(qty);
  const entry = useEntryUnit(item, entered);
  const q = entry.base ?? NaN;
  const available = warehouseId ? Number(locations.data?.find((l) => l.warehouse_id === warehouseId)?.quantity_on_hand ?? 0)
    : Number(item?.quantity_on_hand ?? 0) - (locations.data ?? []).reduce((sum, l) => sum + Number(l.quantity_on_hand ?? 0), 0);
  const error = (entry.chosen && qty && entry.base === null ? "Cette quantité ne se convertit pas exactement dans l’unité de base." : null)
    || validateAdjustment({ itemId, quantity: q, reason }, available, reasonRequired, Boolean(stockSettings?.negative_stock_allowed))
    || (cost && (!Number.isFinite(num(cost)) || num(cost) < 0) ? "Le coût doit être un nombre positif ou nul." : null)
    || (!date ? "Indiquez la date du mouvement." : null)
    || (itemId && !locations.isSuccess ? "Le stock du dépôt doit être chargé avant l’ajustement." : null);
  const close = () => { setItemId(""); setQty(""); setCost(""); setReason(""); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">Ajustement de stock</DialogTitle>
          <DialogDescription className="text-xs">
            Quantité positive pour un excédent, négative pour un manquant. Les sorties comptables sont valorisées au coût moyen. En inventaire permanent, l’écriture suit le réglage de passage au Grand livre.
          </DialogDescription>
        </DialogHeader>
        {(itemsQuery.isError || warehousesQuery.isError) && <Alert variant="destructive"><AlertDescription>
          Impossible de charger les articles ou les dépôts.<Button variant="outline" onClick={() => { void itemsQuery.refetch(); void warehousesQuery.refetch(); }}>Réessayer</Button>
        </AlertDescription></Alert>}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="adj-item">Article</Label>
            <select id="adj-item" className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Choisir…</option>
              {items.filter((i: any) => (i.item_type ?? "stock") === "stock" && i.status === "active").map((i: any) => <option key={i.id} value={i.id}>{i.code} — {i.name} (stock {fmt(Number(i.quantity_on_hand ?? 0))})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="adj-warehouse">Dépôt</Label>
              <select id="adj-warehouse" className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">Stock sans dépôt affecté</option>
                {warehouses.filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="adj-date">Date</Label>
              <Input id="adj-date" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="adj-qty">Quantité (±)</Label>
              <Input id="adj-qty" className="h-11 sm:h-8 text-base sm:text-xs text-right" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            <EntryUnitSelect id="adj-unit" item={item} entry={entry} />
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="adj-cost">Coût unitaire (excédent)</Label>
              <Input id="adj-cost" className="h-11 sm:h-8 text-base sm:text-xs text-right" inputMode="decimal" disabled={!(q > 0)} value={cost}
                placeholder={item ? `coût moyen ${fmt(Number(item.average_cost ?? 0))}` : ""} onChange={(e) => setCost(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="adj-reason">{reasonRequired ? "Motif (obligatoire)" : "Motif"}</Label>
            <Input id="adj-reason" className="h-11 sm:h-8 text-base sm:text-xs" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Casse, péremption, erreur de saisie…" />
          </div>
          {itemId && <p className="text-xs text-muted-foreground">Disponible dans ce périmètre : {fmt(available)} {item?.unit ?? ""}.</p>}
          {entry.chosen && entry.base !== null && qty && <p className="text-xs text-muted-foreground" data-testid="entry-unit-base">
            Soit {fmt(entry.base)} {item?.unit ?? ""} en unité de base ; le coût saisi s’entend par {entry.chosen.unit?.code}.</p>}
          {locations.isError && <Button variant="outline" onClick={() => void locations.refetch()}>Recharger le stock du dépôt</Button>}
          {error && (itemId || qty || reason) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>Annuler</Button>
          <Button size="sm" disabled={!!error || create.isPending || itemsQuery.isError || warehousesQuery.isError}
            onClick={() => create.mutate({ item_id: itemId, warehouse_id: warehouseId || null, quantity: entry.chosen ? entered : q, unit_cost: num(cost) || 0, date,
              reason: reason.trim(), ...(entry.chosen ? { unit_id: entry.unitId } : {}) },
              { onSuccess: close })}>
            {create.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}Enregistrer l'ajustement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TransferDialog({ open, onClose, returnFocusRef }: { open: boolean; onClose: () => void; returnFocusRef: React.RefObject<HTMLButtonElement | null> }) {
  const itemsQuery = useItems();
  const { data: items = [] } = itemsQuery;
  const warehousesQuery = useWarehouses();
  const { data: warehouses = [] } = warehousesQuery;
  const transfer = useTransferStock();
  const [itemId, setItemId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [qty, setQty] = useState("");
  const [notes, setNotes] = useState("");
  const locations = useItemLocations(itemId);
  const available = Number(locations.data?.find((l) => l.warehouse_id === from)?.quantity_on_hand ?? 0);
  const trItem: any = items.find((i: any) => i.id === itemId);
  const entered = num(qty);
  const entry = useEntryUnit(trItem, entered);
  const q = entry.base ?? NaN;
  const error = entry.chosen && qty && entry.base === null ? "Cette quantité ne se convertit pas exactement dans l’unité de base." : !itemId ? "Choisissez l'article." : !from || !to || from === to ? "Choisissez deux dépôts différents."
    : !Number.isFinite(q) || !(q > 0) ? "La quantité transférée doit être positive."
    : !locations.isSuccess ? "Chargez le stock du dépôt de départ." : q > available ? `Stock insuffisant dans le dépôt de départ (${fmt(available)}).` : null;
  const close = () => { setItemId(""); setQty(""); setNotes(""); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">Transfert entre dépôts</DialogTitle>
          <DialogDescription className="text-xs">La sortie et l’entrée conservent le coût et l’ancienneté du stock. Un changement de compte entre dépôts crée une écriture de reclassement selon le réglage comptable.</DialogDescription>
        </DialogHeader>
        {(itemsQuery.isError || warehousesQuery.isError) && <Alert variant="destructive"><AlertDescription>
          Impossible de charger les articles ou les dépôts.<Button variant="outline" onClick={() => { void itemsQuery.refetch(); void warehousesQuery.refetch(); }}>Réessayer</Button>
        </AlertDescription></Alert>}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="tr-item">Article</Label>
            <select id="tr-item" className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Choisir…</option>
              {items.filter((i: any) => (i.item_type ?? "stock") === "stock" && i.status === "active").map((i: any) => <option key={i.id} value={i.id}>{i.code} — {i.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[["tr-from", "Dépôt de départ", from, setFrom], ["tr-to", "Dépôt d'arrivée", to, setTo]].map(([id, label, value, set]) => (
              <div key={id as string} className="space-y-1.5">
                <Label className="text-xs" htmlFor={id as string}>{label as string}</Label>
                <select id={id as string} className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={value as string}
                  onChange={(e) => (set as (v: string) => void)(e.target.value)}>
                  <option value="">Choisir…</option>
                  {warehouses.filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                </select>
              </div>
            ))}
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="tr-qty">Quantité</Label>
              <Input id="tr-qty" className="h-11 sm:h-8 text-base sm:text-xs text-right" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            <EntryUnitSelect id="tr-unit" item={trItem} entry={entry} />
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="tr-notes">Note</Label>
              <Input id="tr-notes" className="h-11 sm:h-8 text-base sm:text-xs" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          {from && <p className="text-xs text-muted-foreground">Disponible au départ : {fmt(available)} {trItem?.unit ?? ""}.</p>}
          {entry.chosen && entry.base !== null && qty && <p className="text-xs text-muted-foreground">Soit {fmt(entry.base)} {trItem?.unit ?? ""} en unité de base.</p>}
          {locations.isError && <Button variant="outline" onClick={() => void locations.refetch()}>Recharger le stock du dépôt</Button>}
          {error && (itemId || qty) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>Annuler</Button>
          <Button size="sm" disabled={!!error || transfer.isPending || itemsQuery.isError || warehousesQuery.isError}
            onClick={() => transfer.mutate({ item_id: itemId, from_wh: from, to_wh: to, qty: entry.chosen ? entered : q, notes: notes.trim() || undefined,
              ...(entry.chosen ? { unit_id: entry.unitId } : {}) }, { onSuccess: close })}>
            Transférer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function InventoryTransactions() {
  const { data: tenantId } = useTenantId();
  return <InventoryTransactionsContent key={tenantId ?? "no-company"} />;
}

function InventoryTransactionsContent() {
  const { t } = useTranslation("common");
  const adjustmentTrigger = useRef<HTMLButtonElement | null>(null);
  const transferTrigger = useRef<HTMLButtonElement | null>(null);
  const movementsQuery = useAllStockMovements();
  const { data: movements = [], isLoading } = movementsQuery;
  const currencyQuery = useTenantInfo();
  const currency = currencyQuery.data?.currency ?? null;
  const { data: access } = useMyAccess();
  const { data: tenantId } = useTenantId();
  const { data: stockSettings } = useInventorySettings();
  const defaultWarehouseId = typeof stockSettings?.default_warehouse_id === "string" ? stockSettings.default_warehouse_id : undefined;
  const perms = new Set(access?.permissions ?? []);
  const [searchParams, setSearchParams] = useSearchParams();
  const canCount = Boolean(tenantId) && perms.has("inventory.count");
  const canReview = Boolean(tenantId) && perms.has("inventory.post_count");
  const canExport = perms.has("inventory.export");
  const canCatalog = Boolean(tenantId) && (canCount || canReview || canExport);
  const TABS = ["movements", "transfers", "adjustments", "posting", "equipment", "stock-types", "reservations", ...(canCount ? ["campaigns", "inventory-cycle"] : []),
    ...(canReview ? ["campaign-control"] : []), ...(canCatalog ? ["campaign-catalog"] : [])];
  const tab = TABS.includes(searchParams.get("tab") ?? "") ? searchParams.get("tab")! : "movements";
  const campaignId = searchParams.get("campaign") ?? undefined;
  const campaignWarehouse = searchParams.get("depot") ?? undefined;
  const [adjOpen, setAdjOpen] = useState(false);
  const [trOpen, setTrOpen] = useState(false);

  const rows: Row[] = useMemo(() => movements.map((m) => ({
    id: m.id, date: m.movement_date, type: m.movement_type, libelle: movementLabel(m.movement_type, m.reference_type),
    article: m.item?.name ?? "", code: m.item?.code ?? "", depot: m.warehouse ? `${m.warehouse.code} — ${m.warehouse.name}` : "",
    quantite: Number(m.quantity), cout: Number(m.unit_cost ?? 0), valeur: Number(m.total_value ?? 0) * (Number(m.quantity) < 0 ? -1 : 1),
    unit: m.item?.unit ?? null, itemId: m.item_id, warehouseId: m.warehouse_id, referenceType: m.reference_type, referenceId: m.reference_id, journalEntryId: m.journal_entry_id,
    piece: m.entry?.piece_number ?? "", motif: m.reason ?? "", numero: m.document_number ?? "",
    recordedAt: m.created_at ?? null,
    storedQuantity: storedDecimal(m.quantity_exact, m.quantity),
    storedCost: storedDecimal(m.unit_cost_exact, m.unit_cost),
    storedValue: storedDecimal(m.total_value_exact, m.total_value),
    campaignId: m.reference_type === INVENTORY_CAMPAIGN_REFERENCE ? m.reference_id ?? "" : "",
  })), [movements]);
  const shown = (t: MovementTab) => movementsOfTab(rows.map((r) => ({ ...r, movement_type: r.type })), t);

  const exporter = (f: ExportFormat = "csv") => {
    if (!canExport || !currency || movementsQuery.isError) return;
    const t = (tab === "posting" ? "movements" : tab) as MovementTab;
    exportTable(f, shown(t).map((r) => ({ ...r, currency })), [
      { key: "date", header: "Date" }, { key: "libelle", header: "Type" }, { key: "numero", header: "N° de pièce" }, { key: "code", header: "Code article" },
      { key: "article", header: "Article" }, { key: "depot", header: "Dépôt" }, { key: "quantite", header: "Quantité" }, { key: "unit", header: "Unité" }, { key: "currency", header: "Devise" }, { key: "referenceId", header: "Référence source" },
      { key: "cout", header: "Coût unitaire" }, { key: "valeur", header: "Valeur" }, { key: "piece", header: "Pièce comptable" },
      { key: "motif", header: "Motif" },
      { key: "campaignId", header: "Référence campagne" },
    ], `mouvements-de-stock-${t}`);
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Stocks" }, { label: "Gestion des stocks", href: "/inventory" }, { label: "Transactions" }]} />
      {!["equipment", "stock-types", "reservations"].includes(tab) && <GuidanceBanner title="Mouvements de stock"
        description="Réceptions, livraisons, retours, transferts et ajustements réels de la société, avec leur pièce comptable. Un mouvement naît d'une pièce : il ne se saisit ni ne se modifie directement." />}

      <PageHeader className="mb-4" title="Stocks — Transactions" actions={<>
          {!["equipment", "stock-types", "reservations"].includes(tab) && perms.has("inventory.adjust") && (
            <Button size="sm" className="gap-1.5" ref={adjustmentTrigger} onClick={() => setAdjOpen(true)}><ClipboardEdit className="w-3.5 h-3.5" />Ajustement de stock</Button>
          )}
          {!["equipment", "stock-types", "reservations"].includes(tab) && perms.has("inventory.transfer") && (
            <Button size="sm" variant="outline" className="gap-1.5" ref={transferTrigger} onClick={() => setTrOpen(true)}><ArrowLeftRight className="w-3.5 h-3.5" />Transfert</Button>
          )}
          {canExport && currency && !movementsQuery.isError && ["movements", "transfers", "adjustments", "posting"].includes(tab) &&
            <ExportMenu size="sm" variant="outline" className="gap-1.5" data-testid="btn-export-csv" onPick={(f) => void exporter(f)}><Download className="w-3.5 h-3.5" />Exporter</ExportMenu>}
        </>} />

      {!["equipment", "stock-types", "reservations"].includes(tab) && !currency && <Alert><AlertDescription>La devise de la société doit être chargée avant un export.<Button variant="outline" onClick={() => void currencyQuery.refetch()}>Recharger la devise</Button></AlertDescription></Alert>}
      <Tabs value={tab} onValueChange={(v) => setSearchParams((sp) => {
        sp.set("tab", v);
        sp.delete("campaign");
        sp.delete("depot");
        return sp;
      }, { replace: true })}>
        <TabsList className="h-auto flex-wrap justify-start mb-4">
          <TabsTrigger value="movements">Mouvements ({rows.length})</TabsTrigger>
          <TabsTrigger value="transfers">Transferts</TabsTrigger>
          <TabsTrigger value="adjustments">Ajustements et inventaires</TabsTrigger>
          {canCatalog && <TabsTrigger value="campaign-catalog">Catalogue des campagnes</TabsTrigger>}
          {canCount && <TabsTrigger value="campaigns">Inventaires physiques</TabsTrigger>}
          {canCount && <TabsTrigger value="inventory-cycle">Tournant ABC</TabsTrigger>}
          {canReview && <TabsTrigger value="campaign-control">Contrôle des inventaires</TabsTrigger>}
          <TabsTrigger value="stock-types">{t("inventoryStockTypes.title")}</TabsTrigger>
          <TabsTrigger value="reservations">{t("inventoryReservations.title")}</TabsTrigger>
          <TabsTrigger value="equipment">{t("equipment.title")}</TabsTrigger>
          <TabsTrigger value="posting">Comptabilisation</TabsTrigger>
        </TabsList>
        {(["movements", "transfers", "adjustments"] as MovementTab[]).map((t) => (
          <TabsContent key={t} value={t}>
            <MovementsTable rows={shown(t)} currency={currency} canExport={canExport && !movementsQuery.isError && !isLoading} canReview={canReview}
              pending={!!isLoading} error={movementsQuery.error} retry={() => void movementsQuery.refetch()}
              empty={t === "movements" ? "Aucun mouvement de stock." : "Aucun mouvement de ce type."} />
          </TabsContent>
        ))}
        {canCount && tenantId && <TabsContent value="campaigns">
          <InventoryCampaignPanel key={`${tenantId}:${campaignId ?? ""}:${campaignWarehouse ?? ""}`} tenantId={tenantId}
            defaultWarehouseId={defaultWarehouseId} initialWarehouseId={campaignWarehouse} expectedCampaignId={campaignId}
            catalogueHref={campaignId ? campaignTabTarget(searchParams, "campaign-catalog") : undefined} />
        </TabsContent>}
        {canReview && tenantId && <TabsContent value="campaign-control">
          <InventoryCampaignControl key={`${tenantId}:${campaignId ?? ""}`} tenantId={tenantId} campaignId={campaignId}
            defaultWarehouseId={defaultWarehouseId} canExport={canExport} />
        </TabsContent>}
        {canCatalog && tenantId && <TabsContent value="campaign-catalog">
          <InventoryCampaignCatalog key={tenantId} tenantId={tenantId} canCount={canCount} canReview={canReview} canExport={canExport} />
        </TabsContent>}
        {canCount && tenantId && <TabsContent value="inventory-cycle">
          <InventoryCyclePlanner key={tenantId} tenantId={tenantId} defaultWarehouseId={defaultWarehouseId} />
        </TabsContent>}
        <TabsContent value="reservations"><StockReservationsPanel /></TabsContent>
        <TabsContent value="stock-types"><Card><CardContent className="p-4"><StockTypesPanel /></CardContent></Card></TabsContent>
        <TabsContent value="equipment">
          {tenantId ? <InventoryEquipmentRegistry key={tenantId} tenantId={tenantId} />
            : <p className="text-sm text-muted-foreground">{t("equipment.notLoaded")}</p>}
        </TabsContent>
        <TabsContent value="posting" className="space-y-4">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Comptabilisation — mouvements de stock</h2>
          </div>
          <GLPostingKPIsLive module="Inventory" />
          <GLBatchHistoryLive module="Inventory" />
        </TabsContent>
      </Tabs>

      <AdjustmentDialog returnFocusRef={adjustmentTrigger} open={adjOpen} onClose={() => setAdjOpen(false)} />
      <TransferDialog returnFocusRef={transferTrigger} open={trOpen} onClose={() => setTrOpen(false)} />
    </PageShell>
  );
}

