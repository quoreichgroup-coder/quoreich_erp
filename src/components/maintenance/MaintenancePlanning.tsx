import { LoadChart } from "@/components/maintenance/charts-lazy";
import { Link } from "react-router-dom";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { ShutdownsCard } from "@/components/maintenance/MaintenanceShutdowns";
import { BaselinesCard } from "@/components/maintenance/MaintenanceBaselines";
import { PlanningAgenda } from "@/components/maintenance/planning/PlanningAgenda";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EMPTY_PLANNING_FILTER, filterPlanning, isPlanningFiltered, type PlanningFilter } from "@/lib/maintenance-views";
import { GanttCard } from "@/components/maintenance/MaintenanceGantt";
import { SCALE_WEEKS, extendWindow, type GanttScale } from "@/lib/maintenance-gantt";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  CONFLICT_LABEL, ORDER_STATUS_LABEL, PRIORITY_LABEL, conflictText, shiftDates, uncountedLoad,
  type MaintenanceConflict, type MaintenancePlanning as Planning, type MaintenancePlanningOrder, type MaintenanceSetup, type MaintenanceShutdown, type OrderStatus,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { isOverloaded, loadBars } from "@/lib/maintenance-charts";
import { usePaged } from "@/components/maintenance/common/lists";
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

const OPEN_STATUSES: OrderStatus[] = ["draft", "released", "in_progress"];

/**
 * Planification (V268) : carnet d'ordres ouverts, charge par poste de travail et conflits calculés par la base sur la
 * fenêtre choisie. Replanifier une date déjà fixée exige un motif de report (référence « Motif de report »).
 * Les filtres et les conflits restent communs aux vues (planning, ordres, arrêts, références).
 */
const VIEWS = ["orders", "shutdowns", "baselines"];
export function MaintenancePlanning({ tenantId, setup, view, onView, onOpenOrder }: {
  tenantId: string; setup: MaintenanceSetup; view: string | null; onView: (view: string | null) => void; onOpenOrder: (id: string) => void;
}) {
  const [from, setFrom] = useState(iso(new Date()));
  const [weeks, setWeeks] = useState("4");
  const [filter, setFilter] = useState<PlanningFilter>(EMPTY_PLANNING_FILTER);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Périodes ajoutées par le Gantt (« Période précédente / suivante ») : elles allongent la fenêtre choisie sans la remplacer.
  const [extra, setExtra] = useState(0);
  const [scale, setScale] = useState<GanttScale>("week");
  const days = Number(weeks) * 7 + extra;
  const to = addDays(from, days - 1);
  const extend = (side: "before" | "after") => { const next = extendWindow(from, days, side, scale); if (!next) return;
    setFrom(next.from); setExtra(next.days - Number(weeks) * 7); };
  const planning = useMaintenanceRead<Planning>(tenantId, "read_planning", { from, to, with_done: true });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<{ order: MaintenancePlanningOrder; start?: string; end?: string | null } | null>(null);
  const canPlan = setup.permissions["maintenance.plan"] === true;
  const current = VIEWS.includes(view ?? "") ? view! : "planning";
  const data = planning.data;
  const shown = data && filterPlanning(data, filter, setup);
  const choose = (key: keyof PlanningFilter) => (value: string) => setFilter((f) => ({ ...f, [key]: value }));

  return <div className="space-y-4">
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="grid grid-cols-2 items-end gap-3 max-md:[&>:nth-child(n+3)]:col-span-2 lg:grid-cols-4 2xl:grid-cols-7">
          <TextField id="eam-planning-from" label={tr("maintenance:planning.du")} type="date" value={from} onChange={(v) => { if (v) { setFrom(v); setExtra(0); } }} />
          <FieldSelect id="eam-planning-weeks" label={tr("maintenance:planning.fenetre")} value={weeks} onChange={(v) => { setWeeks(v); setExtra(0); }}
            options={["1", "2", "4", "8", "13", "26"].map((w) => ({ value: w, label: tr("maintenance:tpl.weeks_n", { n: w }) }))} />
          {/* Au téléphone, les filtres sont repliés : l'agenda reste sur le premier écran. */}
          <Button variant="outline" className="md:hidden" aria-expanded={filtersOpen} aria-controls="eam-planning-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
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
        <p className="text-sm text-muted-foreground">{formatDate(from)} → {formatDate(to)}{data && shown && <> · <span data-testid="eam-planning-shown" role="status">
          {tr("maintenance:tpl.orders_shown", { shown: shown.orders.length, total: data.orders.length })}</span></>}</p>
      </CardContent>
    </Card>
    {planning.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:planning.chargement")}</p>
      : planning.error || !data || !shown ? <p role="alert" className="text-sm text-destructive">{planning.error?.message}</p>
      : <>
        <ConflictsCard conflicts={shown.conflicts} />
        <Tabs value={current} onValueChange={(v) => onView(v === "planning" ? null : v)}>
          <TabsList aria-label={tr("maintenance:ui.planning_views")}>
            <TabsTrigger value="planning">{tr("maintenance:ui.view_planning")}</TabsTrigger>
            <TabsTrigger value="orders">{tr("maintenance:planning.ordres_ouverts")}</TabsTrigger>
            <TabsTrigger value="shutdowns">{tr("maintenance:ui.view_shutdowns")}</TabsTrigger>
            <TabsTrigger value="baselines">{tr("maintenance:ui.view_baselines")}</TabsTrigger>
          </TabsList>
          <TabsContent value="planning" className="space-y-4">
            <PlanningAgenda from={from} to={to} orders={shown.orders} shutdowns={data.shutdowns ?? []} onOpenOrder={onOpenOrder} />
            <GanttCard from={from} to={to} orders={shown.orders} done={filterPlanning({ ...data, orders: data.done_orders ?? [] }, filter, setup).orders} shutdowns={data.shutdowns ?? []} centers={shown.work_centers} onOpenOrder={onOpenOrder}
              scale={scale} onScale={(next) => { setScale(next); setWeeks(SCALE_WEEKS[next]); setExtra(0); }} onExtend={extendWindow(from, days, "after", scale) ? extend : undefined}
              onMove={canPlan ? (o, days) => o.planned_start && setEditing({ order: o, ...shiftDates(o.planned_start, o.planned_end, days) }) : undefined} />
            <LoadCard centers={shown.work_centers} missing={uncountedLoad(data.orders, data.work_centers)} onOpenOrder={onOpenOrder} partial={isPlanningFiltered({ ...filter, center: "" })} />
          </TabsContent>
          <TabsContent value="orders"><OpenOrdersCard orders={shown.orders} shutdowns={data.shutdowns ?? []} canPlan={canPlan}
            onSchedule={(order) => setEditing({ order })} onOpenOrder={onOpenOrder} /></TabsContent>
          {/* Regrouper ou figer porte sur tout le planning : les filtres d'affichage n'y retirent aucun ordre. */}
          <TabsContent value="shutdowns"><ShutdownsCard setup={setup} shutdowns={data.shutdowns ?? []} orders={data.orders} canPlan={canPlan} busy={busy} run={run} /></TabsContent>
          <TabsContent value="baselines"><BaselinesCard tenantId={tenantId} baselines={data.baselines ?? []} from={from} to={to} canPlan={canPlan} busy={busy} run={run}
            permissions={setup.permissions} secondPerson={setup.settings.baseline_second_person ?? true} /></TabsContent>
        </Tabs>
      </>}
    {editing && <ScheduleDialog setup={setup} order={editing.order} start={editing.start} end={editing.end} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("schedule_order", { id: editing.order.id, expected_version: editing.order.version, ...d }, tr("maintenance:messages.ordre_planifie"))) setEditing(null); }} />}
  </div>;
}

/** Conflits comptés par nature ; le détail est replié quand la liste est longue, pour laisser voir le planning. */
function ConflictsCard({ conflicts }: { conflicts: MaintenanceConflict[] }) {
  const kinds = [...new Set(conflicts.map((c) => c.kind))];
  return <Card>
    <CardContent className="pt-6 text-sm" data-testid="eam-planning-conflicts">
      {conflicts.length === 0 ? <p className="text-muted-foreground">{tr("maintenance:planning.aucun_conflit_sur_la_fenetre")}</p>
        : <details open={conflicts.length <= 5}>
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
  const pagedOrders = usePaged(orders);
  return <Card>
    <CardHeader><CardTitle>{tr("maintenance:planning.ordres_ouverts")}</CardTitle></CardHeader>
    <CardContent className="overflow-x-auto">
      {pagedOrders.search}
      <Table aria-label={tr("maintenance:planning.ordres_ouverts")} mobileColumns={[
        { label: tr("maintenance:planning.n"), kind: "primary" }, { label: tr("maintenance:planning.equipement") }, { label: tr("maintenance:planning.statut") },
        { label: tr("maintenance:planning.priorite") }, { label: tr("maintenance:planning.charge") }, { label: tr("maintenance:ui.dates"), wide: true },
        { label: tr("maintenance:planning.arret"), wide: true }, { label: tr("maintenance:planning.actions"), kind: "actions" }]}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:planning.n")}</TableHead><TableHead>{tr("maintenance:planning.equipement")}</TableHead>
          <TableHead>{tr("maintenance:planning.statut")}</TableHead><TableHead>{tr("maintenance:planning.priorite")}</TableHead>
          <TableHead className="md:text-right">{tr("maintenance:planning.charge")}</TableHead><TableHead>{tr("maintenance:ui.dates")}</TableHead>
          <TableHead>{tr("maintenance:planning.arret")}</TableHead><TableHead className="md:text-right">{tr("maintenance:planning.actions")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {pagedOrders.rows.map((o) => <TableRow key={o.id}>
            <TableCell><span className="whitespace-nowrap font-mono text-xs">{o.number}</span><div>{o.title}</div></TableCell>
            <TableCell>{o.equipment_code}</TableCell><TableCell>{ORDER_STATUS_LABEL[o.status]}</TableCell>
            <TableCell>{PRIORITY_LABEL[o.priority]}</TableCell>
            <TableCell className="whitespace-nowrap md:text-right">{formatHours(o.planned_hours)}</TableCell>
            <TableCell>{o.planned_start ? <>{formatDate(o.planned_start)} → {formatDate(o.planned_end ?? o.planned_start)}</>
              : <span className="text-muted-foreground">{tr("maintenance:planning.a_planifier")}</span>}</TableCell>
            <TableCell>{shutdowns.find((x) => x.id === o.shutdown_id)?.code
              ?? (o.requires_shutdown ? <span className="text-destructive">{tr("maintenance:planning.a_rattacher")}</span> : "—")}</TableCell>
            <TableCell className="md:text-right"><div className="flex flex-wrap justify-end gap-1 max-md:justify-start">
              <Button size="sm" variant="outline" disabled={!canPlan} onClick={() => onSchedule(o)}>{tr("maintenance:planning.planifier")}</Button>
              <Button size="sm" variant="ghost" onClick={() => onOpenOrder(o.id)}>{tr("maintenance:planning.ouvrir")}</Button>
            </div></TableCell>
          </TableRow>)}
          {orders.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">
            {tr("maintenance:planning.aucun_ordre_ouvert_sur_la_fenetre")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedOrders.bar}
    </CardContent>
  </Card>;
}

function LoadCard({ centers, partial, missing, onOpenOrder }: {
  centers: Planning["work_centers"]; partial: boolean; missing: ReturnType<typeof uncountedLoad>; onOpenOrder: (id: string) => void;
}) {
  return <Card>
    <CardHeader><CardTitle>{tr("maintenance:planning.charge_des_postes_de_travail_heures_prevues")}</CardTitle></CardHeader>
    <CardContent className="overflow-x-auto">
      {partial && <p className="mb-2 text-xs text-muted-foreground">{tr("maintenance:ui.load_all_orders")}</p>}
      {missing.orders.length > 0 && <div className="mb-3 rounded-md border border-warning/50 p-3 text-sm" data-testid="eam-load-missing">
        <p className="font-medium">{tr("maintenance:load.title")}</p>
        <ul className="list-disc pl-5">
          {missing.noCenter.operations > 0 && <li>{tr("maintenance:load.no_center", { n: missing.noCenter.operations, hours: formatHours(missing.noCenter.hours) })}</li>}
          {missing.noDate.operations > 0 && <li>{tr("maintenance:load.no_date", { n: missing.noDate.operations, hours: formatHours(missing.noDate.hours) })}</li>}
        </ul>
        <details className="mt-1">
          <summary className="cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11">
            {tr("maintenance:load.orders", { n: missing.orders.length })}</summary>
          <div className="flex flex-wrap gap-1 pt-1">{missing.orders.map((o) => <Button key={o.id} size="sm" variant="ghost" className="font-mono text-xs"
            onClick={() => onOpenOrder(o.id)}>{o.number}</Button>)}</div>
        </details>
      </div>}
      {centers.length === 0 ? <p className="text-sm text-muted-foreground">
        {tr("maintenance:planning.aucun_poste_de_travail_actif_creez_les_dans")}</p>
        : <><div className="md:hidden"><LoadChart centers={centers} /></div>{loadBars(centers).filter(isOverloaded).length > 0 && <ul className="hidden text-xs font-medium text-destructive md:block" data-testid="eam-load-over">
          {loadBars(centers).filter(isOverloaded).map((b) => <li key={b.id}>{tr("maintenance:charts.overload", { code: b.code, load: formatHours(b.load), capacity: formatHours(b.capacity), days: b.overDays })}</li>)}</ul>}<Table aria-label={tr("maintenance:planning.charge_des_postes_de_travail")} mobileColumns={[{ label: tr("maintenance:planning.poste"), kind: "primary" }, { label: tr("maintenance:planning.capacite") }, { label: tr("maintenance:planning.charge") }, { label: tr("maintenance:planning.jours_surcharges") }]}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:planning.poste")}</TableHead><TableHead className="md:text-right">{tr("maintenance:planning.capacite")}</TableHead>
            <TableHead className="md:text-right">{tr("maintenance:planning.charge")}</TableHead><TableHead className="md:text-right">{tr("maintenance:planning.jours_surcharges")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {centers.map((c) => {
              const capacity = c.days.reduce((s, d) => s + Number(d.capacity), 0);
              const load = c.days.reduce((s, d) => s + Number(d.load), 0);
              const over = c.days.filter((d) => Number(d.load) > Number(d.capacity)).length;
              return <TableRow key={c.work_center_id}>
                <TableCell>{c.code} — {c.name}</TableCell>
                <TableCell className="md:text-right">{formatHours(capacity)}</TableCell>
                <TableCell className="md:text-right">{formatHours(load)}</TableCell>
                <TableCell className={`md:text-right ${over > 0 ? "font-semibold text-destructive" : ""}`}>{over}</TableCell>
              </TableRow>;
            })}
          </TableBody>
        </Table></>}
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
