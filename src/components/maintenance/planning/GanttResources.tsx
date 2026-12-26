import { useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { formatNumber } from "@/lib/locale-format";
import type { MaintenancePlanning, MaintenancePlanningOrder, MaintenanceShutdown } from "@/lib/maintenance";
import { addDaysIso, loadLevel, periodFigures, personLoads, segmentLoads, type CenterPerson } from "@/lib/maintenance-gantt";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

/** Charge d'une cellule. La couleur double toujours les chiffres « prévu / capacité », elle ne les remplace jamais. */
export const LOAD_CLASS = { none: "", ok: "bg-success/30", full: "bg-warning/50 dark:bg-warning/35", over: "bg-destructive/30 font-semibold" } as const;
const pct = (days: number, total: number) => `${(days / total) * 100}%`;
const short = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 1 });
type Tab = "resources" | "figures";
const TABS: Tab[] = ["resources", "figures"];
type Segment = { offset: number; span: number; load: number; capacity: number | null };

/** Bloc du bas du Gantt, sur le même axe du temps : postes de travail et techniciens, ou indicateurs de la sélection. */
export function GanttResources({ tenantId, from, to, total, ticks, weekends, inner, frameRef, onScroll, centers, orders, shutdowns, allCenters, canExpand, onExtend }: {
  tenantId: string; from: string; to: string; total: number; ticks: { offset: number; day: string }[]; weekends: number[];
  inner: CSSProperties; frameRef: RefObject<HTMLDivElement>; onScroll: () => void;
  centers: MaintenancePlanning["work_centers"]; orders: MaintenancePlanningOrder[]; shutdowns: MaintenanceShutdown[];
  allCenters: boolean; canExpand: boolean; onExtend?: { before?: () => void; after?: () => void };
}) {
  const [tab, setTab] = useState<Tab>("resources");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setOpen((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  // Par défaut, les seuls postes chargés : la place va aux ordres. Les autres se demandent dans les réglages.
  const shown = allCenters ? centers : centers.filter((c) => c.days.some((d) => Number(d.load) > 0));
  const tabs = useRef<Record<Tab, HTMLButtonElement | null>>({ resources: null, figures: null });
  const arrows = (e: KeyboardEvent) => { if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault(); const next = tab === "resources" ? "figures" : "resources"; setTab(next); tabs.current[next]?.focus(); };
  const axis = { from, total, weekends };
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
    <div ref={frameRef} onScroll={onScroll} className="max-h-56 overflow-auto [scrollbar-gutter:stable]" id="eam-gantt-bottom-panel" role="tabpanel" tabIndex={0} aria-labelledby={`eam-gantt-tab-${tab}`}>
      <div style={inner}>
        <div className="sticky top-0 z-20 flex border-b border-border bg-muted text-xs font-medium text-muted-foreground">
          <Left className="bg-muted" total={tr("maintenance:ui.total")}><span className="truncate">{tr(tab === "resources" ? "maintenance:gantt.resources_head" : "maintenance:gantt.figures_head")}</span></Left>
          <div className="relative h-7 flex-1">{ticks.map((t, i) => <span key={t.offset} aria-hidden className="absolute inset-y-0 border-l border-border"
            style={{ left: pct(t.offset, total), width: pct((ticks[i + 1]?.offset ?? total) - t.offset, total) }} />)}</div>
        </div>
        {tab === "resources" ? <div data-testid="eam-gantt-load">
          {shown.length === 0 && <p className="sticky left-0 w-fit px-3 py-2 text-xs text-muted-foreground">{tr(centers.length === 0 ? "maintenance:planning.aucun_poste_de_travail_actif_creez_les_dans" : "maintenance:gantt.resources_none")}</p>}
          {shown.map((c) => { const isOpen = open.has(c.work_center_id);
            const load = c.days.reduce((s, d) => s + Number(d.load), 0), capacity = c.days.reduce((s, d) => s + Number(d.capacity), 0);
            return <div key={c.work_center_id}>
              <Row testid="eam-gantt-load-row" code={c.code} segments={segmentLoads(c.days, from, total, ticks)} total={ratio(load, capacity)} level={loadLevel(load, capacity)} axis={axis}>
                {canExpand ? <Button type="button" variant="ghost" size="icon" className="size-5 shrink-0" aria-expanded={isOpen} aria-label={tr(isOpen ? "maintenance:gantt.people_hide" : "maintenance:gantt.people_show", { code: c.code })}
                  onClick={() => toggle(c.work_center_id)}>{isOpen ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}</Button> : null}
                <span className="truncate" title={`${c.code} — ${c.name}`}><span className="font-semibold">{c.name}</span> <span className="font-mono text-muted-foreground">{c.code}</span></span>
              </Row>
              {isOpen && <People tenantId={tenantId} center={c.work_center_id} from={from} to={to} ticks={ticks} axis={axis} />}
            </div>; })}
        </div> : <Figures figures={periodFigures({ centers, orders, shutdowns, from, total, ticks })} axis={axis} />}
      </div>
    </div>
  </div>;
}

type Axis = { from: string; total: number; weekends: number[] };
const ratio = (load: number, capacity: number | null) => `${short(load)}/${capacity === null ? "—" : short(capacity)}`;

function Left({ children, total, className, level = "none" }: { children: React.ReactNode; total: string; className?: string; level?: keyof typeof LOAD_CLASS }) {
  return <div className={cn("sticky left-0 z-10 flex w-[var(--gl)] shrink-0 bg-card text-xs", className)}>
    <div className="flex min-w-0 flex-1 items-center gap-1 px-2">{children}</div>
    <span className={cn("flex w-24 shrink-0 items-center justify-end border-x border-border px-2 tabular-nums", LOAD_CLASS[level])} data-testid="eam-gantt-bottom-total">{total}</span>
  </div>;
}

/** Une ligne du bloc : libellé figé, total, puis une cellule « prévu / capacité » par colonne. */
function Row({ children, segments, total, level, axis, code, testid }: {
  children: React.ReactNode; segments: Segment[]; total: string; level: keyof typeof LOAD_CLASS; axis: Axis; code: string; testid: string;
}) {
  return <div className="flex items-stretch border-b border-border/60" data-testid={testid}>
    <Left total={total} level={level}>{children}</Left>
    <div className="relative h-7 flex-1">{segments.map((g) => {
      const first = addDaysIso(axis.from, g.offset), last = addDaysIso(axis.from, g.offset + g.span - 1), off = !g.capacity && g.load <= 0;
      return <span key={g.offset} data-testid={off ? undefined : "eam-gantt-load-cell"} data-level={off ? undefined : loadLevel(g.load, g.capacity)}
        className={cn("absolute inset-y-0 overflow-hidden whitespace-nowrap border-l border-border/60 text-center text-[11px] leading-7 tabular-nums", off ? axis.weekends.includes(g.offset) && "bg-primary/[0.07]" : LOAD_CLASS[loadLevel(g.load, g.capacity)])}
        style={{ left: pct(g.offset, axis.total), width: pct(g.span, axis.total) }}
        title={off ? undefined : `${code} · ${formatDate(first)}${last > first ? ` → ${formatDate(last)}` : ""} : ${formatHours(g.load)} / ${g.capacity === null ? "—" : formatHours(g.capacity)}`}>{off ? "" : ratio(g.load, g.capacity)}</span>; })}</div>
  </div>;
}

/** Techniciens d'un poste, lus seulement quand on déplie le poste. */
function People({ tenantId, center, from, to, ticks, axis }: { tenantId: string; center: string; from: string; to: string; ticks: { offset: number }[]; axis: Axis }) {
  const q = useMaintenanceRead<{ people: CenterPerson[]; unassigned: number }>(tenantId, "read_center_people", { work_center_id: center, from, to }, true, true);
  const note = (text: string, alert = false) => <p role={alert ? "alert" : undefined} className={cn("sticky left-0 w-fit px-8 py-1.5 text-xs", alert ? "text-destructive" : "text-muted-foreground")}>{text}</p>;
  if (q.error) return note(q.error.message, true);
  if (!q.data) return note(tr("maintenance:planning.chargement"));
  const { people, unassigned } = q.data;
  return <div data-testid="eam-gantt-people">
    {people.map((p) => { const known = p.days.filter((d) => d.capacity !== null), load = p.days.reduce((s, d) => s + Number(d.load), 0);
      const capacity = known.length ? known.reduce((s, d) => s + Number(d.capacity), 0) : null;
      return <Row key={p.id} testid="eam-gantt-person" code={p.name} segments={personLoads(p, axis.from, axis.total, ticks)} total={ratio(load, capacity)} level={loadLevel(load, capacity)} axis={axis}>
        <span className="truncate pl-7" title={p.name}>{p.name}{!p.in_crew && <span className="text-muted-foreground"> · {tr("maintenance:gantt.people_outside")}</span>}</span></Row>; })}
    {people.length === 0 && note(tr("maintenance:gantt.people_none"))}
    {Number(unassigned) > 0 && note(tr("maintenance:gantt.people_unassigned", { hours: formatHours(unassigned) }))}
  </div>;
}

/** Indicateurs de la sélection, par colonne et au total. Un taux sans capacité n'existe pas : il reste vide. */
function Figures({ figures, axis }: { figures: ReturnType<typeof periodFigures>; axis: Axis }) {
  type Cell = Omit<(typeof figures)["columns"][number], "offset" | "span">;
  const rows: { key: string; value: (c: Cell) => string; level?: boolean }[] = [
    { key: "orders", value: (c) => String(c.orders) }, { key: "load", value: (c) => short(c.load) }, { key: "capacity", value: (c) => short(c.capacity) },
    { key: "rate", value: (c) => (c.rate === null ? "" : `${c.rate} %`), level: true }, { key: "stopped", value: (c) => String(c.stopped) },
  ];
  const level = (c: Cell) => loadLevel(c.load, c.capacity);
  return <div data-testid="eam-gantt-figures">{rows.map((r) => <div key={r.key} className="flex items-stretch border-b border-border/60" data-testid={`eam-gantt-figure-${r.key}`}>
    <Left total={r.value(figures.total)} level={r.level ? level(figures.total) : "none"}><span className="truncate">{tr(`maintenance:gantt.figure_${r.key}`)}</span></Left>
    <div className="relative h-7 flex-1">{figures.columns.map((c) => <span key={c.offset}
      className={cn("absolute inset-y-0 overflow-hidden whitespace-nowrap border-l border-border/60 text-center text-[11px] leading-7 tabular-nums", r.level && LOAD_CLASS[level(c)], axis.weekends.includes(c.offset) && "bg-primary/[0.07]")}
      style={{ left: pct(c.offset, axis.total), width: pct(c.span, axis.total) }}>{r.value(c)}</span>)}</div>
  </div>)}</div>;
}
