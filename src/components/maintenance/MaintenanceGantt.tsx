import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/components/maintenance/MaintenanceCommon";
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
const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};

/**
 * Diagramme de Gantt de la fenêtre de planification : une ligne par ordre daté, couleur selon la priorité, arrêts en
 * bandes de fond. Les dates viennent de read_planning ; rien n'est recalculé côté navigateur hormis la position.
 */
export function GanttCard({ from, to, orders, shutdowns, onOpenOrder, onMove }: {
  from: string; to: string; orders: MaintenancePlanningOrder[]; shutdowns: MaintenanceShutdown[];
  onOpenOrder: (id: string) => void;
  /** Édition simple : la barre glissée (ou flèches gauche / droite) propose de décaler l'ordre de n jours. */
  onMove?: (order: MaintenancePlanningOrder, days: number) => void;
}) {
  const canMove = Boolean(onMove);
  const total = windowDays(from, to);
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
  const weeks = Array.from({ length: Math.ceil(total / 7) }, (_, i) => i * 7);
  const today = ganttBar(new Date().toISOString().slice(0, 10), null, from, to);

  return <Card className="hidden md:block">
    <CardHeader><CardTitle>{tr("maintenance:gantt.diagramme_de_gantt")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <ul className="flex flex-wrap gap-3 text-xs" aria-label={tr("maintenance:gantt.legende")}>
        {PRIORITIES.map((p) => <li key={p} className="flex items-center gap-1">
          <span className={`inline-block h-3 w-3 rounded-sm ${BAR_CLASS[p]}`} aria-hidden />{PRIORITY_LABEL[p]}</li>)}
        {bands.length > 0 && <li className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-sm bg-brand-accent/30" aria-hidden />{tr("maintenance:gantt.arret")}</li>}
      </ul>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{tr("maintenance:gantt.aucun_ordre_date_sur_la_fenetre")}</p>
        : <div className="overflow-x-auto">
          <div className="min-w-[44rem]" data-testid="eam-gantt">
            <div className="flex border-b border-border text-xs text-muted-foreground">
              <div className="w-40 shrink-0 py-1">{tr("maintenance:gantt.ordre")}</div>
              <div className="relative h-6 flex-1">
                {weeks.map((d) => <span key={d} className="absolute top-1 border-l border-border pl-1"
                  style={{ left: pct(d, total) }}>{formatDate(addDays(from, d))}</span>)}
              </div>
            </div>
            {rows.map(({ o, bar, depth }) => <div key={o.id} className="flex items-center border-b border-border/50" data-testid="eam-gantt-row"
              data-depth={depth}>
              <div className="w-40 shrink-0 truncate py-1 pr-2 text-xs" style={depth ? { paddingInlineStart: `${depth * 0.75}rem` } : undefined}
                title={`${o.number} ${o.title}${o.parent_number ? ` — ${tr("maintenance:tree.gantt_child", { number: o.parent_number })}` : ""}`}>
                <span className="font-mono">{o.number}</span> <span className="text-muted-foreground">{o.equipment_code}</span>
              </div>
              <div className="relative h-7 flex-1">
                {bands.map(({ s, bar: b }) => <span key={s.id} aria-hidden className="absolute inset-y-0 bg-brand-accent/30"
                  style={{ left: pct(b!.offset, total), width: pct(b!.span, total) }} />)}
                {weeks.map((d) => <span key={d} aria-hidden className="absolute inset-y-0 border-l border-border/60" style={{ left: pct(d, total) }} />)}
                {today && <span aria-hidden className="absolute inset-y-0 border-l-2 border-destructive/70" style={{ left: pct(today.offset, total) }} />}
                <GanttBarButton order={o} bar={bar} total={total} canMove={canMove} onOpen={() => onOpenOrder(o.id)}
                  onMove={(days) => onMove?.(o, days)} />
              </div>
            </div>)}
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
