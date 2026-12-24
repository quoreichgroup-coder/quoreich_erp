import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/components/maintenance/MaintenanceCommon";
import { ORDER_STATUS_LABEL, PRIORITY_LABEL, type MaintenancePlanningOrder, type MaintenanceShutdown } from "@/lib/maintenance";
import { agendaDays } from "@/lib/maintenance-views";

import { tr } from "@/i18n";

/** Planning au téléphone : les ordres par jour, à la place du Gantt qui demande un grand écran. */
export function PlanningAgenda({ from, to, orders, shutdowns, onOpenOrder }: {
  from: string; to: string; orders: MaintenancePlanningOrder[]; shutdowns: MaintenanceShutdown[]; onOpenOrder: (id: string) => void;
}) {
  const { days, undated } = agendaDays(orders, from, to);
  const list = (rows: MaintenancePlanningOrder[]) => <ul className="space-y-2">
    {rows.map((o) => <li key={o.id}>
      <Button variant="outline" className="flex h-auto w-full flex-col items-start gap-1 whitespace-normal px-3 py-2 text-left font-normal"
        onClick={() => onOpenOrder(o.id)}>
        <span className="font-mono text-xs text-muted-foreground">{o.number}{o.parent_number ? ` · ${tr("maintenance:tree.gantt_child", { number: o.parent_number })}` : ""}</span>
        <span className="font-medium">{o.title}</span>
        <span className="text-xs text-muted-foreground">{o.equipment_code} · {PRIORITY_LABEL[o.priority]} · {ORDER_STATUS_LABEL[o.status]}
          {o.planned_start ? ` · ${formatDate(o.planned_start)} → ${formatDate(o.planned_end ?? o.planned_start)}` : ""}</span>
      </Button>
    </li>)}
  </ul>;
  return <Card className="md:hidden" data-testid="eam-agenda">
    <CardHeader><CardTitle>{tr("maintenance:ui.agenda")}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      {days.map(({ day, orders: rows }) => <section key={day} className="space-y-2" aria-label={formatDate(day)}>
        <h4 className="flex flex-wrap items-center gap-2 text-sm font-semibold">{formatDate(day)}
          {shutdowns.filter((s) => s.status !== "cancelled" && s.start_date <= day && s.end_date >= day)
            .map((s) => <Badge key={s.id} variant="outline">{tr("maintenance:tpl.shutdown_code", { code: s.code })}</Badge>)}</h4>
        {list(rows)}
      </section>)}
      {days.length === 0 && <p className="text-sm text-muted-foreground">{tr("maintenance:gantt.aucun_ordre_date_sur_la_fenetre")}</p>}
      {undated.length > 0 && <section className="space-y-2" aria-label={tr("maintenance:planning.a_planifier")}>
        <h4 className="text-sm font-semibold">{tr("maintenance:planning.a_planifier")}</h4>{list(undated)}</section>}
    </CardContent>
  </Card>;
}
