import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/components/maintenance/MaintenanceCommon";
import {
  ORDER_STATUS_LABEL, PRIORITY_LABEL, ganttBar, windowDays,
  type MaintenancePlanningOrder, type MaintenancePriority, type MaintenanceShutdown,
} from "@/lib/maintenance";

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
export function GanttCard({ from, to, orders, shutdowns, onOpenOrder }: {
  from: string; to: string; orders: MaintenancePlanningOrder[]; shutdowns: MaintenanceShutdown[];
  onOpenOrder: (id: string) => void;
}) {
  const total = windowDays(from, to);
  const rows = orders
    .map((o) => ({ o, bar: ganttBar(o.planned_start, o.planned_end, from, to) }))
    .filter((r): r is { o: MaintenancePlanningOrder; bar: NonNullable<typeof r.bar> } => r.bar !== null)
    .sort((a, b) => a.bar.offset - b.bar.offset || a.o.number.localeCompare(b.o.number));
  const undated = orders.filter((o) => !o.planned_start).length;
  const bands = shutdowns.filter((s) => s.status !== "cancelled")
    .map((s) => ({ s, bar: ganttBar(s.start_date, s.end_date, from, to) }))
    .filter((b) => b.bar !== null);
  const weeks = Array.from({ length: Math.ceil(total / 7) }, (_, i) => i * 7);
  const today = ganttBar(new Date().toISOString().slice(0, 10), null, from, to);

  return <Card>
    <CardHeader><CardTitle>Diagramme de Gantt</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <ul className="flex flex-wrap gap-3 text-xs" aria-label="Légende">
        {PRIORITIES.map((p) => <li key={p} className="flex items-center gap-1">
          <span className={`inline-block h-3 w-3 rounded-sm ${BAR_CLASS[p]}`} aria-hidden />{PRIORITY_LABEL[p]}</li>)}
        {bands.length > 0 && <li className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-sm bg-brand-accent/30" aria-hidden />Arrêt</li>}
      </ul>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Aucun ordre daté sur la fenêtre.</p>
        : <div className="overflow-x-auto">
          <div className="min-w-[44rem]" data-testid="eam-gantt">
            <div className="flex border-b border-border text-xs text-muted-foreground">
              <div className="w-40 shrink-0 py-1">Ordre</div>
              <div className="relative h-6 flex-1">
                {weeks.map((d) => <span key={d} className="absolute top-1 border-l border-border pl-1"
                  style={{ left: pct(d, total) }}>{formatDate(addDays(from, d))}</span>)}
              </div>
            </div>
            {rows.map(({ o, bar }) => <div key={o.id} className="flex items-center border-b border-border/50" data-testid="eam-gantt-row">
              <div className="w-40 shrink-0 truncate py-1 pr-2 text-xs" title={`${o.number} ${o.title}`}>
                <span className="font-mono">{o.number}</span> <span className="text-muted-foreground">{o.equipment_code}</span>
              </div>
              <div className="relative h-7 flex-1">
                {bands.map(({ s, bar: b }) => <span key={s.id} aria-hidden className="absolute inset-y-0 bg-brand-accent/30"
                  style={{ left: pct(b!.offset, total), width: pct(b!.span, total) }} />)}
                {weeks.map((d) => <span key={d} aria-hidden className="absolute inset-y-0 border-l border-border/60" style={{ left: pct(d, total) }} />)}
                {today && <span aria-hidden className="absolute inset-y-0 border-l-2 border-destructive/70" style={{ left: pct(today.offset, total) }} />}
                <button type="button" onClick={() => onOpenOrder(o.id)}
                  className={`absolute top-1 h-5 truncate px-1 text-left text-[11px] leading-5 hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${BAR_CLASS[o.priority]} ${bar.clippedStart ? "" : "rounded-l"} ${bar.clippedEnd ? "" : "rounded-r"}`}
                  style={{ left: pct(bar.offset, total), width: pct(bar.span, total) }}
                  aria-label={`${o.number} ${o.title}, ${ORDER_STATUS_LABEL[o.status]}, ${formatDate(o.planned_start)} → ${formatDate(o.planned_end ?? o.planned_start)}`}
                  title={`${o.number} ${o.title} — ${formatDate(o.planned_start)} → ${formatDate(o.planned_end ?? o.planned_start)}`}>
                  {o.title}
                </button>
              </div>
            </div>)}
          </div>
        </div>}
      {undated > 0 && <p className="text-xs text-muted-foreground">{undated} ordre(s) sans date : planifiez-les depuis la liste des ordres ouverts.</p>}
    </CardContent>
  </Card>;
}
