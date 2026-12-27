import { useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject, type WheelEvent } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { formatNumber } from "@/lib/locale-format";
import { uncountedLoad, type MaintenancePlanning, type MaintenancePlanningOrder, type MaintenanceShutdown } from "@/lib/maintenance";
import { LOAD_CLASS, OFF_CLASS, LoadLegend, loadText, useLoadFloor } from "@/components/maintenance/planning/LoadLegend";
import { addDaysIso, loadLevel, periodFigures, personLoads, segmentLoads, stateBands, type CenterCrew, type CenterPerson, type LoadLevel } from "@/lib/maintenance-gantt";
import { availabilityLabel, availabilityLetter, capacityBasis, type AvailabilityState } from "@/lib/maintenance-crews";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const pct = (days: number, total: number) => `${(days / total) * 100}%`;
const short = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 1 });
type Tab = "resources" | "figures";
const TABS: Tab[] = ["resources", "figures"];
type Segment = { offset: number; span: number; load: number; capacity: number | null; off?: AvailabilityState | null };

/** Bloc du bas du Gantt, sur le même axe du temps : postes de travail et techniciens, ou indicateurs de la sélection. */
export function GanttResources({ tenantId, from, to, total, ticks, tickLabel, weekends, inner, frameRef, onScroll, onSideScroll, centers, orders, shutdowns, allCenters, onAllCenters, canExpand, onExtend }: {
  tenantId: string; from: string; to: string; total: number; ticks: { offset: number; day: string }[]; tickLabel: (day: string) => string; weekends: number[];
  inner: CSSProperties; frameRef: RefObject<HTMLDivElement>; onScroll: () => void;
  /** Un seul ascenseur horizontal, celui des ordres : la molette d'ici le fait avancer. */
  onSideScroll: (dx: number) => void;
  centers: MaintenancePlanning["work_centers"]; orders: MaintenancePlanningOrder[]; shutdowns: MaintenanceShutdown[];
  allCenters: boolean; onAllCenters: (all: boolean) => void; canExpand: boolean; onExtend?: { before?: () => void; after?: () => void };
}) {
  const [tab, setTab] = useState<Tab>("resources");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setOpen((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  // Par défaut, les seuls postes chargés : la place va aux ordres. Les autres se demandent dans les réglages.
  const busy = centers.filter((c) => c.days.some((d) => Number(d.load) > 0)), idle = centers.filter((c) => !busy.includes(c));
  const shown = allCenters ? [...busy, ...idle] : busy;
  const missing = uncountedLoad(orders, centers), late = centers.reduce((s, c) => s + Number(c.late_hours ?? 0), 0);
  const side = (e: WheelEvent) => { const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0); if (dx) onSideScroll(dx); };
  const tabs = useRef<Record<Tab, HTMLButtonElement | null>>({ resources: null, figures: null });
  const arrows = (e: KeyboardEvent) => { if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault(); const next = tab === "resources" ? "figures" : "resources"; setTab(next); tabs.current[next]?.focus(); };
  const low = useLoadFloor(tenantId), axis = { from, total, weekends, low };
  return <div className="border-t-2 border-border" data-testid="eam-gantt-bottom">
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-2 py-1.5">
      <div role="tablist" aria-label={tr("maintenance:gantt.bottom_block")} className="grid w-[calc(var(--gl)-1rem)] grid-cols-2 rounded-md bg-card p-0.5" onKeyDown={arrows}>
        {TABS.map((k) => <Button key={k} ref={(el) => { tabs.current[k] = el; }} type="button" role="tab" size="sm" variant={tab === k ? "default" : "ghost"} className="h-7"
          id={`eam-gantt-tab-${k}`} aria-selected={tab === k} aria-controls="eam-gantt-bottom-panel" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{tr(`maintenance:gantt.${k}`)}</Button>)}
      </div>
      <div className="flex flex-1 flex-wrap justify-between gap-2">
        <Button type="button" size="sm" variant="outline" className="h-8" disabled={!onExtend?.before} onClick={onExtend?.before}><ArrowLeft className="mr-1 h-4 w-4" aria-hidden />{tr("maintenance:gantt.period_before")}</Button>
        <Button type="button" size="sm" variant="outline" className="h-8" disabled={!onExtend?.after} onClick={onExtend?.after}>{tr("maintenance:gantt.period_after")}<ArrowRight className="ml-1 h-4 w-4" aria-hidden /></Button>
      </div>
    </div>
    <div ref={frameRef} onScroll={onScroll} onWheel={side} className={cn("overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]", open.size > 0 && tab === "resources" ? "max-h-96" : "max-h-56")} id="eam-gantt-bottom-panel" role="tabpanel" tabIndex={0} aria-labelledby={`eam-gantt-tab-${tab}`}>
      <div style={inner}>
        <div className="sticky top-0 z-20 flex border-b border-border bg-muted text-xs font-medium text-muted-foreground">
          <Left className="bg-muted" total={tr("maintenance:ui.total")}><span className="truncate">{tr(tab === "resources" ? "maintenance:gantt.resources_head" : "maintenance:gantt.figures_head")}</span></Left>
          <div className="relative h-7 flex-1">{ticks.map((t, i) => <span key={t.offset} className={cn("absolute inset-y-0 overflow-hidden whitespace-nowrap border-l border-border text-center leading-7", weekends.includes(t.offset) && "bg-primary/15 text-foreground")}
            style={{ left: pct(t.offset, total), width: pct((ticks[i + 1]?.offset ?? total) - t.offset, total) }}>{tickLabel(t.day)}</span>)}</div>
        </div>
        {tab === "resources" ? <div data-testid="eam-gantt-load">
          {shown.length === 0 && <div className="sticky left-0 w-fit space-y-1 px-3 py-2 text-xs" data-testid="eam-gantt-load-empty">
            <p className="font-medium">{tr(centers.length === 0 ? "maintenance:planning.aucun_poste_de_travail_actif_creez_les_dans" : "maintenance:gantt.resources_none")}</p>
            {centers.length > 0 && missing.noCenter.operations > 0 && <p className="text-muted-foreground">{tr("maintenance:load.no_center", { n: missing.noCenter.operations, hours: formatHours(missing.noCenter.hours) })}</p>}
            {centers.length > 0 && missing.noDate.operations > 0 && <p className="text-muted-foreground">{tr("maintenance:load.no_date", { n: missing.noDate.operations, hours: formatHours(missing.noDate.hours) })}</p>}
          </div>}
          {shown.map((c) => { const isOpen = open.has(c.work_center_id);
            const load = c.days.reduce((s, d) => s + Number(d.load), 0), capacity = c.days.reduce((s, d) => s + Number(d.capacity), 0);
            return <div key={c.work_center_id}>
              <Row testid="eam-gantt-load-row" code={c.code} segments={segmentLoads(c.days, from, total, ticks)} total={ratio(load, capacity)} level={loadLevel(load, capacity, axis.low)} axis={axis}>
                {canExpand ? <Button type="button" variant="ghost" size="icon" className="size-5 shrink-0" aria-expanded={isOpen} aria-label={tr(isOpen ? "maintenance:gantt.people_hide" : "maintenance:gantt.people_show", { code: c.code })}
                  onClick={() => toggle(c.work_center_id)}>{isOpen ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}</Button> : null}
                <span className="truncate" title={[`${c.code} — ${c.name}`, capacityBasis(c)].filter(Boolean).join("\n")}><span className="font-semibold">{c.name}</span> <span className="font-mono text-muted-foreground">{c.code}</span></span>
              </Row>
              {isOpen && <p className="sticky left-0 w-fit px-8 py-1 text-xs text-muted-foreground" data-testid="eam-gantt-basis">{tr("maintenance:crews.basis", { text: capacityBasis(c) })}</p>}
              {isOpen && <People tenantId={tenantId} center={c.work_center_id} from={from} to={to} ticks={ticks} axis={axis} />}
            </div>; })}
          {late > 0 && <p className="sticky left-0 w-fit px-3 py-1.5 text-xs font-medium text-destructive" data-testid="eam-gantt-late">{tr("maintenance:load.late", { hours: formatHours(late) })}</p>}
          {idle.length > 0 && <Button type="button" size="sm" variant="link" className="sticky left-0 h-8 px-3 text-xs" data-testid="eam-gantt-idle" onClick={() => onAllCenters(!allCenters)}>
            {tr(allCenters ? "maintenance:gantt.idle_hide" : "maintenance:gantt.idle_show", { n: idle.length })}</Button>}
        </div> : <Figures figures={periodFigures({ centers, orders, shutdowns, from, total, ticks })} axis={axis} />}
      </div>
    </div>
    <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-border bg-muted px-3 py-2">
      <LoadLegend low={low} />
      {tab === "resources" && open.size > 0 && <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label={tr("maintenance:gantt.crew_legend")} data-testid="eam-gantt-crew-legend">
        <li className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-5 rounded-sm bg-primary" />{tr("maintenance:gantt.crew_on")}</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className={cn("h-3 w-5 rounded-sm border border-border", OFF_CLASS)} />{tr("maintenance:gantt.crew_off")}</li>
      </ul>}
    </div>
  </div>;
}

type Axis = { from: string; total: number; weekends: number[]; low: number };
const ratio = (load: number, capacity: number | null) => `${short(load)}/${capacity === null ? "—" : short(capacity)}`;

function Left({ children, total, className, level = "none" }: { children: React.ReactNode; total: string; className?: string; level?: LoadLevel }) {
  return <div className={cn("sticky left-0 z-10 flex w-[var(--gl)] shrink-0 bg-card text-xs", className)}>
    <div className="flex min-w-0 flex-1 items-center gap-1 px-2">{children}</div>
    <span className={cn("flex w-24 shrink-0 items-center justify-end border-x border-border px-2 tabular-nums", LOAD_CLASS[level])} data-testid="eam-gantt-bottom-total">{total}</span>
  </div>;
}

/** Une ligne du bloc : libellé figé, total, puis une cellule « prévu / capacité » par colonne. */
function Row({ children, segments, total, level: sum, axis, code, testid }: {
  children: React.ReactNode; segments: Segment[]; total: string; level: LoadLevel; axis: Axis; code: string; testid: string;
}) {
  return <div className="flex items-stretch border-b border-border/60" data-testid={testid}>
    <Left total={total} level={sum}>{children}</Left>
    <div className="relative h-7 flex-1">{segments.map((g) => {
      // Repos, férié ou absent, sans heure prévue : la lettre du calendrier d'équipe. Avec des heures prévues, le chiffre reste, en surcharge.
      const rest = g.off && g.load <= 0 ? g.off : null;
      const first = addDaysIso(axis.from, g.offset), last = addDaysIso(axis.from, g.offset + g.span - 1), off = !g.capacity && g.load <= 0, level = loadLevel(g.load, g.capacity, axis.low);
      return <span key={g.offset} data-testid={off ? undefined : "eam-gantt-load-cell"} data-level={off ? undefined : level} data-off={rest ?? undefined}
        className={cn("absolute inset-y-0 overflow-hidden whitespace-nowrap border-l border-border/60 text-center text-[11px] leading-7 tabular-nums", g.load <= 0 && "text-muted-foreground", rest ? OFF_CLASS : off ? axis.weekends.includes(g.offset) && "bg-primary/[0.07]" : LOAD_CLASS[level])}
        style={{ left: pct(g.offset, axis.total), width: pct(g.span, axis.total) }}
        title={rest ? `${code} · ${formatDate(first)}${last > first ? ` → ${formatDate(last)}` : ""} : ${availabilityLabel(rest)}` : off ? undefined : `${code} · ${formatDate(first)}${last > first ? ` → ${formatDate(last)}` : ""} : ${formatHours(g.load)} / ${g.capacity === null ? "—" : formatHours(g.capacity)}${level === "none" ? "" : ` · ${loadText(level, axis.low)}`}`}>{rest ? availabilityLetter(rest) : off ? "" : ratio(g.load, g.capacity)}</span>; })}</div>
  </div>;
}

/** Techniciens d'un poste, lus seulement quand on déplie le poste. */
function People({ tenantId, center, from, to, ticks, axis }: { tenantId: string; center: string; from: string; to: string; ticks: { offset: number }[]; axis: Axis }) {
  const q = useMaintenanceRead<{ people: CenterPerson[]; crews?: CenterCrew[]; unassigned: number }>(tenantId, "read_center_people", { work_center_id: center, from, to }, true, true);
  const note = (text: string, alert = false) => <p role={alert ? "alert" : undefined} className={cn("sticky left-0 w-fit px-8 py-1.5 text-xs", alert ? "text-destructive" : "text-muted-foreground")}>{text}</p>;
  if (q.error) return note(q.error.message, true);
  if (!q.data) return note(tr("maintenance:planning.chargement"));
  const { people, crews = [], unassigned } = q.data;
  // Chaque équipe d'abord, puis ses membres ; les personnes hors équipe à la fin.
  const loose = people.filter((p) => !crews.some((c) => c.id === p.crew_id));
  const person = (p: CenterPerson) => { const known = p.days.filter((d) => d.capacity !== null), load = p.days.reduce((s, d) => s + Number(d.load), 0);
      const capacity = known.length ? known.reduce((s, d) => s + Number(d.capacity), 0) : null;
      return <Row key={p.id} testid="eam-gantt-person" code={p.name} segments={personLoads(p, axis.from, axis.total, ticks)} total={ratio(load, capacity)} level={loadLevel(load, capacity, axis.low)} axis={axis}>
        <span className="truncate pl-7" title={p.name}>{p.name}{!p.in_crew && <span className="text-muted-foreground"> · {tr("maintenance:gantt.people_outside")}</span>}</span></Row>; };
  return <div data-testid="eam-gantt-people">
    {crews.map((c) => { const members = people.filter((p) => p.crew_id === c.id), count = members.length || Number(c.headcount ?? 0);
      return <div key={c.id}>
        <CrewRow crew={c} count={count} axis={axis} />
        {members.map(person)}
      </div>; })}
    {loose.map(person)}
    {people.length === 0 && crews.length === 0 && note(tr("maintenance:gantt.people_none"))}
    {Number(unassigned) > 0 && note(tr("maintenance:gantt.people_unassigned", { hours: formatHours(unassigned) }))}
  </div>;
}

/** Une équipe : bandes « Travail » de la montée à la descente, « Repos » entre deux tours. */
function CrewRow({ crew, count, axis }: { crew: CenterCrew; count: number; axis: Axis }) {
  return <div className="flex items-stretch border-b border-border/60" data-testid="eam-gantt-crew">
    <Left total={tr("maintenance:gantt.crew_count", { n: count })}><span className="truncate pl-5 font-medium" title={`${crew.code} — ${crew.name}`}>{crew.name}</span></Left>
    <div className="relative h-7 flex-1">{stateBands(crew.days, axis.from).map((b) => { const on = b.state === "work" || b.state === "partial";
      const label = availabilityLabel(b.state), dates = b.to > b.from ? `${formatDate(b.from)} → ${formatDate(b.to)}` : formatDate(b.from);
      return <span key={b.offset} data-testid="eam-gantt-crew-band" data-state={b.state} title={`${crew.name} · ${label} : ${dates}${on ? ` · ${formatHours(b.hours)}` : ""}`}
        className={cn("absolute inset-y-1 overflow-hidden text-ellipsis whitespace-nowrap rounded-sm px-1 text-center text-[11px] font-medium leading-5 first-letter:uppercase", on ? "bg-primary text-primary-foreground" : cn("border border-border", OFF_CLASS))}
        style={{ left: pct(b.offset, axis.total), width: pct(b.span, axis.total) }}>{b.span === 1 ? availabilityLetter(b.state) : label}</span>; })}</div>
  </div>;
}

/** Indicateurs de la sélection, par colonne et au total. Un taux sans capacité n'existe pas : il reste vide. */
function Figures({ figures, axis }: { figures: ReturnType<typeof periodFigures>; axis: Axis }) {
  type Cell = Omit<(typeof figures)["columns"][number], "offset" | "span">;
  const rows: { key: string; value: (c: Cell) => string; level?: boolean }[] = [
    { key: "orders", value: (c) => String(c.orders) }, { key: "load", value: (c) => short(c.load) }, { key: "capacity", value: (c) => short(c.capacity) },
    { key: "rate", value: (c) => (c.rate === null ? "" : `${c.rate} %`), level: true }, { key: "stopped", value: (c) => String(c.stopped) },
  ];
  const level = (c: Cell) => loadLevel(c.load, c.capacity, axis.low);
  return <div data-testid="eam-gantt-figures">{rows.map((r) => <div key={r.key} className="flex items-stretch border-b border-border/60" data-testid={`eam-gantt-figure-${r.key}`}>
    <Left total={r.value(figures.total)} level={r.level ? level(figures.total) : "none"}><span className="truncate">{tr(`maintenance:gantt.figure_${r.key}`)}</span></Left>
    <div className="relative h-7 flex-1">{figures.columns.map((c) => <span key={c.offset}
      className={cn("absolute inset-y-0 overflow-hidden whitespace-nowrap border-l border-border/60 text-center text-[11px] leading-7 tabular-nums", r.level && LOAD_CLASS[level(c)], axis.weekends.includes(c.offset) && "bg-primary/[0.07]")}
      style={{ left: pct(c.offset, axis.total), width: pct(c.span, axis.total) }}>{r.value(c)}</span>)}</div>
  </div>)}</div>;
}
