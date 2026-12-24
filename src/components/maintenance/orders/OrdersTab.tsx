import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { PaginationBar } from "@/components/DataTableControls";
import { useTableFeatures } from "@/hooks/use-table-features";
import { GridNoMatch, GridStatus, useGrid } from "../common/grid";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { maintenanceAction, useMaintenanceOrderList, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  ORDER_STATUS_LABEL, PRIORITY_LABEL, bulkOrderTargets, type MaintenanceOrderSummary, type MaintenanceSetup, type MaintenanceWriteAction,
} from "@/lib/maintenance";
import { appConfirm } from "@/lib/app-dialogs";
import { keepDialogError } from "@/lib/maintenance-feedback";
import { tr } from "@/i18n";
import { PAGE_SIZE, ListToolbar, useListFilter } from "@/components/maintenance/common/lists";
import { ReasonDialog, DirectOrderDialog } from "@/components/maintenance/orders/OrderDialogs";
import { OrderPanel } from "@/components/maintenance/orders/OrderPanel";
import { treeOrder } from "@/lib/maintenance-order-tree";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

// ─── Ordres de travail ───

const linkId = (id: string) => `eam-order-link-${id}`;
const orderId = (o: MaintenanceOrderSummary) => o.id;
const ORDER_EXPORT_COLUMNS: { key: keyof MaintenanceOrderSummary; header: string }[] = [
  { key: "number", header: "N°" }, { key: "title", header: tr("maintenance:messages.objet") }, { key: "equipment_code", header: tr("maintenance:messages.equipement") },
  { key: "parent_number", header: tr("maintenance:tree.export_parent") },
  { key: "status", header: tr("maintenance:messages.statut") }, { key: "priority", header: tr("maintenance:messages.priorite") }, { key: "planned_start", header: tr("maintenance:messages.debut_prevu") },
  { key: "planned_hours", header: tr("maintenance:messages.heures_prevues") }, { key: "actual_hours", header: tr("maintenance:messages.heures_reelles") }, { key: "parts_value", header: tr("maintenance:messages.pieces_xof") },
];

export function OrdersTab({ tenantId, setup, selected, onSelect }: {
  tenantId: string; setup: MaintenanceSetup; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const { user } = useAuth();
  const [filter, filterState] = useListFilter();
  const list = useMaintenanceOrderList(tenantId, filter);
  // Vue arborescente : les sous-ordres suivent leur ordre supérieur quand il est dans la liste, avec un retrait.
  const [asTree, setAsTree] = useState(false);
  const received = list.data?.rows;
  const { rows, depth } = useMemo(() => {
    const flat = received ?? [];
    if (!asTree) return { rows: flat, depth: new Map<string, number>() };
    const ordered = treeOrder(flat);
    return { rows: ordered.map((x) => x.row), depth: new Map(ordered.map((x) => [x.row.id, x.depth])) };
  }, [received, asTree]);
  const hasTree = (received ?? []).some((o) => o.parent_id || (o.children ?? 0) > 0);
  const sel = useSelection(rows, orderId);
  const { run: runWithReply, busy: creating } = useMaintenanceRun(tenantId);
  const [direct, setDirect] = useState(false);
  const bulk = useBulkRun();
  const [cancelling, setCancelling] = useState(false);
  const targets = bulkOrderTargets(sel.chosen, user?.id, setup.permissions, setup.settings.release_second_person);
  const versionOf = (id: string) => rows.find((o) => o.id === id)?.version;
  const runBulk = (ids: string[], action: MaintenanceWriteAction, extra: Record<string, unknown>, done: string) =>
    bulk.mutateAsync({ ids, done, invalidate: ["maintenance"],
      run: async (id) => { await maintenanceAction(tenantId, action, { id, expected_version: versionOf(id), ...extra }); } })
      .then((result) => { if (result.echecs.length === 0) sel.clear(); return result; });
  const exportRows = (format: ExportFormat) => exportTable(format,
    sel.chosen.map((o) => ({ ...o, status: ORDER_STATUS_LABEL[o.status], priority: PRIORITY_LABEL[o.priority] })),
    ORDER_EXPORT_COLUMNS, "ordres-de-travail", tr("maintenance:messages.ordres_de_travail"));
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
  const grid = useGrid<MaintenanceOrderSummary>("orders", [
    { key: "select", label: "", kind: "selection", pin: "start",
      render: (o) => <SelectCell sel={sel} id={o.id} label={tr("maintenance:tpl.select_order", { number: o.number })} /> },
    { key: "number", label: tr("maintenance:transactions.n"), kind: "primary", text: (o) => `${o.number} ${o.title ?? ""}`, sort: (o) => o.number,
      cellClassName: "font-mono text-xs",
      cell: (o) => <Link id={linkId(o.id)} to={{ search: `?tab=orders&order=${o.id}` }} onClick={(e) => e.stopPropagation()}
        aria-current={o.id === selected ? "true" : undefined}
        style={depth.get(o.id) ? { paddingInlineStart: `${depth.get(o.id)! * 1.25}rem` } : undefined}
        className="block rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11">
        {o.number}{" "}<span className="block font-sans text-muted-foreground">{o.title}</span>
        {(o.children ?? 0) > 0 && <span className="block font-sans text-muted-foreground" data-testid="eam-order-children-count">{tr("maintenance:tree.list_children", { n: o.children })}</span>}</Link> },
    ...(hasTree ? [{ key: "parent", label: tr("maintenance:tree.list_parent"), text: (o: MaintenanceOrderSummary) => o.parent_number ?? "",
      headClassName: selected ? "md:hidden" : "md:max-lg:hidden", cellClassName: `font-mono text-xs ${selected ? "md:hidden" : "md:max-lg:hidden"}`,
      cell: (o: MaintenanceOrderSummary) => o.parent_number ?? "—" }] : []),
    { key: "equipment", label: tr("maintenance:transactions.equipement"), text: (o) => o.equipment_code, cell: (o) => o.equipment_code },
    { key: "status", label: tr("maintenance:transactions.statut"), text: (o) => ORDER_STATUS_LABEL[o.status],
      external: { value: filterState.status, set: filterState.setStatus, options: statuses },
      cell: (o) => <MaintenanceStatus status={o.status} label={ORDER_STATUS_LABEL[o.status]} /> },
    { key: "hours", label: tr("maintenance:transactions.heures"), headClassName: figures, cellClassName: figures,
      text: (o) => formatHours(o.actual_hours), sort: (o) => o.actual_hours, cell: (o) => formatHours(o.actual_hours) },
    { key: "parts", label: tr("maintenance:transactions.pieces"), headClassName: figures, cellClassName: figures,
      text: (o) => formatMoney(o.parts_value), sort: (o) => o.parts_value, cell: (o) => formatMoney(o.parts_value) },
  ], rows);
  const table = useTableFeatures({ data: grid.rows, pageSize: PAGE_SIZE });
  const firstPage = table.setPage;
  useEffect(() => { firstPage(0); }, [grid.viewKey, firstPage]);
  // Une ligne masquée par un filtre de colonne ne doit pas rester dans une action groupée.
  const clearSelection = sel.clear;
  useEffect(() => { clearSelection(); }, [grid.filterKey, clearSelection]);
  return <div className={selected ? "grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]" : undefined}>
    {/* Sous 1280 px, l'ordre ouvert remplace la liste : « Fermer » ou Retour y ramène, filtres et page conservés. */}
    <Card className={selected ? "max-xl:hidden" : undefined}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:transactions.ordres_de_travail")}</CardTitle>
        <Button size="sm" variant="outline" data-testid="eam-direct-order"
          disabled={setup.permissions["maintenance.plan"] !== true || setup.equipment.length === 0}
          onClick={() => setDirect(true)}>{tr("maintenance:audit.direct_order")}</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0 pb-4">
        {list.error && <p role="alert" className="px-6 text-sm text-destructive">{list.error.message}</p>}
        <div className="px-6"><ListToolbar prefix="eam-orders" state={filterState} shown={rows.length} total={list.data?.total ?? 0}
          statuses={statuses} /></div>
        <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="eam-orders-bulk">
          <BulkButton count={targets.release.length} label={tr("maintenance:transactions.liberer")} disabled={bulk.isPending}
            onClick={async () => {
              if (await appConfirm(tr("maintenance:unsaved.confirm_bulk_release", { n: targets.release.length })))
                await runBulk(targets.release, "release_order", {}, tr("maintenance:messages.ordre_s_libere_s"));
            }} />
          <BulkButton count={targets.cancel.length} label={tr("maintenance:transactions.annuler")} danger disabled={bulk.isPending} onClick={() => setCancelling(true)} />
          <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={exportRows}>{tr("maintenance:transactions.exporter")}</ExportMenu>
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
            {table.pagedData.map((o) => <TableRow key={o.id} data-state={o.id === selected ? "selected" : undefined}
              className="cursor-pointer" onClick={() => onSelect(o.id)}>{grid.cells(o)}</TableRow>)}
            <GridNoMatch grid={grid} />
            {list.data?.rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
              {tr("maintenance:transactions.aucun_ordre_creez_en_un_depuis_une_notification")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={PAGE_SIZE}
          onPageChange={table.setPage} />
      </CardContent>
    </Card>
    {selected && <OrderPanel tenantId={tenantId} setup={setup} id={selected} onClose={() => onSelect(null)} />}
    {direct && <DirectOrderDialog tenantId={tenantId} setup={setup} busy={creating} onClose={() => setDirect(false)} onSubmit={async (data) => {
      const reply = await runWithReply("create_direct_order", data, tr("maintenance:audit.direct_order_done")) as { order?: { id?: string } } | null;
      if (reply) { setDirect(false); onSelect(reply.order?.id ?? null); }
    }} />}
    {cancelling && <ReasonDialog title={tr("maintenance:tpl.cancel_n", { n: targets.cancel.length })} busy={bulk.isPending} onClose={() => setCancelling(false)}
      onSubmit={(reason) => runBulk(targets.cancel, "cancel_order", { reason }, tr("maintenance:messages.ordre_s_annule_s")).then((result) => {
        if (result.echecs.length === 0) setCancelling(false);
        else keepDialogError([...new Set(result.echecs)].join(" · "));
      })} />}
  </div>;
}
