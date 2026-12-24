import { Fragment, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, ChevronRight, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { DEFAULT_ZOOM, GANTT_SCALES, MAX_ZOOM, durationDays, ganttTicks, ganttWidthPct, type GanttScale } from "@/lib/maintenance-gantt";
import {
  ORDER_STATUS_LABEL, PRIORITY_LABEL, dragDays, ganttBar, windowDays,
  type GanttBar,
  type MaintenancePlanningOrder, type MaintenancePriority, type MaintenanceShutdown,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { treeOrder } from "@/lib/maintenance-order-tree";
const BAR_CLASS: Record<MaintenancePriority, string> = {
  urgent: "bg-destructive text-destructive-foreground",
  high: "bg-warning text-warning-foreground",
  medium: "bg-primary text-primary-foreground",
  low: "bg-muted-foreground text-background",
};
const PRIORITIES: MaintenancePriority[] = ["urgent", "high", "medium", "low"];

const pct = (days: number, total: number) => `${(days / total) * 100}%`;
type Indicator = "none" | "hours" | "duration";
const INDICATORS: Indicator[] = ["none", "hours", "duration"];
/** Charge d'un poste sur un jour : libre, chargé, plein, en surcharge. */
const loadClass = (load: number, capacity: number) => load <= 0 ? "bg-transparent" : load > capacity ? "bg-destructive/70"
  : load >= capacity * 0.8 ? "bg-warning/70" : "bg-success/60";

/**
 * Diagramme de Gantt de la fenêtre de planification : une ligne par ordre daté, couleur selon la priorité, arrêts en
 * bandes de fond. Les dates viennent de read_planning ; rien n'est recalculé côté navigateur hormis la position.
 * Trois zones liées dans un seul cadre : libellés à gauche, barres au centre, charge des postes en bas. Le défilement
 * vertical est commun aux libellés et aux barres, l'horizontal aux barres et à la charge. Bureau seulement.
 */
export function GanttCard({ from, to, orders, shutdowns, centers = [], scale, onScale, onExtend, onOpenOrder, onMove }: {
  from: string; to: string; orders: MaintenancePlanningOrder[]; shutdowns: MaintenanceShutdown[];
  /** Charge par poste et par jour, sur la même fenêtre : affichée sous les barres, sur le même axe. */
  centers?: { work_center_id: string; code: string; name: string; days: { day: string; capacity: number; load: number }[] }[];
  scale: GanttScale; onScale: (next: GanttScale) => void;
  /** Ajoute une période avant ou après ; absent quand la fenêtre est déjà à sa longueur maximale. */
  onExtend?: (side: "before" | "after") => void;
  onOpenOrder: (id: string) => void;
  /** Édition simple : la barre glissée (ou flèches gauche / droite) propose de décaler l'ordre de n jours. */
  onMove?: (order: MaintenancePlanningOrder, days: number) => void;
}) {
  const canMove = Boolean(onMove);
  const total = windowDays(from, to);
  const [zoom, setZoom] = useState(DEFAULT_ZOOM[scale]);
  const [indicator, setIndicator] = useState<Indicator>("none");
  const [legend, setLegend] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setOpen((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  // Largeur de la zone des libellés : le séparateur se déplace à la souris ou aux flèches.
  const [labelRem, setLabelRem] = useState(10);
  const resize = useRef<{ x: number; rem: number } | null>(null);
  const clampLabel = (rem: number) => Math.min(24, Math.max(6, rem));
  const dated = orders
    .map((o) => ({ id: o.id, parent_id: o.parent_id, o, bar: ganttBar(o.planned_start, o.planned_end, from, to) }))
    .filter((r): r is typeof r & { bar: NonNullable<typeof r.bar> } => r.bar !== null)
    .sort((a, b) => a.bar.offset - b.bar.offset || a.o.number.localeCompare(b.o.number));
  // V462 : un sous-ordre daté suit son ordre supérieur quand celui-ci est aussi dans la fenêtre.
  const rows = treeOrder(dated).map(({ row, depth }) => ({ o: row.o, bar: row.bar, depth }));
  const undated = orders.filter((o) => !o.planned_start).length;
  const bands = shutdowns.filter((s) => s.status !== "cancelled")
    .map((s) => ({ s, bar: ganttBar(s.start_date, s.end_date, from, to) }))
    .filter((b) => b.bar !== null);
  const ticks = ganttTicks(from, total, scale);
  const today = ganttBar(new Date().toISOString().slice(0, 10), null, from, to);
  const tickLabel = (day: string) => scale === "day" ? day.slice(8) : formatDate(day);
  const label = { width: `${labelRem}rem` };
  const figure = (o: MaintenancePlanningOrder) => indicator === "hours" ? formatHours(o.planned_hours)
    : indicator === "duration" ? tr("maintenance:gantt.days_n", { n: durationDays(o.planned_start, o.planned_end) ?? 0 }) : null;
  const backdrop = <>
    {bands.map(({ s, bar: b }) => <span key={s.id} aria-hidden className="absolute inset-y-0 bg-brand-accent/30"
      style={{ left: pct(b!.offset, total), width: pct(b!.span, total) }} />)}
    {ticks.map((t) => <span key={t.offset} aria-hidden className="absolute inset-y-0 border-l border-border/60" style={{ left: pct(t.offset, total) }} />)}
    {today && <span aria-hidden className="absolute inset-y-0 border-l-2 border-destructive/70" style={{ left: pct(today.offset, total) }} />}
  </>;
  const select = "h-8 rounded-md border border-input bg-background px-2 text-sm";

  return <Card className="hidden md:block">
    <CardHeader><CardTitle>{tr("maintenance:gantt.diagramme_de_gantt")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <div className="flex flex-wrap items-end gap-3" data-testid="eam-gantt-toolbar">
        <div className="space-y-1"><label htmlFor="eam-gantt-scale" className="block text-xs text-muted-foreground">{tr("maintenance:gantt.scale")}</label>
          <select id="eam-gantt-scale" className={select} value={scale} onChange={(e) => { const next = e.target.value as GanttScale; onScale(next); setZoom(DEFAULT_ZOOM[next]); }}>
            {GANTT_SCALES.map((k) => <option key={k} value={k}>{tr(`maintenance:gantt.scale_${k}`)}</option>)}</select></div>
        <div role="group" aria-label={tr("maintenance:gantt.zoom")} className="flex items-center gap-1">
          <Button type="button" size="icon" variant="outline" className="size-8" disabled={zoom <= 0} aria-label={tr("maintenance:gantt.zoom_out")}
            onClick={() => setZoom((z) => z - 1)}><Minus className="h-4 w-4" aria-hidden /></Button>
          <Button type="button" size="icon" variant="outline" className="size-8" disabled={zoom >= MAX_ZOOM} aria-label={tr("maintenance:gantt.zoom_in")}
            onClick={() => setZoom((z) => z + 1)}><Plus className="h-4 w-4" aria-hidden /></Button>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={!onExtend} onClick={() => onExtend?.("before")}>{tr("maintenance:gantt.period_before")}</Button>
        <Button type="button" size="sm" variant="outline" disabled={!onExtend} onClick={() => onExtend?.("after")}>{tr("maintenance:gantt.period_after")}</Button>
        <div className="space-y-1"><label htmlFor="eam-gantt-indicator" className="block text-xs text-muted-foreground">{tr("maintenance:gantt.indicator")}</label>
          <select id="eam-gantt-indicator" className={select} value={indicator} onChange={(e) => setIndicator(e.target.value as Indicator)}>
            {INDICATORS.map((k) => <option key={k} value={k}>{tr(`maintenance:gantt.indicator_${k}`)}</option>)}</select></div>
        <Button type="button" size="sm" variant="ghost" aria-expanded={legend} aria-controls="eam-gantt-legend" onClick={() => setLegend(!legend)}>
          {tr("maintenance:gantt.legende")}</Button>
      </div>
      {!onExtend && <p className="text-xs text-muted-foreground">{tr("maintenance:gantt.window_max")}</p>}
      {legend && <ul id="eam-gantt-legend" className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border p-3 text-xs" aria-label={tr("maintenance:gantt.legende")}>
        {PRIORITIES.map((p) => <li key={p} className="flex items-center gap-1">
          <span className={`inline-block h-3 w-3 rounded-sm ${BAR_CLASS[p]}`} aria-hidden />{PRIORITY_LABEL[p]}</li>)}
        <li className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-brand-accent/30" aria-hidden />{tr("maintenance:gantt.arret")}</li>
        <li className="flex items-center gap-1"><span className="inline-block h-3 border-l-2 border-destructive/70" aria-hidden />{tr("maintenance:gantt.legend_today")}</li>
        <li className="flex items-center gap-1"><span className="inline-block h-2 w-4 rounded-sm border border-foreground/60 bg-muted" aria-hidden />{tr("maintenance:gantt.legend_operation")}</li>
        <li className="flex items-center gap-1"><span className="inline-block h-2 w-4 rounded-sm border border-dashed border-foreground/60" aria-hidden />{tr("maintenance:gantt.legend_operation_undated")}</li>
        <li className="flex items-center gap-1"><span className="inline-block h-3 w-3 bg-success/60" aria-hidden />{tr("maintenance:gantt.legend_load_free")}</li>
        <li className="flex items-center gap-1"><span className="inline-block h-3 w-3 bg-warning/70" aria-hidden />{tr("maintenance:gantt.legend_load_full")}</li>
        <li className="flex items-center gap-1"><span className="inline-block h-3 w-3 bg-destructive/70" aria-hidden />{tr("maintenance:gantt.legend_load_over")}</li>
      </ul>}
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{tr("maintenance:gantt.aucun_ordre_date_sur_la_fenetre")}</p>
        : <div className="max-h-[32rem] overflow-auto rounded-md border" data-testid="eam-gantt-frame">
          <div data-testid="eam-gantt" style={{ minWidth: `max(44rem, ${ganttWidthPct(zoom)}%)` }}>
            <div className="sticky top-0 z-20 flex border-b border-border bg-card text-xs text-muted-foreground">
              <div className="sticky left-0 z-10 flex shrink-0 items-center justify-between bg-card py-1 pl-2" style={label}>
                {tr("maintenance:gantt.ordre")}
                <span role="separator" aria-orientation="vertical" tabIndex={0} aria-label={tr("maintenance:gantt.resize_labels")}
                  aria-valuenow={labelRem} aria-valuemin={6} aria-valuemax={24} data-testid="eam-gantt-separator"
                  className="h-5 w-1.5 cursor-col-resize rounded-sm bg-border hover:bg-primary focus-visible:bg-primary focus-visible:outline-none"
                  onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setLabelRem((r) => clampLabel(r + (e.key === "ArrowRight" ? 1 : -1))); } }}
                  onPointerDown={(e) => { resize.current = { x: e.clientX, rem: labelRem }; e.currentTarget.setPointerCapture?.(e.pointerId); }}
                  onPointerMove={(e) => { if (resize.current) setLabelRem(clampLabel(resize.current.rem + (e.clientX - resize.current.x) / 16)); }}
                  onPointerUp={() => { resize.current = null; }} onPointerCancel={() => { resize.current = null; }} />
              </div>
              <div className="relative h-6 flex-1">
                {ticks.map((t) => <span key={t.offset} className="absolute top-1 whitespace-nowrap border-l border-border pl-1"
                  style={{ left: pct(t.offset, total) }}>{tickLabel(t.day)}</span>)}
              </div>
              <div className="sticky right-0 z-10 w-16 shrink-0 bg-card py-1 pr-2 text-right">{tr("maintenance:ui.total")}</div>
            </div>
            {rows.map(({ o, bar, depth }) => { const operations = o.operations ?? []; const isOpen = open.has(o.id);
              return <Fragment key={o.id}>
              <div className="flex items-center border-b border-border/50" data-testid="eam-gantt-row" data-depth={depth}>
                <div className="sticky left-0 z-10 flex shrink-0 items-center gap-1 truncate bg-card py-1 pl-1 pr-2 text-xs"
                  style={{ ...label, ...(depth ? { paddingInlineStart: `${depth * 0.75 + 0.25}rem` } : {}) }}
                  title={`${o.number} ${o.title}${o.parent_number ? ` — ${tr("maintenance:tree.gantt_child", { number: o.parent_number })}` : ""}`}>
                  {operations.length > 0 ? <Button type="button" variant="ghost" size="icon" className="size-5 shrink-0" aria-expanded={isOpen}
                    data-testid={`eam-gantt-expand-${o.number}`}
                    aria-label={tr(isOpen ? "maintenance:orders_list.collapse" : "maintenance:orders_list.expand", { number: o.number })}
                    onClick={() => toggle(o.id)}>{isOpen ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronRight className="h-3 w-3" aria-hidden />}</Button>
                    : <span className="inline-block w-5 shrink-0" aria-hidden />}
                  <span className="truncate"><span className="font-mono">{o.number}</span> <span className="text-muted-foreground">{o.equipment_code}</span></span>
                </div>
                <div className="relative h-7 flex-1">
                  {backdrop}
                  <GanttBarButton order={o} bar={bar} total={total} canMove={canMove} onOpen={() => onOpenOrder(o.id)}
                    onMove={(days) => onMove?.(o, days)} />
                  {figure(o) && <span className="pointer-events-none absolute top-1 whitespace-nowrap pl-1 text-[11px] leading-5 text-muted-foreground"
                    data-testid="eam-gantt-indicator-value" style={{ left: pct(bar.offset + bar.span, total) }}>{figure(o)}</span>}
                </div>
                <div className="sticky right-0 z-10 w-16 shrink-0 bg-card py-1 pr-2 text-right text-xs tabular-nums">{formatHours(o.planned_hours)}</div>
              </div>
              {isOpen && operations.map((op, i) => { const day = op.scheduled_on ?? null;
                const b = ganttBar(day ?? o.planned_start, day ?? o.planned_start, from, to);
                return <div key={op.id ?? i} className="flex items-center border-b border-border/30 bg-muted/20" data-testid="eam-gantt-operation">
                  <div className="sticky left-0 z-10 shrink-0 truncate bg-muted py-0.5 pl-7 pr-2 text-[11px] text-muted-foreground" style={label}
                    title={`${op.seq ?? ""} ${op.description ?? ""}`}>{op.seq ? `${op.seq}. ` : ""}{op.description ?? tr("maintenance:ui.operation")}</div>
                  <div className="relative h-5 flex-1">
                    {backdrop}
                    {b && <span className={`absolute top-1 block h-3 rounded-sm border border-foreground/60 ${day ? "bg-muted" : "border-dashed"}`}
                      style={{ left: pct(b.offset, total), width: pct(b.span, total) }}
                      title={`${op.description ?? ""} — ${day ? formatDate(day) : tr("maintenance:gantt.operation_undated")}${op.work_center_code ? ` — ${op.work_center_code}` : ""}`} />}
                  </div>
                  <div className="sticky right-0 z-10 w-16 shrink-0 bg-muted py-0.5 pr-2 text-right text-[11px] tabular-nums">{formatHours(op.planned_hours ?? 0)}</div>
                </div>; })}
            </Fragment>; })}
            {centers.length > 0 && <div className="sticky bottom-0 z-20 border-t-2 border-border bg-card" data-testid="eam-gantt-load"
              role="group" aria-label={tr("maintenance:planning.charge_des_postes_de_travail")}>
              {centers.map((c) => { const load = c.days.reduce((s, d) => s + Number(d.load), 0);
                return <div key={c.work_center_id} className="flex items-center border-b border-border/40">
                  <div className="sticky left-0 z-10 shrink-0 truncate bg-card py-0.5 pl-2 pr-2 text-[11px]" style={label} title={`${c.code} — ${c.name}`}>{c.code}</div>
                  <div className="relative h-5 flex-1">
                    {c.days.map((d) => { const b = ganttBar(d.day, d.day, from, to); if (!b) return null;
                      return <span key={d.day} className={`absolute inset-y-0.5 ${loadClass(Number(d.load), Number(d.capacity))}`}
                        style={{ left: pct(b.offset, total), width: pct(1, total) }}
                        title={`${c.code} · ${formatDate(d.day)} : ${formatHours(d.load)} / ${formatHours(d.capacity)}`} />; })}
                  </div>
                  <div className="sticky right-0 z-10 w-16 shrink-0 bg-card py-0.5 pr-2 text-right text-[11px] tabular-nums">{formatHours(load)}</div>
                </div>; })}
            </div>}
          </div>
        </div>}
      {canMove && rows.length > 0 && <p className="text-xs text-muted-foreground">
        {tr("maintenance:gantt.glissez_une_barre_ou_fleches_gauche_droite_sur")}</p>}
      {undated > 0 && <p className="text-xs text-muted-foreground">{undated} {tr("maintenance:gantt.ordre_s_sans_date_planifiez_les_depuis_la_liste")}</p>}
    </CardContent>
  </Card>;
}

function GanttBarButton({ order: o, bar, total, canMove, onOpen, onMove }: {
  order: MaintenancePlanningOrder; bar: GanttBar; total: number; canMove: boolean; onOpen: () => void; onMove: (days: number) => void;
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
  return <Button type="button" variant={null} size={null}
    onClick={() => { if (moved.current) { moved.current = false; return; } onOpen(); }}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setDx(0); }}
    onKeyDown={(e) => {
      if (!canMove || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault(); onMove(e.key === "ArrowRight" ? 1 : -1);
    }}
    aria-keyshortcuts={canMove ? "ArrowLeft ArrowRight" : undefined}
    className={`absolute top-1 block h-5 truncate rounded-none px-1 font-normal text-left text-[11px] leading-5 hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${canMove ? "cursor-grab touch-none select-none active:cursor-grabbing" : ""} ${BAR_CLASS[o.priority]} ${bar.clippedStart ? "" : "rounded-l"} ${bar.clippedEnd ? "" : "rounded-r"}`}
    style={{ left: pct(bar.offset, total), width: pct(bar.span, total), transform: dx ? `translateX(${dx}px)` : undefined }}
    aria-label={`${o.number} ${o.title}, ${ORDER_STATUS_LABEL[o.status]}, ${dates}`}
    title={`${o.number} ${o.title} — ${dates}`}>
    {o.title}
  </Button>;
}
