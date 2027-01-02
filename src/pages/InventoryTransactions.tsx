import { localIsoDate } from "@/lib/locale-format";
import { useEffect, useMemo, useRef, useState } from "react";
import { InsertResult } from "@/components/notes/InsertResult";
import { NotesGate } from "@/components/notes/NotesGate";
import { useInventoryCatalogue } from "@/hooks/use-inventory-catalog";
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
import { StockOpening } from "@/components/StockOpening";
import { StockTypesPanel } from "@/components/StockTypesPanel";
import { InventoryEquipmentRegistry } from "@/components/InventoryEquipmentRegistry";
import { StockTrackingChoice } from "@/components/StockTrackingChoice";
import { NO_TRACKING, trackingIssue } from "@/lib/stock-tracking";
import { useTrackedStock } from "@/hooks/use-stock-batches";
import { AnalyticSelectors } from "@/components/AnalyticSelectors";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowLeftRight, BookOpen, ClipboardEdit, Download, Loader2 } from "lucide-react";
import { FilterBar } from "@/components/DataTableControls";
import { ClearGrid, day, LedgerTable, RIGHT, text, TotalBar, useLedgerPage } from "@/components/ledger-grid";
import { useGrid, type GridColumn } from "@/components/maintenance/common/grid";
import { dateFr } from "@/lib/document-pdf";
import { GLPostingKPIsLive, GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { useAllStockMovements, useAdjustmentReasons, useCreateStockAdjustment, useInventorySettings, useItemLocations, useItems, useTransferStock, useWarehouses } from "@/hooks/use-inventory-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantId } from "@/hooks/use-tenant";
import { InventoryCampaignPanel } from "@/components/InventoryCampaignPanel";
import { InventoryCampaignControl } from "@/components/InventoryCampaignControl";
import { InventoryCampaignCatalog } from "@/components/InventoryCampaignCatalog";
import { InventoryCyclePlanner } from "@/components/InventoryCyclePlanner";
import { INVENTORY_CAMPAIGN_REFERENCE, movementLabel, movementReason, movementsOfTab, reasonsFor, validateAdjustment, type MovementTab } from "@/lib/stock-movements";
import { exportToCSV } from "@/lib/csv-export";
import { campaignTabTarget } from "@/lib/inventory-campaign";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { stockMovementDocument, formatInventoryNumber } from "@/lib/inventory-print";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

/*
 * Stocks → Transactions : mouvements réels de la société (réceptions, livraisons, retours,
 * transferts, ajustements, écarts d'inventaire), un onglet par type de pièce. Les mouvements ne se
 * saisissent pas dans la table (V53) : ils naissent des pièces ou des deux fonctions habilitées
 * ci-dessous (ajustement motivé, transfert entre dépôts).
 */
const fmt = formatInventoryNumber;
const today = () => localIsoDate();
const num = (s: string) => Number(String(s).replace(",", "."));

type Row = {
  id: string; date: string; type: string; libelle: string; article: string; code: string; depot: string;
  quantite: number; cout: number; valeur: number; piece: string; motif: string; campaignId: string; numero: string;
  recordedAt: string | null; storedQuantity: string | null; storedCost: string | null; storedValue: string | null;
  unit: string | null; itemId: string; warehouseId: string | null; referenceType: string | null; referenceId: string | null; journalEntryId: string | null;
};

const rowId = (r: Row) => r.id;

/** Colonnes d'export des mouvements (sélection ou onglet). */
const exportColumns = (withCampaign: boolean): { key: (keyof Row & string) | "currency"; header: string }[] => [
  { key: "date", header: tr("inventory:transactions.c_date") }, { key: "libelle", header: tr("inventory:transactions.c_type") }, { key: "numero", header: tr("inventory:transactions.c_doc_number") },
  { key: "code", header: tr("inventory:transactions.c_item_code") }, { key: "article", header: tr("inventory:transactions.c_item") }, { key: "depot", header: tr("inventory:transactions.c_depot") },
  { key: "quantite", header: tr("inventory:transactions.c_qty") }, { key: "unit", header: tr("inventory:transactions.c_unit") }, { key: "currency", header: tr("inventory:transactions.c_currency") },
  { key: "referenceId", header: tr("inventory:transactions.c_source_ref") }, { key: "cout", header: tr("inventory:transactions.c_unit_cost") }, { key: "valeur", header: tr("inventory:transactions.c_value") },
  { key: "piece", header: tr("inventory:transactions.c_journal_piece") }, { key: "motif", header: tr("inventory:transactions.c_reason") },
  ...(withCampaign ? [{ key: "campaignId" as const, header: tr("inventory:transactions.c_campaign_ref") }] : []),
];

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
  // La fiche ouverte est dans l'adresse : le lien se partage et le retour à la liste garde l'onglet.
  const [params, setParams] = useSearchParams();
  const detailId = params.get("movement");
  const setDetailId = (id: string | null) => setParams((sp) => { if (id) sp.set("movement", id); else sp.delete("movement"); return sp; }, { replace: true });
  const trigger = useRef<HTMLButtonElement>(null);
  const detail = rows.find((row) => row.id === detailId);
  const [search, setSearch] = useState("");
  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? rows.filter((r) => [r.article, r.code, r.depot, r.piece, r.motif, r.libelle, r.numero, r.campaignId].some((v) => v.toLowerCase().includes(q))) : rows;
  }, [rows, search]);
  const sel = useSelection<Row>(found, rowId);
  const money = (key: string, label: string, of: (r: Row) => number): GridColumn<Row> => ({ key, label, ...RIGHT, text: (r) => fmt(of(r)), sort: of,
    cell: (r) => `${fmt(of(r))} ${currency ?? ""}` });
  const grid = useGrid<Row>("stock-movements", [
    { key: "select", label: tr("inventory:transactions.c_selection"), kind: "selection", pin: "start",
      render: (r) => <SelectCell sel={sel} id={r.id} label={tr("inventory:transactions.select_row", { date: dateFr(r.date), item: r.article })} /> },
    day("date", tr("inventory:transactions.c_date"), (r) => r.date),
    text("type", tr("inventory:transactions.c_type"), (r) => r.libelle, { filter: "values" }),
    text("number", tr("inventory:transactions.c_doc_number"), (r) => r.numero, {
      cell: (r) => (r.numero ? <span className="font-mono" data-testid="stock-document-number">{r.numero}</span> : "—") }),
    { key: "item", label: tr("inventory:transactions.c_item"), kind: "primary", text: (r) => [r.code, r.article].filter(Boolean).join(" · "),
      cell: (r) => <Button variant="link" size="sm" data-movement-opener={r.id}
        className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left [overflow-wrap:anywhere] md:min-h-9 md:min-w-40 md:max-w-64"
        aria-label={`${[r.code, r.article].filter(Boolean).join(" · ") || r.libelle}, ${i18n("openMovement", { code: r.code || r.id, date: dateFr(r.date) })}`} onClick={(event) => {
          event.stopPropagation(); trigger.current = event.currentTarget; setDetailId(r.id);
        }}>{[r.code, r.article].filter(Boolean).join(" · ") || r.libelle}</Button> },
    text("depot", tr("inventory:transactions.c_depot"), (r) => r.depot, { wide: true, cellClassName: "[overflow-wrap:anywhere] md:min-w-32" }),
    { key: "quantity", label: tr("inventory:transactions.c_qty"), ...RIGHT, text: (r) => fmt(r.quantite), sort: (r) => r.quantite,
      cell: (r) => <span className={cn(r.quantite < 0 && "text-destructive")}>{fmt(r.quantite)} {r.unit ?? ""}</span> },
    money("cost", tr("inventory:transactions.c_unit_cost"), (r) => r.cout),
    money("value", tr("inventory:transactions.c_value"), (r) => r.valeur),
    text("piece", tr("inventory:transactions.c_journal_piece"), (r) => r.piece, { wide: true, cell: (r) => <>
      <span className="font-mono">{r.piece || "—"}</span>
      {r.campaignId && canReview && <Link className="block text-primary underline" onClick={(event) => event.stopPropagation()}
        to={`?tab=campaign-control&campaign=${encodeURIComponent(r.campaignId)}`}>{tr("inventory:transactions.see_campaign")}</Link>}
    </> }),
    text("reason", tr("inventory:transactions.c_reason"), (r) => r.motif, { wide: true, cellClassName: "[overflow-wrap:anywhere]" }),
  ], found);
  const page = useLedgerPage(grid, search);
  // Un mouvement masqué par la recherche ou un filtre ne reste pas dans une action groupée.
  const { clear } = sel, view = `${grid.filterKey}|${search}`;
  useEffect(() => { clear(); }, [view, clear]);
  return (
    <Card className="border-border"><CardContent className="p-0">
      <FilterBar search={search} onSearch={setSearch} filters={{}} onFilter={() => undefined} onClear={() => setSearch("")}
        filterConfigs={[]} activeCount={0} searchPlaceholder={tr("inventory:transactions.search")} />
      <CatalogueReadState pending={pending} error={error} onRetry={retry} />
      <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-stock">
        {canExport && currency && <DocumentPrintButtons testId="stock-slip-print" build={() => movementSlip(sel.chosen, currency)} />}
        {canExport && currency && <ExportMenu size="sm" variant="outline" onPick={(f) => exportTable(f, sel.chosen.map((r) => ({ ...r, currency })), exportColumns(false),
          "mouvements-selection", tr("inventory:transactions.title_movements"))}>{tr("inventory:transactions.export_lines")}</ExportMenu>}
      </BulkBar>
      {!pending && !error && <>
        <div className="flex justify-end px-4 empty:hidden"><ClearGrid grid={grid} /></div>
        <LedgerTable grid={grid} page={page} label={tr("inventory:transactions.title_movements")} rowKey={rowId} rowTestId="stock-movement-row" empty={empty}
          onRow={(r) => { trigger.current = document.querySelector<HTMLButtonElement>(`[data-movement-opener="${CSS.escape(r.id)}"]`); setDetailId(r.id); }}
          heads={{ select: <SelectAllHead sel={sel} pageIds={page.rows.map(rowId)} label={tr("inventory:transactions.select_page")} /> }} />
        {grid.rows.length > 0 && currency && <TotalBar testId="stock-movements-total" label={tr("inventory:transactions.total_movements", { count: grid.rows.length })}
          values={[[tr("inventory:transactions.total_value"), `${fmt(Math.round(grid.rows.reduce((sum, r) => sum + r.valeur, 0) * 100) / 100)} ${currency}`]]} />}
      </>}
      {detailId && <DocumentDrawer fullWidthOnMobile title={detail?.article || i18n("movementDetail")} description={i18n("movementDetail")}
        returnFocusRef={trigger} onClose={() => setDetailId(null)}>
        <CatalogueReadState pending={pending} error={error} onRetry={retry} />
        {!pending && !error && (detail ? <CatalogueFacts facts={[
          [i18n("movementDate"), dateFr(detail.date)], [i18n("type"), detail.libelle],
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
    <Label className="text-xs" htmlFor={id}>{tr("inventory:transactions.entry_unit")}</Label>
    <select id={id} className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs"
      value={entry.unitId} onChange={(e) => entry.setUnitId(e.target.value)}>
      <option value="">{tr("inventory:transactions.base_unit_opt", { unit: item?.unit ?? tr("inventory:transactions.base_unit") })}</option>
      {entry.alternatives.map((u) => <option key={u.unit_id} value={u.unit_id}>{u.unit?.code} — {factorLabel(u, item?.unit ?? "")}</option>)}
    </select>
  </div>;
}

/** Smart Notes à côté de la quantité : la précision est celle de l'unité de saisie, ou de l'unité de base de l'article. */
function AdjustmentResult({ item, entry, current, onInsert }: { item: any; entry: ReturnType<typeof useEntryUnit>; current: string; onInsert: (value: string) => void }) {
  const catalogue = useInventoryCatalogue();
  if (catalogue.isPending) return null;
  const precision = entry.chosen ? entry.chosen.unit?.precision : catalogue.data?.units.find((u) => u.id === item.unit_id)?.precision;
  return <InsertResult field="inventory.adjustment.quantity" label={tr("inventory:transactions.qty_pm")} current={current}
    decimals={item.tracking_mode === "serial" ? 0 : precision ?? undefined} suffix={entry.chosen?.unit?.code ?? item.unit ?? undefined} onInsert={onInsert} />;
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
  const [reasonId, setReasonId] = useState("");
  const [sections, setSections] = useState<Record<string, string>>({});
  const [tracking, setTracking] = useState(NO_TRACKING);
  const reasonsQuery = useAdjustmentReasons();
  const item: any = items.find((i: any) => i.id === itemId);
  const locations = useItemLocations(itemId);
  const entered = num(qty);
  const entry = useEntryUnit(item, entered);
  const q = entry.base ?? NaN;
  // V811 : une sortie peut nommer le lot ou les numéros de série ; sinon la base choisit (FEFO, plus anciens).
  const tracked = useTrackedStock(q < 0 ? item?.tracking_mode : null, itemId, warehouseId);
  const chosen = tracked.tracked ? tracking : NO_TRACKING;
  const trackingError = trackingIssue(chosen, -q, tracked.batches);
  const reasons = reasonsFor(reasonsQuery.data ?? [], q);
  // Un motif qui ne convient plus au sens de la quantité est oublié.
  const chosenReason = reasons.find((r) => r.id === reasonId);
  const available = warehouseId ? Number(locations.data?.find((l) => l.warehouse_id === warehouseId)?.quantity_on_hand ?? 0)
    : Number(item?.quantity_on_hand ?? 0) - (locations.data ?? []).reduce((sum, l) => sum + Number(l.quantity_on_hand ?? 0), 0);
  const error = (entry.chosen && qty && entry.base === null ? tr("inventory:transactions.err_convert") : null)
    || validateAdjustment({ itemId, quantity: q, reason, reasonId: chosenReason?.id }, available, reasonRequired, Boolean(stockSettings?.negative_stock_allowed), Boolean(stockSettings?.adjustment_reason_from_list))
    || (cost && (!Number.isFinite(num(cost)) || num(cost) < 0) ? tr("inventory:transactions.err_cost") : null)
    || (!date ? tr("inventory:transactions.err_date") : null)
    || (trackingError ? tr(`inventory:tracking.${trackingError.key}`, trackingError.values) : null)
    || (itemId && !locations.isSuccess ? tr("inventory:transactions.err_loc_adj") : null);
  const close = () => { setItemId(""); setQty(""); setCost(""); setReason(""); setReasonId(""); setSections({}); setTracking(NO_TRACKING); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("inventory:transactions.adjustment")}</DialogTitle>
          <DialogDescription className="text-xs">
            {tr("inventory:transactions.adj_help")}
          </DialogDescription>
        </DialogHeader>
        {(itemsQuery.isError || warehousesQuery.isError) && <Alert variant="destructive"><AlertDescription>
          {tr("inventory:transactions.load_error")}<Button variant="outline" onClick={() => { void itemsQuery.refetch(); void warehousesQuery.refetch(); }}>{tr("inventory:control.retry")}</Button>
        </AlertDescription></Alert>}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="adj-item">{tr("inventory:transactions.c_item")}</Label>
            <select id="adj-item" className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={itemId} onChange={(e) => { setItemId(e.target.value); setTracking(NO_TRACKING); }}>
              <option value="">{tr("inventory:transactions.choose")}</option>
              {items.filter((i: any) => (i.item_type ?? "stock") === "stock" && i.status === "active").map((i: any) => <option key={i.id} value={i.id}>{i.code} — {i.name} ({tr("inventory:transactions.stock_qty", { qty: fmt(Number(i.quantity_on_hand ?? 0)) })})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="adj-warehouse">{tr("inventory:transactions.c_depot")}</Label>
              <select id="adj-warehouse" className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setTracking(NO_TRACKING); }}>
                <option value="">{tr("inventory:transactions.no_depot")}</option>
                {warehouses.filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="adj-date">{tr("inventory:transactions.c_date")}</Label>
              <Input id="adj-date" type="date" className="h-11 sm:h-8 text-base sm:text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="adj-qty">{tr("inventory:transactions.qty_pm")}</Label>
              <div className="flex items-center"><Input id="adj-qty" className="h-11 sm:h-8 text-base sm:text-xs text-right" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
                {item && <NotesGate module="Inventory">{() => <AdjustmentResult item={item} entry={entry} current={qty} onInsert={setQty} />}</NotesGate>}</div>
            </div>
            <EntryUnitSelect id="adj-unit" item={item} entry={entry} />
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="adj-cost">{tr("inventory:transactions.cost_surplus")}</Label>
              <Input id="adj-cost" className="h-11 sm:h-8 text-base sm:text-xs text-right" inputMode="decimal" disabled={!(q > 0)} value={cost}
                placeholder={item ? tr("inventory:transactions.avg_cost", { cost: fmt(Number(item.average_cost ?? 0)) }) : ""} onChange={(e) => setCost(e.target.value)} />
            </div>
          </div>
          <StockTrackingChoice id="adj" stock={tracked} value={tracking} onChange={setTracking} />
          {reasonsQuery.isError && <p role="alert" className="text-xs text-destructive">{reasonsQuery.error.message}</p>}
          {(reasonsQuery.data ?? []).some((r) => r.is_active) && <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="adj-reason-list">{tr("inventory:transactions.c_reason")}</Label>
            <select id="adj-reason-list" className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={chosenReason?.id ?? ""} onChange={(e) => setReasonId(e.target.value)}>
              <option value="">{tr("inventory:reasons.choose")}</option>
              {reasons.map((r) => <option key={r.id} value={r.id}>{r.code} {r.label}</option>)}
            </select>
            {chosenReason && <p className="text-xs text-muted-foreground">{[tr("inventory:reasons.used_account", { account: chosenReason.account ? `${chosenReason.account.code} ${chosenReason.account.name}` : tr("inventory:reasons.default_account") }),
              chosenReason.section && !sections[chosenReason.section.axis_id] ? tr("inventory:reasons.used_section", { section: `${chosenReason.section.code} ${chosenReason.section.name}` }) : ""].filter(Boolean).join(" · ")}</p>}
          </div>}
          <AnalyticSelectors idPrefix="adj" date={date} value={sections} onChange={(axis, v) => setSections((s) => ({ ...s, [axis]: v }))} />
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="adj-reason">{chosenReason ? tr("inventory:reasons.detail") : reasonRequired ? tr("inventory:transactions.reason_required") : tr("inventory:transactions.c_reason")}</Label>
            <Input id="adj-reason" className="h-11 sm:h-8 text-base sm:text-xs" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("inventory:transactions.reason_ph")} />
          </div>
          {itemId && <p className="text-xs text-muted-foreground">{tr("inventory:transactions.available_scope", { qty: fmt(available), unit: item?.unit ?? "" })}</p>}
          {entry.chosen && entry.base !== null && qty && <p className="text-xs text-muted-foreground" data-testid="entry-unit-base">
            {tr("inventory:transactions.base_cost", { qty: fmt(entry.base), unit: item?.unit ?? "", entry: entry.chosen.unit?.code ?? "" })}</p>}
          {locations.isError && <Button variant="outline" onClick={() => void locations.refetch()}>{tr("inventory:transactions.reload_loc")}</Button>}
          {item && q > 0 && !num(cost) && !Number(item.average_cost ?? 0) && <p className="rounded-md border border-warning bg-warning/10 p-2 text-xs" role="note" data-testid="adj-zero-cost">{tr("inventory:transactions.zero_cost")}</p>}
          {error && (itemId || qty || reason) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>{tr("inventory:transactions.cancel")}</Button>
          <Button size="sm" disabled={!!error || create.isPending || itemsQuery.isError || warehousesQuery.isError}
            onClick={() => create.mutate({ item_id: itemId, warehouse_id: warehouseId || null, quantity: entry.chosen ? entered : q, unit_cost: num(cost) || 0, date,
              reason: reason.trim(), reason_id: chosenReason?.id, analytic_values: Object.values(sections).filter(Boolean), batch_id: chosen.batchId || undefined, serial_numbers: chosen.serials, ...(entry.chosen ? { unit_id: entry.unitId } : {}) },
              { onSuccess: close })}>
            {create.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}{tr("inventory:transactions.save_adj")}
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
  const error = entry.chosen && qty && entry.base === null ? tr("inventory:transactions.err_convert") : !itemId ? tr("inventory:transactions.err_item") : !from || !to || from === to ? tr("inventory:transactions.err_two")
    : !Number.isFinite(q) || !(q > 0) ? tr("inventory:transactions.err_tr_qty")
    : !locations.isSuccess ? tr("inventory:transactions.err_loc_tr") : q > available ? tr("inventory:transactions.err_short", { qty: fmt(available) }) : null;
  const close = () => { setItemId(""); setQty(""); setNotes(""); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("inventory:transactions.transfer_title")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("inventory:transactions.transfer_help")}</DialogDescription>
        </DialogHeader>
        {(itemsQuery.isError || warehousesQuery.isError) && <Alert variant="destructive"><AlertDescription>
          {tr("inventory:transactions.load_error")}<Button variant="outline" onClick={() => { void itemsQuery.refetch(); void warehousesQuery.refetch(); }}>{tr("inventory:control.retry")}</Button>
        </AlertDescription></Alert>}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="tr-item">{tr("inventory:transactions.c_item")}</Label>
            <select id="tr-item" className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">{tr("inventory:transactions.choose")}</option>
              {items.filter((i: any) => (i.item_type ?? "stock") === "stock" && i.status === "active").map((i: any) => <option key={i.id} value={i.id}>{i.code} — {i.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[["tr-from", tr("inventory:transactions.from"), from, setFrom], ["tr-to", tr("inventory:transactions.to"), to, setTo]].map(([id, label, value, set]) => (
              <div key={id as string} className="space-y-1.5">
                <Label className="text-xs" htmlFor={id as string}>{label as string}</Label>
                <select id={id as string} className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs" value={value as string}
                  onChange={(e) => (set as (v: string) => void)(e.target.value)}>
                  <option value="">{tr("inventory:transactions.choose")}</option>
                  {warehouses.filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                </select>
              </div>
            ))}
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="tr-qty">{tr("inventory:transactions.c_qty")}</Label>
              <Input id="tr-qty" className="h-11 sm:h-8 text-base sm:text-xs text-right" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            <EntryUnitSelect id="tr-unit" item={trItem} entry={entry} />
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="tr-notes">{tr("inventory:transactions.note")}</Label>
              <Input id="tr-notes" className="h-11 sm:h-8 text-base sm:text-xs" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          {from && <p className="text-xs text-muted-foreground">{tr("inventory:transactions.available_from", { qty: fmt(available), unit: trItem?.unit ?? "" })}</p>}
          {entry.chosen && entry.base !== null && qty && <p className="text-xs text-muted-foreground">{tr("inventory:transactions.base_qty", { qty: fmt(entry.base), unit: trItem?.unit ?? "" })}</p>}
          {locations.isError && <Button variant="outline" onClick={() => void locations.refetch()}>{tr("inventory:transactions.reload_loc")}</Button>}
          {error && (itemId || qty) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>{tr("inventory:transactions.cancel")}</Button>
          <Button size="sm" disabled={!!error || transfer.isPending || itemsQuery.isError || warehousesQuery.isError}
            onClick={() => transfer.mutate({ item_id: itemId, from_wh: from, to_wh: to, qty: entry.chosen ? entered : q, notes: notes.trim() || undefined,
              ...(entry.chosen ? { unit_id: entry.unitId } : {}) }, { onSuccess: close })}>
            {tr("inventory:transactions.transfer")}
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
  useTranslation(["inventory", "maintenance"]);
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
  const TABS = ["movements", "transfers", "adjustments", "posting", "equipment", "stock-types", "reservations", "opening", ...(canCount ? ["campaigns", "inventory-cycle"] : []),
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
    piece: m.entry?.piece_number ?? "", motif: movementReason(m.reason, m.reference_type), numero: m.document_number ?? "",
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
    exportTable(f, shown(t).map((r) => ({ ...r, currency })), exportColumns(true), `mouvements-de-stock-${t}`);
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("inventory:control.bc_stocks") }, { label: tr("inventory:control.bc_module"), href: "/inventory" }, { label: tr("inventory:transactions.bc_tx") }]} />
      {!["equipment", "stock-types", "reservations", "opening"].includes(tab) && <GuidanceBanner title={tr("inventory:transactions.title_movements")}
        description={tr("inventory:transactions.banner")} />}

      <PageHeader className="mb-4" title={tr("inventory:transactions.title")} actions={<>
          {!["equipment", "stock-types", "reservations", "opening"].includes(tab) && perms.has("inventory.adjust") && (
            <Button size="sm" className="gap-1.5" ref={adjustmentTrigger} onClick={() => setAdjOpen(true)}><ClipboardEdit className="w-3.5 h-3.5" />{tr("inventory:transactions.adjustment")}</Button>
          )}
          {!["equipment", "stock-types", "reservations", "opening"].includes(tab) && perms.has("inventory.transfer") && (
            <Button size="sm" variant="outline" className="gap-1.5" ref={transferTrigger} onClick={() => setTrOpen(true)}><ArrowLeftRight className="w-3.5 h-3.5" />{tr("inventory:transactions.transfer_btn")}</Button>
          )}
          {canExport && currency && !movementsQuery.isError && ["movements", "transfers", "adjustments", "posting"].includes(tab) &&
            <ExportMenu size="sm" variant="outline" className="gap-1.5" data-testid="btn-export-csv" onPick={(f) => void exporter(f)}><Download className="w-3.5 h-3.5" />{tr("inventory:transactions.export")}</ExportMenu>}
        </>} />

      {!["equipment", "stock-types", "reservations", "opening"].includes(tab) && !currency && <Alert><AlertDescription>{tr("inventory:transactions.currency_needed")}<Button variant="outline" onClick={() => void currencyQuery.refetch()}>{tr("inventory:transactions.reload_currency")}</Button></AlertDescription></Alert>}
      <Tabs value={tab} onValueChange={(v) => setSearchParams((sp) => {
        sp.set("tab", v);
        sp.delete("campaign");
        sp.delete("depot");
        sp.delete("movement");
        return sp;
      }, { replace: true })}>
        <TabsList className="h-auto flex-wrap justify-start mb-4">
          <TabsTrigger value="movements">{tr("inventory:transactions.tab_movements", { count: rows.length })}</TabsTrigger>
          <TabsTrigger value="transfers">{tr("inventory:transactions.tab_transfers")}</TabsTrigger>
          <TabsTrigger value="adjustments">{tr("inventory:transactions.tab_adjustments")}</TabsTrigger>
          {canCatalog && <TabsTrigger value="campaign-catalog">{tr("inventory:transactions.tab_catalog")}</TabsTrigger>}
          {canCount && <TabsTrigger value="campaigns">{tr("inventory:transactions.tab_campaigns")}</TabsTrigger>}
          {canCount && <TabsTrigger value="inventory-cycle">{tr("inventory:transactions.tab_cycle")}</TabsTrigger>}
          {canReview && <TabsTrigger value="campaign-control">{tr("inventory:transactions.tab_control")}</TabsTrigger>}
          <TabsTrigger value="stock-types">{t("inventoryStockTypes.title")}</TabsTrigger>
          <TabsTrigger value="reservations">{t("inventoryReservations.title")}</TabsTrigger>
          <TabsTrigger value="equipment">{t("equipment.title")}</TabsTrigger>
          <TabsTrigger value="opening">{tr("inventory:transactions.tab_opening")}</TabsTrigger>
          <TabsTrigger value="posting">{tr("inventory:transactions.tab_posting")}</TabsTrigger>
        </TabsList>
        {(["movements", "transfers", "adjustments"] as MovementTab[]).map((t) => (
          <TabsContent key={t} value={t}>
            <MovementsTable rows={shown(t)} currency={currency} canExport={canExport && !movementsQuery.isError && !isLoading} canReview={canReview}
              pending={!!isLoading} error={movementsQuery.error} retry={() => void movementsQuery.refetch()}
              empty={t === "movements" ? tr("inventory:transactions.empty_all") : tr("inventory:transactions.empty_type")} />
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
        <TabsContent value="opening"><StockOpening /></TabsContent>
        <TabsContent value="reservations"><StockReservationsPanel /></TabsContent>
        <TabsContent value="stock-types"><Card><CardContent className="p-4"><StockTypesPanel /></CardContent></Card></TabsContent>
        <TabsContent value="equipment">
          {tenantId ? <InventoryEquipmentRegistry key={tenantId} tenantId={tenantId} />
            : <p className="text-sm text-muted-foreground">{t("equipment.notLoaded")}</p>}
        </TabsContent>
        <TabsContent value="posting" className="space-y-4">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">{tr("inventory:transactions.posting_title")}</h2>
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

