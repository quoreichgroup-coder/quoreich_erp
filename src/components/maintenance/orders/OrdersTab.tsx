import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { formatDate, formatHours, formatMoney, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PickListDialog } from "@/components/maintenance/orders/PickList";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { PaginationBar } from "@/components/DataTableControls";
import { useTableFeatures } from "@/hooks/use-table-features";
import { GridNoMatch, GridStatus, useGrid } from "../common/grid";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { maintenanceAction, useMaintenanceOrder, useMaintenanceOrderList, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  ORDER_STATUS_LABEL, PRIORITY_LABEL, bulkOrderTargets, operationIsFinal, orderActions, type MaintenanceOrderListOperation, type MaintenanceOrderSummary, type MaintenanceSetup, type MaintenanceWriteAction,
} from "@/lib/maintenance";
import { appConfirm } from "@/lib/app-dialogs";
import { keepDialogError } from "@/lib/maintenance-feedback";
import { tr } from "@/i18n";
import { filterActive } from "@/lib/maintenance-grid";
import { ListToolbar, PageSizeFooter, useListFilter, usePageSize } from "@/components/maintenance/common/lists";
import { ReasonDialog, DirectOrderDialog } from "@/components/maintenance/orders/OrderDialogs";
import { OrderPanel } from "@/components/maintenance/orders/OrderPanel";
import { orderPartsText, partStatusLabel } from "@/lib/maintenance-parts";
import { treeOrder } from "@/lib/maintenance-order-tree";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

// ─── Ordres de travail ───

const linkId = (id: string) => `eam-order-link-${id}`;
const orderId = (o: MaintenanceOrderSummary) => o.id;
const orderExportColumns = (currency: string): { key: keyof MaintenanceOrderSummary; header: string }[] => [
  { key: "number", header: "N°" }, { key: "title", header: tr("maintenance:messages.objet") }, { key: "equipment_code", header: tr("maintenance:messages.equipement") },
  { key: "parent_number", header: tr("maintenance:tree.export_parent") },
  { key: "status", header: tr("maintenance:messages.statut") }, { key: "waiting", header: tr("maintenance:waits.column") }, { key: "parts", header: tr("maintenance:supply.column") }, { key: "priority", header: tr("maintenance:messages.priorite") }, { key: "planned_start", header: tr("maintenance:messages.debut_prevu") },
  { key: "planned_hours", header: tr("maintenance:messages.heures_prevues") }, { key: "actual_hours", header: tr("maintenance:messages.heures_reelles") }, { key: "parts_value", header: tr("maintenance:messages.pieces_xof", { currency }) },
];

export function OrdersTab({ tenantId, setup, selected, onSelect }: {
  tenantId: string; setup: MaintenanceSetup; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const { user } = useAuth();
  const currency = useTenantCurrency();
  const [filter, filterState] = useListFilter();
  // V464 : retard et période sur les dates prévues, filtrés par la base comme le statut et la recherche.
  const [late, setLate] = useState(false);
  const [params] = useSearchParams();
  const [waiting, setWaiting] = useState(() => params.get("waiting") === "1");
  // V504 : ordres dont une pièce à sortir n'est pas en stock.
  const [short, setShort] = useState(false);
  const [planned, setPlanned] = useState({ from: "", to: "" });
  const list = useMaintenanceOrderList(tenantId, { ...filter, late, waiting, partsShort: short, plannedFrom: planned.from || undefined, plannedTo: planned.to || undefined });
  // Vue arborescente : les sous-ordres suivent leur ordre supérieur quand il est dans la liste, avec un retrait.
  const [asTree, setAsTree] = useState(false);
  const received = list.data?.rows;
  const { rows, depth } = useMemo(() => {
    const flat = received ?? [];
    if (!asTree) return { rows: flat, depth: new Map<string, number>() };
    const ordered = treeOrder(flat);
    return { rows: ordered.map((x) => x.row), depth: new Map(ordered.map((x) => [x.row.id, x.depth])) };
  }, [received, asTree]);
  const hasWaits = (received ?? []).some((o) => o.waiting);
  const hasParts = (received ?? []).some((o) => o.parts);
  const hasTree = (received ?? []).some((o) => o.parent_id || (o.children ?? 0) > 0);
  const sel = useSelection(rows, orderId);
  const { run: runWithReply, busy: creating } = useMaintenanceRun(tenantId);
  const [direct, setDirect] = useState(false);
  const bulk = useBulkRun();
  const [cancelling, setCancelling] = useState(false);
  const [picking, setPicking] = useState<string[] | null>(null);
  const pickable = sel.chosen.filter((o) => o.status === "released" || o.status === "in_progress").map((o) => o.id);
  // Actions de ligne : créer, ouvrir, modifier et annuler se lisent sans ouvrir l'ordre. Mêmes règles que la fiche.
  const [cancelOne, setCancelOne] = useState<MaintenanceOrderSummary | null>(null);
  const [startWith, setStartWith] = useState<"edit" | "header" | null>(null);
  const rowCan = (o: MaintenanceOrderSummary) => orderActions({ ...o, confirmations: [], operations: [] }, user?.id, setup.permissions, setup.settings.release_second_person);
  const targets = bulkOrderTargets(sel.chosen, user?.id, setup.permissions, setup.settings.release_second_person);
  const versionOf = (id: string) => rows.find((o) => o.id === id)?.version;
  const runBulk = (ids: string[], action: MaintenanceWriteAction, extra: Record<string, unknown>, done: string) =>
    bulk.mutateAsync({ ids, done, invalidate: ["maintenance"],
      run: async (id) => { await maintenanceAction(tenantId, action, { id, expected_version: versionOf(id), ...extra }); } })
      .then((result) => { if (result.echecs.length === 0) sel.clear(); return result; });
  // Audit S2 : l'export suit le droit maintenance.export, comme les garanties et les réclamations.
  const canExport = setup.permissions["maintenance.export"] === true;
  const exportRows = (format: ExportFormat, source: MaintenanceOrderSummary[] = sel.chosen) => exportTable(format,
    source.map((o) => ({ ...o, waiting: o.waiting?.reason_label ?? "", parts: orderPartsText(o.parts), status: ORDER_STATUS_LABEL[o.status], priority: PRIORITY_LABEL[o.priority] })),
    orderExportColumns(currency), "ordres-de-travail", tr("maintenance:messages.ordres_de_travail"));
  // À la fermeture (bouton ou Retour), le focus revient sur l'ordre quitté : le clavier reprend où il en était.
  const lastOpened = useRef<string | null>(null);
  useEffect(() => {
    if (selected) lastOpened.current = selected;
    else if (lastOpened.current) { document.getElementById(linkId(lastOpened.current))?.focus(); lastOpened.current = null; }
  }, [selected]);
  // Sur tablette ou à côté du détail, la liste n'a pas la place des chiffres : ils sont dans l'ordre ouvert.
  const figures = selected ? "text-right md:hidden" : "md:text-right md:max-xl:hidden";
  const statuses = [{ value: "draft,released,in_progress", label: tr("maintenance:ui.open_group_orders") }, { value: "draft,released", label: tr("maintenance:ui.todo_orders") },
    ...Object.entries(ORDER_STATUS_LABEL).map(([value, label]) => ({ value, label }))];
  // Lignes dépliées : les opérations de l'ordre s'affichent sous sa ligne, lues à la demande.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setExpanded((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  // Les colonnes sont décrites avant la grille : elles lisent l'état du filtre des opérations par cette référence, à jour au rendu des lignes.
  const operationsFilteredRef = useRef(false);
  const isOpenRef = (id: string) => operationsFilteredRef.current || expanded.has(id);
  // Situations : raccourcis du filtre de statut porté par la base, pas un second filtre.
  const situations = [{ value: "", late: false, waiting: false, short: false, label: tr("maintenance:orders_list.tab_all") },
    { value: "draft,released,in_progress", late: false, waiting: false, short: false, label: tr("maintenance:orders_list.tab_open") },
    { value: "technically_closed", late: false, waiting: false, short: false, label: tr("maintenance:orders_list.tab_done") },
    { value: "", late: true, waiting: false, short: false, label: tr("maintenance:orders_list.tab_late") },
    { value: "", late: false, waiting: true, short: false, label: tr("maintenance:waits.tab") },
    { value: "", late: false, waiting: false, short: true, label: tr("maintenance:supply.tab") }];
  const operationsText = (o: MaintenanceOrderSummary) => (o.operations ?? []).map((op) => `${op.description} ${op.work_center_code ?? ""}`).join(" · ");
  const grid = useGrid<MaintenanceOrderSummary>("orders", [
    { key: "select", label: "", kind: "selection", pin: "start",
      render: (o) => <SelectCell sel={sel} id={o.id} label={tr("maintenance:tpl.select_order", { number: o.number })} /> },
    { key: "number", label: tr("maintenance:transactions.n"), kind: "primary", text: (o) => `${o.number} ${o.title ?? ""}`, sort: (o) => o.number,
      cellClassName: "font-mono text-xs",
      cell: (o) => <span className="flex items-start gap-1">
        <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 md:size-6" aria-expanded={isOpenRef(o.id)}
          data-testid={`eam-order-expand-${o.number}`}
          aria-label={tr(isOpenRef(o.id) ? "maintenance:orders_list.collapse" : "maintenance:orders_list.expand", { number: o.number })}
          onClick={(e) => { e.stopPropagation(); toggle(o.id); }}>
          {isOpenRef(o.id) ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}</Button>
        <Link id={linkId(o.id)} to={{ search: `?tab=orders&order=${o.id}` }} onClick={(e) => e.stopPropagation()}
        aria-current={o.id === selected ? "true" : undefined}
        style={depth.get(o.id) ? { paddingInlineStart: `${depth.get(o.id)! * 1.25}rem` } : undefined}
        className="block rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11">
        {o.number}{" "}<span className="block font-sans text-muted-foreground">{o.title}</span>
        {(o.children ?? 0) > 0 && <span className="block font-sans text-muted-foreground" data-testid="eam-order-children-count">{tr("maintenance:tree.list_children", { n: o.children })}</span>}</Link></span> },
    ...(hasTree ? [{ key: "parent", label: tr("maintenance:tree.list_parent"), text: (o: MaintenanceOrderSummary) => o.parent_number ?? "",
      headClassName: selected ? "md:hidden" : "md:max-lg:hidden", cellClassName: `font-mono text-xs ${selected ? "md:hidden" : "md:max-lg:hidden"}`,
      cell: (o: MaintenanceOrderSummary) => o.parent_number ?? "—" }] : []),
    { key: "equipment", label: tr("maintenance:transactions.equipement"), text: (o) => o.equipment_code, cell: (o) => o.equipment_code },
    { key: "status", label: tr("maintenance:transactions.statut"), text: (o) => ORDER_STATUS_LABEL[o.status],
      external: { value: filterState.status, set: filterState.setStatus, options: statuses },
      cell: (o) => <MaintenanceStatus status={o.status} label={ORDER_STATUS_LABEL[o.status]} /> },
    // La colonne n'apparaît que si un ordre de la liste attend.
    ...(hasWaits ? [{ key: "waiting", label: tr("maintenance:waits.column"), filter: "values" as const, text: (o: MaintenanceOrderSummary) => o.waiting?.reason_label ?? "—",
      cell: (o: MaintenanceOrderSummary) => o.waiting ? <><span className="font-medium">{o.waiting.reason_label}</span>
        {o.waiting.expected_on && <span className="block text-xs text-muted-foreground">{tr("maintenance:waits.expected_on", { day: formatDate(o.waiting.expected_on) })}</span>}</> : "—" }] : []),
    ...(hasParts ? [{ key: "parts_status", label: tr("maintenance:supply.column"), filter: "values" as const, text: (o: MaintenanceOrderSummary) => o.parts ? partStatusLabel(o.parts.status) : "—",
      headClassName: selected ? "md:hidden" : "md:max-lg:hidden", cellClassName: selected ? "md:hidden" : "md:max-lg:hidden",
      cell: (o: MaintenanceOrderSummary) => o.parts ? <><MaintenanceStatus status={`part_${o.parts.status}`} label={partStatusLabel(o.parts.status)} />
        {o.parts.expected_on && <span className="block text-xs text-muted-foreground">{tr("maintenance:supply.expected_on", { day: formatDate(o.parts.expected_on) })}</span>}</> : "—" }] : []),
    { key: "operations", label: tr("maintenance:transactions.operations"), headClassName: selected ? "md:hidden" : "md:max-xl:hidden",
      cellClassName: selected ? "md:hidden" : "md:max-xl:hidden", text: operationsText, sort: (o) => o.operations?.length ?? 0,
      cell: (o) => o.operations ? o.operations.length : "—" },
    { key: "planned_cost", label: tr("maintenance:orders_list.col_planned_cost"), headClassName: figures, cellClassName: figures,
      text: (o) => o.planned_cost == null ? "" : formatMoney(o.planned_cost), sort: (o) => o.planned_cost ?? null,
      cell: (o) => o.planned_cost == null ? "—" : formatMoney(o.planned_cost) },
    { key: "hours", label: tr("maintenance:transactions.heures"), headClassName: figures, cellClassName: figures,
      text: (o) => formatHours(o.actual_hours), sort: (o) => o.actual_hours, cell: (o) => formatHours(o.actual_hours) },
    { key: "parts", label: tr("maintenance:transactions.pieces"), headClassName: figures, cellClassName: figures,
      text: (o) => formatMoney(o.parts_value), sort: (o) => o.parts_value, cell: (o) => formatMoney(o.parts_value) },
    // L'ordre ouvert porte déjà toutes ses commandes : la colonne ne s'affiche que sur la liste seule.
    ...(selected ? [] : [{ key: "actions", label: tr("maintenance:orders_list.col_actions"), kind: "actions" as const, pin: "end" as const,
      // Sur tablette la liste n'a pas la place : la ligne ouvre l'ordre, qui porte ses commandes.
      headClassName: "text-right md:max-xl:hidden", cellClassName: "text-right md:max-xl:hidden",
      cell: (o: MaintenanceOrderSummary) => { const a = rowCan(o); return <div className="flex flex-wrap justify-end gap-1 max-md:justify-start" data-testid={`eam-order-row-actions-${o.number}`}>
        <Button type="button" size="sm" variant="outline" aria-label={tr("maintenance:orders_list.row_open_label", { number: o.number })}
          onClick={(e) => { e.stopPropagation(); onSelect(o.id); }}>{tr("maintenance:orders_list.row_open")}</Button>
        {(a.edit || a.header) && <Button type="button" size="sm" variant="outline" aria-label={tr("maintenance:orders_list.row_edit_label", { number: o.number })}
          onClick={(e) => { e.stopPropagation(); setStartWith(a.edit ? "edit" : "header"); onSelect(o.id); }}>{tr("maintenance:orders_list.row_edit")}</Button>}
        {a.cancel && <Button type="button" size="sm" variant="ghost" aria-label={tr("maintenance:orders_list.row_cancel_label", { number: o.number })}
          onClick={(e) => { e.stopPropagation(); setCancelOne(o); }}>{tr("maintenance:orders_list.row_cancel")}</Button>}
      </div>; } }]),
  ], rows);
  // Un filtre posé sur la colonne des opérations déplie les ordres retenus : l'opération cherchée se voit sans clic.
  const operationsFiltered = filterActive(grid.filters.operations);
  operationsFilteredRef.current = operationsFiltered;
  const isOpen = isOpenRef;
  const [pageSize, setPageSize] = usePageSize();
  const table = useTableFeatures({ data: grid.rows, pageSize });
  const firstPage = table.setPage;
  useEffect(() => { firstPage(0); }, [grid.viewKey, firstPage]);
  // Une ligne masquée par un filtre de colonne ne doit pas rester dans une action groupée.
  const clearSelection = sel.clear;
  useEffect(() => { clearSelection(); }, [grid.filterKey, clearSelection]);
  return <div className={selected ? "grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]" : undefined}>
    {/* Sous 1280 px, l'ordre ouvert remplace la liste : « Fermer » ou Retour y ramène, filtres et page conservés. */}
    <Card className={selected ? "max-xl:hidden" : undefined}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:transactions.ordres_de_travail")}</CardTitle>
        <div className="flex flex-wrap items-center gap-2 max-md:w-full">
          {/* Sans ligne cochée, l'export porte sur toute la sélection filtrée et triée, pas sur la page affichée. */}
          {canExport && <span data-testid="eam-orders-export"><ExportMenu size="sm" variant="outline" disabled={grid.rows.length === 0}
            onPick={(format) => exportRows(format, sel.chosen.length > 0 ? sel.chosen : grid.rows)}>
            {sel.chosen.length > 0 ? tr("maintenance:orders_list.export_checked", { n: sel.chosen.length }) : tr("maintenance:orders_list.export_all", { n: grid.rows.length })}</ExportMenu></span>}
          <Button size="sm" variant="outline" data-testid="eam-direct-order"
            disabled={setup.permissions["maintenance.plan"] !== true || setup.equipment.length === 0}
            onClick={() => setDirect(true)}>{tr("maintenance:audit.direct_order")}</Button>
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0 pb-4">
        <LoadError query={list} className="px-6" />
        <div role="group" aria-label={tr("maintenance:orders_list.situation")} className="mb-3 flex flex-wrap gap-1 px-6" data-testid="eam-orders-situations">
          {situations.map((s) => { const on = filterState.status === s.value && late === s.late && waiting === s.waiting && short === s.short;
            return <Button key={s.label} type="button" size="sm" variant={on ? "default" : "outline"}
              aria-pressed={on} className="max-md:min-h-11" onClick={() => { setLate(s.late); setWaiting(s.waiting); setShort(s.short); filterState.setStatus(s.value); }}>{s.label}</Button>; })}
        </div>
        <fieldset className="mb-3 flex flex-wrap items-end gap-3 px-6" data-testid="eam-orders-planned">
          <legend className="sr-only">{tr("maintenance:orders_list.planned_period")}</legend>
          {(["from", "to"] as const).map((k) => <div key={k} className="space-y-1 max-md:w-full">
            <label htmlFor={`eam-orders-planned-${k}`} className="text-sm">{tr(`maintenance:orders_list.planned_${k}`)}</label>
            <input id={`eam-orders-planned-${k}`} type="date" value={planned[k]} max={k === "from" ? planned.to || undefined : undefined}
              min={k === "to" ? planned.from || undefined : undefined}
              className="block h-11 w-full rounded-md border border-input bg-background px-2 text-sm md:h-9 md:w-auto"
              onChange={(e) => setPlanned((old) => ({ ...old, [k]: e.target.value }))} /></div>)}
          {(planned.from || planned.to) && <Button type="button" size="sm" variant="ghost" className="max-md:min-h-11"
            onClick={() => setPlanned({ from: "", to: "" })}>{tr("maintenance:orders_list.planned_clear")}</Button>}
        </fieldset>
        <div className="px-6"><ListToolbar prefix="eam-orders" state={filterState} shown={rows.length} total={list.data?.total ?? 0}
          statuses={statuses} /></div>
        <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="eam-orders-bulk">
          <BulkButton count={targets.release.length} label={tr("maintenance:transactions.liberer")} disabled={bulk.isPending}
            onClick={async () => {
              if (await appConfirm(tr("maintenance:unsaved.confirm_bulk_release", { n: targets.release.length })))
                await runBulk(targets.release, "release_order", {}, tr("maintenance:messages.ordre_s_libere_s"));
            }} />
          <BulkButton count={pickable.length} label={tr("maintenance:pick.button")} disabled={bulk.isPending || pickable.length > 50} onClick={() => setPicking(pickable)} />
          <BulkButton count={targets.cancel.length} label={tr("maintenance:transactions.annuler")} danger disabled={bulk.isPending} onClick={() => setCancelling(true)} />
          {canExport && <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={exportRows}>{tr("maintenance:transactions.exporter")}</ExportMenu>}
        </BulkBar>
        {hasTree && <div className="flex min-h-11 items-center gap-2 px-6" data-testid="eam-orders-tree-toggle">
          <Switch id="eam-orders-tree" checked={asTree} onCheckedChange={setAsTree} aria-describedby="eam-orders-tree-help" />
          <Label htmlFor="eam-orders-tree">{tr("maintenance:tree.tree_view")}</Label>
          <span id="eam-orders-tree-help" className="text-xs text-muted-foreground max-md:hidden">{tr("maintenance:tree.tree_view_help")}</span></div>}
        <GridStatus grid={grid} total={list.data?.total} className="px-6" />
        <Table aria-label={tr("maintenance:transactions.ordres_de_travail")} mobileColumns={grid.mobileColumns}>
          <TableHeader><TableRow>
            {grid.heads({ select: <SelectAllHead sel={sel} pageIds={table.pagedData.map(orderId)} label={tr("maintenance:transactions.selectionner_tous_les_ordres")} /> })}
          </TableRow></TableHeader>
          <TableBody>
            {table.pagedData.map((o) => <Fragment key={o.id}>
              <TableRow data-state={o.id === selected ? "selected" : undefined}
                className="cursor-pointer" onClick={() => onSelect(o.id)}>{grid.cells(o)}</TableRow>
              {isOpen(o.id) && <TableRow data-testid={`eam-order-operations-${o.number}`}>
                <TableCell colSpan={grid.span} className="bg-muted/30">{o.operations
                  ? <OperationsTable number={o.number} operations={o.operations} />
                  : <OrderOperations tenantId={tenantId} id={o.id} />}</TableCell></TableRow>}
            </Fragment>)}
            <GridNoMatch grid={grid} />
            {list.data?.rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
              {tr("maintenance:transactions.aucun_ordre_creez_en_un_depuis_une_notification")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={pageSize}
          onPageChange={table.setPage} />
        <PageSizeFooter id="eam-orders" total={table.totalItems} size={pageSize} onChange={(next) => { setPageSize(next); table.setPage(0); }} />
      </CardContent>
    </Card>
    {selected && <OrderPanel tenantId={tenantId} setup={setup} id={selected} onClose={() => onSelect(null)}
      startWith={startWith} onStarted={() => setStartWith(null)} />}
    {picking && <PickListDialog tenantId={tenantId} ids={picking} canIssue={setup.permissions["maintenance.execute"] === true} onClose={() => setPicking(null)} />}
    {cancelOne && <ReasonDialog title={tr("maintenance:orders_list.row_cancel_title", { number: cancelOne.number })} busy={bulk.isPending} onClose={() => setCancelOne(null)}
      help={tr("maintenance:supply.cancel_keeps")} onSubmit={(reason) => runBulk([cancelOne.id], "cancel_order", { reason }, tr("maintenance:messages.ordre_s_annule_s")).then((result) => {
        if (result.echecs.length === 0) setCancelOne(null);
        else keepDialogError([...new Set(result.echecs)].join(" · "));
      })} />}
    {direct && <DirectOrderDialog tenantId={tenantId} setup={setup} busy={creating} onClose={() => setDirect(false)} onSubmit={async (data) => {
      const reply = await runWithReply("create_direct_order", data, tr("maintenance:audit.direct_order_done")) as { order?: { id?: string } } | null;
      if (reply) { setDirect(false); onSelect(reply.order?.id ?? null); }
    }} />}
    {cancelling && <ReasonDialog title={tr("maintenance:tpl.cancel_n", { n: targets.cancel.length })} busy={bulk.isPending} onClose={() => setCancelling(false)}
      help={tr("maintenance:supply.cancel_keeps")} onSubmit={(reason) => runBulk(targets.cancel, "cancel_order", { reason }, tr("maintenance:messages.ordre_s_annule_s")).then((result) => {
        if (result.echecs.length === 0) setCancelling(false);
        else keepDialogError([...new Set(result.echecs)].join(" · "));
      })} />}
  </div>;
}

/** Opérations d'un ordre déplié dans la liste : poste, heures prévues et réelles, effectif, état. Lecture seule. */
function OrderOperations({ tenantId, id }: { tenantId: string; id: string }) {
  const order = useMaintenanceOrder(tenantId, id);
  if (order.isPending) return <p className="text-sm text-muted-foreground">{tr("maintenance:transactions.chargement")}</p>;
  if (!order.data) return <LoadError query={order} />;
  const o = order.data;
  return <OperationsTable number={o.number} operations={o.operations.map((op) => ({ id: op.id, seq: op.seq, description: op.description,
    planned_hours: op.planned_hours, actual_hours: op.actual_hours, crew_size: op.crew_size ?? null, work_center_code: op.work_center_code ?? null,
    done: operationIsFinal(op.id, o.confirmations) }))} />;
}

function OperationsTable({ number, operations }: { number: string; operations: MaintenanceOrderListOperation[] }) {
  if (operations.length === 0) return <p className="text-sm text-muted-foreground">{tr("maintenance:orders_list.no_operations")}</p>;
  const state = (op: MaintenanceOrderListOperation) => op.done ? tr("maintenance:orders_list.op_done")
    : Number(op.actual_hours) > 0 ? tr("maintenance:orders_list.op_started") : tr("maintenance:orders_list.op_todo");
  return <table className="w-full text-sm" aria-label={tr("maintenance:orders_list.operations_of", { number })}>
    <thead className="text-xs text-muted-foreground max-md:sr-only"><tr>
      <th scope="col" className="py-1 text-left font-medium">{tr("maintenance:ui.operation")}</th>
      <th scope="col" className="py-1 text-left font-medium">{tr("maintenance:orders_list.col_center")}</th>
      <th scope="col" className="py-1 text-right font-medium">{tr("maintenance:ui.planned")}</th>
      <th scope="col" className="py-1 text-right font-medium">{tr("maintenance:ui.actual")}</th>
      <th scope="col" className="py-1 text-right font-medium">{tr("maintenance:orders_list.col_crew")}</th>
      <th scope="col" className="py-1 text-left font-medium md:pl-4">{tr("maintenance:orders_list.col_state")}</th>
    </tr></thead>
    <tbody>{operations.map((op) => <tr key={op.id} className="border-t border-border/60 max-md:flex max-md:flex-wrap max-md:gap-x-3 max-md:py-1">
      <td className="py-1 max-md:w-full max-md:font-medium">{op.seq}. {op.description}</td>
      <td className="py-1">{op.work_center_code ?? "—"}</td>
      <td className="py-1 md:text-right">{formatHours(op.planned_hours)}</td>
      <td className="py-1 md:text-right">{formatHours(op.actual_hours)}</td>
      <td className="py-1 md:text-right">{op.crew_size ?? "—"}</td>
      <td className="py-1 md:pl-4">{state(op)}</td>
    </tr>)}</tbody>
  </table>;
}
