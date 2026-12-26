import { Link } from "react-router-dom";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { ShutdownsCard } from "@/components/maintenance/MaintenanceShutdowns";
import { BaselinesCard } from "@/components/maintenance/MaintenanceBaselines";
import { PlanningAgenda } from "@/components/maintenance/planning/PlanningAgenda";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EMPTY_PLANNING_FILTER, filterPlanning, isPlanningFiltered, type PlanningFilter } from "@/lib/maintenance-views";
import { GanttCard } from "@/components/maintenance/MaintenanceGantt";
import { OrderLinkPanel, useOrderLinks } from "@/components/maintenance/orders/OrderLinks";
import type { OrderLink } from "@/lib/maintenance-order-links";
import { WeekResources } from "@/components/maintenance/planning/WeekResources";
import { CenterLoad } from "@/components/maintenance/planning/CenterLoad";
import { GANTT_SCALES, calendarPeriod, extendWindow, openingWindow, type GanttScale } from "@/lib/maintenance-gantt";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  CONFLICT_LABEL, ORDER_STATUS_LABEL, PRIORITY_LABEL, conflictText, shiftDates, uncountedLoad,
  type MaintenanceConflict, type MaintenancePlanning as Planning, type MaintenancePlanningOrder, type MaintenanceSetup, type MaintenanceShutdown, type OrderStatus,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";

const OPEN_STATUSES: OrderStatus[] = ["draft", "released", "in_progress"];

/**
 * Planification (V268) : carnet d'ordres ouverts, charge par poste de travail et conflits calculés par la base sur la
 * fenêtre choisie. Replanifier une date déjà fixée exige un motif de report (référence « Motif de report »).
 * Les filtres et les conflits restent communs aux vues (planning, ordres, arrêts, références).
 */
const VIEWS = ["week", "orders", "shutdowns", "baselines"];
export function MaintenancePlanning({ tenantId, setup, view, onView, onOpenOrder }: {
  tenantId: string; setup: MaintenanceSetup; view: string | null; onView: (view: string | null) => void; onOpenOrder: (id: string) => void;
}) {
  const [scale, setScale] = useState<GanttScale>("month");
  // Les périodes ajoutées (« Période précédente / suivante ») allongent la fenêtre sans la remplacer.
  const [period, setPeriod] = useState(() => openingWindow(setup.today));
  const { from, to } = period;
  const [filter, setFilter] = useState<PlanningFilter>(EMPTY_PLANNING_FILTER);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const extend = (side: "before" | "after") => { const next = extendWindow(period, side, scale); return next ? () => setPeriod(next) : undefined; };
  // Changer d'échelle garde le jour regardé : aujourd'hui s'il est dans la fenêtre, sinon son début.
  const rescale = (next: GanttScale) => { setScale(next); setPeriod(setup.today >= from && setup.today <= to ? openingWindow(setup.today, next) : calendarPeriod(from, next)); };
  const planning = useMaintenanceRead<Planning>(tenantId, "read_planning", { from, to, with_done: true }, true, true);
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<{ order: MaintenancePlanningOrder; start?: string; end?: string | null } | null>(null);
  const links = useOrderLinks(tenantId).data?.links;
  const [linking, setLinking] = useState<{ from: MaintenancePlanningOrder; to: MaintenancePlanningOrder } | null>(null);
  const canPlan = setup.permissions["maintenance.plan"] === true;
  const canExport = setup.permissions["maintenance.export"] === true;
  const current = VIEWS.includes(view ?? "") && (view !== "week" || canPlan) ? view! : "planning";
  const data = planning.data;
  const shown = data && filterPlanning(data, filter, setup);
  const choose = (key: keyof PlanningFilter) => (value: string) => setFilter((f) => ({ ...f, [key]: value }));

  return <div>
    <Tabs value={current} onValueChange={(v) => onView(v === "planning" ? null : v)} className="space-y-4">
    <TabsList aria-label={tr("maintenance:ui.planning_views")} className="h-auto max-w-full justify-start overflow-x-auto [&>button]:shrink-0">
      <TabsTrigger value="planning">{tr("maintenance:ui.view_planning")}</TabsTrigger>
      {canPlan && <TabsTrigger value="week">{tr("maintenance:week.tab")}</TabsTrigger>}
      <TabsTrigger value="orders">{tr("maintenance:planning.ordres_ouverts")}</TabsTrigger>
      <TabsTrigger value="shutdowns">{tr("maintenance:ui.view_shutdowns")}</TabsTrigger>
      <TabsTrigger value="baselines">{tr("maintenance:ui.view_baselines")}</TabsTrigger>
    </TabsList>
    {/* La semaine a sa propre période et son poste : les filtres du planning n'y agiraient pas. */}
    {current === "week" ? <TabsContent value="week"><WeekResources tenantId={tenantId} setup={setup} canExport={canExport} onOpenOrder={onOpenOrder}
      centers={(data?.work_centers ?? []).map((c) => ({ id: c.work_center_id, code: c.code, name: c.name }))} /></TabsContent> : <>
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="grid grid-cols-2 items-end gap-3 max-md:grid-cols-1 lg:grid-cols-5">
          {/* Au téléphone, les filtres sont repliés : l'agenda reste sur le premier écran. */}
          <Button variant="outline" className="md:hidden" aria-expanded={filtersOpen} aria-controls="eam-planning-filters eam-planning-period" onClick={() => setFiltersOpen(!filtersOpen)}>
            {tr("maintenance:ui.filters")}{isPlanningFiltered(filter) && ` (${Object.values(filter).filter(Boolean).length})`}</Button>
          <div id="eam-planning-filters" className={filtersOpen ? "grid gap-3 md:contents" : "hidden md:contents"}>
            <FieldSelect id="eam-planning-location" label={tr("maintenance:ui.location")} value={filter.location} onChange={choose("location")}
              placeholder={tr("maintenance:ui.all")} options={setup.locations.map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
            <FieldSelect id="eam-planning-equipment" label={tr("maintenance:ui.equipment")} value={filter.equipment} onChange={choose("equipment")}
              placeholder={tr("maintenance:ui.all")} options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
            <FieldSelect id="eam-planning-center" label={tr("maintenance:ui.center")} value={filter.center} onChange={choose("center")}
              placeholder={tr("maintenance:ui.all")} options={(data?.work_centers ?? []).map((c) => ({ value: c.work_center_id, label: `${c.code} — ${c.name}` }))} />
            <FieldSelect id="eam-planning-priority" label={tr("maintenance:ui.priority")} value={filter.priority} onChange={choose("priority")}
              placeholder={tr("maintenance:ui.all_f")} options={Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label }))} />
            <FieldSelect id="eam-planning-status" label={tr("maintenance:ui.status")} value={filter.status} onChange={choose("status")}
              placeholder={tr("maintenance:ui.all")} options={OPEN_STATUSES.map((value) => ({ value, label: ORDER_STATUS_LABEL[value] }))} />
          </div>
          {isPlanningFiltered(filter) && <Button variant="outline" onClick={() => setFilter(EMPTY_PLANNING_FILTER)}>{tr("maintenance:ui.clear_filters")}</Button>}
        </div>
        <div className="flex flex-wrap items-end gap-3 md:border-t md:pt-3">
          {/* Même pli que les filtres au téléphone ; la période choisie reste écrite. */}
          <div id="eam-planning-period" className={filtersOpen ? "contents" : "hidden md:contents"}>
          <div className="w-44"><TextField id="eam-planning-from" label={tr("maintenance:planning.periode")} type="date" value={from} onChange={(v) => { if (v) setPeriod(calendarPeriod(v, scale)); }} /></div>
          <div role="group" aria-label={tr("maintenance:gantt.scale")} className="inline-flex max-w-full flex-wrap rounded-md border border-input p-0.5" data-testid="eam-gantt-scale">
            {GANTT_SCALES.map((k) => <Button key={k} type="button" size="sm" variant={scale === k ? "default" : "ghost"} className="h-8 px-3 max-md:h-11" aria-pressed={scale === k}
              onClick={() => rescale(k)}>{tr(`maintenance:gantt.scale_${k}`)}</Button>)}
          </div>
          <Button type="button" size="sm" variant="outline" className="h-9 max-md:h-11" onClick={() => setPeriod(openingWindow(setup.today, scale))}>{tr("maintenance:gantt.legend_today")}</Button>
          </div>
          <p className="text-sm md:pb-2 text-muted-foreground"><span data-testid="eam-planning-window">{formatDate(from)} → {formatDate(to)}</span>{data && shown && <> · <span data-testid="eam-planning-shown" role="status">
          {tr("maintenance:tpl.orders_shown", { shown: shown.orders.length, total: data.orders.length })}</span></>}</p>
        </div>
      </CardContent>
    </Card>
    {planning.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:planning.chargement")}</p>
      : planning.error || !data || !shown ? <p role="alert" className="text-sm text-destructive">{planning.error?.message}</p>
      : <>
        <ConflictsCard conflicts={[...shown.conflicts, ...linkConflicts(links, shown.orders)]} />
          <TabsContent value="planning" className="space-y-4">
            {/* Au téléphone, l'agenda commence aujourd'hui : on n'y remonte pas les jours passés du mois. */}
            <PlanningAgenda from={setup.today > from && setup.today <= to ? setup.today : from} to={to} orders={shown.orders} shutdowns={data.shutdowns ?? []} onOpenOrder={onOpenOrder} />
            <GanttCard from={from} to={to} orders={shown.orders} done={filterPlanning({ ...data, orders: data.done_orders ?? [] }, filter, setup).orders} shutdowns={data.shutdowns ?? []} centers={shown.work_centers} onOpenOrder={onOpenOrder}
              tenantId={tenantId} scale={scale} canPlan={canPlan} canExport={canExport} busy={planning.isFetching} onRefresh={() => { void planning.refetch(); }}
              links={links} onLink={canPlan ? (a, b) => setLinking({ from: a, to: b }) : undefined}
              onExtend={{ before: extend("before"), after: extend("after") }}
              onMove={canPlan ? (o, days) => o.planned_start && setEditing({ order: o, ...shiftDates(o.planned_start, o.planned_end, days) }) : undefined} />
            <CenterLoad centers={shown.work_centers} orders={data.orders} canExport={canExport} missing={uncountedLoad(data.orders, data.work_centers)} onOpenOrder={onOpenOrder} partial={isPlanningFiltered({ ...filter, center: "" })} />
          </TabsContent>
          <TabsContent value="orders"><OpenOrdersCard orders={shown.orders} shutdowns={data.shutdowns ?? []} canPlan={canPlan}
            onSchedule={(order) => setEditing({ order })} onOpenOrder={onOpenOrder} /></TabsContent>
          {/* Regrouper ou figer porte sur tout le planning : les filtres d'affichage n'y retirent aucun ordre. */}
          <TabsContent value="shutdowns"><ShutdownsCard setup={setup} shutdowns={data.shutdowns ?? []} orders={data.orders} canPlan={canPlan} busy={busy} run={run} /></TabsContent>
          <TabsContent value="baselines"><BaselinesCard tenantId={tenantId} baselines={data.baselines ?? []} from={from} to={to} canPlan={canPlan} busy={busy} run={run}
            permissions={setup.permissions} secondPerson={setup.settings.baseline_second_person ?? true} /></TabsContent>
      </>}
    </>}
    </Tabs>
    {linking && <OrderLinkPanel tenantId={tenantId} order={linking.from} successor={linking.to} onClose={() => setLinking(null)} />}
    {editing && <ScheduleDialog setup={setup} order={editing.order} start={editing.start} end={editing.end} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("schedule_order", { id: editing.order.id, expected_version: editing.order.version, ...d }, tr("maintenance:messages.ordre_planifie"))) setEditing(null); }} />}
  </div>;
}

/** Relations non respectées : un ordre affiché est prévu avant le premier jour que son précédent lui permet. */
const linkConflicts = (links: OrderLink[] | undefined, orders: MaintenancePlanningOrder[]): MaintenanceConflict[] => (links ?? [])
  .filter((l) => l.conflict && orders.some((o) => o.id === l.successor.id))
  .map((l) => ({ kind: "relation", order_number: l.successor.number, other_number: l.predecessor.number, day: l.earliest! }));

/** Conflits comptés par nature ; le détail est replié quand la liste est longue, pour laisser voir le planning. */
function ConflictsCard({ conflicts }: { conflicts: MaintenanceConflict[] }) {
  const kinds = [...new Set(conflicts.map((c) => c.kind))];
  return <Card>
    <CardContent className="pt-6 text-sm" data-testid="eam-planning-conflicts">
      {conflicts.length === 0 ? <p className="text-muted-foreground">{tr("maintenance:planning.aucun_conflit_sur_la_fenetre")}</p>
        : <details open={conflicts.length <= 2}>
          <summary className="cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11">
            <span className="mr-2 font-semibold">{tr("maintenance:planning.conflits")}{conflicts.length})</span>
            {kinds.map((k) => <Badge key={k} variant="outline" className="mb-1 mr-2">{CONFLICT_LABEL[k]} : {conflicts.filter((c) => c.kind === k).length}</Badge>)}
          </summary>
          <ul className="mt-2 space-y-1">
            {conflicts.map((c, i) => <li key={i}><Badge variant="outline" className="mr-2">{CONFLICT_LABEL[c.kind]}</Badge><ConflictText conflict={c} /></li>)}
          </ul>
        </details>}
    </CardContent>
  </Card>;
}

/** Le texte du conflit, où chaque numéro d'ordre ouvre la liste des ordres sur cet ordre. */
function ConflictText({ conflict }: { conflict: MaintenanceConflict }) {
  const numbers = [conflict.order_number, conflict.other_number].filter((n): n is string => Boolean(n));
  let parts = [conflictText(conflict)];
  for (const n of numbers) parts = parts.flatMap((part) => numbers.includes(part) ? [part] : part.split(n).flatMap((x, i) => i ? [n, x] : [x]));
  return <>{parts.map((part, i) => numbers.includes(part)
    ? <Link key={i} className="underline max-md:inline-flex max-md:min-h-11 max-md:items-center" to={`/maintenance/transactions?tab=orders&search=${encodeURIComponent(part)}`}>{part}</Link>
    : part)}</>;
}

function OpenOrdersCard({ orders, shutdowns, canPlan, onSchedule, onOpenOrder }: {
  orders: MaintenancePlanningOrder[]; shutdowns: MaintenanceShutdown[]; canPlan: boolean;
  onSchedule: (order: MaintenancePlanningOrder) => void; onOpenOrder: (id: string) => void;
}) {
  const grid = useGrid<MaintenancePlanningOrder>("planning-orders", [
    { key: "number", label: tr("maintenance:planning.n"), kind: "primary", text: (o) => `${o.number} ${o.title}`, sort: (o) => o.number, cell: (o) => <><span className="whitespace-nowrap font-mono text-xs">{o.number}</span><div>{o.title}</div></> },
    { key: "equipment", label: tr("maintenance:planning.equipement"), text: (o) => o.equipment_code, cell: (o) => <>{o.equipment_code}</> },
    { key: "status", label: tr("maintenance:planning.statut"), filter: "values", text: (o) => ORDER_STATUS_LABEL[o.status], cell: (o) => <>{ORDER_STATUS_LABEL[o.status]}</> },
    { key: "priority", label: tr("maintenance:planning.priorite"), filter: "values", text: (o) => PRIORITY_LABEL[o.priority], cell: (o) => <>{PRIORITY_LABEL[o.priority]}</> },
    { key: "hours", label: tr("maintenance:planning.charge"), text: (o) => formatHours(o.planned_hours), sort: (o) => Number(o.planned_hours), headClassName: "md:text-right", cellClassName: "whitespace-nowrap md:text-right", cell: (o) => <>{formatHours(o.planned_hours)}</> },
    { key: "dates", label: tr("maintenance:ui.dates"), wide: true, text: (o) => o.planned_start ? formatDate(o.planned_start) : tr("maintenance:planning.a_planifier"), sort: (o) => o.planned_start, cell: (o) => <>{o.planned_start ? <>{formatDate(o.planned_start)} → {formatDate(o.planned_end ?? o.planned_start)}</>
        : <span className="text-muted-foreground">{tr("maintenance:planning.a_planifier")}</span>}</> },
    { key: "shutdown", label: tr("maintenance:planning.arret"), wide: true, filter: "values", text: (o) => shutdowns.find((x) => x.id === o.shutdown_id)?.code ?? (o.requires_shutdown ? tr("maintenance:planning.a_rattacher") : ""), cell: (o) => <>{shutdowns.find((x) => x.id === o.shutdown_id)?.code
        ?? (o.requires_shutdown ? <span className="text-destructive">{tr("maintenance:planning.a_rattacher")}</span> : "—")}</> },
    { key: "actions", label: tr("maintenance:planning.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "md:text-right", cell: (o) => <><div className="flex flex-wrap justify-end gap-1 max-md:justify-start">
        <Button size="sm" variant="outline" disabled={!canPlan} onClick={() => onSchedule(o)}>{tr("maintenance:planning.planifier")}</Button>
        <Button size="sm" variant="ghost" onClick={() => onOpenOrder(o.id)}>{tr("maintenance:planning.ouvrir")}</Button>
        </div></> },
  ], orders);
  const pagedOrders = usePaged(grid.rows);
  return <Card>
    <CardHeader><CardTitle>{tr("maintenance:planning.ordres_ouverts")}</CardTitle></CardHeader>
    <CardContent className="overflow-x-auto">
      <GridStatus grid={grid} />
      {pagedOrders.search}
      <Table aria-label={tr("maintenance:planning.ordres_ouverts")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {pagedOrders.rows.map((o) => <TableRow key={o.id}>{grid.cells(o)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {orders.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {tr("maintenance:planning.aucun_ordre_ouvert_sur_la_fenetre")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedOrders.bar}
    </CardContent>
  </Card>;
}

function ScheduleDialog({ setup, order, start: proposedStart, end: proposedEnd, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; order: MaintenancePlanningOrder; busy: boolean; onClose: () => void;
  /** Dates proposées par un glissement dans le Gantt ; sinon les dates actuelles. */
  start?: string; end?: string | null;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [start, setStart] = useState(proposedStart ?? order.planned_start ?? "");
  const [end, setEnd] = useState((proposedStart ? proposedEnd : order.planned_end) ?? "");
  const [shutdown, setShutdown] = useState(order.requires_shutdown);
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const reasons = setup.references.filter((r) => r.kind === "postponement_reason" && r.active);
  const moved = Boolean(order.planned_start) && start !== order.planned_start;
  return <FormDialog title={tr("maintenance:tpl.schedule_order", { number: order.number })} busy={busy} onClose={onClose}
    canSubmit={Boolean(start) && (!end || end >= start) && (!moved || Boolean(reason))}
    onSubmit={() => onSubmit({ planned_start: start, planned_end: end || null, requires_shutdown: shutdown,
      ...(moved ? { reason_id: reason, comment: comment || null } : {}) })}>
    <TextField id="eam-schedule-start" label={tr("maintenance:planning.debut")} type="date" value={start} onChange={setStart} required />
    <TextField id="eam-schedule-end" label={tr("maintenance:planning.fin")} type="date" value={end} onChange={setEnd} />
    <div className="flex items-center gap-2"><Switch id="eam-schedule-shutdown" checked={shutdown} onCheckedChange={setShutdown} />
      <Label htmlFor="eam-schedule-shutdown">{tr("maintenance:planning.exige_l_arret_de_l_equipement")}</Label></div>
    {moved && <>
      <FieldSelect id="eam-schedule-reason" label={tr("maintenance:planning.motif_de_report")} value={reason} onChange={setReason} placeholder="—"
        options={reasons.map((r) => ({ value: r.id, label: r.label }))} />
      {reasons.length === 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:planning.aucun_motif_de_report_ajoutez_en_dans")}</p>}
      <TextField id="eam-schedule-comment" label={tr("maintenance:planning.commentaire")} value={comment} onChange={setComment} />
    </>}
  </FormDialog>;
}
