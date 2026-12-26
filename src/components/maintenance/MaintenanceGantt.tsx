import { Fragment, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, ChevronRight, RefreshCw, Settings2, ZoomIn, ZoomOut } from "lucide-react";
import { ExportMenu } from "@/components/ExportMenu";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { GanttResources, LOAD_CLASS } from "@/components/maintenance/planning/GanttResources";
import {
  MAX_ZOOM, SCALE_COLUMN, durationDays, ganttGroups, ganttSituation, ganttTicks, isoWeek, timelineRem, weekendOffsets,
  type GanttScale, type GanttSituation,
} from "@/lib/maintenance-gantt";
import {
  ORDER_STATUS_LABEL, PRIORITY_LABEL, dragDays, ganttBar, windowDays,
  type GanttBar, type MaintenancePlanning, type MaintenancePlanningOrder, type MaintenanceShutdown,
} from "@/lib/maintenance";
import { GanttLinks } from "@/components/maintenance/planning/GanttLinks";
import type { OrderLink } from "@/lib/maintenance-order-links";
import { treeOrder } from "@/lib/maintenance-order-tree";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

/** Couleur de la barre selon la situation de l'ordre : le retard prime sur le statut. */
const SITUATION_CLASS: Record<GanttSituation, string> = {
  late: "bg-destructive", in_progress: "bg-success", released: "bg-primary", draft: "bg-muted-foreground/60",
  done: "bg-success/40 ring-1 ring-inset ring-success", done_late: "bg-destructive/40 ring-1 ring-inset ring-destructive",
};
const SITUATIONS: GanttSituation[] = ["draft", "released", "in_progress", "late", "done", "done_late"];
const SHUTDOWN = "bg-brand-accent/15", WEEKEND = "bg-primary/[0.07]";

const pct = (days: number, total: number) => `${(days / total) * 100}%`;
type Indicator = "hours" | "duration" | "none";
const INDICATORS: Indicator[] = ["hours", "duration", "none"];
const locale = () => (typeof document !== "undefined" && document.documentElement.lang) || "fr";
const utcDay = (day: string) => new Date(`${day}T00:00:00Z`);

/** Réglages d'affichage gardés dans ce navigateur : on retrouve son planning comme on l'a laissé. */
interface GanttView { actual: boolean; indicator: Indicator; allCenters: boolean; links: boolean; tableRem: number }
const NO_LINKS: OrderLink[] = [];
const VIEW_KEY = "qerp.maintenance.gantt";
const DEFAULT_VIEW: GanttView = { actual: true, indicator: "hours", allCenters: false, links: true, tableRem: 24 };
const TABLE = { min: 12, max: 48 };
function readView(): GanttView {
  try {
    const v = JSON.parse(window.localStorage.getItem(VIEW_KEY) ?? "{}") as Partial<GanttView>;
    return { actual: v.actual ?? DEFAULT_VIEW.actual, indicator: INDICATORS.includes(v.indicator!) ? v.indicator! : DEFAULT_VIEW.indicator,
      allCenters: v.allCenters ?? DEFAULT_VIEW.allCenters, links: v.links ?? DEFAULT_VIEW.links, tableRem: Math.min(TABLE.max, Math.max(TABLE.min, Number(v.tableRem) || DEFAULT_VIEW.tableRem)) };
  } catch { return DEFAULT_VIEW; }
}

/**
 * Diagramme de Gantt de la planification : tableau des ordres figé à gauche, prévu, réel et total, frise à droite ;
 * dessous, les ressources ou les indicateurs sur le même axe du temps. Le défilement horizontal des deux cadres est lié.
 * Les dates viennent de read_planning ; le navigateur ne calcule que des positions. Bureau seulement.
 */
export function GanttCard({ tenantId, from, to, orders, done = [], shutdowns, centers = [], scale, canPlan = false, canExport = false, busy = false, onRefresh, onExtend, onOpenOrder, onMove, links = NO_LINKS, onLink }: {
  tenantId: string; from: string; to: string; orders: MaintenancePlanningOrder[]; shutdowns: MaintenanceShutdown[];
  /** V465 : ordres terminés de la fenêtre, montrés seulement avec le réalisé. */
  done?: MaintenancePlanningOrder[];
  /** Charge par poste et par jour, sur la même fenêtre. */
  centers?: MaintenancePlanning["work_centers"];
  scale: GanttScale;
  /** Droit de planifier : déplier un poste jusqu'à ses techniciens (V489). */
  canPlan?: boolean; canExport?: boolean; busy?: boolean; onRefresh?: () => void;
  /** Ajoute la période voisine avant ou après ; absent quand la fenêtre est à sa longueur maximale. */
  onExtend?: { before?: () => void; after?: () => void };
  onOpenOrder: (id: string) => void;
  /** Édition simple : la barre glissée (ou flèches gauche / droite) propose de décaler l'ordre de n jours. */
  onMove?: (order: MaintenancePlanningOrder, days: number) => void;
  /** Relations logiques (V501) et tracé d'une nouvelle relation, du premier ordre vers le suivant. */
  links?: OrderLink[]; onLink?: (from: MaintenancePlanningOrder, to: MaintenancePlanningOrder) => void;
}) {
  const canMove = Boolean(onMove);
  const total = windowDays(from, to);
  const [view, setView] = useState(readView);
  const { actual, indicator, tableRem } = view;
  const change = (next: Partial<GanttView>) => setView((old) => ({ ...old, ...next }));
  useEffect(() => { try { window.localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch { /* réglage non gardé : sans effet sur l'écran */ } }, [view]);
  const [zoom, setZoom] = useState(0);
  const [legend, setLegend] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setOpen((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  // Largeur du tableau des ordres : le séparateur se déplace à la souris ou aux flèches.
  const resize = useRef<{ x: number; rem: number } | null>(null);
  const setTable = (rem: number) => change({ tableRem: Math.min(TABLE.max, Math.max(TABLE.min, rem)) });
  const wide = tableRem >= 27, wider = tableRem >= 33;
  const columns = `8.75rem minmax(0,1fr)${wide ? " 6.5rem" : ""}${wider ? " 7rem" : ""}`;
  const now = new Date(), todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  // Un ordre terminé sans date prévue se place sur ses jours travaillés.
  const dated = [...orders, ...(actual ? done : [])]
    .map((o) => ({ id: o.id, parent_id: o.parent_id, o, bar: ganttBar(o.planned_start ?? o.actual_start ?? null, o.planned_start ? o.planned_end : o.actual_end ?? null, from, to) }))
    .filter((r): r is typeof r & { bar: NonNullable<typeof r.bar> } => r.bar !== null)
    .sort((a, b) => a.bar.offset - b.bar.offset || a.o.number.localeCompare(b.o.number));
  // V462 : un sous-ordre daté suit son ordre supérieur quand celui-ci est aussi dans la fenêtre.
  const rows = treeOrder(dated).map(({ row, depth }) => ({ o: row.o, bar: row.bar, depth }));
  const undated = orders.filter((o) => !o.planned_start).length;
  const bands = shutdowns.filter((s) => s.status !== "cancelled")
    .map((s) => ({ s, bar: ganttBar(s.start_date, s.end_date, from, to) }))
    .filter((b) => b.bar !== null);
  const ticks = ganttTicks(from, total, scale);
  const groups = ganttGroups(from, total, scale);
  const byDay = SCALE_COLUMN[scale] === "day";
  // Au-delà de deux mois, un week-end ne fait plus que quelques pixels, sauf quand la frise a une colonne par jour.
  const weekends = byDay || total <= 62 ? weekendOffsets(from, total) : [];
  const today = ganttBar(todayIso, null, from, to);
  const weekday = (day: string, style: "narrow" | "short") => new Intl.DateTimeFormat(locale(), { weekday: style, timeZone: "UTC" }).format(utcDay(day));
  const tickLabel = (day: string) => scale === "week" ? `${weekday(day, "short")} ${day.slice(8)}/${day.slice(5, 7)}`
    : scale === "month" ? String(Number(day.slice(8)))
    : scale === "quarter" ? tr("maintenance:gantt.week_n", { n: isoWeek(day), day: `${day.slice(8)}/${day.slice(5, 7)}` })
    : new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(utcDay(day));
  const groupLabel = (day: string) => scale === "half" ? day.slice(0, 4) : new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(utcDay(day));

  // Largeurs communes aux deux cadres : partie figée, puis frise. Les deux cadres se suivent à l'horizontale.
  const minTimeline = timelineRem(ticks.length, scale, zoom);
  const frame = { "--gt": `${tableRem}rem`, "--gl": `${tableRem + (actual ? 7.5 : 4.5)}rem` } as CSSProperties;
  const inner = { minWidth: `calc(var(--gl) + ${minTimeline}rem)` };
  const top = useRef<HTMLDivElement>(null), bottom = useRef<HTMLDivElement>(null), axis = useRef<HTMLDivElement>(null);
  // Un cadre déplacé par l'autre émet lui aussi un défilement, plus tard : sans cette marque, il ramènerait l'autre en arrière.
  const echo = useRef<{ frame: HTMLDivElement; left: number } | null>(null);
  const follow = (source: HTMLDivElement | null, target: HTMLDivElement | null) => {
    if (!source || !target) return;
    if (echo.current?.frame === source && echo.current.left === source.scrollLeft) { echo.current = null; return; }
    if (target.scrollLeft === source.scrollLeft) return;
    target.scrollLeft = source.scrollLeft;
    echo.current = { frame: target, left: target.scrollLeft };
  };
  // La frise montre aujourd'hui à l'ouverture, et la période ajoutée quand on en ajoute une ; ensuite, la main reste à la personne.
  const todayOffset = today?.offset ?? null;
  const previous = useRef<{ from: string; to: string; scale: GanttScale } | null>(null);
  useEffect(() => {
    if (!top.current || !axis.current) return;
    const old = previous.current;
    previous.current = { from, to, scale };
    const same = old?.scale === scale;
    const offset = same && old.from === from && to > old.to ? windowDays(from, old.to) : same && old.to === to && from < old.from ? 0 : todayOffset;
    const width = axis.current.clientWidth;
    top.current.scrollLeft = offset === null ? 0 : Math.max(0, (offset / total) * width - 0.15 * Math.min(width, top.current.clientWidth));
    follow(top.current, bottom.current);
  }, [from, to, scale, todayOffset, total]);

  // Tracé d'une relation : on tire depuis la poignée d'une barre, on relâche sur la ligne de l'ordre suivant.
  const canvas = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<{ from: MaintenancePlanningOrder; x1: number; y1: number; x2: number; y2: number } | null>(null);
  const point = (e: ReactPointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const endLink = (e: ReactPointerEvent) => {
    if (!draft) return;
    const id = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-order]")?.dataset.order;
    const to = rows.find((r) => r.o.id === id)?.o;
    setDraft(null);
    if (to && to.id !== draft.from.id && to.status !== "technically_closed") onLink?.(draft.from, to);
  };

  const figure = (o: MaintenancePlanningOrder) => indicator === "hours" ? (Number(o.planned_hours) > 0 ? formatHours(o.planned_hours) : null)
    : indicator === "duration" ? tr("maintenance:gantt.days_n", { n: durationDays(o.planned_start, o.planned_end) ?? 0 }) : null;
  const backdrop = <div aria-hidden className="pointer-events-none absolute inset-y-0 left-[var(--gl)] right-0">
    {weekends.map((w) => <span key={`w${w}`} className={`absolute inset-y-0 ${WEEKEND}`} style={{ left: pct(w, total), width: pct(1, total) }} />)}
    {bands.map(({ s, bar: b }) => <span key={s.id} className={`absolute inset-y-0 ${SHUTDOWN}`} style={{ left: pct(b!.offset, total), width: pct(b!.span, total) }} />)}
    {ticks.map((t) => <span key={t.offset} className="absolute inset-y-0 border-l border-border/60" style={{ left: pct(t.offset, total) }} />)}
    {today && <span className="absolute inset-y-0 border-l-2 border-brand-accent" style={{ left: pct(today.offset, total) }} />}
  </div>;
  const hours = (n: number) => Number(n) > 0 ? formatHours(n) : "—";
  const situationText = (o: MaintenancePlanningOrder, situation: GanttSituation) =>
    situation === "late" || situation === "done_late" ? tr(`maintenance:gantt.situation_${situation}`) : ORDER_STATUS_LABEL[o.status];
  const planActual = "flex w-12 shrink-0 flex-col items-start justify-center border-l border-border px-2 text-[11px] leading-4 text-muted-foreground";
  const totalCell = "flex w-[4.5rem] shrink-0 flex-col items-end justify-center border-l border-border px-2 text-right text-xs leading-4 tabular-nums";

  const exportRows = (format: ExportFormat) => exportTable(format, rows.map(({ o }) => ({
    number: o.number, title: o.title, equipment: o.equipment_code, status: situationText(o, ganttSituation(o, todayIso)), priority: PRIORITY_LABEL[o.priority],
    start: o.planned_start ? formatDate(o.planned_start) : "", end: o.planned_start ? formatDate(o.planned_end ?? o.planned_start) : "", hours: Number(o.planned_hours),
    actual_start: o.actual_start ? formatDate(o.actual_start) : "", actual_end: o.actual_end ? formatDate(o.actual_end) : "", actual_hours: Number(o.actual_hours ?? 0),
  })), [{ key: "number", header: tr("maintenance:gantt.col_number") }, { key: "title", header: tr("maintenance:gantt.col_title") }, { key: "equipment", header: tr("maintenance:gantt.col_equipment") },
    { key: "status", header: tr("maintenance:gantt.col_status") }, { key: "priority", header: tr("maintenance:planning.priorite") },
    { key: "start", header: tr("maintenance:planning.debut") }, { key: "end", header: tr("maintenance:planning.fin") }, { key: "hours", header: tr("maintenance:gantt.indicator_hours") },
    { key: "actual_start", header: tr("maintenance:gantt.actual_start") }, { key: "actual_end", header: tr("maintenance:gantt.actual_end") }, { key: "actual_hours", header: tr("maintenance:gantt.actual_hours") }],
  "planning-maintenance", tr("maintenance:gantt.diagramme_de_gantt"));

  return <Card className="hidden md:block">
    <CardContent className="space-y-3 pt-4">
      <div className="flex flex-wrap items-center gap-2" data-testid="eam-gantt-toolbar">
        <h3 className="mr-2 text-base font-semibold">{tr("maintenance:gantt.diagramme_de_gantt")}</h3>
        <div role="group" aria-label={tr("maintenance:gantt.zoom")} className="flex items-center gap-1">
          <Button type="button" size="icon" variant="outline" className="size-8" disabled={zoom >= MAX_ZOOM} aria-label={tr("maintenance:gantt.zoom_in")}
            onClick={() => setZoom((z) => z + 1)}><ZoomIn className="h-4 w-4" aria-hidden /></Button>
          <Button type="button" size="icon" variant="outline" className="size-8" disabled={zoom <= 0} aria-label={tr("maintenance:gantt.zoom_out")}
            onClick={() => setZoom((z) => z - 1)}><ZoomOut className="h-4 w-4" aria-hidden /></Button>
        </div>
        <label className="sr-only" htmlFor="eam-gantt-indicator">{tr("maintenance:gantt.indicator")}</label>
        <select id="eam-gantt-indicator" className="h-8 rounded-md border border-input bg-background px-2 text-sm" value={indicator}
          onChange={(e) => change({ indicator: e.target.value as Indicator })}>
          {INDICATORS.map((k) => <option key={k} value={k}>{tr(`maintenance:gantt.indicator_${k}`)}</option>)}</select>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" aria-expanded={legend} aria-controls="eam-gantt-legend" onClick={() => setLegend(!legend)}>
            {tr("maintenance:gantt.legende")}</Button>
          <Popover>
            <PopoverTrigger asChild><Button type="button" size="icon" variant="outline" className="size-8" aria-label={tr("maintenance:gantt.settings")}><Settings2 className="h-4 w-4" aria-hidden /></Button></PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-3 text-sm" data-testid="eam-gantt-settings">
              <p className="font-medium">{tr("maintenance:gantt.settings")}</p>
              <label className="flex items-center gap-2"><Checkbox checked={actual} data-testid="eam-gantt-actual-toggle" onCheckedChange={(v) => change({ actual: v === true })} />{tr("maintenance:gantt.settings_actual")}</label>
              <label className="flex items-center gap-2"><Checkbox checked={view.allCenters} data-testid="eam-gantt-load-all" onCheckedChange={(v) => change({ allCenters: v === true })} />{tr("maintenance:gantt.settings_all_centers", { n: centers.length })}</label>
              <label className="flex items-center gap-2"><Checkbox checked={view.links} data-testid="eam-gantt-links-toggle" onCheckedChange={(v) => change({ links: v === true })} />{tr("maintenance:links.settings")}</label>
              <Button type="button" size="sm" variant="outline" onClick={() => { setView(DEFAULT_VIEW); setZoom(0); }}>{tr("maintenance:gantt.settings_reset")}</Button>
            </PopoverContent>
          </Popover>
          <ExportMenu size="sm" variant="outline" disabled={!canExport || rows.length === 0} data-testid="eam-gantt-export" onPick={exportRows}>{tr("maintenance:gantt.export")}</ExportMenu>
          {onRefresh && <Button type="button" size="icon" variant="outline" className="size-8" disabled={busy} aria-label={tr("maintenance:gantt.refresh")} onClick={onRefresh}>
            <RefreshCw className={cn("h-4 w-4", busy && "motion-safe:animate-spin")} aria-hidden /></Button>}
        </div>
      </div>
      {legend && <ul id="eam-gantt-legend" className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border p-3 text-xs" aria-label={tr("maintenance:gantt.legende")}>
        {SITUATIONS.map((k) => <Sample key={k} className={`h-3 w-5 rounded-sm ${SITUATION_CLASS[k]}`}>{tr(`maintenance:gantt.situation_${k}`)}</Sample>)}
        <Sample className="h-2 w-5 rounded-sm bg-foreground/70">{tr("maintenance:gantt.legend_actual")}</Sample>
        <Sample className="h-2 w-4 rounded-sm border border-foreground/60 bg-muted">{tr("maintenance:gantt.legend_operation")}</Sample>
        <Sample className="h-2 w-4 rounded-sm border border-dashed border-foreground/60">{tr("maintenance:gantt.legend_operation_undated")}</Sample>
        <Sample className={`h-3 w-3 ${SHUTDOWN}`}>{tr("maintenance:gantt.arret")}</Sample>
        <Sample className="h-3 w-3 bg-primary/15">{tr("maintenance:gantt.legend_weekend")}</Sample>
        <Sample className="h-3 border-l-2 border-brand-accent">{tr("maintenance:gantt.legend_today")}</Sample>
        <Sample className="w-5 border-t-2 border-foreground/60 align-middle">{tr("maintenance:links.legend")}</Sample>
        <Sample className="w-5 border-t-2 border-dashed border-destructive align-middle">{tr("maintenance:links.legend_conflict")}</Sample>
        <Sample className={`h-3 w-3 ${LOAD_CLASS.ok}`}>{tr("maintenance:gantt.legend_load_free")}</Sample>
        <Sample className={`h-3 w-3 ${LOAD_CLASS.full}`}>{tr("maintenance:gantt.legend_load_full")}</Sample>
        <Sample className={`h-3 w-3 ${LOAD_CLASS.over}`}>{tr("maintenance:gantt.legend_load_over")}</Sample>
      </ul>}
      <div className="overflow-hidden rounded-md border" style={frame} aria-busy={busy} data-testid="eam-gantt-frame">
        <div ref={top} className="max-h-[56vh] min-h-[18rem] scroll-pl-[var(--gl)] scroll-pt-14 overflow-auto [scrollbar-gutter:stable]" onScroll={() => follow(top.current, bottom.current)}
          tabIndex={0} role="region" aria-label={tr("maintenance:gantt.diagramme_de_gantt")}>
          <div ref={canvas} data-testid="eam-gantt" className="relative flex min-h-[18rem] flex-col" style={inner}>
            {backdrop}
            {view.links && (links.length > 0 || draft) && <GanttLinks frame={canvas} links={links} draft={draft} layout={[rows.map((r) => r.o.id).join(), [...open].join(), actual, total, zoom, tableRem].join("|")} />}
            <div className="sticky top-0 z-30 flex border-b border-border bg-muted text-xs font-medium text-muted-foreground">
              <div className="sticky left-0 z-10 flex w-[var(--gl)] shrink-0 items-stretch bg-muted">
                <div className="grid min-w-0 flex-1 items-center gap-2 px-2" style={{ gridTemplateColumns: columns }}>
                  <span className="pl-6">{tr("maintenance:gantt.col_number")}</span><span>{tr("maintenance:gantt.col_title")}</span>
                  {wide && <span>{tr("maintenance:gantt.col_equipment")}</span>}{wider && <span>{tr("maintenance:gantt.col_status")}</span>}
                </div>
                <span role="separator" aria-orientation="vertical" tabIndex={0} aria-label={tr("maintenance:gantt.resize_labels")}
                  aria-valuenow={tableRem} aria-valuemin={TABLE.min} aria-valuemax={TABLE.max} data-testid="eam-gantt-separator"
                  className="w-1.5 shrink-0 cursor-col-resize touch-none bg-border hover:bg-primary focus-visible:bg-primary focus-visible:outline-none"
                  onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setTable(tableRem + (e.key === "ArrowRight" ? 1 : -1)); } }}
                  onPointerDown={(e) => { resize.current = { x: e.clientX, rem: tableRem }; e.currentTarget.setPointerCapture?.(e.pointerId); }}
                  onPointerMove={(e) => { if (resize.current) setTable(resize.current.rem + (e.clientX - resize.current.x) / 16); }}
                  onPointerUp={() => { resize.current = null; }} onPointerCancel={() => { resize.current = null; }} />
                {actual && <span className={planActual} />}
                <span className={cn(totalCell, "border-r")}>{tr("maintenance:ui.total")}</span>
              </div>
              <div className="flex-1" ref={axis}>
                <div className="relative h-6 border-b border-border/60">
                  {/* Le nom du mois reste contre le tableau figé pendant le défilement (`clip` : `hidden` empêcherait le collage). */}
                  {groups.map((g) => <span key={g.offset} className="absolute inset-y-0 overflow-x-clip border-l border-border leading-6" style={{ left: pct(g.offset, total), width: pct(g.span, total) }}>
                    <span className="sticky left-[var(--gl)] inline-block whitespace-nowrap px-2 first-letter:uppercase" data-testid="eam-gantt-month">{groupLabel(g.day)}</span></span>)}
                </div>
                <div className="relative h-7" data-testid="eam-gantt-ticks">
                  {ticks.map((t, i) => <span key={t.offset} data-today={byDay && t.day === todayIso ? "" : undefined} title={byDay ? `${weekday(t.day, "short")} ${formatDate(t.day)}` : undefined}
                    className={cn("absolute inset-y-0 overflow-hidden whitespace-nowrap border-l border-border px-1 leading-7 first-letter:uppercase", scale === "month" ? "text-center" : "",
                      byDay && weekends.includes(t.offset) && "bg-primary/15 font-semibold text-foreground", byDay && t.day === todayIso && "font-semibold text-foreground")}
                    style={{ left: pct(t.offset, total), width: pct((ticks[i + 1]?.offset ?? total) - t.offset, total) }}>{tickLabel(t.day)}</span>)}
                </div>
              </div>
            </div>
            {rows.map(({ o, bar, depth }, index) => { const operations = o.operations ?? []; const isOpen = open.has(o.id);
              const situation = ganttSituation(o, todayIso), height = actual ? "h-11" : "h-9", odd = index % 2 === 1;
              return <Fragment key={o.id}>
              <div className={cn("relative z-[1] flex items-stretch border-b border-border/60", odd && "bg-muted/50")} data-order={o.id} data-testid="eam-gantt-row" data-depth={depth} data-situation={situation}>
                <div className="sticky left-0 z-10 w-[var(--gl)] shrink-0 bg-card">
                  <div className={cn("flex items-stretch", height, odd && "bg-muted/50")} title={`${o.number} ${o.title} — ${situationText(o, situation)}${o.parent_number ? ` — ${tr("maintenance:tree.gantt_child", { number: o.parent_number })}` : ""}`}>
                    <div className="grid min-w-0 flex-1 items-center gap-2 border-r-[6px] border-border px-2 text-xs" style={{ gridTemplateColumns: columns }}>
                      <span className="flex items-center gap-1" style={depth ? { paddingInlineStart: `${depth * 0.75}rem` } : undefined}>
                        {operations.length > 0 ? <Button type="button" variant="ghost" size="icon" className="size-5 shrink-0" aria-expanded={isOpen}
                          data-testid={`eam-gantt-expand-${o.number}`}
                          aria-label={tr(isOpen ? "maintenance:orders_list.collapse" : "maintenance:orders_list.expand", { number: o.number })}
                          onClick={() => toggle(o.id)}>{isOpen ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}</Button>
                          : <span className="inline-block w-5 shrink-0" aria-hidden />}
                        <button type="button" className="truncate font-mono text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={() => onOpenOrder(o.id)}>{o.number}</button>
                      </span>
                      <span className="truncate">{o.title}</span>
                      {wide && <span className="truncate text-muted-foreground">{o.equipment_code}</span>}
                      {wider && <span className="flex items-center gap-1 truncate"><span className={`inline-block h-2 w-2 shrink-0 rounded-full ${SITUATION_CLASS[situation]}`} aria-hidden />{situationText(o, situation)}</span>}
                    </div>
                    {actual && <span className={planActual} aria-hidden><span>{tr("maintenance:gantt.plan")}</span><span>{tr("maintenance:gantt.actual")}</span></span>}
                    <span className={cn(totalCell, "border-r")}><span>{hours(o.planned_hours)}</span>
                      {actual && <span className="text-muted-foreground" data-testid="eam-gantt-actual-hours">{hours(o.actual_hours ?? 0)}</span>}</span>
                  </div>
                </div>
                <div className={cn("relative flex-1", height)}>
                  {o.planned_start && <GanttBarButton order={o} bar={bar} total={total} canMove={canMove && o.status !== "technically_closed"} compact={actual}
                    className={SITUATION_CLASS[situation]} onOpen={() => onOpenOrder(o.id)} onMove={(days) => onMove?.(o, days)} />}
                  {/* À côté de la barre, jamais dessus : une barre d'un jour doit rester saisissable. */}
                  {onLink && view.links && o.planned_start && o.status !== "technically_closed" && <span aria-hidden data-testid={`eam-gantt-link-${o.number}`} title={tr("maintenance:links.draw")}
                    className={cn("absolute z-[3] block ml-0.5 size-3 cursor-crosshair touch-none rounded-full border-2 border-foreground/70 bg-card opacity-40 hover:opacity-100", actual ? "top-1.5" : "top-3")} style={{ left: pct(bar.offset + bar.span, total) }}
                    onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); const p = point(e); e.currentTarget.setPointerCapture?.(e.pointerId); setDraft({ from: o, x1: p.x, y1: p.y, x2: p.x, y2: p.y }); }}
                    onPointerMove={(e) => { if (draft) { const p = point(e); setDraft({ ...draft, x2: p.x, y2: p.y }); } }}
                    onPointerUp={endLink} onPointerCancel={() => setDraft(null)} />}
                  {actual && (() => { const real = ganttBar(o.actual_start ?? null, o.actual_end ?? null, from, to);
                    return real && <span data-testid="eam-gantt-actual" className="absolute top-6 z-[2] block h-3 min-w-1.5 rounded-sm bg-foreground/70"
                      style={{ left: pct(real.offset, total), width: pct(real.span, total) }}
                      title={tr("maintenance:gantt.actual_title", { number: o.number, from: formatDate(o.actual_start), to: formatDate(o.actual_end ?? o.actual_start), hours: formatHours(o.actual_hours ?? 0) })} />; })()}
                  {o.planned_start && figure(o) && <span className={`pointer-events-none absolute ${actual ? "top-0.5" : "top-2"} z-[2] whitespace-nowrap ${onLink && view.links ? "pl-4" : "pl-1.5"} text-xs leading-5`}
                    data-testid="eam-gantt-indicator-value" style={{ left: pct(bar.offset + bar.span, total) }}>{figure(o)}</span>}
                </div>
              </div>
              {isOpen && operations.map((op, i) => { const day = op.scheduled_on ?? null;
                const b = ganttBar(day ?? o.planned_start, day ?? o.planned_start, from, to);
                return <div key={op.id ?? i} className={cn("relative z-[1] flex items-stretch border-b border-border/40", odd && "bg-muted/50")} data-testid="eam-gantt-operation">
                  <div className="sticky left-0 z-10 w-[var(--gl)] shrink-0 bg-card" title={`${op.seq ?? ""} ${op.description ?? ""}`}>
                    <div className={cn("flex h-7 items-stretch text-xs text-muted-foreground", odd && "bg-muted/50")}>
                      <div className="grid min-w-0 flex-1 items-center gap-2 border-r-[6px] border-border px-2" style={{ gridTemplateColumns: columns }}>
                        <span className="truncate pl-8 tabular-nums">{op.seq ?? ""}{!wide && op.work_center_code ? ` · ${op.work_center_code}` : ""}</span>
                        <span className="truncate">{op.description ?? tr("maintenance:ui.operation")}</span>
                        {wide && <span className="truncate">{op.work_center_code ?? "—"}</span>}
                        {wider && <span className="truncate">{day ? formatDate(day) : tr("maintenance:gantt.operation_undated")}</span>}
                      </div>
                      {actual && <span className={planActual} aria-hidden />}
                      <span className={cn(totalCell, "border-r")}>{hours(op.planned_hours ?? 0)}</span>
                    </div>
                  </div>
                  <div className="relative h-7 flex-1">
                    {b && <span className={`absolute top-2 z-[2] block h-3 min-w-1.5 rounded-sm border border-foreground/60 ${day ? "bg-muted-foreground/40" : "border-dashed"}`}
                      style={{ left: pct(b.offset, total), width: pct(b.span, total) }}
                      title={`${op.description ?? ""} — ${day ? formatDate(day) : tr("maintenance:gantt.operation_undated")}${op.work_center_code ? ` — ${op.work_center_code}` : ""}`} />}
                  </div>
                </div>; })}
            </Fragment>; })}
            {/* La partie figée se prolonge jusqu'au bas du cadre, comme une grille. */}
            <div className="relative z-[1] flex flex-1"><div className="sticky left-0 z-10 w-[var(--gl)] shrink-0 border-r border-border bg-card">
              {rows.length === 0 && <p className="p-3 text-sm text-muted-foreground">{tr("maintenance:gantt.aucun_ordre_date_sur_la_fenetre")}</p>}</div></div>
          </div>
        </div>
        <GanttResources tenantId={tenantId} from={from} to={to} total={total} ticks={ticks} weekends={byDay ? weekends : []} inner={inner} frameRef={bottom} onScroll={() => follow(bottom.current, top.current)}
          centers={centers} orders={orders} shutdowns={shutdowns} allCenters={view.allCenters} canExpand={canPlan} onExtend={onExtend} />
      </div>
      <p className="text-xs text-muted-foreground">
        {!onExtend?.before && !onExtend?.after ? `${tr("maintenance:gantt.window_max")} ` : ""}
        {canMove && rows.length > 0 ? tr("maintenance:gantt.glissez_une_barre_ou_fleches_gauche_droite_sur") : ""}
        {onLink && rows.length > 1 && view.links && <> {tr("maintenance:links.draw_help")}</>}
        {undated > 0 && <> {undated} {tr("maintenance:gantt.ordre_s_sans_date_planifiez_les_depuis_la_liste")}</>}</p>
    </CardContent>
  </Card>;
}

function Sample({ className, children }: { className: string; children: string }) {
  return <li className="flex items-center gap-1"><span className={`inline-block ${className}`} aria-hidden />{children}</li>;
}

function GanttBarButton({ order: o, bar, total, canMove, className, compact = false, onOpen, onMove }: {
  order: MaintenancePlanningOrder; bar: GanttBar; total: number; canMove: boolean; className: string; compact?: boolean; onOpen: () => void; onMove: (days: number) => void;
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const moved = useRef(false);
  const [dx, setDx] = useState(0);
  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!canMove || e.button !== 0) return;
    e.preventDefault(); // pas de sélection de texte pendant le glissement
    drag.current = { x: e.clientX, width: e.currentTarget.parentElement?.clientWidth ?? 0 };
    moved.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: ReactPointerEvent<HTMLButtonElement>) => { if (drag.current) setDx(e.clientX - drag.current.x); };
  const up = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return;
    const days = dragDays(e.clientX - drag.current.x, drag.current.width, total);
    drag.current = null; setDx(0);
    if (days !== 0) { moved.current = true; onMove(days); }
  };
  const dates = `${formatDate(o.planned_start)} → ${formatDate(o.planned_end ?? o.planned_start)}`;
  return <Button type="button" variant={null} size={null} data-order-bar={o.id}
    onClick={() => { if (moved.current) { moved.current = false; return; } onOpen(); }}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setDx(0); }}
    onKeyDown={(e) => {
      if (!canMove || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault(); onMove(e.key === "ArrowRight" ? 1 : -1);
    }}
    aria-keyshortcuts={canMove ? "ArrowLeft ArrowRight" : undefined}
    className={`absolute ${compact ? "top-1 h-4" : "top-2 h-5"} z-[2] block min-w-1.5 rounded-sm hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring ${canMove ? "cursor-grab touch-none select-none active:cursor-grabbing" : ""} ${className}`}
    style={{ left: pct(bar.offset, total), width: pct(bar.span, total), transform: dx ? `translateX(${dx}px)` : undefined }}
    aria-label={`${o.number} ${o.title}, ${ORDER_STATUS_LABEL[o.status]}, ${PRIORITY_LABEL[o.priority]}, ${dates}`}
    title={`${o.number} ${o.title} — ${ORDER_STATUS_LABEL[o.status]} — ${PRIORITY_LABEL[o.priority]} — ${dates}`} />;
}
